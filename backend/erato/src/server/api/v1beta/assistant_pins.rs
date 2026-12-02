use super::me_profile_middleware::MeProfile;
use crate::models::{assistant_hub, share_grant};
use crate::services::sentry::log_internal_server_error;
use crate::state::AppState;
use axum::{Extension, Json, extract::State, http::StatusCode};
use sea_orm::{
    ConnectionTrait, DatabaseBackend::Postgres, FromQueryResult, Statement, TransactionTrait,
};
use serde::{Deserialize, Serialize};
use utoipa::ToSchema;
use uuid::Uuid;

#[derive(Serialize, ToSchema, FromQueryResult)]
pub struct PinnedAssistant {
    pub id: Uuid,
    pub name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub hub_assistant_id: Option<Uuid>,
}

#[derive(Serialize, ToSchema)]
pub struct AssistantPinsResponse {
    pub assistants: Vec<PinnedAssistant>,
    pub limit: u64,
}

#[derive(Deserialize, ToSchema)]
pub struct SetAssistantPinRequest {
    pub assistant_id: Uuid,
    pub pinned: bool,
}

// The same projection validates a requested target and resolves the caller's saved pins.
// A publication pin joins the current version, never the source draft.
async fn accessible(
    db: &impl ConnectionTrait,
    me: &MeProfile,
    hub_enabled: bool,
    target: Option<Uuid>,
) -> eyre::Result<Vec<PinnedAssistant>> {
    let shared = share_grant::shared_assistant_ids(db, &me.to_subject()).await?;
    let query = Statement::from_sql_and_values(
        Postgres,
        r#"
        SELECT a.id, a.name, v.assistant_hub_assistant_id AS hub_assistant_id
        FROM assistants a
        LEFT JOIN assistant_hub_assistant_versions v ON v.assistant_id = a.id
        LEFT JOIN assistant_pins p ON p.user_id = $1 AND
            (p.assistant_id = a.id OR p.hub_assistant_id = v.assistant_hub_assistant_id)
        WHERE a.archived_at IS NULL AND (a.owner_user_id = $1 OR a.id = ANY($2))
          AND (v.id IS NULL OR ($3 AND v.is_published AND v.is_current_published_version AND v.status = $4))
          AND (CASE WHEN $5::uuid IS NULL THEN p.user_id IS NOT NULL ELSE a.id = $5 END)
        ORDER BY p.created_at, a.id"#,
        [
            Uuid::parse_str(&me.id)?.into(),
            shared.into(),
            hub_enabled.into(),
            assistant_hub::STATUS_REVIEW_ACCEPTED.into(),
            target.into(),
        ],
    );
    Ok(PinnedAssistant::find_by_statement(query).all(db).await?)
}

#[utoipa::path(get, path = "/me/assistant-pins", responses((status = 200, body = AssistantPinsResponse)), security(("bearer_auth" = [])))]
pub async fn assistant_pins(
    State(app): State<AppState>,
    Extension(me): Extension<MeProfile>,
) -> Result<Json<AssistantPinsResponse>, StatusCode> {
    let assistants = accessible(&app.db, &me, app.config.assistant_hub.enabled, None)
        .await
        .map_err(log_internal_server_error)?;
    Ok(Json(AssistantPinsResponse {
        assistants,
        limit: app.config.frontend.pinned_assistants_limit,
    }))
}

#[utoipa::path(put, path = "/me/assistant-pins", request_body = SetAssistantPinRequest, responses((status = 204, description = "Pin state saved"), (status = 404, description = "Assistant unavailable"), (status = 409, description = "Assistant pin limit reached")), security(("bearer_auth" = [])))]
pub async fn set_assistant_pin(
    State(app): State<AppState>,
    Extension(me): Extension<MeProfile>,
    Json(request): Json<SetAssistantPinRequest>,
) -> Result<StatusCode, StatusCode> {
    let user = Uuid::parse_str(&me.id).map_err(|_| StatusCode::UNAUTHORIZED)?;
    let tx = app
        .db
        .begin()
        .await
        .map_err(|e| log_internal_server_error(e.into()))?;
    // Serialize the count and insertion for one user even when their pin set is empty.
    tx.query_one_raw(Statement::from_sql_and_values(
        Postgres,
        "SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE",
        [user.into()],
    ))
    .await
    .map_err(|e| log_internal_server_error(e.into()))?;
    let hub_enabled = app.config.assistant_hub.enabled;
    let target = accessible(&tx, &me, hub_enabled, Some(request.assistant_id))
        .await
        .map_err(log_internal_server_error)?
        .pop()
        .ok_or(StatusCode::NOT_FOUND)?;
    let assistant = target.hub_assistant_id.is_none().then_some(target.id);
    let sql = if request.pinned {
        let pins = accessible(&tx, &me, hub_enabled, None)
            .await
            .map_err(log_internal_server_error)?;
        if !pins.iter().any(|pin| pin.id == target.id)
            && pins.len() as u64 >= app.config.frontend.pinned_assistants_limit
        {
            return Err(StatusCode::CONFLICT);
        }
        "INSERT INTO assistant_pins (user_id, assistant_id, hub_assistant_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM assistant_pins WHERE user_id = $1 AND (assistant_id = $2 OR hub_assistant_id = $3)"
    };
    tx.execute_raw(Statement::from_sql_and_values(
        Postgres,
        sql,
        [
            user.into(),
            assistant.into(),
            target.hub_assistant_id.into(),
        ],
    ))
    .await
    .map_err(|e| log_internal_server_error(e.into()))?;
    tx.commit()
        .await
        .map_err(|e| log_internal_server_error(e.into()))?;
    Ok(StatusCode::NO_CONTENT)
}
