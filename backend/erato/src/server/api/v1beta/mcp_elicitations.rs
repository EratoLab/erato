//! The person's side of URL elicitation (MCP 2025-11-25): answering a request
//! an MCP server sent while one of its tools ran, and following it until the
//! server reports the page done. See `services::mcp_elicitation`.
//!
//! A request lives in memory on the replica that runs its tool call, and both
//! endpoints answer only there: on another replica the answer is refused
//! (404) and the web app asks the person to try again. The page's URL leaves
//! that memory only in the answer to its owner's `accept`.

use crate::models::chat::{ChatCreatedVia, get_or_create_chat};
use crate::policy::engine::PolicyEngine;
use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::services::mcp_elicitation::{
    AnswerRefused, CompletionOutcome, ElicitationAnswer, ElicitationStatus, registry,
};
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::{HeaderValue, StatusCode, header};
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use sea_orm::prelude::Uuid;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use utoipa::{IntoParams, ToSchema};

/// How long a status request waits for a change before it answers anyway.
const STATUS_WAIT: Duration = Duration::from_secs(25);

#[derive(Debug, Deserialize, ToSchema)]
pub struct McpElicitationAnswerRequest {
    /// The chat the request was shown in.
    pub chat_id: Uuid,
    pub answer: ElicitationAnswer,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct McpElicitationAnswerResponse {
    /// Whether the answer was taken: false when the request was answered or
    /// ended already, and `status` says how.
    pub taken: bool,
    /// The request's state after the answer.
    pub status: ElicitationStatus,
    /// The page to open, for a taken `accept` only. Open it at once and keep
    /// it nowhere: it may hold a one-time token.
    #[schema(nullable = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct McpElicitationStatusResponse {
    pub status: ElicitationStatus,
    /// How the page ended, for a `completed` request: `done` only when the
    /// server said so. `unreported` is neither success nor failure.
    #[schema(nullable = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub outcome: Option<CompletionOutcome>,
}

/// The answer's response. It may hold the page's URL, the owner's alone, so
/// nothing on the way may keep it.
fn answer_response(answer: McpElicitationAnswerResponse) -> Response {
    let mut response = Json(answer).into_response();
    response
        .headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    response
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct McpElicitationStatusQuery {
    /// Wait up to 25 seconds while the request is still in this state.
    #[param(inline)]
    pub wait_while: Option<ElicitationStatus>,
}

/// Answers a URL elicitation: `accept` when the person opens the page,
/// `decline` or `cancel`. The server gets the answer; the model never sees
/// the request. An accepted answer returns the page's URL, to its owner only.
#[utoipa::path(
    post,
    path = "/me/mcp-elicitations/{elicitation_id}/answer",
    params(
        ("elicitation_id" = Uuid, Path, description = "Erato's id for the request, from the `mcp_elicitation` event")
    ),
    request_body = McpElicitationAnswerRequest,
    responses(
        (status = OK, body = McpElicitationAnswerResponse),
        (status = NOT_FOUND, description = "No such request waits for this user in this chat on this replica; try again"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = FORBIDDEN, description = "When the user has no access to the chat")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn answer_mcp_elicitation(
    State(app_state): State<AppState>,
    Extension(policy): Extension<PolicyEngine>,
    Extension(me_user): Extension<MeProfile>,
    Path(elicitation_id): Path<Uuid>,
    Json(request): Json<McpElicitationAnswerRequest>,
) -> Result<Response, (StatusCode, String)> {
    // Middleware alone does not check access to one chat.
    get_or_create_chat(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        Some(&request.chat_id),
        &me_user.id,
        None,
        None,
        None,
        None,
        None,
        ChatCreatedVia::Legacy, // ignored when loading an existing chat
    )
    .await
    .map_err(|error| {
        (
            StatusCode::FORBIDDEN,
            format!("Access denied to chat: {error}"),
        )
    })?;

    let response =
        match registry().answer(elicitation_id, &me_user.id, request.chat_id, request.answer) {
            Ok(answered) => McpElicitationAnswerResponse {
                taken: true,
                status: answered.status,
                url: answered.url,
            },
            Err(AnswerRefused::Settled(status)) => McpElicitationAnswerResponse {
                taken: false,
                status,
                url: None,
            },
            Err(AnswerRefused::Unknown) => {
                return Err((
                    StatusCode::NOT_FOUND,
                    "No such request is waiting here; try again".to_string(),
                ));
            }
        };
    Ok(answer_response(response))
}

/// The state of a URL elicitation the user was shown. With `wait_while`, the
/// answer waits up to 25 seconds for the state to change, so the web app can
/// close the page it opened when the server reports it done.
#[utoipa::path(
    get,
    path = "/me/mcp-elicitations/{elicitation_id}",
    params(
        ("elicitation_id" = Uuid, Path, description = "Erato's id for the request, from the `mcp_elicitation` event"),
        McpElicitationStatusQuery
    ),
    responses(
        (status = OK, body = McpElicitationStatusResponse),
        (status = NOT_FOUND, description = "No such request for this user on this replica, or it is too old"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn get_mcp_elicitation(
    Extension(me_user): Extension<MeProfile>,
    Path(elicitation_id): Path<Uuid>,
    Query(query): Query<McpElicitationStatusQuery>,
) -> Result<Json<McpElicitationStatusResponse>, StatusCode> {
    let ticket = registry()
        .get(elicitation_id, &me_user.id)
        .ok_or(StatusCode::NOT_FOUND)?;
    if let Some(wait_while) = query.wait_while {
        let mut status = ticket.watch();
        drop(ticket);
        let _ = tokio::time::timeout(STATUS_WAIT, status.wait_for(|status| *status != wait_while))
            .await;
        let status = *status.borrow();
        let outcome = registry()
            .get(elicitation_id, &me_user.id)
            .and_then(|ticket| ticket.completion());
        return Ok(Json(McpElicitationStatusResponse { status, outcome }));
    }
    Ok(Json(McpElicitationStatusResponse {
        status: ticket.status(),
        outcome: ticket.completion(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_that_hands_over_the_url_is_never_cached() {
        let response = answer_response(McpElicitationAnswerResponse {
            taken: true,
            status: ElicitationStatus::Accepted,
            url: Some("https://login.example.net/view/k3J9xQ2mZ8vR4tY7wP1nB6cH".into()),
        });
        assert_eq!(
            response.headers().get(header::CACHE_CONTROL).unwrap(),
            "no-store"
        );
    }
}
