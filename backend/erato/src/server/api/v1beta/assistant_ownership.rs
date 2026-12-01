use super::{entra_id, me_profile_middleware::MeProfile};
use crate::db::entity::{prelude::Users, users};
use crate::models::assistant_hub;
use crate::services::sentry::log_internal_server_error;
use crate::state::AppState;
use axum::{
    Extension, Json,
    extract::{Path, Query, State},
    http::StatusCode,
};
use sea_orm::sea_query::{ExprTrait, Func};
use sea_orm::{ColumnTrait, Condition, EntityTrait, QueryFilter, QueryOrder, QuerySelect};
use serde::{Deserialize, Serialize};
use sqlx::types::Uuid;
use std::collections::HashMap;
use utoipa::{IntoParams, ToSchema};

#[derive(Deserialize, ToSchema)]
#[serde(deny_unknown_fields)]
pub struct TransferOwnershipRequest {
    pub recipient_user_id: Uuid,
}

#[derive(Serialize, ToSchema)]
pub struct TransferRecipient {
    pub id: Uuid,
    pub name: String,
}

#[derive(Deserialize, IntoParams)]
pub struct TransferRecipientQuery {
    #[serde(default)]
    pub query: String,
}

fn transfer_error(error: eyre::Report) -> StatusCode {
    let message = error.to_string();
    if message.contains("not found") {
        StatusCode::NOT_FOUND
    } else if message.starts_with("Access denied") {
        StatusCode::FORBIDDEN
    } else if message.starts_with("Invalid recipient")
        || message.starts_with("Hub version assistants")
    {
        StatusCode::BAD_REQUEST
    } else {
        log_internal_server_error(error)
    }
}

#[utoipa::path(get, path = "/assistants/{assistant_id}/transfer-recipients", tag = "assistants",
    params(("assistant_id" = Uuid, Path), TransferRecipientQuery),
    responses((status = OK, body = Vec<TransferRecipient>)), security(("bearer_auth" = [])))]
pub async fn list_transfer_recipients(
    State(state): State<AppState>,
    Extension(me): Extension<MeProfile>,
    Path(id): Path<Uuid>,
    Query(search): Query<TransferRecipientQuery>,
) -> Result<Json<Vec<TransferRecipient>>, StatusCode> {
    if !state.config.assistants.enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let source = assistant_hub::validate_source_assistant(&state.db, &me.to_subject(), id, false)
        .await
        .map_err(transfer_error)?;
    let query = search.query.trim();
    if query.len() > 100 {
        return Err(StatusCode::BAD_REQUEST);
    }
    let accounts = Users::find().filter(users::Column::Id.ne(source.owner_user_id));
    let recipients = if state.config.integrations.entra_id.enabled {
        let directory = entra_id::list_organization_users(
            State(state.clone()),
            Extension(me),
            Query(entra_id::ListUsersQuery {
                is_involved: false,
                query: Some(query.to_owned()),
            }),
        )
        .await?
        .0;
        let mut names: HashMap<_, _> = directory
            .users
            .into_iter()
            .map(|u| {
                let name = if u.display_name.is_empty() {
                    u.mail.unwrap_or_else(|| u.id.clone())
                } else {
                    u.display_name
                };
                (u.id, name)
            })
            .collect();
        accounts
            .filter(users::Column::EntraObjectId.is_in(names.keys().cloned().collect::<Vec<_>>()))
            .order_by_asc(users::Column::Email)
            .all(&state.db)
            .await
            .map_err(|e| log_internal_server_error(e.into()))?
            .into_iter()
            .filter_map(|u| {
                Some(TransferRecipient {
                    id: u.id,
                    name: names.remove(&u.entra_object_id?)?,
                })
            })
            .collect()
    } else {
        let pattern = format!(
            "%{}%",
            query
                .to_lowercase()
                .replace('\\', "\\\\")
                .replace('%', "\\%")
                .replace('_', "\\_")
        );
        accounts
            .filter(
                Condition::any()
                    .add(Func::lower(users::Column::Email.into_expr()).like(pattern.clone()))
                    .add(Func::lower(users::Column::Subject.into_expr()).like(pattern)),
            )
            .order_by_asc(users::Column::Email)
            .order_by_asc(users::Column::Subject)
            .order_by_asc(users::Column::Id)
            .limit(100)
            .all(&state.db)
            .await
            .map_err(|e| log_internal_server_error(e.into()))?
            .into_iter()
            .map(|u| TransferRecipient {
                id: u.id,
                name: u.email.unwrap_or(u.subject),
            })
            .collect()
    };
    Ok(Json(recipients))
}

#[utoipa::path(post, path = "/assistants/{assistant_id}/transfer-ownership", tag = "assistants",
    params(("assistant_id" = Uuid, Path)), request_body = TransferOwnershipRequest,
    responses((status = NO_CONTENT, description = "Ownership transferred"), (status = BAD_REQUEST), (status = FORBIDDEN), (status = NOT_FOUND)),
    security(("bearer_auth" = [])))]
pub async fn transfer_assistant_ownership(
    State(state): State<AppState>,
    Extension(me): Extension<MeProfile>,
    Path(id): Path<Uuid>,
    Json(request): Json<TransferOwnershipRequest>,
) -> Result<StatusCode, StatusCode> {
    if !state.config.assistants.enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    if state.config.integrations.entra_id.enabled {
        assistant_hub::validate_source_assistant(&state.db, &me.to_subject(), id, false)
            .await
            .map_err(transfer_error)?;
        let account = Users::find_by_id(request.recipient_user_id)
            .one(&state.db)
            .await
            .map_err(|e| log_internal_server_error(e.into()))?
            .ok_or(StatusCode::NOT_FOUND)?;
        entra_id::ensure_selectable_user(
            &me,
            account
                .entra_object_id
                .as_deref()
                .ok_or(StatusCode::BAD_REQUEST)?,
        )
        .await?;
    }
    assistant_hub::transfer_ownership(
        &state.db,
        &me.to_subject(),
        id,
        request.recipient_user_id,
        state.config.assistants.enable_edit_sharing,
    )
    .await
    .map_err(transfer_error)?;
    Ok(StatusCode::NO_CONTENT)
}
