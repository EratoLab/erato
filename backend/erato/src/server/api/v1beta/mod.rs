#![allow(deprecated)]
pub(crate) mod approval_access;
pub mod approval_speech_style;
pub mod approval_voice_commands;
pub mod assistant_hub;
pub mod assistant_ownership;
pub mod assistant_pins;
pub mod assistant_usage;
pub mod assistants;
pub mod audio_transcription;
pub mod browser_inbox;
pub mod budget;
pub mod chat_history_compaction;
pub mod client_operations;
pub mod delegated_run_retry;
pub mod desktop_sidecar;
mod disclaimers;
pub mod entra_id;
pub(crate) mod file_resolution;
pub mod mcp_elicitations;
pub mod mcp_servers;
pub mod me_profile_middleware;
pub mod message_streaming;
mod message_streaming_file_extraction;
pub mod message_text_actions;
pub mod mobile;
pub mod ms_office;
pub mod office_host_report;
pub mod policy_engine_middleware;
pub mod read_aloud;
pub mod reply_speech_style;
pub mod scheduled_items;
pub mod share_grants;
pub mod share_links;
pub mod sharepoint;
pub mod spoken_language_settings;
pub mod starting_assistant;
pub mod token_usage;
pub mod user_tool_approval_settings;
pub mod wait_lines;

use self::client_operations::*;

use crate::db::entity_ext::{chats, messages};
use crate::models;
use crate::models::assistant::create_standalone_file_upload;
use crate::models::chat::{
    ChatCreatedVia, RecentChatTypeFilter, RecentChatsFilter,
    archive_all_unarchived_chats_for_owner, archive_chat, get_frequent_assistants,
    get_generating_chats, get_or_create_chat, get_recent_chats, resolve_chat_display_name,
    unarchive_chat, update_chat_disabled_mcp_server_ids, update_chat_disabled_mcp_tools,
    update_chat_is_pinned, update_chat_mcp_write_tools_enabled, update_chat_title_by_user_provided,
};
use crate::models::file_capability::{
    FileCapability, FileOperation, apply_upload_policy, find_file_capability_by_filename,
    get_file_capabilities,
};
use crate::models::file_upload::{AudioTranscriptionMetadata, proxied_preview_url_for_file};
use crate::models::message::{
    ContentPart, GenerationErrorType, GenerationMetadata, GenerationParameters, MessageSchema,
    get_generation_chat_provider_id_from_message,
};
use crate::models::permissions;
use crate::policy::engine::PolicyEngine;
use crate::policy::engine::authorize;
use crate::policy::types::{Action, Resource, ResourceKind, Subject};
use crate::server::api::v1beta::assistant_hub::{
    AssistantHubAssistantSnapshot, AssistantHubCategory, AssistantHubConfigResponse,
    AssistantHubReviewRequest, AssistantHubReviewUser, AssistantHubSetFeaturedRequest,
    AssistantHubSetPublishedRequest, AssistantHubSubmissionDiffResponse,
    AssistantHubSubmissionRequest, AssistantHubUserReview, AssistantHubUserReviewRequest,
    AssistantHubUserReviewResponse, AssistantHubUserReviewsResponse, AssistantHubVersion,
    AssistantHubVersionResponse, AssistantHubVersionsResponse, assistant_hub_config,
    get_assistant_hub_assistant, list_assistant_hub_assistants, list_assistant_hub_history,
    list_assistant_hub_reviews, list_my_assistant_hub_versions, list_review_assistant_hub_versions,
    preview_assistant_hub_submission_diff, review_assistant_hub_version,
    set_assistant_hub_version_current, set_assistant_hub_version_featured,
    set_assistant_hub_version_published, submit_assistant_hub_review, submit_assistant_hub_version,
    withdraw_assistant_hub_version,
};
use crate::server::api::v1beta::assistants::{
    ArchiveAssistantResponse, Assistant, AssistantFile, AssistantWithFiles, CreateAssistantRequest,
    CreateAssistantResponse, UpdateAssistantRequest, UpdateAssistantResponse, archive_assistant,
    create_assistant, get_assistant, list_assistants, update_assistant,
};
use crate::server::api::v1beta::delegated_run_retry::{
    __path_retry_delegated_run, NotRetryableError, NotRetryableState, RetryDelegatedRunRequest,
    RetryDelegatedRunResponse, RetryKind,
};
use crate::server::api::v1beta::mcp_servers::{
    CompleteMcpServerOauthResponse, DisconnectMcpServerOauthResponse, ListMcpServerToolsResponse,
    ListMcpServersResponse, McpAppViewResponse, McpServerStatus, McpServerStatusValue,
    McpServerTool, McpServerToolAnnotations, McpServerToolPolicy, McpServerToolUserDecision,
    StartMcpServerOauthResponse, complete_mcp_server_oauth, disconnect_mcp_server_oauth,
    get_mcp_server_app_view, list_mcp_server_tools, list_mcp_servers, start_mcp_server_oauth,
};
use crate::server::api::v1beta::me_profile_middleware::{MeProfile, UserProfile};
use crate::server::api::v1beta::message_streaming::{
    __path_abort_message_stream, __path_client_tool_park, __path_client_tool_result,
    __path_continue_message_sse, __path_edit_message_sse, __path_message_submit_sse,
    __path_react_to_task_result_sse, __path_regenerate_message_sse, __path_resume_message_sse,
    AbortStreamRequest, AbortStreamResponse, ActionFacetRequest, AlreadyContinuedError,
    CardChangedError, ChildrenWaitingError, ClientToolParkRequest, ClientToolParkResponse,
    ClientToolResultRequest, ClientToolResultResponse, CoveredByParentError, EditMessageRequest,
    EditMessageStreamingResponseMessage, GenerationRunningError, MessageSubmitRequest,
    MessageSubmitStreamingResponseMessage, NothingToReactError, ReactToTaskResultRequest,
    ResumeStreamRequest, VoiceReceiptRefusedError, abort_message_stream, client_tool_park,
    client_tool_result, continue_message_sse, edit_message_sse, message_submit_sse,
    platform_from_headers, react_to_task_result_sse, regenerate_message_sse, resume_message_sse,
};
use crate::server::api::v1beta::share_grants::{
    CreateShareGrantRequest, CreateShareGrantResponse, ListShareGrantsResponse, ShareGrant,
    create_share_grant, delete_share_grant, list_share_grants,
};
use crate::server::api::v1beta::share_links::{
    ResolveShareLinkResponse, SetShareLinkRequest, SetShareLinkResponse, ShareLink,
    ShareLinkForResourceResponse, ShareLinkQuery, get_share_link_for_resource, resolve_share_link,
    set_share_link,
};
use crate::server::api::v1beta::user_tool_approval_settings::{
    __path_apply_user_tool_approval_settings_batch, __path_create_user_tool_approval_setting,
    __path_deactivate_user_tool_approval_setting, __path_list_user_tool_approval_settings,
    apply_user_tool_approval_settings_batch, create_user_tool_approval_setting,
    deactivate_user_tool_approval_setting, list_user_tool_approval_settings,
};
use crate::services::file_storage::{
    ContentDispositionKind, SHAREPOINT_PROVIDER_ID, build_content_disposition,
};
use crate::services::genai::build_chat_options_for_completion;
use crate::services::sentry::log_internal_server_error;
use crate::services::template_rendering::consumers::error_report::ErrorReportRenderer;
use crate::services::template_rendering::contexts::chat_provider_headers::ChatProviderHeadersContext;
use crate::services::template_rendering::contexts::error_report::ErrorReportContext;
use crate::state::{AppState, ChatProviderConfigWithId};
use axum::extract::{DefaultBodyLimit, Path, State};
use axum::http::header::{
    CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE, InvalidHeaderValue,
    X_CONTENT_TYPE_OPTIONS,
};
use axum::http::{HeaderMap, HeaderValue, StatusCode};
use axum::response::IntoResponse;
use axum::routing::{get, post, put};
use axum::{Extension, Json, Router, middleware};
use axum_extra::extract::Multipart;
use base64::{Engine as _, engine::general_purpose::STANDARD as BASE64_STANDARD};
use chrono::{DateTime, FixedOffset};
use eyre::{Report, WrapErr, eyre};
use genai::chat::{ChatMessage as GenAiChatMessage, ChatRequest};
use sea_orm::EntityTrait;
use serde::{Deserialize, Deserializer, Serialize};
use sqlx::types::{Uuid, chrono};
use std::collections::{HashMap, HashSet};
use std::time::Duration;
use tower_http::limit::RequestBodyLimitLayer;
use tracing::instrument;
use utoipa::{OpenApi, ToSchema};
use utoipa_axum::router::OpenApiRouter;

const DEFAULT_MAX_BODY_LIMIT_BYTES: usize = 50 * 1024 * 1024; // 50MB
const GRAPH_API_BASE_URL: &str = "https://graph.microsoft.com/v1.0";
const MAX_PROFILE_PHOTO_BYTES: usize = 2 * 1024 * 1024;
const PROFILE_PHOTO_REQUEST_TIMEOUT: Duration = Duration::from_secs(3);

pub fn router(app_state: AppState) -> OpenApiRouter<AppState> {
    let max_upload_size = app_state
        .config
        .max_upload_size_bytes()
        .map(|v| v as usize)
        .unwrap_or(DEFAULT_MAX_BODY_LIMIT_BYTES);

    tracing::debug!(
        "Configured max file size: {}KB",
        max_upload_size as u64 / 1024
    );

    // One `Arc<AppState>` for the middlewares: cloning `AppState` per
    // middleware per request costs more than most handlers.
    let middleware_state = std::sync::Arc::new(app_state.clone());

    // build our application with a route
    let me_routes = Router::new()
        .route(
            "/assistant-pins",
            get(assistant_pins::assistant_pins).put(assistant_pins::set_assistant_pin),
        )
        .route("/profile", get(profile))
        .route("/profile/preferences", put(update_profile_preferences))
        .route("/facets", get(facets))
        .route("/starter-prompts", get(starter_prompts))
        .route("/disclaimers", get(disclaimers::list_disclaimers))
        .route(
            "/starting-assistant",
            get(starting_assistant::starting_assistant),
        )
        .route("/messages/submitstream", post(message_submit_sse))
        .route("/messages/regeneratestream", post(regenerate_message_sse))
        .route("/messages/editstream", post(edit_message_sse))
        .route("/messages/abortstream", post(abort_message_stream))
        .route("/messages/resumestream", post(resume_message_sse))
        .route("/messages/continuestream", post(continue_message_sse))
        .route("/messages/clienttoolresult", post(client_tool_result))
        .route("/messages/clienttoolpark", post(client_tool_park))
        .route(
            "/messages/{message_id}/explain",
            post(message_text_actions::explain_message_text),
        )
        .route("/client-operations", get(list_client_operations))
        .route("/client-operations/stream", get(executor_stream))
        .route(
            "/client-operations/{attempt_id}/claim",
            post(claim_client_operation),
        )
        .route(
            "/client-operations/{attempt_id}/result",
            post(complete_client_operation),
        )
        .route(
            "/client-operations/{attempt_id}/cancel",
            post(cancel_client_operation),
        )
        .route(
            "/client-operations/{attempt_id}/continue",
            post(continue_client_operation),
        )
        .route(
            "/mcp-tool-approval-settings",
            get(list_user_tool_approval_settings).post(create_user_tool_approval_setting),
        )
        .route(
            "/mcp-tool-approval-settings/batch",
            axum::routing::put(apply_user_tool_approval_settings_batch),
        )
        .route(
            "/mcp-tool-approval-settings/{setting_id}",
            axum::routing::delete(deactivate_user_tool_approval_setting),
        )
        .route(
            "/scheduled-items",
            get(scheduled_items::list_scheduled_items).post(scheduled_items::create_scheduled_item),
        )
        .route(
            "/scheduled-items/{item_id}",
            get(scheduled_items::get_scheduled_item)
                .put(scheduled_items::update_scheduled_item)
                .delete(scheduled_items::delete_scheduled_item),
        )
        .route(
            "/scheduled-items/{item_id}/cancel",
            post(scheduled_items::cancel_scheduled_item),
        )
        .route(
            "/scheduled-items/{item_id}/snooze",
            post(scheduled_items::snooze_scheduled_item),
        )
        .route(
            "/scheduled-templates",
            get(scheduled_items::list_scheduled_templates),
        )
        .route("/recent_chats", get(recent_chats))
        .route("/generating", get(generating_chats))
        .route("/frequent_assistants", get(frequent_assistants))
        .route("/chats", post(create_chat))
        .route("/chats/{chat_id}", get(chat_detail).put(update_chat))
        .route("/chats/{chat_id}/react", post(react_to_task_result_sse))
        .route(
            "/chats/{chat_id}/compact",
            post(chat_history_compaction::compact_chat),
        )
        .route(
            "/chats/{chat_id}/delegated_runs/{child_chat_id}/retry",
            post(delegated_run_retry::retry_delegated_run),
        )
        .route("/chats/archive_all", post(archive_all_chats_endpoint))
        .route(
            "/messages/{message_id}/speech",
            post(read_aloud::read_message_aloud),
        )
        .route(
            "/messages/{message_id}/approval-speech",
            post(read_aloud::speak_approval),
        )
        .route(
            "/messages/{message_id}/approval-voice-command",
            post(approval_voice_commands::interpret_approval_voice_command),
        )
        .route(
            "/approval-speech-style",
            get(approval_speech_style::approval_speech_style),
        )
        .route(
            "/reply-speech-style",
            get(reply_speech_style::reply_speech_style),
        )
        .route("/wait-lines", get(wait_lines::wait_lines))
        .route(
            "/spoken-language",
            get(spoken_language_settings::spoken_language),
        )
        .route(
            "/messages/{message_id}/progress-speech",
            post(wait_lines::progress_speech),
        )
        .route("/files", post(upload_file))
        .route("/files/link", post(link_file))
        .route(
            "/files/audio-transcriptions/socket",
            get(audio_transcription::audio_transcription_socket),
        )
        .route(
            "/audio-dictation/socket",
            get(audio_transcription::audio_dictation_socket),
        )
        .route("/models", get(available_models))
        .route("/mcp_servers", get(list_mcp_servers))
        .route(
            "/mcp-elicitations/{elicitation_id}",
            get(mcp_elicitations::get_mcp_elicitation),
        )
        .route(
            "/mcp-elicitations/{elicitation_id}/answer",
            post(mcp_elicitations::answer_mcp_elicitation),
        )
        .route("/mcp_servers/{server_id}/tools", get(list_mcp_server_tools))
        .route(
            "/mcp_servers/{server_id}/app_view",
            get(get_mcp_server_app_view),
        )
        .route(
            "/mcp_servers/{server_id}/oauth/start",
            post(start_mcp_server_oauth),
        )
        .route(
            "/mcp_servers/{server_id}/oauth/callback",
            get(complete_mcp_server_oauth),
        )
        .route(
            "/mcp_servers/{server_id}/oauth",
            axum::routing::delete(disconnect_mcp_server_oauth),
        )
        .route("/file-capabilities", get(file_capabilities))
        .route("/budget", get(budget::budget_status))
        .route(
            "/office-host-report",
            post(office_host_report::office_host_report),
        )
        .route(
            "/desktop-sidecar/organization-configuration",
            get(desktop_sidecar::organization_configuration),
        )
        .route(
            "/desktop-sidecar/ui-package-token",
            get(desktop_sidecar::ui_package_token),
        )
        .route(
            "/organization/users",
            get(entra_id::list_organization_users),
        )
        .route(
            "/organization/groups",
            get(entra_id::list_organization_groups),
        )
        .route_layer(middleware::from_fn_with_state(
            middleware_state.clone(),
            policy_engine_middleware::policy_engine_middleware,
        ))
        .route_layer(middleware::from_fn_with_state(
            middleware_state.clone(),
            me_profile_middleware::user_profile_middleware,
        ))
        // RequestBodyLimitLayer is used in addition to DefaultBodyLimit,
        // so we can already return a 413 error if we see a Content-Length that is too large.
        .layer(RequestBodyLimitLayer::new(max_upload_size * 10))
        .layer(DefaultBodyLimit::max(max_upload_size * 10));

    // authenticated routes that are not nested under /me
    // Should at a later time use a more generic middleware that can use a non-me profile as a Subject
    let authenticated_routes = Router::new()
        .route("/browser-inbox", get(browser_inbox::list))
        .route("/browser-inbox/{id}/dismiss", post(browser_inbox::dismiss))
        .route("/chats/{chat_id}/messages", get(chat_messages))
        .route("/chats/{chat_id}/archive", post(archive_chat_endpoint))
        .route("/chats/{chat_id}/unarchive", post(unarchive_chat_endpoint))
        .route(
            "/messages/{message_id}/feedback",
            put(submit_message_feedback).delete(delete_message_feedback),
        )
        .route("/files/{file_id}", get(get_file))
        .route("/files/{file_id}/preview", get(get_file_preview))
        .route(
            "/token_usage/estimate",
            // Token estimation accepts inline file payloads (`virtual_files`)
            // base64-encoded. The default Axum body cap is too small for
            // even a single max-size preview email; use the same budget as
            // `/me/files` so a max-size virtual file plus the rest of the
            // request fits comfortably.
            post(token_usage::token_usage_estimate)
                .layer(DefaultBodyLimit::max(max_upload_size * 10)),
        )
        .route("/prompt-optimizer", post(prompt_optimizer))
        // Assistants routes - manually registered for clarity and consistency
        .route(
            "/assistants/{assistant_id}/usage",
            get(assistant_usage::get_assistant_usage),
        )
        .route(
            "/assistants/{assistant_id}/transfer-recipients",
            get(assistant_ownership::list_transfer_recipients),
        )
        .route(
            "/assistants/{assistant_id}/transfer-ownership",
            post(assistant_ownership::transfer_assistant_ownership),
        )
        .route("/assistants", post(create_assistant))
        .route("/assistants", get(list_assistants))
        .route(
            "/me/chats/{chat_id}/assistant",
            get(assistants::get_chat_assistant),
        )
        .route("/assistants/{assistant_id}", get(get_assistant))
        .route("/assistants/{assistant_id}", put(update_assistant))
        .route(
            "/assistants/{assistant_id}/archive",
            post(archive_assistant),
        )
        .route("/assistant-hub/config", get(assistant_hub_config))
        .route(
            "/assistant-hub/assistants",
            get(list_assistant_hub_assistants),
        )
        .route(
            "/assistant-hub/assistants/{hub_assistant_id}",
            get(get_assistant_hub_assistant),
        )
        .route(
            "/assistant-hub/assistants/{hub_assistant_id}/reviews",
            get(list_assistant_hub_reviews),
        )
        .route(
            "/assistant-hub/assistants/{hub_assistant_id}/review",
            put(submit_assistant_hub_review),
        )
        .route(
            "/assistant-hub/assistants/{source_assistant_id}/submission-diff",
            post(preview_assistant_hub_submission_diff),
        )
        .route(
            "/assistant-hub/assistants/{source_assistant_id}/versions",
            post(submit_assistant_hub_version),
        )
        .route(
            "/assistant-hub/assistants/{hub_assistant_id}/history",
            get(list_assistant_hub_history),
        )
        .route(
            "/assistant-hub/my/versions",
            get(list_my_assistant_hub_versions),
        )
        .route(
            "/assistant-hub/review/versions",
            get(list_review_assistant_hub_versions),
        )
        .route(
            "/assistant-hub/versions/{version_id}/review",
            post(review_assistant_hub_version),
        )
        .route(
            "/assistant-hub/versions/{version_id}/withdraw",
            post(withdraw_assistant_hub_version),
        )
        .route(
            "/assistant-hub/versions/{version_id}/published",
            put(set_assistant_hub_version_published),
        )
        .route(
            "/assistant-hub/versions/{version_id}/current",
            put(set_assistant_hub_version_current),
        )
        .route(
            "/assistant-hub/versions/{version_id}/featured",
            put(set_assistant_hub_version_featured),
        )
        // Share grants routes
        .route("/share-grants", post(create_share_grant))
        .route("/share-grants", get(list_share_grants))
        .route(
            "/share-grants/{grant_id}",
            axum::routing::delete(delete_share_grant).put(share_grants::change_share_grant_role),
        )
        .route("/share-links", get(get_share_link_for_resource))
        .route("/share-links", put(set_share_link))
        .route("/share-links/{share_link_id}", get(resolve_share_link))
        .route(
            "/share-links/{share_link_id}/messages",
            get(share_links::share_link_messages),
        )
        // Sharepoint/OneDrive integration routes
        .route(
            "/integrations/sharepoint/search",
            get(sharepoint::search_sharepoint),
        )
        .route(
            "/integrations/sharepoint/all-drives",
            get(sharepoint::all_drives),
        )
        .route(
            "/integrations/sharepoint/drives/{drive_id}",
            get(sharepoint::get_drive_root),
        )
        .route(
            "/integrations/sharepoint/drives/{drive_id}/items/{item_id}",
            get(sharepoint::get_drive_item),
        )
        .route(
            "/integrations/sharepoint/drives/{drive_id}/items/{item_id}/children",
            get(sharepoint::get_drive_item_children),
        )
        // Exchange EWS proxy for the Outlook add-in (Exchange SE / on-prem).
        // Authorization carries the Erato session token (injected by
        // oauth2-proxy via `pass_authorization_header`) and is validated by
        // `user_profile_middleware` like every other integration route; the
        // Exchange callback token rides X-EWS-Authentication and is re-mapped
        // onto Authorization for the upstream EWS request by the handler.
        .route(
            "/integrations/ms-office/ews",
            // EWS SOAP payloads (e.g. attachment bytes) can exceed the default
            // body cap; use the same budget as `/me/files`.
            post(ms_office::ews_proxy).layer(DefaultBodyLimit::max(max_upload_size * 10)),
        )
        .route_layer(middleware::from_fn_with_state(
            middleware_state.clone(),
            policy_engine_middleware::policy_engine_middleware,
        ))
        .route_layer(middleware::from_fn_with_state(
            middleware_state.clone(),
            me_profile_middleware::user_profile_middleware,
        ));

    let app = Router::new()
        .route("/messages", get(messages))
        .route("/chats", get(chats))
        .route(
            "/desktop-sidecar/distribution",
            get(desktop_sidecar::distribution),
        )
        .route(
            "/desktop-sidecar/distribution/download",
            get(desktop_sidecar::download_distribution_artifact),
        )
        // Sidecars download the desktop UI package with the package token,
        // outside the user session.
        .route(
            "/desktop-sidecar/ui-package",
            get(desktop_sidecar::ui_package_archive),
        )
        .route(
            "/desktop-sidecar/ui-package/manifest.json",
            get(desktop_sidecar::ui_package_manifest),
        )
        // Phone apps read this before sign-in.
        .route("/mobile/description", get(mobile::description))
        .nest("/me", me_routes)
        .merge(authenticated_routes)
        .fallback(fallback);
    app.into()
}

#[derive(OpenApi)]
#[openapi(
    paths(
        messages,
        chats,
        profile,
        update_profile_preferences,
        facets,
        starter_prompts,
        disclaimers::list_disclaimers,
        chat_messages,
        submit_message_feedback,
        delete_message_feedback,
        recent_chats,
        generating_chats,
        frequent_assistants,
        upload_file,
        link_file,
        get_file,
        get_file_preview,
        message_submit_sse,
        regenerate_message_sse,
        edit_message_sse,
        abort_message_stream,
        resume_message_sse,
        continue_message_sse,
        react_to_task_result_sse,
        retry_delegated_run,
        client_tool_result,
        client_tool_park,
        list_client_operations,
        claim_client_operation,
        complete_client_operation,
        cancel_client_operation,
        continue_client_operation,
        executor_stream,
        list_user_tool_approval_settings,
        create_user_tool_approval_setting,
        apply_user_tool_approval_settings_batch,
        deactivate_user_tool_approval_setting,
        browser_inbox::list,
        browser_inbox::dismiss,
        scheduled_items::list_scheduled_items,
        scheduled_items::get_scheduled_item,
        scheduled_items::create_scheduled_item,
        scheduled_items::update_scheduled_item,
        scheduled_items::cancel_scheduled_item,
        scheduled_items::snooze_scheduled_item,
        scheduled_items::delete_scheduled_item,
        scheduled_items::list_scheduled_templates,
        create_chat,
        chat_detail,
        update_chat,
        archive_all_chats_endpoint,
        archive_chat_endpoint,
        unarchive_chat_endpoint,
        token_usage::token_usage_estimate,
        prompt_optimizer,
        read_aloud::read_message_aloud,
        read_aloud::speak_approval,
        approval_voice_commands::interpret_approval_voice_command,
        approval_speech_style::approval_speech_style,
        reply_speech_style::reply_speech_style,
        spoken_language_settings::spoken_language,
        wait_lines::wait_lines,
        wait_lines::progress_speech,
        message_text_actions::explain_message_text,
        chat_history_compaction::compact_chat,
        available_models,
        mcp_servers::list_mcp_servers,
        mcp_servers::list_mcp_server_tools,
        mcp_servers::get_mcp_server_app_view,
        mcp_elicitations::answer_mcp_elicitation,
        mcp_elicitations::get_mcp_elicitation,
        mcp_servers::start_mcp_server_oauth,
        mcp_servers::complete_mcp_server_oauth,
        mcp_servers::disconnect_mcp_server_oauth,
        file_capabilities,
        budget::budget_status,
        office_host_report::office_host_report,
        desktop_sidecar::organization_configuration,
        desktop_sidecar::distribution,
        desktop_sidecar::download_distribution_artifact,
        desktop_sidecar::ui_package_token,
        desktop_sidecar::ui_package_manifest,
        desktop_sidecar::ui_package_archive,
        mobile::description,
        assistant_usage::get_assistant_usage,
        assistants::create_assistant,
        assistants::list_assistants,
        assistants::get_assistant,
        assistants::get_chat_assistant,
        assistants::update_assistant,
        assistants::archive_assistant,
        assistant_ownership::list_transfer_recipients,
        assistant_ownership::transfer_assistant_ownership,
        assistant_hub::assistant_hub_config,
        assistant_hub::list_assistant_hub_assistants,
        assistant_hub::get_assistant_hub_assistant,
        assistant_hub::list_assistant_hub_reviews,
        assistant_hub::submit_assistant_hub_review,
        assistant_hub::preview_assistant_hub_submission_diff,
        assistant_hub::submit_assistant_hub_version,
        assistant_hub::list_assistant_hub_history,
        assistant_hub::list_my_assistant_hub_versions,
        assistant_hub::list_review_assistant_hub_versions,
        assistant_hub::review_assistant_hub_version,
        assistant_hub::withdraw_assistant_hub_version,
        assistant_hub::set_assistant_hub_version_published,
        assistant_hub::set_assistant_hub_version_current,
        assistant_hub::set_assistant_hub_version_featured,
        share_grants::create_share_grant,
        share_grants::list_share_grants,
        share_grants::delete_share_grant,
        share_grants::change_share_grant_role,
        share_links::get_share_link_for_resource,
        share_links::set_share_link,
        share_links::resolve_share_link,
        share_links::share_link_messages,
        ms_office::ews_proxy,
        sharepoint::all_drives,
        sharepoint::search::search_sharepoint,
        sharepoint::get_drive_root,
        sharepoint::get_drive_item,
        sharepoint::get_drive_item_children,
        entra_id::list_organization_users,
        entra_id::list_organization_groups,
        assistant_pins::assistant_pins,
        assistant_pins::set_assistant_pin,
        starting_assistant::starting_assistant
    ),
    components(schemas(
        Message,
        chat_history_compaction::CompactChatRequest,
        chat_history_compaction::CompactChatResponse,
        read_aloud::ReadAloudStreamEvent,
        read_aloud::ApprovalSpeechRequest,
        approval_voice_commands::ApprovalVoiceCommandRequest,
        crate::services::approval_voice_commands::VoiceCommand,
        crate::services::approval_voice_commands::VoiceMeaning,
        crate::services::approval_voice_commands::VoiceCommandSource,
        crate::services::approval_voice_commands::CardPiece,
        crate::services::approval_voice_commands::CardPieceRole,
        crate::services::approval_voice_commands::CardPieceState,
        approval_speech_style::ApprovalSpeechStyleResponse,
        approval_speech_style::ApprovalSpeechStyleSource,
        reply_speech_style::ReplySpeechStyleResponse,
        reply_speech_style::ReplySpeechStyleSource,
        spoken_language_settings::SpokenLanguageResponse,
        spoken_language_settings::SpokenLanguageSource,
        erato_config::reply_speech::ReplySpeechWording,
        wait_lines::WaitLinesResponse,
        wait_lines::WaitLinesSource,
        wait_lines::WaitLinesTiming,
        wait_lines::WaitLineAudio,
        wait_lines::WaitLineToolTemplates,
        wait_lines::ProgressSpeechRequest,
        erato_config::wait_lines::WaitLinesAmount,
        erato_config::wait_lines::WaitLineSlot,
        crate::config::ApprovalSpeechAmount,
        crate::config::ApprovalSpeechWording,
        Chat,
        RecentChat,
        FacetInfo,
        GlobalFacetSettings,
        ActionFacetInfo,
        ApprovalToolInfo,
        FacetsResponse,
        StarterPromptInfo,
        StarterPromptsResponse,
        ChatMessage,
        MentionedAssistant,
        ChatMessageStats,
        ChatMessagesResponse,
        RecentChatStats,
        RecentChatTypeFilter,
        ChatCreatedVia,
        RecentChatsResponse,
        GenerationChatState,
        GeneratingChat,
        GeneratingChatsResponse,
        FileUploadItem,
        FileUploadResponse,
        LinkFileRequest,
        SharepointProviderMetadata,
        MessageSubmitStreamingResponseMessage,
        UserProfile,
        UpdateProfilePreferencesRequest,
        MessageSubmitRequest,
        ActionFacetRequest,
        EditMessageRequest,
        EditMessageStreamingResponseMessage,
        AbortStreamRequest,
        AbortStreamResponse,
        GenerationRunningError,
        AlreadyContinuedError,
        CardChangedError,
        VoiceReceiptRefusedError,
        ChildrenWaitingError,
        CoveredByParentError,
        ReactToTaskResultRequest,
        NothingToReactError,
        RetryDelegatedRunRequest,
        RetryDelegatedRunResponse,
        RetryKind,
        NotRetryableError,
        NotRetryableState,
        crate::models::message::TaskResultInput,
        crate::models::message::GenerationInitiator,
        crate::models::message::ContentPartTaskResult,
        ResumeStreamRequest,
        ClientToolResultRequest,
        ClientToolResultResponse,
        ClientToolParkRequest,
        ClientToolParkResponse,
        CreateChatRequest,
        CreateChatResponse,
        UpdateChatRequest,
        UpdateChatResponse,
        ArchiveChatRequest,
        ArchiveChatResponse,
        UnarchiveChatResponse,
        ArchiveAllChatsResponse,
        ChatModel,
        McpServerStatusValue,
        McpServerStatus,
        ListMcpServersResponse,
        McpServerToolAnnotations,
        McpServerToolPolicy,
        McpServerToolUserDecision,
        crate::services::mcp_tool_approval::McpToolEffectiveState,
        McpServerTool,
        ListMcpServerToolsResponse,
        McpAppViewResponse,
        mcp_elicitations::McpElicitationAnswerRequest,
        mcp_elicitations::McpElicitationAnswerResponse,
        mcp_elicitations::McpElicitationStatusResponse,
        crate::services::mcp_elicitation::ElicitationAnswer,
        crate::services::mcp_elicitation::ElicitationStatus,
        crate::services::mcp_elicitation::CompletionOutcome,
        crate::services::mcp_elicitation::ElicitationPage,
        crate::services::mcp_elicitation::MessageSubmitStreamingResponseMcpElicitation,
        crate::models::message::ToolElicitationRecord,
        crate::models::message::ElicitationOutcome,
        StartMcpServerOauthResponse,
        CompleteMcpServerOauthResponse,
        DisconnectMcpServerOauthResponse,
        FileCapability,
        FileOperation,
        FileCapabilitiesQuery,
        FeedbackSentiment,
        MessageFeedbackRequest,
        MessageFeedback,
        Assistant,
        AssistantWithFiles,
        AssistantFile,
        CreateAssistantRequest,
        CreateAssistantResponse,
        UpdateAssistantRequest,
        UpdateAssistantResponse,
        ArchiveAssistantResponse,
        AssistantHubCategory,
        AssistantHubConfigResponse,
        AssistantHubAssistantSnapshot,
        AssistantHubSubmissionRequest,
        AssistantHubSubmissionDiffResponse,
        AssistantHubVersion,
        AssistantHubVersionResponse,
        AssistantHubVersionsResponse,
        AssistantHubReviewRequest,
        AssistantHubUserReviewRequest,
        AssistantHubReviewUser,
        AssistantHubUserReview,
        AssistantHubUserReviewResponse,
        AssistantHubUserReviewsResponse,
        AssistantHubSetPublishedRequest,
        AssistantHubSetFeaturedRequest,
        ShareGrant,
        CreateShareGrantRequest,
        CreateShareGrantResponse,
        ListShareGrantsResponse,
        ShareLink,
        ShareLinkForResourceResponse,
        ShareLinkQuery,
        SetShareLinkRequest,
        SetShareLinkResponse,
        ResolveShareLinkResponse,
        token_usage::TokenUsageRequest,
        token_usage::TokenUsageStats,
        token_usage::TokenUsageResponseFileItem,
        token_usage::TokenUsageResponse,
        PromptOptimizerRequest,
        PromptOptimizerResponse,
        message_text_actions::MessageExplainRequest,
        message_text_actions::MessageExplainTurn,
        message_text_actions::MessageExplainTurnRole,
        message_text_actions::MessageExplainStreamingResponseMessage,
        message_text_actions::MessageExplainTextDelta,
        message_text_actions::MessageExplainCompleted,
        message_text_actions::MessageExplainFailed,
        budget::BudgetStatusResponse,
        crate::services::budget::BudgetLimitError,
        crate::services::budget::BudgetLimitCode,
        office_host_report::OfficeHostReportRequest,
        crate::config::DesktopSidecarOrganizationConfigurationResponse,
        desktop_sidecar::DesktopSidecarDistributionResponse,
        desktop_sidecar::DesktopSidecarDistributionTargetResponse,
        desktop_sidecar::DesktopSidecarDistributionPlatformResponse,
        desktop_sidecar::DesktopSidecarDistributionFileResponse,
        desktop_sidecar::DesktopSidecarUiPackageTokenResponse,
        mobile::MobileDescription,
        mobile::MobileIntuneDescription,
        crate::config::BudgetCurrency,
        sharepoint::Drive,
        sharepoint::DriveItem,
        sharepoint::AllDrivesResponse,
        sharepoint::DriveItemsResponse,
        sharepoint::DriveItemResponse,
        sharepoint::SearchFileHit,
        sharepoint::SharepointSearchResponse,
        entra_id::OrganizationUser,
        entra_id::OrganizationUsersResponse,
        entra_id::OrganizationGroup,
        entra_id::OrganizationGroupsResponse,
        starting_assistant::StartingAssistantResponse,
        starting_assistant::StartingAssistantInfo,
        starting_assistant::StartingAssistantSource,
        scheduled_items::ScheduledItem,
        scheduled_items::ScheduledItemType,
        scheduled_items::ScheduledItemRequest,
        scheduled_items::ScheduledItemsResponse,
        scheduled_items::ScheduledItemsTab,
        scheduled_items::SnoozeScheduledItemRequest,
        scheduled_items::ScheduledItemError,
        scheduled_items::ScheduledItemErrorCode,
        scheduled_items::DeliveryChannelInfo,
        scheduled_items::DeliveryChannelStatus,
        scheduled_items::TimeZoneSource,
        scheduled_items::OccurrenceTime,
        scheduled_items::LastDelivery,
        scheduled_items::LastDeliveryOutcome,
        scheduled_items::LinkedChat,
        scheduled_items::ScheduledTemplate,
        scheduled_items::ScheduledTemplatesResponse,
        crate::services::scheduled_items::DisplayStatus,
        crate::services::scheduled_items::recurrence::Trigger,
        crate::services::scheduled_items::recurrence::RepeatRule,
        crate::services::scheduled_items::recurrence::RepeatEnd,
        crate::services::scheduled_items::recurrence::Frequency,
        crate::services::scheduled_items::recurrence::DayOfWeek
    ))
)]
pub struct ApiV1ApiDoc;

#[derive(Serialize, ToSchema)]
struct NotFound {
    error: String,
}

/// A chat model available to the user
#[derive(Debug, Serialize, ToSchema)]
pub struct ChatModel {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    reasoning_effort_options: Vec<crate::config::ModelReasoningEffort>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort_default: Option<crate::config::ModelReasoningEffort>,
    /// The unique ID of the chat provider
    chat_provider_id: String,
    /// The display name of the model shown to users
    model_display_name: String,
    /// Optional description of the model shown to users
    model_description: Option<String>,
    /// Optional icon identifier of the model shown to users
    model_icon: Option<String>,
}

pub async fn fallback() -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        Json(NotFound {
            error:
                "There is no API route under the path (or path + method combination) you provided."
                    .to_string(),
        }),
    )
}

async fn validate_efforts(
    state: &AppState,
    policy: &PolicyEngine,
    user: &MeProfile,
    changes: &HashMap<String, crate::models::chat::EffortChoice>,
) -> Result<(), (StatusCode, String)> {
    let models = available_models_for_me(state, policy, user)
        .await
        .map_err(|err| {
            (
                log_internal_server_error(err),
                "Could not load models".to_owned(),
            )
        })?;
    for (id, choice) in changes {
        if !models.iter().any(|model| {
            &model.chat_provider_id == id
                && !model.reasoning_effort_options.is_empty()
                && choice
                    .0
                    .is_none_or(|value| model.reasoning_effort_options.contains(&value))
        }) {
            return Err((
                StatusCode::BAD_REQUEST,
                format!("Reasoning effort choice unavailable for model {id}"),
            ));
        }
    }
    Ok(())
}

async fn available_models_for_me(
    app_state: &AppState,
    policy: &PolicyEngine,
    me_user: &MeProfile,
) -> Result<Vec<crate::state::AvailableModel>, Report> {
    let context = ChatProviderHeadersContext::new(&me_user.id, &me_user.id_token_claims);
    app_state
        .available_models_with_headers_context(
            policy,
            &me_user.to_subject(),
            &me_user.groups,
            Some(&context),
        )
        .await
}

#[utoipa::path(
    get,
    path = "/me/profile",
    responses(
        (status = OK, body = UserProfile),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn profile(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
) -> Result<Json<UserProfile>, StatusCode> {
    let mut profile = me_user.profile.clone();
    if profile.preference_default_chat_provider.is_some() {
        let models = available_models_for_me(&app_state, &policy, &me_user)
            .await
            .map_err(log_internal_server_error)?;
        profile.preference_default_chat_provider = app_state
            .effective_saved_model_id(profile.preference_default_chat_provider.as_deref(), &models);
    }
    enrich_profile_with_entra_id_photo(&app_state, &me_user, &mut profile).await;
    Ok(Json(profile))
}

async fn enrich_profile_with_entra_id_photo(
    app_state: &AppState,
    me_user: &MeProfile,
    profile: &mut UserProfile,
) {
    if profile.picture.is_some() {
        return;
    }

    if !app_state.config.integrations.entra_id.enabled {
        return;
    }

    if !is_entra_id_profile(&me_user.id_token_claims) {
        return;
    }

    let Some(access_token) = me_user.access_token.as_deref() else {
        tracing::debug!(
            "Skipping Entra ID profile photo enrichment because no forwarded access token is available"
        );
        return;
    };

    let http_client = match reqwest::Client::builder()
        .timeout(PROFILE_PHOTO_REQUEST_TIMEOUT)
        .build()
    {
        Ok(client) => client,
        Err(error) => {
            tracing::warn!(
                error = %error,
                "Failed to build HTTP client for Entra ID profile photo enrichment"
            );
            return;
        }
    };

    match fetch_entra_id_profile_photo_data_url(
        &http_client,
        GRAPH_API_BASE_URL,
        access_token,
        ProfilePhotoSubject::Me,
    )
    .await
    {
        Ok(Some(photo_data_url)) => {
            profile.picture = Some(photo_data_url);
        }
        Ok(None) => {}
        Err(error) => {
            tracing::warn!(
                error = ?error,
                "Failed to enrich user profile with Entra ID profile photo"
            );
        }
    }
}

fn is_entra_id_profile(id_token_claims: &serde_json::Value) -> bool {
    let issuer_matches = id_token_claims
        .get("iss")
        .and_then(|issuer| issuer.as_str())
        .is_some_and(|issuer| {
            issuer.contains("login.microsoftonline.")
                || issuer.contains("login.windows.net/")
                || issuer.contains("sts.windows.net/")
        });

    issuer_matches || id_token_claims.get("tid").is_some() || id_token_claims.get("oid").is_some()
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum ProfilePhotoSubject<'a> {
    Me,
    User(&'a str),
}

fn graph_profile_photo_path(subject: ProfilePhotoSubject<'_>) -> String {
    match subject {
        ProfilePhotoSubject::Me => "/me/photo/$value".to_string(),
        ProfilePhotoSubject::User(user_id) => {
            let encoded_user_id =
                url::form_urlencoded::byte_serialize(user_id.as_bytes()).collect::<String>();
            format!("/users/{encoded_user_id}/photo/$value")
        }
    }
}

async fn fetch_entra_id_profile_photo_data_url(
    http_client: &reqwest::Client,
    graph_api_base_url: &str,
    access_token: &str,
    subject: ProfilePhotoSubject<'_>,
) -> Result<Option<String>, Report> {
    let photo_url = format!(
        "{}{}",
        graph_api_base_url.trim_end_matches('/'),
        graph_profile_photo_path(subject)
    );
    let response = http_client
        .get(photo_url)
        .bearer_auth(access_token)
        .send()
        .await
        .wrap_err("Failed to request profile photo from Microsoft Graph")?;

    let status = response.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        tracing::debug!("No Entra ID profile photo is available in Microsoft Graph");
        return Ok(None);
    }

    if !status.is_success() {
        return Err(eyre!(
            "Microsoft Graph returned unsuccessful profile photo status: {}",
            status
        ));
    }

    let content_type = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .filter(|value| value.starts_with("image/"))
        .unwrap_or("image/jpeg")
        .to_string();
    let photo_bytes = response
        .bytes()
        .await
        .wrap_err("Failed to read profile photo from Microsoft Graph")?;

    if photo_bytes.len() > MAX_PROFILE_PHOTO_BYTES {
        return Err(eyre!(
            "Microsoft Graph profile photo is too large: {} bytes",
            photo_bytes.len()
        ));
    }

    let photo_base64 = BASE64_STANDARD.encode(photo_bytes);
    Ok(Some(format!("data:{content_type};base64,{photo_base64}")))
}

#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
pub struct UpdateProfilePreferencesRequest {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_tool_file_approval: Option<crate::config::ClientToolFileApproval>,
    /// Replaces all per-tool client tool decisions, keyed by qualified `namespace/name`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub client_tool_decisions:
        Option<std::collections::BTreeMap<String, models::user_preference::ClientToolDecision>>,
    /// Preferred name to address the user with.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_nickname: Option<Option<String>>,
    /// User's job title.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_job_title: Option<Option<String>>,
    /// Additional behaviour/style/tone preferences for the assistant.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_assistant_custom_instructions: Option<Option<String>>,
    /// Additional contextual information about the user for the assistant.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_assistant_additional_information: Option<Option<String>>,
    /// Preferred default chat provider/model ID for new chats.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_default_chat_provider: Option<Option<String>>,
    /// The user's own start-screen pick when it is a hub assistant, as an
    /// `assistant_hub_assistants.id` (NOT the clone's `assistants.id` — those
    /// go stale on every hub republish). Explicit `null` removes the pick and
    /// returns to inheriting any audience pin.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_starting_hub_assistant_id: Option<Option<String>>,
    /// The user's own start-screen pick when it is an assistant that was never
    /// published to the hub, as an `assistants.id`. Setting either pick field
    /// removes the other.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_starting_assistant_id: Option<Option<String>>,
    /// Set `true` to explicitly clear the start screen (welcome screen even
    /// though an audience pin exists), `false` to inherit again. Clearing
    /// also removes any own pick; picking also un-clears.
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_starting_assistant_cleared: Option<bool>,
    /// The client's IANA time zone (the browser's
    /// `Intl.DateTimeFormat().resolvedOptions().timeZone`). Clients report it
    /// when it differs from the profile's `preference_time_zone`; anything
    /// that is not an IANA zone name is rejected with 422.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false, example = "Europe/Berlin")]
    pub preference_time_zone: Option<String>,
    /// How much approval cards say aloud: `full` or `short`. Explicit
    /// `null` follows the organisation again. Kept even where the user may
    /// not choose, and then not used.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_approval_speech_amount: Option<Option<String>>,
    /// How approval cards are worded aloud: `precise` or `natural`, like the
    /// amount.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_approval_speech_wording: Option<Option<String>>,
    /// What the voice says while the user waits: `normal`, `long_only` or
    /// `off`, like the amount.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_wait_lines_amount: Option<Option<String>>,
    /// How replies are spoken in conversation: `natural` or `precise`, like
    /// the amount.
    #[serde(default, deserialize_with = "deserialize_patch_optional_string")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_reply_speech_wording: Option<Option<String>>,
    /// Whether the chat shows what the voice said in conversation; `null`
    /// follows the organisation again.
    #[serde(default, deserialize_with = "deserialize_patch_optional_bool")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_reply_speech_show_in_chat: Option<Option<bool>>,
    /// Whether replies are spoken in conversation; `null` follows the
    /// organisation again.
    #[serde(default, deserialize_with = "deserialize_patch_optional_bool")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_reply_speech_spoken: Option<Option<bool>>,
    /// Whether approval cards are read aloud in conversation; `null` follows
    /// the organisation again.
    #[serde(default, deserialize_with = "deserialize_patch_optional_bool")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preference_approval_speech_spoken: Option<Option<bool>>,
    /// The languages the user speaks in conversation, up to three ISO 639-1
    /// codes (`hi`, `en-GB`), first = main; `null` or `[]` follows the app
    /// language again. Any language code is taken, except one outside the
    /// allowed languages (see `GET /me/spoken-language`).
    #[serde(default, deserialize_with = "deserialize_patch_optional_list")]
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<Vec<String>>)]
    pub preference_spoken_languages: Option<Option<Vec<String>>>,
    /// The client's UI language as a BCP 47 tag, reported like the time zone.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false, example = "de")]
    pub preference_language: Option<String>,
}

fn deserialize_patch_optional_bool<'de, D>(
    deserializer: D,
) -> Result<Option<Option<bool>>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Some(Option::<bool>::deserialize(deserializer)?))
}

fn deserialize_patch_optional_list<'de, D>(
    deserializer: D,
) -> Result<Option<Option<Vec<String>>>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Some(Option::<Vec<String>>::deserialize(deserializer)?))
}

fn deserialize_patch_optional_string<'de, D>(
    deserializer: D,
) -> Result<Option<Option<String>>, D::Error>
where
    D: Deserializer<'de>,
{
    Ok(Some(Option::<String>::deserialize(deserializer)?))
}

/// Whether a preferences-upsert failure means the caller named a hub assistant
/// or an assistant that does not exist. Matching on the constraint name leaves
/// every other foreign-key failure classified as a server error.
fn is_starting_assistant_fk_violation(report: &Report) -> bool {
    report
        .downcast_ref::<sea_orm::DbErr>()
        .and_then(sea_orm::DbErr::sql_err)
        .is_some_and(|sql_err| {
            matches!(
                sql_err,
                sea_orm::SqlErr::ForeignKeyConstraintViolation(ref message)
                    if message.contains("starting_hub_assistant_id")
                        || message.contains("starting_assistant_id")
            )
        })
}

#[utoipa::path(
    put,
    path = "/me/profile/preferences",
    request_body = UpdateProfilePreferencesRequest,
    responses(
        (status = OK, body = UserProfile),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn update_profile_preferences(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Json(request): Json<UpdateProfilePreferencesRequest>,
) -> Result<Json<UserProfile>, StatusCode> {
    let user_id = Uuid::parse_str(&me_user.id).map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    // The picks arrive as string patches; reject a non-uuid rather than
    // silently storing nothing.
    let parse_pick = |patch: Option<Option<String>>| match patch {
        None => Ok(None),
        Some(None) => Ok(Some(None)),
        Some(Some(raw)) => Uuid::parse_str(&raw)
            .map(|id| Some(Some(id)))
            .map_err(|_| StatusCode::UNPROCESSABLE_ENTITY),
    };
    let starting_hub_assistant_id = parse_pick(request.preference_starting_hub_assistant_id)?;
    let starting_assistant_id = parse_pick(request.preference_starting_assistant_id)?;
    if let Some(decisions) = &request.client_tool_decisions
        && (decisions.len() > models::user_preference::MAX_CLIENT_TOOL_DECISIONS
            || !decisions
                .keys()
                .all(|name| models::user_preference::is_valid_qualified_tool_name(name)))
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    let time_zone = request
        .preference_time_zone
        .as_deref()
        .map(|zone| {
            models::user_preference::normalize_time_zone(zone)
                .ok_or(StatusCode::UNPROCESSABLE_ENTITY)
        })
        .transpose()?;
    let language = request
        .preference_language
        .as_deref()
        .map(|language| {
            models::user_preference::normalize_language(language)
                .ok_or(StatusCode::UNPROCESSABLE_ENTITY)
        })
        .transpose()?;

    fn style_patch<T: serde::de::DeserializeOwned>(
        patch: Option<Option<String>>,
    ) -> Result<Option<Option<T>>, StatusCode> {
        match patch {
            None => Ok(None),
            Some(None) => Ok(Some(None)),
            Some(Some(name)) => models::user_preference::parse_style_name(&name)
                .map(|value| Some(Some(value)))
                .ok_or(StatusCode::UNPROCESSABLE_ENTITY),
        }
    }
    let approval_speech_amount = style_patch(request.preference_approval_speech_amount)?;
    let approval_speech_wording = style_patch(request.preference_approval_speech_wording)?;
    let wait_lines_amount = style_patch(request.preference_wait_lines_amount)?;
    let reply_speech_wording = style_patch(request.preference_reply_speech_wording)?;
    let allowed = match &request.preference_spoken_languages {
        Some(Some(_)) => {
            let mut allowed = spoken_language_settings::resolve_for(&app_state, &me_user)
                .await
                .allowed;
            if !allowed.is_empty() {
                // A list saved while more was allowed can still be reordered.
                allowed.extend(
                    me_user
                        .preference_spoken_languages
                        .iter()
                        .flatten()
                        .cloned(),
                );
            }
            allowed
        }
        _ => Vec::new(),
    };
    let spoken_languages = request
        .preference_spoken_languages
        .map(|patch| {
            patch
                .map(|tags| {
                    models::user_preference::normalize_spoken_languages(&tags, &allowed)
                        .ok_or(StatusCode::UNPROCESSABLE_ENTITY)
                })
                .transpose()
                .map(|languages| languages.filter(|languages| !languages.is_empty()))
        })
        .transpose()?;

    let updated_prefs = models::user_preference::upsert_user_preferences(
        &app_state.db,
        &user_id,
        models::user_preference::UpdateUserPreferencesInput {
            client_tool_file_approval: request.client_tool_file_approval,
            client_tool_decisions: request.client_tool_decisions,
            nickname: request.preference_nickname,
            job_title: request.preference_job_title,
            assistant_custom_instructions: request.preference_assistant_custom_instructions,
            assistant_additional_information: request.preference_assistant_additional_information,
            default_chat_provider: request.preference_default_chat_provider,
            starting_hub_assistant_id,
            starting_assistant_id,
            starting_assistant_cleared: request.preference_starting_assistant_cleared,
            time_zone,
            language,
            approval_speech_amount,
            approval_speech_wording,
            wait_lines_amount,
            reply_speech_wording,
            reply_speech_show_in_chat: request.preference_reply_speech_show_in_chat,
            reply_speech_spoken: request.preference_reply_speech_spoken,
            approval_speech_spoken: request.preference_approval_speech_spoken,
            spoken_languages,
        },
    )
    .await
    .map_err(|report| {
        // A uuid naming a hub assistant that does not exist is the picker's
        // list-then-save race, and the same class of bad input as a malformed
        // uuid above. Catching it at the write rather than with a pre-flight
        // SELECT leaves no TOCTOU window.
        if is_starting_assistant_fk_violation(&report) {
            StatusCode::UNPROCESSABLE_ENTITY
        } else {
            tracing::error!("Failed to upsert user preferences: {report}");
            StatusCode::INTERNAL_SERVER_ERROR
        }
    })?;

    let mut profile = me_user.profile.clone();
    if let Some(value) = request.client_tool_file_approval {
        profile.client_tool_file_approval = value;
    }
    profile.preference_nickname = updated_prefs.nickname;
    profile.preference_job_title = updated_prefs.job_title;
    profile.preference_assistant_custom_instructions = updated_prefs.assistant_custom_instructions;
    profile.preference_assistant_additional_information =
        updated_prefs.assistant_additional_information;
    profile.preference_default_chat_provider = updated_prefs.default_chat_provider;
    if profile.preference_default_chat_provider.is_some() {
        let models = available_models_for_me(&app_state, &policy, &me_user)
            .await
            .map_err(log_internal_server_error)?;
        profile.preference_default_chat_provider = app_state
            .effective_saved_model_id(profile.preference_default_chat_provider.as_deref(), &models);
    }
    profile.preference_starting_hub_assistant_id = updated_prefs
        .starting_hub_assistant_id
        .map(|id| id.to_string());
    profile.preference_starting_assistant_id =
        updated_prefs.starting_assistant_id.map(|id| id.to_string());
    profile.preference_starting_assistant_cleared = updated_prefs.starting_assistant_cleared;
    profile.preference_time_zone = updated_prefs.time_zone;
    profile.preference_language = updated_prefs.language;
    profile.preference_approval_speech_amount = updated_prefs
        .approval_speech_amount
        .as_deref()
        .and_then(models::user_preference::parse_style_name);
    profile.preference_approval_speech_wording = updated_prefs
        .approval_speech_wording
        .as_deref()
        .and_then(models::user_preference::parse_style_name);
    profile.preference_wait_lines_amount = updated_prefs
        .wait_lines_amount
        .as_deref()
        .and_then(models::user_preference::parse_style_name);
    profile.preference_reply_speech_wording = updated_prefs
        .reply_speech_wording
        .as_deref()
        .and_then(models::user_preference::parse_style_name);
    profile.preference_reply_speech_show_in_chat = updated_prefs.reply_speech_show_in_chat;
    profile.preference_reply_speech_spoken = updated_prefs.reply_speech_spoken;
    profile.preference_approval_speech_spoken = updated_prefs.approval_speech_spoken;
    profile.preference_spoken_languages =
        models::user_preference::stored_spoken_languages(updated_prefs.spoken_languages);
    profile.client_tool_decisions = models::user_preference::client_tool_decisions_from_json(
        &updated_prefs.client_tool_decisions,
    );

    Ok(Json(profile))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FacetInfo {
    #[serde(skip_serializing_if = "Option::is_none")]
    reasoning_effort: Option<crate::config::ModelReasoningEffort>,
    id: String,
    display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    icon: Option<String>,
    default_enabled: bool,
    /// Whether this facet's indicator shows its display name. Absent: follow
    /// `show_facet_indicator_with_display_name` of the global settings.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    show_indicator_with_display_name: Option<bool>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct GlobalFacetSettings {
    /// Whether one or multiple facets may be selected
    only_single_facet: bool,
    /// Whether to show facet indicator with display name
    show_facet_indicator_with_display_name: bool,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct ActionFacetInfo {
    id: String,
    /// Argument keys accepted by this facet. Clients can gate optional context on this list.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    allowed_args: Vec<String>,
    /// Human readable name for the facet, e.g. for client settings UIs.
    display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    platform: Option<String>,
    /// Fixed identifiers of client-side actions the model may propose via the
    /// `propose_client_action` tool when this facet is active. The client
    /// must only execute actions from this list: through the server's call
    /// of the action's tool once the user decided, or on a click on the
    /// action's button.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    client_actions: Vec<String>,
    /// The facet's configured `presentation`, `render_buttons` when unset.
    /// Kept for older clients; current clients do not read it, as a proposed
    /// action follows the user's decision for its tool. Present only when
    /// `client_actions` is non-empty.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    presentation: Option<String>,
    /// Subset of `client_actions` the deployment enforces a per-use
    /// confirmation for: in this facet the server asks every time for a call
    /// that carries out one of these actions and offers no "always allow"
    /// for it. Users may still deny them entirely.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    client_actions_always_ask: Vec<String>,
    /// Per action: `device` (the default for actions not listed) or
    /// `session_document`. Read only to carry the client's old on-device
    /// decisions over to the server once: an "always allow" for a
    /// `session_document` action held for one session and document and is
    /// not carried over.
    #[serde(skip_serializing_if = "HashMap::is_empty", default)]
    grant_scope: HashMap<String, String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct FacetsResponse {
    global_facet_settings: GlobalFacetSettings,
    facets: Vec<FacetInfo>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    action_facets: Vec<ActionFacetInfo>,
    /// The tools the server calls to apply a change the user approves, which
    /// the listed facets can reach. Clients list them in the user's tool
    /// settings, and offer the server's decision flow where one is listed.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    approval_tools: Vec<ApprovalToolInfo>,
}

/// A server-called tool whose calls the user decides on.
#[derive(Debug, Serialize, ToSchema)]
pub struct ApprovalToolInfo {
    /// `namespace/name`, the key of its stored decision.
    qualified_name: String,
    /// What the tool does, in the package's words. A client that can name the
    /// change from `label` in the user's language shows that instead.
    title: String,
    /// The change in the same terms as a tool call's label (`action` and
    /// `object_kind`), when the tool has one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    label: Option<crate::models::message::ToolCallLabel>,
    /// `user_decision` (Ask, Always or Never) or `every_call`, which asks
    /// every time and offers no Always.
    approval: String,
    /// The action facet action ids the tool carries out, such as
    /// `outlook.reply`: a client's own decisions for these actions now follow
    /// the tool's decision.
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    client_actions: Vec<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StarterPromptInfo {
    id: String,
    title: String,
    subtitle: String,
    prompt: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    icon: Option<String>,
    #[serde(skip_serializing_if = "Vec::is_empty", default)]
    selected_facets: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    chat_provider: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct StarterPromptsResponse {
    starter_prompts: Vec<StarterPromptInfo>,
}

#[utoipa::path(
    get,
    path = "/me/facets",
    responses(
        (status = OK, body = FacetsResponse),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn facets(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
) -> Result<Json<FacetsResponse>, StatusCode> {
    let config = &app_state.config.facets;
    let authorized_facet_ids: HashSet<String> = policy
        .filter_authorized_facet_ids(
            &me_user.to_subject(),
            &me_user.groups,
            &config.facets.keys().cloned().collect::<Vec<_>>(),
        )
        .await
        .map_err(log_internal_server_error)?
        .into_iter()
        .collect();
    let mut facets = Vec::new();
    let mut seen = HashSet::new();

    for facet_id in &config.priority_order {
        if authorized_facet_ids.contains(facet_id)
            && let Some(facet) = config.facets.get(facet_id)
        {
            // Hidden baseline facets never appear in the pool.
            if facet.hidden {
                continue;
            }
            let default_enabled = config.default_selected_facets.contains(facet_id);
            facets.push(FacetInfo {
                reasoning_effort: facet
                    .model_settings
                    .reasoning_effort
                    .filter(|_| app_state.config.frontend.enable_reasoning_effort_picker),
                id: facet_id.clone(),
                display_name: facet.display_name.clone(),
                icon: facet.icon.clone(),
                default_enabled,
                show_indicator_with_display_name: facet.show_indicator_with_display_name,
            });
            seen.insert(facet_id.clone());
        }
    }

    let mut remaining: Vec<String> = config
        .facets
        .iter()
        .filter(|(facet_id, facet)| {
            authorized_facet_ids.contains(*facet_id) && !seen.contains(*facet_id) && !facet.hidden
        })
        .map(|(facet_id, _)| facet_id.clone())
        .collect();
    remaining.sort();
    for facet_id in remaining {
        if let Some(facet) = config.facets.get(&facet_id) {
            let default_enabled = config.default_selected_facets.contains(&facet_id);
            facets.push(FacetInfo {
                reasoning_effort: facet
                    .model_settings
                    .reasoning_effort
                    .filter(|_| app_state.config.frontend.enable_reasoning_effort_picker),
                id: facet_id,
                display_name: facet.display_name.clone(),
                icon: facet.icon.clone(),
                default_enabled,
                show_indicator_with_display_name: facet.show_indicator_with_display_name,
            });
        }
    }

    let mut action_facets: Vec<ActionFacetInfo> = app_state
        .config
        .action_facets
        .facets
        .iter()
        .map(|(id, af)| ActionFacetInfo {
            id: id.clone(),
            allowed_args: af.allowed_args.clone(),
            display_name: af.display_name.clone(),
            platform: af.platform.clone(),
            client_actions: af.client_actions.clone(),
            presentation: (!af.client_actions.is_empty()).then(|| {
                af.presentation
                    .clone()
                    .unwrap_or_else(|| "render_buttons".to_string())
            }),
            client_actions_always_ask: af.client_actions_always_ask.clone(),
            grant_scope: af.grant_scope.clone(),
        })
        .collect();
    action_facets.sort_by(|a, b| a.id.cmp(&b.id));
    let approval_tools = approval_tools(&app_state.config, &authorized_facet_ids);

    Ok(Json(FacetsResponse {
        global_facet_settings: GlobalFacetSettings {
            only_single_facet: config.only_single_facet,
            show_facet_indicator_with_display_name: config.show_facet_indicator_with_display_name,
        },
        facets,
        action_facets,
        approval_tools,
    }))
}

/// The server-called tools a facet the user may use reaches: through a
/// submission one of its allowlists selects, or through an action it lists.
fn approval_tools(
    config: &crate::config::AppConfig,
    authorized_facet_ids: &HashSet<String>,
) -> Vec<ApprovalToolInfo> {
    use crate::config::{ClientToolApproval, ClientToolCalledBy};
    let mut allowlists: Vec<&[String]> = vec![&config.facets.tool_call_allowlist];
    allowlists.extend(
        config
            .facets
            .facets
            .iter()
            .filter(|(id, _)| authorized_facet_ids.contains(*id))
            .map(|(_, facet)| facet.tool_call_allowlist.as_slice()),
    );
    allowlists.extend(
        config
            .action_facets
            .facets
            .values()
            .map(|facet| facet.tool_call_allowlist.as_slice()),
    );
    let tools = &config.client_tools.tools;
    let mut listed: Vec<ApprovalToolInfo> = tools
        .values()
        .filter(|tool| {
            tool.called_by == ClientToolCalledBy::Server
                && tool.approval != ClientToolApproval::None
        })
        .filter(|tool| {
            let by_submission = tools.values().any(|submission| {
                submission.submission.is_some()
                    && tool.follows_tool.as_ref() == Some(&submission.qualified_name())
                    && allowlists.iter().any(|allowlist| {
                        message_streaming::is_qualified_tool_allowed(
                            submission.namespace_or_default(),
                            &submission.name,
                            allowlist,
                        )
                    })
            });
            let by_action = config.action_facets.facets.values().any(|facet| {
                facet
                    .client_actions
                    .iter()
                    .any(|action| tool.client_actions.contains(action))
            });
            by_submission || by_action
        })
        .map(|tool| ApprovalToolInfo {
            qualified_name: tool.qualified_name(),
            title: tool.description.clone(),
            label: crate::services::tool_display::client_tool_call_display(
                tool,
                &serde_json::json!({}),
            )
            .label,
            approval: match tool.approval {
                ClientToolApproval::EveryCall => "every_call",
                _ => "user_decision",
            }
            .to_string(),
            client_actions: tool.client_actions.clone(),
        })
        .collect();
    listed.sort_by(|a, b| a.qualified_name.cmp(&b.qualified_name));
    listed
}

#[utoipa::path(
    get,
    path = "/me/starter-prompts",
    responses(
        (status = OK, body = StarterPromptsResponse),
        (status = NOT_FOUND, description = "When starter prompts are disabled"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn starter_prompts(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
) -> Result<Json<StarterPromptsResponse>, StatusCode> {
    let config = &app_state.config.starter_prompts;
    if !config.enabled {
        return Err(StatusCode::NOT_FOUND);
    }

    let mut starter_prompts = Vec::new();
    let mut seen = HashSet::new();

    for starter_prompt_id in &config.priority_order {
        if let Some(starter_prompt) = config.prompts.get(starter_prompt_id) {
            starter_prompts.push(
                build_starter_prompt_info(
                    &app_state,
                    &policy,
                    &me_user.to_subject(),
                    &me_user.groups,
                    &me_user.preferred_language,
                    starter_prompt_id,
                    starter_prompt,
                )
                .await?,
            );
            seen.insert(starter_prompt_id.clone());
        }
    }

    let mut remaining: Vec<String> = config
        .prompts
        .keys()
        .filter(|starter_prompt_id| !seen.contains(*starter_prompt_id))
        .cloned()
        .collect();
    remaining.sort();
    for starter_prompt_id in remaining {
        if let Some(starter_prompt) = config.prompts.get(&starter_prompt_id) {
            starter_prompts.push(
                build_starter_prompt_info(
                    &app_state,
                    &policy,
                    &me_user.to_subject(),
                    &me_user.groups,
                    &me_user.preferred_language,
                    &starter_prompt_id,
                    starter_prompt,
                )
                .await?,
            );
        }
    }

    Ok(Json(StarterPromptsResponse { starter_prompts }))
}

async fn build_starter_prompt_info(
    app_state: &AppState,
    policy: &PolicyEngine,
    subject: &Subject,
    user_groups: &[String],
    preferred_language: &str,
    starter_prompt_id: &str,
    starter_prompt: &crate::config::StarterPromptConfig,
) -> Result<StarterPromptInfo, StatusCode> {
    let prompt_source =
        resolve_starter_prompt_source_for_locale(starter_prompt, preferred_language);
    let prompt = app_state
        .resolve_prompt_source(prompt_source)
        .await
        .map_err(|error| {
            tracing::error!(
                "Failed to resolve starter prompt '{}': {}",
                starter_prompt_id,
                error
            );
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let available_facet_ids: HashSet<String> = policy
        .filter_authorized_facet_ids(
            subject,
            user_groups,
            &app_state
                .config
                .facets
                .facets
                .keys()
                .cloned()
                .collect::<Vec<_>>(),
        )
        .await
        .map_err(log_internal_server_error)?
        .into_iter()
        .collect();
    let selected_facets = starter_prompt
        .selected_facets
        .iter()
        .filter(|facet_id| available_facet_ids.contains(*facet_id))
        .cloned()
        .collect();

    let chat_provider = match starter_prompt
        .chat_provider
        .as_deref()
        .and_then(|id| app_state.config.resolve_chat_provider_id(id).ok())
    {
        Some(id) => {
            let id = id.to_string();
            policy
                .filter_authorized_chat_provider_ids(
                    subject,
                    user_groups,
                    std::slice::from_ref(&id),
                )
                .await
                .map_err(log_internal_server_error)?
                .into_iter()
                .find(|allowed| allowed == &id)
        }
        None => None,
    };

    Ok(StarterPromptInfo {
        id: starter_prompt_id.to_string(),
        title: starter_prompt.title.clone(),
        subtitle: starter_prompt.subtitle.clone(),
        prompt,
        icon: starter_prompt.icon.clone(),
        selected_facets,
        chat_provider,
    })
}

fn resolve_starter_prompt_source_for_locale<'a>(
    starter_prompt: &'a crate::config::StarterPromptConfig,
    preferred_language: &str,
) -> &'a crate::config::PromptSourceSpecification {
    if let Some(localized_prompt) =
        find_localized_prompt_source(&starter_prompt.localized_prompts, preferred_language)
    {
        return localized_prompt;
    }

    &starter_prompt.prompt
}

fn find_localized_prompt_source<'a>(
    localized_prompts: &'a HashMap<String, crate::config::PromptSourceSpecification>,
    preferred_language: &str,
) -> Option<&'a crate::config::PromptSourceSpecification> {
    let normalized_preferred_language = preferred_language.trim().to_ascii_lowercase();
    if normalized_preferred_language.is_empty() {
        return None;
    }

    find_prompt_source_by_locale_key(localized_prompts, &normalized_preferred_language).or_else(
        || {
            normalized_preferred_language
                .split_once('-')
                .and_then(|(base_language, _)| {
                    find_prompt_source_by_locale_key(localized_prompts, base_language)
                })
        },
    )
}

fn find_prompt_source_by_locale_key<'a>(
    localized_prompts: &'a HashMap<String, crate::config::PromptSourceSpecification>,
    locale: &str,
) -> Option<&'a crate::config::PromptSourceSpecification> {
    localized_prompts
        .iter()
        .find(|(configured_locale, _)| configured_locale.to_ascii_lowercase() == locale)
        .map(|(_, prompt_source)| prompt_source)
}

#[derive(Serialize, ToSchema)]
pub struct Message {
    id: String,
}

#[deprecated = "Use RecentChat with /me/recent_chats instead"]
#[derive(Serialize, ToSchema)]
pub struct Chat {
    id: String,
}

#[derive(Debug, ToSchema, Serialize)]
pub struct RecentChat {
    id: String,
    /// Title of the chat as generated by summary automation.
    title_by_summary: Option<String>,
    /// Title of the chat as explicitly provided by the user.
    title_by_user_provided: Option<String>,
    /// Resolved chat title where user-provided title takes precedence over summary title.
    title_resolved: String,
    /// Time of the last message in the chat.
    last_message_at: DateTime<FixedOffset>,
    /// Files uploaded to this chat
    file_uploads: Vec<FileReference>,
    /// When this chat was archived by the user.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    archived_at: Option<DateTime<FixedOffset>>,
    /// Whether this chat is pinned by its owner.
    is_pinned: bool,
    /// Whether the model may be offered MCP write tools and client actions
    /// in this chat. Off, only tools the server marks read-only are offered.
    mcp_write_tools_enabled: bool,
    /// MCP servers the user switched off for this chat; their tools are not
    /// offered to the model.
    disabled_mcp_server_ids: Vec<String>,
    /// `server/tool` patterns of MCP tools the user switched off for this
    /// chat; matching tools are not offered to the model.
    disabled_mcp_tools: Vec<String>,
    /// The chat provider ID used for the most recent message
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    last_chat_provider_id: Option<String>,
    /// The facets selected for the most recent message
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    last_selected_facets: Option<Vec<String>>,
    /// The model information for the most recent message, if available
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    last_model: Option<ChatModel>,
    /// Whether the current user can edit this chat (e.g., edit messages)
    ///
    /// NOTE: Currently this is true only for the chat owner. In the future,
    /// this may include collaborators/roles/policy-based permissions.
    can_edit: bool,
    /// The assistant ID if this chat is based on an assistant
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    assistant_id: Option<String>,
    /// The name of the assistant if this chat is based on an assistant
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    assistant_name: Option<String>,
    /// Start time of the chat's generation, present only while it is running
    /// with a fresh heartbeat
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    active_generation_started_at: Option<DateTime<FixedOffset>>,
    /// Present while the chat's generation is stopped on an MCP tool approval
    /// awaiting the user's decision
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pending_tool_approval_at: Option<DateTime<FixedOffset>>,
    /// Set with `pending_tool_approval_at` when the stop has nothing for the
    /// user to decide: it waits for a connected app or for its tasks.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pending_approval_waiting_only: bool,
    /// Provenance kind when the chat was spawned from another chat (e.g.
    /// `delegation` for a delegated run). Clients derive "is delegated run"
    /// from this value.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    provenance_kind: Option<String>,
    /// How a delegated run was dispatched. Present only for delegation
    /// provenance, and only for a detached run: `background`, whose result
    /// never flows back to the origin turn, or `async`, whose result is
    /// delivered into the origin chat later as its own row. An awaited run
    /// omits it, since its answer already returned inline.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false, example = "background")]
    provenance_run_mode: Option<String>,
    /// The origin chat this chat was spawned from, if any. May reference a
    /// deleted chat.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    origin_chat_id: Option<String>,
    /// Resolved display title of the origin chat; absent when the origin no
    /// longer exists.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    origin_chat_title: Option<String>,
    /// The assistant bound to the origin chat at spawn time, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    origin_assistant_id: Option<String>,
    /// Terminal outcome of a delegated run: `completed` when the run landed a
    /// clean assistant answer, `failed` when it did not (unanswered, errored,
    /// or killed). Absent while the run is live and for chats that are not
    /// delegated runs. Derived from the chat's own content, so it stays
    /// accurate long after the live generation status expires — a fresh
    /// client sees the terminal state without ever having observed the run.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false, example = "completed")]
    delegated_run_outcome: Option<String>,
    /// Whether any async delegated run spawned from this chat is still owed
    /// back to it — unfinished, or holding an undelivered result. Clients use
    /// this to keep the generation-status poll alive while a detached run is
    /// outstanding. Always present.
    delegated_runs_in_flight: bool,
    /// The failed delegated run this one was started to replace. Present only
    /// on a retry child. Clients use it to swap a failed run's retry button for
    /// a link to the run that replaced it, durably - it survives a reload,
    /// where component state would not.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    retry_of: Option<String>,
    /// Surface the chat was created from. `legacy` for chats that predate
    /// recording it and could not be attributed afterwards.
    created_via: ChatCreatedVia,
}

/// A single chat, for surfaces that open one directly rather than picking it
/// out of a listing.
///
/// Delegated runs are why this exists: `/me/recent_chats` hides them unless
/// asked for, so a client that follows a link into one has no listing row to
/// read its provenance and run parameters from.
#[derive(Debug, ToSchema, Serialize)]
pub struct ChatDetail {
    #[serde(skip_serializing_if = "HashMap::is_empty")]
    reasoning_efforts: HashMap<String, crate::config::ModelReasoningEffort>,
    /// Provider used by the latest active-thread generation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    last_chat_provider_id: Option<String>,
    /// Enabled facets of the latest active-thread generation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    last_selected_facets: Option<Vec<String>>,
    id: String,
    /// Title of the chat as generated by summary automation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    title_by_summary: Option<String>,
    /// Title of the chat as explicitly provided by the user.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    title_by_user_provided: Option<String>,
    /// Resolved chat title where user-provided title takes precedence over
    /// summary title.
    title_resolved: String,
    /// When this chat was archived by the user, or by the archive cascade of
    /// the chat that spawned it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    archived_at: Option<DateTime<FixedOffset>>,
    /// Whether this chat is pinned by its owner.
    is_pinned: bool,
    /// Whether the model may be offered MCP write tools and client actions
    /// in this chat. Off, only tools the server marks read-only are offered.
    mcp_write_tools_enabled: bool,
    /// MCP servers the user switched off for this chat; their tools are not
    /// offered to the model.
    disabled_mcp_server_ids: Vec<String>,
    /// `server/tool` patterns of MCP tools the user switched off for this
    /// chat; matching tools are not offered to the model.
    disabled_mcp_tools: Vec<String>,
    /// Whether the current user can edit this chat.
    can_edit: bool,
    /// The assistant ID if this chat is based on an assistant.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    assistant_id: Option<String>,
    /// The name of the assistant if this chat is based on an assistant.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    assistant_name: Option<String>,
    /// Provenance kind when the chat was spawned from another chat (e.g.
    /// `delegation` for a delegated run). Clients derive "is delegated run"
    /// from this value.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    provenance_kind: Option<String>,
    /// The origin chat this chat was spawned from, if any. May reference a
    /// deleted chat.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    origin_chat_id: Option<String>,
    /// Resolved display title of the origin chat; absent when the origin no
    /// longer exists.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    origin_chat_title: Option<String>,
    /// The assistant bound to the origin chat at spawn time, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    origin_assistant_id: Option<String>,
    /// Delegated runs only: when the owner first wrote into the run
    /// themselves, taking it over from the conversation that dispatched it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    adopted_at: Option<DateTime<FixedOffset>>,
    /// Delegated runs only: the result shape the dispatching model asked for.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    expected_output: Option<String>,
    /// Delegated runs only: the limits the delegate was told to work within.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    constraints: Option<String>,
    /// Surface the chat was created from.
    created_via: ChatCreatedVia,
}

/// Sentiment for message feedback
#[derive(Debug, ToSchema, Serialize, Deserialize, Clone)]
#[serde(rename_all = "lowercase")]
pub enum FeedbackSentiment {
    Positive,
    Negative,
}

impl From<String> for FeedbackSentiment {
    fn from(s: String) -> Self {
        match s.as_str() {
            "positive" => FeedbackSentiment::Positive,
            "negative" => FeedbackSentiment::Negative,
            _ => FeedbackSentiment::Positive, // Default fallback
        }
    }
}

impl From<FeedbackSentiment> for String {
    fn from(sentiment: FeedbackSentiment) -> Self {
        match sentiment {
            FeedbackSentiment::Positive => "positive".to_string(),
            FeedbackSentiment::Negative => "negative".to_string(),
        }
    }
}

/// Request to submit or update message feedback
#[derive(Debug, ToSchema, Deserialize)]
pub struct MessageFeedbackRequest {
    /// Sentiment of the feedback (positive or negative)
    sentiment: FeedbackSentiment,
    /// Optional comment text
    #[serde(skip_serializing_if = "Option::is_none")]
    comment: Option<String>,
}

/// Message feedback response
#[derive(Debug, Clone, ToSchema, Serialize, Deserialize)]
pub struct MessageFeedback {
    /// The unique ID of the feedback
    id: String,
    /// Sentiment of the feedback
    sentiment: FeedbackSentiment,
    /// Optional comment text
    #[serde(skip_serializing_if = "Option::is_none")]
    comment: Option<String>,
    /// When the feedback was created
    created_at: DateTime<FixedOffset>,
    /// When the feedback was last updated
    updated_at: DateTime<FixedOffset>,
}

/// An assistant the user @-mentioned in a message, resolved for display.
#[derive(Debug, Clone, ToSchema, Serialize, Deserialize)]
pub struct MentionedAssistant {
    /// The unique ID of the mentioned assistant
    id: String,
    /// The assistant's display name at read time
    name: String,
}

/// A message in a chat
#[derive(Debug, Clone, ToSchema, Serialize, Deserialize)]
pub struct ChatMessage {
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    submission_outcome: Option<crate::services::submission_correction::SubmissionOutcome>,
    /// The unique ID of the message
    id: String,
    /// The ID of the chat this message belongs to
    chat_id: String,
    /// Role of the message sender. May be on of "user", "assistant", "system"
    role: String,
    /// The chat provider used to generate this message, if available.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    chat_provider_id: Option<String>,
    /// Historical display name for the provider that generated this message.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    chat_provider_display_name: Option<String>,
    /// The text content of the message
    content: Vec<ContentPart>,
    /// Optional error information if generation failed
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    error: Option<GenerationErrorType>,
    /// Rendered copyable error report if generation failed
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    error_report: Option<String>,
    /// MCP server IDs that were unavailable while preparing this generation
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    mcp_servers_unavailable: Option<Vec<String>>,
    /// MCP server IDs skipped for this generation because the requesting user
    /// has not completed the server's OAuth authorization yet
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    mcp_servers_needing_auth: Option<Vec<String>>,
    /// MCP server IDs whose tools were withheld from this generation because
    /// the user switched the server off for the chat
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    mcp_servers_disabled_by_user: Option<Vec<String>>,
    /// `server/tool` names of MCP tools withheld from this generation because
    /// the user switched the tool off for the chat
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    mcp_tools_disabled_by_user: Option<Vec<String>>,
    /// When the message was created
    created_at: DateTime<FixedOffset>,
    /// When the message was last updated
    updated_at: DateTime<FixedOffset>,
    /// The ID of the previous message in the thread, if any
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    previous_message_id: Option<String>,
    /// The unique ID of the sibling message, if any
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    sibling_message_id: Option<String>,
    /// Whether this message is in the active thread
    is_message_in_active_thread: bool,
    /// The IDs of the files that were used to generate this message
    input_files_ids: Vec<String>,
    /// Resolved file objects for all input_files_ids
    files: Vec<FileUploadItem>,
    /// Optional feedback for this message
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    feedback: Option<MessageFeedback>,
    /// The action facet ID supplied with this user message, if any
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    action_facet_id: Option<String>,
    /// The action facet arguments supplied with this user message, if any
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    action_facet_args: Option<HashMap<String, String>>,
    /// Present on a user message the server appended to deliver a finished
    /// delegated task's result. The client uses it to tell such a row apart
    /// from one a person wrote, and to decide whether it still needs a
    /// reaction.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    task_result: Option<crate::models::message::TaskResultInput>,
    /// Who started the generation that produced this assistant message.
    /// Absent means a user did, so messages written before this existed keep
    /// their meaning.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    initiator: Option<crate::models::message::GenerationInitiator>,
    /// Assistants the user @-mentioned in this message, resolved to display
    /// names at read time. Mentions whose assistant no longer resolves are
    /// omitted; absent on assistant messages and mention-less user messages.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    mentioned_assistants: Vec<MentionedAssistant>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    allow_assistant_discovery: bool,
}

/// Statistics for a list of chat messages
#[derive(Debug, ToSchema, Serialize)]
pub struct ChatMessageStats {
    /// Total number of messages in the chat
    total_count: i64,
    /// Current offset in the list
    current_offset: u64,
    /// Number of messages in the current response
    returned_count: usize,
    /// Whether there are more messages available
    has_more: bool,
}

/// Response for the chat_messages endpoint
#[derive(Debug, ToSchema, Serialize)]
pub struct ChatMessagesResponse {
    /// The list of messages
    messages: Vec<ChatMessage>,
    /// Statistics about the message list
    stats: ChatMessageStats,
}

/// Statistics for a list of recent chats
#[derive(Debug, ToSchema, Serialize)]
pub struct RecentChatStats {
    /// Total number of chats available
    total_count: i64,
    /// Current offset in the list
    current_offset: u64,
    /// Number of chats in the current response
    returned_count: usize,
    /// Whether there are more chats available
    has_more: bool,
}

/// Response for the recent_chats endpoint
#[derive(Debug, ToSchema, Serialize)]
pub struct RecentChatsResponse {
    /// The list of recent chats
    chats: Vec<RecentChat>,
    /// Statistics about the chat list
    stats: RecentChatStats,
}

/// State of a chat's most recent generation
#[derive(Debug, Clone, Copy, PartialEq, Eq, ToSchema, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum GenerationChatState {
    Running,
    Completed,
    Errored,
    /// The generation is parked. Usually on an approval awaiting the user's
    /// decision; `waiting_only` says when nothing is asked of them. Unlike the
    /// terminal states this does not age out.
    #[serde(rename = "action_required")]
    ActionRequired,
}

/// A chat with a running or recently finished generation
#[derive(Debug, ToSchema, Serialize)]
pub struct GeneratingChat {
    /// The unique ID of the chat
    chat_id: String,
    /// Current state of the chat's generation
    state: GenerationChatState,
    /// When the generation started
    started_at: DateTime<FixedOffset>,
    /// When the generation reached its terminal state
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    ended_at: Option<DateTime<FixedOffset>>,
    /// Resolved chat title (user-provided title takes precedence over the
    /// generated summary title), when one exists
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    title: Option<String>,
    /// Who started the generation this row describes. Absent means a person
    /// did — including every generation written before the field existed.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    initiator: Option<crate::models::message::GenerationInitiator>,
    /// Set on an `action_required` chat that has nothing for the user to
    /// decide: it waits for a connected app or for its tasks. A wait for a
    /// review in the Erato desktop app also reads this way, because only the
    /// browser that opened the review knows about it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    waiting_only: bool,
}

/// Response for the generating_chats endpoint
#[derive(Debug, ToSchema, Serialize)]
pub struct GeneratingChatsResponse {
    /// Chats with a running or recently finished generation
    chats: Vec<GeneratingChat>,
}

/// A frequently used assistant with usage statistics
#[derive(Debug, ToSchema, Serialize)]
pub struct FrequentAssistantItem {
    /// The assistant details
    #[serde(flatten)]
    assistant: AssistantWithFiles,
    /// Number of times this assistant was used to create chats
    usage_count: i64,
}

/// Response for the frequent_assistants endpoint
#[derive(Debug, ToSchema, Serialize)]
pub struct FrequentAssistantsResponse {
    /// The list of frequently used assistants
    assistants: Vec<FrequentAssistantItem>,
}

#[derive(Deserialize, ToSchema)]
#[allow(unused)]
struct MultipartFormFile {
    name: String,
    /// Optional version 1 OutlookFileProvenance JSON text (maximum 64 KiB).
    /// Send exactly once, before all file parts; applies to every file in this request.
    /// Files with different origins must be uploaded in separate requests.
    #[schema(nullable = false)]
    outlook_provenance: Option<String>,
    #[schema(format = Binary, content_media_type = "application/octet-stream")]
    file: String,
}

/// Response for file upload
#[derive(Serialize, Deserialize, Clone, ToSchema, Debug)]
pub struct FileUploadItem {
    /// The unique ID of the uploaded file
    id: String,
    /// External Exchange Web Services ID for deep linking to the original item.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    external_id_ews_id: Option<String>,
    /// Outlook source references for reopening the original email.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<crate::models::outlook_provenance::OutlookFileProvenance>, nullable = false)]
    outlook_provenance: Option<serde_json::Value>,
    /// The original filename of the uploaded file
    filename: String,
    /// Pre-signed URL for downloading the file directly from storage
    download_url: String,
    /// Proxied URL for inline preview without forcing download when available
    preview_url: Option<String>,
    /// Indicates that file contents are unavailable for the current user due to missing permissions.
    file_contents_unavailable_missing_permissions: bool,
    /// Indicates the file is stored in Sharepoint
    is_sharepoint_file: bool,
    /// The file capability that was evaluated for this file
    #[serde(rename = "file_capability")]
    file_capability: FileCapability,
    /// Optional audio transcription metadata for supported audio uploads.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    audio_transcription: Option<crate::models::file_upload::AudioTranscriptionMetadata>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    audio_synthesis: Option<crate::services::speech::session::AudioSynthesisMetadata>,
}

/// Minimal file reference containing only the file ID
#[derive(Debug, ToSchema, Serialize)]
pub struct FileReference {
    /// The unique ID of the file
    id: String,
}

/// Response for file upload
#[derive(Serialize, ToSchema)]
pub struct FileUploadResponse {
    /// The list of uploaded files with their IDs and filenames
    files: Vec<FileUploadItem>,
    /// Filenames skipped by the configured operation policy.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    rejected_files: Vec<String>,
}

fn initial_audio_transcription_for_file(
    app_state: &AppState,
    supports_audio_input: bool,
    file_capability: &FileCapability,
) -> Option<AudioTranscriptionMetadata> {
    if !app_state.config.audio_transcription.enabled || !supports_audio_input {
        return None;
    }

    if file_capability.id == "audio"
        && file_capability
            .operations
            .iter()
            .any(|operation| operation == &FileOperation::ExtractText)
    {
        Some(models::file_upload::initial_audio_transcription_metadata())
    } else {
        None
    }
}

/// SharePoint-specific metadata for linking files
#[derive(Debug, Deserialize, ToSchema)]
pub struct SharepointProviderMetadata {
    /// The ID of the drive containing the file
    pub drive_id: String,
    /// The ID of the file item
    pub item_id: String,
}

/// Request to link an external file (SharePoint, Google Drive, etc.)
#[derive(Debug, Deserialize, ToSchema)]
pub struct LinkFileRequest {
    /// The source/provider type: "sharepoint" (future: "google_drive", etc.)
    pub source: String,
    /// Optional chat ID to associate the file with. If not provided, creates standalone files.
    pub chat_id: Option<String>,
    /// Provider-specific metadata (e.g., drive_id, item_id for SharePoint)
    #[schema(value_type = SharepointProviderMetadata)]
    pub provider_metadata: serde_json::Value,
}

/// Request to optimize a prompt using the configured prompt optimizer.
#[derive(Debug, Deserialize, ToSchema)]
pub struct PromptOptimizerRequest {
    /// The prompt to optimize.
    pub prompt: String,
}

/// Response containing the optimized prompt.
#[derive(Debug, Serialize, ToSchema)]
pub struct PromptOptimizerResponse {
    /// The optimized prompt returned by the model.
    pub optimized_prompt: String,
}

/// Upload files and return UUIDs for each
///
/// This endpoint accepts a multipart form with one or more files and returns UUIDs for each.
/// If chat_id is provided, files are associated with that chat. If not provided, files are created
/// as standalone uploads that can be linked to assistants later.
/// An optional `outlook_provenance` text part carries version 1 OutlookFileProvenance JSON
/// (maximum 64 KiB). It must occur exactly once before any files and applies to every file
/// in the request. Upload files with different origins in separate requests. The original
/// EWS ID query parameter remains independent; a containing email's ID never replaces it.
#[utoipa::path(
    post,
    path = "/me/files",
    tag = "files",
    params(
        ("chat_id" = Option<String>, Query, description = "Optional chat ID to associate the file with. If not provided, creates standalone files."),
        ("external_id_ews_id" = Option<String>, Query, description = "Optional external EWS ID to persist on each file in this request. Upload files with different IDs in separate requests."),
    ),
    request_body(content = Vec<MultipartFormFile>, description = "Files to upload", content_type = "multipart/form-data"),
    responses(
        (status = OK, body = FileUploadResponse),
        (status = BAD_REQUEST, description = "Invalid file upload"),
        (status = PAYLOAD_TOO_LARGE, description = "Uploaded file exceeds size or file-count limit"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error"),
    )
)]
pub async fn upload_file(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
    multipart: Multipart,
) -> Result<Json<FileUploadResponse>, StatusCode> {
    crate::metrics::components::scope(
        crate::metrics::components::Component::FileUpload,
        upload_file_memory_inner(
            State(app_state),
            Extension(me_user),
            Extension(policy),
            axum::extract::Query(params),
            multipart,
        ),
    )
    .await
}

async fn upload_file_memory_inner(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
    mut multipart: Multipart,
) -> Result<Json<FileUploadResponse>, StatusCode> {
    let max_upload_size = app_state
        .config
        .max_upload_size_bytes()
        .map(|v| v as usize)
        .unwrap_or(DEFAULT_MAX_BODY_LIMIT_BYTES);

    // Parse the optional chat ID parameter
    let chat_id = if let Some(chat_id_str) = params.get("chat_id") {
        Some(Uuid::parse_str(chat_id_str).map_err(|e| {
            tracing::error!("Invalid chat ID format: {}", e);
            StatusCode::BAD_REQUEST
        })?)
    } else {
        None
    };
    let max_files = if chat_id.is_some() {
        app_state.config.frontend.max_files
    } else {
        app_state.config.assistants.max_files
    };

    // Determine if any available model supports image understanding or audio input
    let available_models = available_models_for_me(&app_state, &policy, &me_user)
        .await
        .map_err(log_internal_server_error)?;
    let (supports_image_understanding, supports_audio_input) =
        available_models
            .iter()
            .fold((false, false), |(image, audio), model| {
                let config = app_state.config.get_chat_provider(&model.chat_provider_id);
                (
                    image || config.model_capabilities.supports_image_understanding,
                    audio || config.model_capabilities.supports_audio_input,
                )
            });

    // Get all file capabilities for this user
    let mut all_capabilities =
        get_file_capabilities(supports_image_understanding, supports_audio_input);
    apply_upload_policy(
        &mut all_capabilities,
        &app_state.config.file_uploads.upload_allowed_if_supports,
    );

    let mut uploaded_files = Vec::new();
    let mut rejected_files = Vec::new();
    let mut encountered_file_fields = 0;
    let mut outlook_provenance = None;

    // Process the multipart form
    while let Some(mut field) = multipart.next_field().await.map_err(|e| {
        tracing::error!("Failed to process multipart form: {}", e);
        StatusCode::BAD_REQUEST
    })? {
        if field.name() == Some("outlook_provenance") {
            // Parse before storing any bytes. A metadata part is never a file.
            if outlook_provenance.is_some()
                || !uploaded_files.is_empty()
                || field.file_name().is_some()
            {
                return Err(StatusCode::BAD_REQUEST);
            }
            use crate::models::outlook_provenance::{
                MAX_OUTLOOK_PROVENANCE_BYTES, OutlookFileProvenance,
            };
            let mut bytes = Vec::new();
            while let Some(chunk) = field.chunk().await.map_err(|_| StatusCode::BAD_REQUEST)? {
                if bytes.len() + chunk.len() > MAX_OUTLOOK_PROVENANCE_BYTES {
                    return Err(StatusCode::PAYLOAD_TOO_LARGE);
                }
                bytes.extend_from_slice(&chunk);
            }
            let provenance =
                OutlookFileProvenance::parse(&bytes).map_err(|_| StatusCode::BAD_REQUEST)?;
            outlook_provenance = Some(
                serde_json::to_value(provenance)
                    .map_err(|error| log_internal_server_error(error.into()))?,
            );
            continue;
        }
        if encountered_file_fields >= max_files {
            tracing::warn!(
                "User {} attempted to upload more than {} files in one request",
                me_user.id,
                max_files
            );
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }
        encountered_file_fields += 1;

        // Read the field's contents
        let filename = field
            .file_name()
            .map(|s| s.to_string())
            .unwrap_or_else(|| "unnamed_file".to_string());
        let file_capability = find_file_capability_by_filename(&all_capabilities, &filename);
        if !file_capability.upload_allowed {
            tracing::info!(
                user_id = %me_user.id,
                filename,
                "Rejected file upload by configured operation policy"
            );
            rejected_files.push(filename);
            drain_multipart_field(&mut field).await?;
            continue;
        }
        let content_type = effective_upload_content_type(&filename, field.content_type());

        // Generate a random UUID for the file
        let file_id = Uuid::new_v4();
        let file_path = file_id.to_string();

        let file_storage_provider = app_state.default_file_storage_provider();

        // Upload the file to the storage provider
        let mut writer = file_storage_provider
            .upload_file_writer(file_path.as_str(), content_type.as_deref())
            .await
            .map_err(|e| {
                tracing::error!("Failed to write file data: {}", e);
                StatusCode::INTERNAL_SERVER_ERROR
            })?;

        let size_bytes = stream_multipart_field_with_limit(
            &mut field,
            &mut multipart,
            &mut writer,
            max_upload_size,
            &me_user.id,
            &filename,
        )
        .await?;

        writer.close().await.map_err(|e| {
            tracing::error!("Failed to write file data: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

        // Store the file metadata in the database
        let file_upload = if let Some(ref chat_id) = chat_id {
            // Create file upload linked to chat
            models::file_upload::create_file_upload(
                &app_state.db,
                &policy,
                &me_user.to_subject(),
                chat_id,
                filename.clone(),
                app_state.default_file_storage_provider_id(),
                file_path,
                params.get("external_id_ews_id").cloned(),
                outlook_provenance.clone(),
            )
            .await
        } else {
            // Create standalone file upload
            create_standalone_file_upload(
                &app_state.db,
                &policy,
                &me_user.to_subject(),
                filename.clone(),
                app_state.default_file_storage_provider_id(),
                file_path,
                params.get("external_id_ews_id").cloned(),
                outlook_provenance.clone(),
            )
            .await
        }
        .map_err(|e| {
            tracing::error!("Failed to create file upload record: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

        // Generate a pre-signed download URL
        let download_url = file_storage_provider
            .generate_presigned_download_url(&file_upload.file_storage_path, None, Some(&filename))
            .await
            .map_err(|e| {
                tracing::error!("Failed to generate download URL: {}", e);
                StatusCode::INTERNAL_SERVER_ERROR
            })?;

        let preview_url = proxied_preview_url_for_file(&file_upload.id);

        tracing::info!(
            "User {} uploaded file '{}' with size {} bytes, assigned ID: {}",
            me_user.id,
            filename,
            size_bytes,
            file_upload.id
        );

        // Evaluate the file capability for this file
        let audio_transcription = initial_audio_transcription_for_file(
            &app_state,
            supports_audio_input,
            &file_capability,
        );

        if let Some(audio_transcription) = audio_transcription.clone() {
            models::file_upload::set_audio_transcription_metadata(
                &app_state.db,
                &file_upload.id,
                Some(audio_transcription),
            )
            .await
            .map_err(|e| {
                tracing::error!("Failed to initialize audio transcription metadata: {}", e);
                StatusCode::INTERNAL_SERVER_ERROR
            })?;
        }

        // Add this file to our list of uploaded files
        uploaded_files.push(FileUploadItem {
            id: file_upload.id.to_string(),
            external_id_ews_id: file_upload.external_id_ews_id,
            outlook_provenance: file_upload.outlook_provenance,
            filename,
            download_url,
            preview_url: Some(preview_url),
            file_contents_unavailable_missing_permissions: false,
            is_sharepoint_file: false,
            file_capability,
            audio_synthesis: None,
            audio_transcription,
        });
    }

    // If no files were uploaded, return an error
    if uploaded_files.is_empty() && rejected_files.is_empty() {
        return Err(StatusCode::BAD_REQUEST);
    }

    // Return the list of uploaded files
    Ok(Json(FileUploadResponse {
        files: uploaded_files,
        rejected_files,
    }))
}

async fn stream_multipart_field_with_limit(
    field: &mut axum_extra::extract::multipart::Field,
    _multipart: &mut Multipart,
    writer: &mut opendal::Writer,
    max_upload_size: usize,
    user_id: &str,
    filename: &str,
) -> Result<usize, StatusCode> {
    let mut size_bytes = 0usize;

    while let Some(chunk) = field.chunk().await.map_err(|e| {
        tracing::error!("Failed to read multipart chunk: {} - {}", e, e.status());
        e.status()
    })? {
        if size_bytes + chunk.len() > max_upload_size {
            tracing::warn!(
                "User {} uploaded file '{}' that exceeded max upload size (current={}B incoming_chunk={}B limit={}B), draining request body",
                user_id,
                filename,
                size_bytes,
                chunk.len(),
                max_upload_size
            );

            if let Err(e) = writer.close().await {
                tracing::warn!(
                    "Failed to close file writer after size limit was exceeded: {}",
                    e
                );
            }

            // Important: when we return early without consuming the body, oauth2-proxy can still be
            // streaming request bytes to us. Closing the upstream connection immediately can surface
            // as "write: broken pipe" in oauth2-proxy. We therefore drain the current field and all
            // remaining multipart fields before returning 413.
            drain_multipart_field(field).await?;
            return Err(StatusCode::PAYLOAD_TOO_LARGE);
        }

        size_bytes += chunk.len();
        let _source_chunk = crate::metrics::memory::upload_chunk("source", chunk.len());
        let _writer_copy = crate::metrics::memory::upload_chunk("writer_copy", chunk.len());

        writer.write(chunk.to_vec()).await.map_err(|e| {
            tracing::error!("Failed to write file chunk: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;
    }

    Ok(size_bytes)
}

async fn drain_multipart_field(
    field: &mut axum_extra::extract::multipart::Field,
) -> Result<(), StatusCode> {
    while field
        .chunk()
        .await
        .map_err(|e| {
            tracing::error!(
                "Failed while draining remaining multipart chunk after size limit: {} - {}",
                e,
                e.status()
            );
            e.status()
        })?
        .is_some()
    {}

    Ok(())
}

/// Link an external file (SharePoint, Google Drive, etc.) and return a file upload record
///
/// This endpoint creates a file upload record that references an external file,
/// allowing it to be used in chat messages or attached to assistants.
/// If chat_id is provided, the file is associated with that chat. If not provided,
/// the file is created as a standalone upload.
#[utoipa::path(
    post,
    path = "/me/files/link",
    tag = "files",
    request_body = LinkFileRequest,
    responses(
        (status = OK, body = FileUploadResponse),
        (status = BAD_REQUEST, description = "Invalid request or unsupported source"),
        (status = UNAUTHORIZED, description = "No access token available for external provider"),
        (status = NOT_FOUND, description = "File not found or integration not enabled"),
        (status = UNSUPPORTED_MEDIA_TYPE, description = "The file is not permitted by the configured upload-operation policy"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error"),
    )
)]
pub async fn link_file(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Json(request): Json<LinkFileRequest>,
) -> Result<Json<FileUploadResponse>, StatusCode> {
    match request.source.as_str() {
        "sharepoint" => link_sharepoint_file_impl(&app_state, &me_user, &policy, &request).await,
        _ => {
            tracing::error!("Unsupported file source: {}", request.source);
            Err(StatusCode::BAD_REQUEST)
        }
    }
}

/// Implementation for linking SharePoint files
async fn link_sharepoint_file_impl(
    app_state: &AppState,
    me_user: &MeProfile,
    policy: &PolicyEngine,
    request: &LinkFileRequest,
) -> Result<Json<FileUploadResponse>, StatusCode> {
    use graph_rs_sdk::{GraphClient, GraphClientConfiguration};

    // Determine if any available model supports image understanding or audio input
    let available_models = app_state
        .available_models(policy, &me_user.to_subject(), &me_user.groups)
        .await
        .map_err(log_internal_server_error)?;
    let (supports_image_understanding, supports_audio_input) =
        available_models
            .iter()
            .fold((false, false), |(image, audio), model| {
                let config = app_state.config.get_chat_provider(&model.chat_provider_id);
                (
                    image || config.model_capabilities.supports_image_understanding,
                    audio || config.model_capabilities.supports_audio_input,
                )
            });

    // Get all file capabilities for this user
    let mut all_capabilities =
        get_file_capabilities(supports_image_understanding, supports_audio_input);
    apply_upload_policy(
        &mut all_capabilities,
        &app_state.config.file_uploads.upload_allowed_if_supports,
    );

    // Check if SharePoint integration is enabled
    if !app_state.config.integrations.sharepoint.enabled {
        tracing::warn!("Sharepoint integration is not enabled");
        return Err(StatusCode::NOT_FOUND);
    }

    // Get access token from user profile
    let access_token = me_user.access_token.as_deref().ok_or_else(|| {
        tracing::error!("No access token available for Sharepoint integration");
        StatusCode::UNAUTHORIZED
    })?;

    // Parse the provider metadata for SharePoint
    let metadata: SharepointProviderMetadata =
        serde_json::from_value(request.provider_metadata.clone()).map_err(|e| {
            tracing::error!("Invalid SharePoint metadata: {}", e);
            StatusCode::BAD_REQUEST
        })?;

    // Parse the optional chat ID
    let chat_id = if let Some(chat_id_str) = &request.chat_id {
        Some(Uuid::parse_str(chat_id_str).map_err(|e| {
            tracing::error!("Invalid chat ID: {}", e);
            StatusCode::BAD_REQUEST
        })?)
    } else {
        None
    };

    // Create Graph client and get file info from MS Graph to retrieve the filename
    let client = GraphClient::from(GraphClientConfiguration::new().access_token(access_token));

    let response = client
        .drive(&metadata.drive_id)
        .item(&metadata.item_id)
        .get_items()
        .send()
        .await
        .map_err(|e| {
            tracing::error!("Failed to get file info from Sharepoint: {:?}", e);
            StatusCode::NOT_FOUND
        })?;

    let item_json: serde_json::Value = response.json().await.map_err(|e| {
        tracing::error!("Failed to parse file info response: {:?}", e);
        StatusCode::INTERNAL_SERVER_ERROR
    })?;

    let filename = item_json
        .get("name")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            tracing::error!("No filename found in MS Graph response");
            StatusCode::INTERNAL_SERVER_ERROR
        })?
        .to_string();

    // Verify it's a file, not a folder
    if item_json.get("folder").is_some() {
        tracing::error!("Cannot link a folder as a file");
        return Err(StatusCode::BAD_REQUEST);
    }

    let file_capability = find_file_capability_by_filename(&all_capabilities, &filename);
    if !file_capability.upload_allowed {
        tracing::info!(
            user_id = %me_user.id,
            filename,
            "Rejected SharePoint link by configured operation policy"
        );
        return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
    }

    // Extract the SharePoint download URL from the MS Graph API response
    let download_url = item_json
        .get("@microsoft.graph.downloadUrl")
        .and_then(|v| v.as_str())
        .ok_or_else(|| {
            tracing::error!("No download URL found in MS Graph API response");
            StatusCode::INTERNAL_SERVER_ERROR
        })?
        .to_string();

    // Create the file upload record
    let file_upload = models::file_upload::create_sharepoint_file_upload(
        &app_state.db,
        policy,
        &me_user.to_subject(),
        chat_id.as_ref(),
        filename.clone(),
        metadata.drive_id,
        metadata.item_id,
    )
    .await
    .map_err(|e| {
        tracing::error!("Failed to create file upload record: {}", e);
        StatusCode::INTERNAL_SERVER_ERROR
    })?;

    tracing::info!(
        "User {} linked SharePoint file '{}', assigned ID: {}",
        me_user.id,
        filename,
        file_upload.id
    );

    // Evaluate the file capability for this file
    let audio_transcription =
        initial_audio_transcription_for_file(app_state, supports_audio_input, &file_capability);

    if let Some(audio_transcription) = audio_transcription.clone() {
        models::file_upload::set_audio_transcription_metadata(
            &app_state.db,
            &file_upload.id,
            Some(audio_transcription),
        )
        .await
        .map_err(|e| {
            tracing::error!("Failed to initialize audio transcription metadata: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;
    }

    Ok(Json(FileUploadResponse {
        files: vec![FileUploadItem {
            id: file_upload.id.to_string(),
            external_id_ews_id: file_upload.external_id_ews_id,
            outlook_provenance: file_upload.outlook_provenance,
            filename,
            preview_url: Some(proxied_preview_url_for_file(&file_upload.id)),
            download_url,
            file_contents_unavailable_missing_permissions: false,
            is_sharepoint_file: true,
            file_capability,
            audio_synthesis: None,
            audio_transcription,
        }],
        rejected_files: Vec::new(),
    }))
}

impl ChatMessage {
    pub fn from_model(msg: messages::Model) -> Result<Self, Report> {
        Self::from_model_with_feedback(msg, None)
    }

    pub fn from_model_with_feedback(
        msg: messages::Model,
        feedback: Option<crate::db::entity::message_feedbacks::Model>,
    ) -> Result<Self, Report> {
        let parsed_message = MessageSchema::validate(&msg.raw_message)?;
        let generation_metadata = msg.generation_metadata.as_ref().and_then(|metadata| {
            serde_json::from_value::<GenerationMetadata>(metadata.clone()).ok()
        });
        let error = generation_metadata
            .as_ref()
            .and_then(|metadata| metadata.error.clone());
        let mcp_servers_unavailable = generation_metadata
            .as_ref()
            .and_then(|metadata| metadata.mcp_servers_unavailable.clone());
        let mcp_servers_needing_auth = generation_metadata
            .as_ref()
            .and_then(|metadata| metadata.mcp_servers_needing_auth.clone());
        let mcp_servers_disabled_by_user = generation_metadata
            .as_ref()
            .and_then(|metadata| metadata.mcp_servers_disabled_by_user.clone());
        let mcp_tools_disabled_by_user = generation_metadata
            .as_ref()
            .and_then(|metadata| metadata.mcp_tools_disabled_by_user.clone());
        let chat_provider_id = get_generation_chat_provider_id_from_message(&msg)?;
        Ok(ChatMessage {
            allow_assistant_discovery: models::message::message_allows_assistant_discovery(&msg),
            submission_outcome: generation_metadata
                .as_ref()
                .and_then(|metadata| metadata.submission_outcome.clone()),
            id: msg.id.to_string(),
            chat_id: msg.chat_id.to_string(),
            role: parsed_message.role.to_string(),
            chat_provider_id,
            chat_provider_display_name: None,
            content: parsed_message.content,
            error,
            error_report: None,
            mcp_servers_unavailable,
            mcp_servers_needing_auth,
            mcp_servers_disabled_by_user,
            mcp_tools_disabled_by_user,
            created_at: msg.created_at,
            updated_at: msg.updated_at,
            previous_message_id: msg.previous_message_id.map(|id| id.to_string()),
            sibling_message_id: msg.sibling_message_id.map(|id| id.to_string()),
            is_message_in_active_thread: msg.is_message_in_active_thread,
            input_files_ids: msg
                .input_file_uploads
                .unwrap_or_default()
                .iter()
                .map(|id| id.to_string())
                .collect(),
            files: vec![], // Will be populated separately
            feedback: feedback.map(|f| MessageFeedback {
                id: f.id.to_string(),
                sentiment: FeedbackSentiment::from(f.sentiment),
                comment: f.comment,
                created_at: f.created_at,
                updated_at: f.updated_at,
            }),
            action_facet_id: msg
                .input_parameters
                .as_ref()
                .and_then(|p| {
                    serde_json::from_value::<crate::models::message::InputParameters>(p.clone())
                        .ok()
                })
                .and_then(|p| p.action_facet_id),
            action_facet_args: msg
                .input_parameters
                .as_ref()
                .and_then(|p| {
                    serde_json::from_value::<crate::models::message::InputParameters>(p.clone())
                        .ok()
                })
                .and_then(|p| p.action_facet_args),
            task_result: msg
                .input_parameters
                .as_ref()
                .and_then(|p| {
                    serde_json::from_value::<crate::models::message::InputParameters>(p.clone())
                        .ok()
                })
                .and_then(|p| p.task_result),
            initiator: msg
                .generation_parameters
                .as_ref()
                .and_then(|p| {
                    serde_json::from_value::<crate::models::message::GenerationParameters>(
                        p.clone(),
                    )
                    .ok()
                })
                .and_then(|p| p.initiator),
            // Needs the assistants table for names, so it is filled separately
            // (like `files`) — batched per page, or per message on SSE.
            mentioned_assistants: vec![],
        })
    }

    /// Fills `mentioned_assistants` from the ids persisted on `model`,
    /// resolving display names in one query. Single-message counterpart of
    /// `resolve_mentioned_assistants_for_messages`, for the SSE emission
    /// sites; resolution failure degrades to no mentions rather than
    /// aborting the stream (the read APIs still resolve them later).
    pub async fn with_mentioned_assistants(
        mut self,
        db: &sea_orm::DatabaseConnection,
        model: &messages::Model,
    ) -> Self {
        match resolve_mentioned_assistants_for_messages(db, std::slice::from_ref(model)).await {
            Ok(mut by_message) => {
                self.mentioned_assistants = by_message.remove(&model.id).unwrap_or_default();
            }
            Err(error) => {
                tracing::warn!(
                    message_id = %model.id,
                    "Failed to resolve mentioned assistants: {error}"
                );
            }
        }
        self
    }
}

/// Resolves the assistant mentions persisted on the given message models into
/// display pairs, with a single assistants query for the whole page. Names are
/// looked up without per-assistant access checks — the mention was validated
/// at submit and displaying it in an already-readable message grants nothing —
/// mirroring how recent-chat listings resolve `assistant_name`. Ids that no
/// longer resolve are omitted.
async fn resolve_mentioned_assistants_for_messages(
    db: &sea_orm::DatabaseConnection,
    messages: &[messages::Model],
) -> Result<HashMap<Uuid, Vec<MentionedAssistant>>, Report> {
    let mut ids_by_message: HashMap<Uuid, Vec<Uuid>> = HashMap::new();
    let mut all_ids: HashSet<Uuid> = HashSet::new();
    for msg in messages {
        // Unparseable input parameters degrade to "no mentions", matching the
        // tolerant reads in `from_model_with_feedback`.
        let Some(ids) = models::message::get_input_mentioned_assistant_ids_from_message(msg)
            .ok()
            .flatten()
        else {
            continue;
        };
        if ids.is_empty() {
            continue;
        }
        all_ids.extend(ids.iter().copied());
        ids_by_message.insert(msg.id, ids);
    }

    if ids_by_message.is_empty() {
        return Ok(HashMap::new());
    }

    let all_ids: Vec<Uuid> = all_ids.into_iter().collect();
    let names = models::assistant::get_assistant_names_by_ids(db, &all_ids).await?;

    Ok(ids_by_message
        .into_iter()
        .map(|(message_id, ids)| {
            let resolved: Vec<MentionedAssistant> = ids
                .into_iter()
                .filter_map(|id| {
                    names.get(&id).map(|name| MentionedAssistant {
                        id: id.to_string(),
                        name: name.clone(),
                    })
                })
                .collect();
            (message_id, resolved)
        })
        .collect())
}

fn render_message_error_report(
    config: &crate::config::AppConfig,
    msg: &messages::Model,
    assistant_id: Option<Uuid>,
    error: &GenerationErrorType,
) -> String {
    let generation_parameters = msg.generation_parameters.as_ref().and_then(|parameters| {
        serde_json::from_value::<GenerationParameters>(parameters.clone()).ok()
    });
    let platform = generation_parameters
        .as_ref()
        .and_then(|parameters| parameters.request_context.as_ref())
        .and_then(|context| context.platform.clone());
    let facets_active = generation_parameters
        .as_ref()
        .map(active_facets_from_generation_parameters)
        .filter(|facets| !facets.is_empty());

    let context = ErrorReportContext {
        environment: ErrorReportContext::optional(Some(config.environment.clone())),
        timestamp: ErrorReportContext::optional(Some(msg.created_at.to_rfc3339())),
        chat_id: ErrorReportContext::optional(Some(msg.chat_id.to_string())),
        assistant_id: ErrorReportContext::optional(assistant_id.map(|id| id.to_string())),
        platform: ErrorReportContext::optional(platform),
        facets_active: ErrorReportContext::optional(facets_active),
        error: ErrorReportContext::optional(Some(error_description(error).to_string())),
    };

    ErrorReportRenderer::new().render(
        &config.frontend.error_report.error_report_template,
        &context,
    )
}

fn active_facets_from_generation_parameters(parameters: &GenerationParameters) -> String {
    let mut active_facets: Vec<&str> = parameters
        .selected_facets
        .iter()
        .filter_map(|(facet_id, enabled)| enabled.then_some(facet_id.as_str()))
        .collect();
    active_facets.sort_unstable();
    active_facets.join(", ")
}

fn error_description(error: &GenerationErrorType) -> &str {
    match error {
        GenerationErrorType::ContentFilter {
            error_description, ..
        }
        | GenerationErrorType::RateLimit { error_description }
        | GenerationErrorType::ModelUnavailable { error_description }
        | GenerationErrorType::InvalidRequest { error_description }
        | GenerationErrorType::ProviderError {
            error_description, ..
        }
        | GenerationErrorType::HallucinationLoop { error_description }
        | GenerationErrorType::BudgetLimitReached { error_description }
        | GenerationErrorType::InternalError { error_description } => error_description,
    }
}

/// Submit or update feedback for a message
#[utoipa::path(
    put,
    path = "/messages/{message_id}/feedback",
    params(
        ("message_id" = String, Path, description = "The ID of the message to submit feedback for")
    ),
    request_body = MessageFeedbackRequest,
    responses(
        (status = OK, body = MessageFeedback, description = "Feedback successfully submitted or updated"),
        (status = BAD_REQUEST, description = "Invalid message ID or request format"),
        (status = NOT_FOUND, description = "Message not found"),
        (status = FORBIDDEN, description = "User does not have permission to submit feedback for this message, or the editing time limit has been exceeded"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error while submitting feedback")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn submit_message_feedback(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(message_id): Path<String>,
    Json(request): Json<MessageFeedbackRequest>,
) -> Result<Json<MessageFeedback>, StatusCode> {
    // Parse the message ID
    let message_id = Uuid::parse_str(&message_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await?;

    // Both the checkpoint lookup and feedback submission must preserve the
    // endpoint's missing-message and authorization status codes.
    let feedback_error_status = |e: eyre::Report| {
        let error_msg = e.to_string().to_lowercase();
        if error_msg.contains("not found") {
            StatusCode::NOT_FOUND
        } else if error_msg.contains("not authorized") || error_msg.contains("time limit exceeded")
        {
            StatusCode::FORBIDDEN
        } else {
            log_internal_server_error(e)
        }
    };

    let message = models::message::get_message_by_id(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &message_id,
    )
    .await
    .map_err(feedback_error_status)?;
    if models::message::compaction_marker(&message)
        .map_err(log_internal_server_error)?
        .is_some()
    {
        return Err(StatusCode::BAD_REQUEST);
    }

    // Convert sentiment enum to string
    let sentiment_str: String = request.sentiment.into();

    // Submit or update the feedback
    let feedback = models::message_feedback::submit_or_update_feedback(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &message_id,
        sentiment_str,
        request.comment,
        &app_state.langfuse_client,
        app_state.config.integrations.langfuse.enable_feedback,
        app_state
            .config
            .frontend
            .message_feedback_edit_time_limit_seconds,
    )
    .await
    .map_err(feedback_error_status)?;

    // Convert to response format
    let response = MessageFeedback {
        id: feedback.id.to_string(),
        sentiment: FeedbackSentiment::from(feedback.sentiment),
        comment: feedback.comment,
        created_at: feedback.created_at,
        updated_at: feedback.updated_at,
    };

    Ok(Json(response))
}

/// Delete feedback for a message
#[utoipa::path(
    delete,
    path = "/messages/{message_id}/feedback",
    params(
        ("message_id" = String, Path, description = "The ID of the message to delete feedback for")
    ),
    responses(
        (status = NO_CONTENT, description = "Feedback successfully deleted"),
        (status = BAD_REQUEST, description = "Invalid message ID"),
        (status = NOT_FOUND, description = "Message or feedback not found"),
        (status = FORBIDDEN, description = "User does not have permission to delete feedback for this message, or the editing time limit has been exceeded"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error while deleting feedback")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn delete_message_feedback(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(message_id): Path<String>,
) -> Result<StatusCode, StatusCode> {
    let message_id = Uuid::parse_str(&message_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await?;

    models::message_feedback::delete_feedback(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &message_id,
        &app_state.langfuse_client,
        app_state.config.integrations.langfuse.enable_feedback,
        app_state
            .config
            .frontend
            .message_feedback_edit_time_limit_seconds,
    )
    .await
    .map_err(|e| {
        let error_msg = e.to_string().to_lowercase();
        if error_msg.contains("not found") {
            StatusCode::NOT_FOUND
        } else if error_msg.contains("not authorized") || error_msg.contains("time limit exceeded")
        {
            StatusCode::FORBIDDEN
        } else {
            log_internal_server_error(e)
        }
    })?;

    Ok(StatusCode::NO_CONTENT)
}

#[utoipa::path(get, path = "/messages", responses((status = OK, body = Vec<Message>)))]
pub async fn messages() -> Json<Vec<Message>> {
    vec![].into()
}

#[deprecated = "Use /me/recent_chats instead"]
#[utoipa::path(get, path = "/chats", responses((status = OK, body = Vec<Chat>)))]
pub async fn chats() -> Json<Vec<Chat>> {
    Json(vec![Chat {
        id: "00000000-0000-0000-0000-000000000000".to_string(),
    }])
}

/// Get all messages for a specific chat
#[utoipa::path(
    get,
    path = "/chats/{chat_id}/messages", 
    params(
        ("chat_id" = String, Path, description = "The ID of the chat to get messages for"),
        ("limit" = Option<u64>, Query, description = "Maximum number of messages to return per page. Defaults to 100 if not provided. Larger values may impact performance."),
        ("offset" = Option<u64>, Query, description = "Number of messages to skip for pagination. Defaults to 0 if not provided.")
    ),
    responses(
        (status = OK, body = ChatMessagesResponse, description = "Successfully retrieved messages with pagination metadata"),
        (status = BAD_REQUEST, description = "Invalid chat ID format"),
        (status = NOT_FOUND, description = "When the chat does not exist or is not accessible"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error while retrieving messages")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn chat_messages(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(chat_id): Path<String>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Result<Json<ChatMessagesResponse>, StatusCode> {
    // Parse the chat ID
    let chat_id = Uuid::parse_str(&chat_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await?;

    // Parse pagination parameters
    let limit = params.get("limit").and_then(|l| l.parse::<u64>().ok());

    let offset = params.get("offset").and_then(|o| o.parse::<u64>().ok());

    // Get the messages for this chat
    let (messages, stats) = models::message::get_chat_messages(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &chat_id,
        limit,
        offset,
    )
    .await
    .map_err(|e| {
        let s = e.to_string();
        if s.contains("not found") || s.contains("Access denied") || s.contains("not authorized") {
            StatusCode::NOT_FOUND
        } else {
            StatusCode::INTERNAL_SERVER_ERROR
        }
    })?;

    let response = assemble_chat_messages_response(
        &app_state, &policy, &me_user, chat_id, messages, stats, true,
    )
    .await?;

    Ok(Json(response))
}

/// Assemble the `ChatMessagesResponse` DTO from a list of message models.
///
/// This performs the shared assembly used by both the owner-facing chat
/// messages route and the share-link messages route: feedback lookup, file-id
/// collection, capability flags, file-URL map, per-message conversion with
/// feedback + error reports, presigned image-URL regeneration, and stats.
///
/// `include_feedback` gates the feedback lookup: feedback is the chat owner's
/// private signal, so the share-link path passes `false` and returns none.
async fn assemble_chat_messages_response(
    app_state: &AppState,
    policy: &PolicyEngine,
    me_user: &MeProfile,
    chat_id: Uuid,
    messages: Vec<messages::Model>,
    stats: models::message::MessageListStats,
    include_feedback: bool,
) -> Result<ChatMessagesResponse, StatusCode> {
    // Get feedback for all messages (owner-only; empty on the shared path).
    let message_ids: Vec<Uuid> = messages.iter().map(|m| m.id).collect();
    let feedbacks = if include_feedback {
        models::message_feedback::get_feedbacks_for_messages(&app_state.db, &message_ids)
            .await
            .wrap_err("Failed to get message feedbacks")
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?
    } else {
        std::collections::HashMap::new()
    };

    // Include generated attachments as well as input uploads. Use the same IDs
    // for fetching authorized metadata and populating each message's files.
    let file_ids_by_message: std::collections::HashMap<Uuid, Vec<Uuid>> = messages
        .iter()
        .map(|msg| {
            let parsed = MessageSchema::validate(&msg.raw_message)?;
            let mut ids = msg.input_file_uploads.clone().unwrap_or_default();
            for part in parsed.content {
                let id = match part {
                    ContentPart::TextFilePointer(pointer) => pointer.file_upload_id,
                    ContentPart::ImageFilePointer(pointer) => pointer.file_upload_id,
                    _ => continue,
                };
                if !ids.contains(&id) {
                    ids.push(id);
                }
            }
            Ok((msg.id, ids))
        })
        .collect::<Result<_, Report>>()
        .map_err(log_internal_server_error)?;
    let all_file_ids: std::collections::HashSet<Uuid> =
        file_ids_by_message.values().flatten().copied().collect();

    // Determine if any available model supports image understanding
    let available_models = app_state
        .available_models(policy, &me_user.to_subject(), &me_user.groups)
        .await
        .map_err(log_internal_server_error)?;
    let (supports_image_understanding, supports_audio_input) =
        available_models
            .iter()
            .fold((false, false), |(image, audio), model| {
                let config = app_state.config.get_chat_provider(&model.chat_provider_id);
                (
                    image || config.model_capabilities.supports_image_understanding,
                    audio || config.model_capabilities.supports_audio_input,
                )
            });

    // Get all file capabilities for this user
    let all_capabilities =
        get_file_capabilities(supports_image_understanding, supports_audio_input);

    // Fetch all file uploads with their download URLs
    let mut file_uploads_map = std::collections::HashMap::new();
    for file_id in all_file_ids {
        if let Ok(file_upload) = models::file_upload::get_file_upload_with_url_and_token(
            &app_state.db,
            policy,
            &me_user.to_subject(),
            &file_id,
            &app_state.file_storage_providers,
            me_user.access_token.as_deref(),
        )
        .await
        {
            let file_capability =
                find_file_capability_by_filename(&all_capabilities, &file_upload.filename);
            file_uploads_map.insert(
                file_id,
                FileUploadItem {
                    id: file_upload.id.to_string(),
                    filename: file_upload.filename,
                    download_url: file_upload.download_url,
                    preview_url: file_upload.preview_url,
                    file_contents_unavailable_missing_permissions: file_upload
                        .file_contents_unavailable_missing_permissions,
                    is_sharepoint_file: file_upload.file_storage_provider_id
                        == SHAREPOINT_PROVIDER_ID,
                    file_capability,
                    audio_transcription: file_upload.audio_transcription,
                    audio_synthesis: file_upload.audio_synthesis,
                    external_id_ews_id: file_upload.external_id_ews_id,
                    outlook_provenance: file_upload.outlook_provenance,
                },
            );
        }
    }

    let chat = chats::Entity::find_by_id(chat_id)
        .one(&app_state.db)
        .await
        .wrap_err("Failed to get chat for messages")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;
    let assistant_id = chat.and_then(|chat| chat.assistant_id);

    // Batch query: display names for every mention on the page.
    let mut mentioned_assistants_by_message =
        resolve_mentioned_assistants_for_messages(&app_state.db, &messages)
            .await
            .wrap_err("Failed to resolve mentioned assistants")
            .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    // Convert the messages to the API response format with feedback and files
    let converted_messages: Result<Vec<ChatMessage>, Report> = messages
        .into_iter()
        .map(|msg| {
            let feedback = feedbacks.get(&msg.id).cloned();
            let mut chat_message = ChatMessage::from_model_with_feedback(msg.clone(), feedback)?;
            chat_message.chat_provider_display_name = chat_message
                .chat_provider_id
                .as_deref()
                .and_then(|id| app_state.config.chat_providers.as_ref()?.providers.get(id))
                .map(|provider| provider.model_display_name())
                .filter(|name| !name.is_empty())
                .map(str::to_string);
            chat_message.error_report = chat_message.error.as_ref().map(|error| {
                render_message_error_report(&app_state.config, &msg, assistant_id, error)
            });
            chat_message.mentioned_assistants = mentioned_assistants_by_message
                .remove(&msg.id)
                .unwrap_or_default();

            // Populate files for this message
            chat_message.files = file_ids_by_message[&msg.id]
                .iter()
                .filter_map(|file_id| file_uploads_map.get(file_id).cloned())
                .collect();

            Ok(chat_message)
        })
        .collect();

    let mut response_messages = converted_messages
        .wrap_err("Failed to get chat messages")
        .map_err(|_| StatusCode::INTERNAL_SERVER_ERROR)?;

    // Regenerate presigned URLs for ImageFilePointer content parts
    // This ensures that old messages with expired URLs get fresh presigned URLs
    for message in &mut response_messages {
        message.content = models::message::regenerate_image_urls_in_content(
            &app_state.db,
            message.content.clone(),
            &app_state.file_storage_providers,
        )
        .await
        .wrap_err("Failed to regenerate image URLs")
        .map_err(|e| {
            tracing::error!("Error regenerating image URLs: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;
    }

    // Create the response with messages and stats
    Ok(ChatMessagesResponse {
        messages: response_messages,
        stats: ChatMessageStats {
            total_count: stats.total_count,
            current_offset: stats.current_offset,
            returned_count: stats.returned_count,
            has_more: stats.has_more,
        },
    })
}

/// Parses a comma-separated `created_via` query value. Empty segments are
/// skipped; an unknown value is a bad request rather than silently widening
/// the listing.
fn parse_created_via_list(value: Option<&String>) -> Result<Vec<ChatCreatedVia>, StatusCode> {
    let Some(value) = value else {
        return Ok(Vec::new());
    };
    let mut parsed = Vec::new();
    for segment in value.split(',').map(str::trim).filter(|s| !s.is_empty()) {
        let via = ChatCreatedVia::parse(segment).ok_or_else(|| {
            tracing::warn!("Invalid created_via value: {}", segment);
            StatusCode::BAD_REQUEST
        })?;
        if !parsed.contains(&via) {
            parsed.push(via);
        }
    }
    Ok(parsed)
}

#[utoipa::path(
    get,
    path = "/me/recent_chats", 
    params(
        ("limit" = Option<u64>, Query, description = "Maximum number of chats to return per page. Defaults to 30 if not provided. Larger values may impact performance."),
        ("offset" = Option<u64>, Query, description = "Number of chats to skip for pagination. Defaults to 0 if not provided."),
        ("include_archived" = Option<bool>, Query, description = "Whether to include archived chats in results. Defaults to false if not provided."),
        ("q" = Option<String>, Query, description = "Optional full-text search query for chat titles. User-provided titles take precedence over generated summary titles. Empty values are treated like an unfiltered recent chats list."),
        ("pinned" = Option<bool>, Query, description = "If provided, filter chats by their pinned state."),
        ("type" = Option<RecentChatTypeFilter>, Query, description = "If provided, only return chats of the given kind: `chat` for chats without an assistant, `assistant` for assistant-based chats."),
        ("include_delegated" = Option<bool>, Query, description = "Whether to include delegated runs (chats spawned by in-chat delegation). Defaults to false; delegated runs are hidden from listings unless requested."),
        ("origin_chat_id" = Option<Uuid>, Query, description = "If provided, only return chats spawned from this origin chat. Composes with `include_delegated` rather than overriding it, so listing a chat's delegated runs requires passing both."),
        ("created_via" = Option<String>, Query, description = "Comma-separated `ChatCreatedVia` values. If provided, only return chats created via one of these surfaces."),
        ("exclude_created_via" = Option<String>, Query, description = "Comma-separated `ChatCreatedVia` values. Chats created via one of these surfaces are left out. Composes with `created_via`.")
    ),
    responses(
        (status = OK, body = RecentChatsResponse, description = "Successfully retrieved chats with pagination metadata"),
        (status = BAD_REQUEST, description = "Invalid origin_chat_id format, or an unknown created_via value"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error while retrieving chats")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn recent_chats(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Result<Json<RecentChatsResponse>, StatusCode> {
    // Parse limit and offset from query parameters, with defaults
    let limit = params
        .get("limit")
        .and_then(|l| l.parse::<u64>().ok())
        .unwrap_or(30);
    let offset = params
        .get("offset")
        .and_then(|o| o.parse::<u64>().ok())
        .unwrap_or(0);
    let include_archived = params
        .get("include_archived")
        .and_then(|a| a.parse::<bool>().ok())
        .unwrap_or(false);
    let search_query = params.get("q").map(String::as_str);
    let pinned = params.get("pinned").and_then(|p| p.parse::<bool>().ok());
    let chat_type = params.get("type").and_then(|t| match t.as_str() {
        "chat" => Some(RecentChatTypeFilter::Chat),
        "assistant" => Some(RecentChatTypeFilter::Assistant),
        _ => None,
    });
    let include_delegated = params
        .get("include_delegated")
        .and_then(|value| value.parse::<bool>().ok())
        .unwrap_or(false);
    let origin_chat_id = if let Some(value) = params.get("origin_chat_id") {
        Some(Uuid::parse_str(value).map_err(|e| {
            tracing::error!("Invalid origin_chat_id format: {}", e);
            StatusCode::BAD_REQUEST
        })?)
    } else {
        None
    };
    let created_via = parse_created_via_list(params.get("created_via"))?;
    let exclude_created_via = parse_created_via_list(params.get("exclude_created_via"))?;

    policy
        .rebuild_data_if_needed(&app_state.db, &app_state.config)
        .await
        .map_err(|e| {
            tracing::error!("Failed to rebuild policy data: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    // Get the user ID from the MeProfile
    let user_id = me_user.id.clone();

    // Call the get_recent_chats function
    let (model_chats, stats) = get_recent_chats(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &user_id,
        RecentChatsFilter {
            limit,
            offset,
            include_archived,
            pinned,
            chat_type,
            search_query,
            include_delegated,
            origin_chat_id,
            created_via: &created_via,
            exclude_created_via: &exclude_created_via,
        },
        app_state.config.generation_status.stale_after_secs,
    )
    .await
    .map_err(log_internal_server_error)?;

    // Convert from model RecentChat to API RecentChat
    let available_models = available_models_for_me(&app_state, &policy, &me_user)
        .await
        .map_err(log_internal_server_error)?;
    let api_chats = extend_recent_chats_to_api_model(
        model_chats,
        &app_state,
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &me_user.id,
        &available_models,
    )
    .await
    .map_err(|e| {
        tracing::error!("Failed to extend recent chats: {}", e);
        StatusCode::INTERNAL_SERVER_ERROR
    })?;

    // Create the response with chats and stats
    let response = RecentChatsResponse {
        chats: api_chats,
        stats: RecentChatStats {
            total_count: stats.total_count,
            current_offset: stats.current_offset,
            returned_count: stats.returned_count,
            has_more: stats.has_more,
        },
    };

    Ok(Json(response))
}

#[utoipa::path(
    get,
    path = "/me/generating",
    responses(
        (status = OK, body = GeneratingChatsResponse, description = "Successfully retrieved the chats with a running or recently finished generation"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error while retrieving chats")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn generating_chats(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
) -> Result<Json<GeneratingChatsResponse>, StatusCode> {
    policy
        .rebuild_data_if_needed(&app_state.db, &app_state.config)
        .await
        .map_err(|e| {
            tracing::error!("Failed to rebuild policy data: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let generation_status = &app_state.config.generation_status;
    let rows = get_generating_chats(
        &app_state.db,
        &me_user.id,
        generation_status.stale_after_secs,
        generation_status.terminal_retention_secs,
    )
    .await
    .map_err(log_internal_server_error)?;

    let subject = me_user.to_subject();
    let mut chats = Vec::with_capacity(rows.len());
    for row in rows {
        // Should already be filtered to the correct user, but make sure to authorize.
        if authorize!(
            policy,
            &subject,
            &Resource::Chat(row.id.to_string()),
            Action::Read
        )
        .is_err()
        {
            continue;
        }

        let (state, started_at, ended_at) = match row.generation_state.as_str() {
            "running" => (
                GenerationChatState::Running,
                row.generation_started_at,
                row.generation_ended_at,
            ),
            // A parked chat is waiting on the user, not finished; its
            // "started" timestamp is the moment it parked, and it carries no
            // end because the wait has no terminal retention.
            "awaiting_approval" => (
                GenerationChatState::ActionRequired,
                row.generation_ended_at.unwrap_or(row.generation_started_at),
                None,
            ),
            "completed" => (
                GenerationChatState::Completed,
                row.generation_started_at,
                row.generation_ended_at,
            ),
            "errored" => (
                GenerationChatState::Errored,
                row.generation_started_at,
                row.generation_ended_at,
            ),
            other => {
                tracing::warn!(
                    chat_id = %row.id,
                    generation_state = other,
                    "Skipping chat with unknown generation state"
                );
                continue;
            }
        };

        let title = row
            .title_by_user_provided
            .filter(|title| !title.trim().is_empty())
            .or(row
                .title_by_summary
                .filter(|title| !title.trim().is_empty()));

        // Absent means a person did — and an unrecognised spelling is reported
        // as nothing rather than guessed at. The `task_result` spelling is
        // pinned by `task_result_initiator_wire_spelling_matches_the_sql_predicate`
        // against `TASK_RESULT_INITIATOR_WIRE` in `models::message`.
        let initiator = match row.initiator.as_deref() {
            Some("user") => Some(crate::models::message::GenerationInitiator::User),
            Some("task_result") => Some(crate::models::message::GenerationInitiator::TaskResult),
            _ => None,
        };

        chats.push(GeneratingChat {
            chat_id: row.id.to_string(),
            state,
            started_at,
            ended_at,
            title,
            initiator,
            waiting_only: state == GenerationChatState::ActionRequired
                && row
                    .pending_approval_parts
                    .as_ref()
                    .is_some_and(message_streaming::parked_waits_only),
        });
    }

    Ok(Json(GeneratingChatsResponse { chats }))
}

/// Extends model RecentChat objects to full API RecentChat objects.
/// Fetches file upload IDs for each chat in parallel.
#[instrument(skip_all)]
async fn extend_recent_chats_to_api_model(
    model_chats: Vec<models::chat::RecentChat>,
    app_state: &AppState,
    db: &sea_orm::DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    current_user_id: &str,
    available_models: &[crate::state::AvailableModel],
) -> Result<Vec<RecentChat>, Report> {
    use futures::future::join_all;

    // Create futures for fetching file upload IDs for each chat in parallel
    let file_upload_futures: Vec<_> = model_chats
        .iter()
        .map(|chat| {
            let chat_id = chat.id.clone();
            async move {
                let chat_uuid = Uuid::parse_str(&chat_id)
                    .wrap_err_with(|| format!("Invalid chat UUID: {}", chat_id))?;
                let uploads =
                    models::file_upload::get_chat_file_uploads(db, policy, subject, &chat_uuid)
                        .await
                        .wrap_err_with(|| {
                            format!("Failed to get file uploads for chat {}", chat_id)
                        })?;
                Ok::<_, Report>(uploads)
            }
        })
        .collect();

    // Execute all file upload fetches in parallel
    let file_uploads_results = join_all(file_upload_futures).await;

    // Build the API RecentChat objects
    let mut api_chats = Vec::with_capacity(model_chats.len());
    for (chat, file_uploads_result) in model_chats.into_iter().zip(file_uploads_results) {
        let effective_provider = app_state
            .effective_saved_model_id(chat.last_chat_provider_id.as_deref(), available_models);
        let file_uploads = file_uploads_result?;

        // Convert file uploads to FileReference (just IDs)
        let file_references: Vec<FileReference> = file_uploads
            .into_iter()
            .map(|upload| FileReference {
                id: upload.id.to_string(),
            })
            .collect();

        // Get the last model information based on the last chat provider ID
        let last_model = if let Some(ref provider_id) = effective_provider {
            available_models
                .iter()
                .find(|model| &model.chat_provider_id == provider_id)
                .map(|model| ChatModel {
                    reasoning_effort_options: model.reasoning_effort_options.clone(),
                    reasoning_effort_default: model.reasoning_effort_default,
                    chat_provider_id: model.chat_provider_id.clone(),
                    model_display_name: model.model_display_name.clone(),
                    model_description: model.model_description.clone(),
                    model_icon: model.model_icon.clone(),
                })
        } else {
            None
        };

        let can_edit = permissions::can_user_edit_chat(current_user_id, &chat.owner_user_id);

        api_chats.push(RecentChat {
            id: chat.id,
            title_by_summary: chat.title_by_summary,
            title_by_user_provided: chat.title_by_user_provided,
            title_resolved: chat.title_resolved,
            last_message_at: chat.last_message_at,
            file_uploads: file_references,
            archived_at: chat.archived_at,
            is_pinned: chat.is_pinned,
            mcp_write_tools_enabled: chat.mcp_write_tools_enabled,
            disabled_mcp_server_ids: chat.disabled_mcp_server_ids.clone(),
            disabled_mcp_tools: chat.disabled_mcp_tools.clone(),
            last_chat_provider_id: effective_provider,
            last_selected_facets: chat.last_selected_facets.clone(),
            last_model,
            can_edit,
            assistant_id: chat.assistant_id.map(|id| id.to_string()),
            assistant_name: chat.assistant_name,
            active_generation_started_at: chat.active_generation_started_at,
            pending_tool_approval_at: chat.pending_tool_approval_at,
            pending_approval_waiting_only: chat
                .pending_approval_parts
                .as_ref()
                .is_some_and(message_streaming::parked_waits_only),
            provenance_kind: chat.provenance_kind,
            provenance_run_mode: chat.provenance_run_mode,
            origin_chat_id: chat.origin_chat_id.map(|id| id.to_string()),
            origin_chat_title: chat.origin_chat_title,
            origin_assistant_id: chat.origin_assistant_id.map(|id| id.to_string()),
            delegated_run_outcome: chat.delegated_run_outcome,
            delegated_runs_in_flight: chat.delegated_runs_in_flight,
            retry_of: chat.retry_of.map(|id| id.to_string()),
            created_via: ChatCreatedVia::parse(&chat.created_via).unwrap_or(ChatCreatedVia::Legacy),
        });
    }

    Ok(api_chats)
}

#[utoipa::path(
    get,
    path = "/me/frequent_assistants",
    params(
        ("limit" = Option<u64>, Query, description = "Maximum number of assistants to return. Defaults to 10 if not provided."),
        ("days" = Option<u32>, Query, description = "Number of days to look back for usage statistics. Defaults to 30 if not provided.")
    ),
    responses(
        (status = OK, body = FrequentAssistantsResponse, description = "Successfully retrieved frequently used assistants"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error while retrieving assistants")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn frequent_assistants(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> Result<Json<FrequentAssistantsResponse>, StatusCode> {
    // Parse limit and days from query parameters, with defaults
    let limit = params
        .get("limit")
        .and_then(|l| l.parse::<u64>().ok())
        .unwrap_or(10);
    let days = params
        .get("days")
        .and_then(|d| d.parse::<u32>().ok())
        .unwrap_or(30);

    policy
        .rebuild_data_if_needed(&app_state.db, &app_state.config)
        .await
        .map_err(|e| {
            tracing::error!("Failed to rebuild policy data: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    // Get the user ID from the MeProfile
    let user_id = me_user.id.clone();

    // Call the get_frequent_assistants function
    let frequent = get_frequent_assistants(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &user_id,
        limit,
        days,
        app_state.config.assistant_hub.enabled,
    )
    .await
    .map_err(log_internal_server_error)?;

    // Determine if any available model supports image understanding
    let available_models = available_models_for_me(&app_state, &policy, &me_user)
        .await
        .map_err(log_internal_server_error)?;
    let (supports_image_understanding, supports_audio_input) =
        available_models
            .iter()
            .fold((false, false), |(image, audio), model| {
                let config = app_state.config.get_chat_provider(&model.chat_provider_id);
                (
                    image || config.model_capabilities.supports_image_understanding,
                    audio || config.model_capabilities.supports_audio_input,
                )
            });

    // Get all file capabilities for this user
    let all_capabilities =
        get_file_capabilities(supports_image_understanding, supports_audio_input);

    // Convert from model FrequentAssistant to API FrequentAssistantItem
    let subject = me_user.to_subject();
    let assistant_ids: Vec<_> = frequent.iter().map(|fa| fa.assistant.id).collect();
    let allowed = |action| {
        policy.filter_authorized_ids(&subject, ResourceKind::Assistant, &assistant_ids, action)
    };
    let editable = allowed(Action::Update)
        .await
        .map_err(log_internal_server_error)?;
    let shareable = allowed(Action::Share)
        .await
        .map_err(log_internal_server_error)?;
    let mut api_assistants = Vec::with_capacity(frequent.len());
    for fa in frequent {
        let can_edit = editable.contains(&fa.assistant.id);
        let can_share = shareable.contains(&fa.assistant.id);
        let can_transfer_ownership = app_state.config.assistants.enabled
            && fa.assistant.owner_user_id.to_string() == user_id
            && !models::assistant_hub::is_hub_version_assistant(&app_state.db, fa.assistant.id)
                .await
                .map_err(log_internal_server_error)?;
        // Convert files to API format with download URLs
        let api_files = fa
            .assistant
            .files
            .into_iter()
            .map(|file| {
                let file_capability =
                    find_file_capability_by_filename(&all_capabilities, &file.filename);
                AssistantFile {
                    id: file.id.to_string(),
                    external_id_ews_id: file.external_id_ews_id,
                    outlook_provenance: file.outlook_provenance,
                    filename: file.filename,
                    download_url: Some(format!("/api/v1beta/files/{}", file.id)),
                    preview_url: Some(proxied_preview_url_for_file(&file.id)),
                    file_contents_unavailable_missing_permissions: false,
                    is_sharepoint_file: file.file_storage_provider_id == SHAREPOINT_PROVIDER_ID,
                    file_capability,
                }
            })
            .collect();

        // Convert the model assistant to the API AssistantWithFiles format
        let api_assistant = AssistantWithFiles {
            assistant: Assistant {
                id: fa.assistant.id.to_string(),
                name: fa.assistant.name,
                description: fa.assistant.description,
                welcome_message: fa.assistant.welcome_message,
                starter_prompts: serde_json::from_value(fa.assistant.starter_prompts)
                    .unwrap_or_default(),
                owner_email: None,
                prompt: fa.assistant.prompt,
                mcp_server_ids: fa.assistant.mcp_server_ids,
                facet_ids: fa.assistant.facet_ids,
                default_chat_provider: app_state.effective_saved_model_id(
                    fa.assistant.default_chat_provider.as_deref(),
                    &available_models,
                ),
                enforce_facet_settings: fa.assistant.enforce_facet_settings,
                created_at: fa.assistant.created_at,
                updated_at: fa.assistant.updated_at,
                archived_at: fa.assistant.archived_at,
                can_edit,
                can_share,
                can_transfer_ownership,
            },
            files: api_files,
        };

        api_assistants.push(FrequentAssistantItem {
            assistant: api_assistant,
            usage_count: fa.usage_count,
        });
    }

    let response = FrequentAssistantsResponse {
        assistants: api_assistants,
    };

    Ok(Json(response))
}

/// Request to create a new chat without an initial message
#[derive(Deserialize, ToSchema, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct CreateChatRequest {
    /// Optional assistant ID to base this chat on
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    assistant_id: Option<String>,
    /// Optional user-specified display name for the chat.
    /// If set, this takes precedence over auto-generated summary titles.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    title_by_user_provided: Option<String>,
}

/// Response for create_chat endpoint
#[derive(Deserialize, ToSchema, Serialize)]
pub struct CreateChatResponse {
    /// The ID of the newly created chat
    chat_id: String,
}

/// Request to update mutable chat fields.
#[derive(Deserialize, ToSchema, Serialize)]
#[serde(rename_all = "snake_case")]
pub struct UpdateChatRequest {
    reasoning_efforts: Option<HashMap<String, crate::models::chat::EffortChoice>>,
    /// Optional user-provided title update.
    /// - `\"some title\"` sets the title
    /// - `null` removes a previously set title
    /// - omitted is treated the same as `null`
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    title_by_user_provided: Option<String>,
    /// Whether the chat should be pinned.
    #[serde(skip_serializing_if = "Option::is_none")]
    is_pinned: Option<bool>,
    /// Whether the model may be offered MCP write tools and client actions
    /// in this chat. Off, only tools the server marks read-only are offered
    /// and client-action proposals are withheld.
    #[serde(skip_serializing_if = "Option::is_none")]
    mcp_write_tools_enabled: Option<bool>,
    /// MCP servers to switch off for this chat; replaces the stored list.
    /// Their tools are withheld from the model. Only ever narrows the set the
    /// policy, assistant and facets allow.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    disabled_mcp_server_ids: Option<Vec<String>>,
    /// `server/tool` patterns of MCP tools to switch off for this chat;
    /// replaces the stored list. Matching tools are withheld from the model.
    /// Only ever narrows the set the policy, assistant, facets and the
    /// server list allow; a pattern naming a tool the server no longer
    /// exposes does nothing.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    disabled_mcp_tools: Option<Vec<String>>,
}

/// Response for update_chat endpoint.
#[derive(Deserialize, ToSchema, Serialize)]
pub struct UpdateChatResponse {
    /// The ID of the updated chat
    chat_id: String,
    /// Title of the chat as generated by summary automation.
    title_by_summary: Option<String>,
    /// Title of the chat as explicitly provided by the user.
    title_by_user_provided: Option<String>,
    /// Resolved chat title where user-provided title takes precedence over summary title.
    title_resolved: String,
    /// Whether the chat is pinned by its owner.
    is_pinned: bool,
    /// Whether the model may be offered MCP write tools and client actions
    /// in this chat.
    mcp_write_tools_enabled: bool,
    /// MCP servers the user switched off for this chat.
    disabled_mcp_server_ids: Vec<String>,
    /// `server/tool` patterns of MCP tools the user switched off for this chat.
    disabled_mcp_tools: Vec<String>,
}

/// Create a new chat without an initial message
///
/// This endpoint allows creating a new chat without requiring an initial message.
/// This is useful for scenarios where you want to upload files before sending the first message.
#[utoipa::path(
    post,
    path = "/me/chats",
    request_body = CreateChatRequest,
    params(
        ("X-Erato-Platform" = Option<String>, Header, nullable = false, description = "Client surface creating the chat (`web`, `outlook`, `word`, `addin-neutral`, `teams`). Recorded as the chat's `created_via`; defaults to `web`.")
    ),
    responses(
        (status = OK, body = CreateChatResponse, description = "Successfully created a new chat"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn create_chat(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    headers: HeaderMap,
    Json(request): Json<CreateChatRequest>,
) -> Result<Json<CreateChatResponse>, StatusCode> {
    let CreateChatRequest {
        assistant_id,
        title_by_user_provided,
    } = request;

    // Parse and validate assistant_id if provided
    let assistant_id = if let Some(assistant_id_str) = assistant_id {
        let parsed_id = Uuid::parse_str(&assistant_id_str).map_err(|_| {
            tracing::error!("Invalid assistant ID format: {}", assistant_id_str);
            StatusCode::BAD_REQUEST
        })?;

        Some(parsed_id)
    } else {
        None
    };

    // Create a new chat
    let (chat, _) = get_or_create_chat(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        None,
        &me_user.id,
        assistant_id.as_ref(),
        title_by_user_provided,
        None,
        None,
        None,
        ChatCreatedVia::from_platform(&platform_from_headers(&headers)),
    )
    .await
    .map_err(chat_write_error_status)?;

    Ok(Json(CreateChatResponse {
        chat_id: chat.id.to_string(),
    }))
}

/// Get a single chat.
///
/// Authorized exactly like the chat's message history, and carrying the
/// fields a surface needs to describe the chat it just opened — which for a
/// delegated run means its provenance and the parameters it was dispatched
/// with, neither of which is reachable through the listing that hides it.
#[utoipa::path(
    get,
    path = "/me/chats/{chat_id}",
    params(
        ("chat_id" = String, Path, description = "The ID of the chat to retrieve")
    ),
    responses(
        (status = OK, body = ChatDetail, description = "Successfully retrieved the chat"),
        (status = BAD_REQUEST, description = "Invalid chat ID format"),
        (status = NOT_FOUND, description = "When the chat does not exist or is not accessible"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn chat_detail(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(chat_id): Path<String>,
) -> Result<Json<ChatDetail>, StatusCode> {
    let chat_id = Uuid::parse_str(&chat_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await?;

    let chat =
        models::chat::get_chat_detail(&app_state.db, &policy, &me_user.to_subject(), &chat_id)
            .await
            .map_err(|error| {
                let message = error.to_string();
                if message.contains("not found")
                    || message.contains("Access denied")
                    || message.contains("not authorized")
                {
                    StatusCode::NOT_FOUND
                } else {
                    log_internal_server_error(error)
                }
            })?;

    let can_edit = permissions::can_user_edit_chat(&me_user.id, &chat.owner_user_id);
    let available_models = available_models_for_me(&app_state, &policy, &me_user)
        .await
        .map_err(log_internal_server_error)?;

    let reasoning_efforts = available_models
        .iter()
        .filter_map(|model| {
            let value = chat.reasoning_efforts.get(&model.chat_provider_id)?;
            let effort = serde_json::from_value(value.clone()).ok()?;
            model
                .reasoning_effort_options
                .contains(&effort)
                .then(|| (model.chat_provider_id.clone(), effort))
        })
        .collect();
    Ok(Json(ChatDetail {
        reasoning_efforts,
        last_chat_provider_id: app_state
            .effective_saved_model_id(chat.last_chat_provider_id.as_deref(), &available_models),
        last_selected_facets: chat.last_selected_facets,
        id: chat.id.to_string(),
        title_by_summary: chat.title_by_summary,
        title_by_user_provided: chat.title_by_user_provided,
        title_resolved: chat.title_resolved,
        archived_at: chat.archived_at,
        is_pinned: chat.is_pinned,
        mcp_write_tools_enabled: chat.mcp_write_tools_enabled,
        disabled_mcp_server_ids: chat.disabled_mcp_server_ids,
        disabled_mcp_tools: chat.disabled_mcp_tools,
        can_edit,
        assistant_id: chat.assistant_id.map(|id| id.to_string()),
        assistant_name: chat.assistant_name,
        provenance_kind: chat.provenance_kind,
        origin_chat_id: chat.origin_chat_id.map(|id| id.to_string()),
        origin_chat_title: chat.origin_chat_title,
        origin_assistant_id: chat.origin_assistant_id.map(|id| id.to_string()),
        adopted_at: chat.adopted_at,
        expected_output: chat.expected_output,
        constraints: chat.constraints,
        created_via: chat.created_via,
    }))
}

/// Update mutable fields on a chat.
///
/// Supports updating the user-provided title, pin state, the MCP write
/// tools toggle and the disabled MCP server and tool lists.
#[utoipa::path(
    put,
    path = "/me/chats/{chat_id}",
    params(
        ("chat_id" = String, Path, description = "The ID of the chat to update")
    ),
    request_body = UpdateChatRequest,
    responses(
        (status = OK, body = UpdateChatResponse, description = "Successfully updated the chat"),
        (status = BAD_REQUEST, description = "Invalid chat ID format"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "When the chat does not exist or is not accessible"),
        (status = CONFLICT, description = "When pinning an archived chat"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn update_chat(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(chat_id): Path<String>,
    Json(request): Json<UpdateChatRequest>,
) -> Result<Json<UpdateChatResponse>, (StatusCode, String)> {
    let chat_id = Uuid::parse_str(&chat_id)
        .map_err(|_| (StatusCode::BAD_REQUEST, "Invalid chat ID".into()))?;

    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await
        .map_err(|status| (status, "Could not load policy".into()))?;

    if let Some(changes) = &request.reasoning_efforts {
        validate_efforts(&app_state, &policy, &me_user, changes).await?;
    }
    let UpdateChatRequest {
        reasoning_efforts,
        title_by_user_provided,
        is_pinned,
        mcp_write_tools_enabled,
        disabled_mcp_server_ids,
        disabled_mcp_tools,
    } = request;
    let subject = me_user.to_subject();
    let update = async {
        // A request naming only the title treats an omitted title as a
        // removal; one that names any other field leaves the title alone
        // unless it is supplied too.
        let title_only = reasoning_efforts.is_none()
            && is_pinned.is_none()
            && mcp_write_tools_enabled.is_none()
            && disabled_mcp_server_ids.is_none()
            && disabled_mcp_tools.is_none();
        let mut updated_chat = None;
        if let Some(changes) = reasoning_efforts {
            updated_chat = Some(
                models::chat::update_reasoning_efforts(
                    &app_state.db,
                    &policy,
                    &subject,
                    chat_id,
                    &changes,
                )
                .await?,
            );
        }
        if let Some(is_pinned) = is_pinned {
            updated_chat = Some(
                update_chat_is_pinned(&app_state.db, &policy, &subject, &chat_id, is_pinned)
                    .await?,
            );
        }
        if let Some(mcp_write_tools_enabled) = mcp_write_tools_enabled {
            updated_chat = Some(
                update_chat_mcp_write_tools_enabled(
                    &app_state.db,
                    &policy,
                    &subject,
                    &chat_id,
                    mcp_write_tools_enabled,
                )
                .await?,
            );
        }
        if let Some(disabled_mcp_server_ids) = disabled_mcp_server_ids {
            updated_chat = Some(
                update_chat_disabled_mcp_server_ids(
                    &app_state.db,
                    &policy,
                    &subject,
                    &chat_id,
                    disabled_mcp_server_ids,
                )
                .await?,
            );
        }
        if let Some(disabled_mcp_tools) = disabled_mcp_tools {
            updated_chat = Some(
                update_chat_disabled_mcp_tools(
                    &app_state.db,
                    &policy,
                    &subject,
                    &chat_id,
                    disabled_mcp_tools,
                )
                .await?,
            );
        }
        if title_only || title_by_user_provided.is_some() {
            updated_chat = Some(
                update_chat_title_by_user_provided(
                    &app_state.db,
                    &policy,
                    &subject,
                    &chat_id,
                    title_by_user_provided,
                )
                .await?,
            );
        }
        Ok::<_, eyre::Report>(updated_chat.expect("at least one chat update ran"))
    };
    let updated_chat = update.await.map_err(|error| {
        (
            chat_write_error_status(error),
            "Chat update failed".to_owned(),
        )
    })?;

    let title_resolved = resolve_chat_display_name(
        updated_chat.title_by_user_provided.as_deref(),
        updated_chat.title_by_summary.as_deref(),
    );

    Ok(Json(UpdateChatResponse {
        chat_id: updated_chat.id.to_string(),
        title_by_summary: updated_chat.title_by_summary,
        title_by_user_provided: updated_chat.title_by_user_provided,
        title_resolved,
        is_pinned: updated_chat.is_pinned,
        mcp_write_tools_enabled: updated_chat.mcp_write_tools_enabled,
        disabled_mcp_server_ids: updated_chat.disabled_mcp_server_ids,
        disabled_mcp_tools: updated_chat.disabled_mcp_tools,
    }))
}

/// Get a single file by its ID
///
/// This endpoint retrieves information about a specific file by its ID.
#[utoipa::path(
    get,
    path = "/files/{file_id}",
    params(
        ("file_id" = String, Path, description = "The ID of the file to retrieve"),
    ),
    responses(
        (status = OK, body = FileUploadItem, description = "Successfully retrieved the file"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "When the file doesn't exist or doesn't belong to the user"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn get_file(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(file_id): Path<String>,
) -> Result<Json<FileUploadItem>, StatusCode> {
    // Parse the file ID
    let file_id = Uuid::parse_str(&file_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    // Determine if any available model supports image understanding
    let available_models = available_models_for_me(&app_state, &policy, &me_user)
        .await
        .map_err(log_internal_server_error)?;
    let (supports_image_understanding, supports_audio_input) =
        available_models
            .iter()
            .fold((false, false), |(image, audio), model| {
                let config = app_state.config.get_chat_provider(&model.chat_provider_id);
                (
                    image || config.model_capabilities.supports_image_understanding,
                    audio || config.model_capabilities.supports_audio_input,
                )
            });

    // Get all file capabilities for this user
    let all_capabilities =
        get_file_capabilities(supports_image_understanding, supports_audio_input);

    // Get the file upload record with its download URL
    let file_upload = models::file_upload::get_file_upload_with_url_and_token(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &file_id,
        &app_state.file_storage_providers,
        me_user.access_token.as_deref(),
    )
    .await
    .map_err(|e| {
        // If the error is about the file not being found, return 404
        if e.to_string().contains("not found") {
            StatusCode::NOT_FOUND
        } else {
            tracing::error!("Failed to get file upload by ID: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        }
    })?;

    // Evaluate the file capability for this file
    let file_capability =
        find_file_capability_by_filename(&all_capabilities, &file_upload.filename);

    // Convert to FileUploadItem and return
    Ok(Json(FileUploadItem {
        id: file_upload.id.to_string(),
        filename: file_upload.filename,
        download_url: file_upload.download_url,
        preview_url: file_upload.preview_url,
        file_contents_unavailable_missing_permissions: file_upload
            .file_contents_unavailable_missing_permissions,
        is_sharepoint_file: file_upload.file_storage_provider_id == SHAREPOINT_PROVIDER_ID,
        file_capability,
        audio_transcription: file_upload.audio_transcription,
        audio_synthesis: file_upload.audio_synthesis,
        external_id_ews_id: file_upload.external_id_ews_id,
        outlook_provenance: file_upload.outlook_provenance,
    }))
}

fn preview_content_type(filename: &str) -> &'static str {
    match filename
        .rsplit('.')
        .next()
        .map(|ext| ext.to_ascii_lowercase())
    {
        Some(ext) => match ext.as_str() {
            "eml" => "message/rfc822",
            "pdf" => "application/pdf",
            "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            "jpg" | "jpeg" => "image/jpeg",
            "png" => "image/png",
            "gif" => "image/gif",
            "webp" => "image/webp",
            "svg" => "image/svg+xml",
            "bmp" => "image/bmp",
            _ => "application/octet-stream",
        },
        None => "application/octet-stream",
    }
}

/// Content types a browser displays without running scripts or loading
/// subresources on the application's origin, even when a preview URL is
/// opened as a page of its own. Every other preview carries
/// [`ACTIVE_CONTENT_PREVIEW_CSP`].
///
/// `application/pdf` is listed because browsers show a PDF in their own viewer,
/// which runs the PDF's scripts apart from the page's origin, and leaving it
/// unsandboxed keeps a PDF opened by its preview URL, or embedded in a frame,
/// displayable in every browser. The frontend draws PDFs from fetched bytes, so
/// its own viewer is unaffected either way.
const PASSIVE_PREVIEW_CONTENT_TYPES: &[&str] = &[
    "application/pdf",
    "image/bmp",
    "image/gif",
    "image/jpeg",
    "image/png",
    "image/webp",
];

/// Policy for previews whose content type can carry active content, such as
/// SVG, HTML or XML: no scripts, subresources, plugins or form submissions, and
/// an opaque origin when the preview is opened as a document. Inline styles
/// stay allowed so a styled SVG still draws. Responses read with `fetch` and
/// images drawn by `<img>` are not affected.
const ACTIVE_CONTENT_PREVIEW_CSP: &str = "default-src 'none'; style-src 'unsafe-inline'; sandbox";

fn preview_content_security_policy(content_type: &str) -> Option<&'static str> {
    let is_passive = PASSIVE_PREVIEW_CONTENT_TYPES.contains(&content_type);
    (!is_passive).then_some(ACTIVE_CONTENT_PREVIEW_CSP)
}

fn file_preview_headers(filename: &str) -> Result<HeaderMap, InvalidHeaderValue> {
    let content_type = preview_content_type(filename);
    let mut headers = HeaderMap::new();
    headers.insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    headers.insert(
        CONTENT_DISPOSITION,
        HeaderValue::from_str(&build_content_disposition(
            ContentDispositionKind::Inline,
            Some(filename),
        ))?,
    );
    headers.insert(CONTENT_TYPE, HeaderValue::from_static(content_type));
    headers.insert(X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    if let Some(policy) = preview_content_security_policy(content_type) {
        headers.insert(CONTENT_SECURITY_POLICY, HeaderValue::from_static(policy));
    }
    Ok(headers)
}

fn is_eml_filename(filename: &str) -> bool {
    filename
        .rsplit('.')
        .next()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("eml"))
}

fn content_type_essence(content_type: &str) -> &str {
    content_type
        .split(';')
        .next()
        .unwrap_or(content_type)
        .trim()
}

pub(crate) fn effective_upload_content_type(
    filename: &str,
    provided_content_type: Option<&str>,
) -> Option<String> {
    let provided_content_type = provided_content_type.map(content_type_essence);

    // The `.eml` extension is authoritative: an `.eml` is always an RFC822 message, so force
    // `message/rfc822` regardless of the provided type. A client that sends the file's own inner
    // header (`multipart/alternative`/`multipart/mixed`) would otherwise have it preserved, and
    // xberg cannot parse those — the raw content then gets counted, inflating the estimate.
    if is_eml_filename(filename) {
        return Some("message/rfc822".to_string());
    }

    match provided_content_type {
        Some(content_type) if !content_type.eq_ignore_ascii_case("application/octet-stream") => {
            Some(content_type.to_ascii_lowercase())
        }
        _ => Some(preview_content_type(filename).to_string()),
    }
}

/// Get an inline preview for a single file by its ID.
#[utoipa::path(
    get,
    path = "/files/{file_id}/preview",
    params(
        ("file_id" = String, Path, description = "The ID of the file to preview"),
    ),
    responses(
        (status = OK, description = "Successfully retrieved the file preview"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "When the file doesn't exist or doesn't belong to the user"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn get_file_preview(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(file_id): Path<String>,
) -> Result<impl IntoResponse, StatusCode> {
    let file_id = Uuid::parse_str(&file_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let file_upload = models::file_upload::get_file_upload_by_id(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &file_id,
    )
    .await
    .map_err(|e| {
        if e.to_string().contains("not found") {
            StatusCode::NOT_FOUND
        } else {
            tracing::error!("Failed to get file upload by ID for preview: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        }
    })?;

    let file_storage = app_state
        .file_storage_providers
        .get(&file_upload.file_storage_provider_id)
        .ok_or_else(|| {
            tracing::error!(
                "File storage provider '{}' not found for preview",
                file_upload.file_storage_provider_id
            );
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let sharepoint_ctx = if file_storage.is_sharepoint() {
        let access_token = me_user.access_token.as_deref().ok_or_else(|| {
            tracing::error!("No access token available for Sharepoint preview");
            StatusCode::UNAUTHORIZED
        })?;
        Some(crate::services::file_storage::SharepointContext { access_token })
    } else {
        None
    };
    let bytes = file_storage
        .read_file_to_bytes_with_context(&file_upload.file_storage_path, sharepoint_ctx.as_ref())
        .await
        .map_err(|e| {
            tracing::error!("Failed to read file preview: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let headers = file_preview_headers(&file_upload.filename).map_err(|e| {
        tracing::error!("Failed to build preview content disposition header: {}", e);
        StatusCode::INTERNAL_SERVER_ERROR
    })?;
    Ok((headers, bytes))
}

/// Map a chat write failure to its status: a chat the caller may not touch is
/// indistinguishable from one that does not exist.
fn chat_write_error_status(error: Report) -> StatusCode {
    let message = error.to_string();
    if message.contains("not found")
        || message.contains("not authorized")
        || message.contains("Access denied")
    {
        StatusCode::NOT_FOUND
    } else if message.contains("is archived") {
        StatusCode::CONFLICT
    } else {
        log_internal_server_error(error)
    }
}

/// Request to archive a chat
#[derive(Deserialize, ToSchema, Serialize)]
pub struct ArchiveChatRequest {
    // Empty for now - using path parameter for chat_id
}

/// Response from the archive chat endpoint
#[derive(Serialize, ToSchema)]
pub struct ArchiveChatResponse {
    /// The ID of the archived chat
    chat_id: String,
    /// The time when the chat was archived
    archived_at: DateTime<FixedOffset>,
}

/// Response from the unarchive chat endpoint
#[derive(Serialize, ToSchema)]
pub struct UnarchiveChatResponse {
    /// The ID of the unarchived chat
    chat_id: String,
}

/// Response from the archive all chats endpoint
#[derive(Serialize, ToSchema)]
pub struct ArchiveAllChatsResponse {
    /// Number of chats newly archived by this call.
    archived_count: i64,
}

/// Archive a chat
///
/// This endpoint marks a chat as archived by setting its archived_at timestamp.
/// Archived chats can be filtered out from the recent chats listing by default.
/// Delegated runs spawned from the chat are archived along with it, except
/// those whose run has not finished yet.
#[utoipa::path(
    post,
    path = "/chats/{chat_id}/archive",
    params(
        ("chat_id" = String, Path, description = "The ID of the chat to archive")
    ),
    request_body = ArchiveChatRequest,
    responses(
        (status = OK, body = ArchiveChatResponse, description = "Successfully archived the chat"),
        (status = BAD_REQUEST, description = "Invalid chat ID format"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "When the chat does not exist or is not accessible"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn archive_chat_endpoint(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(chat_id): Path<String>,
    Json(_request): Json<ArchiveChatRequest>,
) -> Result<Json<ArchiveChatResponse>, StatusCode> {
    // Parse the chat ID
    let chat_id = Uuid::parse_str(&chat_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    policy
        .rebuild_data_if_needed(&app_state.db, &app_state.config)
        .await
        .map_err(|e| {
            tracing::error!("Failed to rebuild policy data: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    // Archive the chat
    let updated_chat = archive_chat(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        &chat_id,
        app_state.config.generation_status.stale_after_secs,
    )
    .await
    .map_err(chat_write_error_status)?;
    settle_archived_task(&app_state.db, &updated_chat).await;

    // Check if archived_at is set (it should be)
    let archived_at = updated_chat.archived_at.ok_or_else(|| {
        tracing::error!("Failed to archive chat: archived_at is None after update");
        StatusCode::INTERNAL_SERVER_ERROR
    })?;

    // Return the response
    Ok(Json(ArchiveChatResponse {
        chat_id: updated_chat.id.to_string(),
        archived_at,
    }))
}

/// Tells the turn that started `chat` that it was archived, if it still shows
/// the task as waiting. A failure leaves the notice; the archive itself stands.
async fn settle_archived_task(
    db: &sea_orm::DatabaseConnection,
    chat: &crate::db::entity_ext::chats::Model,
) {
    if let Err(error) =
        crate::services::delegated_client_tools::settle_archived_task_slot(db, chat).await
    {
        tracing::warn!(chat_id = %chat.id, %error, "Could not settle an archived task's slot");
    }
}

/// Unarchive a chat
///
/// Clears the chat's archived_at timestamp so it reappears in the default
/// listing. Delegated runs archived along with it stay archived, and
/// unarchiving a chat that is not archived changes nothing.
#[utoipa::path(
    post,
    path = "/chats/{chat_id}/unarchive",
    params(
        ("chat_id" = String, Path, description = "The ID of the chat to unarchive")
    ),
    responses(
        (status = OK, body = UnarchiveChatResponse, description = "Successfully unarchived the chat"),
        (status = BAD_REQUEST, description = "Invalid chat ID format"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "When the chat does not exist or is not accessible"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn unarchive_chat_endpoint(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(chat_id): Path<String>,
) -> Result<Json<UnarchiveChatResponse>, StatusCode> {
    let chat_id = Uuid::parse_str(&chat_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    policy
        .rebuild_data_if_needed(&app_state.db, &app_state.config)
        .await
        .map_err(|e| {
            tracing::error!("Failed to rebuild policy data: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let updated_chat = unarchive_chat(&app_state.db, &policy, &me_user.to_subject(), &chat_id)
        .await
        .map_err(chat_write_error_status)?;

    app_state.global_policy_engine.invalidate_data().await;

    Ok(Json(UnarchiveChatResponse {
        chat_id: updated_chat.id.to_string(),
    }))
}

/// Archive all chats owned by the authenticated user.
///
/// Only chats that are currently not archived are updated.
/// Previously archived chats keep their original `archived_at` timestamp.
#[utoipa::path(
    post,
    path = "/me/chats/archive_all",
    responses(
        (status = OK, body = ArchiveAllChatsResponse, description = "Successfully archived all non-archived chats"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn archive_all_chats_endpoint(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
) -> Result<Json<ArchiveAllChatsResponse>, StatusCode> {
    let parked_tasks = models::chat::parked_delegated_chats_for_owner(&app_state.db, &me_user.id)
        .await
        .map_err(log_internal_server_error)?;
    let archived_count = archive_all_unarchived_chats_for_owner(&app_state.db, &me_user.id)
        .await
        .map_err(log_internal_server_error)?;
    for task in &parked_tasks {
        settle_archived_task(&app_state.db, task).await;
    }

    Ok(Json(ArchiveAllChatsResponse {
        archived_count: models::pagination::u64_to_i64_count(archived_count),
    }))
}

/// Optimize a prompt using the configured prompt optimizer.
#[utoipa::path(
    post,
    path = "/prompt-optimizer",
    request_body = PromptOptimizerRequest,
    responses(
        (status = OK, body = PromptOptimizerResponse, description = "Successfully optimized the prompt"),
        (status = BAD_REQUEST, description = "Invalid prompt"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "Prompt optimizer is not enabled"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn prompt_optimizer(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Json(request): Json<PromptOptimizerRequest>,
) -> Result<Json<PromptOptimizerResponse>, StatusCode> {
    if !app_state.config.prompt_optimizer.enabled {
        tracing::warn!("Prompt optimizer is not enabled");
        return Err(StatusCode::NOT_FOUND);
    }

    if request.prompt.trim().is_empty() {
        return Err(StatusCode::BAD_REQUEST);
    }

    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await?;

    authorize!(
        policy,
        &me_user.to_subject(),
        &Resource::PromptOptimizerSingleton,
        Action::Create
    )
    .map_err(|e| {
        tracing::warn!("Prompt optimizer authorization failed: {}", e);
        StatusCode::UNAUTHORIZED
    })?;

    let prompt_spec = app_state
        .config
        .prompt_optimizer
        .prompt
        .as_ref()
        .ok_or_else(|| {
            tracing::error!("Prompt optimizer is enabled but no system prompt configured");
            StatusCode::INTERNAL_SERVER_ERROR
        })?;
    let system_prompt = app_state
        .resolve_prompt_source(prompt_spec)
        .await
        .map_err(|e| {
            tracing::error!("Failed to resolve prompt optimizer system prompt: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let ChatProviderConfigWithId {
        chat_provider_config,
        ..
    } = app_state
        .chat_provider_for_prompt_optimizer()
        .map_err(|e| {
            tracing::error!("Failed to get prompt optimizer chat provider: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let chat_options = build_chat_options_for_completion(
        &chat_provider_config.model_settings,
        &chat_provider_config.model_capabilities,
    );
    let mut chat_request: ChatRequest = Default::default();
    chat_request = chat_request.append_message(GenAiChatMessage::system(system_prompt));
    chat_request = chat_request.append_message(GenAiChatMessage::user(request.prompt));

    let optimized_completion = app_state
        .genai_for_prompt_optimizer()
        .map_err(log_internal_server_error)?
        .exec_chat("PLACEHOLDER_MODEL", chat_request, Some(&chat_options))
        .await
        .map_err(|e| {
            tracing::error!("Failed to optimize prompt: {}", e);
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    let optimized_prompt = optimized_completion
        .first_text()
        .ok_or_else(|| {
            tracing::error!("No text content in prompt optimizer response");
            StatusCode::INTERNAL_SERVER_ERROR
        })?
        .to_string();

    Ok(Json(PromptOptimizerResponse { optimized_prompt }))
}

/// Get available chat models for the user
///
/// This endpoint returns all available chat models (providers) that the user can use.
/// Each model includes the provider ID and display name.
#[utoipa::path(
    get,
    path = "/me/models",
    responses(
        (status = OK, body = Vec<ChatModel>, description = "Successfully retrieved available models"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn available_models(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
) -> Result<Json<Vec<ChatModel>>, StatusCode> {
    let models = app_state
        .available_models_with_headers_context(
            &policy,
            &me_user.to_subject(),
            &me_user.groups,
            Some(&ChatProviderHeadersContext::new(
                &me_user.id,
                &me_user.id_token_claims,
            )),
        )
        .await
        .map_err(log_internal_server_error)?
        .into_iter()
        .map(|model| ChatModel {
            reasoning_effort_options: model.reasoning_effort_options,
            reasoning_effort_default: model.reasoning_effort_default,
            chat_provider_id: model.chat_provider_id,
            model_display_name: model.model_display_name,
            model_description: model.model_description,
            model_icon: model.model_icon,
        })
        .collect();

    Ok(Json(models))
}

/// Get available file capabilities
///
/// This endpoint returns all available file capabilities based on the configured
/// file processors and model capabilities. An optional model_id can be provided
/// to get capabilities specific to that model (particularly for image understanding).
#[utoipa::path(
    get,
    path = "/me/file-capabilities",
    params(
        ("model_id" = Option<String>, Query, description = "Optional model ID to get capabilities specific to that model")
    ),
    responses(
        (status = OK, body = Vec<FileCapability>, description = "Successfully retrieved file capabilities"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = NOT_FOUND, description = "When the specified model_id is not found"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn file_capabilities(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    axum::extract::Query(params): axum::extract::Query<FileCapabilitiesQuery>,
) -> Result<Json<Vec<FileCapability>>, StatusCode> {
    // Determine if image understanding is supported
    let (supports_image_understanding, supports_audio_input) =
        if let Some(model_id) = params.model_id {
            let model_id = app_state
                .config
                .resolve_chat_provider_id(&model_id)
                .map_err(|_| StatusCode::NOT_FOUND)?
                .to_string();
            if !policy
                .filter_authorized_chat_provider_ids(
                    &me_user.to_subject(),
                    &me_user.groups,
                    std::slice::from_ref(&model_id),
                )
                .await
                .map_err(log_internal_server_error)?
                .contains(&model_id)
            {
                return Err(StatusCode::NOT_FOUND);
            }

            // Get the specific model's capabilities
            let provider_config = app_state.config.get_chat_provider(&model_id);

            (
                provider_config
                    .model_capabilities
                    .supports_image_understanding,
                provider_config.model_capabilities.supports_audio_input,
            )
        } else {
            // Without a specific model, check if ANY available model supports image understanding
            let available_models = available_models_for_me(&app_state, &policy, &me_user)
                .await
                .map_err(log_internal_server_error)?;

            available_models
                .iter()
                .fold((false, false), |(image, audio), model| {
                    let config = app_state.config.get_chat_provider(&model.chat_provider_id);
                    (
                        image || config.model_capabilities.supports_image_understanding,
                        audio || config.model_capabilities.supports_audio_input,
                    )
                })
        };

    // Get file capabilities based on image support
    let mut capabilities =
        get_file_capabilities(supports_image_understanding, supports_audio_input);
    apply_upload_policy(
        &mut capabilities,
        &app_state.config.file_uploads.upload_allowed_if_supports,
    );

    Ok(Json(capabilities))
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct FileCapabilitiesQuery {
    /// Optional model ID to get capabilities specific to that model
    model_id: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::{
        ProfilePhotoSubject, effective_upload_content_type, fetch_entra_id_profile_photo_data_url,
        file_preview_headers, graph_profile_photo_path, is_entra_id_profile, preview_content_type,
    };
    use axum::http::StatusCode;
    use axum::http::header::{
        CACHE_CONTROL, CONTENT_DISPOSITION, CONTENT_SECURITY_POLICY, CONTENT_TYPE,
        X_CONTENT_TYPE_OPTIONS,
    };
    use axum::routing::get;
    use axum::{Router, response::IntoResponse};
    use serde_json::json;

    #[test]
    fn preview_content_type_supports_eml() {
        assert_eq!(preview_content_type("message.eml"), "message/rfc822");
    }

    #[test]
    fn file_preview_headers_send_nosniff_and_policy_per_type() {
        let cases = [
            ("diagram.svg", "image/svg+xml", true),
            ("page.html", "application/octet-stream", true),
            ("feed.xml", "application/octet-stream", true),
            ("message.eml", "message/rfc822", true),
            (
                "draft.docx",
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                true,
            ),
            ("recording.mp3", "application/octet-stream", true),
            ("transcript.md", "application/octet-stream", true),
            ("no_extension", "application/octet-stream", true),
            ("report.pdf", "application/pdf", false),
            ("photo.JPG", "image/jpeg", false),
            ("photo.jpeg", "image/jpeg", false),
            ("photo.png", "image/png", false),
            ("animation.gif", "image/gif", false),
            ("photo.webp", "image/webp", false),
            ("scan.bmp", "image/bmp", false),
        ];

        for (filename, content_type, restricted) in cases {
            let headers = file_preview_headers(filename).unwrap();

            assert_eq!(headers[CONTENT_TYPE], content_type, "{filename}");
            assert_eq!(headers[X_CONTENT_TYPE_OPTIONS], "nosniff", "{filename}");
            assert_eq!(headers[CACHE_CONTROL], "private, no-store", "{filename}");
            assert!(
                headers[CONTENT_DISPOSITION]
                    .to_str()
                    .unwrap()
                    .starts_with("inline; "),
                "{filename}"
            );
            assert_eq!(
                headers
                    .get(CONTENT_SECURITY_POLICY)
                    .map(|value| value.to_str().unwrap()),
                restricted.then_some("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
                "{filename}"
            );
        }
    }

    #[test]
    fn effective_upload_content_type_uses_eml_fallback_for_octet_stream() {
        assert_eq!(
            effective_upload_content_type("message.eml", Some("application/octet-stream")),
            Some("message/rfc822".to_string())
        );
    }

    #[test]
    fn effective_upload_content_type_preserves_message_rfc822() {
        assert_eq!(
            effective_upload_content_type("message.eml", Some("message/rfc822")),
            Some("message/rfc822".to_string())
        );
    }

    #[test]
    fn effective_upload_content_type_forces_eml_with_multipart_type() {
        // Regression: a client sending the `.eml`'s own inner header must not bypass the override.
        // xberg errors on `multipart/*`, so the raw bytes used to be counted (~600k tokens for
        // a newsletter whose real content is ~6k).
        assert_eq!(
            effective_upload_content_type("message.eml", Some("multipart/alternative")),
            Some("message/rfc822".to_string())
        );
        assert_eq!(
            effective_upload_content_type("thread.eml", Some("multipart/mixed; boundary=abc")),
            Some("message/rfc822".to_string())
        );
    }

    #[test]
    fn effective_upload_content_type_normalizes_eml_text_plain() {
        assert_eq!(
            effective_upload_content_type("message.eml", Some("text/plain; charset=utf-8")),
            Some("message/rfc822".to_string())
        );
    }

    #[test]
    fn effective_upload_content_type_normalizes_eml_text_html() {
        assert_eq!(
            effective_upload_content_type("message.eml", Some("text/html; charset=utf-8")),
            Some("message/rfc822".to_string())
        );
    }

    #[test]
    fn is_entra_id_profile_detects_microsoft_issuer() {
        let claims = json!({
            "iss": "https://login.microsoftonline.com/tenant-id/v2.0",
            "sub": "subject",
        });

        assert!(is_entra_id_profile(&claims));
    }

    #[test]
    fn is_entra_id_profile_detects_entra_specific_claims() {
        let claims = json!({
            "iss": "https://example.com/issuer",
            "sub": "subject",
            "oid": "organization-user-id",
            "tid": "tenant-id",
        });

        assert!(is_entra_id_profile(&claims));
    }

    #[test]
    fn is_entra_id_profile_rejects_other_oidc_providers() {
        let claims = json!({
            "iss": "https://accounts.example.com",
            "sub": "subject",
        });

        assert!(!is_entra_id_profile(&claims));
    }

    #[test]
    fn graph_profile_photo_path_encodes_user_identifier() {
        assert_eq!(
            graph_profile_photo_path(ProfilePhotoSubject::User("owner+test@example.com")),
            "/users/owner%2Btest%40example.com/photo/$value"
        );
    }

    #[tokio::test]
    async fn fetch_entra_id_profile_photo_data_url_encodes_graph_photo() {
        let app = Router::new().route(
            "/me/photo/$value",
            get(|| async {
                (
                    [(axum::http::header::CONTENT_TYPE, "image/png")],
                    vec![1_u8, 2, 3],
                )
                    .into_response()
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let http_client = reqwest::Client::new();
        let data_url = fetch_entra_id_profile_photo_data_url(
            &http_client,
            &format!("http://{addr}"),
            "graph-access-token",
            ProfilePhotoSubject::Me,
        )
        .await
        .unwrap();

        assert_eq!(data_url, Some("data:image/png;base64,AQID".to_string()));
    }

    #[tokio::test]
    async fn fetch_entra_id_profile_photo_data_url_treats_404_as_missing() {
        let app = Router::new().route("/me/photo/$value", get(|| async { StatusCode::NOT_FOUND }));
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        tokio::spawn(async move {
            axum::serve(listener, app).await.unwrap();
        });

        let http_client = reqwest::Client::new();
        let data_url = fetch_entra_id_profile_photo_data_url(
            &http_client,
            &format!("http://{addr}"),
            "graph-access-token",
            ProfilePhotoSubject::Me,
        )
        .await
        .unwrap();

        assert_eq!(data_url, None);
    }
}
