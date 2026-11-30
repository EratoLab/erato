use super::{
    me_profile_middleware::MeProfile,
    starting_assistant::{AudienceIdentity, audience_matches},
};
use crate::{
    services::browser_inbox::{self, InboxItem},
    state::AppState,
};
use axum::{
    Extension, Json,
    extract::{Path, State},
    http::StatusCode,
};
use chrono::Utc;
use sea_orm::prelude::Uuid;
use std::collections::HashSet;

fn internal(error: impl std::fmt::Display) -> StatusCode {
    tracing::error!(%error, "Browser inbox operation failed");
    StatusCode::INTERNAL_SERVER_ERROR
}

#[utoipa::path(get,operation_id="get_browser_inbox",path="/browser-inbox",responses((status=200,body=Vec<InboxItem>)))]
pub async fn list(
    State(state): State<AppState>,
    Extension(profile): Extension<MeProfile>,
) -> Result<Json<Vec<InboxItem>>, StatusCode> {
    let live = state.reloadable.read().await;
    if !live.release_notes.enabled && !state.config.scheduled_deliveries.enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    let now = Utc::now();
    let identity = AudienceIdentity::from_profile(&profile);
    let audiences: HashSet<&str> = live
        .experience_policy
        .iter()
        .flat_map(|p| p.audiences.values())
        .filter(|a| audience_matches(a, identity, now))
        .filter_map(|a| a.id.as_deref())
        .collect();
    let notes = live
        .release_notes
        .entries
        .iter()
        .filter(|n| {
            live.release_notes.enabled
                && n.enabled
                && n.audience_ids
                    .iter()
                    .any(|id| audiences.contains(id.as_str()))
        })
        .cloned()
        .collect::<Vec<_>>();
    drop(live);
    Ok(Json(
        browser_inbox::reconcile(&state.db, profile.id.parse().map_err(internal)?, &notes)
            .await
            .map_err(internal)?,
    ))
}

#[utoipa::path(post,operation_id="dismiss_browser_item",path="/browser-inbox/{id}/dismiss",params(("id"=Uuid,Path)),responses((status=204),(status=404)))]
pub async fn dismiss(
    State(state): State<AppState>,
    Extension(profile): Extension<MeProfile>,
    Path(id): Path<Uuid>,
) -> Result<StatusCode, StatusCode> {
    let enabled = state.reloadable.read().await.release_notes.enabled;
    if !enabled && !state.config.scheduled_deliveries.enabled {
        return Err(StatusCode::NOT_FOUND);
    }
    if browser_inbox::dismiss(
        &state.db,
        profile.id.parse().map_err(internal)?,
        id,
        enabled,
    )
    .await
    .map_err(internal)?
    {
        Ok(StatusCode::NO_CONTENT)
    } else {
        Err(StatusCode::NOT_FOUND)
    }
}
