use crate::db::entity::messages;
use crate::db::entity_ext::chats;
use crate::db::entity_ext::prelude::*;
use crate::metrics_constants::{
    POSTGRES_QUERY_ARCHIVE_DELEGATED_DESCENDANTS, POSTGRES_QUERY_ARCHIVE_STALE_DELEGATED_RUNS,
    POSTGRES_QUERY_CHAT_GENERATION_IS_RUNNING, POSTGRES_QUERY_COUNT_BACKGROUND_DELEGATED_RUNS,
    POSTGRES_QUERY_COUNT_RECENT_CHATS, POSTGRES_QUERY_DELEGATED_RUN_OUTCOME,
    POSTGRES_QUERY_DELEGATION_RETRY_IN_FLIGHT, POSTGRES_QUERY_FREQUENT_ASSISTANTS,
    POSTGRES_QUERY_LIST_GENERATING_CHATS, POSTGRES_QUERY_LIST_RECENT_CHATS,
    POSTGRES_QUERY_MARK_RUN_ADOPTED, POSTGRES_QUERY_REDELIVER_BRANCHED_RESULTS,
};
use crate::models::message::{GenerationParameters, ProvenanceRunMode};
use crate::models::pagination;
use crate::policy::prelude::*;
use crate::query_metrics::named_statement_from_sql_and_values;
use erato_config::config::{TaskPersona, TaskScheduling};
use eyre::{Report, eyre};
use sea_orm::TransactionTrait;
use sea_orm::prelude::*;
use sea_orm::{
    ActiveValue, ColumnTrait, DatabaseConnection, EntityTrait, FromQueryResult, QueryFilter,
    QueryOrder, QuerySelect,
};
use serde::{Deserialize, Serialize};
use sqlx::types::chrono::Utc;
use tracing::instrument;
use utoipa::ToSchema;

/// Everything the `chats.assistant_configuration` column carries, split into
/// three independent concerns: the assistant binding (a generated column and a
/// foreign key read it), the provenance envelope (SQL reads it via
/// `#>> '{provenance,...}'`) and the task spec (Rust-only, never read by SQL).
///
/// Row-state invariant: a chat with no assistant stores the column as SQL NULL
/// or an envelope whose `assistant_id` key is absent - never the empty object
/// `{}` and never an explicit `null` - so the generated `assistant_id` column
/// stays NULL and its foreign key is not evaluated.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(from = "StoredChatConfiguration")]
pub struct ChatConfiguration {
    /// The assistant this chat is bound to, when it is bound to one. A task
    /// child dispatched on the bare model has none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub assistant_id: Option<Uuid>,
    /// How this chat came to exist relative to another chat, when it was
    /// spawned from one (delegation, handoff). Absent for chats the user
    /// started directly.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provenance: Option<ChatProvenance>,
    /// What a delegated run was asked to do. Rust-only: no SQL statement reads
    /// inside it, so it is free to grow without touching a generated column.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<TaskSpec>,
}

/// The on-disk shape as it is read back. Deserializing `ChatConfiguration`
/// goes through this so rows written before the task spec existed - which
/// carried the brief inside the provenance envelope - are lifted at the single
/// parse point rather than at each of the readers.
#[derive(Debug, Deserialize)]
pub struct StoredChatConfiguration {
    #[serde(default)]
    assistant_id: Option<Uuid>,
    #[serde(default)]
    provenance: Option<ChatProvenance>,
    #[serde(default)]
    task: Option<TaskSpec>,
}

impl From<StoredChatConfiguration> for ChatConfiguration {
    fn from(stored: StoredChatConfiguration) -> Self {
        let StoredChatConfiguration {
            assistant_id,
            mut provenance,
            task,
        } = stored;

        // Lift the legacy brief out of the provenance envelope. A row that
        // already carries a `task` wins; the legacy keys are dropped either
        // way, because `ChatProvenance` never serializes them again.
        let legacy = provenance.as_mut().map(|provenance| {
            (
                provenance.legacy_expected_output.take(),
                provenance.legacy_constraints.take(),
            )
        });
        let task = task.or_else(|| match legacy {
            Some((expected_output, constraints))
                if expected_output.is_some() || constraints.is_some() =>
            {
                Some(TaskSpec {
                    expected_output,
                    constraints,
                    ..TaskSpec::default()
                })
            }
            _ => None,
        });

        Self {
            assistant_id,
            provenance,
            task,
        }
    }
}

/// What a delegated run was asked to do. Written once at dispatch and read
/// every turn to render the run's preamble.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskSpec {
    /// The result shape the origin model asked for. Also durable in that
    /// model's tool-call input, but that copy lives in a chat this one cannot
    /// read and which may be deleted independently, so a run keeps its own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_output: Option<String>,
    /// The limits the delegate must work within. Same reasoning as
    /// `expected_output`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub constraints: Option<String>,
    /// Facets composed into the run. These live here rather than in the
    /// provenance envelope because nothing in SQL reads them.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub facet_ids: Vec<String>,
    /// The MCP allowlist of the turn that planned the run, `None` meaning
    /// unrestricted. Every turn of the run is offered only MCP tools that
    /// both this list and its own facets allow, so a task child never
    /// reaches further than the turn that planned it. Set only on task runs
    /// (`DelegateRoute::Task`): a mention run stores `None` and runs with the
    /// mentioned assistant's own tools.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_mcp_allowlist: Option<Vec<String>>,
    /// The MCP servers the planning turn's assistant was restricted to,
    /// `None` meaning unrestricted. Kept on the run because a `bare` child
    /// has no assistant of its own to carry the restriction. Task runs only,
    /// like `parent_mcp_allowlist`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_mcp_server_ids: Option<Vec<String>>,
    /// Server-executed (MCP) tool calls this run may make, resolved from the
    /// config and the planning facets when it was launched. Resolved at
    /// launch rather than read live: the run must be bounded by what was
    /// agreed when it started, not by whatever the config says later.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_server_tool_calls_per_task: Option<u32>,
    /// Client-executed tool calls this run may make. Independent of the
    /// server budget: neither constrains the other and they are never summed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_client_tool_calls_per_task: Option<u32>,
    /// Whether the run speaks as the origin chat's assistant or the bare model.
    #[serde(default)]
    pub persona: TaskPersona,
    /// The model the run was launched on. Resolved once at launch so later
    /// turns, an adoption and a retry keep it rather than falling back to
    /// whatever default applies by then. Absent on runs launched before the
    /// model was recorded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<TaskModel>,
    /// How a completed async result re-enters the origin chat.
    #[serde(default)]
    pub scheduling: TaskScheduling,
    /// Which offer route produced this run. The discriminator every consumer
    /// branches on, rather than inferring the route from a null assistant.
    #[serde(default)]
    pub route: DelegateRoute,
    /// The origin `delegate_task` / `delegate_to_assistant` call this run
    /// answers. Persisted at launch because the delivery path, the backstop
    /// sweep and a retry all need it, and the sweep runs on runs whose own
    /// tail never got to write anything.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_tool_call_id: Option<String>,
    /// The client tools this run may call on its parent's executor, written
    /// once at launch. The only way a delegated run is ever offered a client
    /// tool, and never written for a retry or a mention run.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_grant: Option<ClientToolGrant>,
    /// Set on a client task, whether or not it got a grant, so its result can
    /// say how it ran and why it had no client tools.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_task: Option<ClientTaskNote>,
}

/// A server-asserted grant: the tools a client task may call on the executor
/// that served the turn which planned it, for as long as that turn owns the
/// client context. Calls are live unless their tool is in `durable_tools`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ClientToolGrant {
    /// Qualified (`namespace/name`) names.
    pub tools: Vec<String>,
    /// The qualified names among `tools` whose calls wait durably for a
    /// client. Absent on every grant written before the slow path.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub durable_tools: Vec<String>,
    pub binding: crate::services::client_operations::ExecutorBinding,
    pub owner_chat_id: Uuid,
    /// The parent's assistant row; the grant holds while its generation runs.
    pub owner_message_id: Uuid,
    /// Opaque client context version from the owner turn's action-facet
    /// arguments, written into each call's input in place of the model's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_ref: Option<String>,
    /// The page that launched the task said the app behind `binding` runs in
    /// strict mode. Kept beside the binding, never in it: claims compare the
    /// binding as a whole. Absent on grants written before ERMAIN-1155.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub strict_mode: bool,
    /// The conditional-section keys true for the owner turn's request: the
    /// task is offered the granted tools as that turn's pane saw them.
    /// Absent when none were true and on grants written before sections.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub section_keys: Vec<String>,
}

/// What a client task's result reports about its client side.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ClientTaskNote {
    pub host_context: erato_config::config::ClientToolHostContext,
    /// Set when the run mode the model asked for was changed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_mode: Option<String>,
    /// Why the task got no client tools, when it got none.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable: Option<String>,
}

/// The chat provider a delegated run runs on.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct TaskModel {
    pub chat_provider_id: String,
    /// The model the run was set up for but the user may not use;
    /// `chat_provider_id` is then the model it fell back to.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unavailable_chat_provider_id: Option<String>,
}

/// The offer route a delegated run came from.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum DelegateRoute {
    /// A user @-mentioned an assistant and the model delegated to it.
    #[default]
    Assistant,
    /// The model planned the sub-task itself.
    Task,
}

/// The relationship kind between a spawned chat and its origin chat.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChatProvenanceKind {
    HandoffBranch,
    HandoffMove,
    Delegation,
}

/// Provenance envelope stored inside `assistant_configuration` for chats
/// spawned from another chat. One envelope serves every kind; the ids are
/// plain values, never foreign keys — the origin chat may be deleted
/// independently and dangling ids are tolerated.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ChatProvenance {
    pub kind: ChatProvenanceKind,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_chat_id: Option<Uuid>,
    /// The message in the origin chat this chat was spawned from (for
    /// delegation: the turn's user message the tool call belongs to).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_message_id: Option<Uuid>,
    /// The assistant bound to the origin chat at spawn time, if any.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub origin_assistant_id: Option<Uuid>,
    /// Delegation only, awaited runs only: the origin's assistant row whose
    /// approval part carries this run's parked request. The link exists so a
    /// decision taken on this chat's own card can be refused while the origin
    /// still owns the question — without it the same approval could be
    /// answered twice, once on each surface.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_message_id: Option<Uuid>,
    /// History before this instant belongs to a different assistant context:
    /// when the replay anchor predates it, prompt composition re-injects the
    /// current assistant's head and strips the replayed system plane.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rebase_cutoff: Option<DateTimeWithTimeZone>,
    /// Spawn depth relative to a user-started chat (which has depth 0).
    #[serde(default)]
    pub depth: u32,
    /// When the owner first wrote into the chat themselves. A run they took
    /// over is more than the artifact of the dispatch that created it, so the
    /// automatic retention pass leaves it alone from then on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub adopted_at: Option<DateTimeWithTimeZone>,
    /// Legacy: runs written before the task spec existed stored the brief
    /// here. Read once by the lift in `StoredChatConfiguration` and never
    /// written again, so re-serializing such a row moves it into `task`.
    #[serde(rename = "expected_output", default, skip_serializing)]
    pub legacy_expected_output: Option<String>,
    /// Legacy counterpart of `legacy_expected_output`.
    #[serde(rename = "constraints", default, skip_serializing)]
    pub legacy_constraints: Option<String>,
    /// Delegation only: `Some(Background)` or `Some(Async)` for a run the
    /// origin turn did not await. A background run's result never flows back;
    /// an async run's is delivered into the origin chat as its own row later.
    /// Feeds the run's preamble wording and the accounting of concurrently
    /// running detached runs. Awaited runs store nothing, so their envelopes
    /// stay byte-identical to those written before the field existed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_mode: Option<ProvenanceRunMode>,
    /// Delegation only, `async` runs only: how this run's result is getting
    /// back to the chat it was started from.
    ///
    /// Lives in `provenance` rather than beside the task spec because SQL
    /// reads it: the backstop sweep scans for deliveries that never completed,
    /// and the listing reports whether an origin still has work in flight.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_delivery: Option<ResultDelivery>,
    /// Delegation only: the failed run this one was started to replace.
    /// Written once, at creation, on the NEW child - a retried run's own
    /// envelope is never touched, so the failure stays on the record.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub retry_of: Option<Uuid>,
}

/// Where a finished `async` task's result has got to on its way back to the
/// origin chat.
///
/// The states are a one-way ladder, and two of them are easy to misread:
/// `delivered` means the result row is in the conversation but nothing has
/// reacted to it yet, and `reacted` means a turn has. That split is what lets
/// a crash-appended row be picked up later by whatever request comes next.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct ResultDelivery {
    pub state: ResultDeliveryState,
    /// Stable id for this delivery attempt; the idempotency key that stops a
    /// re-run of the delivery path appending the same result twice.
    pub delivery_id: Uuid,
    /// The child's own assistant row carrying the answer to deliver.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub result_message_id: Option<Uuid>,
    /// Terminal status of the run being delivered, from the D-K vocabulary.
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The fencing token on the `claimed -> delivered` compare-and-set.
    ///
    /// A fresh v4 per claim *attempt*, not a replica id: two attempts from one
    /// process must not collide, which is exactly what a pod name cannot
    /// distinguish. A claim the backstop sweep judged stale and requeued cannot
    /// then finish under the later claimant's state, because the stalled
    /// holder's own compare-and-set still names the token it was given and no
    /// longer matches. `claimed_at` is left to mean only "when", so the sweep
    /// can use it as a staleness clock without the two jobs interfering.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claimed_by: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub claimed_at: Option<DateTimeWithTimeZone>,
    /// The `task_result` row appended to the origin chat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message_id: Option<Uuid>,
    /// The assistant row that reacted to it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reaction_message_id: Option<Uuid>,
    /// Delivery attempts made, including ones deferred because the origin was
    /// busy.
    #[serde(default)]
    pub attempts: u32,
    /// How many times this result has been delivered again after the origin
    /// branched away from an earlier delivery.
    #[serde(default)]
    pub redeliveries: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub redelivery_of: Option<Uuid>,
    /// Matches `ContentPartTaskResult::sequence`.
    #[serde(default)]
    pub sequence: u32,
    /// The run's model, settled when the delivery is recorded like the
    /// status: the sweep that may append it has no config to name it with.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub model: Option<crate::services::delegation::TaskModelReport>,
    pub at: DateTimeWithTimeZone,
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ResultDeliveryState {
    /// Waiting for an origin that is free to take it.
    Pending,
    /// A process has taken it and is appending; a claim that goes stale is
    /// returned to `pending` by the backstop sweep.
    Claimed,
    /// The `task_result` row is in the conversation. Nothing has reacted yet.
    Delivered,
    /// A turn has reacted to the result.
    Reacted,
    /// The origin moved on — it was archived, or branched away from the row
    /// this result was delivered onto.
    Superseded,
    /// The result cannot be delivered at all.
    Failed,
}

impl ResultDeliveryState {
    /// The wire spelling, matching what the sweep's SQL predicate compares
    /// against the stored JSON.
    pub fn as_str(self) -> &'static str {
        match self {
            ResultDeliveryState::Pending => "pending",
            ResultDeliveryState::Claimed => "claimed",
            ResultDeliveryState::Delivered => "delivered",
            ResultDeliveryState::Reacted => "reacted",
            ResultDeliveryState::Superseded => "superseded",
            ResultDeliveryState::Failed => "failed",
        }
    }
}

/// Why a delivery ended where it did, when the reason is the delivery path's own
/// rather than the run's.
///
/// Consts rather than literals at the write sites because these strings are a
/// wire vocabulary the frontend renders and two independent writers produce
/// them: the live delivery path and the backstop sweep. A literal in one of the
/// two is how they drift.
///
/// `result_missing` is deliberately absent: it comes from the run's own
/// vocabulary, `DelegationRunReason::ResultMissing`.
/// `origin_branched` belongs to the redelivery path and stays there.
pub(crate) const DELIVERY_REASON_ORIGIN_MISSING: &str = "origin_missing";
pub(crate) const DELIVERY_REASON_OWNER_MISMATCH: &str = "owner_mismatch";
pub(crate) const DELIVERY_REASON_ORIGIN_ARCHIVED: &str = "origin_archived";
/// The child itself was archived while still owing its result. Terminal: an
/// archived run is finished by construction, so nothing will ever deliver it,
/// and leaving it `pending` would pin the origin's "runs in flight" indicator
/// on forever.
pub(crate) const DELIVERY_REASON_CHILD_ARCHIVED: &str = "child_archived";

impl ChatProvenanceKind {
    /// The wire spelling of the kind, matching what the listing query reads
    /// straight out of the stored JSON. Kept honest by
    /// `provenance_kind_wire_spelling_matches_the_stored_json`.
    pub fn as_str(self) -> &'static str {
        match self {
            ChatProvenanceKind::HandoffBranch => "handoff_branch",
            ChatProvenanceKind::HandoffMove => "handoff_move",
            ChatProvenanceKind::Delegation => "delegation",
        }
    }
}

impl ChatConfiguration {
    /// A chat bound to an assistant and nothing else. Serializes to exactly
    /// `{"assistant_id": "..."}`, byte-identical to what was written before
    /// this envelope grew its other fields.
    pub fn new(assistant_id: Uuid) -> Self {
        Self {
            assistant_id: Some(assistant_id),
            provenance: None,
            task: None,
        }
    }

    /// Parse chat configuration from a JSONB value
    pub fn from_json(json: &serde_json::Value) -> Result<Self, Report> {
        serde_json::from_value(json.clone())
            .map_err(|e| eyre!("Failed to parse assistant configuration: {}", e))
    }

    /// Convert to a JSONB value for storage
    pub fn to_json(&self) -> Result<serde_json::Value, Report> {
        serde_json::to_value(self)
            .map_err(|e| eyre!("Failed to serialize assistant configuration: {}", e))
    }
}

/// Indicates whether a chat was newly created or already existed
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChatCreationStatus {
    /// The chat was newly created
    Created,
    /// The chat already existed
    Existing,
}

impl From<&chats::Model> for Resource {
    fn from(val: &chats::Model) -> Self {
        Resource::Chat(val.id.as_hyphenated().to_string())
    }
}

/// If `existing_chat_id` is provided, try to load the chat from the database.
/// If the chat is not found, an error is returned.
/// If `existing_chat_id` is not provided, create a new chat, with `owner_user_id` as the owner.
/// If `assistant_id` is provided when creating a new chat, the assistant configuration will be stored.
/// `mcp_write_tools_enabled`, `disabled_mcp_server_ids` and
/// `disabled_mcp_tools` seed the new chat's tool settings; `None` keeps the
/// column default. `created_via` records the surface a new chat is created
/// from.
///
/// Returns a tuple of (chat model, creation status) where the status indicates whether
/// the chat was newly created or already existed.
#[allow(clippy::too_many_arguments)]
pub async fn get_or_create_chat(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    existing_chat_id: Option<&Uuid>,
    owner_user_id: &str,
    assistant_id: Option<&Uuid>,
    title_by_user_provided: Option<String>,
    mcp_write_tools_enabled: Option<bool>,
    disabled_mcp_server_ids: Option<Vec<String>>,
    disabled_mcp_tools: Option<Vec<String>>,
    created_via: ChatCreatedVia,
) -> Result<(chats::Model, ChatCreationStatus), Report> {
    if let Some(existing_chat_id) = existing_chat_id {
        let existing_chat: Option<chats::Model> =
            policy.load_chat_model(conn, *existing_chat_id).await?;
        // Return with error if the chat is not found
        let existing_chat = existing_chat.ok_or(eyre!("Chat {existing_chat_id} not found"))?;
        // Authorize the user to access the chat
        authorize!(policy, subject, &existing_chat, Action::Read)?;
        Ok((existing_chat, ChatCreationStatus::Existing))
    } else {
        create_seeded_chat(
            conn,
            policy,
            subject,
            owner_user_id,
            assistant_id,
            title_by_user_provided,
            mcp_write_tools_enabled,
            disabled_mcp_server_ids,
            disabled_mcp_tools,
            None,
            created_via,
        )
        .await
    }
}

#[allow(clippy::too_many_arguments)]
async fn create_seeded_chat(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    owner_user_id: &str,
    assistant_id: Option<&Uuid>,
    title_by_user_provided: Option<String>,
    mcp_write_tools_enabled: Option<bool>,
    disabled_mcp_server_ids: Option<Vec<String>>,
    disabled_mcp_tools: Option<Vec<String>>,
    efforts: Option<&std::collections::HashMap<String, EffortChoice>>,
    created_via: ChatCreatedVia,
) -> Result<(chats::Model, ChatCreationStatus), Report> {
    // Authorize that user is allowed to create a chat
    authorize!(policy, subject, &Resource::ChatSingleton, Action::Create)?;

    // Build assistant_configuration JSON if assistant_id is provided.
    // Row-state invariant: a chat with no assistant stores SQL NULL here,
    // never an empty envelope `{}` — the generated `assistant_id` column
    // reads the same either way, but only one of the two shapes is written.
    let assistant_configuration = if let Some(aid) = assistant_id {
        crate::models::assistant::get_assistant_by_id(conn, policy, subject, *aid).await?;
        Some(ChatConfiguration::new(*aid).to_json()?)
    } else {
        None
    };

    let mut new_chat = chats::ActiveModel {
        owner_user_id: ActiveValue::Set(owner_user_id.to_owned()),
        assistant_configuration: ActiveValue::Set(assistant_configuration),
        title_by_user_provided: ActiveValue::Set(title_by_user_provided),
        mcp_write_tools_enabled: mcp_write_tools_enabled
            .map(ActiveValue::Set)
            .unwrap_or(ActiveValue::NotSet),
        disabled_mcp_server_ids: disabled_mcp_server_ids
            .map(|ids| ActiveValue::Set(dedup_keep_order(ids)))
            .unwrap_or(ActiveValue::NotSet),
        disabled_mcp_tools: disabled_mcp_tools
            .map(|patterns| ActiveValue::Set(dedup_keep_order(patterns)))
            .unwrap_or(ActiveValue::NotSet),
        created_via: ActiveValue::Set(created_via.as_str().to_owned()),
        ..Default::default()
    };
    if let Some(efforts) = efforts {
        let overrides: std::collections::HashMap<_, _> = efforts
            .iter()
            .filter_map(|(id, choice)| choice.0.map(|value| (id, value)))
            .collect();
        new_chat.reasoning_efforts = ActiveValue::Set(serde_json::to_value(overrides)?);
    }
    let observation = policy.observe_facts().await?;
    let txn = conn.begin().await?;
    if let Some(id) = assistant_id {
        // Serialize creation with an archive racing the access check.
        Assistants::find_by_id(*id)
            .filter(crate::db::entity::assistants::Column::ArchivedAt.is_null())
            .lock_shared()
            .one(&txn)
            .await?
            .ok_or_else(|| eyre!("Assistant not found or archived"))?;
    }
    let created_chat = chats::Entity::insert(new_chat)
        .exec_with_returning(&txn)
        .await?;
    txn.commit().await?;
    policy.seed_committed_chat(&created_chat, observation).await;
    Ok((created_chat, ChatCreationStatus::Created))
}

/// Get all chats from the database.
pub async fn get_all_chats(conn: &DatabaseConnection) -> Result<Vec<chats::Model>, Report> {
    Ok(Chats::find().all(conn).await?)
}

/// Convenience method to get or create a chat based on a previous message ID.
///
/// If the message ID is provided, it will find the chat that the message belongs to.
/// If the message ID is not provided, it will create a new chat.
///
/// Returns a tuple of (chat model, creation status) where the status indicates whether
/// the chat was newly created or already existed.
#[allow(clippy::too_many_arguments)]
pub async fn get_or_create_chat_by_previous_message_id(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    previous_message_id: Option<&Uuid>,
    owner_user_id: &str,
    assistant_id: Option<&Uuid>,
    title_by_user_provided: Option<String>,
    mcp_write_tools_enabled: Option<bool>,
    disabled_mcp_server_ids: Option<Vec<String>>,
    disabled_mcp_tools: Option<Vec<String>>,
    efforts: Option<&std::collections::HashMap<String, EffortChoice>>,
    created_via: ChatCreatedVia,
) -> Result<(chats::Model, ChatCreationStatus), Report> {
    if let Some(message_id) = previous_message_id {
        // Find the message to get its chat_id
        let message = Messages::find_by_id(*message_id)
            .one(conn)
            .await?
            .ok_or_else(|| eyre!("Message with ID {} not found", message_id))?;

        // Use the chat_id from the message with get_or_create_chat
        // Note: We pass None for assistant_id here because we're referencing an existing chat
        // by its chat_id. The existing chat already has its assistant_configuration stored,
        // and get_or_create_chat will return that existing chat without using the assistant_id
        // parameter (which is only used when creating a NEW chat).
        get_or_create_chat(
            conn,
            policy,
            subject,
            Some(&message.chat_id),
            owner_user_id,
            None, // assistant_id is ignored when existing_chat_id is provided
            None, // title_by_user_provided is ignored when existing_chat_id is provided
            None, // mcp_write_tools_enabled is ignored when existing_chat_id is provided
            None, // disabled_mcp_server_ids is ignored when existing_chat_id is provided
            None, // disabled_mcp_tools is ignored when existing_chat_id is provided
            created_via,
        )
        .await
    } else {
        create_seeded_chat(
            conn,
            policy,
            subject,
            owner_user_id,
            assistant_id,
            title_by_user_provided,
            mcp_write_tools_enabled,
            disabled_mcp_server_ids,
            disabled_mcp_tools,
            efforts,
            created_via,
        )
        .await
    }
}

/// True when the chat is a delegated run (provenance kind `delegation`).
/// Unparseable configurations count as not delegated; they fail loudly on the
/// paths that need the assistant itself.
pub fn chat_is_delegated_run(chat: &chats::Model) -> bool {
    parse_chat_configuration(chat)
        .ok()
        .flatten()
        .and_then(|configuration| configuration.provenance)
        .is_some_and(|provenance| provenance.kind == ChatProvenanceKind::Delegation)
}

/// Create a chat owned by `owner_user_id`, bound to `assistant_id`, carrying a
/// provenance envelope. The caller must have access-checked the assistant (the
/// `POST /me/chats` pattern) — this function only authorizes chat creation.
/// The write toggle, the disabled servers and the disabled tools are copied
/// from the parent row: a run spawned from a chat with writes off, or with a
/// server or tool switched off, must not regain them. So is `created_via`, so
/// a run lists under the same surface as the chat it was delegated from.
///
/// `assistant_id` is `None` for a task child that runs on the bare model. The
/// envelope then simply omits the key, which keeps the generated
/// `chats.assistant_id` column NULL so its foreign key is never evaluated -
/// writing `{}` or an explicit `null` would be the same to Postgres here, but
/// the absent key is the shape the row-state invariant pins.
#[allow(clippy::too_many_arguments)]
pub async fn create_delegated_chat(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    owner_user_id: &str,
    assistant_id: Option<Uuid>,
    provenance: ChatProvenance,
    task: Option<TaskSpec>,
    title: String,
    mcp_write_tools_enabled: bool,
    disabled_mcp_server_ids: Vec<String>,
    disabled_mcp_tools: Vec<String>,
) -> Result<chats::Model, Report> {
    authorize!(policy, subject, &Resource::ChatSingleton, Action::Create)?;

    let configuration = ChatConfiguration {
        assistant_id,
        provenance: Some(provenance),
        task,
    };
    let created_via = match configuration
        .provenance
        .as_ref()
        .and_then(|provenance| provenance.origin_chat_id)
    {
        Some(origin_chat_id) => Chats::find_by_id(origin_chat_id)
            .one(conn)
            .await?
            .map(|origin_chat| origin_chat.created_via),
        None => None,
    };
    let new_chat = chats::ActiveModel {
        owner_user_id: ActiveValue::Set(owner_user_id.to_owned()),
        assistant_configuration: ActiveValue::Set(Some(configuration.to_json()?)),
        title_by_user_provided: ActiveValue::Set(Some(title)),
        mcp_write_tools_enabled: ActiveValue::Set(mcp_write_tools_enabled),
        disabled_mcp_server_ids: ActiveValue::Set(disabled_mcp_server_ids),
        disabled_mcp_tools: ActiveValue::Set(disabled_mcp_tools),
        created_via: created_via
            .map(ActiveValue::Set)
            .unwrap_or(ActiveValue::NotSet),
        ..Default::default()
    };
    Ok(chats::Entity::insert(new_chat)
        .exec_with_returning(conn)
        .await?)
}

/// What [`seed_chat_lineage`] wrote.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct SeedStats {
    pub messages_copied: usize,
    pub files_linked: usize,
    /// Last copy written, i.e. the head the target chat's own turns continue
    /// from. `None` when the lineage was empty.
    pub lineage_tip_id: Option<Uuid>,
}

/// Copies the message lineage from `source_message_id` back to its root into
/// an existing chat, as that chat's linear history.
///
/// The copies get fresh ids, are rewired to each other via
/// `previous_message_id`, form no sibling groups, and are all part of the
/// active thread. The copied history preserves timestamps and payloads, with
/// message-level budget charges retained only on the original rows. Each
/// distinct file id referenced by the copied messages gets a
/// `chat_file_uploads` row on the target chat so file resolution works there.
///
/// Deliberately narrow: does not create the target chat, does not check
/// authorization, and does not write provenance — those are the caller's
/// responsibilities.
pub async fn seed_chat_lineage(
    conn: &impl sea_orm::ConnectionTrait,
    target_chat_id: &Uuid,
    source_message_id: &Uuid,
) -> Result<SeedStats, Report> {
    // Walk source -> root, guarding against cycles.
    let mut lineage: Vec<messages::Model> = Vec::new();
    let mut visited: std::collections::HashSet<Uuid> = std::collections::HashSet::new();
    let mut current_id = Some(*source_message_id);
    while let Some(message_id) = current_id {
        if !visited.insert(message_id) {
            break;
        }
        let message = Messages::find_by_id(message_id)
            .one(conn)
            .await?
            .ok_or_else(|| eyre!("Message with ID {} not found", message_id))?;
        current_id = message.previous_message_id;
        lineage.push(message);
    }
    lineage.reverse();

    let mut file_ids: std::collections::BTreeSet<Uuid> = std::collections::BTreeSet::new();
    let mut previous_new_id: Option<Uuid> = None;
    for message in &lineage {
        let mut generation_metadata = message.generation_metadata.clone();
        if let Some(metadata) = &mut generation_metadata {
            crate::models::message::remove_budget_metadata(metadata);
        }
        let copy = messages::ActiveModel {
            chat_id: ActiveValue::Set(*target_chat_id),
            raw_message: ActiveValue::Set(message.raw_message.clone()),
            created_at: ActiveValue::Set(message.created_at),
            updated_at: ActiveValue::Set(message.updated_at),
            previous_message_id: ActiveValue::Set(previous_new_id),
            sibling_message_id: ActiveValue::Set(None),
            is_message_in_active_thread: ActiveValue::Set(true),
            generation_input_messages: ActiveValue::Set(message.generation_input_messages.clone()),
            input_file_uploads: ActiveValue::Set(message.input_file_uploads.clone()),
            generation_parameters: ActiveValue::Set(message.generation_parameters.clone()),
            generation_metadata: ActiveValue::Set(generation_metadata),
            input_parameters: ActiveValue::Set(message.input_parameters.clone()),
            ..Default::default()
        };
        // The message write indexes its persisted file references in the
        // database. Only input attachments below become chat access grants.
        let inserted = messages::Entity::insert(copy)
            .exec_with_returning(conn)
            .await?;
        previous_new_id = Some(inserted.id);

        if let Some(ids) = &message.input_file_uploads {
            file_ids.extend(ids.iter().copied());
        }
    }

    let mut files_linked = 0;
    for file_id in &file_ids {
        let existing =
            crate::db::entity::chat_file_uploads::Entity::find_by_id((*target_chat_id, *file_id))
                .one(conn)
                .await?;
        if existing.is_some() {
            continue;
        }
        let join_row = crate::db::entity::chat_file_uploads::ActiveModel {
            chat_id: ActiveValue::Set(*target_chat_id),
            file_upload_id: ActiveValue::Set(*file_id),
            ..Default::default()
        };
        crate::db::entity::chat_file_uploads::Entity::insert(join_row)
            .exec(conn)
            .await?;
        files_linked += 1;
    }

    Ok(SeedStats {
        messages_copied: lineage.len(),
        files_linked,
        lineage_tip_id: previous_new_id,
    })
}

pub fn resolve_chat_display_name(
    title_by_user_provided: Option<&str>,
    title_by_summary: Option<&str>,
) -> String {
    chat_title(title_by_user_provided, title_by_summary)
        .unwrap_or("Untitled Chat")
        .to_string()
}

/// The chat's own title, if it has one: the user's, else the summary's.
pub fn chat_title<'a>(
    title_by_user_provided: Option<&'a str>,
    title_by_summary: Option<&'a str>,
) -> Option<&'a str> {
    title_by_user_provided
        .filter(|name| !name.trim().is_empty())
        .or(title_by_summary.filter(|name| !name.trim().is_empty()))
}

#[derive(Debug, FromQueryResult)]
pub struct RecentChat {
    pub id: String,
    /// Title of the chat as generated by summary automation.
    pub title_by_summary: Option<String>,
    /// Title of the chat as explicitly provided by the user.
    pub title_by_user_provided: Option<String>,
    /// Resolved chat title where user-provided title takes precedence over summary title.
    pub title_resolved: String,
    /// Time of the last message in the chat.
    pub last_message_at: DateTimeWithTimeZone,
    pub archived_at: Option<DateTimeWithTimeZone>,
    /// Whether the chat is pinned by its owner.
    pub is_pinned: bool,
    /// Whether the model may be offered MCP write tools and client actions
    /// in this chat.
    pub mcp_write_tools_enabled: bool,
    /// MCP servers the user switched off for this chat.
    pub disabled_mcp_server_ids: Vec<String>,
    /// `server/tool` patterns of MCP tools the user switched off for this chat.
    pub disabled_mcp_tools: Vec<String>,
    /// Owner of the chat (for permission checks at the API boundary)
    pub owner_user_id: String,
    /// The chat provider ID used for the most recent message
    pub last_chat_provider_id: Option<String>,
    /// The facets selected for the most recent message
    pub last_selected_facets: Option<Vec<String>>,
    /// The assistant ID if this chat is based on an assistant
    pub assistant_id: Option<Uuid>,
    /// The name of the assistant if this chat is based on an assistant
    pub assistant_name: Option<String>,
    /// Start time of the chat's generation, present only while it is running
    /// with a fresh heartbeat.
    pub active_generation_started_at: Option<DateTimeWithTimeZone>,
    /// Present while the chat's generation is stopped on an MCP tool approval
    /// awaiting the user's decision.
    pub pending_tool_approval_at: Option<DateTimeWithTimeZone>,
    /// [`PARKED_DECISION_PARTS`] of the row the chat is parked on.
    pub pending_approval_parts: Option<serde_json::Value>,
    /// Provenance kind when the chat was spawned from another chat
    /// (`delegation`, handoff kinds).
    pub provenance_kind: Option<String>,
    /// How a delegated run was dispatched. Stored only when the run was
    /// detached (`background`); an awaited run records no run mode, so
    /// absence on a delegation row means the answer already returned inline.
    pub provenance_run_mode: Option<String>,
    /// The origin chat this chat was spawned from, if any. Dangling after the
    /// origin is deleted.
    pub origin_chat_id: Option<Uuid>,
    /// Resolved display title of the origin chat; None when the origin no
    /// longer exists.
    pub origin_chat_title: Option<String>,
    /// The assistant bound to the origin chat at spawn time, if any.
    pub origin_assistant_id: Option<Uuid>,
    /// Terminal outcome of a delegated run: `completed` or `failed`. None
    /// while the run is live (running with a fresh heartbeat, or parked on a
    /// tool approval) and always None for chats that are not delegated runs.
    /// Derived from the chat's own messages rather than the generation
    /// columns, which retention clears shortly after a run ends — a
    /// background run's completion must stay reportable indefinitely.
    pub delegated_run_outcome: Option<String>,
    /// Whether any async delegated run spawned from this chat is still owed
    /// back to it: a child whose generation has not finished (running with a
    /// fresh heartbeat, or parked on a tool approval), or whose result is
    /// pending or claimed delivery. `delivered` is deliberately excluded — a
    /// `silent` result sits in `delivered` until the user's next turn, and the
    /// origin is not waiting on it.
    pub delegated_runs_in_flight: bool,
    /// The failed delegated run this one was started to replace; present only
    /// on a retry child. Read out of the provenance envelope by the listing.
    pub retry_of: Option<Uuid>,
    /// Surface the chat was created from, as stored (see [`ChatCreatedVia`]).
    pub created_via: String,
}

/// Statistics for a list of chats
#[derive(Debug, Clone)]
pub struct ChatListStats {
    /// Total number of chats available
    pub total_count: i64,
    /// Current offset in the list
    pub current_offset: u64,
    /// Number of chats in the current response
    pub returned_count: usize,
    /// Whether there are more chats available
    pub has_more: bool,
}

/// Represents an assistant with usage frequency statistics
#[derive(Debug, Clone)]
pub struct FrequentAssistant {
    /// The assistant details
    pub assistant: crate::models::assistant::AssistantWithFiles,
    /// Number of chats created with this assistant
    pub usage_count: i64,
}

/// Helper struct for the LATERAL join query result
#[derive(Debug, FromQueryResult)]
struct ChatWithLatestMessage {
    // Chat fields
    id: Uuid,
    owner_user_id: String,
    title_by_summary: Option<String>,
    title_by_user_provided: Option<String>,
    archived_at: Option<DateTimeWithTimeZone>,
    is_pinned: bool,
    mcp_write_tools_enabled: bool,
    disabled_mcp_server_ids: Vec<String>,
    disabled_mcp_tools: Vec<String>,
    assistant_id: Option<Uuid>,
    active_generation_started_at: Option<DateTimeWithTimeZone>,
    pending_tool_approval_at: Option<DateTimeWithTimeZone>,
    pending_approval_parts: Option<serde_json::Value>,
    provenance_kind: Option<String>,
    provenance_run_mode: Option<String>,
    origin_chat_id: Option<Uuid>,
    origin_assistant_id: Option<Uuid>,
    delegated_run_outcome: Option<String>,
    delegated_runs_in_flight: bool,
    retry_of: Option<Uuid>,
    created_via: String,
    // Latest message fields
    latest_message_at: DateTimeWithTimeZone,
}

/// Kind of chat to restrict a recent chat listing to.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "lowercase")]
pub enum RecentChatTypeFilter {
    /// Chats that are not based on an assistant.
    Chat,
    /// Chats that are based on an assistant.
    Assistant,
}

/// Surface a chat was created from, stored in `chats.created_via`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ChatCreatedVia {
    /// Created before the surface was recorded and not attributable since.
    Legacy,
    /// The web app.
    Web,
    /// The Outlook add-in.
    Outlook,
    /// The Word add-in.
    Word,
    /// The Excel add-in.
    Excel,
    /// The PowerPoint add-in.
    #[serde(rename = "powerpoint")]
    PowerPoint,
    /// The host-neutral Office add-in page.
    OfficeAddin,
    /// The Erato tab in Microsoft Teams.
    MsTeamsTab,
    /// The Microsoft Teams bot.
    MsTeamsBot,
}

impl ChatCreatedVia {
    pub const ALL: [ChatCreatedVia; 9] = [
        ChatCreatedVia::Legacy,
        ChatCreatedVia::Web,
        ChatCreatedVia::Outlook,
        ChatCreatedVia::Word,
        ChatCreatedVia::Excel,
        ChatCreatedVia::PowerPoint,
        ChatCreatedVia::OfficeAddin,
        ChatCreatedVia::MsTeamsTab,
        ChatCreatedVia::MsTeamsBot,
    ];

    /// Column value, matching the `chats_created_via_check` constraint.
    pub fn as_str(self) -> &'static str {
        match self {
            ChatCreatedVia::Legacy => "legacy",
            ChatCreatedVia::Web => "web",
            ChatCreatedVia::Outlook => "outlook",
            ChatCreatedVia::Word => "word",
            ChatCreatedVia::Excel => "excel",
            ChatCreatedVia::PowerPoint => "powerpoint",
            ChatCreatedVia::OfficeAddin => "office_addin",
            ChatCreatedVia::MsTeamsTab => "ms_teams_tab",
            ChatCreatedVia::MsTeamsBot => "ms_teams_bot",
        }
    }

    pub fn parse(value: &str) -> Option<ChatCreatedVia> {
        Self::ALL.into_iter().find(|via| via.as_str() == value)
    }

    /// Surface of a chat created over HTTP, from its `X-Erato-Platform` value.
    /// `teams` over HTTP is always the tab: the Teams bot creates its chats
    /// in-process with [`ChatCreatedVia::MsTeamsBot`]. Values that name no
    /// surface fall back to the web app, like a missing header does.
    pub fn from_platform(platform: &str) -> ChatCreatedVia {
        match platform {
            "outlook" => ChatCreatedVia::Outlook,
            "word" => ChatCreatedVia::Word,
            "excel" => ChatCreatedVia::Excel,
            "powerpoint" => ChatCreatedVia::PowerPoint,
            "addin-neutral" => ChatCreatedVia::OfficeAddin,
            "teams" => ChatCreatedVia::MsTeamsTab,
            _ => ChatCreatedVia::Web,
        }
    }
}

/// Filtering and pagination options for recent chat listing.
#[derive(Debug, Clone, Copy)]
pub struct RecentChatsFilter<'a> {
    /// Maximum number of chats to return.
    pub limit: u64,
    /// Number of matching chats to skip.
    pub offset: u64,
    /// Whether archived chats should be included.
    pub include_archived: bool,
    /// If set, only chats with the matching pinned state are returned.
    pub pinned: Option<bool>,
    /// If set, only chats of the matching kind are returned.
    pub chat_type: Option<RecentChatTypeFilter>,
    /// Optional full-text search query for chat titles.
    pub search_query: Option<&'a str>,
    /// Whether delegated runs (provenance kind `delegation`) are included.
    /// They are hidden from listings by default.
    pub include_delegated: bool,
    /// If set, only chats spawned from this origin chat are returned. This
    /// composes with `include_delegated` rather than overriding it, so
    /// listing a chat's delegated runs requires both.
    pub origin_chat_id: Option<Uuid>,
    /// If not empty, only chats created via one of these surfaces are returned.
    pub created_via: &'a [ChatCreatedVia],
    /// Chats created via one of these surfaces are left out.
    pub exclude_created_via: &'a [ChatCreatedVia],
}

/// `AND "chats"."created_via" [NOT] IN (...)`, or nothing for an empty list.
/// The values are the enum's fixed spellings, so they are inlined rather than
/// bound.
fn created_via_condition(values: &[ChatCreatedVia], negate: bool) -> String {
    if values.is_empty() {
        return String::new();
    }
    let list = values
        .iter()
        .map(|via| format!("'{}'", via.as_str()))
        .collect::<Vec<_>>()
        .join(", ");
    let operator = if negate { "NOT IN" } else { "IN" };
    format!("AND \"chats\".\"created_via\" {operator} ({list})")
}

/// SQL expression deriving a delegated run's terminal outcome from the chat's
/// own messages. Shared verbatim by the recent-chats listing and the
/// single-chat read below, so a runs-list badge and a retry gate can never
/// disagree about one run.
///
/// Reads `latest_msg`, so every caller must also join
/// [`latest_message_lateral`].
///
/// `generation_stale_after_secs` is interpolated rather than bound, matching
/// the listing this was lifted from. The parameter keeps that exact name
/// because the literal interpolates it by name; renaming it silently breaks
/// the copy.
fn delegated_run_outcome_expression(generation_stale_after_secs: u64) -> String {
    format!(
        r#"CASE
                WHEN ("chats"."assistant_configuration" #>> '{{provenance,kind}}') IS DISTINCT FROM 'delegation'
                    OR ("chats"."generation_state" = 'running'
                        AND "chats"."generation_heartbeat_at" > now() - make_interval(secs => {generation_stale_after_secs}))
                    OR "chats"."generation_state" = 'awaiting_approval'
                THEN NULL
                WHEN "chats"."generation_state" IS DISTINCT FROM 'errored'
                    AND "latest_msg"."role" = 'assistant'
                    AND NOT "latest_msg"."has_generation_error"
                    AND "latest_msg"."has_text_answer"
                    AND "latest_msg"."created_at" >= "chats"."created_at"
                THEN 'completed'
                ELSE 'failed'
            END"#
    )
}

/// The lateral join [`delegated_run_outcome_expression`] reads `latest_msg`
/// from.
///
/// `INNER`, not `LEFT`, on purpose: a chat with no messages at all is invisible
/// in the listing, so it must also be unretryable, or the badge and the gate
/// would disagree about a run that never started. It contains no braces, so
/// unlike the expression above it is a plain literal with nothing to escape.
fn latest_message_lateral() -> &'static str {
    r#"INNER JOIN LATERAL (
            SELECT m.chat_id, m.id, m.created_at,
                m.raw_message ->> 'role' AS "role",
                ((m.generation_metadata -> 'error') IS NOT NULL
                    AND m.generation_metadata -> 'error' <> 'null'::jsonb) AS "has_generation_error",
                EXISTS (
                    SELECT 1
                    FROM jsonb_array_elements(
                        CASE WHEN jsonb_typeof(m.raw_message -> 'content') = 'array'
                            THEN m.raw_message -> 'content'
                        END
                    ) AS part
                    WHERE part ->> 'content_type' = 'text'
                        AND btrim(coalesce(part ->> 'text', '')) <> ''
                ) AS "has_text_answer"
            FROM messages m
            WHERE m.chat_id = chats.id
            ORDER BY m.created_at DESC
            LIMIT 1
        ) latest_msg ON true"#
}

/// At most one metadata-only row per requested chat crosses the DB boundary.
#[derive(Debug, FromQueryResult)]
struct LatestGenerationParameters {
    chat_id: Uuid,
    generation_parameters: Option<serde_json::Value>,
}

async fn latest_generation_parameters(
    conn: &DatabaseConnection,
    chat_ids: &[Uuid],
) -> Result<Vec<LatestGenerationParameters>, Report> {
    if chat_ids.is_empty() {
        return Ok(Vec::new());
    }
    Ok(
        LatestGenerationParameters::find_by_statement(sea_orm::Statement::from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            r#"SELECT requested.chat_id, latest.generation_parameters
               FROM unnest($1::uuid[]) AS requested(chat_id)
               CROSS JOIN LATERAL (
                   SELECT m.generation_parameters
                   FROM messages m
                   WHERE m.chat_id = requested.chat_id
                     AND m.is_message_in_active_thread = TRUE
                     AND m.generation_parameters IS NOT NULL
                   ORDER BY m.created_at DESC
                   LIMIT 1
               ) latest"#,
            [chat_ids.to_vec().into()],
        ))
        .all(conn)
        .await?,
    )
}

/// Get the most recent chats for a user.
///
/// Returns a tuple of (chats, stats) where:
/// - chats: Vec<RecentChat> - The list of recent chats
/// - stats: ChatListStats - Statistics about the chat list
#[instrument(skip_all)]
pub async fn get_recent_chats(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    owner_user_id: &str,
    filter: RecentChatsFilter<'_>,
    generation_stale_after_secs: u64,
) -> Result<(Vec<RecentChat>, ChatListStats), Report> {
    use crate::db::entity::assistants;
    use crate::db::entity::prelude::Assistants;
    use std::collections::HashMap;

    // Build the WHERE clause conditions
    let archived_condition = if !filter.include_archived {
        "AND \"chats\".\"archived_at\" IS NULL"
    } else {
        ""
    };
    let pinned_condition = match filter.pinned {
        Some(true) => "AND \"chats\".\"is_pinned\" = TRUE",
        Some(false) => "AND \"chats\".\"is_pinned\" = FALSE",
        None => "",
    };
    let chat_type_condition = match filter.chat_type {
        Some(RecentChatTypeFilter::Chat) => "AND \"chats\".\"assistant_id\" IS NULL",
        Some(RecentChatTypeFilter::Assistant) => "AND \"chats\".\"assistant_id\" IS NOT NULL",
        None => "",
    };
    let delegated_condition = if !filter.include_delegated {
        "AND (\"chats\".\"assistant_configuration\" #>> '{provenance,kind}') IS DISTINCT FROM 'delegation'"
    } else {
        ""
    };
    let created_via_conditions = format!(
        "{} {}",
        created_via_condition(filter.created_via, false),
        created_via_condition(filter.exclude_created_via, true),
    );
    let resolved_title_search_vector = r#"to_tsvector(
                'simple'::regconfig,
                COALESCE(
                    NULLIF(BTRIM("chats"."title_by_user_provided"), ''),
                    NULLIF(BTRIM("chats"."title_by_summary"), ''),
                    'Untitled Chat'
                )
            )"#;
    let search_query = filter
        .search_query
        .map(str::trim)
        .filter(|query| !query.is_empty());
    let search_condition = |param_index: u8| {
        if search_query.is_some() {
            format!(
                "AND {resolved_title_search_vector} @@ websearch_to_tsquery('simple'::regconfig, ${param_index})"
            )
        } else {
            String::new()
        }
    };
    let origin_condition = |param_index: u8| {
        if filter.origin_chat_id.is_some() {
            format!("AND \"chats\".\"origin_chat_id\" = ${param_index}")
        } else {
            String::new()
        }
    };
    // Optional parameters are bound after each query's fixed ones in the
    // order search → origin, so origin's index shifts up by one whenever a
    // search parameter is bound before it.
    let search_param_count = u8::from(search_query.is_some());

    // Query using INNER JOIN LATERAL for better performance
    // This ensures the database does all filtering, sorting, and pagination
    //
    // A delegated run's outcome is derived from the chat's own messages, not
    // from the generation columns: retention clears those shortly after a
    // run ends, while a background run's completion must stay reportable
    // indefinitely. A run completed when its latest message is an assistant
    // answer with actual text, no generation error, and a timestamp no older
    // than the chat itself; anything else failed. The text requirement
    // mirrors the result envelope's empty-answer downgrade: submit creates
    // the assistant row before generation starts, so a hard-killed run
    // settles into an empty assistant row once retention clears its
    // 'errored' state. The timestamp floor exists because seeded lineage
    // keeps the copied conversation's timestamps, so a parent answer copied
    // in at spawn predates the chat and can never count as the run's own.
    // The error flag mirrors how the delegation result envelope reads
    // `generation_metadata.error` (present and not JSON null). A
    // user-stopped run keeps its partial answer and reads `completed`,
    // consistent with `derive_outcome` counting an abort as completion.
    let sql = format!(
        r#"
        SELECT
            "chats"."id",
            "chats"."owner_user_id",
            "chats"."title_by_summary",
            "chats"."title_by_user_provided",
            "chats"."archived_at",
            "chats"."is_pinned",
            "chats"."mcp_write_tools_enabled",
            "chats"."disabled_mcp_server_ids",
            "chats"."disabled_mcp_tools",
            "chats"."assistant_id",
            "chats"."created_via",
            CASE
                WHEN "chats"."archived_at" IS NULL
                    AND "chats"."generation_state" = 'running'
                    AND "chats"."generation_heartbeat_at" > now() - make_interval(secs => {generation_stale_after_secs})
                THEN "chats"."generation_started_at"
            END AS "active_generation_started_at",
            CASE
                WHEN "chats"."archived_at" IS NULL
                    AND "chats"."generation_state" = 'awaiting_approval'
                THEN "chats"."generation_ended_at"
            END AS "pending_tool_approval_at",
            CASE
                WHEN "chats"."archived_at" IS NULL
                    AND "chats"."generation_state" = 'awaiting_approval'
                THEN (
                    SELECT {parked_decision_parts}
                    FROM messages m
                    WHERE m.chat_id = "chats"."id"
                        AND m.is_message_in_active_thread
                        AND m.generation_parameters IS NOT NULL
                    ORDER BY m.created_at DESC
                    LIMIT 1
                )
            END AS "pending_approval_parts",
            ("chats"."assistant_configuration" #>> '{{provenance,kind}}') AS "provenance_kind",
            ("chats"."assistant_configuration" #>> '{{provenance,run_mode}}') AS "provenance_run_mode",
            "chats"."origin_chat_id",
            (("chats"."assistant_configuration" #>> '{{provenance,origin_assistant_id}}'))::uuid AS "origin_assistant_id",
            (("chats"."assistant_configuration" #>> '{{provenance,retry_of}}'))::uuid AS "retry_of",
            {outcome_expression} AS "delegated_run_outcome",
            EXISTS (
                SELECT 1
                FROM "chats" AS "child"
                WHERE "child"."origin_chat_id" = "chats"."id"
                    AND "child"."owner_user_id" = "chats"."owner_user_id"
                    AND ("child"."assistant_configuration" #>> '{{provenance,kind}}') = '{delegation}'
                    AND ("child"."assistant_configuration" #>> '{{provenance,run_mode}}') = '{async_mode}'
                    AND (
                        COALESCE(
                            "child"."generation_state" = 'awaiting_approval'
                            OR (
                                "child"."generation_state" = 'running'
                                AND "child"."generation_heartbeat_at" > now() - make_interval(secs => {generation_stale_after_secs})
                            ),
                            FALSE
                        )
                        OR ("child"."assistant_configuration" #>> '{{provenance,result_delivery,state}}')
                            IN ('{pending}', '{claimed}')
                    )
            ) AS "delegated_runs_in_flight",
            "latest_msg"."created_at" AS "latest_message_at"
        FROM "chats"
        {latest_message_lateral}
        WHERE "chats"."owner_user_id" = $1
            {}
            {}
            {}
            {}
            {}
            {}
            {}
        ORDER BY latest_msg.created_at DESC
        LIMIT $2
        OFFSET $3
        "#,
        archived_condition,
        search_condition(4),
        origin_condition(4 + search_param_count),
        pinned_condition,
        chat_type_condition,
        delegated_condition,
        created_via_conditions,
        // The typed spellings rather than bare literals, for the same reason
        // `ResultDeliveryState::as_str` exists: this predicate and the delivery
        // writers compare the same strings, and a literal in one of the two is
        // how they drift.
        delegation = ChatProvenanceKind::Delegation.as_str(),
        async_mode = ProvenanceRunMode::Async.as_str(),
        pending = ResultDeliveryState::Pending.as_str(),
        claimed = ResultDeliveryState::Claimed.as_str(),
        outcome_expression = delegated_run_outcome_expression(generation_stale_after_secs),
        latest_message_lateral = latest_message_lateral(),
        parked_decision_parts = PARKED_DECISION_PARTS,
    );

    let mut query_values = vec![
        owner_user_id.into(),
        sea_orm::Value::BigInt(Some(filter.limit as i64)),
        sea_orm::Value::BigInt(Some(filter.offset as i64)),
    ];
    if let Some(search_query) = search_query {
        query_values.push(search_query.into());
    }
    if let Some(origin_chat_id) = filter.origin_chat_id {
        query_values.push(origin_chat_id.into());
    }

    let observation = policy.observe_facts().await?;
    let chats_with_messages: Vec<ChatWithLatestMessage> =
        ChatWithLatestMessage::find_by_statement(named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_LIST_RECENT_CHATS,
            sql,
            query_values,
        ))
        .all(conn)
        .await?;

    // Use our pagination utility to efficiently calculate the total count
    let (total_count, has_more) = pagination::calculate_total_count(
        filter.offset,
        filter.limit,
        chats_with_messages.len(),
        || async {
            let count_sql = format!(
                r#"
                SELECT COUNT(*) AS num_items
                FROM (
                    SELECT "chats"."id"
                    FROM "chats"
                    INNER JOIN LATERAL (
                        SELECT m.chat_id, m.id, m.created_at
                        FROM messages m
                        WHERE m.chat_id = chats.id
                        ORDER BY m.created_at DESC
                        LIMIT 1
                    ) latest_msg ON true
                    WHERE "chats"."owner_user_id" = $1
                        {}
                        {}
                        {}
                        {}
                        {}
                        {}
                        {}
                ) AS sub_query
                "#,
                archived_condition,
                search_condition(2),
                origin_condition(2 + search_param_count),
                pinned_condition,
                chat_type_condition,
                delegated_condition,
                created_via_conditions
            );

            #[derive(Debug, FromQueryResult)]
            struct CountResult {
                num_items: i64,
            }

            let mut count_values = vec![owner_user_id.into()];
            if let Some(search_query) = search_query {
                count_values.push(search_query.into());
            }
            if let Some(origin_chat_id) = filter.origin_chat_id {
                count_values.push(origin_chat_id.into());
            }

            let count_result: CountResult =
                CountResult::find_by_statement(named_statement_from_sql_and_values(
                    sea_orm::DatabaseBackend::Postgres,
                    POSTGRES_QUERY_COUNT_RECENT_CHATS,
                    count_sql,
                    count_values,
                ))
                .one(conn)
                .await
                .map_err(|e| eyre::eyre!("Failed to execute count query: {}", e))?
                .ok_or_else(|| eyre!("Count query returned no results"))?;

            Ok::<u64, Report>(count_result.num_items as u64)
        },
    )
    .await?;

    // Fence publication against notifications received since this query started.
    // Reuse these trusted attributes while their absolute cache lifetime allows.
    for chat in &chats_with_messages {
        policy
            .seed_chat_projection(
                chat.id,
                chat.owner_user_id.clone(),
                chat.archived_at,
                observation,
            )
            .await;
    }

    // Authorize the collection with one batched, coherent fact context.
    let candidate_ids: Vec<_> = chats_with_messages.iter().map(|chat| chat.id).collect();
    let allowed_ids: std::collections::HashSet<_> = policy
        .filter_authorized_ids(
            subject,
            crate::policy::types::ResourceKind::Chat,
            &candidate_ids,
            Action::Read,
        )
        .await?
        .into_iter()
        .collect();
    let authorized_chats: Vec<_> = chats_with_messages
        .iter()
        .filter(|chat| allowed_ids.contains(&chat.id))
        .collect();

    // Collect all chat IDs for batch queries
    let authorized_chat_ids: Vec<Uuid> = authorized_chats.iter().map(|c| c.id).collect();

    // Collect all assistant IDs that need to be fetched
    let assistant_ids: Vec<Uuid> = authorized_chats
        .iter()
        .filter_map(|c| c.assistant_id)
        .collect();

    // Batch query: Get all assistants in a single query
    let assistants_map: HashMap<Uuid, String> = if !assistant_ids.is_empty() {
        Assistants::find()
            .filter(assistants::Column::Id.is_in(assistant_ids))
            .all(conn)
            .await?
            .into_iter()
            .map(|a| (a.id, a.name))
            .collect()
    } else {
        HashMap::new()
    };

    // Batch query: resolved display titles of origin chats. Provenance ids are
    // not foreign keys, so a deleted origin simply yields no title. The owner
    // filter is a guard for future provenance kinds: delegation guarantees
    // child owner == origin owner, but a cross-user handoff must not turn
    // this lookup into a title leak.
    let origin_chat_ids: Vec<Uuid> = authorized_chats
        .iter()
        .filter_map(|c| c.origin_chat_id)
        .collect();
    let origin_titles_map: HashMap<Uuid, String> = if !origin_chat_ids.is_empty() {
        Chats::find()
            .filter(chats::Column::Id.is_in(origin_chat_ids))
            .filter(chats::Column::OwnerUserId.eq(owner_user_id))
            .all(conn)
            .await?
            .into_iter()
            .map(|origin| {
                let title = resolve_chat_display_name(
                    origin.title_by_user_provided.as_deref(),
                    origin.title_by_summary.as_deref(),
                );
                (origin.id, title)
            })
            .collect()
    } else {
        HashMap::new()
    };

    #[derive(Debug, Clone)]
    struct LastGenerationInfo {
        provider_id: Option<String>,
        selected_facets: Option<Vec<String>>,
    }

    // PostgreSQL returns at most one metadata-only row per authorized chat.
    let last_generation_info_map: HashMap<Uuid, LastGenerationInfo> =
        latest_generation_parameters(conn, &authorized_chat_ids)
            .await?
            .into_iter()
            .map(|row| {
                let info = row
                    .generation_parameters
                    .and_then(|params| serde_json::from_value::<GenerationParameters>(params).ok())
                    .map(|gp| LastGenerationInfo {
                        provider_id: gp.generation_chat_provider_id,
                        selected_facets: Some(
                            gp.selected_facets
                                .into_iter()
                                .filter_map(|(id, enabled)| enabled.then_some(id))
                                .collect(),
                        ),
                    })
                    .unwrap_or(LastGenerationInfo {
                        provider_id: None,
                        selected_facets: None,
                    });
                (row.chat_id, info)
            })
            .collect();

    // Assemble the final results using the pre-fetched data
    let recent_chats: Vec<RecentChat> = authorized_chats
        .iter()
        .map(|chat_with_msg| {
            let last_generation_info = last_generation_info_map.get(&chat_with_msg.id);
            let last_chat_provider_id =
                last_generation_info.and_then(|info| info.provider_id.clone());
            let last_selected_facets =
                last_generation_info.and_then(|info| info.selected_facets.clone());

            let assistant_name = chat_with_msg
                .assistant_id
                .and_then(|aid| assistants_map.get(&aid).cloned());

            RecentChat {
                id: chat_with_msg.id.to_string(),
                title_by_summary: chat_with_msg.title_by_summary.clone(),
                title_by_user_provided: chat_with_msg.title_by_user_provided.clone(),
                title_resolved: resolve_chat_display_name(
                    chat_with_msg.title_by_user_provided.as_deref(),
                    chat_with_msg.title_by_summary.as_deref(),
                ),
                last_message_at: chat_with_msg.latest_message_at,
                archived_at: chat_with_msg.archived_at,
                is_pinned: chat_with_msg.is_pinned,
                mcp_write_tools_enabled: chat_with_msg.mcp_write_tools_enabled,
                disabled_mcp_server_ids: chat_with_msg.disabled_mcp_server_ids.clone(),
                disabled_mcp_tools: chat_with_msg.disabled_mcp_tools.clone(),
                owner_user_id: chat_with_msg.owner_user_id.clone(),
                last_chat_provider_id,
                last_selected_facets,
                assistant_id: chat_with_msg.assistant_id,
                assistant_name,
                active_generation_started_at: chat_with_msg.active_generation_started_at,
                pending_tool_approval_at: chat_with_msg.pending_tool_approval_at,
                pending_approval_parts: chat_with_msg.pending_approval_parts.clone(),
                provenance_kind: chat_with_msg.provenance_kind.clone(),
                provenance_run_mode: chat_with_msg.provenance_run_mode.clone(),
                origin_chat_id: chat_with_msg.origin_chat_id,
                origin_chat_title: chat_with_msg
                    .origin_chat_id
                    .and_then(|origin_id| origin_titles_map.get(&origin_id).cloned()),
                origin_assistant_id: chat_with_msg.origin_assistant_id,
                delegated_run_outcome: chat_with_msg.delegated_run_outcome.clone(),
                delegated_runs_in_flight: chat_with_msg.delegated_runs_in_flight,
                retry_of: chat_with_msg.retry_of,
                created_via: chat_with_msg.created_via.clone(),
            }
        })
        .collect();

    // Create the statistics object
    let stats = ChatListStats {
        total_count: pagination::u64_to_i64_count(total_count),
        current_offset: filter.offset,
        returned_count: recent_chats.len(),
        has_more,
    };

    Ok((recent_chats, stats))
}

/// A single chat, for surfaces that open one directly instead of picking it
/// out of a listing. A delegated run is the case that needs this: listings
/// hide it by default, so opening one by link has no row to read from.
#[derive(Debug, Clone)]
pub struct ChatDetail {
    pub reasoning_efforts: serde_json::Value,
    pub last_chat_provider_id: Option<String>,
    pub last_selected_facets: Option<Vec<String>>,
    pub id: Uuid,
    pub title_by_summary: Option<String>,
    pub title_by_user_provided: Option<String>,
    pub title_resolved: String,
    pub archived_at: Option<DateTimeWithTimeZone>,
    pub is_pinned: bool,
    pub mcp_write_tools_enabled: bool,
    pub disabled_mcp_server_ids: Vec<String>,
    pub disabled_mcp_tools: Vec<String>,
    pub owner_user_id: String,
    pub assistant_id: Option<Uuid>,
    pub assistant_name: Option<String>,
    /// How this chat was spawned from another one, when it was.
    pub provenance_kind: Option<String>,
    /// The origin chat, which may since have been deleted.
    pub origin_chat_id: Option<Uuid>,
    /// Resolved display title of the origin chat; None once it is gone.
    pub origin_chat_title: Option<String>,
    pub origin_assistant_id: Option<Uuid>,
    /// Delegation only: when the owner first wrote into the run themselves.
    pub adopted_at: Option<DateTimeWithTimeZone>,
    /// Delegation only: the result shape the origin model asked for.
    pub expected_output: Option<String>,
    /// Delegation only: the limits the delegate must work within.
    pub constraints: Option<String>,
    /// Surface the chat was created from.
    pub created_via: ChatCreatedVia,
}

pub async fn get_readable_chat(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
) -> Result<chats::Model, Report> {
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat_id.as_hyphenated().to_string()),
        Action::Read
    )?;

    policy
        .load_chat_model(conn, *chat_id)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))
}

/// Load one chat, authorized the same way its message history is.
///
/// The origin title is resolved under the same owner filter the listing uses:
/// delegation guarantees child owner == origin owner, but a future cross-user
/// provenance kind must not turn this lookup into a title leak.
#[instrument(skip_all)]
pub async fn get_chat_detail(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
) -> Result<ChatDetail, Report> {
    let chat = get_readable_chat(conn, policy, subject, chat_id).await?;

    let assistant_name = match chat.assistant_id {
        Some(assistant_id) => Assistants::find_by_id(assistant_id)
            .one(conn)
            .await?
            .map(|assistant| assistant.name),
        None => None,
    };

    let chat_configuration = parse_chat_configuration(&chat)?;
    let task = chat_configuration
        .as_ref()
        .and_then(|configuration| configuration.task.clone());
    let provenance = chat_configuration.and_then(|configuration| configuration.provenance);
    let origin_chat_id = provenance
        .as_ref()
        .and_then(|provenance| provenance.origin_chat_id);
    let origin_chat_title = match origin_chat_id {
        Some(origin_chat_id) => Chats::find_by_id(origin_chat_id)
            .filter(chats::Column::OwnerUserId.eq(&chat.owner_user_id))
            .one(conn)
            .await?
            .map(|origin| {
                resolve_chat_display_name(
                    origin.title_by_user_provided.as_deref(),
                    origin.title_by_summary.as_deref(),
                )
            }),
        None => None,
    };

    let latest = latest_generation_parameters(conn, &[*chat_id])
        .await?
        .into_iter()
        .next()
        .and_then(|row| row.generation_parameters)
        .and_then(|params| serde_json::from_value::<GenerationParameters>(params).ok());
    let last_chat_provider_id = latest
        .as_ref()
        .and_then(|gp| gp.generation_chat_provider_id.clone());
    let last_selected_facets = latest.map(|gp| {
        gp.selected_facets
            .into_iter()
            .filter_map(|(id, enabled)| enabled.then_some(id))
            .collect()
    });

    Ok(ChatDetail {
        reasoning_efforts: chat.reasoning_efforts,
        last_chat_provider_id,
        last_selected_facets,
        id: chat.id,
        created_via: ChatCreatedVia::parse(&chat.created_via).unwrap_or(ChatCreatedVia::Legacy),
        title_resolved: resolve_chat_display_name(
            chat.title_by_user_provided.as_deref(),
            chat.title_by_summary.as_deref(),
        ),
        title_by_summary: chat.title_by_summary,
        title_by_user_provided: chat.title_by_user_provided,
        archived_at: chat.archived_at,
        is_pinned: chat.is_pinned,
        mcp_write_tools_enabled: chat.mcp_write_tools_enabled,
        disabled_mcp_server_ids: chat.disabled_mcp_server_ids,
        disabled_mcp_tools: chat.disabled_mcp_tools,
        owner_user_id: chat.owner_user_id,
        assistant_id: chat.assistant_id,
        assistant_name,
        provenance_kind: provenance
            .as_ref()
            .map(|provenance| provenance.kind.as_str().to_string()),
        origin_chat_id,
        origin_chat_title,
        origin_assistant_id: provenance
            .as_ref()
            .and_then(|provenance| provenance.origin_assistant_id),
        adopted_at: provenance
            .as_ref()
            .and_then(|provenance| provenance.adopted_at),
        expected_output: task.as_ref().and_then(|task| task.expected_output.clone()),
        constraints: task.and_then(|task| task.constraints),
    })
}

/// A chat with a running or recently ended generation, or one stopped on a
/// pending tool approval.
///
/// Deliberately does NOT filter delegated runs: listings hide them by
/// default, but a delegated chat that is running or parked awaiting approval
/// must stay reachable through `/me/generating` — a stranded child would
/// otherwise be invisible everywhere.
#[derive(Debug, FromQueryResult)]
pub struct GeneratingChatRow {
    pub id: Uuid,
    pub generation_state: String,
    pub generation_started_at: DateTimeWithTimeZone,
    pub generation_ended_at: Option<DateTimeWithTimeZone>,
    pub title_by_user_provided: Option<String>,
    pub title_by_summary: Option<String>,
    /// Wire spelling of `GenerationParameters.initiator` on the chat's latest
    /// active-thread generation. None for a generation that predates the
    /// field, and for every ordinary user turn — which writes nothing, because
    /// the field is `skip_serializing_if = "Option::is_none"`.
    pub initiator: Option<String>,
    /// [`PARKED_DECISION_PARTS`] of the row the chat is parked on.
    pub pending_approval_parts: Option<serde_json::Value>,
}

/// SQL selecting the parts of `m`, a parked row, that say whether it still asks
/// the user anything: its approval requests and the decisions after them, in
/// their order. Tool output, the bulk of a row, stays in the database.
pub(crate) const PARKED_DECISION_PARTS: &str = r#"jsonb_path_query_array(m.raw_message -> 'content', '$[*] ? (@.content_type == "tool_approval_request" || @.content_type == "tool_approval" || @.content_type == "tool_rejection")')"#;

/// Get the chats of a user whose generation is currently running (with a
/// fresh heartbeat), reached a terminal state within the retention window, or
/// is stopped awaiting a tool approval (no heartbeat and no retention — the
/// stop is durable until a later generation takes over the state).
#[instrument(skip_all)]
pub async fn get_generating_chats(
    conn: &DatabaseConnection,
    owner_user_id: &str,
    stale_after_secs: u64,
    terminal_retention_secs: u64,
) -> Result<Vec<GeneratingChatRow>, Report> {
    let sql = format!(
        r#"
        SELECT
            "chats"."id",
            "chats"."generation_state",
            "chats"."generation_started_at",
            "chats"."generation_ended_at",
            "chats"."title_by_user_provided",
            "chats"."title_by_summary"
            ,"latest_gen"."initiator"
            ,"latest_gen"."pending_approval_parts"
        FROM "chats"
        LEFT JOIN LATERAL (
            SELECT m.generation_parameters ->> 'initiator' AS "initiator",
                CASE WHEN "chats"."generation_state" = 'awaiting_approval'
                    THEN {parked_decision_parts}
                END AS "pending_approval_parts"
            FROM messages m
            WHERE m.chat_id = "chats"."id"
                AND m.is_message_in_active_thread
                AND m.generation_parameters IS NOT NULL
            ORDER BY m.created_at DESC
            LIMIT 1
        ) latest_gen ON true
        WHERE "chats"."owner_user_id" = $1
            AND "chats"."archived_at" IS NULL
            AND "chats"."generation_started_at" IS NOT NULL
            AND (
                "chats"."generation_state" = 'awaiting_approval'
                OR (
                    "chats"."generation_state" = 'running'
                    AND "chats"."generation_heartbeat_at" > now() - make_interval(secs => $2::double precision)
                )
                OR (
                    "chats"."generation_state" IN ('completed', 'errored')
                    AND "chats"."generation_ended_at" > now() - make_interval(secs => $3::double precision)
                )
            )
        "#,
        parked_decision_parts = PARKED_DECISION_PARTS,
    );

    let rows = GeneratingChatRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_LIST_GENERATING_CHATS,
        sql,
        [
            owner_user_id.into(),
            (stale_after_secs as f64).into(),
            (terminal_retention_secs as f64).into(),
        ],
    ))
    .all(conn)
    .await?;

    Ok(rows)
}

/// Get the most frequently used assistants for a user over a specified time period.
///
/// Returns a list of assistants ordered by how many times they were used to create chats,
/// filtered to chats created within the last `days` days.
///
/// # Arguments
/// * `conn` - Database connection
/// * `policy` - Policy engine for authorization
/// * `subject` - Subject performing the query
/// * `owner_user_id` - The user ID to query for
/// * `limit` - Maximum number of assistants to return
/// * `days` - Number of days to look back (e.g., 30 for last 30 days)
pub async fn get_frequent_assistants(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    owner_user_id: &str,
    limit: u64,
    days: u32,
    hub_enabled: bool,
) -> Result<Vec<FrequentAssistant>, Report> {
    // Use raw SQL to efficiently query and group by assistant_id
    // This query:
    // 1. Filters chats by owner and date range
    // 2. Extracts assistant_id from the JSONB assistant_configuration column
    // 3. Groups by assistant_id and counts occurrences
    // 4. Orders by count descending
    // 5. Limits to the requested number
    #[derive(Debug, FromQueryResult)]
    struct AssistantUsageCount {
        assistant_id: Uuid,
        usage_count: i64,
    }

    let cutoff_date = Utc::now() - chrono::Duration::days(days as i64);

    let usage_counts: Vec<AssistantUsageCount> =
        AssistantUsageCount::find_by_statement(named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_FREQUENT_ASSISTANTS,
            r#"
                SELECT a.id AS assistant_id, COUNT(*) AS usage_count
                FROM chats c
                LEFT JOIN assistant_hub_assistant_versions old ON old.assistant_id = c.assistant_id
                LEFT JOIN assistant_hub_assistant_versions live
                  ON live.assistant_hub_assistant_id = old.assistant_hub_assistant_id
                  AND live.is_current_published_version AND live.is_published AND live.status = $6
                JOIN assistants a ON a.id = CASE WHEN old.id IS NULL THEN c.assistant_id ELSE live.assistant_id END
                WHERE c.owner_user_id = $1 AND c.created_at >= $2
                  AND (c.assistant_configuration #>> '{provenance,kind}') IS DISTINCT FROM 'delegation'
                  AND (old.id IS NULL OR $4) AND a.archived_at IS NULL
                  AND (a.owner_user_id::text = $1 OR a.id = ANY($5))
                GROUP BY a.id ORDER BY usage_count DESC, a.id
                LIMIT $3
            "#,
            vec![
                owner_user_id.into(),
                cutoff_date.into(),
                sea_orm::Value::BigInt(Some(limit as i64)),
                hub_enabled.into(),
                super::share_grant::shared_assistant_ids(conn, subject).await?.into(),
                super::assistant_hub::STATUS_REVIEW_ACCEPTED.into(),
            ],
        ))
        .all(conn)
        .await?;

    // For each assistant_id, fetch the full assistant details
    let mut frequent_assistants = Vec::new();
    for usage in usage_counts {
        // Get the full assistant details with files
        // Pass allow_archived=false to exclude archived assistants from the list
        match crate::models::assistant::get_assistant_with_files(
            conn,
            policy,
            subject,
            usage.assistant_id,
            false, // Don't include archived assistants in frequent list
        )
        .await
        {
            Ok(assistant) => {
                frequent_assistants.push(FrequentAssistant {
                    assistant,
                    usage_count: usage.usage_count,
                });
            }
            Err(e) => {
                // Log the error but continue - the assistant might be archived, deleted, or user lost access
                tracing::debug!(
                    "Skipping assistant {} from frequent assistants (likely archived or inaccessible): {}",
                    usage.assistant_id,
                    e
                );
            }
        }
    }

    Ok(frequent_assistants)
}

pub async fn get_chat_by_message_id(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: &Uuid,
) -> Result<chats::Model, Report> {
    // Find the message to get its chat_id
    let message = Messages::find_by_id(*message_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Message with ID {} not found", message_id))?;

    // Find the chat
    let chat = policy
        .load_chat_model(conn, message.chat_id)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", message.chat_id))?;

    // Authorize that the subject can read this chat
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Read
    )?;

    Ok(chat)
}

/// Update the title_by_summary field of a chat
pub async fn update_chat_summary(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    summary: String,
) -> Result<chats::Model, Report> {
    // Find the chat
    let chat = policy
        .load_chat_model(conn, *chat_id)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    // Authorize the user to update the chat
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    // Update the chat
    let mut chat_active: chats::ActiveModel = chat.clone().into();
    chat_active.title_by_summary = ActiveValue::Set(Some(summary));

    let updated_chat = chat_active.update(conn).await?;

    Ok(updated_chat)
}

/// Update the title_by_user_provided field of a chat.
///
/// If `title_by_user_provided` is `None`, no field changes are applied and
/// the current chat is returned after authorization.
/// If it is `Some(value)`, the field is updated. `Some(None)` clears the title.
pub async fn update_chat_title_by_user_provided(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    title_by_user_provided: Option<String>,
) -> Result<chats::Model, Report> {
    // Find the chat
    let chat = policy
        .load_chat_model(conn, *chat_id)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    // Authorize the user to update the chat
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    // Update the chat
    let mut chat_active: chats::ActiveModel = chat.into();
    chat_active.title_by_user_provided = ActiveValue::Set(title_by_user_provided);

    let updated_chat = chat_active.update(conn).await?;
    Ok(updated_chat)
}

/// Update whether a chat is pinned by its owner. An archived chat cannot be
/// pinned; unpinning one stays allowed.
pub async fn update_chat_is_pinned(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    is_pinned: bool,
) -> Result<chats::Model, Report> {
    let chat = policy
        .load_chat_model(conn, *chat_id)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    if is_pinned && chat.archived_at.is_some() {
        return Err(eyre!(
            "Chat with ID {} is archived and cannot be pinned",
            chat_id
        ));
    }

    let mut chat_active: chats::ActiveModel = chat.into();
    chat_active.is_pinned = ActiveValue::Set(is_pinned);
    Ok(chat_active.update(conn).await?)
}

/// Update whether the model may be offered MCP write tools and client
/// actions in a chat.
pub async fn update_chat_mcp_write_tools_enabled(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    mcp_write_tools_enabled: bool,
) -> Result<chats::Model, Report> {
    let chat = Chats::find_by_id(*chat_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    let mut chat_active: chats::ActiveModel = chat.into();
    chat_active.mcp_write_tools_enabled = ActiveValue::Set(mcp_write_tools_enabled);
    Ok(chat_active.update(conn).await?)
}

/// Replace the set of MCP servers the user switched off for a chat.
pub async fn update_chat_disabled_mcp_server_ids(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    disabled_mcp_server_ids: Vec<String>,
) -> Result<chats::Model, Report> {
    let chat = Chats::find_by_id(*chat_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    let mut chat_active: chats::ActiveModel = chat.into();
    chat_active.disabled_mcp_server_ids =
        ActiveValue::Set(dedup_keep_order(disabled_mcp_server_ids));
    Ok(chat_active.update(conn).await?)
}

/// Replace the set of `server/tool` patterns of MCP tools the user switched
/// off for a chat. Patterns are stored as given: one naming a tool the
/// server no longer exposes is a harmless no-op at generation time.
pub async fn update_chat_disabled_mcp_tools(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    disabled_mcp_tools: Vec<String>,
) -> Result<chats::Model, Report> {
    let chat = Chats::find_by_id(*chat_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    let mut chat_active: chats::ActiveModel = chat.into();
    chat_active.disabled_mcp_tools = ActiveValue::Set(dedup_keep_order(disabled_mcp_tools));
    Ok(chat_active.update(conn).await?)
}

#[derive(Debug, Clone, Deserialize, Serialize, ToSchema)]
#[serde(transparent)]
pub struct EffortChoice(pub Option<crate::config::ModelReasoningEffort>);

/// Merge the named model keys atomically so concurrent model changes compose.
pub async fn update_reasoning_efforts(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: Uuid,
    changes: &std::collections::HashMap<String, EffortChoice>,
) -> Result<chats::Model, Report> {
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat_id.to_string()),
        Action::Update
    )?;
    chats::Model::find_by_statement(sea_orm::Statement::from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        "UPDATE chats SET reasoning_efforts = jsonb_strip_nulls(reasoning_efforts || $2::jsonb) WHERE id = $1 RETURNING *",
        [chat_id.into(), serde_json::to_value(changes)?.into()],
    ))
    .one(conn)
    .await?
    .ok_or_else(|| eyre!("Chat not found"))
}

/// A stored list keeps the caller's order but no repeats, so a client
/// toggling the same row twice cannot grow it.
fn dedup_keep_order(values: Vec<String>) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    values
        .into_iter()
        .filter(|value| seen.insert(value.clone()))
        .collect()
}

/// Terminal outcome of ONE delegated run, using the listing's own expression.
///
/// `None` means the question has no answer yet: the run is live (running with
/// a fresh heartbeat, or parked on an approval), or the chat has no messages
/// at all and so never started. The listing hides that second case too - the
/// join is `INNER` in both - which is deliberate: a badge and a retry gate
/// that read the same run must never disagree about it.
pub async fn delegated_run_outcome_for_chat(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
    generation_stale_after_secs: u64,
) -> Result<Option<String>, Report> {
    #[derive(Debug, FromQueryResult)]
    struct OutcomeRow {
        delegated_run_outcome: Option<String>,
    }

    let sql = format!(
        r#"
        SELECT {outcome_expression} AS "delegated_run_outcome"
        FROM "chats"
        {latest_message_lateral}
        WHERE "chats"."id" = $1
        "#,
        outcome_expression = delegated_run_outcome_expression(generation_stale_after_secs),
        latest_message_lateral = latest_message_lateral(),
    );

    let row = OutcomeRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_DELEGATED_RUN_OUTCOME,
        sql,
        [(*chat_id).into()],
    ))
    .one(conn)
    .await?;

    Ok(row.and_then(|row| row.delegated_run_outcome))
}

/// True while a generation is actively writing to the chat: state `running`
/// with a heartbeat inside the staleness window. A generation whose process
/// died leaves the state behind but stops heartbeating, so it does not count.
///
/// The window is evaluated in the database because the heartbeat is written
/// with the database clock: a pod clock running ahead of it by more than the
/// window would read every live generation as dead.
pub async fn chat_generation_is_running(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
    stale_after_secs: u64,
) -> Result<bool, Report> {
    #[derive(Debug, FromQueryResult)]
    struct RunningRow {
        running: bool,
    }

    let row = RunningRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_CHAT_GENERATION_IS_RUNNING,
        r#"
        SELECT COALESCE(
            "chats"."generation_state" = 'running'
                AND "chats"."generation_heartbeat_at" > now() - make_interval(secs => $2::double precision),
            FALSE
        ) AS "running"
        FROM "chats"
        WHERE "chats"."id" = $1
        "#,
        [(*chat_id).into(), (stale_after_secs as f64).into()],
    ))
    .one(conn)
    .await?;

    Ok(row.is_some_and(|row| row.running))
}

/// Number of the owner's detached delegated runs whose generation is live:
/// running with a fresh heartbeat. Both detached modes count — `background`,
/// whose result never comes back, and `async`, whose result is delivered
/// later — because the cap is about concurrent load, not about how the answer
/// travels. Read without locking, so two dispatches racing the count can both
/// pass a cap built on it — accepted, because such a cap exists to stop
/// runaway fan-out, not to be exact.
///
/// Deliberately not renamed: the name matches the config key
/// `max_concurrent_background_runs`, which is not renamed either.
pub async fn count_running_background_delegated_runs(
    conn: &DatabaseConnection,
    owner_user_id: &str,
    generation_stale_after_secs: u64,
) -> Result<u64, Report> {
    #[derive(Debug, FromQueryResult)]
    struct CountRow {
        count: i64,
    }

    let row = CountRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_COUNT_BACKGROUND_DELEGATED_RUNS,
        r#"
        SELECT COUNT(*) AS "count"
        FROM "chats"
        WHERE "chats"."owner_user_id" = $1
            AND ("chats"."assistant_configuration" #>> '{provenance,kind}') = 'delegation'
            AND ("chats"."assistant_configuration" #>> '{provenance,run_mode}') IN ('background', 'async')
            AND "chats"."generation_state" = 'running'
            AND "chats"."generation_heartbeat_at" > now() - make_interval(secs => $2::double precision)
        "#,
        [
            owner_user_id.into(),
            (generation_stale_after_secs as f64).into(),
        ],
    ))
    .one(conn)
    .await?;

    Ok(row.map_or(0, |row| row.count.max(0) as u64))
}

/// SQL predicate for a chat whose generation has not finished: running with a
/// fresh heartbeat, or stopped on a tool approval the user can still answer.
/// `param_index` binds the staleness window in seconds.
///
/// `pub(crate)` for the delivery backstop sweep, which evaluates exactly this
/// test on the *origin* chat inside its claim compare-and-set: a sweep takes no
/// generation lease of its own, so this predicate is how it asks whether the
/// origin is free. It already treats `awaiting_approval` as busy and already
/// `COALESCE`s the nullable heartbeat, so a second spelling would only be a
/// second thing to keep in step.
pub(crate) fn generation_unfinished_condition(alias: &str, param_index: u8) -> String {
    format!(
        r#"COALESCE(
            {alias}."generation_state" = 'awaiting_approval'
            OR (
                {alias}."generation_state" = 'running'
                AND {alias}."generation_heartbeat_at" > now() - make_interval(secs => ${param_index}::double precision)
            ),
            FALSE
        )"#
    )
}

/// The newest retry child of `retried_chat_id` that has not finished, if one
/// exists.
///
/// One live retry per failed run is the whole bound on a retry storm: a
/// client that offers the button again while the replacement is still running
/// would otherwise let a user fan out arbitrarily many children off one
/// failure.
///
/// The predicate comes from [`generation_unfinished_condition`] rather than
/// being spelled again here, for the reason that function's own doc gives: a
/// second spelling is only a second thing to keep in step. It is widened by
/// the same arm [`archive_delegated_descendants`] uses, and for the same
/// reason: a run's chat row is created a moment BEFORE its generation takes a
/// lease, and that lease write is best-effort - it is deliberately allowed to
/// fail without failing the run. A child matched only by the lease would
/// therefore be invisible here for the whole of `prepare_delegated_chat`'s
/// lineage seeding, and invisible forever if the lease write lost its race
/// with a restart, which would let a second retry through on a run that
/// already has a live replacement. Bounding the extra arm by the staleness
/// window keeps a child stranded by a crashed dispatch from blocking its run's
/// retry for good.
///
/// The check remains ADVISORY, not atomic: nothing serializes this read
/// against the replacement's own INSERT, so two genuinely simultaneous
/// requests can both pass it. That is the same class - and the same accepted
/// trade - as the concurrency-cap pre-check on the retry route, and it is why
/// this is a bound on retry storms rather than a lock.
pub async fn find_working_retry_child(
    conn: &DatabaseConnection,
    retried_chat_id: &Uuid,
    generation_stale_after_secs: u64,
) -> Result<Option<Uuid>, Report> {
    #[derive(Debug, FromQueryResult)]
    struct RetryChildRow {
        id: Uuid,
    }

    let unfinished = generation_unfinished_condition("\"chats\"", 2);
    let sql = format!(
        r#"
        SELECT "chats"."id"
        FROM "chats"
        WHERE ("chats"."assistant_configuration" #>> '{{provenance,retry_of}}') = $1
            AND (
                {unfinished}
                OR (
                    "chats"."generation_state" IS NULL
                    AND "chats"."created_at" > now() - make_interval(secs => $2::double precision)
                )
            )
        ORDER BY "chats"."created_at" DESC
        LIMIT 1
        "#
    );

    let row = RetryChildRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_DELEGATION_RETRY_IN_FLIGHT,
        sql,
        // Bound as TEXT, not as a uuid: `#>>` yields text and the stored value
        // is a JSON string, so a `::uuid` cast on either side would only add a
        // way for the comparison to fail on a malformed envelope.
        [
            retried_chat_id.to_string().into(),
            (generation_stale_after_secs as f64).into(),
        ],
    ))
    .one(conn)
    .await?;

    Ok(row.map(|row| row.id))
}

/// Archive the delegated runs spawned from `chat_id`, and their delegated
/// descendants in turn. A delegated run is an artifact of the conversation
/// that spawned it, so hiding the conversation hides its artifacts — and the
/// age-based deletion of archived chats then reaches them too.
///
/// Unlike the retention pass below, a pin does not protect a run here; the
/// cascade clears it, because an archived chat is never pinned.
///
/// A run whose generation has not finished is left alone: completing into an
/// archived chat is a worse state than a late archive, because every write
/// path into an archived chat — including the tool-approval continuation —
/// then rejects. So is a run created within the staleness window that has no
/// lease at all: dispatch creates the chat a moment before claiming the lease,
/// and a run archived in between would complete into an archived chat too.
/// Skipping a run also stops the walk there, keeping its own descendants
/// reachable. [`auto_archive_stale_delegated_runs`] picks such runs up once
/// they go quiet.
///
/// Scoped to `owner_user_id`: delegation guarantees child owner == origin
/// owner, and a future provenance kind that crosses users must not let one
/// user's archive reach another user's chats.
///
/// Returns the number of runs archived.
pub async fn archive_delegated_descendants(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
    owner_user_id: &str,
    generation_stale_after_secs: u64,
) -> Result<u64, Report> {
    use sea_orm::ConnectionTrait;

    let sql = format!(
        r#"
        WITH RECURSIVE descendants AS (
            SELECT $1::uuid AS id
            UNION
            SELECT "child"."id"
            FROM "chats" AS "child"
            JOIN descendants ON "child"."origin_chat_id" = descendants.id
            WHERE "child"."owner_user_id" = $2
                AND ("child"."assistant_configuration" #>> '{{provenance,kind}}') = 'delegation'
                AND "child"."archived_at" IS NULL
                AND NOT {unfinished}
                AND NOT (
                    "child"."generation_state" IS NULL
                    AND "child"."created_at" > now() - make_interval(secs => $3::double precision)
                )
        )
        UPDATE "chats"
        SET "archived_at" = now(), "is_pinned" = false
        WHERE "chats"."id" IN (SELECT id FROM descendants WHERE id <> $1::uuid)
        "#,
        unfinished = generation_unfinished_condition("\"child\"", 3)
    );

    let result = conn
        .execute_raw(named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_ARCHIVE_DELEGATED_DESCENDANTS,
            sql,
            [
                (*chat_id).into(),
                owner_user_id.into(),
                (generation_stale_after_secs as f64).into(),
            ],
        ))
        .await?;

    Ok(result.rows_affected())
}

/// Archive delegated runs that have gone quiet, independently of whether the
/// chat that spawned them was ever archived. Without this they accumulate
/// forever: listings hide them, so no user ever archives one, so the age-based
/// deletion of archived chats never reaches them.
///
/// Quiet means no unfinished generation, and neither a message nor the chat
/// itself younger than `max_age_days` — continuing a delegated run pushes its
/// retention out, while a run that never got a message ages from its creation,
/// so a child stranded by a crashed dispatch is reached too. The chat's own age
/// is a floor because seeded context keeps the timestamps of the conversation
/// it was copied from, which are older than the run.
///
/// This path ends in deletion, so anything the user said about the run keeps
/// it: a pin, an enabled share link, or a turn they wrote into it themselves.
/// Those are the only signals available for a chat the listings hide.
///
/// `max_age_days` of 0 turns the pass off.
///
/// Returns the number of runs archived.
pub async fn auto_archive_stale_delegated_runs(
    conn: &DatabaseConnection,
    max_age_days: u32,
    generation_stale_after_secs: u64,
) -> Result<u64, Report> {
    use sea_orm::ConnectionTrait;

    if max_age_days == 0 {
        return Ok(0);
    }

    let sql = format!(
        r#"
        UPDATE "chats"
        SET "archived_at" = now()
        WHERE "chats"."archived_at" IS NULL
            AND NOT "chats"."is_pinned"
            AND ("chats"."assistant_configuration" #>> '{{provenance,kind}}') = 'delegation'
            AND ("chats"."assistant_configuration" #>> '{{provenance,adopted_at}}') IS NULL
            -- A result still owed to its origin must outlive the retention
            -- pass: archiving the child here would supersede a delivery the
            -- origin chat is still going to receive. COALESCE because `#>>`
            -- on a missing path is NULL and `NULL NOT IN (…)` is NULL, not
            -- true, which would make every run without a delivery unarchivable.
            AND COALESCE(
                "chats"."assistant_configuration" #>> '{{provenance,result_delivery,state}}',
                ''
            ) NOT IN ('pending', 'claimed')
            AND NOT {unfinished}
            AND NOT EXISTS (
                SELECT 1
                FROM "share_links"
                WHERE "share_links"."resource_type" = 'chat'
                    AND "share_links"."resource_id" = "chats"."id"::text
                    AND "share_links"."enabled"
            )
            AND GREATEST(
                "chats"."created_at",
                (
                    SELECT MAX("m"."created_at")
                    FROM "messages" AS "m"
                    WHERE "m"."chat_id" = "chats"."id"
                )
            ) < now() - make_interval(secs => $2::double precision)
        "#,
        unfinished = generation_unfinished_condition("\"chats\"", 1)
    );

    let result = conn
        .execute_raw(named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_ARCHIVE_STALE_DELEGATED_RUNS,
            sql,
            [
                (generation_stale_after_secs as f64).into(),
                (max_age_days as f64 * 86_400.0).into(),
            ],
        ))
        .await?;

    Ok(result.rows_affected())
}

/// Record that the owner wrote into a delegated run themselves, which takes it
/// out of [`auto_archive_stale_delegated_runs`] for good.
///
/// The run's own turns never come through here: they are driven by the
/// dispatcher rather than by a request from the user.
///
/// The `chat` argument is only the caller's reason to write, never the payload:
/// it was read before the request did its own work, and the child's tail can
/// record a delivery in between. A whole-column rewrite from that snapshot
/// would put the row back the way it looked before the delivery existed, and
/// nothing would ever notice — the recorder has already returned and the run
/// reads as owing nothing. Scoped to `{provenance,adopted_at}` so the write
/// carries the one fact it means, and conditional on the key being absent so a
/// second adoption cannot move the timestamp.
pub async fn mark_delegated_run_adopted(
    conn: &DatabaseConnection,
    chat: &chats::Model,
) -> Result<(), Report> {
    let Some(configuration) = parse_chat_configuration(chat)? else {
        return Ok(());
    };
    let Some(provenance) = configuration.provenance.as_ref() else {
        return Ok(());
    };
    if provenance.kind != ChatProvenanceKind::Delegation || provenance.adopted_at.is_some() {
        return Ok(());
    }
    let adopted_at: DateTimeWithTimeZone = Utc::now().into();

    conn.execute_raw(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_MARK_RUN_ADOPTED,
        format!(
            r#"
            UPDATE "chats"
            SET "assistant_configuration" = jsonb_set(
                "assistant_configuration", '{{provenance,adopted_at}}', $2::jsonb, true)
            WHERE "id" = $1
              AND ("assistant_configuration" #>> '{{provenance,kind}}') = '{delegation}'
              AND ("assistant_configuration" #> '{{provenance,adopted_at}}') IS NULL
            "#,
            delegation = ChatProvenanceKind::Delegation.as_str(),
        ),
        [chat.id.into(), serde_json::to_value(adopted_at)?.into()],
    ))
    .await?;

    Ok(())
}

/// What one branch write did to the origin's outstanding deliveries.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct BranchedDeliveryOutcome {
    /// Children whose delivery went back to `pending` for a second delivery.
    pub requeued: Vec<Uuid>,
    /// Children whose delivery was abandoned: the turn it belonged to is no
    /// longer on the active thread, or it had already been redelivered once.
    pub superseded: Vec<Uuid>,
}

/// Re-queue or abandon the deliveries a branch write knocked off the active
/// thread.
///
/// Edit and regenerate are branch operations: they anchor above the message
/// being replaced, so everything below — including a `task_result` row a
/// finished `async` task was delivered into — falls off the active thread. The
/// task belongs to its origin turn. If that turn is still what the
/// conversation is built on, the result has to reach the new branch, so the
/// delivery goes back to `pending`. If the user rewrote the very turn that
/// spawned it, the result is stale by definition and the record is closed as
/// `superseded(origin_branched)`.
///
/// Re-queued at most once, so a user who keeps branching does not accumulate
/// re-appended results.
///
/// One path-scoped `jsonb_set`, never a read-modify-write of the whole
/// envelope. Every writer of this column works the same way — adoption touches
/// only `{provenance,adopted_at}` and this touches only
/// `{provenance,result_delivery}` — so two of them landing in either order each
/// keep what the other wrote, whatever either had read beforehand. Merging into
/// the stored row rather than replacing it is what makes that true; a whole-
/// envelope write here would reintroduce the race from the other side.
pub async fn requeue_or_supersede_branched_deliveries(
    conn: &DatabaseConnection,
    origin_chat_id: &Uuid,
) -> Result<BranchedDeliveryOutcome, Report> {
    // `origin_chat_id` is a stored generated column with a partial index, so
    // the children lookup is an index scan and everything after it is a
    // recheck over one user's children.
    //
    // `||` merges into the CURRENT stored subobject rather than a copy this
    // process read earlier — that is what makes the write atomic. The
    // `state IN (...)` predicate is the compare-and-set: a row another path
    // moved on between our read and this write is simply skipped.
    let sql = format!(
        r#"
        UPDATE "chats" AS "c"
        SET "assistant_configuration" = jsonb_set(
            "c"."assistant_configuration",
            '{{provenance,result_delivery}}',
            CASE WHEN {requeue_cond} THEN
                (
                    ("c"."assistant_configuration" #> '{{provenance,result_delivery}}')
                        - 'message_id' - 'reaction_message_id' - 'claimed_by' - 'claimed_at'
                )
                || jsonb_build_object(
                    'state', '{pending}',
                    'delivery_id', gen_random_uuid(),
                    'redelivery_of', "c"."assistant_configuration" #> '{{provenance,result_delivery,delivery_id}}',
                    'redeliveries', COALESCE(("c"."assistant_configuration" #>> '{{provenance,result_delivery,redeliveries}}')::int, 0) + 1,
                    'sequence',     COALESCE(("c"."assistant_configuration" #>> '{{provenance,result_delivery,sequence}}')::int, 0) + 1,
                    'attempts', 0,
                    'at', now()
                )
            ELSE
                ("c"."assistant_configuration" #> '{{provenance,result_delivery}}')
                || jsonb_build_object('state', '{superseded}', 'reason', 'origin_branched', 'at', now())
            END)
        WHERE "c"."origin_chat_id" = $1::uuid
          AND ("c"."assistant_configuration" #>> '{{provenance,kind}}') = 'delegation'
          AND ("c"."assistant_configuration" #>> '{{provenance,result_delivery,state}}') IN ('{delivered}', '{reacted}')
          AND ("c"."assistant_configuration" #>> '{{provenance,result_delivery,message_id}}') IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM "messages" AS "tr"
              WHERE "tr"."id" = ("c"."assistant_configuration" #>> '{{provenance,result_delivery,message_id}}')::uuid
                AND "tr"."is_message_in_active_thread"
          )
        RETURNING "c"."id",
                  ("c"."assistant_configuration" #>> '{{provenance,result_delivery,state}}') AS "state"
        "#,
        requeue_cond = r#"
            COALESCE(("c"."assistant_configuration" #>> '{provenance,result_delivery,redeliveries}')::int, 0) = 0
            AND EXISTS (
                SELECT 1 FROM "messages" AS "om"
                WHERE "om"."id" = ("c"."assistant_configuration" #>> '{provenance,origin_message_id}')::uuid
                  AND "om"."is_message_in_active_thread"
            )"#,
        pending = ResultDeliveryState::Pending.as_str(),
        superseded = ResultDeliveryState::Superseded.as_str(),
        delivered = ResultDeliveryState::Delivered.as_str(),
        reacted = ResultDeliveryState::Reacted.as_str(),
    );

    let rows = conn
        .query_all_raw(named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_REDELIVER_BRANCHED_RESULTS,
            sql,
            [(*origin_chat_id).into()],
        ))
        .await?;

    let mut outcome = BranchedDeliveryOutcome::default();
    for row in rows {
        let (Ok(id), Ok(state)) = (
            row.try_get::<Uuid>("", "id"),
            row.try_get::<String>("", "state"),
        ) else {
            continue;
        };
        if state == ResultDeliveryState::Pending.as_str() {
            outcome.requeued.push(id);
        } else {
            outcome.superseded.push(id);
        }
    }
    Ok(outcome)
}

/// Delete a delegated chat that was created but never got a run, along with
/// whatever dispatch already wrote for it (seeded lineage, file join rows).
///
/// Only for the pre-run failure path, and refuses anything that is not a
/// delegated run: an empty child that never ran is noise the user can neither
/// see nor act on, but nothing else may be reached from here.
pub async fn delete_unstarted_delegated_chat(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
) -> Result<(), Report> {
    use sea_orm::TransactionTrait;

    let chat = Chats::find_by_id(*chat_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;
    if !chat_is_delegated_run(&chat) {
        return Err(eyre!("Chat {chat_id} is not a delegated run"));
    }

    let txn = conn.begin().await?;
    messages::Entity::delete_many()
        .filter(messages::Column::ChatId.eq(*chat_id))
        .exec(&txn)
        .await?;
    delete_chat_rows(&txn, chat_id).await?;
    txn.commit().await?;

    Ok(())
}

/// Delete a chat that holds no message, and the file links made for it.
async fn delete_chat_rows(
    txn: &sea_orm::DatabaseTransaction,
    chat_id: &Uuid,
) -> Result<(), Report> {
    crate::db::entity::chat_file_uploads::Entity::delete_many()
        .filter(crate::db::entity::chat_file_uploads::Column::ChatId.eq(*chat_id))
        .exec(txn)
        .await?;
    Chats::delete_by_id(*chat_id).exec(txn).await?;
    Ok(())
}

/// Delete a chat that holds no message, along with the file links made for
/// it, and tell whether it was deleted.
///
/// For a chat a submit created that then saved nothing: one that lost the race
/// to save a re-sent message.
pub async fn delete_chat_if_empty(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
) -> Result<bool, Report> {
    let txn = conn.begin().await?;
    // Locked so no message lands between the check and the delete: a message
    // insert takes a key-share lock on its chat.
    let Some(_chat) = Chats::find_by_id(*chat_id)
        .lock_exclusive()
        .one(&txn)
        .await?
    else {
        return Ok(false);
    };
    let holds_messages = messages::Entity::find()
        .filter(messages::Column::ChatId.eq(*chat_id))
        .one(&txn)
        .await?
        .is_some();
    if holds_messages {
        return Ok(false);
    }
    delete_chat_rows(&txn, chat_id).await?;
    txn.commit().await?;
    Ok(true)
}

/// Archive a chat by setting its archived_at timestamp and clearing its pin.
/// An already-archived chat keeps its original timestamp.
pub async fn archive_chat(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    generation_stale_after_secs: u64,
) -> Result<chats::Model, Report> {
    // Find the chat
    let chat = policy
        .load_chat_model(conn, *chat_id)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    // Authorize the user to update the chat
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    let already_archived = chat.archived_at.is_some();
    let updated_chat = if already_archived && !chat.is_pinned {
        chat
    } else {
        let mut chat_active: chats::ActiveModel = chat.into();
        if !already_archived {
            chat_active.archived_at = ActiveValue::Set(Some(Utc::now().into()));
        }
        chat_active.is_pinned = ActiveValue::Set(false);
        chat_active.update(conn).await?
    };

    archive_delegated_descendants(
        conn,
        &updated_chat.id,
        &updated_chat.owner_user_id,
        generation_stale_after_secs,
    )
    .await?;

    Ok(updated_chat)
}

/// Clear a chat's archived_at timestamp. Descendants archived alongside it
/// stay archived, and no other column is touched.
pub async fn unarchive_chat(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
) -> Result<chats::Model, Report> {
    let chat = Chats::find_by_id(*chat_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Chat with ID {} not found", chat_id))?;

    authorize!(
        policy,
        subject,
        &Resource::Chat(chat.id.to_string()),
        Action::Update
    )?;

    if chat.archived_at.is_none() {
        return Ok(chat);
    }

    // Archiving ended the chat's context approvals; an unarchived chat asks again.
    crate::services::approval_scope::end_for_chat(
        conn,
        chat.id,
        crate::services::approval_scope::END_CHAT_ARCHIVED,
    )
    .await?;
    let mut chat_active: chats::ActiveModel = chat.into();
    chat_active.archived_at = ActiveValue::Set(None);

    Ok(chat_active.update(conn).await?)
}

/// The owner's task chats that are parked and not archived, the ones an
/// archive of everything leaves unable to answer the turn that started them.
pub async fn parked_delegated_chats_for_owner(
    conn: &DatabaseConnection,
    owner_user_id: &str,
) -> Result<Vec<chats::Model>, Report> {
    Ok(Chats::find()
        .filter(chats::Column::OwnerUserId.eq(owner_user_id))
        .filter(chats::Column::ArchivedAt.is_null())
        .filter(chats::Column::GenerationState.eq("awaiting_approval"))
        .filter(chats::Column::OriginChatId.is_not_null())
        .all(conn)
        .await?)
}

/// Archive all non-archived chats for a specific owner user.
///
/// Returns the number of chats that were newly archived.
pub async fn archive_all_unarchived_chats_for_owner(
    conn: &DatabaseConnection,
    owner_user_id: &str,
) -> Result<u64, Report> {
    let now: DateTimeWithTimeZone = Utc::now().into();
    let result = Chats::update_many()
        .set(chats::ActiveModel {
            archived_at: ActiveValue::Set(Some(now)),
            is_pinned: ActiveValue::Set(false),
            ..Default::default()
        })
        .filter(chats::Column::OwnerUserId.eq(owner_user_id))
        .filter(chats::Column::ArchivedAt.is_null())
        .exec(conn)
        .await?;

    Ok(result.rows_affected)
}

/// Get the chat provider ID from the most recent active message in a chat.
/// Returns None if no active messages found or if the message doesn't have generation parameters.
pub async fn get_last_chat_provider_id(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
) -> Result<Option<String>, Report> {
    // Find the most recent active message in the chat that has generation_parameters
    let message = Messages::find()
        .filter(messages::Column::ChatId.eq(*chat_id))
        .filter(messages::Column::IsMessageInActiveThread.eq(true))
        .filter(messages::Column::GenerationParameters.is_not_null())
        .order_by_desc(messages::Column::CreatedAt)
        .one(conn)
        .await?;

    if let Some(message) = message
        && let Some(generation_params_json) = message.generation_parameters
    {
        // Parse the generation_parameters JSON
        let generation_params: GenerationParameters =
            serde_json::from_value(generation_params_json).map_err(|e| {
                eyre!(
                    "Failed to parse generation parameters for message {}: {}",
                    message.id,
                    e
                )
            })?;

        return Ok(generation_params.generation_chat_provider_id);
    }

    Ok(None)
}

/// Parse the assistant configuration from a chat model
///
/// Returns the parsed ChatConfiguration if one is set, or None if not.
pub fn parse_chat_configuration(chat: &chats::Model) -> Result<Option<ChatConfiguration>, Report> {
    if let Some(ref config_json) = chat.assistant_configuration {
        Ok(Some(ChatConfiguration::from_json(config_json)?))
    } else {
        Ok(None)
    }
}

/// Get the assistant configuration for a chat if one is associated
///
/// Returns the full assistant details with files if an assistant is configured for the chat.
/// Returns None if no assistant is configured.
pub async fn get_chat_assistant_configuration(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat: &chats::Model,
) -> Result<Option<crate::models::assistant::AssistantWithFiles>, Report> {
    // Parse chat configuration from chat. An envelope may exist without an
    // assistant binding - a bare task child carries provenance and a task spec
    // but no assistant - so the absent binding resolves to "no assistant"
    // rather than being treated as a missing envelope.
    if let Some(config) = parse_chat_configuration(chat)? {
        let Some(assistant_id) = config.assistant_id else {
            return Ok(None);
        };

        // Get the full assistant details including files
        // Pass allow_archived=true because we need to support existing chats
        // that were created with an assistant that's now archived
        let assistant_with_files = crate::models::assistant::get_assistant_with_files(
            conn,
            policy,
            subject,
            assistant_id,
            true, // Allow archived for existing chats
        )
        .await?;

        return Ok(Some(assistant_with_files));
    }

    Ok(None)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_office_pane_records_its_own_surface() {
        for (platform, expected) in [
            ("outlook", ChatCreatedVia::Outlook),
            ("word", ChatCreatedVia::Word),
            ("excel", ChatCreatedVia::Excel),
            ("powerpoint", ChatCreatedVia::PowerPoint),
            ("addin-neutral", ChatCreatedVia::OfficeAddin),
            ("onenote", ChatCreatedVia::Web),
        ] {
            assert_eq!(ChatCreatedVia::from_platform(platform), expected);
        }
    }

    #[test]
    fn the_api_value_of_every_surface_is_its_column_value() {
        for via in ChatCreatedVia::ALL {
            assert_eq!(serde_json::json!(via), serde_json::json!(via.as_str()));
        }
    }

    #[test]
    fn new_id_to_json_is_byte_identical() {
        // The plain assistant-bound envelope is by far the most common row.
        // Growing `ChatConfiguration` must not rewrite what it serializes to,
        // or every existing row would differ from a freshly written one.
        let assistant_id = Uuid::new_v4();
        let json = ChatConfiguration::new(assistant_id).to_json().unwrap();

        assert_eq!(json, serde_json::json!({ "assistant_id": assistant_id }));
    }

    #[test]
    fn bare_configuration_omits_the_assistant_key_entirely() {
        // Not `{"assistant_id": null}`: the row-state invariant is an absent
        // key, so the generated column stays NULL and the FK is not evaluated.
        let configuration = ChatConfiguration {
            assistant_id: None,
            provenance: None,
            task: Some(TaskSpec {
                expected_output: Some("A number.".to_string()),
                ..TaskSpec::default()
            }),
        };

        let json = configuration.to_json().unwrap();
        assert!(json.get("assistant_id").is_none());
        assert_eq!(json["task"]["expected_output"], "A number.");
    }

    #[test]
    fn legacy_brief_in_provenance_lifts_into_task_and_reserializes_canonically() {
        // A row written before the task spec existed.
        let origin_chat_id = Uuid::new_v4();
        let assistant_id = Uuid::new_v4();
        let stored = serde_json::json!({
            "assistant_id": assistant_id,
            "provenance": {
                "kind": "delegation",
                "origin_chat_id": origin_chat_id,
                "depth": 1,
                "expected_output": "One number per line.",
                "constraints": "Only the attached figures.",
            }
        });

        let configuration = ChatConfiguration::from_json(&stored).unwrap();

        let task = configuration.task.as_ref().expect("brief lifted into task");
        assert_eq!(
            task.expected_output.as_deref(),
            Some("One number per line.")
        );
        assert_eq!(
            task.constraints.as_deref(),
            Some("Only the attached figures.")
        );

        // Re-serializing writes the canonical shape: the brief under `task`,
        // and the legacy keys gone from the provenance envelope.
        let rewritten = configuration.to_json().unwrap();
        assert!(rewritten["provenance"].get("expected_output").is_none());
        assert!(rewritten["provenance"].get("constraints").is_none());
        assert_eq!(rewritten["task"]["expected_output"], "One number per line.");
        assert_eq!(rewritten["provenance"]["kind"], "delegation");
        assert_eq!(
            rewritten["provenance"]["origin_chat_id"],
            stored["provenance"]["origin_chat_id"]
        );
    }

    #[test]
    fn an_explicit_task_wins_over_the_legacy_brief() {
        let stored = serde_json::json!({
            "provenance": {
                "kind": "delegation",
                "depth": 1,
                "expected_output": "stale",
            },
            "task": { "expected_output": "current" }
        });

        let configuration = ChatConfiguration::from_json(&stored).unwrap();

        assert_eq!(
            configuration.task.unwrap().expected_output.as_deref(),
            Some("current")
        );
    }

    #[test]
    fn a_legacy_row_without_a_brief_lifts_no_task() {
        let stored = serde_json::json!({
            "assistant_id": Uuid::new_v4(),
            "provenance": { "kind": "handoff_branch", "depth": 1 }
        });

        let configuration = ChatConfiguration::from_json(&stored).unwrap();

        assert!(configuration.task.is_none());
    }

    /// The listing reads `provenance_kind` straight out of the stored JSON
    /// while the detail route maps it in Rust. Both spellings have to be the
    /// same one, or a client's "is this a delegated run" check would answer
    /// differently depending on which route it came from.
    #[test]
    fn provenance_kind_wire_spelling_matches_the_stored_json() {
        for kind in [
            ChatProvenanceKind::HandoffBranch,
            ChatProvenanceKind::HandoffMove,
            ChatProvenanceKind::Delegation,
        ] {
            assert_eq!(
                serde_json::to_value(kind).unwrap().as_str(),
                Some(kind.as_str()),
            );
        }
    }
}

#[cfg(test)]
mod result_delivery_serde_tests {
    use super::{ChatProvenance, ChatProvenanceKind};

    /// An absent delivery must serialize as an ABSENT key, not as JSON `null`.
    ///
    /// The record compare-and-set is `(… #> '{provenance,result_delivery}') IS
    /// NULL`. `#>` on a missing path returns SQL NULL and the predicate holds;
    /// on a stored JSON `null` it returns jsonb `'null'`, which is not SQL
    /// NULL, so the predicate fails and every delivery silently stops being
    /// recorded behind a `debug!` line. Dropping `skip_serializing_if` from
    /// the field is all it would take.
    #[test]
    fn an_absent_result_delivery_serializes_as_an_absent_key() {
        let provenance = ChatProvenance {
            kind: ChatProvenanceKind::Delegation,
            origin_chat_id: None,
            origin_message_id: None,
            parent_message_id: None,
            origin_assistant_id: None,
            rebase_cutoff: None,
            depth: 1,
            adopted_at: None,
            legacy_expected_output: None,
            legacy_constraints: None,
            run_mode: None,
            result_delivery: None,
            retry_of: None,
        };
        let value = serde_json::to_value(&provenance).expect("serializes");
        assert!(
            value.get("result_delivery").is_none(),
            "the key must be absent, not null: {value}"
        );
    }
}
