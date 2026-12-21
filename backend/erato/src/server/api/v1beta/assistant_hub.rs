use crate::config::{AssistantHubActionRole, AssistantHubConfig};
use crate::db::entity::prelude::ShareGrants;
use crate::db::entity::share_grants;
use crate::models::assistant_hub;
use crate::models::assistant_hub::{
    HubAudienceGrantInput, HubPublicationAction, HubReviewInput, HubReviewRecord,
    HubSubmissionProfile, HubVersionRecord, HubVersionValidationError,
};
use crate::policy::engine::PolicyEngine;
use crate::server::api::v1beta::me_profile_middleware::MeProfile;
use crate::server::api::v1beta::share_grants::{ShareGrant, fetch_profiles_for_grants};
use crate::services::ms_graph::MsGraphService;
use crate::services::sentry::log_internal_server_error;
use crate::state::AppState;
use axum::extract::{Path, Query, State};
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::{Extension, Json};
use chrono::{DateTime, FixedOffset};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use sqlx::types::Uuid;
use std::collections::{HashMap, HashSet};
use utoipa::ToSchema;

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubCategory {
    pub id: String,
    pub display_name: String,
    pub icon: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubConfigResponse {
    pub enabled: bool,
    pub enable_categories: bool,
    pub can_review: bool,
    pub rating_mode: String,
    pub default_share_with_whole_organization: bool,
    pub force_whole_organization_audience: bool,
    pub validate_version_semver_format: bool,
    pub categories: Vec<AssistantHubCategory>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AssistantHubAudienceGrantInput {
    /// The type of subject to grant access to (e.g., "user", "organization_group", or "organization")
    pub subject_type: String,
    /// The type of subject ID (e.g., "id", "organization_group_id", or "organization_id")
    pub subject_id_type: String,
    /// The ID of the subject. Organization-wide grants use "__organization__".
    pub subject_id: String,
    pub role: String,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AssistantHubSubmissionRequest {
    pub long_description: String,
    pub category_ids: Vec<String>,
    pub keywords: Vec<String>,
    pub version_number: String,
    pub version_comment: Option<String>,
    pub creator_review_comment: Option<String>,
    #[serde(default)]
    pub audience_grants: Vec<AssistantHubAudienceGrantInput>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubSubmissionDiffResponse {
    #[schema(value_type = Object)]
    pub diff_summary: JsonValue,
}

#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum AssistantHubVersionErrorCode {
    InvalidVersionFormat,
    VersionNotIncreasing,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubVersionErrorResponse {
    pub code: AssistantHubVersionErrorCode,
    /// The highest comparable version already submitted for this assistant.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub current_version: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubAssistantSnapshot {
    pub welcome_message: Option<String>,
    pub starter_prompts: Vec<crate::models::assistant::AssistantStarterPrompt>,
    pub id: String,
    pub name: String,
    pub description: Option<String>,
    pub prompt: String,
    pub mcp_server_ids: Option<Vec<String>>,
    pub facet_ids: Option<Vec<String>>,
    pub default_chat_provider: Option<String>,
    pub enforce_facet_settings: bool,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubCreator {
    pub id: String,
    pub display_name: String,
    pub email: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubVersion {
    pub hub_assistant_id: String,
    pub source_assistant_id: String,
    pub version_id: String,
    pub assistant_id: String,
    pub status: String,
    pub is_published: bool,
    pub is_current_published_version: bool,
    pub can_publish: bool,
    pub can_unpublish: bool,
    pub can_make_current: bool,
    pub is_submission_owner: bool,
    pub featured: bool,
    pub version_number: String,
    pub version_comment: Option<String>,
    pub creator_review_comment: Option<String>,
    pub reviewer_review_comment: Option<String>,
    pub long_description: String,
    pub category_ids: Vec<String>,
    pub keywords: Vec<String>,
    #[schema(value_type = Object)]
    pub diff_summary: JsonValue,
    pub submitted_at: DateTime<FixedOffset>,
    pub reviewed_at: Option<DateTime<FixedOffset>>,
    pub withdrawn_at: Option<DateTime<FixedOffset>>,
    pub published_at: Option<DateTime<FixedOffset>>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
    pub review_average_score: Option<f64>,
    pub review_count: u64,
    pub audience_grants: Vec<ShareGrant>,
    pub assistant: AssistantHubAssistantSnapshot,
    pub creator: AssistantHubCreator,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubVersionResponse {
    pub version: AssistantHubVersion,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubVersionsResponse {
    pub versions: Vec<AssistantHubVersion>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AssistantHubReviewRequest {
    pub accepted: bool,
    pub reviewer_review_comment: Option<String>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AssistantHubUserReviewRequest {
    pub score: i32,
    pub comment: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubReviewUser {
    pub id: String,
    pub display_name: String,
    pub email: Option<String>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubUserReview {
    pub id: String,
    pub hub_assistant_id: String,
    pub version_id: String,
    pub version_number: String,
    pub reviewer: AssistantHubReviewUser,
    pub score: i32,
    pub comment: Option<String>,
    pub created_at: DateTime<FixedOffset>,
    pub updated_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubUserReviewResponse {
    pub review: AssistantHubUserReview,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubUserReviewsResponse {
    pub reviews: Vec<AssistantHubUserReview>,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AssistantHubSetPublishedRequest {
    pub is_published: bool,
}

#[derive(Debug, Deserialize, ToSchema)]
pub struct AssistantHubSetFeaturedRequest {
    pub featured: bool,
}

impl From<AssistantHubAudienceGrantInput> for HubAudienceGrantInput {
    fn from(input: AssistantHubAudienceGrantInput) -> Self {
        Self {
            subject_type: input.subject_type,
            subject_id_type: input.subject_id_type,
            subject_id: input.subject_id,
            role: input.role,
        }
    }
}

impl From<&AssistantHubSubmissionRequest> for HubSubmissionProfile {
    fn from(request: &AssistantHubSubmissionRequest) -> Self {
        Self {
            long_description: request.long_description.clone(),
            category_ids: request.category_ids.clone(),
            keywords: request.keywords.clone(),
            version_number: request.version_number.clone(),
            version_comment: request.version_comment.clone(),
            creator_review_comment: request.creator_review_comment.clone(),
        }
    }
}

#[derive(Debug)]
struct GraphUserLookup {
    email: Option<String>,
    subject: String,
}

fn entra_id_enabled(app_state: &AppState) -> bool {
    app_state.config.integrations.entra_id.enabled
}

async fn resolve_user_display_names<'a>(
    app_state: &AppState,
    me_user: &MeProfile,
    users: impl IntoIterator<Item = &'a crate::db::entity::users::Model>,
) -> HashMap<String, String> {
    let mut display_names = HashMap::new();
    let mut lookup_keys = HashMap::new();

    for user in users {
        let user_id = user.id.to_string();
        if user_id == me_user.id
            && let Some(display_name) = me_user
                .profile
                .name
                .clone()
                .filter(|display_name| !display_name.trim().is_empty())
        {
            display_names.insert(user_id, display_name);
            continue;
        }

        if lookup_keys.contains_key(&user_id) {
            continue;
        }

        lookup_keys.insert(
            user_id,
            GraphUserLookup {
                email: user.email.clone(),
                subject: user.subject.clone(),
            },
        );
    }

    if !entra_id_enabled(app_state) {
        return display_names;
    }

    let Some(access_token) = me_user.access_token.as_deref() else {
        return display_names;
    };

    let ms_graph = MsGraphService::new(access_token);

    for (user_id, lookup) in lookup_keys {
        if let Some(display_name) = ms_graph
            .resolve_user_display_name(&lookup.subject, lookup.email.as_deref())
            .await
        {
            display_names.insert(user_id, display_name);
        }
    }

    display_names
}

async fn records_to_response(
    app_state: &AppState,
    me_user: &MeProfile,
    records: Vec<HubVersionRecord>,
    include_audience_grants: bool,
) -> Vec<AssistantHubVersion> {
    let config = &app_state.config.assistant_hub;
    let effective_config = app_state.effective_config().await;
    let (available_models, editable_sources) = match app_state
        .global_policy_engine
        .request_engine(&app_state.db, &effective_config)
        .await
    {
        Ok(policy) => {
            let mut editable_sources = HashSet::new();
            if config
                .action_permissions
                .includes_role(AssistantHubActionRole::Editors)
            {
                let source_ids: HashSet<_> = records
                    .iter()
                    .filter(|record| record.version.status == assistant_hub::STATUS_REVIEW_ACCEPTED)
                    .map(|record| record.hub_assistant.source_assistant_id)
                    .collect();
                let source_ids: Vec<_> = source_ids.into_iter().collect();
                match assistant_hub::editable_source_ids(
                    &policy,
                    &me_user.to_subject(),
                    &source_ids,
                )
                .await
                {
                    Ok(ids) => editable_sources.extend(ids),
                    Err(error) => {
                        tracing::warn!(%error, "Could not resolve Assistant Hub source edit permissions")
                    }
                }
            }
            let available_models = super::available_models_for_me(app_state, &policy, me_user)
                .await
                .ok();
            (available_models, editable_sources)
        }
        Err(error) => {
            tracing::warn!(%error, "Could not resolve Assistant Hub response permissions and model selections");
            (None, HashSet::new())
        }
    };
    let creator_display_names =
        resolve_user_display_names(app_state, me_user, records.iter().map(|r| &r.creator)).await;
    let hub_assistant_ids: Vec<Uuid> = records
        .iter()
        .map(|record| record.hub_assistant.id)
        .collect();
    let review_summaries = match assistant_hub::review_summaries_for_hub_assistant_ids(
        &app_state.db,
        &hub_assistant_ids,
    )
    .await
    {
        Ok(summaries) => summaries,
        Err(error) => {
            tracing::warn!(
                "Failed to load assistant hub review summaries for response: {:?}",
                error
            );
            HashMap::new()
        }
    };

    let mut audience_grants_by_assistant_id = if include_audience_grants {
        audience_grants_by_assistant_id(app_state, me_user, &records).await
    } else {
        HashMap::new()
    };

    records
        .into_iter()
        .map(|record| {
            let creator_display_name = creator_display_names
                .get(&record.creator.id.to_string())
                .cloned();
            let review_summary = review_summaries.get(&record.hub_assistant.id);
            let audience_grants = audience_grants_by_assistant_id
                .remove(&record.version.assistant_id.to_string())
                .unwrap_or_default();
            let is_editor = editable_sources.contains(&record.hub_assistant.source_assistant_id);
            let mut response = record_to_response(
                record,
                creator_display_name,
                review_summary,
                audience_grants,
                config,
                me_user,
                is_editor,
            );
            if let Some(models) = &available_models {
                response.assistant.default_chat_provider = app_state.effective_saved_model_id(
                    response.assistant.default_chat_provider.as_deref(),
                    models,
                );
            }
            response
        })
        .collect()
}

async fn audience_grants_by_assistant_id(
    app_state: &AppState,
    me_user: &MeProfile,
    records: &[HubVersionRecord],
) -> HashMap<String, Vec<ShareGrant>> {
    let assistant_ids: Vec<String> = records
        .iter()
        .map(|record| record.version.assistant_id.to_string())
        .collect();
    if assistant_ids.is_empty() {
        return HashMap::new();
    }

    let grants = match ShareGrants::find()
        .filter(share_grants::Column::ResourceType.eq("assistant"))
        .filter(share_grants::Column::ResourceId.is_in(assistant_ids))
        .all(&app_state.db)
        .await
    {
        Ok(grants) => grants,
        Err(error) => {
            tracing::warn!(
                "Failed to load assistant hub audience grants for response: {:?}",
                error
            );
            return HashMap::new();
        }
    };

    let (user_profiles, group_profiles) =
        fetch_profiles_for_grants(app_state, me_user, &grants).await;
    let mut result: HashMap<String, Vec<ShareGrant>> = HashMap::new();

    for grant in grants {
        let user_profile =
            if grant.subject_type == "user" && grant.subject_id_type == "organization_user_id" {
                user_profiles.get(&grant.subject_id).cloned()
            } else {
                None
            };
        let group_profile = if grant.subject_type == "organization_group"
            && grant.subject_id_type == "organization_group_id"
        {
            group_profiles.get(&grant.subject_id).cloned()
        } else {
            None
        };

        result
            .entry(grant.resource_id.clone())
            .or_default()
            .push(ShareGrant {
                id: grant.id.to_string(),
                resource_type: grant.resource_type,
                resource_id: grant.resource_id,
                subject_type: grant.subject_type,
                subject_id_type: grant.subject_id_type,
                subject_id: grant.subject_id,
                role: grant.role,
                created_at: grant.created_at,
                updated_at: grant.updated_at,
                user_profile,
                group_profile,
            });
    }

    result
}

fn record_to_response(
    record: HubVersionRecord,
    creator_display_name: Option<String>,
    review_summary: Option<&assistant_hub::HubReviewSummary>,
    audience_grants: Vec<ShareGrant>,
    config: &AssistantHubConfig,
    me_user: &MeProfile,
    is_editor: bool,
) -> AssistantHubVersion {
    let creator_id = record.creator.id.to_string();
    let creator_email = record.creator.email.clone();
    let creator_fallback = creator_email.clone().unwrap_or_else(|| creator_id.clone());
    let is_reviewer = config.can_review(&me_user.groups);
    let can_act = |action: HubPublicationAction| {
        action.changes_version(&record.version) && action.is_allowed(config, is_editor, is_reviewer)
    };
    let can_publish = can_act(HubPublicationAction::Publish);
    let can_unpublish = can_act(HubPublicationAction::Unpublish);
    let can_make_current = can_act(HubPublicationAction::MakeCurrent);

    AssistantHubVersion {
        hub_assistant_id: record.hub_assistant.id.to_string(),
        source_assistant_id: record.hub_assistant.source_assistant_id.to_string(),
        version_id: record.version.id.to_string(),
        assistant_id: record.version.assistant_id.to_string(),
        status: record.version.status,
        is_published: record.version.is_published,
        is_current_published_version: record.version.is_current_published_version,
        can_publish,
        can_unpublish,
        can_make_current,
        is_submission_owner: me_user.id == record.hub_assistant.owner_user_id.to_string(),
        featured: record.hub_assistant.featured,
        version_number: record.version.version_number,
        version_comment: record.version.version_comment,
        creator_review_comment: record.version.creator_review_comment,
        reviewer_review_comment: record.version.reviewer_review_comment,
        long_description: record.version.long_description,
        category_ids: record.version.category_ids.unwrap_or_default(),
        keywords: record.version.keywords.unwrap_or_default(),
        diff_summary: record.version.diff_summary,
        submitted_at: record.version.submitted_at,
        reviewed_at: record.version.reviewed_at,
        withdrawn_at: record.version.withdrawn_at,
        published_at: record.version.published_at,
        created_at: record.version.created_at,
        updated_at: record.version.updated_at,
        review_average_score: review_summary.and_then(|summary| summary.average_score),
        review_count: review_summary.map_or(0, |summary| summary.review_count as u64),
        audience_grants,
        assistant: AssistantHubAssistantSnapshot {
            id: record.assistant.id.to_string(),
            name: record.assistant.name,
            description: record.assistant.description,
            welcome_message: record.assistant.welcome_message,
            starter_prompts: serde_json::from_value(record.assistant.starter_prompts)
                .unwrap_or_default(),
            prompt: record.assistant.prompt,
            mcp_server_ids: record.assistant.mcp_server_ids,
            facet_ids: record.assistant.facet_ids,
            default_chat_provider: record.assistant.default_chat_provider,
            enforce_facet_settings: record.assistant.enforce_facet_settings,
            created_at: record.assistant.created_at,
            updated_at: record.assistant.updated_at,
        },
        creator: AssistantHubCreator {
            id: creator_id,
            display_name: creator_display_name.unwrap_or(creator_fallback),
            email: creator_email,
        },
    }
}

fn review_record_to_response(
    record: HubReviewRecord,
    reviewer_display_name: Option<String>,
) -> AssistantHubUserReview {
    let reviewer_id = record.reviewer.id.to_string();
    let reviewer_email = record.reviewer.email.clone();
    let reviewer_fallback = reviewer_email
        .clone()
        .unwrap_or_else(|| reviewer_id.clone());

    AssistantHubUserReview {
        id: record.review.id.to_string(),
        hub_assistant_id: record.review.assistant_hub_assistant_id.to_string(),
        version_id: record.review.assistant_hub_assistant_version_id.to_string(),
        version_number: record.version.version_number,
        reviewer: AssistantHubReviewUser {
            id: reviewer_id,
            display_name: reviewer_display_name.unwrap_or(reviewer_fallback),
            email: reviewer_email,
        },
        score: record.review.score,
        comment: record.review.comment,
        created_at: record.review.created_at,
        updated_at: record.review.updated_at,
    }
}

fn model_error_to_status(error: eyre::Report) -> StatusCode {
    let message = error.to_string();
    if message.contains("not enabled") {
        StatusCode::NOT_FOUND
    } else if message.contains("Access denied") {
        StatusCode::FORBIDDEN
    } else if message.contains("not found") {
        StatusCode::NOT_FOUND
    } else if message.contains("Unknown")
        || message.contains("must not be empty")
        || message.contains("must be between")
        || message.contains("Only")
        || message.contains("cannot")
        || message.contains("Invalid")
        || message.contains("already")
    {
        StatusCode::BAD_REQUEST
    } else {
        log_internal_server_error(error)
    }
}

pub enum AssistantHubSubmissionError {
    Status(StatusCode),
    Version(AssistantHubVersionErrorResponse),
}

impl IntoResponse for AssistantHubSubmissionError {
    fn into_response(self) -> Response {
        match self {
            Self::Status(status) => status.into_response(),
            Self::Version(body) => (StatusCode::BAD_REQUEST, Json(body)).into_response(),
        }
    }
}

fn submission_error(error: eyre::Report) -> AssistantHubSubmissionError {
    let (code, current_version) = match error.downcast_ref::<HubVersionValidationError>() {
        Some(HubVersionValidationError::InvalidFormat) => {
            (AssistantHubVersionErrorCode::InvalidVersionFormat, None)
        }
        Some(HubVersionValidationError::NotIncreasing { current_version }) => (
            AssistantHubVersionErrorCode::VersionNotIncreasing,
            Some(current_version.clone()),
        ),
        None => return AssistantHubSubmissionError::Status(model_error_to_status(error)),
    };

    AssistantHubSubmissionError::Version(AssistantHubVersionErrorResponse {
        code,
        current_version,
    })
}

#[utoipa::path(
    get,
    path = "/assistant-hub/config",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubConfigResponse),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn assistant_hub_config(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
) -> Result<Json<AssistantHubConfigResponse>, StatusCode> {
    let config = &app_state.config.assistant_hub;
    let mut categories: Vec<AssistantHubCategory> = config
        .categories
        .iter()
        .map(|(id, category)| AssistantHubCategory {
            id: id.clone(),
            display_name: category.display_name.clone(),
            icon: category.icon.clone(),
        })
        .collect();
    categories.sort_by(|a, b| a.display_name.cmp(&b.display_name));

    Ok(Json(AssistantHubConfigResponse {
        enabled: config.enabled,
        enable_categories: config.enable_categories,
        can_review: config.can_review(&me_user.groups),
        rating_mode: config.rating_mode.clone(),
        default_share_with_whole_organization: config.default_share_with_whole_organization,
        force_whole_organization_audience: config.force_whole_organization_audience,
        validate_version_semver_format: config.validate_version_semver_format,
        categories,
    }))
}

#[utoipa::path(
    post,
    path = "/assistant-hub/assistants/{source_assistant_id}/submission-diff",
    tag = "assistant_hub",
    request_body = AssistantHubSubmissionRequest,
    responses(
        (status = OK, body = AssistantHubSubmissionDiffResponse),
        (status = BAD_REQUEST, body = AssistantHubVersionErrorResponse),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn preview_assistant_hub_submission_diff(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(source_assistant_id): Path<String>,
    Json(request): Json<AssistantHubSubmissionRequest>,
) -> Result<Json<AssistantHubSubmissionDiffResponse>, AssistantHubSubmissionError> {
    let source_assistant_id = Uuid::parse_str(&source_assistant_id)
        .map_err(|_| AssistantHubSubmissionError::Status(StatusCode::BAD_REQUEST))?;
    let profile = HubSubmissionProfile::from(&request);
    let diff_summary = assistant_hub::build_submission_diff(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        source_assistant_id,
        &profile,
    )
    .await
    .map_err(submission_error)?;

    Ok(Json(AssistantHubSubmissionDiffResponse { diff_summary }))
}

#[utoipa::path(
    post,
    path = "/assistant-hub/assistants/{source_assistant_id}/versions",
    tag = "assistant_hub",
    request_body = AssistantHubSubmissionRequest,
    responses(
        (status = CREATED, body = AssistantHubVersionResponse),
        (status = BAD_REQUEST, body = AssistantHubVersionErrorResponse),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn submit_assistant_hub_version(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(source_assistant_id): Path<String>,
    Json(request): Json<AssistantHubSubmissionRequest>,
) -> Result<(StatusCode, Json<AssistantHubVersionResponse>), AssistantHubSubmissionError> {
    let source_assistant_id = Uuid::parse_str(&source_assistant_id)
        .map_err(|_| AssistantHubSubmissionError::Status(StatusCode::BAD_REQUEST))?;
    let profile = HubSubmissionProfile::from(&request);
    let audience_grants = request
        .audience_grants
        .into_iter()
        .map(HubAudienceGrantInput::from)
        .collect();
    let record = assistant_hub::submit_version(
        &app_state.db,
        &policy,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        source_assistant_id,
        profile,
        audience_grants,
    )
    .await
    .map_err(submission_error)?;

    Ok((
        StatusCode::CREATED,
        Json(AssistantHubVersionResponse {
            version: records_to_response(&app_state, &me_user, vec![record], false)
                .await
                .into_iter()
                .next()
                .ok_or(AssistantHubSubmissionError::Status(
                    StatusCode::INTERNAL_SERVER_ERROR,
                ))?,
        }),
    ))
}

#[utoipa::path(
    get,
    path = "/assistant-hub/assistants",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubVersionsResponse),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn list_assistant_hub_assistants(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
) -> Result<Json<AssistantHubVersionsResponse>, StatusCode> {
    let records = assistant_hub::list_published_current_versions(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionsResponse {
        versions: records_to_response(&app_state, &me_user, records, false).await,
    }))
}

#[utoipa::path(
    get,
    path = "/assistant-hub/assistants/{hub_assistant_id}",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubVersionResponse),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn get_assistant_hub_assistant(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(hub_assistant_id): Path<String>,
) -> Result<Json<AssistantHubVersionResponse>, StatusCode> {
    let hub_assistant_id =
        Uuid::parse_str(&hub_assistant_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let record = assistant_hub::get_published_current_version(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        hub_assistant_id,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionResponse {
        version: records_to_response(&app_state, &me_user, vec![record], false)
            .await
            .into_iter()
            .next()
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
    }))
}

#[utoipa::path(
    get,
    path = "/assistant-hub/assistants/{hub_assistant_id}/reviews",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubUserReviewsResponse),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn list_assistant_hub_reviews(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(hub_assistant_id): Path<String>,
) -> Result<Json<AssistantHubUserReviewsResponse>, StatusCode> {
    let hub_assistant_id =
        Uuid::parse_str(&hub_assistant_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let records = assistant_hub::list_visible_reviews(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        hub_assistant_id,
    )
    .await
    .map_err(model_error_to_status)?;

    let reviewer_display_names =
        resolve_user_display_names(&app_state, &me_user, records.iter().map(|r| &r.reviewer)).await;

    Ok(Json(AssistantHubUserReviewsResponse {
        reviews: records
            .into_iter()
            .map(|record| {
                let reviewer_display_name = reviewer_display_names
                    .get(&record.reviewer.id.to_string())
                    .cloned();
                review_record_to_response(record, reviewer_display_name)
            })
            .collect(),
    }))
}

#[utoipa::path(
    put,
    path = "/assistant-hub/assistants/{hub_assistant_id}/review",
    tag = "assistant_hub",
    request_body = AssistantHubUserReviewRequest,
    responses(
        (status = OK, body = AssistantHubUserReviewResponse),
        (status = BAD_REQUEST),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn submit_assistant_hub_review(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(hub_assistant_id): Path<String>,
    Json(request): Json<AssistantHubUserReviewRequest>,
) -> Result<Json<AssistantHubUserReviewResponse>, StatusCode> {
    let hub_assistant_id =
        Uuid::parse_str(&hub_assistant_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let record = assistant_hub::submit_review(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        hub_assistant_id,
        HubReviewInput {
            score: request.score,
            comment: request.comment,
        },
    )
    .await
    .map_err(model_error_to_status)?;

    let reviewer_display_name = record
        .reviewer
        .id
        .to_string()
        .eq(&me_user.id)
        .then(|| {
            me_user
                .profile
                .name
                .clone()
                .filter(|display_name| !display_name.trim().is_empty())
        })
        .flatten();

    Ok(Json(AssistantHubUserReviewResponse {
        review: review_record_to_response(record, reviewer_display_name),
    }))
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubHistoryLink {
    pub id: Uuid,
    pub name: String,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct MyAssistantHubVersionsResponse {
    pub versions: Vec<AssistantHubVersion>,
    pub shared_history: Vec<AssistantHubHistoryLink>,
}

#[derive(Debug, Deserialize, utoipa::IntoParams)]
pub struct AssistantHubHistoryQuery {
    #[param(nullable = false)]
    pub before: Option<Uuid>,
    #[param(nullable = false)]
    pub limit: Option<u64>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubHistoryEvent {
    pub id: Uuid,
    pub actor_user_id: Uuid,
    pub actor_display_name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub version_id: Option<Uuid>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub version_number: Option<String>,
    pub action: String,
    pub created_at: DateTime<FixedOffset>,
}

#[derive(Debug, Serialize, ToSchema)]
pub struct AssistantHubHistoryPage {
    pub events: Vec<AssistantHubHistoryEvent>,
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub next_cursor: Option<Uuid>,
}

#[utoipa::path(get, path = "/assistant-hub/assistants/{hub_assistant_id}/history", tag = "assistant_hub",
    params(AssistantHubHistoryQuery),
    responses((status = OK, body = AssistantHubHistoryPage), (status = FORBIDDEN), (status = NOT_FOUND), (status = BAD_REQUEST), (status = UNAUTHORIZED)),
    security(("bearer_auth" = []))
)]
pub async fn list_assistant_hub_history(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(hub_assistant_id): Path<Uuid>,
    Query(query): Query<AssistantHubHistoryQuery>,
) -> Result<Json<AssistantHubHistoryPage>, StatusCode> {
    use crate::db::entity::users;
    let limit = query.limit.unwrap_or(25).clamp(1, 100);
    let mut rows = assistant_hub::history_page(
        &app_state.db,
        &policy,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        &me_user.groups,
        hub_assistant_id,
        query.before,
        limit + 1,
    )
    .await
    .map_err(model_error_to_status)?;
    let next_cursor = if rows.len() > limit as usize {
        rows.pop();
        rows.last().map(|(event, _)| event.id)
    } else {
        None
    };
    let actors = users::Entity::find()
        .filter(users::Column::Id.is_in(rows.iter().map(|(e, _)| e.actor_user_id)))
        .all(&app_state.db)
        .await
        .map_err(|err| model_error_to_status(err.into()))?;
    let mut names = resolve_user_display_names(&app_state, &me_user, &actors).await;
    for actor in actors {
        if let Some(email) = actor.email {
            names.entry(actor.id.to_string()).or_insert(email);
        }
    }
    let events = rows
        .into_iter()
        .map(|(event, version_number)| {
            let actor = event.actor_user_id.to_string();
            AssistantHubHistoryEvent {
                id: event.id,
                actor_user_id: event.actor_user_id,
                actor_display_name: names.get(&actor).cloned().unwrap_or(actor),
                version_id: event.version_id,
                version_number,
                action: event.action,
                created_at: event.created_at,
            }
        })
        .collect();
    Ok(Json(AssistantHubHistoryPage {
        events,
        next_cursor,
    }))
}

#[utoipa::path(
    get,
    path = "/assistant-hub/my/versions",
    tag = "assistant_hub",
    responses(
        (status = OK, body = MyAssistantHubVersionsResponse),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn list_my_assistant_hub_versions(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
) -> Result<Json<MyAssistantHubVersionsResponse>, StatusCode> {
    let (records, shared_history) = assistant_hub::list_my_hub_versions(
        &app_state.db,
        &policy,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(MyAssistantHubVersionsResponse {
        shared_history: shared_history
            .into_iter()
            .map(|(id, name)| AssistantHubHistoryLink { id, name })
            .collect(),
        versions: records_to_response(&app_state, &me_user, records, false).await,
    }))
}

#[utoipa::path(
    get,
    path = "/assistant-hub/review/versions",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubVersionsResponse),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn list_review_assistant_hub_versions(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
) -> Result<Json<AssistantHubVersionsResponse>, StatusCode> {
    let records = assistant_hub::list_review_versions(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.groups,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionsResponse {
        versions: records_to_response(&app_state, &me_user, records, true).await,
    }))
}

#[utoipa::path(
    post,
    path = "/assistant-hub/versions/{version_id}/review",
    tag = "assistant_hub",
    request_body = AssistantHubReviewRequest,
    responses(
        (status = OK, body = AssistantHubVersionResponse),
        (status = BAD_REQUEST),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn review_assistant_hub_version(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(version_id): Path<String>,
    Json(request): Json<AssistantHubReviewRequest>,
) -> Result<Json<AssistantHubVersionResponse>, StatusCode> {
    let version_id = Uuid::parse_str(&version_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let record = assistant_hub::review_version(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.groups,
        &me_user.to_subject(),
        version_id,
        request.accepted,
        request.reviewer_review_comment,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionResponse {
        version: records_to_response(&app_state, &me_user, vec![record], false)
            .await
            .into_iter()
            .next()
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
    }))
}

#[utoipa::path(
    post,
    path = "/assistant-hub/versions/{version_id}/withdraw",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubVersionResponse),
        (status = BAD_REQUEST),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn withdraw_assistant_hub_version(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(version_id): Path<String>,
) -> Result<Json<AssistantHubVersionResponse>, StatusCode> {
    let version_id = Uuid::parse_str(&version_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let record = assistant_hub::withdraw_version(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        version_id,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionResponse {
        version: records_to_response(&app_state, &me_user, vec![record], false)
            .await
            .into_iter()
            .next()
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
    }))
}

#[utoipa::path(
    put,
    path = "/assistant-hub/versions/{version_id}/published",
    tag = "assistant_hub",
    request_body = AssistantHubSetPublishedRequest,
    responses(
        (status = OK, body = AssistantHubVersionResponse),
        (status = BAD_REQUEST),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn set_assistant_hub_version_published(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(version_id): Path<String>,
    Json(request): Json<AssistantHubSetPublishedRequest>,
) -> Result<Json<AssistantHubVersionResponse>, StatusCode> {
    let version_id = Uuid::parse_str(&version_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let action = if request.is_published {
        HubPublicationAction::Publish
    } else {
        HubPublicationAction::Unpublish
    };
    let record = assistant_hub::update_version_publication(
        &app_state.db,
        &policy,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        &me_user.groups,
        version_id,
        action,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionResponse {
        version: records_to_response(&app_state, &me_user, vec![record], false)
            .await
            .into_iter()
            .next()
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
    }))
}

#[utoipa::path(
    put,
    path = "/assistant-hub/versions/{version_id}/current",
    tag = "assistant_hub",
    responses(
        (status = OK, body = AssistantHubVersionResponse),
        (status = BAD_REQUEST),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn set_assistant_hub_version_current(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Extension(policy): Extension<PolicyEngine>,
    Path(version_id): Path<String>,
) -> Result<Json<AssistantHubVersionResponse>, StatusCode> {
    let version_id = Uuid::parse_str(&version_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let record = assistant_hub::update_version_publication(
        &app_state.db,
        &policy,
        &app_state.config.assistant_hub,
        &me_user.to_subject(),
        &me_user.groups,
        version_id,
        HubPublicationAction::MakeCurrent,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionResponse {
        version: records_to_response(&app_state, &me_user, vec![record], false)
            .await
            .into_iter()
            .next()
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
    }))
}

#[utoipa::path(
    put,
    path = "/assistant-hub/versions/{version_id}/featured",
    tag = "assistant_hub",
    request_body = AssistantHubSetFeaturedRequest,
    responses(
        (status = OK, body = AssistantHubVersionResponse),
        (status = BAD_REQUEST),
        (status = FORBIDDEN),
        (status = NOT_FOUND),
        (status = UNAUTHORIZED),
    ),
    security(("bearer_auth" = []))
)]
pub async fn set_assistant_hub_version_featured(
    State(app_state): State<AppState>,
    Extension(me_user): Extension<MeProfile>,
    Path(version_id): Path<String>,
    Json(request): Json<AssistantHubSetFeaturedRequest>,
) -> Result<Json<AssistantHubVersionResponse>, StatusCode> {
    let version_id = Uuid::parse_str(&version_id).map_err(|_| StatusCode::BAD_REQUEST)?;
    let record = assistant_hub::set_featured(
        &app_state.db,
        &app_state.config.assistant_hub,
        &me_user.groups,
        &me_user.to_subject(),
        version_id,
        request.featured,
    )
    .await
    .map_err(model_error_to_status)?;

    Ok(Json(AssistantHubVersionResponse {
        version: records_to_response(&app_state, &me_user, vec![record], false)
            .await
            .into_iter()
            .next()
            .ok_or(StatusCode::INTERNAL_SERVER_ERROR)?,
    }))
}
