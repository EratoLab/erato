//! Public description of this Erato server for the phone apps. Served without
//! a session: the app reads it before sign-in.

use crate::state::AppState;
use axum::Json;
use axum::extract::State;
use axum::http::{StatusCode, header};
use axum::response::IntoResponse;
use serde::Serialize;
use utoipa::ToSchema;

/// Short enough that an admin's change reaches phones within minutes.
const CACHE_CONTROL: &str = "public, max-age=300";

#[derive(Debug, Serialize, ToSchema)]
pub struct MobileDescription {
    /// Microsoft Intune app protection; `null` when the server does not
    /// configure it.
    pub intune: Option<MobileIntuneDescription>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MobileIntuneDescription {
    /// Application (client) ID of the Entra app registration.
    pub client_id: String,
    /// Entra authority, `https://login.microsoftonline.com/<tenant id>`.
    pub authority: String,
}

#[utoipa::path(
    get,
    path = "/mobile/description",
    responses(
        (status = OK, body = MobileDescription),
    )
)]
pub async fn description(State(app_state): State<AppState>) -> impl IntoResponse {
    let intune = match app_state.config.mobile.intune_settings() {
        Ok(intune) => intune,
        Err(error) => {
            tracing::error!(%error, "Invalid mobile configuration passed startup validation");
            return StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
    };
    let description = MobileDescription {
        intune: intune.map(|intune| MobileIntuneDescription {
            authority: intune.authority(),
            client_id: intune.client_id,
        }),
    };
    ([(header::CACHE_CONTROL, CACHE_CONTROL)], Json(description)).into_response()
}
