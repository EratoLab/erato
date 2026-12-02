use crate::config::{
    AssistantHubActionPermissionsConfig, AssistantHubActionRole, AssistantHubConfig,
};
use crate::db::entity::prelude::*;
use crate::db::entity::{
    assistant_file_uploads, assistant_hub_assistant_versions, assistant_hub_assistants,
    assistant_hub_events, assistant_hub_reviews, assistants, users,
};
use crate::models::{assistant, share_grant};
use crate::policy::engine::PolicyEngine;
use crate::policy::prelude::*;
use chrono::Utc;
use eyre::{ContextCompat, Report, WrapErr, eyre};
use sea_orm::{
    ActiveModelTrait, ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, EntityTrait,
    IntoActiveModel, IsolationLevel, Order, QueryFilter, QueryOrder, QuerySelect, QueryTrait, Set,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value as JsonValue, json};
use sqlx::types::Uuid;
use std::collections::HashMap;

pub const STATUS_SUBMITTED: &str = "submitted";
pub const STATUS_REVIEW_ACCEPTED: &str = "review_accepted";
pub const STATUS_REVIEW_DECLINED: &str = "review_declined";
pub const STATUS_WITHDRAWN: &str = "withdrawn";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HubAudienceGrantInput {
    pub subject_type: String,
    pub subject_id_type: String,
    pub subject_id: String,
    pub role: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HubSubmissionProfile {
    pub long_description: String,
    pub category_ids: Vec<String>,
    pub keywords: Vec<String>,
    pub version_number: String,
    pub version_comment: Option<String>,
    pub creator_review_comment: Option<String>,
}

#[derive(Debug, Clone)]
pub struct HubVersionRecord {
    pub hub_assistant: assistant_hub_assistants::Model,
    pub version: assistant_hub_assistant_versions::Model,
    pub assistant: assistants::Model,
    pub creator: users::Model,
}

#[derive(Clone, Copy)]
pub enum HubPublicationAction {
    Publish,
    Unpublish,
    MakeCurrent,
}

impl HubPublicationAction {
    fn roles(self, permissions: &AssistantHubActionPermissionsConfig) -> &[AssistantHubActionRole] {
        match self {
            Self::Publish => &permissions.publish,
            Self::Unpublish => &permissions.unpublish,
            Self::MakeCurrent => &permissions.make_current,
        }
    }

    pub fn is_allowed(
        self,
        config: &AssistantHubConfig,
        is_editor: bool,
        is_reviewer: bool,
    ) -> bool {
        config.enabled
            && self
                .roles(&config.action_permissions)
                .iter()
                .any(|role| match role {
                    AssistantHubActionRole::Editors => is_editor,
                    AssistantHubActionRole::Reviewers => is_reviewer,
                })
    }

    pub fn changes_version(self, version: &assistant_hub_assistant_versions::Model) -> bool {
        version.status == STATUS_REVIEW_ACCEPTED
            && match self {
                Self::Publish => !version.is_published,
                Self::Unpublish => version.is_published,
                Self::MakeCurrent => version.is_published && !version.is_current_published_version,
            }
    }
}

pub async fn editable_source_ids(
    policy: &PolicyEngine,
    subject: &Subject,
    source_ids: &[Uuid],
) -> Result<Vec<Uuid>, Report> {
    if source_ids.is_empty() {
        return Ok(Vec::new());
    }

    policy
        .filter_authorized_ids(subject, ResourceKind::Assistant, source_ids, Action::Update)
        .await
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HubReviewInput {
    pub score: i32,
    pub comment: Option<String>,
}

#[derive(Debug, Clone)]
pub struct HubReviewRecord {
    pub review: assistant_hub_reviews::Model,
    pub version: assistant_hub_assistant_versions::Model,
    pub reviewer: users::Model,
}

#[derive(Debug, Clone, Default)]
pub struct HubReviewSummary {
    pub average_score: Option<f64>,
    pub review_count: usize,
}

fn ensure_enabled(config: &AssistantHubConfig) -> Result<(), Report> {
    if !config.enabled {
        return Err(eyre!("Assistant hub is not enabled"));
    }

    Ok(())
}

fn user_uuid(subject: &Subject) -> Result<Uuid, Report> {
    Uuid::parse_str(subject.user_id()).wrap_err("Invalid user ID format")
}

fn normalize_text_vec(values: Vec<String>) -> Option<Vec<String>> {
    let mut deduped = Vec::new();
    for value in values {
        let trimmed = value.trim();
        if !trimmed.is_empty() {
            let normalized = trimmed.to_string();
            if !deduped.contains(&normalized) {
                deduped.push(normalized);
            }
        }
    }

    (!deduped.is_empty()).then_some(deduped)
}

#[derive(Debug)]
pub enum HubVersionValidationError {
    InvalidFormat,
    NotIncreasing { current_version: String },
}

impl std::fmt::Display for HubVersionValidationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::InvalidFormat => write!(f, "Version number must use MAJOR.MINOR.PATCH format"),
            Self::NotIncreasing { current_version } => {
                write!(f, "Version number must be greater than {current_version}")
            }
        }
    }
}

impl std::error::Error for HubVersionValidationError {}

// Compare each decimal component by digit count and then lexicographically.
// Canonical decimal strings make this numeric ordering without an integer size limit.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct HubVersionNumber<'a>([(usize, &'a str); 3]);

impl<'a> HubVersionNumber<'a> {
    fn parse(value: &'a str) -> Option<Self> {
        let mut parts = value.split('.');
        let components = [parts.next()?, parts.next()?, parts.next()?];
        if parts.next().is_some()
            || components.iter().any(|part| {
                part.is_empty()
                    || (part.len() > 1 && part.starts_with('0'))
                    || !part.bytes().all(|byte| byte.is_ascii_digit())
            })
        {
            return None;
        }
        Some(Self(components.map(|part| (part.len(), part))))
    }
}

fn validate_profile<'a>(
    config: &AssistantHubConfig,
    profile: &'a HubSubmissionProfile,
) -> Result<Option<HubVersionNumber<'a>>, Report> {
    if profile.long_description.trim().is_empty() {
        return Err(eyre!("long_description must not be empty"));
    }

    let version_number = profile.version_number.trim();
    let version = if config.validate_version_semver_format {
        Some(
            HubVersionNumber::parse(version_number)
                .ok_or(HubVersionValidationError::InvalidFormat)?,
        )
    } else if version_number.is_empty() {
        return Err(eyre!("version_number must not be empty"));
    } else {
        None
    };

    for category_id in &profile.category_ids {
        if !config.categories.contains_key(category_id) {
            return Err(eyre!("Unknown assistant hub category '{}'", category_id));
        }
    }

    Ok(version)
}

fn validate_review_input(input: &HubReviewInput) -> Result<Option<String>, Report> {
    if !(1..=10).contains(&input.score) {
        return Err(eyre!("score must be between 1 and 10"));
    }

    Ok(input
        .comment
        .as_deref()
        .map(str::trim)
        .filter(|comment| !comment.is_empty())
        .map(ToString::to_string))
}

fn ensure_reviewer(config: &AssistantHubConfig, groups: &[String]) -> Result<(), Report> {
    if !config.can_review(groups) {
        return Err(eyre!(
            "Access denied: User is not an assistant hub reviewer"
        ));
    }

    Ok(())
}

pub(crate) async fn validate_source_assistant(
    conn: &impl ConnectionTrait,
    subject: &Subject,
    source_assistant_id: Uuid,
    lock_source: bool,
) -> Result<assistants::Model, Report> {
    let user_id = user_uuid(subject)?;
    let query = Assistants::find_by_id(source_assistant_id);
    let query = if lock_source {
        query.lock_exclusive()
    } else {
        query
    };
    let source_assistant = query
        .one(conn)
        .await?
        .wrap_err("Source assistant not found")?;

    if source_assistant.owner_user_id != user_id {
        return Err(eyre!("Access denied: User does not own source assistant"));
    }

    if is_hub_version_assistant(conn, source_assistant_id).await? {
        return Err(eyre!(
            "Hub version assistants cannot be used as source assistants"
        ));
    }

    Ok(source_assistant)
}

async fn record_event(
    txn: &sea_orm::DatabaseTransaction,
    hub_id: Uuid,
    version_id: Option<Uuid>,
    action: &str,
    subject: &Subject,
) -> Result<(), Report> {
    assistant_hub_events::Entity::insert(assistant_hub_events::ActiveModel {
        assistant_hub_assistant_id: Set(hub_id),
        version_id: Set(version_id),
        action: Set(action.to_owned()),
        actor_user_id: Set(user_uuid(subject)?),
        ..Default::default()
    })
    .exec(txn)
    .await?;
    Ok(())
}

pub async fn transfer_ownership(
    conn: &DatabaseConnection,
    subject: &Subject,
    source_id: Uuid,
    recipient_id: Uuid,
    enable_edit_sharing: bool,
) -> Result<(), Report> {
    use crate::db::entity::share_grants;
    use sea_orm::sea_query::Expr;

    let tx = conn
        .begin_with_config(Some(IsolationLevel::ReadCommitted), None)
        .await?;
    let source = validate_source_assistant(&tx, subject, source_id, true).await?;
    if source.owner_user_id == recipient_id {
        return Err(eyre!("Invalid recipient: already the owner"));
    }
    Users::find_by_id(recipient_id)
        .one(&tx)
        .await?
        .wrap_err("Recipient not found")?;

    if let Some(hub) = AssistantHubAssistants::find()
        .filter(assistant_hub_assistants::Column::SourceAssistantId.eq(source_id))
        .lock_exclusive()
        .one(&tx)
        .await?
    {
        let snapshots = AssistantHubAssistantVersions::find()
            .select_only()
            .column(assistant_hub_assistant_versions::Column::AssistantId)
            .filter(assistant_hub_assistant_versions::Column::AssistantHubAssistantId.eq(hub.id));
        Assistants::update_many()
            .col_expr(assistants::Column::OwnerUserId, Expr::value(recipient_id))
            .filter(assistants::Column::Id.in_subquery(snapshots.into_query()))
            .exec(&tx)
            .await?;
        // Older versions have no recorded submitter. Capture it before changing owners.
        AssistantHubAssistantVersions::update_many()
            .col_expr(
                assistant_hub_assistant_versions::Column::SubmittedByUserId,
                Expr::value(source.owner_user_id),
            )
            .filter(assistant_hub_assistant_versions::Column::AssistantHubAssistantId.eq(hub.id))
            .filter(assistant_hub_assistant_versions::Column::SubmittedByUserId.is_null())
            .exec(&tx)
            .await?;
        let mut hub = hub.into_active_model();
        hub.owner_user_id = Set(recipient_id);
        hub.update(&tx).await?;
    }

    let outgoing_id = source.owner_user_id;
    let mut source = source.into_active_model();
    source.owner_user_id = Set(recipient_id);
    source.update(&tx).await?;

    let mut outgoing = Condition::any().add(
        Condition::all()
            .add(share_grants::Column::SubjectIdType.eq("id"))
            .add(share_grants::Column::SubjectId.eq(outgoing_id.to_string())),
    );
    let account = Users::find_by_id(outgoing_id)
        .one(&tx)
        .await?
        .wrap_err("Owner not found")?;
    for directory_id in account
        .entra_object_id
        .as_deref()
        .into_iter()
        .chain(subject.organization_user_id())
    {
        outgoing = outgoing.add(
            Condition::all()
                .add(share_grants::Column::SubjectIdType.eq("organization_user_id"))
                .add(share_grants::Column::SubjectId.eq(directory_id)),
        );
    }
    ShareGrants::delete_many()
        .filter(share_grants::Column::ResourceType.eq("assistant"))
        .filter(share_grants::Column::ResourceId.eq(source_id.to_string()))
        .filter(share_grants::Column::SubjectType.eq("user"))
        .filter(outgoing)
        .exec(&tx)
        .await?;
    share_grant::insert_share_grant(
        &tx,
        enable_edit_sharing,
        "assistant".into(),
        source_id.to_string(),
        "user".into(),
        "id".into(),
        outgoing_id.to_string(),
        if enable_edit_sharing {
            "editor"
        } else {
            "viewer"
        }
        .into(),
    )
    .await?;
    tx.commit().await?;
    Ok(())
}

async fn get_or_create_hub_assistant(
    conn: &impl ConnectionTrait,
    source_assistant: &assistants::Model,
) -> Result<(assistant_hub_assistants::Model, bool), Report> {
    let source_assistant_id = source_assistant.id;
    if let Some(existing) = AssistantHubAssistants::find()
        .filter(assistant_hub_assistants::Column::SourceAssistantId.eq(source_assistant_id))
        .one(conn)
        .await?
    {
        return Ok((existing, false));
    }

    let now = Utc::now().into();
    let hub_assistant = assistant_hub_assistants::ActiveModel {
        id: Set(Uuid::new_v4()),
        source_assistant_id: Set(source_assistant_id),
        owner_user_id: Set(source_assistant.owner_user_id),
        featured: Set(false),
        created_at: Set(now),
        updated_at: Set(now),
    };

    Ok((
        AssistantHubAssistants::insert(hub_assistant)
            .exec_with_returning(conn)
            .await?,
        true,
    ))
}

async fn ensure_unique_version_number(
    conn: &impl ConnectionTrait,
    hub_assistant_id: Uuid,
    version_number: &str,
) -> Result<(), Report> {
    let existing = AssistantHubAssistantVersions::find()
        .filter(
            Condition::all()
                .add(
                    assistant_hub_assistant_versions::Column::AssistantHubAssistantId
                        .eq(hub_assistant_id),
                )
                .add(assistant_hub_assistant_versions::Column::VersionNumber.eq(version_number)),
        )
        .one(conn)
        .await?;

    if existing.is_some() {
        return Err(eyre!(
            "version_number '{}' has already been submitted for this assistant",
            version_number
        ));
    }

    Ok(())
}

async fn ensure_increasing_version_number(
    conn: &impl ConnectionTrait,
    hub_assistant_id: Uuid,
    requested: HubVersionNumber<'_>,
) -> Result<(), Report> {
    use assistant_hub_assistant_versions::Column;

    let history = AssistantHubAssistantVersions::find()
        .filter(Column::AssistantHubAssistantId.eq(hub_assistant_id))
        .select_only()
        .column(Column::VersionNumber)
        .into_tuple::<String>()
        .all(conn)
        .await?;
    let highest = history
        .iter()
        .filter_map(|label| HubVersionNumber::parse(label).map(|version| (version, label)))
        .max_by(|(left, _), (right, _)| left.cmp(right));
    if let Some((highest, label)) = highest
        && requested <= highest
    {
        return Err(HubVersionValidationError::NotIncreasing {
            current_version: label.clone(),
        }
        .into());
    }
    Ok(())
}

async fn clone_source_assistant(
    conn: &impl ConnectionTrait,
    source: assistants::Model,
) -> Result<assistants::Model, Report> {
    let now = Utc::now().into();
    let cloned = assistants::ActiveModel {
        id: Set(Uuid::new_v4()),
        owner_user_id: Set(source.owner_user_id),
        name: Set(source.name),
        description: Set(source.description),
        welcome_message: Set(source.welcome_message),
        starter_prompts: Set(source.starter_prompts),
        prompt: Set(source.prompt),
        mcp_server_ids: Set(source.mcp_server_ids),
        facet_ids: Set(source.facet_ids),
        default_chat_provider: Set(source.default_chat_provider),
        enforce_facet_settings: Set(source.enforce_facet_settings),
        archived_at: Set(None),
        created_at: Set(now),
        updated_at: Set(now),
    };

    let cloned = Assistants::insert(cloned).exec_with_returning(conn).await?;

    let file_links = AssistantFileUploads::find()
        .filter(assistant_file_uploads::Column::AssistantId.eq(source.id))
        .all(conn)
        .await?;

    for file_link in file_links {
        let new_link = assistant_file_uploads::ActiveModel {
            assistant_id: Set(cloned.id),
            file_upload_id: Set(file_link.file_upload_id),
            created_at: Set(now),
            updated_at: Set(now),
        };
        AssistantFileUploads::insert(new_link).exec(conn).await?;
    }

    Ok(cloned)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct HubDiffFile {
    pub id: String,
    pub filename: String,
}

async fn files_for_assistant(
    conn: &impl ConnectionTrait,
    assistant_id: Uuid,
) -> Result<Vec<HubDiffFile>, Report> {
    let links = AssistantFileUploads::find()
        .filter(assistant_file_uploads::Column::AssistantId.eq(assistant_id))
        .order_by_asc(assistant_file_uploads::Column::FileUploadId)
        .all(conn)
        .await?;

    let mut files = Vec::with_capacity(links.len());
    for link in links {
        let file = FileUploads::find_by_id(link.file_upload_id)
            .one(conn)
            .await?
            .wrap_err("Assistant file upload not found")?;
        files.push(HubDiffFile {
            id: file.id.to_string(),
            filename: file.filename,
        });
    }

    Ok(files)
}

fn diff_field<T: Serialize + PartialEq>(field: &str, before: Option<T>, after: T) -> JsonValue {
    let changed = before.as_ref() != Some(&after);
    json!({
        "field": field,
        "before": before,
        "after": after,
        "changed": changed,
    })
}

async fn previous_accepted_version(
    conn: &impl ConnectionTrait,
    hub_assistant_id: Uuid,
) -> Result<Option<HubVersionRecord>, Report> {
    let Some(version) = AssistantHubAssistantVersions::find()
        .filter(
            Condition::all()
                .add(
                    assistant_hub_assistant_versions::Column::AssistantHubAssistantId
                        .eq(hub_assistant_id),
                )
                .add(assistant_hub_assistant_versions::Column::Status.eq(STATUS_REVIEW_ACCEPTED)),
        )
        .order_by(
            assistant_hub_assistant_versions::Column::ReviewedAt,
            Order::Desc,
        )
        .order_by(
            assistant_hub_assistant_versions::Column::SubmittedAt,
            Order::Desc,
        )
        .one(conn)
        .await?
    else {
        return Ok(None);
    };

    let hub_assistant = AssistantHubAssistants::find_by_id(version.assistant_hub_assistant_id)
        .one(conn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;
    let assistant = Assistants::find_by_id(version.assistant_id)
        .one(conn)
        .await?
        .wrap_err("Version assistant not found")?;
    let creator = Users::find_by_id(
        version
            .submitted_by_user_id
            .unwrap_or(hub_assistant.owner_user_id),
    )
    .one(conn)
    .await?
    .wrap_err("Assistant hub creator not found")?;

    Ok(Some(HubVersionRecord {
        hub_assistant,
        version,
        assistant,
        creator,
    }))
}

pub async fn build_submission_diff(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    subject: &Subject,
    source_assistant_id: Uuid,
    profile: &HubSubmissionProfile,
) -> Result<JsonValue, Report> {
    ensure_enabled(config)?;
    validate_profile(config, profile)?;

    let source = validate_source_assistant(conn, subject, source_assistant_id, false).await?;
    let hub_assistant = AssistantHubAssistants::find()
        .filter(assistant_hub_assistants::Column::SourceAssistantId.eq(source_assistant_id))
        .one(conn)
        .await?;
    build_submission_diff_for_source(conn, source, hub_assistant.map(|hub| hub.id), profile).await
}

async fn build_submission_diff_for_source(
    conn: &impl ConnectionTrait,
    source: assistants::Model,
    hub_assistant_id: Option<Uuid>,
    profile: &HubSubmissionProfile,
) -> Result<JsonValue, Report> {
    let source_files = files_for_assistant(conn, source.id).await?;
    let previous = if let Some(hub_assistant_id) = hub_assistant_id {
        previous_accepted_version(conn, hub_assistant_id).await?
    } else {
        None
    };

    let (baseline_version_id, baseline_assistant, baseline_files, baseline_version) =
        if let Some(previous) = previous {
            let files = files_for_assistant(conn, previous.assistant.id).await?;
            (
                Some(previous.version.id.to_string()),
                Some(previous.assistant),
                Some(files),
                Some(previous.version),
            )
        } else {
            (None, None, None, None)
        };

    let category_ids = normalize_text_vec(profile.category_ids.clone()).unwrap_or_default();
    let keywords = normalize_text_vec(profile.keywords.clone()).unwrap_or_default();

    Ok(json!({
        "baseline_version_id": baseline_version_id,
        "changes": [
            diff_field("name", baseline_assistant.as_ref().map(|a| a.name.clone()), source.name),
            diff_field("description", baseline_assistant.as_ref().map(|a| a.description.clone()), source.description),
            diff_field("welcome_message", baseline_assistant.as_ref().map(|a| a.welcome_message.clone()), source.welcome_message),
            diff_field("starter_prompts", baseline_assistant.as_ref().map(|a| a.starter_prompts.clone()), source.starter_prompts),
            diff_field("prompt", baseline_assistant.as_ref().map(|a| a.prompt.clone()), source.prompt),
            diff_field("mcp_server_ids", baseline_assistant.as_ref().map(|a| a.mcp_server_ids.clone().unwrap_or_default()), source.mcp_server_ids.unwrap_or_default()),
            diff_field("facet_ids", baseline_assistant.as_ref().map(|a| a.facet_ids.clone().unwrap_or_default()), source.facet_ids.unwrap_or_default()),
            diff_field("default_chat_provider", baseline_assistant.as_ref().map(|a| a.default_chat_provider.clone()), source.default_chat_provider),
            diff_field("enforce_facet_settings", baseline_assistant.as_ref().map(|a| a.enforce_facet_settings), source.enforce_facet_settings),
            diff_field("files", baseline_files, source_files),
            diff_field("long_description", baseline_version.as_ref().map(|v| v.long_description.clone()), profile.long_description.clone()),
            diff_field("category_ids", baseline_version.as_ref().map(|v| v.category_ids.clone().unwrap_or_default()), category_ids),
            diff_field("keywords", baseline_version.as_ref().map(|v| v.keywords.clone().unwrap_or_default()), keywords),
        ],
    }))
}

#[allow(clippy::too_many_arguments)]
pub async fn submit_version(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    config: &AssistantHubConfig,
    subject: &Subject,
    source_assistant_id: Uuid,
    profile: HubSubmissionProfile,
    audience_grants: Vec<HubAudienceGrantInput>,
) -> Result<HubVersionRecord, Report> {
    ensure_enabled(config)?;
    let mut profile = profile;
    profile.version_number = profile.version_number.trim().to_string();
    let requested_version = validate_profile(config, &profile)?;

    let audience_grants = if config.force_whole_organization_audience {
        let organization = share_grant::ShareSubject::organization();
        vec![HubAudienceGrantInput {
            subject_type: organization.subject_type.to_string(),
            subject_id_type: organization.subject_id_type.to_string(),
            subject_id: organization.subject_id.to_string(),
            role: "viewer".to_string(),
        }]
    } else {
        audience_grants
    };
    if !audience_grants.is_empty() {
        validate_source_assistant(conn, subject, source_assistant_id, false).await?;
        // The snapshot has the same owner as the source. Authorize on the source
        // because request-scoped policy queries cannot see uncommitted snapshots.
        policy
            .rebuild_data_if_needed(conn, &crate::config::AppConfig::default())
            .await?;
        authorize!(
            policy,
            subject,
            &Resource::Assistant(source_assistant_id.to_string()),
            Action::Share
        )?;
    }

    let transaction = conn
        .begin_with_config(Some(IsolationLevel::ReadCommitted), None)
        .await?;
    // The source row exists even for the first submission. Hold its lock until
    // commit so the next submitter sees the version saved by this transaction.
    let source =
        validate_source_assistant(&transaction, subject, source_assistant_id, true).await?;
    let (hub_assistant, first_submission) =
        get_or_create_hub_assistant(&transaction, &source).await?;
    if let Some(requested_version) = requested_version {
        ensure_increasing_version_number(&transaction, hub_assistant.id, requested_version).await?;
    }
    ensure_unique_version_number(&transaction, hub_assistant.id, &profile.version_number).await?;
    let cloned = clone_source_assistant(&transaction, source.clone()).await?;

    let diff_summary =
        build_submission_diff_for_source(&transaction, source, Some(hub_assistant.id), &profile)
            .await?;
    let now = Utc::now().into();
    let version = assistant_hub_assistant_versions::ActiveModel {
        id: Set(Uuid::new_v4()),
        assistant_hub_assistant_id: Set(hub_assistant.id),
        assistant_id: Set(cloned.id),
        status: Set(STATUS_SUBMITTED.to_string()),
        is_published: Set(false),
        is_current_published_version: Set(false),
        version_number: Set(profile.version_number),
        version_comment: Set(profile.version_comment),
        creator_review_comment: Set(profile.creator_review_comment),
        reviewer_review_comment: Set(None),
        long_description: Set(profile.long_description),
        category_ids: Set(normalize_text_vec(profile.category_ids)),
        keywords: Set(normalize_text_vec(profile.keywords)),
        diff_summary: Set(diff_summary),
        submitted_by_user_id: Set(Some(hub_assistant.owner_user_id)),
        submitted_at: Set(now),
        reviewed_at: Set(None),
        withdrawn_at: Set(None),
        published_at: Set(None),
        created_at: Set(now),
        updated_at: Set(now),
    };

    let version = AssistantHubAssistantVersions::insert(version)
        .exec_with_returning(&transaction)
        .await?;
    let creator = Users::find_by_id(
        version
            .submitted_by_user_id
            .unwrap_or(hub_assistant.owner_user_id),
    )
    .one(&transaction)
    .await?
    .wrap_err("Assistant hub creator not found")?;

    for grant in audience_grants {
        share_grant::insert_share_grant(
            &transaction,
            false,
            "assistant".to_string(),
            cloned.id.to_string(),
            grant.subject_type,
            grant.subject_id_type,
            grant.subject_id,
            grant.role,
        )
        .await?;
    }
    record_event(
        &transaction,
        hub_assistant.id,
        Some(version.id),
        if first_submission {
            "submitted"
        } else {
            "version_submitted"
        },
        subject,
    )
    .await?;
    transaction.commit().await?;

    Ok(HubVersionRecord {
        hub_assistant,
        version,
        assistant: cloned,
        creator,
    })
}

pub async fn list_my_hub_versions(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    config: &AssistantHubConfig,
    subject: &Subject,
) -> Result<(Vec<HubVersionRecord>, Vec<(Uuid, String)>), Report> {
    ensure_enabled(config)?;
    let user_id = user_uuid(subject)?;
    let mut visible_hubs =
        Condition::any().add(assistant_hub_assistants::Column::OwnerUserId.eq(user_id));
    let shared_sources =
        assistant::get_user_assistants(conn, policy, subject, "shared_with_user", true)
            .await?
            .into_iter()
            .map(|assistant| assistant.id)
            .collect::<Vec<_>>();
    let editable_sources = editable_source_ids(policy, subject, &shared_sources).await?;
    let shared_history = AssistantHubAssistants::find()
        .inner_join(Assistants)
        .filter(assistant_hub_assistants::Column::SourceAssistantId.is_in(editable_sources.clone()))
        .select_only()
        .column(assistant_hub_assistants::Column::Id)
        .column(assistants::Column::Name)
        .order_by_asc(assistants::Column::Name)
        .into_tuple::<(Uuid, String)>()
        .all(conn)
        .await?;
    if config
        .action_permissions
        .includes_role(AssistantHubActionRole::Editors)
    {
        visible_hubs = visible_hubs
            .add(assistant_hub_assistants::Column::SourceAssistantId.is_in(editable_sources));
    }

    let versions = AssistantHubAssistantVersions::find()
        .inner_join(AssistantHubAssistants)
        .filter(visible_hubs)
        .filter(
            Condition::any()
                .add(assistant_hub_assistants::Column::OwnerUserId.eq(user_id))
                .add(assistant_hub_assistant_versions::Column::Status.eq(STATUS_REVIEW_ACCEPTED)),
        )
        .order_by_desc(assistant_hub_assistant_versions::Column::SubmittedAt)
        .all(conn)
        .await?;

    Ok((records_for_versions(conn, versions).await?, shared_history))
}

#[allow(clippy::too_many_arguments)]
pub async fn history_page(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    config: &AssistantHubConfig,
    subject: &Subject,
    groups: &[String],
    hub_id: Uuid,
    before: Option<Uuid>,
    limit: u64,
) -> Result<Vec<(assistant_hub_events::Model, Option<String>)>, Report> {
    use assistant_hub_events::{Column, Entity};
    ensure_enabled(config)?;
    let hub = AssistantHubAssistants::find_by_id(hub_id)
        .one(conn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;
    if hub.owner_user_id != user_uuid(subject)?
        && !config.can_review(groups)
        && editable_source_ids(policy, subject, &[hub.source_assistant_id])
            .await?
            .is_empty()
    {
        return Err(eyre!("Access denied: Assistant hub history"));
    }
    let scoped = Entity::find().filter(Column::AssistantHubAssistantId.eq(hub_id));
    let mut query = scoped.clone();
    if let Some(before) = before {
        let cursor = scoped
            .filter(Column::Id.eq(before))
            .one(conn)
            .await?
            .wrap_err("Invalid history cursor")?;
        query = query.filter(
            Condition::any()
                .add(Column::CreatedAt.lt(cursor.created_at))
                .add(
                    Condition::all()
                        .add(Column::CreatedAt.eq(cursor.created_at))
                        .add(Column::Id.lt(cursor.id)),
                ),
        );
    }
    Ok(query
        .find_also_related(AssistantHubAssistantVersions)
        .order_by_desc(Column::CreatedAt)
        .order_by_desc(Column::Id)
        .limit(limit)
        .all(conn)
        .await?
        .into_iter()
        .map(|(event, version)| (event, version.map(|v| v.version_number)))
        .collect())
}

pub async fn list_review_versions(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    groups: &[String],
) -> Result<Vec<HubVersionRecord>, Report> {
    ensure_enabled(config)?;
    ensure_reviewer(config, groups)?;

    let versions = AssistantHubAssistantVersions::find().all(conn).await?;

    let mut records = records_for_versions(conn, versions).await?;
    records.sort_by(|left, right| {
        review_status_sort_order(&left.version.status)
            .cmp(&review_status_sort_order(&right.version.status))
            .then_with(|| left.version.submitted_at.cmp(&right.version.submitted_at))
    });

    Ok(records)
}

fn review_status_sort_order(status: &str) -> u8 {
    if status == STATUS_SUBMITTED { 0 } else { 1 }
}

async fn records_for_versions(
    conn: &impl ConnectionTrait,
    versions: Vec<assistant_hub_assistant_versions::Model>,
) -> Result<Vec<HubVersionRecord>, Report> {
    let mut records = Vec::with_capacity(versions.len());
    for version in versions {
        let hub_assistant = AssistantHubAssistants::find_by_id(version.assistant_hub_assistant_id)
            .one(conn)
            .await?
            .wrap_err("Assistant hub assistant not found")?;
        let assistant = Assistants::find_by_id(version.assistant_id)
            .one(conn)
            .await?
            .wrap_err("Version assistant not found")?;
        let creator = Users::find_by_id(
            version
                .submitted_by_user_id
                .unwrap_or(hub_assistant.owner_user_id),
        )
        .one(conn)
        .await?
        .wrap_err("Assistant hub creator not found")?;
        records.push(HubVersionRecord {
            hub_assistant,
            version,
            assistant,
            creator,
        });
    }

    Ok(records)
}

pub async fn review_summaries_for_hub_assistant_ids(
    conn: &DatabaseConnection,
    hub_assistant_ids: &[Uuid],
) -> Result<HashMap<Uuid, HubReviewSummary>, Report> {
    let mut summaries = HashMap::new();

    for hub_assistant_id in hub_assistant_ids {
        let reviews = AssistantHubReviews::find()
            .filter(assistant_hub_reviews::Column::AssistantHubAssistantId.eq(*hub_assistant_id))
            .all(conn)
            .await?;

        if reviews.is_empty() {
            summaries.insert(*hub_assistant_id, HubReviewSummary::default());
            continue;
        }

        let score_sum: i32 = reviews.iter().map(|review| review.score).sum();
        summaries.insert(
            *hub_assistant_id,
            HubReviewSummary {
                average_score: Some(score_sum as f64 / reviews.len() as f64),
                review_count: reviews.len(),
            },
        );
    }

    Ok(summaries)
}

async fn review_record(
    conn: &DatabaseConnection,
    review: assistant_hub_reviews::Model,
) -> Result<HubReviewRecord, Report> {
    let version =
        AssistantHubAssistantVersions::find_by_id(review.assistant_hub_assistant_version_id)
            .one(conn)
            .await?
            .wrap_err("Assistant hub review version not found")?;
    let reviewer = Users::find_by_id(review.reviewer_user_id)
        .one(conn)
        .await?
        .wrap_err("Assistant hub review user not found")?;

    Ok(HubReviewRecord {
        review,
        version,
        reviewer,
    })
}

pub async fn submit_review(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    subject: &Subject,
    hub_assistant_id: Uuid,
    input: HubReviewInput,
) -> Result<HubReviewRecord, Report> {
    ensure_enabled(config)?;
    let comment = validate_review_input(&input)?;
    let current_version =
        get_published_current_version(conn, config, subject, hub_assistant_id).await?;
    let reviewer_user_id = user_uuid(subject)?;
    let now = Utc::now().into();

    let review = if let Some(existing) = AssistantHubReviews::find()
        .filter(
            Condition::all()
                .add(assistant_hub_reviews::Column::AssistantHubAssistantId.eq(hub_assistant_id))
                .add(assistant_hub_reviews::Column::ReviewerUserId.eq(reviewer_user_id)),
        )
        .one(conn)
        .await?
    {
        let mut active = existing.into_active_model();
        active.assistant_hub_assistant_version_id = Set(current_version.version.id);
        active.score = Set(input.score);
        active.comment = Set(comment);
        active.update(conn).await?
    } else {
        let active = assistant_hub_reviews::ActiveModel {
            id: Set(Uuid::new_v4()),
            assistant_hub_assistant_id: Set(hub_assistant_id),
            assistant_hub_assistant_version_id: Set(current_version.version.id),
            reviewer_user_id: Set(reviewer_user_id),
            score: Set(input.score),
            comment: Set(comment),
            created_at: Set(now),
            updated_at: Set(now),
        };
        AssistantHubReviews::insert(active)
            .exec_with_returning(conn)
            .await?
    };

    review_record(conn, review).await
}

pub async fn list_visible_reviews(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    subject: &Subject,
    hub_assistant_id: Uuid,
) -> Result<Vec<HubReviewRecord>, Report> {
    ensure_enabled(config)?;
    let user_id = user_uuid(subject)?;
    let hub_assistant = AssistantHubAssistants::find_by_id(hub_assistant_id)
        .one(conn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;
    let is_creator = hub_assistant.owner_user_id == user_id;

    if !is_creator {
        get_published_current_version(conn, config, subject, hub_assistant_id).await?;
    }

    let mut condition = Condition::all()
        .add(assistant_hub_reviews::Column::AssistantHubAssistantId.eq(hub_assistant_id));

    if !is_creator {
        condition = condition.add(assistant_hub_reviews::Column::ReviewerUserId.eq(user_id));
    }

    let reviews = AssistantHubReviews::find()
        .filter(condition)
        .order_by_desc(assistant_hub_reviews::Column::UpdatedAt)
        .all(conn)
        .await?;
    let mut records = Vec::with_capacity(reviews.len());

    for review in reviews {
        records.push(review_record(conn, review).await?);
    }

    Ok(records)
}

pub async fn list_published_current_versions(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    subject: &Subject,
) -> Result<Vec<HubVersionRecord>, Report> {
    ensure_enabled(config)?;
    let user_id = user_uuid(subject)?;
    let grants = share_grant::get_resources_shared_with_subject_and_groups(
        conn,
        subject.user_id(),
        subject.organization_user_id(),
        "assistant",
        subject.organization_group_ids(),
    )
    .await?;
    let shared_assistant_ids: Vec<Uuid> = grants
        .iter()
        .filter_map(|grant| Uuid::parse_str(&grant.resource_id).ok())
        .collect();

    let mut condition = Condition::all()
        .add(assistant_hub_assistant_versions::Column::Status.eq(STATUS_REVIEW_ACCEPTED))
        .add(assistant_hub_assistant_versions::Column::IsPublished.eq(true))
        .add(assistant_hub_assistant_versions::Column::IsCurrentPublishedVersion.eq(true));

    let access_condition = Condition::any()
        .add(assistant_hub_assistant_versions::Column::AssistantId.is_in(shared_assistant_ids))
        .add(
            assistant_hub_assistant_versions::Column::AssistantHubAssistantId.in_subquery(
                AssistantHubAssistants::find()
                    .select_only()
                    .column(assistant_hub_assistants::Column::Id)
                    .filter(assistant_hub_assistants::Column::OwnerUserId.eq(user_id))
                    .into_query(),
            ),
        );
    condition = condition.add(access_condition);

    let versions = AssistantHubAssistantVersions::find()
        .filter(condition)
        .order_by_desc(assistant_hub_assistant_versions::Column::PublishedAt)
        .all(conn)
        .await?;

    let mut records = records_for_versions(conn, versions).await?;
    records.sort_by(|left, right| {
        right
            .hub_assistant
            .featured
            .cmp(&left.hub_assistant.featured)
            .then_with(|| right.version.published_at.cmp(&left.version.published_at))
    });
    Ok(records)
}

pub async fn get_published_current_version(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    subject: &Subject,
    hub_assistant_id: Uuid,
) -> Result<HubVersionRecord, Report> {
    let versions = list_published_current_versions(conn, config, subject).await?;
    versions
        .into_iter()
        .find(|record| record.hub_assistant.id == hub_assistant_id)
        .wrap_err("Assistant hub item not found or not accessible")
}

pub async fn review_version(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    groups: &[String],
    subject: &Subject,
    version_id: Uuid,
    accepted: bool,
    reviewer_review_comment: Option<String>,
) -> Result<HubVersionRecord, Report> {
    ensure_enabled(config)?;
    ensure_reviewer(config, groups)?;

    let txn = conn.begin().await?;
    let version = AssistantHubAssistantVersions::find_by_id(version_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .wrap_err("Assistant hub version not found")?;

    if version.status != STATUS_SUBMITTED {
        return Err(eyre!("Only submitted versions can be reviewed"));
    }

    let mut active = version.into_active_model();
    active.status = Set(if accepted {
        STATUS_REVIEW_ACCEPTED.to_string()
    } else {
        STATUS_REVIEW_DECLINED.to_string()
    });
    if !accepted {
        // A declined version must not remain visible as published if it was
        // previously marked for publication by another workflow.
        active.is_published = Set(false);
        active.is_current_published_version = Set(false);
        active.published_at = Set(None);
    }
    active.reviewer_review_comment = Set(reviewer_review_comment);
    active.reviewed_at = Set(Some(Utc::now().into()));
    let version = active.update(&txn).await?;
    record_event(
        &txn,
        version.assistant_hub_assistant_id,
        Some(version.id),
        if accepted { "accepted" } else { "rejected" },
        subject,
    )
    .await?;

    let record = records_for_versions(&txn, vec![version])
        .await?
        .into_iter()
        .next()
        .wrap_err("Updated assistant hub version not found")?;
    txn.commit().await?;
    Ok(record)
}

pub async fn withdraw_version(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    subject: &Subject,
    version_id: Uuid,
) -> Result<HubVersionRecord, Report> {
    ensure_enabled(config)?;
    let txn = conn.begin().await?;
    let version = AssistantHubAssistantVersions::find_by_id(version_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .wrap_err("Assistant hub version not found")?;
    let hub_assistant = AssistantHubAssistants::find_by_id(version.assistant_hub_assistant_id)
        .one(&txn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;

    if hub_assistant.owner_user_id != user_uuid(subject)? {
        return Err(eyre!(
            "Access denied: Only the creator can withdraw a submission"
        ));
    }

    if version.status != STATUS_SUBMITTED {
        return Err(eyre!("Only submitted versions can be withdrawn"));
    }

    let mut active = version.into_active_model();
    active.status = Set(STATUS_WITHDRAWN.to_string());
    active.withdrawn_at = Set(Some(Utc::now().into()));
    let version = active.update(&txn).await?;
    record_event(
        &txn,
        version.assistant_hub_assistant_id,
        Some(version.id),
        "withdrawn",
        subject,
    )
    .await?;

    let record = records_for_versions(&txn, vec![version])
        .await?
        .into_iter()
        .next()
        .wrap_err("Updated assistant hub version not found")?;
    txn.commit().await?;
    Ok(record)
}

pub async fn update_version_publication(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    config: &AssistantHubConfig,
    subject: &Subject,
    groups: &[String],
    version_id: Uuid,
    action: HubPublicationAction,
) -> Result<HubVersionRecord, Report> {
    ensure_enabled(config)?;
    let (_, hub_assistant) = AssistantHubAssistantVersions::find_by_id(version_id)
        .find_also_related(AssistantHubAssistants)
        .one(conn)
        .await?
        .wrap_err("Assistant hub version not found")?;
    let hub_assistant = hub_assistant.wrap_err("Assistant hub assistant not found")?;

    let is_reviewer = config.can_review(groups);
    if !action.is_allowed(config, false, is_reviewer) {
        let is_editor = action.is_allowed(config, true, false)
            && !editable_source_ids(policy, subject, &[hub_assistant.source_assistant_id])
                .await?
                .is_empty();
        if !is_editor {
            return Err(eyre!(
                "Access denied: User cannot perform this assistant hub action"
            ));
        }
    }

    // Serialize publication changes across versions of the same Hub assistant.
    let txn = conn.begin().await?;
    AssistantHubAssistants::find_by_id(hub_assistant.id)
        .lock(sea_orm::sea_query::LockType::NoKeyUpdate)
        .one(&txn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;
    let version = AssistantHubAssistantVersions::find_by_id(version_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .wrap_err("Assistant hub version not found")?;
    if version.status != STATUS_REVIEW_ACCEPTED {
        return Err(eyre!(
            "Only review-accepted versions can change publication state"
        ));
    }
    if matches!(action, HubPublicationAction::MakeCurrent) && !version.is_published {
        return Err(eyre!(
            "Only published review-accepted versions can be current"
        ));
    }

    let version = if action.changes_version(&version) {
        let mark_current = !matches!(action, HubPublicationAction::Unpublish);
        if mark_current {
            AssistantHubAssistantVersions::update_many()
                .col_expr(
                    assistant_hub_assistant_versions::Column::IsCurrentPublishedVersion,
                    sea_orm::sea_query::Expr::value(false),
                )
                .filter(
                    assistant_hub_assistant_versions::Column::AssistantHubAssistantId
                        .eq(hub_assistant.id),
                )
                .filter(
                    assistant_hub_assistant_versions::Column::IsCurrentPublishedVersion.eq(true),
                )
                .exec(&txn)
                .await?;
        }

        let mut active = version.into_active_model();
        active.is_current_published_version = Set(mark_current);
        match action {
            HubPublicationAction::Publish => {
                active.is_published = Set(true);
                active.published_at = Set(Some(Utc::now().into()));
            }
            HubPublicationAction::Unpublish => {
                active.is_published = Set(false);
                active.published_at = Set(None);
            }
            HubPublicationAction::MakeCurrent => {}
        }
        let event = match action {
            HubPublicationAction::Publish => "published",
            HubPublicationAction::Unpublish => "unpublished",
            HubPublicationAction::MakeCurrent => "made_current",
        };
        record_event(&txn, hub_assistant.id, Some(version_id), event, subject).await?;
        active.update(&txn).await?
    } else {
        version
    };

    let record = records_for_versions(&txn, vec![version])
        .await?
        .into_iter()
        .next()
        .wrap_err("Updated assistant hub version not found")?;
    txn.commit().await?;
    Ok(record)
}

pub async fn set_featured(
    conn: &DatabaseConnection,
    config: &AssistantHubConfig,
    groups: &[String],
    subject: &Subject,
    version_id: Uuid,
    featured: bool,
) -> Result<HubVersionRecord, Report> {
    ensure_enabled(config)?;
    ensure_reviewer(config, groups)?;

    let txn = conn.begin().await?;
    let version = AssistantHubAssistantVersions::find_by_id(version_id)
        .one(&txn)
        .await?
        .wrap_err("Assistant hub version not found")?;

    if version.status != STATUS_REVIEW_ACCEPTED {
        return Err(eyre!("Only review-accepted versions can be featured"));
    }

    let hub_assistant = AssistantHubAssistants::find_by_id(version.assistant_hub_assistant_id)
        .lock_exclusive()
        .one(&txn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;

    if hub_assistant.featured != featured {
        record_event(
            &txn,
            hub_assistant.id,
            None,
            if featured { "featured" } else { "unfeatured" },
            subject,
        )
        .await?;
        let mut active = hub_assistant.into_active_model();
        active.featured = Set(featured);
        active.update(&txn).await?;
    }

    let record = records_for_versions(&txn, vec![version])
        .await?
        .into_iter()
        .next()
        .wrap_err("Updated assistant hub version not found")?;
    txn.commit().await?;
    Ok(record)
}

pub async fn is_hub_version_assistant(
    conn: &impl ConnectionTrait,
    assistant_id: Uuid,
) -> Result<bool, Report> {
    Ok(AssistantHubAssistantVersions::find()
        .filter(assistant_hub_assistant_versions::Column::AssistantId.eq(assistant_id))
        .one(conn)
        .await?
        .is_some())
}

pub async fn hub_version_allows_generic_assistant_read(
    conn: &DatabaseConnection,
    subject: &Subject,
    assistant_id: Uuid,
) -> Result<bool, Report> {
    let Some(version) = AssistantHubAssistantVersions::find()
        .filter(assistant_hub_assistant_versions::Column::AssistantId.eq(assistant_id))
        .one(conn)
        .await?
    else {
        return Ok(true);
    };

    let hub_assistant = AssistantHubAssistants::find_by_id(version.assistant_hub_assistant_id)
        .one(conn)
        .await?
        .wrap_err("Assistant hub assistant not found")?;

    if hub_assistant.owner_user_id == user_uuid(subject)? {
        return Ok(true);
    }

    Ok(version.status == STATUS_REVIEW_ACCEPTED
        && version.is_published
        && version.is_current_published_version)
}
