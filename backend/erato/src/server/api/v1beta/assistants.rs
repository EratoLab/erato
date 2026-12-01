use crate::db::entity::prelude::Users;
use crate::models::file_capability::{
    FileCapability, find_file_capability_by_filename, get_file_capabilities,
};
use crate::models::file_upload::proxied_preview_url_for_file;
use crate::models::{assistant, assistant_hub, share_grant};
use crate::policy::engine::PolicyEngine;
use crate::policy::prelude::{Action, Resource, authorize};
use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::services::file_storage::is_missing_permissions_error;
use crate::services::sentry::log_internal_server_error;
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::{Extension, Json};
use chrono::{DateTime, FixedOffset};
use sea_orm::EntityTrait;
use serde::{Deserialize, Serialize};
use sqlx::types::Uuid;
use std::collections::HashSet;
use utoipa::{IntoParams, ToSchema};

use crate::models::assistant::FileInfo;

async fn can_transfer_ownership(
    state: &AppState,
    me: &MeProfile,
    id: Uuid,
    owner: Uuid,
) -> Result<bool, StatusCode> {
    Ok(state.config.assistants.enabled
        && owner.to_string() == me.id
        && !assistant_hub::is_hub_version_assistant(&state.db, id)
            .await
            .map_err(log_internal_server_error)?)
}

async fn can_share(policy: &PolicyEngine, me: &MeProfile, id: Uuid) -> bool {
    authorize!(
        policy,
        &me.to_subject(),
        &Resource::Assistant(id.to_string()),
        Action::Share
    )
    .is_ok()
}

/// An assistant model
#[derive(Debug, Serialize, ToSchema)]
pub struct Assistant {
    pub welcome_message: Option<String>,
    pub starter_prompts: Vec<crate::models::assistant::AssistantStarterPrompt>,
    /// The unique ID of the assistant
    pub id: String,
    /// The display name of the assistant
    pub name: String,
    /// Optional description of the assistant
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub description: Option<String>,
    /// Optional email of the assistant owner
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub owner_email: Option<String>,
    /// The system prompt used by the assistant
    pub prompt: String,
    /// List of MCP server IDs available to this assistant
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub mcp_server_ids: Option<Vec<String>>,
    /// Default facet IDs for chats derived from this assistant
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub facet_ids: Option<Vec<String>>,
    /// Default chat provider/model ID for this assistant
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub default_chat_provider: Option<String>,
    /// Whether chats derived from this assistant must use the configured facets
    pub enforce_facet_settings: bool,
    /// When this assistant was created
    pub created_at: DateTime<FixedOffset>,
    /// When this assistant was last updated
    pub updated_at: DateTime<FixedOffset>,
    /// When this assistant was archived
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub archived_at: Option<DateTime<FixedOffset>>,
    /// Whether the current user can edit this assistant
    ///
    /// This is true for the owner and users with an editor share grant.
    pub can_edit: bool,
    pub can_share: bool,
    pub can_transfer_ownership: bool,
}

/// An assistant with its associated files
#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantWithFiles {
    /// The assistant information
    #[serde(flatten)]
    pub assistant: Assistant,
    /// Files associated with this assistant
    pub files: Vec<AssistantFile>,
}

/// A file associated with an assistant
#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantFile {
    /// The unique ID of the file
    pub id: String,
    /// External Exchange Web Services ID for deep linking to the original item.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub external_id_ews_id: Option<String>,
    /// Outlook source references for reopening the original email.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = Option<crate::models::outlook_provenance::OutlookFileProvenance>, nullable = false)]
    pub outlook_provenance: Option<serde_json::Value>,
    /// The original filename
    pub filename: String,
    /// Pre-signed URL for downloading the file.
    /// Null when file contents are unavailable for the current user due to missing permissions.
    #[schema(nullable = true)]
    pub download_url: Option<String>,
    /// Proxied URL for inline preview without forcing download when available.
    #[schema(nullable = true)]
    pub preview_url: Option<String>,
    /// Indicates that file contents are unavailable for the current user due to missing permissions.
    pub file_contents_unavailable_missing_permissions: bool,
    /// True when this file is stored in Sharepoint
    pub is_sharepoint_file: bool,
    /// The file capability that was evaluated for this file
    #[serde(rename = "file_capability")]
    pub file_capability: FileCapability,
}

/// A share grant to create with the assistant
#[derive(Debug, Deserialize, ToSchema)]
pub struct ShareGrantInput {
    /// The type of subject to grant access to (e.g., "user", "organization_group", or "organization")
    pub subject_type: String,
    /// The type of subject ID (e.g., "id", "organization_group_id", or "organization_id")
    pub subject_id_type: String,
    /// The ID of the subject to grant access to. Organization-wide grants use "__organization__".
    pub subject_id: String,
    /// The role to grant ("viewer" or "editor")
    pub role: String,
}

/// Request to create a new assistant
#[derive(Debug, Deserialize, ToSchema)]
pub struct CreateAssistantRequest {
    pub welcome_message: Option<String>,
    pub starter_prompts: Option<Vec<crate::models::assistant::AssistantStarterPrompt>>,
    /// The name of the assistant
    pub name: String,
    /// Optional description of the assistant
    pub description: Option<String>,
    /// The system prompt for the assistant
    pub prompt: String,
    /// List of MCP server IDs available to this assistant
    pub mcp_server_ids: Option<Vec<String>>,
    /// Optional list of facet IDs to configure for this assistant
    pub facet_ids: Option<Vec<String>>,
    /// Default chat provider/model ID for this assistant
    pub default_chat_provider: Option<String>,
    /// Whether chats derived from this assistant must use the configured facets
    #[serde(default)]
    pub enforce_facet_settings: bool,
    /// Optional list of file upload IDs to associate with this assistant
    pub file_ids: Option<Vec<String>>,
    /// Optional list of share grants to create with the assistant
    pub share_grants: Option<Vec<ShareGrantInput>>,
}

/// Response when creating an assistant
#[derive(Debug, Serialize, ToSchema)]
pub struct CreateAssistantResponse {
    /// The created assistant with files
    #[serde(flatten)]
    pub assistant: AssistantWithFiles,
}

/// Request to update an existing assistant
#[derive(Debug, Deserialize, ToSchema)]
pub struct UpdateAssistantRequest {
    pub welcome_message: Option<String>,
    pub starter_prompts: Option<Vec<crate::models::assistant::AssistantStarterPrompt>>,
    /// Optional new name for the assistant
    pub name: Option<String>,
    /// Optional new description for the assistant
    pub description: Option<Option<String>>,
    /// Optional new prompt for the assistant
    pub prompt: Option<String>,
    /// Optional new list of MCP server IDs
    pub mcp_server_ids: Option<Option<Vec<String>>>,
    /// Optional new list of facet IDs for this assistant
    pub facet_ids: Option<Option<Vec<String>>>,
    /// Optional new default chat provider
    pub default_chat_provider: Option<Option<String>>,
    /// Optional new enforcement flag for assistant facet settings
    pub enforce_facet_settings: Option<bool>,
    /// Optional list of file upload IDs to associate with this assistant
    pub file_ids: Option<Option<Vec<String>>>,
}

/// Response when updating an assistant
#[derive(Debug, Serialize, ToSchema)]
pub struct UpdateAssistantResponse {
    /// The updated assistant with files
    #[serde(flatten)]
    pub assistant: AssistantWithFiles,
}

/// Request to archive an assistant
#[derive(Debug, Deserialize, ToSchema)]
pub struct ArchiveAssistantRequest {
    // Empty for now - using path parameter for assistant_id
}

/// Query parameters for listing assistants
#[derive(Debug, Deserialize, IntoParams)]
pub struct ListAssistantsQuery {
    /// Filter assistants by sharing relation
    /// - `all` (default): All assistants are listed
    /// - `owned_by_user`: Only assistants owned by the user
    /// - `shared_with_user`: Only assistants shared with the user (= all - owned_by_user)
    #[serde(default = "default_sharing_relation")]
    pub sharing_relation: String,
    /// Whether to include archived assistants. Defaults to false.
    #[serde(default)]
    pub include_archived: bool,
    /// Include current Hub publications in the shared assistant listing.
    #[serde(default)]
    pub include_published: bool,
}

fn default_sharing_relation() -> String {
    "all".to_string()
}

/// Response when archiving an assistant
#[derive(Debug, Serialize, ToSchema)]
pub struct ArchiveAssistantResponse {
    /// The ID of the archived assistant
    pub id: String,
    /// When the assistant was archived
    pub archived_at: DateTime<FixedOffset>,
}

/// Helper function to convert FileInfo to AssistantFile with presigned download URL
async fn file_info_to_assistant_file(
    file: FileInfo,
    file_capability: FileCapability,
    app_state: &AppState,
    access_token: Option<&str>,
) -> Result<AssistantFile, StatusCode> {
    use crate::services::file_storage::SharepointContext;

    // Get the file storage provider
    let file_storage_provider = app_state
        .file_storage_providers
        .get(&file.file_storage_provider_id)
        .ok_or_else(|| {
            tracing::error!(
                "File storage provider '{}' not found for file '{}'",
                file.file_storage_provider_id,
                file.id
            );
            StatusCode::INTERNAL_SERVER_ERROR
        })?;

    // Build the context for Sharepoint (will be ignored by other providers)
    let sharepoint_ctx = access_token.map(|token| SharepointContext {
        access_token: token,
    });

    // Generate a presigned download URL. If the user lacks permission for this Sharepoint file,
    // return the file metadata with a hint flag instead of failing the whole request.
    let (download_url, preview_url, file_contents_unavailable_missing_permissions) =
        if file_storage_provider.is_sharepoint() {
            match file_storage_provider
                .get_sharepoint_file_metadata_with_context(
                    &file.file_storage_path,
                    sharepoint_ctx.as_ref(),
                )
                .await
            {
                Ok(metadata) => (
                    Some(metadata.download_url),
                    Some(proxied_preview_url_for_file(&file.id)),
                    false,
                ),
                Err(e) if is_missing_permissions_error(&e) => {
                    tracing::warn!(
                        file_id = %file.id,
                        error = %e,
                        "Download URL unavailable due to missing file permissions"
                    );
                    (None, None, true)
                }
                Err(e) => {
                    tracing::error!(
                        "Failed to generate download URL for file {}: {}",
                        file.id,
                        e
                    );
                    return Err(StatusCode::INTERNAL_SERVER_ERROR);
                }
            }
        } else {
            match file_storage_provider
                .generate_presigned_download_url_with_context(
                    &file.file_storage_path,
                    None,
                    Some(&file.filename),
                    sharepoint_ctx.as_ref(),
                )
                .await
            {
                Ok(url) => (
                    Some(url),
                    Some(proxied_preview_url_for_file(&file.id)),
                    false,
                ),
                Err(e) if is_missing_permissions_error(&e) => {
                    tracing::warn!(
                        file_id = %file.id,
                        error = %e,
                        "Download URL unavailable due to missing file permissions"
                    );
                    (None, None, true)
                }
                Err(e) => {
                    tracing::error!(
                        "Failed to generate download URL for file {}: {}",
                        file.id,
                        e
                    );
                    return Err(StatusCode::INTERNAL_SERVER_ERROR);
                }
            }
        };

    Ok(AssistantFile {
        id: file.id.to_string(),
        external_id_ews_id: file.external_id_ews_id,
        outlook_provenance: file.outlook_provenance,
        filename: file.filename,
        download_url,
        preview_url,
        file_contents_unavailable_missing_permissions,
        is_sharepoint_file: file_storage_provider.is_sharepoint(),
        file_capability,
    })
}

async fn owner_email_for_user_id(
    app_state: &AppState,
    owner_user_id: &sqlx::types::Uuid,
) -> Option<String> {
    match Users::find_by_id(*owner_user_id).one(&app_state.db).await {
        Ok(Some(user)) => user.email,
        Ok(None) => {
            tracing::warn!(
                owner_user_id = %owner_user_id,
                "Assistant owner profile not found"
            );
            None
        }
        Err(err) => {
            tracing::error!(
                owner_email_user_id = %owner_user_id,
                error = %err,
                "Failed to load assistant owner profile"
            );
            None
        }
    }
}

async fn validate_assistant_config_permissions(
    app_state: &AppState,
    policy: &PolicyEngine,
    me_user: &MeProfile,
    mcp_server_ids: Option<&[String]>,
    facet_ids: Option<&[String]>,
    default_chat_provider: Option<&str>,
) -> Result<(), StatusCode> {
    let subject = me_user.to_subject();

    if let Some(provider_id) = default_chat_provider {
        let provider_id = app_state
            .config
            .resolve_chat_provider_id(provider_id)
            .map_err(|_| StatusCode::BAD_REQUEST)?;
        let allowed = policy
            .filter_authorized_chat_provider_ids(
                &subject,
                &me_user.groups,
                &[provider_id.to_string()],
            )
            .await
            .map_err(log_internal_server_error)?;
        if !allowed.iter().any(|allowed_id| allowed_id == provider_id) {
            return Err(StatusCode::BAD_REQUEST);
        }
    }

    if let Some(server_ids) = mcp_server_ids {
        let mcp = app_state.mcp_state().await;
        let requested_ids: Vec<String> = server_ids.to_vec();
        let allowed: HashSet<String> = policy
            .filter_authorized_mcp_server_ids(&subject, &me_user.groups, &requested_ids)
            .await
            .map_err(log_internal_server_error)?
            .into_iter()
            .collect();
        if requested_ids
            .iter()
            .any(|server_id| !allowed.contains(server_id))
            || requested_ids
                .iter()
                .any(|server_id| !mcp.config.mcp_servers.contains_key(server_id))
        {
            return Err(StatusCode::BAD_REQUEST);
        }
    }

    if let Some(facet_ids) = facet_ids {
        let requested_ids: Vec<String> = facet_ids.to_vec();
        let allowed: HashSet<String> = policy
            .filter_authorized_facet_ids(&subject, &me_user.groups, &requested_ids)
            .await
            .map_err(log_internal_server_error)?
            .into_iter()
            .collect();
        if requested_ids
            .iter()
            .any(|facet_id| !allowed.contains(facet_id))
            || requested_ids
                .iter()
                .any(|facet_id| !app_state.config.facets.facets.contains_key(facet_id))
        {
            return Err(StatusCode::BAD_REQUEST);
        }
    }

    Ok(())
}

/// Create a new assistant
#[utoipa::path(
    post,
    path = "/assistants",
    tag = "assistants",
    request_body = CreateAssistantRequest,
    responses(
        (status = CREATED, body = AssistantWithFiles, description = "Successfully created the assistant"),
        (status = BAD_REQUEST, description = "Invalid request data"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn create_assistant(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Json(request): Json<CreateAssistantRequest>,
) -> Result<(StatusCode, Json<CreateAssistantResponse>), StatusCode> {
    validate_assistant_config_permissions(
        &app_state,
        &policy,
        &me_user,
        request.mcp_server_ids.as_deref(),
        request.facet_ids.as_deref(),
        request.default_chat_provider.as_deref(),
    )
    .await?;

    if let Some(max_prompt_length) = app_state.config.assistants.max_system_prompt_length
        && request.prompt.len() > max_prompt_length
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }

    if let Some(file_ids) = request.file_ids.as_ref()
        && file_ids.len() > app_state.config.assistants.max_files
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }

    validate_welcome_content(&request.welcome_message, &request.starter_prompts)?;
    // Create the assistant
    let created_assistant = assistant::create_assistant(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        request.name,
        request.description,
        request.prompt,
        request.mcp_server_ids,
        request.facet_ids,
        request.default_chat_provider,
        request.enforce_facet_settings,
        request.welcome_message,
        request.starter_prompts,
    )
    .await
    .map_err(log_internal_server_error)?;

    // Invalidate policy data so the new assistant is available for sharing

    // Process file associations if provided
    if let Some(file_ids) = request.file_ids {
        for file_id_str in file_ids {
            let file_id = Uuid::parse_str(&file_id_str).map_err(|e| {
                tracing::error!("Invalid file ID format '{}': {}", file_id_str, e);
                StatusCode::BAD_REQUEST
            })?;

            // Associate the file with the assistant
            assistant::add_file_to_assistant(
                &app_state.db,
                &policy,
                &me_user.to_subject(),
                created_assistant.id,
                file_id,
            )
            .await
            .map_err(|e| {
                tracing::error!(
                    "Failed to associate file {} with assistant {}: {}",
                    file_id,
                    created_assistant.id,
                    e
                );
                StatusCode::INTERNAL_SERVER_ERROR
            })?;
        }
    }

    // Process share grants if provided
    if let Some(share_grants_input) = request.share_grants {
        for grant_input in share_grants_input {
            share_grant::create_share_grant_with_config(
                &app_state.db,
                &policy,
                &app_state.config,
                &me_user.to_subject(),
                "assistant".to_string(),
                created_assistant.id.to_string(),
                grant_input.subject_type,
                grant_input.subject_id_type,
                grant_input.subject_id,
                grant_input.role,
            )
            .await
            .map_err(|e| {
                tracing::error!(
                    "Failed to create share grant for assistant {}: {}",
                    created_assistant.id,
                    e
                );
                StatusCode::INTERNAL_SERVER_ERROR
            })?;
        }
    }

    tracing::info!(
        "User {} created assistant '{}' with ID: {}",
        me_user.id,
        created_assistant.name,
        created_assistant.id
    );

    // Fetch the created assistant with files to return in the response
    let assistant_with_files = assistant::get_assistant_with_files(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        created_assistant.id,
        false, // Exclude archived
    )
    .await
    .map_err(log_internal_server_error)?;

    // Determine if any available model supports image understanding
    let available_models = super::available_models_for_me(&app_state, &policy, &me_user)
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

    // Convert files to API format with presigned download URLs
    let mut api_files = Vec::new();
    for file in assistant_with_files.files {
        let file_capability = find_file_capability_by_filename(&all_capabilities, &file.filename);
        let assistant_file = file_info_to_assistant_file(
            file,
            file_capability,
            &app_state,
            me_user.access_token.as_deref(),
        )
        .await?;
        api_files.push(assistant_file);
    }

    let owner_email =
        owner_email_for_user_id(&app_state, &assistant_with_files.owner_user_id).await;

    Ok((
        StatusCode::CREATED,
        Json(CreateAssistantResponse {
            assistant: AssistantWithFiles {
                assistant: Assistant {
                    id: assistant_with_files.id.to_string(),
                    name: assistant_with_files.name,
                    description: assistant_with_files.description,
                    welcome_message: assistant_with_files.welcome_message,
                    starter_prompts: serde_json::from_value(assistant_with_files.starter_prompts)
                        .map_err(|e| log_internal_server_error(e.into()))?,
                    owner_email,
                    prompt: assistant_with_files.prompt,
                    mcp_server_ids: assistant_with_files.mcp_server_ids,
                    facet_ids: assistant_with_files.facet_ids,
                    default_chat_provider: app_state.effective_saved_model_id(
                        assistant_with_files.default_chat_provider.as_deref(),
                        &available_models,
                    ),
                    enforce_facet_settings: assistant_with_files.enforce_facet_settings,
                    created_at: assistant_with_files.created_at,
                    updated_at: assistant_with_files.updated_at,
                    archived_at: assistant_with_files.archived_at,
                    can_share: can_share(&policy, &me_user, assistant_with_files.id).await,
                    can_transfer_ownership: can_transfer_ownership(
                        &app_state,
                        &me_user,
                        assistant_with_files.id,
                        assistant_with_files.owner_user_id,
                    )
                    .await?,
                    can_edit: assistant::can_subject_edit_assistant(
                        &policy,
                        &me_user.to_subject(),
                        assistant_with_files.id,
                    )
                    .await,
                },
                files: api_files,
            },
        }),
    ))
}

/// List all assistants available to the user
#[utoipa::path(
    get,
    path = "/assistants",
    tag = "assistants",
    params(
        ListAssistantsQuery
    ),
    responses(
        (status = OK, body = Vec<Assistant>, description = "Successfully retrieved user's assistants"),
        (status = BAD_REQUEST, description = "Invalid query parameters"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn list_assistants(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Query(query): Query<ListAssistantsQuery>,
) -> Result<Json<Vec<Assistant>>, StatusCode> {
    // Validate the sharing_relation parameter
    if !["all", "owned_by_user", "shared_with_user"].contains(&query.sharing_relation.as_str()) {
        tracing::error!(
            "Invalid sharing_relation parameter: {}",
            query.sharing_relation
        );
        return Err(StatusCode::BAD_REQUEST);
    }

    // Get all assistants for the user with the specified filter
    let (assistants, publications) = assistant::list_user_assistants(
        &app_state.db,
        &me_user.to_subject(),
        &query.sharing_relation,
        query.include_archived,
        query.include_published && app_state.config.assistant_hub.enabled,
    )
    .await
    .map_err(log_internal_server_error)?;

    let assistant_ids: Vec<_> = assistants.iter().map(|assistant| assistant.id).collect();
    let shareable_ids: HashSet<_> = policy
        .filter_authorized_ids(
            &me_user.to_subject(),
            crate::policy::types::ResourceKind::Assistant,
            &assistant_ids,
            Action::Share,
        )
        .await
        .map_err(log_internal_server_error)?
        .into_iter()
        .collect();
    let editable_ids: HashSet<_> = policy
        .filter_authorized_ids(
            &me_user.to_subject(),
            crate::policy::types::ResourceKind::Assistant,
            &assistant_ids,
            crate::policy::types::Action::Update,
        )
        .await
        .map_err(log_internal_server_error)?
        .into_iter()
        .collect();
    let available_models = super::available_models_for_me(&app_state, &policy, &me_user)
        .await
        .map_err(log_internal_server_error)?;

    // Convert to API format
    let mut api_assistants = Vec::with_capacity(assistants.len());
    for assistant in assistants {
        let owner_email = owner_email_for_user_id(&app_state, &assistant.owner_user_id).await;
        api_assistants.push(Assistant {
            id: assistant.id.to_string(),
            name: assistant.name,
            description: assistant.description,
            welcome_message: assistant.welcome_message,
            starter_prompts: serde_json::from_value(assistant.starter_prompts)
                .map_err(|e| log_internal_server_error(e.into()))?,
            owner_email,
            prompt: assistant.prompt,
            mcp_server_ids: assistant.mcp_server_ids,
            facet_ids: assistant.facet_ids,
            default_chat_provider: app_state.effective_saved_model_id(
                assistant.default_chat_provider.as_deref(),
                &available_models,
            ),
            enforce_facet_settings: assistant.enforce_facet_settings,
            created_at: assistant.created_at,
            updated_at: assistant.updated_at,
            archived_at: assistant.archived_at,
            can_transfer_ownership: app_state.config.assistants.enabled
                && assistant.owner_user_id.to_string() == me_user.id,
            can_share: !publications.contains(&assistant.id)
                && shareable_ids.contains(&assistant.id),
            can_edit: !publications.contains(&assistant.id) && editable_ids.contains(&assistant.id),
        });
    }

    Ok(Json(api_assistants))
}

/// Get a specific assistant with its files
#[utoipa::path(
    get,
    path = "/assistants/{assistant_id}",
    tag = "assistants",
    params(
        ("assistant_id" = String, Path, description = "The ID of the assistant to retrieve")
    ),
    responses(
        (status = OK, body = AssistantWithFiles, description = "Successfully retrieved the assistant"),
        (status = BAD_REQUEST, description = "Invalid assistant ID format"),
        (status = NOT_FOUND, description = "Assistant not found or access denied"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn get_assistant(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(assistant_id): Path<String>,
) -> Result<Json<AssistantWithFiles>, StatusCode> {
    // Parse the assistant ID
    let assistant_id = Uuid::parse_str(&assistant_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    let assistant_with_files = assistant::get_assistant_with_files(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        assistant_id,
        false,
    )
    .await
    .map_err(super::chat_write_error_status)?;
    assistant_detail_response(app_state, policy, me_user, assistant_with_files).await
}

/// Get the assistant bound to an existing chat, including after archive.
#[utoipa::path(
    get,
    path = "/me/chats/{chat_id}/assistant",
    tag = "assistants",
    params(("chat_id" = Uuid, Path, description = "The existing chat ID")),
    responses(
        (status = OK, body = AssistantWithFiles),
        (status = NOT_FOUND, description = "Chat or assistant unavailable"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(("bearer_auth" = []))
)]
pub async fn get_chat_assistant(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(chat_id): Path<Uuid>,
) -> Result<Json<AssistantWithFiles>, StatusCode> {
    let subject = me_user.to_subject();
    policy
        .rebuild_data_if_needed_req(&app_state.db, &app_state.config)
        .await?;
    let chat = crate::models::chat::get_readable_chat(&app_state.db, &policy, &subject, &chat_id)
        .await
        .map_err(super::chat_write_error_status)?;
    let assistant = crate::models::chat::get_chat_assistant_configuration(
        &app_state.db,
        &policy,
        &subject,
        &chat,
    )
    .await
    .map_err(super::chat_write_error_status)?
    .ok_or(StatusCode::NOT_FOUND)?;
    assistant_detail_response(app_state, policy, me_user, assistant).await
}

async fn assistant_detail_response(
    app_state: AppState,
    policy: PolicyEngine,
    me_user: MeProfile,
    assistant_with_files: assistant::AssistantWithFiles,
) -> Result<Json<AssistantWithFiles>, StatusCode> {
    // Determine if any available model supports image understanding
    let available_models = super::available_models_for_me(&app_state, &policy, &me_user)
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

    // Convert files to API format with presigned download URLs
    let mut api_files = Vec::new();
    for file in assistant_with_files.files {
        let file_capability = find_file_capability_by_filename(&all_capabilities, &file.filename);
        let assistant_file = file_info_to_assistant_file(
            file,
            file_capability,
            &app_state,
            me_user.access_token.as_deref(),
        )
        .await?;
        api_files.push(assistant_file);
    }

    let owner_email =
        owner_email_for_user_id(&app_state, &assistant_with_files.owner_user_id).await;

    Ok(Json(AssistantWithFiles {
        assistant: Assistant {
            id: assistant_with_files.id.to_string(),
            name: assistant_with_files.name,
            description: assistant_with_files.description,
            welcome_message: assistant_with_files.welcome_message,
            starter_prompts: serde_json::from_value(assistant_with_files.starter_prompts)
                .map_err(|e| log_internal_server_error(e.into()))?,
            owner_email,
            prompt: assistant_with_files.prompt,
            mcp_server_ids: assistant_with_files.mcp_server_ids,
            facet_ids: assistant_with_files.facet_ids,
            default_chat_provider: app_state.effective_saved_model_id(
                assistant_with_files.default_chat_provider.as_deref(),
                &available_models,
            ),
            enforce_facet_settings: assistant_with_files.enforce_facet_settings,
            created_at: assistant_with_files.created_at,
            updated_at: assistant_with_files.updated_at,
            archived_at: assistant_with_files.archived_at,
            can_share: can_share(&policy, &me_user, assistant_with_files.id).await,
            can_transfer_ownership: can_transfer_ownership(
                &app_state,
                &me_user,
                assistant_with_files.id,
                assistant_with_files.owner_user_id,
            )
            .await?,
            can_edit: assistant::can_subject_edit_assistant(
                &policy,
                &me_user.to_subject(),
                assistant_with_files.id,
            )
            .await,
        },
        files: api_files,
    }))
}

/// Update an existing assistant
#[utoipa::path(
    put,
    path = "/assistants/{assistant_id}",
    tag = "assistants",
    params(
        ("assistant_id" = String, Path, description = "The ID of the assistant to update")
    ),
    request_body = UpdateAssistantRequest,
    responses(
        (status = OK, body = AssistantWithFiles, description = "Successfully updated the assistant"),
        (status = BAD_REQUEST, description = "Invalid assistant ID format or request data"),
        (status = NOT_FOUND, description = "Assistant not found or access denied"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn update_assistant(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(assistant_id): Path<String>,
    Json(request): Json<UpdateAssistantRequest>,
) -> Result<Json<UpdateAssistantResponse>, StatusCode> {
    // Parse the assistant ID
    let assistant_id = Uuid::parse_str(&assistant_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    validate_assistant_config_permissions(
        &app_state,
        &policy,
        &me_user,
        request
            .mcp_server_ids
            .as_ref()
            .and_then(|ids| ids.as_deref()),
        request.facet_ids.as_ref().and_then(|ids| ids.as_deref()),
        request
            .default_chat_provider
            .as_ref()
            .and_then(|provider| provider.as_deref()),
    )
    .await?;

    if let Some(max_prompt_length) = app_state.config.assistants.max_system_prompt_length
        && let Some(prompt) = &request.prompt
        && prompt.len() > max_prompt_length
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }

    if let Some(Some(file_ids)) = request.file_ids.as_ref()
        && file_ids.len() > app_state.config.assistants.max_files
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }

    validate_welcome_content(&request.welcome_message, &request.starter_prompts)?;
    // Update the assistant
    let updated_assistant = assistant::update_assistant(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        assistant_id,
        request.name,
        request.description,
        request.prompt,
        request.mcp_server_ids,
        request.facet_ids,
        request.default_chat_provider,
        request.enforce_facet_settings,
        request.welcome_message,
        request.starter_prompts,
    )
    .await
    .map_err(|e| {
        if e.to_string().contains("not found") || e.to_string().contains("Access denied") {
            StatusCode::NOT_FOUND
        } else {
            log_internal_server_error(e)
        }
    })?;

    // Invalidate policy data to reflect the updated assistant

    // Process file associations if provided
    if let Some(new_file_ids_opt) = request.file_ids {
        // Get the current files for this assistant
        // Exclude archived when updating (user can't update archived assistants)
        let assistant_with_files = assistant::get_assistant_with_files(
            &app_state.db,
            &policy,
            &me_user.to_subject(),
            assistant_id,
            false, // User is updating, must be non-archived
        )
        .await
        .map_err(log_internal_server_error)?;

        let current_file_ids: Vec<Uuid> = assistant_with_files.files.iter().map(|f| f.id).collect();

        // Parse the new file IDs
        let new_file_ids = if let Some(new_file_ids_vec) = new_file_ids_opt {
            let mut parsed_ids = Vec::new();
            for file_id_str in new_file_ids_vec {
                let file_id = Uuid::parse_str(&file_id_str).map_err(|e| {
                    tracing::error!("Invalid file ID format '{}': {}", file_id_str, e);
                    StatusCode::BAD_REQUEST
                })?;
                parsed_ids.push(file_id);
            }
            parsed_ids
        } else {
            // If None, clear all file associations
            Vec::new()
        };

        // Remove files that are no longer in the list
        for current_file_id in &current_file_ids {
            if !new_file_ids.contains(current_file_id) {
                assistant::remove_file_from_assistant(
                    &app_state.db,
                    &policy,
                    &me_user.to_subject(),
                    assistant_id,
                    *current_file_id,
                )
                .await
                .map_err(|e| {
                    tracing::error!(
                        "Failed to remove file {} from assistant {}: {}",
                        current_file_id,
                        assistant_id,
                        e
                    );
                    StatusCode::INTERNAL_SERVER_ERROR
                })?;
            }
        }

        // Add new files that aren't already associated
        for new_file_id in &new_file_ids {
            if !current_file_ids.contains(new_file_id) {
                assistant::add_file_to_assistant(
                    &app_state.db,
                    &policy,
                    &me_user.to_subject(),
                    assistant_id,
                    *new_file_id,
                )
                .await
                .map_err(|e| {
                    tracing::error!(
                        "Failed to associate file {} with assistant {}: {}",
                        new_file_id,
                        assistant_id,
                        e
                    );
                    StatusCode::INTERNAL_SERVER_ERROR
                })?;
            }
        }
    }

    tracing::info!(
        "User {} updated assistant '{}' with ID: {}",
        me_user.id,
        updated_assistant.name,
        updated_assistant.id
    );

    // Fetch the updated assistant with files to return in the response
    let assistant_with_files = assistant::get_assistant_with_files(
        &app_state.db,
        &policy,
        &me_user.to_subject(),
        assistant_id,
        false, // Exclude archived
    )
    .await
    .map_err(log_internal_server_error)?;

    // Determine if any available model supports image understanding
    let available_models = super::available_models_for_me(&app_state, &policy, &me_user)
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

    // Convert files to API format with presigned download URLs
    let mut api_files = Vec::new();
    for file in assistant_with_files.files {
        let file_capability = find_file_capability_by_filename(&all_capabilities, &file.filename);
        let assistant_file = file_info_to_assistant_file(
            file,
            file_capability,
            &app_state,
            me_user.access_token.as_deref(),
        )
        .await?;
        api_files.push(assistant_file);
    }

    let owner_email =
        owner_email_for_user_id(&app_state, &assistant_with_files.owner_user_id).await;

    Ok(Json(UpdateAssistantResponse {
        assistant: AssistantWithFiles {
            assistant: Assistant {
                id: assistant_with_files.id.to_string(),
                name: assistant_with_files.name,
                description: assistant_with_files.description,
                welcome_message: assistant_with_files.welcome_message,
                starter_prompts: serde_json::from_value(assistant_with_files.starter_prompts)
                    .map_err(|e| log_internal_server_error(e.into()))?,
                owner_email,
                prompt: assistant_with_files.prompt,
                mcp_server_ids: assistant_with_files.mcp_server_ids,
                facet_ids: assistant_with_files.facet_ids,
                default_chat_provider: app_state.effective_saved_model_id(
                    assistant_with_files.default_chat_provider.as_deref(),
                    &available_models,
                ),
                enforce_facet_settings: assistant_with_files.enforce_facet_settings,
                created_at: assistant_with_files.created_at,
                updated_at: assistant_with_files.updated_at,
                archived_at: assistant_with_files.archived_at,
                can_share: can_share(&policy, &me_user, assistant_with_files.id).await,
                can_transfer_ownership: can_transfer_ownership(
                    &app_state,
                    &me_user,
                    assistant_with_files.id,
                    assistant_with_files.owner_user_id,
                )
                .await?,
                can_edit: assistant::can_subject_edit_assistant(
                    &policy,
                    &me_user.to_subject(),
                    assistant_with_files.id,
                )
                .await,
            },
            files: api_files,
        },
    }))
}

/// Archive an assistant
#[utoipa::path(
    post,
    path = "/assistants/{assistant_id}/archive",
    tag = "assistants",
    params(
        ("assistant_id" = String, Path, description = "The ID of the assistant to archive")
    ),
    request_body = ArchiveAssistantRequest,
    responses(
        (status = OK, body = ArchiveAssistantResponse, description = "Successfully archived the assistant"),
        (status = BAD_REQUEST, description = "Invalid assistant ID format"),
        (status = NOT_FOUND, description = "Assistant not found or access denied"),
        (status = UNAUTHORIZED, description = "When no valid JWT token is provided"),
        (status = INTERNAL_SERVER_ERROR, description = "Server error")
    ),
    security(
        ("bearer_auth" = [])
    )
)]
pub async fn archive_assistant(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(assistant_id): Path<String>,
    Json(_request): Json<ArchiveAssistantRequest>,
) -> Result<Json<ArchiveAssistantResponse>, StatusCode> {
    // Parse the assistant ID
    let assistant_id = Uuid::parse_str(&assistant_id).map_err(|_| StatusCode::BAD_REQUEST)?;

    // Archive the assistant
    let archived_assistant =
        assistant::archive_assistant(&app_state.db, &policy, &me_user.to_subject(), assistant_id)
            .await
            .map_err(|e| {
                if e.to_string().contains("not found") || e.to_string().contains("Access denied") {
                    StatusCode::NOT_FOUND
                } else {
                    log_internal_server_error(e)
                }
            })?;

    // Invalidate policy data to reflect the archived assistant

    tracing::info!(
        "User {} archived assistant '{}' with ID: {}",
        me_user.id,
        archived_assistant.name,
        archived_assistant.id
    );

    Ok(Json(ArchiveAssistantResponse {
        id: archived_assistant.id.to_string(),
        archived_at: archived_assistant.archived_at.unwrap(),
    }))
}

fn validate_welcome_content(
    message: &Option<String>,
    prompts: &Option<Vec<crate::models::assistant::AssistantStarterPrompt>>,
) -> Result<(), StatusCode> {
    if message.as_ref().is_some_and(|s| s.chars().count() > 10000)
        || prompts.as_ref().is_some_and(|items| {
            items.len() > 3
                || items.iter().any(|p| {
                    p.name.trim().is_empty()
                        || p.prompt.trim().is_empty()
                        || p.name.chars().count() > 100
                        || p.prompt.chars().count() > 10000
                })
        })
    {
        return Err(StatusCode::UNPROCESSABLE_ENTITY);
    }
    Ok(())
}

#[cfg(test)]
mod welcome_content_tests {
    use super::*;
    use crate::models::assistant::AssistantStarterPrompt;

    #[test]
    fn welcome_validation_and_patch_semantics() {
        let valid = || AssistantStarterPrompt {
            name: "Start".into(),
            prompt: "Help me start".into(),
        };
        assert!(validate_welcome_content(&None, &Some(vec![])).is_ok());
        assert!(
            validate_welcome_content(
                &Some("# Hello".into()),
                &Some(vec![valid(), valid(), valid()])
            )
            .is_ok()
        );
        assert!(
            validate_welcome_content(&None, &Some(vec![valid(), valid(), valid(), valid()]))
                .is_err()
        );
        assert!(
            validate_welcome_content(
                &None,
                &Some(vec![AssistantStarterPrompt {
                    name: " ".into(),
                    prompt: "test".into()
                }])
            )
            .is_err()
        );
        assert!(validate_welcome_content(&Some("a".repeat(10001)), &None).is_err());
        let omitted: UpdateAssistantRequest =
            serde_json::from_value(serde_json::json!({})).unwrap();
        assert!(omitted.welcome_message.is_none());
        assert!(omitted.starter_prompts.is_none());
        let cleared: UpdateAssistantRequest =
            serde_json::from_value(serde_json::json!({"welcome_message":"", "starter_prompts":[]}))
                .unwrap();
        assert_eq!(cleared.welcome_message.as_deref(), Some(""));
        assert!(cleared.starter_prompts.unwrap().is_empty());
    }
}
