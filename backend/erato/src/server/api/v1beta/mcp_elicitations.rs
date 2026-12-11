//! The person's side of URL elicitation (MCP 2025-11-25): answering a request
//! an MCP server sent while one of its tools ran, and following it until the
//! server reports the page done. See `services::mcp_elicitation`.

use crate::models::chat::{ChatCreatedVia, get_or_create_chat};
use crate::policy::engine::PolicyEngine;
use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::services::mcp_elicitation::{
    AnswerRefused, ElicitationAnswer, ElicitationStatus, registry,
};
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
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
    /// The request's state after the answer. Absent when the answer was
    /// passed on to the replica that runs the call.
    #[schema(nullable = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub status: Option<ElicitationStatus>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct McpElicitationStatusResponse {
    pub status: ElicitationStatus,
}

#[derive(Debug, Deserialize, IntoParams)]
pub struct McpElicitationStatusQuery {
    /// Wait up to 25 seconds while the request is still in this state.
    #[param(inline)]
    pub wait_while: Option<ElicitationStatus>,
}

/// Answers a URL elicitation: `accept` once the person opened the page,
/// `decline` or `cancel`. The server gets the answer; the model never sees
/// the request.
#[utoipa::path(
    post,
    path = "/me/mcp-elicitations/{elicitation_id}/answer",
    params(
        ("elicitation_id" = Uuid, Path, description = "Erato's id for the request, from the `mcp_elicitation` event")
    ),
    request_body = McpElicitationAnswerRequest,
    responses(
        (status = OK, body = McpElicitationAnswerResponse),
        (status = NOT_FOUND, description = "No such request is waiting for this user in this chat"),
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
) -> Result<Json<McpElicitationAnswerResponse>, (StatusCode, String)> {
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

    match registry().answer(
        elicitation_id,
        &me_user.id,
        Some(request.chat_id),
        request.answer,
    ) {
        Ok(status) => Ok(Json(McpElicitationAnswerResponse {
            taken: true,
            status: Some(status),
        })),
        Err(AnswerRefused::Settled(status)) => Ok(Json(McpElicitationAnswerResponse {
            taken: false,
            status: Some(status),
        })),
        Err(AnswerRefused::Unknown) => {
            // A request lives on the replica that runs its call. When that is
            // another one, pass the answer on through the generation's
            // shared commands; it checks the user and chat again there.
            if app_state
                .background_tasks
                .get_task(&request.chat_id)
                .await
                .is_none()
                && let Some((generation_id, _)) = app_state
                    .background_tasks
                    .get_shared_generation(&request.chat_id)
                    .await
            {
                app_state
                    .background_tasks
                    .enqueue_mcp_elicitation_answer(
                        generation_id,
                        elicitation_id,
                        &me_user.id,
                        request.answer,
                    )
                    .await
                    .map_err(|error| {
                        (
                            StatusCode::INTERNAL_SERVER_ERROR,
                            format!("Failed to pass the answer on: {error}"),
                        )
                    })?;
                return Ok(Json(McpElicitationAnswerResponse {
                    taken: true,
                    status: None,
                }));
            }
            Err((
                StatusCode::NOT_FOUND,
                "No such request is waiting".to_string(),
            ))
        }
    }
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
        return Ok(Json(McpElicitationStatusResponse { status }));
    }
    Ok(Json(McpElicitationStatusResponse {
        status: ticket.status(),
    }))
}
