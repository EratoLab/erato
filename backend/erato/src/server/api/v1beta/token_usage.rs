use crate::db::entity::chats;
use crate::db::entity::messages;
use crate::db::entity::prelude::*;
use crate::models::chat::get_chat_by_message_id;
use crate::models::message::{
    ContentPart, ContentPartText, GenerationInputMessages, GenerationRequestContext, MessageRole,
    MessageSchema,
};
use crate::policy::engine::{PolicyEngine, authorize};
use crate::policy::types::{Action, Resource};
use crate::server::api::v1beta::file_resolution::resolve_and_plan_attachments;
use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::server::api::v1beta::message_streaming::{
    ActionFacetRequest, MeProfileChatRequestInput, prepare_chat_request_with_adapters,
    remove_null_characters, resolve_effective_selected_facet_ids,
};
use crate::services::file_context::{Attachment, Coverage};
use crate::services::file_parsing::parse_file;
use crate::services::file_processing_cached;

use crate::services::prompt_composition::traits::MessageRepository;
use crate::services::prompt_composition::{
    AppStateFileResolver, AppStatePromptProvider, DatabaseMessageRepository,
    PromptCompositionUserInput,
};
use crate::state::{AppState, ChatProviderConfigWithId};
use async_trait::async_trait;
use axum::extract::State;
use axum::{Extension, Json};
use base64::{Engine as _, engine::general_purpose};
use chrono::Utc;
use eyre::Report;
#[cfg(test)]
use genai::chat::ChatMessage;
use genai::chat::ChatRequest;
use sea_orm::prelude::Uuid;
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use tracing::instrument;
use utoipa::ToSchema;

#[derive(Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub struct TokenUsageRequest {
    #[schema(example = "00000000-0000-0000-0000-000000000000")]
    /// The previous message ID to anchor chat history context.
    /// Preferred over `previous_message_id` for new clients.
    chat_previous_message_id: Option<Uuid>,
    #[schema(example = "Hello, world!")]
    /// Content for the new message being composed.
    /// Preferred over `user_message` for new clients.
    new_message_content: Option<String>,
    /// Configuration for estimating a new chat context.
    new_chat: Option<TokenUsageNewChatInput>,
    /// File content inputs to include in the estimation.
    file: Option<TokenUsageFileInput>,
    /// Inline file payloads to include in the estimation without persisting
    /// them. Used by clients (e.g. the Outlook add-in) that want to count
    /// transient content — the previewed email body — toward the token budget
    /// without writing a `file_uploads` row that would later orphan if the
    /// user dismissed the preview. Each entry is parsed in-place and included
    /// in the response's `file_details` alongside any `input_files_ids`.
    virtual_files: Option<Vec<TokenUsageVirtualFile>>,
    #[schema(example = "You are a concise legal assistant.")]
    /// Additional system prompt content to include in the estimation.
    system_prompt: Option<String>,

    // Legacy fields kept for backwards compatibility.
    #[schema(example = "00000000-0000-0000-0000-000000000000")]
    /// The ID of the message that this message is a response to. If this is the first message in the chat, this should be empty.
    previous_message_id: Option<Uuid>,
    #[schema(example = "00000000-0000-0000-0000-000000000000")]
    /// The ID of an existing chat to use. If provided, the chat with this ID will be used instead of creating a new one.
    existing_chat_id: Option<Uuid>,
    #[schema(example = "Hello, world!")]
    /// The text of the message.
    #[serde(default)]
    user_message: String,
    #[schema(example = "[\"00000000-0000-0000-0000-000000000000\"]")]
    /// The IDs of any files attached to this message. These files must already be uploaded to the file_uploads table.
    #[serde(default)]
    input_files_ids: Vec<Uuid>,
    #[schema(example = "gpt-4o")]
    /// Optional chat provider ID to use for token estimation. If not provided, uses the default provider.
    #[schema(nullable = false)]
    chat_provider_id: Option<String>,
    /// IDs of facets selected by the user for this estimation.
    #[serde(default)]
    selected_facet_ids: Vec<String>,
    /// Optional action facet to apply during this estimation.
    action_facet: Option<ActionFacetRequest>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub struct TokenUsageNewChatInput {
    #[schema(example = "00000000-0000-0000-0000-000000000000")]
    /// Optional assistant ID for new chat context.
    assistant_id: Option<Uuid>,
}

#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub struct TokenUsageFileInput {
    #[schema(example = "[\"00000000-0000-0000-0000-000000000000\"]")]
    /// File upload IDs to include in estimation.
    #[serde(default)]
    input_files_ids: Vec<Uuid>,
}

/// Inline file content (not persisted) included in a token estimate. The
/// server decodes the base64 payload, runs the same parser the upload route
/// uses, tokenizes the result, and discards the bytes once the response is
/// sent. Per-file size cap matches the upload endpoint's
/// `max_upload_size_bytes` config.
#[derive(Debug, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub struct TokenUsageVirtualFile {
    #[schema(example = "preview.eml")]
    /// Original filename (used for content-type fallback and tokenizer header).
    pub filename: String,
    #[schema(example = "message/rfc822")]
    /// Provided MIME type. Normalized via the same fallback rules as
    /// `/me/files` (e.g. `application/octet-stream` for `.eml` becomes
    /// `message/rfc822`).
    pub content_type: Option<String>,
    /// Standard base64 (RFC 4648) of the raw file bytes.
    pub base64: String,
}

/// Token usage statistics for the request
#[derive(Debug, ToSchema, Serialize)]
pub struct TokenUsageStats {
    /// Total number of tokens in the request
    total_tokens: usize,
    /// Number of tokens in the user message
    user_message_tokens: usize,
    /// Number of tokens in previous messages (chat history)
    history_tokens: usize,
    /// Number of tokens in file contents
    file_tokens: usize,
    /// The configured model's maximum token limit
    max_tokens: u32,
    /// Remaining tokens available for the model response
    remaining_tokens: u32,
    /// The chat provider ID that was used for this estimation
    chat_provider_id: String,
}

/// Token usage details for an individual file
#[derive(Debug, ToSchema, Serialize)]
pub struct TokenUsageResponseFileItem {
    /// The unique ID of the file
    id: String,
    /// The original filename of the file
    filename: String,
    /// Number of tokens used for this file's content
    token_count: usize,
    #[schema(required = false)]
    inclusion_mode: crate::services::file_context::InclusionMode,
    #[schema(required = false)]
    reason: String,
    #[schema(required = false)]
    included_token_count: usize,
    #[schema(required = false, nullable = false)]
    #[serde(skip_serializing_if = "Option::is_none")]
    full_token_count: Option<usize>,
    #[schema(required = false)]
    coverage: Coverage,
}

/// Response for the token_usage_estimate endpoint
#[derive(Debug, ToSchema, Serialize)]
pub struct TokenUsageResponse {
    /// Overall statistics about token usage
    stats: TokenUsageStats,
    /// Detailed token usage for each file
    file_details: Vec<TokenUsageResponseFileItem>,
}

struct SyntheticMessageRepository<'a> {
    base: DatabaseMessageRepository<'a>,
    synthetic_message: messages::Model,
}

#[async_trait]
impl<'a> MessageRepository for SyntheticMessageRepository<'a> {
    async fn get_message_by_id(&self, message_id: &Uuid) -> Result<messages::Model, Report> {
        if *message_id == self.synthetic_message.id {
            Ok(self.synthetic_message.clone())
        } else {
            self.base.get_message_by_id(message_id).await
        }
    }

    async fn get_generation_input_messages(
        &self,
        previous_message_id: &Uuid,
        num_messages: usize,
    ) -> Result<Vec<messages::Model>, Report> {
        let mut messages_vec = Vec::new();
        let mut current_message_id = Some(*previous_message_id);
        let mut count = 0;

        while let Some(msg_id) = current_message_id {
            if count >= num_messages {
                break;
            }

            let message = if msg_id == self.synthetic_message.id {
                self.synthetic_message.clone()
            } else {
                self.base.get_message_by_id(&msg_id).await?
            };
            current_message_id = message.previous_message_id;
            messages_vec.push(message);
            count += 1;
        }

        messages_vec.reverse();
        Ok(messages_vec)
    }
}

#[utoipa::path(
    post,
    path = "/token_usage/estimate",
    request_body = TokenUsageRequest,
    responses(
        (status = OK, body = TokenUsageResponse),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "When an internal server error occurs")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn token_usage_estimate(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Json(mut request): Json<TokenUsageRequest>,
) -> Result<Json<TokenUsageResponse>, (axum::http::StatusCode, String)> {
    // Validate action facet (token estimation has no platform header, default to "web")
    crate::server::api::v1beta::message_streaming::validate_action_facet(
        &app_state.config,
        request.action_facet.as_mut(),
        "web",
    )?;

    let subject = me_user.to_subject();
    let previous_message_id = request
        .chat_previous_message_id
        .or(request.previous_message_id);
    let mut new_message_content = request.new_message_content.clone().unwrap_or_default();
    if !request.user_message.is_empty() {
        if !new_message_content.is_empty() {
            new_message_content.push('\n');
        }
        new_message_content.push_str(&request.user_message);
    }

    let mut file_id_set = HashSet::new();
    let mut input_file_ids = Vec::new();
    let mut push_file_id = |file_id: Uuid| {
        if file_id_set.insert(file_id) {
            input_file_ids.push(file_id);
        }
    };
    for file_id in &request.input_files_ids {
        push_file_id(*file_id);
    }
    if let Some(file_input) = request.file.as_ref() {
        for file_id in &file_input.input_files_ids {
            push_file_id(*file_id);
        }
    }

    let mut chat = None;
    let mut assistant_config = None;

    if let Some(prev_msg_id) = previous_message_id {
        let resolved_chat = get_chat_by_message_id(&app_state.db, &policy, &subject, &prev_msg_id)
            .await
            .map_err(|err| {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed to resolve chat from previous_message_id: {}", err),
                )
            })?;
        let resolved_assistant_config = crate::models::chat::get_chat_assistant_configuration(
            &app_state.db,
            &policy,
            &subject,
            &resolved_chat,
        )
        .await
        .map_err(|err| {
            (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to load assistant configuration: {}", err),
            )
        })?;
        chat = Some(resolved_chat);
        assistant_config = resolved_assistant_config;
    } else if let Some(existing_chat_id) = request.existing_chat_id {
        let resolved_chat = match Chats::find_by_id(existing_chat_id).one(&app_state.db).await {
            Ok(Some(chat)) => {
                if let Err(err) = authorize!(
                    &policy,
                    &subject,
                    &Resource::Chat(chat.id.to_string()),
                    Action::Read
                ) {
                    return Err((axum::http::StatusCode::UNAUTHORIZED, err.to_string()));
                }
                chat
            }
            Ok(None) => {
                return Err((
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Chat with ID {} not found", existing_chat_id),
                ));
            }
            Err(err) => {
                return Err((
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed to load chat: {}", err),
                ));
            }
        };
        let resolved_assistant_config = crate::models::chat::get_chat_assistant_configuration(
            &app_state.db,
            &policy,
            &subject,
            &resolved_chat,
        )
        .await
        .map_err(|err| {
            (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to load assistant configuration: {}", err),
            )
        })?;
        chat = Some(resolved_chat);
        assistant_config = resolved_assistant_config;
    } else if let Some(new_chat) = request.new_chat.as_ref() {
        if let Some(assistant_id) = new_chat.assistant_id {
            let resolved_assistant_config = crate::models::assistant::get_assistant_with_files(
                &app_state.db,
                &policy,
                &subject,
                assistant_id,
                false,
            )
            .await
            .map_err(|err| {
                (
                    super::chat_write_error_status(err),
                    "Failed to load assistant for new_chat".to_owned(),
                )
            })?;
            assistant_config = Some(resolved_assistant_config);
        }

        let assistant_configuration = new_chat
            .assistant_id
            .map(|assistant_id| serde_json::json!({ "assistant_id": assistant_id }));
        let now = Utc::now().into();
        let synthetic_chat = chats::Model {
            id: Uuid::new_v4(),
            owner_user_id: me_user.id.clone(),
            created_at: now,
            updated_at: now,
            title_by_summary: None,
            archived_at: None,
            title_by_user_provided: None,
            is_pinned: false,
            assistant_configuration,
            assistant_id: new_chat.assistant_id,
            origin_chat_id: None,
            active_generation_id: None,
            generation_state: None,
            generation_started_at: None,
            generation_heartbeat_at: None,
            generation_ended_at: None,
            mcp_write_tools_enabled: true,
            disabled_mcp_server_ids: Vec::new(),
            reasoning_efforts: serde_json::json!({}),
            disabled_mcp_tools: Vec::new(),
            created_via: crate::models::chat::ChatCreatedVia::Web.as_str().to_owned(),
        };
        chat = Some(synthetic_chat);
    }

    let history_message_id = if previous_message_id.is_some() {
        previous_message_id
    } else if let Some(chat) = chat.as_ref() {
        find_latest_message_id(&app_state.db, chat.id)
            .await
            .map_err(|err| {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed to determine latest message for chat: {}", err),
                )
            })?
    } else {
        None
    };

    let user_message_tokens = if new_message_content.is_empty() {
        0
    } else {
        let span = tracing::info_span!(
            "count_user_message_tokens",
            message_length = new_message_content.len(),
            token_count = tracing::field::Empty,
        );
        let _enter = span.enter();
        file_processing_cached::get_token_count_cached(&app_state, &new_message_content)
            .await
            .inspect(|count| {
                span.record("token_count", count);
                tracing::debug!(token_count = count, "User message tokens counted");
            })
            .map_err(|err| {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed to count tokens for user message: {}", err),
                )
            })?
    };

    // Authorize current uploads before any extraction/storage read.
    for id in &input_file_ids {
        crate::models::file_upload::get_file_upload_by_id(&app_state.db, &policy, &subject, id)
            .await
            .map_err(|err| (axum::http::StatusCode::FORBIDDEN, err.to_string()))?;
    }
    let virtual_files =
        process_virtual_files(&app_state, request.virtual_files.as_deref().unwrap_or(&[])).await?;
    let effective_provider = request.chat_provider_id.as_deref().or_else(|| {
        assistant_config
            .as_ref()
            .and_then(|a| a.default_chat_provider.as_deref())
    });
    let provider_result = app_state
        .chat_provider_for_chatcompletion(&policy, &subject, &me_user.groups, effective_provider)
        .await;
    let provider_result = if request.chat_provider_id.is_none() && provider_result.is_err() {
        app_state
            .chat_provider_for_chatcompletion(&policy, &subject, &me_user.groups, None)
            .await
    } else {
        provider_result
    };
    let ChatProviderConfigWithId {
        chat_provider_config,
        chat_provider_id,
    } = provider_result.map_err(|err| {
        (
            axum::http::StatusCode::INTERNAL_SERVER_ERROR,
            err.to_string(),
        )
    })?;
    let max_context_tokens = chat_provider_config.model_capabilities.context_size_tokens as u32;
    let attachment_plans;

    let chat_request = if let Some(chat) = chat.as_ref() {
        let synthetic_message_id = Uuid::new_v4();
        let raw_message = MessageSchema {
            role: MessageRole::User,
            content: vec![ContentPart::Text(ContentPartText {
                text: new_message_content.clone(),
            })],
            name: None,
            additional_fields: Default::default(),
        }
        .to_json()
        .map_err(|err| {
            (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to serialize synthetic message: {}", err),
            )
        })?;

        let now = Utc::now().into();
        let synthetic_message = messages::Model {
            client_message_id: None,
            id: synthetic_message_id,
            chat_id: chat.id,
            raw_message,
            created_at: now,
            updated_at: now,
            previous_message_id: history_message_id,
            sibling_message_id: None,
            is_message_in_active_thread: true,
            generation_input_messages: None,
            input_file_uploads: None,
            generation_parameters: None,
            generation_metadata: None,
            input_parameters: None,
        };

        let base_repo = DatabaseMessageRepository {
            conn: &app_state.db,
            policy: &policy,
            subject: &subject,
        };
        let message_repo = SyntheticMessageRepository {
            base: base_repo,
            synthetic_message,
        };
        let file_resolver = AppStateFileResolver {
            app_state: &app_state,
            access_token: me_user.access_token.as_deref(),
        };
        let prompt_provider = AppStatePromptProvider {
            app_state: &app_state,
            policy: &policy,
            subject: &subject,
            access_token: me_user.access_token.as_deref(),
        };
        let selected_facet_ids = policy
            .filter_authorized_facet_ids(
                &subject,
                &me_user.groups,
                &resolve_effective_selected_facet_ids(
                    &app_state.config.facets,
                    &request.selected_facet_ids,
                    assistant_config.as_ref(),
                ),
            )
            .await
            .map_err(|err| {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("Failed to filter authorized facets: {}", err),
                )
            })?;
        let user_input = PromptCompositionUserInput {
            just_submitted_user_message_id: synthetic_message_id,
            requested_chat_provider_id: request.chat_provider_id.clone(),
            new_input_file_ids: input_file_ids.clone(),
            selected_facet_ids,
            action_facet: request.action_facet.as_ref().map(|af| {
                crate::services::prompt_composition::types::ActionFacetUserInput {
                    id: af.id.clone(),
                    args: af.args.clone(),
                }
            }),
            turn_instructions: Default::default(),
            delegation_targets: Vec::new(),
            allow_assistant_discovery: false,
            delegation_run_mode: Default::default(),
            // An estimate mirrors a user turn, which may plan tasks.
            use_reasoning_effort_picker: false,
            suppress_task_offer: false,
        };
        let me_profile_input = MeProfileChatRequestInput::from_me_profile(&me_user);

        let prepared = prepare_chat_request_with_adapters(
            &app_state,
            &policy,
            chat,
            user_input,
            GenerationRequestContext::default(),
            &me_profile_input,
            assistant_config.clone(),
            &message_repo,
            &file_resolver,
            &prompt_provider,
            &virtual_files,
        )
        .await
        .map_err(|err| {
            (
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                format!("Failed to prepare chat request: {}", err),
            )
        })?;
        let chat_request = prepared.chat_request().clone();
        attachment_plans = prepared.attachment_plans;
        chat_request
    } else {
        let mut messages = GenerationInputMessages { messages: vec![] };
        if !new_message_content.is_empty() {
            messages
                .messages
                .push(crate::models::message::InputMessage {
                    role: MessageRole::User,
                    content: ContentPart::Text(ContentPartText {
                        text: new_message_content.clone(),
                    }),
                });
        }
        for id in &input_file_ids {
            messages
                .messages
                .push(crate::models::message::InputMessage {
                    role: MessageRole::User,
                    content: ContentPart::TextFilePointer(
                        crate::models::message::ContentPartTextFilePointer {
                            file_upload_id: *id,
                        },
                    ),
                });
        }
        let (messages, plans) = resolve_and_plan_attachments(
            &app_state,
            messages,
            me_user.access_token.as_deref(),
            &chat_provider_config,
            &virtual_files,
        )
        .await
        .map_err(|err| (axum::http::StatusCode::BAD_REQUEST, err.to_string()))?;
        attachment_plans = plans;
        messages.into_chat_request()
    };

    let mut chat_request = chat_request;
    if let Some(system_prompt) = request.system_prompt.as_ref()
        && !system_prompt.is_empty()
    {
        chat_request.system = Some(match chat_request.system {
            Some(existing) if !existing.is_empty() => format!("{}\n{}", existing, system_prompt),
            _ => system_prompt.clone(),
        });
    }

    let total_file_tokens: usize = attachment_plans.iter().map(|p| p.token_count).sum();
    let image_tokens: usize = attachment_plans.iter().map(|p| p.native_image_tokens).sum();
    let file_details = attachment_plans
        .into_iter()
        .map(|p| TokenUsageResponseFileItem {
            id: p.id,
            filename: p.filename,
            token_count: p.token_count,
            included_token_count: p.token_count,
            inclusion_mode: p.inclusion_mode,
            reason: p.reason,
            full_token_count: p.full_token_count,
            coverage: p.coverage,
        })
        .collect();
    let total_tokens = count_tokens_for_chat_request(&app_state, &chat_request)
        .await
        .map_err(|err| (axum::http::StatusCode::INTERNAL_SERVER_ERROR, err))?
        + image_tokens;

    let history_tokens_without_user = total_tokens
        .saturating_sub(user_message_tokens)
        .saturating_sub(total_file_tokens);

    let remaining_tokens = max_context_tokens.saturating_sub(total_tokens as u32);

    Ok(Json(TokenUsageResponse {
        stats: TokenUsageStats {
            total_tokens,
            user_message_tokens,
            history_tokens: history_tokens_without_user,
            file_tokens: total_file_tokens,
            max_tokens: max_context_tokens,
            remaining_tokens,
            chat_provider_id,
        },
        file_details,
    }))
}

/// Decodes and parses each `TokenUsageVirtualFile` into the same
/// `FileContentsForGeneration` shape that `process_files_parallel_cached`
/// produces for persisted uploads, so the per-file token loop can treat
/// them uniformly. Bypasses `file_bytes_cache` / `file_contents_cache`
/// (which are keyed on `file_id`) — the bytes are transient. The downstream
/// `token_count_cache` is keyed on the formatted content string, so
/// content that matches a persisted upload still hits the same cache entry.
async fn process_virtual_files(
    app_state: &AppState,
    virtual_files: &[TokenUsageVirtualFile],
) -> Result<Vec<Attachment>, (axum::http::StatusCode, String)> {
    let max_upload_size = app_state
        .config
        .max_upload_size_bytes()
        .map(|v| v as usize)
        .unwrap_or(50 * 1024 * 1024);

    let mut converted = Vec::with_capacity(virtual_files.len());
    for vf in virtual_files {
        let bytes = general_purpose::STANDARD
            .decode(&vf.base64)
            .map_err(|err| {
                (
                    axum::http::StatusCode::BAD_REQUEST,
                    format!(
                        "virtual_files[{}] has invalid base64 payload: {}",
                        vf.filename, err
                    ),
                )
            })?;

        if bytes.len() > max_upload_size {
            return Err((
                axum::http::StatusCode::PAYLOAD_TOO_LARGE,
                format!(
                    "virtual_files[{}] exceeds max upload size of {} bytes",
                    vf.filename, max_upload_size
                ),
            ));
        }

        let content_type = crate::server::api::v1beta::effective_upload_content_type(
            &vf.filename,
            vf.content_type.as_deref(),
        );

        let permit = app_state
            .file_processing_semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|err| {
                (
                    axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                    format!("File processing semaphore closed: {}", err),
                )
            })?;

        let limits = &app_state.config.file_processor.limits;
        let mut attachment = Attachment {
            requested_in_full: false,
            retrieval_indicator:
                "Full extracted text retrieval: unavailable (missing accessible persisted bytes)."
                    .into(),
            id: Uuid::new_v4().to_string(),
            filename: vf.filename.clone(),
            uri: None,
            text: None,
            csv_source: None,
            image: None,
            image_tokens: 0,
            coverage: Coverage::Unavailable,
            reason: "extraction_input_limit: content was not extracted".into(),
        };
        use crate::services::file_processing_cached::{has_text_prefix, native_image_mime_type};
        if let Some(mime_type) = native_image_mime_type(&bytes) {
            attachment.image = Some(ContentPart::Image(
                crate::models::message::ContentPartImage {
                    content_type: mime_type.to_string(),
                    base64_data: vf.base64.clone(),
                },
            ));
            attachment.coverage = Coverage::Complete;
            attachment.reason = "complete".into();
            converted.push(attachment);
            continue;
        }
        // As for a stored file: an image of a type no model takes counts as
        // text if it reads as text, else as a reference only.
        let content_type =
            if crate::models::message::is_image_file(&vf.filename) || infer::is_image(&bytes) {
                if !has_text_prefix(&bytes) {
                    attachment.reason = "Erato could not extract text from this file.".into();
                    converted.push(attachment);
                    continue;
                }
                Some("text/plain".to_string())
            } else {
                content_type
            };
        if !crate::services::file_context::prepare_eager_attachment(
            &mut attachment,
            &bytes,
            &app_state.config.file_context,
            &app_state.config.file_processor.limits,
        ) {
            let processor = app_state.file_processor.clone();
            let task = tokio::spawn(async move {
                let _permit = permit;
                parse_file(processor.as_ref(), bytes, content_type.as_deref()).await
            });
            let parsed = if limits.timeout_ms == 0 {
                task.await
            } else {
                match tokio::time::timeout(std::time::Duration::from_millis(limits.timeout_ms), task).await {
                    Ok(result) => result,
                    Err(_) => {
                        attachment.csv_source = None;
                        attachment.reason = "extraction_timeout: content was not extracted within the waiting budget".into();
                        converted.push(attachment);
                        continue;
                    }
                }
            }.map_err(|error| (axum::http::StatusCode::INTERNAL_SERVER_ERROR, format!("File extraction task failed: {error}")))?;
            match parsed {
                Ok(parsed) => {
                    attachment.text = Some(remove_null_characters(&parsed));
                    attachment.coverage = Coverage::Complete;
                    attachment.reason = "complete".into();
                }
                Err(error) => {
                    return Err((
                        axum::http::StatusCode::BAD_REQUEST,
                        format!("Failed to parse virtual_files[{}]: {error}", vf.filename),
                    ));
                }
            }
            crate::services::file_context::limit_extracted_text(
                &mut attachment,
                limits.max_extracted_chars,
            );
        }
        converted.push(attachment);
    }

    Ok(converted)
}

#[instrument(skip_all)]
async fn find_latest_message_id(
    db: &sea_orm::DatabaseConnection,
    chat_id: Uuid,
) -> Result<Option<Uuid>, Report> {
    let message = messages::Entity::find()
        .filter(messages::Column::ChatId.eq(chat_id))
        .filter(messages::Column::IsMessageInActiveThread.eq(true))
        .order_by_desc(messages::Column::CreatedAt)
        .one(db)
        .await?;

    Ok(message.map(|m| m.id))
}

pub(crate) async fn count_tokens_for_chat_request(
    app_state: &AppState,
    chat_request: &ChatRequest,
) -> Result<usize, String> {
    let span = tracing::info_span!(
        "count_chat_request_tokens",
        num_messages = chat_request.messages.len(),
        total_tokens = tracing::field::Empty,
    );
    let _enter = span.enter();

    let text_chunks = chat_request_token_chunks(chat_request);

    let app_state_ref = app_state;
    let futures = text_chunks.iter().map(|text| async move {
        file_processing_cached::get_token_count_cached(app_state_ref, text)
            .await
            .map_err(|err| format!("Failed to count tokens for chat request: {}", err))
    });

    let results = futures::future::join_all(futures).await;
    let mut total_tokens = 0;
    for result in results {
        match result {
            Ok(count) => total_tokens += count,
            Err(err) => return Err(err),
        }
    }

    span.record("total_tokens", total_tokens);
    Ok(total_tokens)
}

/// The text of a chat request that reaches the provider as tokens: text parts,
/// replayed tool-call arguments and replayed tool responses. Tool definitions
/// (`chat_request.tools`) are included in overall request estimates.
fn chat_request_token_chunks(chat_request: &ChatRequest) -> Vec<String> {
    let mut text_chunks: Vec<String> = Vec::new();

    if let Some(system) = &chat_request.system
        && !system.is_empty()
    {
        text_chunks.push(system.clone());
    }

    if let Some(tools) = &chat_request.tools {
        for tool in tools {
            if let Ok(json) = serde_json::to_string(tool) {
                text_chunks.push(json);
            }
        }
    }

    for msg in &chat_request.messages {
        let mut parts = Vec::new();
        for part in msg.content.parts() {
            match part {
                genai::chat::ContentPart::Text(text) if !text.is_empty() => {
                    parts.push(text.to_string());
                }
                genai::chat::ContentPart::ToolCall(call) => {
                    parts.push(format!("{} {}", call.fn_name, call.fn_arguments));
                }
                genai::chat::ContentPart::ToolResponse(response)
                    if !response.content.is_empty() =>
                {
                    parts.push(response.content.clone());
                }
                _ => {}
            }
        }

        if !parts.is_empty() {
            text_chunks.push(parts.join(" "));
        }
    }

    text_chunks
}

#[cfg(test)]
mod tests {
    use super::*;
    use genai::chat::{ToolCall, ToolResponse};
    use serde_json::json;

    #[test]
    fn replayed_tool_arguments_and_responses_are_counted() {
        let page = "x".repeat(200 * 1024);
        let request = ChatRequest::new(vec![
            ChatMessage::user("Edit the document."),
            ChatMessage::from(vec![ToolCall {
                call_id: "call-1".into(),
                fn_name: "read_document_blocks".into(),
                fn_arguments: json!({"snapshot": "s1"}),
                thought_signatures: None,
            }]),
            ChatMessage::from(ToolResponse::new("call-1", page.clone())),
            ChatMessage::assistant("Done."),
        ]);

        let chunks = chat_request_token_chunks(&request);

        assert_eq!(
            chunks,
            vec![
                "Edit the document.".to_string(),
                r#"read_document_blocks {"snapshot":"s1"}"#.to_string(),
                page,
                "Done.".to_string(),
            ]
        );
    }
}
