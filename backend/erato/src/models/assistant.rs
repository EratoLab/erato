use crate::db::entity::prelude::*;
use crate::db::entity::{
    assistant_file_uploads, assistant_hub_assistant_versions, assistants, file_uploads,
};
use crate::models::assistant_hub;
use crate::models::file_upload;
use crate::models::share_grant;
use crate::policy::prelude::*;
use crate::services::file_storage::FileStorage;
use chrono::Utc;
use eyre::{ContextCompat, Report, WrapErr};
use sea_orm::prelude::*;
use sea_orm::{
    ColumnTrait, Condition, DatabaseConnection, EntityTrait, IntoActiveModel, JoinType,
    QueryFilter, QuerySelect, Set,
};
use serde::{Deserialize, Serialize};
use sqlx::types::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize, utoipa::ToSchema)]
pub struct AssistantStarterPrompt {
    pub name: String,
    pub prompt: String,
}

/// Serializable file information for API responses
#[derive(Debug, Clone, Serialize)]
pub struct FileInfo {
    pub id: Uuid,
    pub filename: String,
    pub external_id_ews_id: Option<String>,
    pub outlook_provenance: Option<serde_json::Value>,
    pub file_storage_provider_id: String,
    pub file_storage_path: String,
    pub file_contents_unavailable_missing_permissions: bool,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
}

impl From<file_uploads::Model> for FileInfo {
    fn from(file: file_uploads::Model) -> Self {
        Self {
            id: file.id,
            filename: file.filename,
            external_id_ews_id: file.external_id_ews_id,
            outlook_provenance: file.outlook_provenance,
            file_storage_provider_id: file.file_storage_provider_id,
            file_storage_path: file.file_storage_path,
            file_contents_unavailable_missing_permissions: false,
            created_at: file.created_at,
            updated_at: file.updated_at,
        }
    }
}

/// Information about an assistant, including associated files
#[derive(Debug, Clone, Serialize)]
pub struct AssistantWithFiles {
    pub id: Uuid,
    pub owner_user_id: Uuid,
    pub name: String,
    pub description: Option<String>,
    pub welcome_message: Option<String>,
    pub starter_prompts: serde_json::Value,
    pub prompt: String,
    pub mcp_server_ids: Option<Vec<String>>,
    pub facet_ids: Option<Vec<String>>,
    pub default_chat_provider: Option<String>,
    pub enforce_facet_settings: bool,
    pub archived_at: Option<DateTimeWithTimeZone>,
    pub created_at: DateTimeWithTimeZone,
    pub updated_at: DateTimeWithTimeZone,
    pub files: Vec<FileInfo>,
}

/// Display names for a set of assistants in one query, keyed by id. Ids that
/// no longer resolve are simply absent from the map. Deliberately without a
/// per-assistant access check: callers use this to label references the
/// requester already legitimately holds (their own persisted mentions, their
/// chat's assistant), mirroring how recent-chat listings resolve
/// `assistant_name`. Do not reach for this where the id itself is untrusted.
pub async fn get_assistant_names_by_ids(
    conn: &DatabaseConnection,
    assistant_ids: &[Uuid],
) -> Result<std::collections::HashMap<Uuid, String>, Report> {
    if assistant_ids.is_empty() {
        return Ok(std::collections::HashMap::new());
    }
    Ok(Assistants::find()
        .filter(assistants::Column::Id.is_in(assistant_ids.iter().copied()))
        .all(conn)
        .await
        .wrap_err("Failed to resolve assistant names")?
        .into_iter()
        .map(|assistant| (assistant.id, assistant.name))
        .collect())
}

/// Dedupes while collapsing an empty list to `None`. Generation-time filters
/// treat `None` as "no restriction" but an empty list as "restrict to
/// nothing", so storing `Some([])` would brick the assistant; clients clear a
/// restriction by sending `[]`, which must land as `None`.
fn normalize_assistant_id_list(ids: Option<Vec<String>>) -> Option<Vec<String>> {
    let ids = ids?;
    let mut deduped = Vec::new();

    for id in ids {
        if !deduped.contains(&id) {
            deduped.push(id);
        }
    }

    (!deduped.is_empty()).then_some(deduped)
}

/// Create a new assistant
#[allow(clippy::too_many_arguments)]
pub async fn create_assistant(
    conn: &DatabaseConnection,
    _policy: &PolicyEngine,
    subject: &Subject,
    name: String,
    description: Option<String>,
    prompt: String,
    mcp_server_ids: Option<Vec<String>>,
    facet_ids: Option<Vec<String>>,
    default_chat_provider: Option<String>,
    enforce_facet_settings: bool,
    welcome_message: Option<String>,
    starter_prompts: Option<Vec<AssistantStarterPrompt>>,
) -> Result<assistants::Model, Report> {
    // Get the user ID from subject (subject contains the user UUID)
    let user_id_str = subject.user_id();
    let user_uuid = Uuid::parse_str(user_id_str).wrap_err("Invalid user ID format")?;
    let user = Users::find_by_id(user_uuid)
        .one(conn)
        .await?
        .wrap_err("User not found")?;

    // Create the assistant record
    let new_assistant = assistants::ActiveModel {
        id: Set(Uuid::new_v4()),
        owner_user_id: Set(user.id),
        name: Set(name),
        description: Set(description),
        welcome_message: Set(welcome_message.filter(|s| !s.trim().is_empty())),
        starter_prompts: Set(serde_json::to_value(starter_prompts.unwrap_or_default())?),
        prompt: Set(prompt),
        mcp_server_ids: Set(normalize_assistant_id_list(mcp_server_ids)),
        facet_ids: Set(normalize_assistant_id_list(facet_ids)),
        default_chat_provider: Set(default_chat_provider),
        enforce_facet_settings: Set(enforce_facet_settings),
        archived_at: Set(None),
        created_at: Set(Utc::now().into()),
        updated_at: Set(Utc::now().into()),
    };

    let created_assistant = Assistants::insert(new_assistant)
        .exec_with_returning(conn)
        .await?;

    Ok(created_assistant)
}

/// Get all assistants available to the user (owner's assistants + shared assistants)
///
/// The `sharing_relation` parameter filters the results:
/// - `"all"` (default): Returns all assistants (owned + shared)
/// - `"owned_by_user"`: Returns only assistants owned by the user
/// - `"shared_with_user"`: Returns only assistants shared with the user (not owned)
pub async fn get_user_assistants(
    conn: &DatabaseConnection,
    _policy: &PolicyEngine,
    subject: &Subject,
    sharing_relation: &str,
    include_archived: bool,
) -> Result<Vec<assistants::Model>, Report> {
    Ok(
        list_user_assistants(conn, subject, sharing_relation, include_archived, false)
            .await?
            .0,
    )
}

/// Return the visible rows and the IDs of immutable published versions among them.
pub async fn list_user_assistants(
    conn: &DatabaseConnection,
    subject: &Subject,
    sharing_relation: &str,
    include_archived: bool,
    include_shared_publications: bool,
) -> Result<(Vec<assistants::Model>, std::collections::HashSet<Uuid>), Report> {
    // Get the user ID from subject (subject contains the user UUID)
    let user_id_str = subject.user_id();
    let user_uuid = Uuid::parse_str(user_id_str).wrap_err("Invalid user ID format")?;
    let user = Users::find_by_id(user_uuid)
        .one(conn)
        .await?
        .wrap_err("User not found")?;

    // Query assistants owned by the user (if needed by filter)
    let owned_assistants = if sharing_relation == "owned_by_user" || sharing_relation == "all" {
        let mut condition = Condition::all().add(assistants::Column::OwnerUserId.eq(user.id));
        if !include_archived {
            condition = condition.add(assistants::Column::ArchivedAt.is_null());
        }

        Assistants::find().filter(condition).all(conn).await?
    } else {
        vec![]
    };

    // Get assistants shared with the user via share_grants (if needed by filter)
    let shared_assistants = if sharing_relation == "shared_with_user" || sharing_relation == "all" {
        let shared_assistant_ids = share_grant::shared_assistant_ids(conn, subject).await?;

        // Query shared assistants, including archived ones only when explicitly requested.
        if !shared_assistant_ids.is_empty() {
            let mut condition =
                Condition::all().add(assistants::Column::Id.is_in(shared_assistant_ids));
            if !include_archived {
                condition = condition.add(assistants::Column::ArchivedAt.is_null());
            }

            Assistants::find().filter(condition).all(conn).await?
        } else {
            vec![]
        }
    } else {
        vec![]
    };

    // Combine based on filter
    let mut all_assistants = match sharing_relation {
        "owned_by_user" => owned_assistants,
        "shared_with_user" => {
            // Filter out assistants that are owned by the user
            shared_assistants
                .into_iter()
                .filter(|a| a.owner_user_id != user.id)
                .collect()
        }
        "all" => {
            // Combine owned and shared assistants, removing duplicates
            let mut combined = owned_assistants;
            for shared_assistant in shared_assistants {
                // Only add if not already in the list (in case user owns an assistant that was also shared with them)
                if !combined.iter().any(|a| a.id == shared_assistant.id) {
                    combined.push(shared_assistant);
                }
            }
            combined
        }
        _ => {
            // Default case: same as "all"
            let mut combined = owned_assistants;
            for shared_assistant in shared_assistants {
                if !combined.iter().any(|a| a.id == shared_assistant.id) {
                    combined.push(shared_assistant);
                }
            }
            combined
        }
    };

    use assistant_hub_assistant_versions::Column as Version;
    let versions: Vec<(Uuid, bool, bool, String)> = AssistantHubAssistantVersions::find()
        .select_only()
        .columns([
            Version::AssistantId,
            Version::IsPublished,
            Version::IsCurrentPublishedVersion,
            Version::Status,
        ])
        .filter(Version::AssistantId.is_in(all_assistants.iter().map(|assistant| assistant.id)))
        .into_tuple()
        .all(conn)
        .await?;
    let mut hidden_versions = std::collections::HashSet::new();
    let mut publications = std::collections::HashSet::new();
    for (id, published, current, status) in versions {
        if include_shared_publications
            && sharing_relation == "shared_with_user"
            && published
            && current
            && status == assistant_hub::STATUS_REVIEW_ACCEPTED
        {
            publications.insert(id);
        } else {
            hidden_versions.insert(id);
        }
    }
    all_assistants.retain(|assistant| {
        !hidden_versions.contains(&assistant.id)
            && (!publications.contains(&assistant.id) || assistant.archived_at.is_none())
    });

    // Sort by updated_at desc
    all_assistants.sort_by_key(|assistant| std::cmp::Reverse(assistant.updated_at));

    Ok((all_assistants, publications))
}

/// Internal function to get an assistant by ID with optional archived filter
///
/// This allows retrieving archived assistants for internal operations like
/// continuing chats that were created with an assistant that's now archived.
async fn get_assistant_by_id_internal(
    conn: &DatabaseConnection,
    subject: &Subject,
    assistant_id: Uuid,
    allow_archived: bool,
) -> Result<assistants::Model, Report> {
    // Build query
    let mut query = Assistants::find_by_id(assistant_id);

    // Only filter out archived assistants if not allowed
    if !allow_archived {
        query = query.filter(assistants::Column::ArchivedAt.is_null());
    }

    let assistant = query.one(conn).await?.wrap_err(if allow_archived {
        "Assistant not found"
    } else {
        "Assistant not found or archived"
    })?;

    // Get the user ID from subject (subject contains the user UUID)
    let user_id_str = subject.user_id();
    let user_uuid = Uuid::parse_str(user_id_str).wrap_err("Invalid user ID format")?;
    let user = Users::find_by_id(user_uuid)
        .one(conn)
        .await?
        .wrap_err("User not found")?;

    // Check if the user is the owner of the assistant
    if assistant.owner_user_id == user.id {
        if assistant_hub::hub_version_allows_generic_assistant_read(conn, subject, assistant_id)
            .await?
        {
            return Ok(assistant);
        }

        return Err(eyre::eyre!(
            "Access denied: Assistant hub version is not available through the generic assistant API"
        ));
    }

    // If not the owner, check if the assistant is shared with the user (including organization group grants)
    let has_viewer_access = share_grant::shared_assistant_ids(conn, subject)
        .await?
        .contains(&assistant_id);

    if has_viewer_access
        && assistant_hub::hub_version_allows_generic_assistant_read(conn, subject, assistant_id)
            .await?
    {
        return Ok(assistant);
    }

    Err(eyre::eyre!(
        "Access denied: User is not the owner of this assistant and it has not been shared with them"
    ))
}

/// Read just the identity and public catalog text needed for discovery. Passing a
/// target id applies exactly the same visibility predicate to a dispatch.
pub(crate) async fn delegable_catalog(
    db: &DatabaseConnection,
    subject: &Subject,
    hub_enabled: bool,
    bound: Option<Uuid>,
    target: Option<Uuid>,
) -> Result<Vec<crate::services::delegation::DelegationTarget>, Report> {
    use assistant_hub_assistant_versions::Column as Version;
    use assistants::Column as Assistant;
    use sea_orm::QueryTrait;

    let shared = share_grant::shared_assistant_ids(db, subject).await?;
    let versions = AssistantHubAssistantVersions::find()
        .select_only()
        .column(Version::AssistantId);
    let mut eligible =
        Condition::any().add(Assistant::Id.not_in_subquery(versions.clone().into_query()));
    if hub_enabled {
        eligible = eligible.add(
            Assistant::Id.in_subquery(
                versions
                    .filter(Version::Status.eq(assistant_hub::STATUS_REVIEW_ACCEPTED))
                    .filter(Version::IsPublished.eq(true))
                    .filter(Version::IsCurrentPublishedVersion.eq(true))
                    .into_query(),
            ),
        );
    }
    let mut query = Assistants::find()
        .select_only()
        .columns([Assistant::Id, Assistant::Name, Assistant::Description])
        .filter(Assistant::ArchivedAt.is_null())
        .filter(
            Condition::any()
                .add(Assistant::OwnerUserId.eq(Uuid::parse_str(subject.user_id())?))
                .add(Assistant::Id.is_in(shared)),
        )
        .filter(eligible);
    if let Some(bound) = bound {
        query = query.filter(Assistant::Id.ne(bound));
    }
    if let Some(target) = target {
        query = query.filter(Assistant::Id.eq(target));
    }
    Ok(query.into_model().all(db).await?)
}

/// Get an assistant by ID (user must be the owner or have viewer/editor access)
///
/// This function excludes archived assistants. For user-facing API endpoints only.
/// For internal operations that need to access archived assistants (e.g., continuing
/// a chat with an archived assistant), use get_assistant_by_id_internal.
pub async fn get_assistant_by_id(
    conn: &DatabaseConnection,
    _policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
) -> Result<assistants::Model, Report> {
    get_assistant_by_id_internal(conn, subject, assistant_id, false).await
}

/// Get an assistant by ID for modification operations.
///
/// Updates allow editor grants when requested; destructive operations remain owner-only.
async fn get_assistant_by_id_for_modification(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
    allow_archived: bool,
    allow_shared_edit: bool,
) -> Result<assistants::Model, Report> {
    let assistant = policy
        .load_assistant_model(conn, assistant_id)
        .await?
        .filter(|assistant| allow_archived || assistant.archived_at.is_none())
        .wrap_err(if allow_archived {
            "Assistant not found"
        } else {
            "Assistant not found or archived"
        })?;

    if assistant_hub::is_hub_version_assistant(conn, assistant_id).await? {
        return Err(eyre::eyre!(
            "Access denied: Assistant hub version assistants are immutable"
        ));
    }

    // Get the user ID from subject (subject contains the user UUID)
    let user_id_str = subject.user_id();
    let user_uuid = Uuid::parse_str(user_id_str).wrap_err("Invalid user ID format")?;
    let user = Users::find_by_id(user_uuid)
        .one(conn)
        .await?
        .wrap_err("User not found")?;

    if assistant.owner_user_id == user.id {
        return Ok(assistant);
    }

    if allow_shared_edit {
        let (subject_kind, subject_id) = subject.clone().into_parts();
        policy
            .authorize_with_context(
                subject_kind,
                &subject_id,
                ResourceKind::Assistant,
                &ResourceId(assistant_id.to_string()),
                Action::Update,
                subject.organization_user_id(),
                subject.organization_group_ids(),
                &[],
            )
            .await
            .wrap_err("Access denied: User cannot edit this assistant")?;
        return Ok(assistant);
    }

    Err(eyre::eyre!(
        "Access denied: Only the owner can modify this assistant"
    ))
}

/// Returns whether the subject can edit an assistant according to policy.
pub async fn can_subject_edit_assistant(
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
) -> bool {
    let (subject_kind, subject_id) = subject.clone().into_parts();
    policy
        .authorize_with_context(
            subject_kind,
            &subject_id,
            ResourceKind::Assistant,
            &ResourceId(assistant_id.to_string()),
            Action::Update,
            subject.organization_user_id(),
            subject.organization_group_ids(),
            &[],
        )
        .await
        .is_ok()
}

/// Get an assistant with its associated files
///
/// The `allow_archived` parameter controls whether archived assistants can be retrieved:
/// - `true`: For internal operations (e.g., loading assistant config for existing chats)
/// - `false`: For user-facing features (e.g., frequent assistants list)
pub async fn get_assistant_with_files(
    conn: &DatabaseConnection,
    _policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
    allow_archived: bool,
) -> Result<AssistantWithFiles, Report> {
    // Get the assistant (includes ownership check)
    let assistant =
        get_assistant_by_id_internal(conn, subject, assistant_id, allow_archived).await?;

    // Get associated files through the join table
    let files = FileUploads::find()
        .join(
            JoinType::InnerJoin,
            file_uploads::Relation::AssistantFileUploads.def(),
        )
        .filter(assistant_file_uploads::Column::AssistantId.eq(assistant_id))
        .all(conn)
        .await?;

    Ok(AssistantWithFiles {
        id: assistant.id,
        owner_user_id: assistant.owner_user_id,
        name: assistant.name,
        description: assistant.description,
        welcome_message: assistant.welcome_message,
        starter_prompts: assistant.starter_prompts,
        prompt: assistant.prompt,
        mcp_server_ids: assistant.mcp_server_ids,
        facet_ids: assistant.facet_ids,
        default_chat_provider: assistant.default_chat_provider,
        enforce_facet_settings: assistant.enforce_facet_settings,
        archived_at: assistant.archived_at,
        created_at: assistant.created_at,
        updated_at: assistant.updated_at,
        files: files.into_iter().map(FileInfo::from).collect(),
    })
}

/// Update an existing assistant
#[allow(clippy::too_many_arguments)]
pub async fn update_assistant(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
    name: Option<String>,
    description: Option<Option<String>>,
    prompt: Option<String>,
    mcp_server_ids: Option<Option<Vec<String>>>,
    facet_ids: Option<Option<Vec<String>>>,
    default_chat_provider: Option<Option<String>>,
    enforce_facet_settings: Option<bool>,
    welcome_message: Option<String>,
    starter_prompts: Option<Vec<AssistantStarterPrompt>>,
) -> Result<assistants::Model, Report> {
    // Get the assistant (owners and editor grants can update)
    let assistant =
        get_assistant_by_id_for_modification(conn, policy, subject, assistant_id, false, true)
            .await?;

    // Update the assistant record
    let mut active_assistant = assistant.into_active_model();

    if let Some(message) = welcome_message {
        active_assistant.welcome_message = Set((!message.trim().is_empty()).then_some(message));
    }
    if let Some(prompts) = starter_prompts {
        active_assistant.starter_prompts = Set(serde_json::to_value(prompts)?);
    }
    if let Some(new_name) = name {
        active_assistant.name = Set(new_name);
    }

    if let Some(new_description) = description {
        active_assistant.description = Set(new_description);
    }

    if let Some(new_prompt) = prompt {
        active_assistant.prompt = Set(new_prompt);
    }

    if let Some(new_mcp_server_ids) = mcp_server_ids {
        active_assistant.mcp_server_ids = Set(normalize_assistant_id_list(new_mcp_server_ids));
    }

    if let Some(new_facet_ids) = facet_ids {
        active_assistant.facet_ids = Set(normalize_assistant_id_list(new_facet_ids));
    }

    if let Some(new_default_chat_provider) = default_chat_provider {
        active_assistant.default_chat_provider = Set(new_default_chat_provider);
    }

    if let Some(new_enforce_facet_settings) = enforce_facet_settings {
        active_assistant.enforce_facet_settings = Set(new_enforce_facet_settings);
    }

    active_assistant.updated_at = Set(Utc::now().into());

    let updated_assistant = active_assistant.update(conn).await?;

    Ok(updated_assistant)
}

/// Archive an assistant (soft delete)
pub async fn archive_assistant(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
) -> Result<assistants::Model, Report> {
    // Get the assistant (only owners can archive)
    let assistant =
        get_assistant_by_id_for_modification(conn, policy, subject, assistant_id, false, false)
            .await?;

    // Archive the assistant
    let mut active_assistant = assistant.into_active_model();
    active_assistant.archived_at = Set(Some(Utc::now().into()));
    active_assistant.updated_at = Set(Utc::now().into());

    let archived_assistant = active_assistant.update(conn).await?;

    Ok(archived_assistant)
}

/// Associate a file upload with an assistant
pub async fn add_file_to_assistant(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
    file_upload_id: Uuid,
) -> Result<(), Report> {
    let _ = policy; // Unused but kept for API consistency
    // Get the assistant (includes ownership check - viewers cannot add files)
    let _assistant =
        get_assistant_by_id_for_modification(conn, policy, subject, assistant_id, false, false)
            .await?;

    // Verify the file upload exists
    let _file_upload = file_upload::get_file_upload_by_id(conn, policy, subject, &file_upload_id)
        .await
        .wrap_err("File upload not found or access denied")?;

    // Create the association in the join table
    let new_assistant_file_upload = assistant_file_uploads::ActiveModel {
        assistant_id: Set(assistant_id),
        file_upload_id: Set(file_upload_id),
        created_at: Set(Utc::now().into()),
        updated_at: Set(Utc::now().into()),
    };

    assistant_file_uploads::Entity::insert(new_assistant_file_upload)
        .exec(conn)
        .await?;

    Ok(())
}

/// Remove a file association from an assistant
pub async fn remove_file_from_assistant(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
    file_upload_id: Uuid,
) -> Result<(), Report> {
    let _ = policy; // Unused but kept for API consistency
    // Get the assistant (includes ownership check - viewers cannot remove files)
    let _assistant =
        get_assistant_by_id_for_modification(conn, policy, subject, assistant_id, false, false)
            .await?;

    // Remove the association from the join table
    assistant_file_uploads::Entity::delete_many()
        .filter(
            Condition::all()
                .add(assistant_file_uploads::Column::AssistantId.eq(assistant_id))
                .add(assistant_file_uploads::Column::FileUploadId.eq(file_upload_id)),
        )
        .exec(conn)
        .await?;

    Ok(())
}

/// Create a file upload record directly (not associated with chat)
#[allow(clippy::too_many_arguments)]
pub async fn create_standalone_file_upload(
    conn: &DatabaseConnection,
    _policy: &PolicyEngine,
    subject: &Subject,
    filename: String,
    file_storage_provider_id: String,
    file_storage_path: String,
    external_id_ews_id: Option<String>,
    outlook_provenance: Option<serde_json::Value>,
) -> Result<file_uploads::Model, Report> {
    let owner_user_id = subject.user_id().to_string();

    // Create the file upload record (independent of chat)
    let new_file_upload = file_uploads::ActiveModel {
        id: Set(Uuid::new_v4()),
        owner_user_id: Set(owner_user_id),
        filename: Set(filename),
        file_storage_provider_id: Set(file_storage_provider_id),
        file_storage_path: Set(file_storage_path),
        audio_transcription: Set(None),
        audio_synthesis: Set(None),
        extraction_attempts: Set(None),
        external_id_ews_id: Set(external_id_ews_id),
        outlook_provenance: Set(outlook_provenance),
        created_at: Set(Utc::now().into()),
        updated_at: Set(Utc::now().into()),
    };

    let created_file_upload = file_uploads::Entity::insert(new_file_upload)
        .exec_with_returning(conn)
        .await?;

    Ok(created_file_upload)
}

/// Upload a file and associate it with an assistant
#[allow(clippy::too_many_arguments)]
pub async fn upload_file_to_assistant(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    assistant_id: Uuid,
    filename: String,
    file_storage_provider_id: String,
    file_storage_path: String,
    _file_storage_providers: &std::collections::HashMap<String, FileStorage>,
) -> Result<file_uploads::Model, Report> {
    // Get the assistant (includes ownership check - viewers cannot upload files)
    let _assistant =
        get_assistant_by_id_for_modification(conn, policy, subject, assistant_id, false, false)
            .await?;

    // Create the file upload record (independent of chat)
    let file_upload = create_standalone_file_upload(
        conn,
        policy,
        subject,
        filename,
        file_storage_provider_id,
        file_storage_path,
        None,
        None,
    )
    .await;

    // Associate the file with the assistant
    if let Ok(upload) = file_upload {
        add_file_to_assistant(conn, policy, subject, assistant_id, upload.id).await?;
        Ok(upload)
    } else {
        file_upload
    }
}
