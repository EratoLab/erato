use crate::db::entity::messages;
use crate::db::entity::prelude::*;
use crate::metrics_constants::{
    POSTGRES_QUERY_DELEGATION_TOOL_CALL, POSTGRES_QUERY_RESOLVE_SYSTEM_DELIVERED_TIP,
};
use crate::models::file_upload::proxied_preview_url_for_file;
use crate::models::pagination;
use crate::policy::prelude::*;
use crate::query_metrics::named_statement_from_sql_and_values;
use crate::server::api::v1beta::message_streaming::FileContentsForGeneration;
use eyre::{Report, eyre};
use genai::chat::ReasoningItem;
use sea_orm::prelude::*;
use sea_orm::{
    ActiveValue, DatabaseConnection, EntityTrait, FromQueryResult, QueryOrder, QuerySelect,
    TransactionTrait,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value as JsonValue, to_value};
use std::collections::{BTreeMap, HashMap};
use std::fmt;
use utoipa::ToSchema;

/// The effort resolved at admission, including a provider-decided default.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TurnReasoningSettings {
    pub effort: Option<crate::config::ModelReasoningEffort>,
}

/// Provider-only replay data for one Gemini model response, in wire order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GeminiCallBatch {
    pub model: String,
    pub calls: Vec<GeminiCallReplay>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct GeminiCallReplay {
    pub call_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub thought_signatures: Option<Vec<String>>,
}

/// Parameters used for generating a message
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GenerationParameters {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reasoning_settings: Option<TurnReasoningSettings>,
    /// The chat provider ID that was used to generate the message
    #[serde(skip_serializing_if = "Option::is_none")]
    pub generation_chat_provider_id: Option<String>,
    /// Request-scoped context for this generation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub request_context: Option<GenerationRequestContext>,
    /// Facets selected for this generation (facet_id -> enabled), includes all available facets
    #[serde(default)]
    pub selected_facets: HashMap<String, bool>,
    /// The ID of the action facet used for this generation, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_facet_id: Option<String>,
    /// The arguments of the action facet used for this generation, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_facet_args: Option<HashMap<String, String>>,
    /// Who started this generation. Absent means a user did.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub initiator: Option<GenerationInitiator>,
    /// Exact qualified selection and policies, retained across durable stops.
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub client_tools: HashMap<String, erato_config::config::ClientToolConfig>,
    #[serde(default)]
    pub turn_consumption: crate::services::client_operations::TurnConsumption,
}

// Homed here rather than in `services::delegation` because it is a
// wire+persistence type: requests deserialize it and `InputParameters`
// stores it.
/// How a delegated child run relates to the turn that spawned it: `wait`
/// blocks the turn on the child and feeds the result back into it,
/// `background` returns at launch and the child result never re-enters the
/// turn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum DelegationRunMode {
    #[default]
    Wait,
    Background,
}

/// How a delegated run's result gets back to the turn that started it, as
/// persisted on [`crate::models::chat::ChatProvenance`].
///
/// A superset of [`DelegationRunMode`], deliberately kept as its own type: the
/// request wire stays at two variants, so `"async"` in a submit, edit or
/// regenerate body is a deserialization failure rather than a mode a client can
/// ask for. `Wait` is never written - absence means it - so every envelope
/// stored before this type existed deserializes unchanged.
#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    Default,
    Serialize,
    Deserialize,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ProvenanceRunMode {
    #[default]
    Wait,
    Background,
    Async,
}

impl From<DelegationRunMode> for ProvenanceRunMode {
    fn from(mode: DelegationRunMode) -> Self {
        match mode {
            DelegationRunMode::Wait => ProvenanceRunMode::Wait,
            DelegationRunMode::Background => ProvenanceRunMode::Background,
        }
    }
}

impl From<erato_config::config::TaskRunMode> for ProvenanceRunMode {
    fn from(mode: erato_config::config::TaskRunMode) -> Self {
        match mode {
            erato_config::config::TaskRunMode::Wait => ProvenanceRunMode::Wait,
            erato_config::config::TaskRunMode::Async => ProvenanceRunMode::Async,
        }
    }
}

impl ProvenanceRunMode {
    /// True for a run the origin turn does not await. Both detached modes
    /// consume a `max_concurrent_background_runs` slot and both take the
    /// dispatch branch; they differ only in whether the result comes back.
    pub fn is_detached(self) -> bool {
        matches!(
            self,
            ProvenanceRunMode::Background | ProvenanceRunMode::Async
        )
    }

    /// The spelling persisted in provenance and used in tracing fields.
    pub fn as_str(self) -> &'static str {
        match self {
            ProvenanceRunMode::Wait => "wait",
            ProvenanceRunMode::Background => "background",
            ProvenanceRunMode::Async => "async",
        }
    }
}

/// User-provided input context stored on user messages.
///
/// Captures contextual information the user supplied alongside their message,
/// such as action facet payloads (e.g., selected text from Outlook compose).
/// Semantically distinct from `GenerationParameters` which records how the
/// assistant response was produced.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InputParameters {
    /// The action facet ID supplied with this message, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_facet_id: Option<String>,
    /// The action facet arguments supplied with this message, if any.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub action_facet_args: Option<HashMap<String, String>>,
    /// Assistants the user @-mentioned in this message (delegation targets),
    /// if any. Persisted so edit and regenerate replay the mentions.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mentioned_assistant_ids: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub allow_assistant_discovery: bool,
    /// Run mode requested for the delegated runs of this message. Only
    /// `background` is ever written — absence means wait — and it is the
    /// requested mode, not the gate-downgraded one: `allow_background` is
    /// applied at dispatch time, so a replay under a later-enabled gate
    /// honours the user's original choice.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub delegation_run_mode: Option<DelegationRunMode>,
    /// Present on a user row the server appended to deliver a finished
    /// `async` task's result. Absent on everything a person wrote.
    ///
    /// This is what the composition walk keys on to fold a delivered result
    /// into later turns, and what the client keys on to decide whether the
    /// result still needs reacting to.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_result: Option<TaskResultInput>,
    /// The language the user spoke this message in, in conversational audio
    /// mode: a code such as `de`. Never shown; the voice of later turns in
    /// the chat keeps to it when a turn is unclear.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spoken_language: Option<String>,
    /// The spoken reply this message answers, when the user stopped or
    /// talked over its voice before the end. Never shown; one stored in
    /// another shape reads as none rather than hiding the rest.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    pub interrupted_reply: Option<InterruptedReply>,
}

/// What the user heard of a spoken reply whose voice they cut off.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct InterruptedReply {
    /// The reply, as the server checked it.
    pub reply_id: Uuid,
    /// What the voice had said, in its words, as the model is told.
    pub heard: String,
    /// The reply's spoken parts as heard: those the voice reached, the last
    /// up to where it was. The model sees only these of them.
    #[serde(default)]
    pub spoken: Vec<String>,
    /// The reply wrote no written part, so its text parts are what it said.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub text_spoken: bool,
}

/// The marker on a delivered task result's user row.
///
/// Deliberately not the same shape as `ContentPartTaskResult`: that one is the
/// rendered artifact the UI shows, this one is the bookkeeping that ties the
/// row back to the delivery record on the child chat.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ToSchema)]
pub struct TaskResultInput {
    /// Matches `ResultDelivery::delivery_id`; the idempotency key that makes
    /// "has this already been delivered?" answerable with a query.
    pub delivery_id: Uuid,
    pub child_chat_id: Uuid,
    /// The child's assistant row this result came from. Absent when the run
    /// finished but its answer row is gone (`reason = "result_missing"`): the
    /// delivery still happens, because the origin model has to learn the task
    /// failed, but there is no row to point at.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub result_message_id: Option<Uuid>,
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub reason: Option<String>,
    /// Whether the delivery was meant to provoke a reaction turn. A `silent`
    /// result is folded into the user's next message instead.
    pub scheduling: String,
    pub sequence: u32,
}

/// Who started a generation.
///
/// Absent means a person did, so rows written before this existed keep their
/// meaning without a migration.
#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum GenerationInitiator {
    User,
    /// The turn reacting to a delivered task result.
    TaskResult,
}

/// The stored spelling of `GenerationInitiator::TaskResult`, as the
/// re-anchoring walk compares it in SQL. Kept honest by
/// `task_result_initiator_wire_spelling_matches_the_sql_predicate`.
pub const TASK_RESULT_INITIATOR_WIRE: &str = "task_result";

/// Request-scoped context captured for a generation request.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct GenerationRequestContext {
    /// The originating Erato platform for the request.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub platform: Option<String>,
    /// Ready client executors at request time. Older stored requests have none.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub registered_client_tools: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub executor: Option<crate::services::client_operations::ExecutorBinding>,
    /// Bindings sent beside `executor`, one per host context kind, from
    /// `X-Erato-Additional-Executors`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub additional_executors: Vec<crate::services::client_operations::ExecutorBinding>,
    /// Those of the bindings above whose page said the app behind them runs
    /// in strict mode, from `X-Erato-Strict-Mode-Executors`. Never stored: a
    /// stored turn's word would outlive the app it was said of, so every
    /// continuation reads its own request's.
    #[serde(skip)]
    pub strict_mode_executors: Vec<crate::services::client_operations::ExecutorBinding>,
}

impl GenerationRequestContext {
    /// Whether this request's page said the app behind `binding` runs in
    /// strict mode.
    pub fn says_strict_mode(
        &self,
        binding: &crate::services::client_operations::ExecutorBinding,
    ) -> bool {
        self.strict_mode_executors.contains(binding)
    }

    /// Every binding of the turn, the primary first.
    pub fn executors(
        &self,
    ) -> impl Iterator<Item = &crate::services::client_operations::ExecutorBinding> {
        self.executor.iter().chain(&self.additional_executors)
    }

    /// The binding whose host context kind is `kind`, without falling back.
    pub fn executor_for_host(
        &self,
        kind: &str,
    ) -> Option<&crate::services::client_operations::ExecutorBinding> {
        self.executors().find(|binding| {
            binding
                .host_context
                .as_ref()
                .is_some_and(|host| host.kind == kind)
        })
    }

    /// The binding a call of `tool` is routed to: the one serving the tool's
    /// host context, else the primary, as every tool was routed before
    /// additional bindings existed.
    pub fn executor_for_tool(
        &self,
        tool: &crate::config::ClientToolConfig,
    ) -> Option<&crate::services::client_operations::ExecutorBinding> {
        tool.host_context
            .or(tool.durable.as_ref().map(|durable| durable.host_context))
            .and_then(|host| self.executor_for_host(host.as_str()))
            .or(self.executor.as_ref())
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case", tag = "error_type")]
/// Represents different types of errors that can occur during message generation.
pub enum GenerationErrorType {
    /// Content was filtered by the model provider's content policy.
    #[serde(rename = "content_filter")]
    ContentFilter {
        /// Description of why the content was filtered.
        error_description: String,
        /// Additional details about which filters were triggered.
        #[serde(skip_serializing_if = "Option::is_none")]
        filter_details: Option<JsonValue>,
    },
    /// Rate limit was exceeded.
    #[allow(dead_code)]
    #[serde(rename = "rate_limit")]
    RateLimit {
        /// Description of the rate limit error.
        error_description: String,
    },
    /// Model or provider is unavailable.
    #[allow(dead_code)]
    #[serde(rename = "model_unavailable")]
    ModelUnavailable {
        /// Description of the availability issue.
        error_description: String,
    },
    /// Invalid request parameters.
    #[allow(dead_code)]
    #[serde(rename = "invalid_request")]
    InvalidRequest {
        /// Description of what was invalid.
        error_description: String,
    },
    /// Generic error from the model provider.
    #[serde(rename = "provider_error")]
    ProviderError {
        /// Description of the provider error.
        error_description: String,
        /// HTTP status code if available.
        #[serde(skip_serializing_if = "Option::is_none")]
        status_code: Option<u16>,
    },
    /// Generation was aborted because a hallucination loop was detected.
    #[serde(rename = "hallucination_loop")]
    HallucinationLoop {
        /// Description of why generation was aborted.
        error_description: String,
    },
    /// The user's personal generation budget has been reached.
    #[serde(rename = "budget_limit_reached")]
    BudgetLimitReached { error_description: String },
    /// Internal server error.
    #[serde(rename = "internal_error")]
    InternalError {
        /// Description of the internal error.
        error_description: String,
    },
}

/// Token usage keyed by the billing identifier of the model or deployment.
pub type BudgetUsage = BTreeMap<String, BudgetTokenUsage>;

#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    PartialEq,
    Eq,
    Serialize,
    Deserialize,
    ToSchema,
    erato_memory::HeapSize,
)]
pub struct BudgetTokenUsage {
    pub prompt_tokens: u64,
    pub completion_tokens: u64,
    pub total_tokens: u64,
    /// Reported cache reads included in `prompt_tokens`. Omitted when unreported.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub cached_input_tokens: Option<u64>,
    /// Breakdown of the completion tokens.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub reasoning_tokens: Option<u64>,
}

impl BudgetTokenUsage {
    pub(crate) fn from_chat(usage: &genai::chat::Usage) -> Option<Self> {
        let count = |tokens: Option<i32>| tokens.and_then(|tokens| u64::try_from(tokens).ok());
        let prompt = count(usage.prompt_tokens);
        let completion = count(usage.completion_tokens);
        let total = count(usage.total_tokens);
        let reasoning = usage
            .completion_tokens_details
            .as_ref()
            .and_then(|details| count(details.reasoning_tokens));
        let prompt_tokens = prompt.unwrap_or_default();
        let cached_input_tokens = usage
            .prompt_tokens_details
            .as_ref()
            .and_then(|details| count(details.cached_tokens))
            .filter(|&cached| cached <= prompt_tokens);
        prompt
            .or(completion)
            .or(total)
            .or(reasoning)
            .or(cached_input_tokens)?;
        let completion_tokens = completion.or(reasoning).unwrap_or_default();
        Some(Self {
            prompt_tokens,
            completion_tokens,
            total_tokens: total.unwrap_or(prompt_tokens + completion_tokens),
            cached_input_tokens,
            reasoning_tokens: reasoning,
        })
    }

    fn accumulate(&mut self, other: Self) {
        self.prompt_tokens = self.prompt_tokens.saturating_add(other.prompt_tokens);
        self.completion_tokens = self
            .completion_tokens
            .saturating_add(other.completion_tokens);
        self.total_tokens = self.total_tokens.saturating_add(other.total_tokens);
        if let Some(cached) = other.cached_input_tokens {
            self.cached_input_tokens = Some(
                self.cached_input_tokens
                    .unwrap_or_default()
                    .saturating_add(cached),
            );
        }
        if let Some(reasoning) = other.reasoning_tokens {
            self.reasoning_tokens = Some(
                self.reasoning_tokens
                    .unwrap_or_default()
                    .saturating_add(reasoning),
            );
        }
    }
}

/// The budget policy recorded on the assistant message when a request is admitted.
#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum BudgetEnforcement {
    FinishRequest,
    Strict,
}

/// Metadata about the generation process, including usage statistics
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct GenerationMetadata {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub budget_enforcement: Option<BudgetEnforcement>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub submission_outcome: Option<crate::services::submission_correction::SubmissionOutcome>,
    /// Charges incurred on this message, including chat completions and tool calls.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub budget_usage: Option<BudgetUsage>,
    /// Number of prompt tokens used during generation
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_prompt_tokens: Option<u32>,
    /// Number of completion tokens used during generation
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_completion_tokens: Option<u32>,
    /// Total number of tokens used during generation
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_total_tokens: Option<u32>,
    /// Number of reasoning tokens used during generation (e.g., for o1 models)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub used_reasoning_tokens: Option<u32>,
    /// Reasoning summary emitted by the model, persisted separately from assistant text.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_summary: Option<String>,
    /// Provider-native reasoning items required for stateless replay.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_items: Option<Vec<ReasoningItem>>,
    /// Encrypted reasoning items required for stateless Responses API replay.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_item_encrypted_content: Option<Vec<String>>,
    /// Langfuse trace ID for this generation (if Langfuse tracing was enabled)
    #[serde(skip_serializing_if = "Option::is_none")]
    pub langfuse_trace_id: Option<String>,
    /// Whether this generation was stopped before natural completion
    #[serde(skip_serializing_if = "Option::is_none")]
    pub was_aborted: Option<bool>,
    /// The reply wrote no written part: its text is what its voice said,
    /// kept as text so the message is never empty.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub text_spoken: Option<bool>,
    /// Error information if generation failed
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<GenerationErrorType>,
    /// MCP server IDs that were unavailable while preparing this generation.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mcp_servers_unavailable: Option<Vec<String>>,
    /// MCP server IDs skipped because the requesting user had not completed
    /// the server's OAuth authorization. Distinct from unavailable: these
    /// servers work, the user just needs to connect them.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mcp_servers_needing_auth: Option<Vec<String>>,
    /// MCP server IDs whose tools were withheld because the user switched the
    /// server off for this chat. Lets the UI explain why a server was not used.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mcp_servers_disabled_by_user: Option<Vec<String>>,
    /// `server/tool` names of MCP tools withheld because the user switched the
    /// tool off for this chat. Lets the UI explain why a tool was not used.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mcp_tools_disabled_by_user: Option<Vec<String>>,
    /// Set while an approval continuation owes this message its answer, and
    /// cleared by the write that ends the turn. Whether the answer was reached
    /// cannot be read off the row's parts: a turn that says something and then
    /// calls another tool commits that text mid-turn, so a `text` part proves
    /// nothing. Without this, a continuation that died after that commit could
    /// never be retried.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub continuation_in_flight: Option<bool>,
}

/// Role of the message author (as defined by the LLM providers)
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, erato_memory::HeapSize)]
#[serde(rename_all = "lowercase")]
pub enum MessageRole {
    System,
    User,
    Assistant,
    Tool,
}

impl fmt::Display for MessageRole {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            MessageRole::System => write!(f, "system"),
            MessageRole::User => write!(f, "user"),
            MessageRole::Assistant => write!(f, "assistant"),
            MessageRole::Tool => write!(f, "tool"),
        }
    }
}

#[derive(
    Serialize, Deserialize, ToSchema, Clone, Debug, PartialEq, Default, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallStatus {
    /// The provider is still generating arguments; the tool has not run.
    Preparing,
    #[default]
    InProgress,
    Success,
    Error,
}

#[derive(
    Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, Default, erato_memory::HeapSize,
)]
#[serde(default)]
pub struct ToolUse {
    pub tool_call_id: String,
    pub status: ToolCallStatus,
    pub tool_name: String,
    /// Set on MCP calls, label included and description left out: only
    /// approval cards show that.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<ToolDisplayMetadata>,
    pub progress_message: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub progress: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub total: Option<f64>,
    pub input: Option<JsonValue>,
    pub output: Option<JsonValue>,
    /// The links of an MCP result. For the UI only: replay drops it, so the
    /// model never sees it.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    #[schema(nullable = false)]
    pub result_details: Option<ToolResultDetails>,
    /// Why an MCP call ran without an approval card. Absent when the user
    /// decided on a card, the call was refused, on other tools and old rows.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    #[schema(nullable = false)]
    pub allowed_by: Option<ToolAllowedBy>,
    /// Token usage reported by this call.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(value_type = BTreeMap<String, BudgetTokenUsage>, nullable = false)]
    pub budget_usage: Option<BudgetUsage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
}

/// What a tool row keeps of an MCP result besides `output`: at most ten of its
/// links. Its structured content and embedded resources are not kept.
#[derive(
    Debug, Clone, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
pub struct ToolResultDetails {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub links: Vec<ToolResultLink>,
    /// Set by Erato when a call failed without an answer from the tool that
    /// Erato could read: the row's error text is then Erato's, never the
    /// tool's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub failure: Option<ToolCallFailure>,
    /// The interactive view (MCP Apps) the tool declares, set when its server
    /// enables `mcp_apps` and the view was read and accepted for this call.
    // Boxed: it holds the result's `structuredContent` and `_meta`, and most
    // calls have no view.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub view: Option<Box<ToolResultView>>,
    /// Set instead of `view` when the tool declares a view and its server
    /// enables `mcp_apps`, but the view was refused or could not be read.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub view_unavailable: bool,
    /// Set when the prompt-injection guardrail withheld this result from the
    /// model. `output` still holds what the tool returned, for the UI; the
    /// model gets a short note instead, now and on every replay.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub withheld: Option<ToolResultWithheld>,
    /// The pages the server asked the person to open while the call ran (URL
    /// elicitation, MCP 2025-11-25), as the chat shows them again: the
    /// server's message, the page's origin and what became of the request.
    /// Never the URL, which may carry a one-time token.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub elicitations: Vec<ToolElicitationRecord>,
}

/// One URL elicitation a call showed, as kept with the call.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize)]
pub struct ToolElicitationRecord {
    /// Erato's id for the request, the one its live card used.
    pub elicitation_id: Uuid,
    pub server_id: String,
    /// The server's words, display-cleaned.
    pub message: String,
    /// The origin of the page the server asked to open, such as
    /// `https://login.example.net`.
    pub origin: String,
    /// What became of the request by the time the call ended.
    pub outcome: ElicitationOutcome,
}

/// What became of a URL elicitation by the time its call ended.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ElicitationOutcome {
    /// The person opened the page.
    Accepted,
    /// The person declined.
    Declined,
    /// The request ended unanswered: the response was stopped, the call
    /// ended or the server moved on.
    Cancelled,
    /// Nobody answered in time.
    TimedOut,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize)]
pub struct ToolResultWithheld {
    /// The guardrail pattern the result matched.
    pub pattern_id: String,
}

impl ToolResultDetails {
    pub fn failed(failure: ToolCallFailure) -> Self {
        Self {
            failure: Some(failure),
            ..Self::default()
        }
    }
}

/// Where the web app gets a call's view: `GET
/// /api/v1beta/me/mcp_servers/{server_id}/app_view?uri=` answers with its
/// HTML and its `_meta.ui`. The view is shown with the call's `input`, its
/// `output`, `structured_content` and `meta`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolResultView {
    pub server_id: String,
    /// The view's `ui://` URI, as the tool declares it.
    pub uri: String,
    /// The call's `structuredContent`, which a view takes its data from. Kept
    /// only here, for the view: the model reads the call's `output`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false, value_type = Object)]
    pub structured_content: Option<serde_json::Value>,
    /// The result's `_meta` as the server returned it, which the view gets
    /// unchanged with the result. Kept only here, for the view, like
    /// `structured_content`: the model never reads it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false, value_type = Object)]
    pub meta: Option<serde_json::Value>,
}

/// How a call failed when Erato, not the tool, wrote its error.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallFailure {
    /// No answer came back: the tool could not be reached, the connection
    /// broke, or the call timed out. It may or may not have run.
    NoAnswer,
    /// The tool answered, and Erato could not process the answer.
    AnswerUnreadable,
    /// Erato did not run the call.
    NotRun,
    /// A kind from a newer version; clients treat it as no answer.
    #[serde(other)]
    Other,
}

/// A resource link from the result. Only `https` links with a host, without
/// user info and at most 512 bytes long are kept; the name and title are
/// display-cleaned and capped like a tool title.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolResultLink {
    pub uri: String,
    /// The link's host as the URL parser reads it: lowercase, and punycode for
    /// a non-ASCII name, so a lookalike host reads as `xn--…`.
    pub host: String,
    /// Whether `host` is the host of the MCP server's configured URL, ignoring
    /// case and port. Never true for a server without a URL.
    pub matches_server_host: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub title: Option<String>,
}

/// Snapshot of the MCP annotations used to decide whether a tool call needs
/// user approval. The values are normalized to the MCP defaults so an absent
/// annotation remains auditable as the pessimistic interpretation.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
#[serde(rename_all = "camelCase")]
pub struct ToolApprovalAnnotations {
    pub read_only_hint: bool,
    pub destructive_hint: bool,
    pub idempotent_hint: bool,
    pub open_world_hint: bool,
}

/// Inert display text for a tool call, captured with the call: the tool
/// descriptor's text, the server's name and the call's label. Never used to
/// select a tool, evaluate policy or execute a call.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolDisplayMetadata {
    pub title: String,
    /// The frontend message id that translates `title`, set only when the
    /// operator configured the title (`mcp_servers.<id>.tools.<tool>.title` or
    /// `client_tools.<namespace>/<name>.title`); `title` is its fallback.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub title_translation_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    pub description_truncated: bool,
    /// The MCP server as the operator named it, else its id tidied up; never
    /// text from the server itself. Absent on client tools and older rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub server_name: Option<String>,
    /// The configured namespace of a client tool, as an identity the frontend
    /// names. Absent on MCP calls and older rows.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub client_namespace: Option<String>,
    /// The tool's own name on its MCP server, set only when the model calls
    /// it by a name qualified with the server because another server or one
    /// of Erato's own tools has the same name. The call's `tool_name` is then
    /// that qualified name; show this one instead.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub tool_name: Option<String>,
    /// What this call does to what, and where. Absent on client tools and
    /// older rows, which render as before.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    #[schema(nullable = false)]
    pub label: Option<ToolCallLabel>,
    /// Whether the tool is read-only by the annotations the approval policy
    /// read for this call and does not also call itself destructive. Set on
    /// MCP calls by their annotations, and on client tools whose config sets
    /// `read_only`.
    #[serde(
        default,
        skip_serializing_if = "std::ops::Not::not",
        deserialize_with = "readable_flag"
    )]
    pub read_only: bool,
    /// Whether the tool says it reaches nothing outside its server
    /// (`openWorldHint: false`) by the annotations the approval policy read
    /// for this call. Unknown counts as open. Set on MCP calls only.
    #[serde(
        default,
        skip_serializing_if = "std::ops::Not::not",
        deserialize_with = "readable_flag"
    )]
    pub closed_world: bool,
    /// Whether the call is `read_only` and nothing in it or its label does
    /// more than read, so the voice may say that it looks something up on
    /// `server_name`. Set on MCP calls only.
    #[serde(
        default,
        skip_serializing_if = "std::ops::Not::not",
        deserialize_with = "readable_flag"
    )]
    pub plain_read: bool,
}

/// A stored label, result detail or decision note this version cannot read is
/// dropped, never the row: the call then renders as it did before them.
pub(crate) fn readable_or_none<'de, D: serde::Deserializer<'de>, T: serde::de::DeserializeOwned>(
    deserializer: D,
) -> Result<Option<T>, D::Error> {
    let stored = Option::<JsonValue>::deserialize(deserializer)?;
    Ok(stored.and_then(|value| serde_json::from_value(value).ok()))
}

fn readable_flag<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<bool, D::Error> {
    Ok(readable_or_none(deserializer)?.unwrap_or(false))
}

/// What a tool call does to what, and where, read from its arguments by code.
/// The verb and the kind come from closed lists, never from argument text, and
/// every value keeps the pointer it was read through. Shown only: it never
/// decides whether a call needs approval or which decisions a card offers.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallLabel {
    pub action: ToolCallAction,
    pub object_kind: ToolCallObjectKind,
    /// What the call acts on; empty on a `generic` label.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<ToolCallLabelItem>,
    /// The arguments for the generic card: paths into the call's `input` and
    /// how to show each, never the values themselves.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub arguments: Option<ToolArgumentNode>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<ToolCallLabelWarning>,
    pub source: ToolCallLabelSource,
    /// What the call changes, in the same terms on every server. Absent on
    /// older rows, labels with no verb and labels written by hand, which
    /// render as before.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    #[schema(nullable = false)]
    pub change: Option<ToolCallChange>,
    /// What a call that only reads looks at, for words spoken aloud. No card
    /// reads it: a read keeps the label it had before reads had a verb.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    #[schema(nullable = false)]
    pub read: Option<ToolCallRead>,
    /// What people call this call's fields, coded values and tables, by
    /// language tag, from the server's spoken vocabularies, for words spoken
    /// aloud. Keyed by the names as this label carries them: an effect's
    /// `raw_name` and its values' `text`, a read condition's `column` and its
    /// values' `text` (as `table.column` when the condition names one of
    /// several tables; a coded value of an unnamed table has none), a read's
    /// table. No card reads it.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub spoken_names: BTreeMap<String, ToolCallSpokenNames>,
}

/// One language's words for the names a call uses. A name without an entry
/// is not here and is spoken as the card shows it.
#[derive(
    Debug, Clone, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
pub struct ToolCallSpokenNames {
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub fields: BTreeMap<String, String>,
    /// By field, then by value.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub choices: BTreeMap<String, BTreeMap<String, String>>,
    /// What the records of a table are called, in the plural.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub tables: BTreeMap<String, String>,
    /// A field's own natural sentence variants, by sentence type (`changed`,
    /// `set`, `updated`) and then by field, keyed like `fields`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub sentences: BTreeMap<String, BTreeMap<String, String>>,
}

/// A call that only reads, by the rules alone and only where every check a
/// label passes agrees: a search when `item.title` holds the text it looks
/// for, one or a few items when `item.id` names them, otherwise a list.
/// Values are read and resolved as on a label, so a machine ID is named only
/// by `resolved`, and a consent flag or a name the model typed next to an ID
/// is never in it. Its verb, `read`, is in the closed list of actions but is
/// never sent on a label: a read's label keeps `other`.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallRead {
    pub object_kind: ToolCallObjectKind,
    /// `title`: the text it searches for; `id`: what it reads; `target`:
    /// where it looks, such as a folder, a parent or a table. Never fields.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub item: Option<ToolCallLabelItem>,
    /// Conditions narrow what it reads beyond the item, other than paging or
    /// sorting.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub filtered: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub warnings: Vec<ToolCallLabelWarning>,
    /// What a call's one SQL statement reads, when parsing it shows it is
    /// certainly a single plain read; then `item.id` holds the record a
    /// condition on the table's own key names.
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "readable_or_none"
    )]
    #[schema(nullable = false)]
    pub query: Option<ToolCallReadQuery>,
}

/// The parts of a plain SQL read the voice says: the tables, the conditions
/// simple enough to say, and a limit. Names are as the statement wrote them,
/// display-cleaned.
#[derive(
    Debug, Clone, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
pub struct ToolCallReadQuery {
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tables: Vec<String>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub tables_omitted: u32,
    /// Conditions joined by AND that compare one column with values, in the
    /// statement's order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub conditions: Vec<ToolCallReadCondition>,
    /// Conditions it applies beyond `conditions`: past the cap, or not a
    /// simple comparison.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub conditions_omitted: u32,
    /// The most rows it returns, from TOP, LIMIT or FETCH.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub limit: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallReadCondition {
    pub column: String,
    /// The table the column belongs to, when the statement reads several
    /// and names it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub table: Option<String>,
    pub operator: ToolCallReadOperator,
    /// The values it compares with, read as label values: a machine ID is
    /// named only by `resolved`. `between` has two.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<ToolCallLabelValue>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub values_omitted: u32,
}

#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallReadOperator {
    Equals,
    NotEquals,
    Less,
    AtMost,
    Greater,
    AtLeast,
    Contains,
    StartsWith,
    EndsWith,
    IsEmpty,
    IsNotEmpty,
    In,
    NotIn,
    Between,
    /// What an operator from a newer version reads as; never sent.
    #[serde(other)]
    Other,
}

/// What a call changes, described the same way for every server and computed
/// by code from the call's real arguments next to its label: what each value
/// does, how far it reaches, what is lost, and what the card cannot know.
/// Shown only: it never decides whether a call needs approval.
#[derive(
    Debug, Clone, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
pub struct ToolCallChange {
    /// Every value the call writes, in the call's order. Capped; `counts`
    /// counts them all, and `complete` says whether everything was read.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<ToolCallEffect>,
    #[serde(default)]
    pub counts: ToolCallEffectCounts,
    /// Long text the call writes, shown as a block.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub texts: Vec<ToolCallTextChange>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub recipients: Option<ToolCallRecipients>,
    /// Which records or which part of one the call applies to: a filter, or
    /// the values beside content the call marks new, such as a heading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub filter: Option<ToolCallFilter>,
    /// Boolean arguments that change what the call does; only those set.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub flags: Vec<ToolCallFlag>,
    /// Content the card cannot read: SQL, shell, code or an instruction.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub opaque: Vec<ToolCallOpaque>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub batch: Option<ToolCallBatch>,
    /// Where the record lives when no target says so, such as its project
    /// or repository, joined when the call names several; never its table.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub place: Option<String>,
    /// The table or type the record is one of, as the call names it, when
    /// that says more than the label's kind: a card reads it as part of the
    /// kind ("account row", "Namespace"), never as where the record goes.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub table: Option<String>,
    /// The one record the call acts on is named only by a machine ID that no
    /// result in this chat held, every result read whole: a card says the
    /// record was not read here and where its ID is.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub record_unread: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub notes: Vec<ToolCallChangeNote>,
    /// Every value was read and classified. Only then may a card state what
    /// the part it does not show cannot hold.
    #[serde(default)]
    pub complete: bool,
    /// The call set an approval value of its own, which is left out.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub consent_left_out: bool,
    /// Statements past the cap, which the card counts.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub opaque_omitted: u32,
    /// Long texts past the cap, which the card counts.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub texts_omitted: u32,
}

/// One value a call writes and what happens to what is there.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallEffect {
    /// Where the value sits in `input`.
    pub path: String,
    /// A readable name, display-cleaned.
    pub name: String,
    /// The member as written, display-cleaned; the card shows it under see more.
    pub raw_name: String,
    pub effect: ToolCallEffectKind,
    /// The new value, or a list's new values; empty when the value is emptied.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<ToolCallEffectValue>,
    /// List values past the cap.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub omitted: u32,
    /// The value an earlier result in the chat showed; absent when unknown.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub old: Option<ToolCallEffectValue>,
    /// What a replaced list loses, where an earlier result showed the list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub removed: Vec<ToolCallEffectValue>,
    /// What a replaced list keeps, where an earlier result showed the list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub kept: Vec<ToolCallEffectValue>,
    /// What a replaced list gains, where an earlier result showed the list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added: Vec<ToolCallEffectValue>,
    /// The value is a list, whichever effect it has.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub list: bool,
    /// The value only links to another record.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub link: bool,
    /// A name the call gives a record nobody read in this chat (see
    /// `record_unread`): a card reads it as a new value, never as the name of
    /// the record being changed.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub new_name: bool,
    /// The value sits in an object inside the record, such as a record
    /// created with it: its name and codes belong to that object, so spoken
    /// names never apply to it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub nested: bool,
}

/// One value as a card shows it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallEffectValue {
    /// Display-cleaned and capped. For a machine identifier: the name of the
    /// record it stands for, or empty when no result names it.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    /// A machine identifier: the card shows `text`, or a phrase when it is empty.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub machine_id: bool,
    /// What a coded value (`text`, as written) stands for, where the
    /// operator's glossary, the tool's own schema or an earlier result says so.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub meaning: Option<ToolCallValueMeaning>,
}

/// What a coded value stands for, and whose word that is.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallValueMeaning {
    /// Display-cleaned and capped.
    pub label: String,
    pub source: ToolCallValueMeaningSource,
}

/// Whose word a value's meaning is; a card marks every meaning but the
/// glossary's as the tool's claim, an earlier result's included.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallValueMeaningSource {
    /// The operator's glossary for the server.
    Glossary,
    /// An earlier result in the chat paired the value with this label.
    Earlier,
    /// The tool's own input schema or description.
    Tool,
    /// A source from a newer version; clients show the value alone.
    #[serde(other)]
    Other,
}

/// What happens to a value, ranked from most to least to lose.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallEffectKind {
    Emptied,
    ListReplaced,
    /// Items the tool says the call removes from a list; the rest stays.
    ListRemoved,
    /// Items the tool says the call adds to a list; nothing goes.
    ListAdded,
    /// The old value is known and differs.
    Changed,
    /// The old value is unknown.
    Set,
    /// The value equals what an earlier result showed.
    Unchanged,
    /// A value this code cannot classify. Also what a kind from a newer
    /// version reads as.
    #[serde(other)]
    Unreadable,
}

/// How many values a call writes, by effect, including those past the caps.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    ToSchema,
    erato_memory::HeapSize,
)]
pub struct ToolCallEffectCounts {
    #[serde(default)]
    pub emptied: u32,
    #[serde(default)]
    pub list_replaced: u32,
    #[serde(default)]
    pub list_removed: u32,
    #[serde(default)]
    pub list_added: u32,
    #[serde(default)]
    pub changed: u32,
    #[serde(default)]
    pub set: u32,
    #[serde(default)]
    pub unchanged: u32,
    #[serde(default)]
    pub unreadable: u32,
}

/// Long text a call writes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallTextChange {
    pub path: String,
    pub name: String,
    pub raw_name: String,
    /// Its start, display-cleaned; the card reads the rest from `input`.
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    pub lines: u32,
    pub chars: u32,
    /// The text it replaces, where the call says.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub before: Option<ToolCallEffectValue>,
    /// See [`ToolCallEffect::nested`].
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub nested: bool,
}

/// Who a call reaches. Group addresses count as one and are never expanded.
#[derive(
    Debug, Clone, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
pub struct ToolCallRecipients {
    pub total: u32,
    /// One group per recipient member: to, cc, bcc and the like.
    pub groups: Vec<ToolCallRecipientGroup>,
    /// Addresses outside the organisation, as written.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub outside: Vec<String>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub outside_omitted: u32,
    /// Whether `outside` was computed: the signed-in user's domain is known.
    #[serde(default)]
    pub outside_known: bool,
    /// Recipients with no address to check, such as a number or an ID.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub unchecked: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallRecipientGroup {
    pub name: String,
    pub raw_name: String,
    /// To, copy or blind copy, in words a card can say.
    #[serde(default)]
    pub kind: ToolCallRecipientKind,
    pub count: u32,
    /// Every address as written, capped; machine IDs are counted, not listed.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<String>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub omitted: u32,
}

/// How a group of recipients is addressed.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallRecipientKind {
    #[default]
    To,
    Cc,
    Bcc,
}

/// What a filter selects, in words.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallFilter {
    pub path: String,
    /// The filter is empty: every record.
    #[serde(default)]
    pub every_record: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parts: Vec<ToolCallFilterPart>,
    /// A filter written as text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub text: Option<ToolCallEffectValue>,
    /// Conditions past the cap, which the card counts.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub omitted: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallFilterPart {
    pub name: String,
    pub value: ToolCallEffectValue,
    /// The condition asks for an empty value.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub is_empty: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallFlag {
    pub name: String,
    pub raw_name: String,
    pub path: String,
    /// It asks for a dry run: the call says what it would do without doing it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub dry_run: bool,
}

/// Content whose effect only reading it could tell.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallOpaque {
    pub kind: ToolCallOpaqueKind,
    pub name: String,
    pub raw_name: String,
    pub path: String,
    /// Its start, display-cleaned; the card reads the rest from `input`.
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    pub lines: u32,
    /// Risky words found in it, as written in the closed lists. Findings
    /// only: never the verb.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub found: Vec<String>,
    /// A write found in a statement that opens like a read.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub write_inside_read: bool,
}

#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallOpaqueKind {
    Sql,
    Shell,
    Instruction,
    /// Also what a kind from a newer version reads as.
    #[serde(other)]
    Code,
}

/// Several rows in one call.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallBatch {
    pub path: String,
    pub name: String,
    pub total: u32,
    /// Every row writes the same values, ignoring what identifies a row.
    #[serde(default)]
    pub same_change: bool,
    /// The one change every row makes, when `same_change`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub shared: Vec<ToolCallEffect>,
    /// The first rows, deletions first, each with its number in the call.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub rows: Vec<ToolCallBatchRow>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub deletions: u32,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rows_emptying: u32,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rows_replacing_lists: u32,
    /// Rows that remove items from a list, on the tool's word.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rows_removing_from_lists: u32,
    /// Rows per operation, when rows name their own.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub operations: Vec<ToolCallBatchOperation>,
    /// What each field does across the rows, the first ones the batch writes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<ToolCallBatchField>,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub fields_omitted: u32,
    /// Every row was read. Only then may a card say what no row does.
    #[serde(default)]
    pub read_all: bool,
}

/// What one field does across all of a batch's rows.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallBatchField {
    pub name: String,
    pub raw_name: String,
    /// Rows that write the field.
    pub rows: u32,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub emptied: u32,
    #[serde(default, skip_serializing_if = "is_zero")]
    pub lists_replaced: u32,
    /// Rows whose list the tool says has its items removed.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub lists_removed: u32,
    /// Rows whose list the tool says has its items added.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub lists_added: u32,
    /// How many different values the rows write.
    pub distinct: u32,
    /// `distinct` stopped counting at its cap.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub distinct_capped: bool,
    /// The first different values, as examples.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub samples: Vec<ToolCallEffectValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallBatchRow {
    /// The row's position in the call, from 1.
    pub number: u32,
    /// What it is called; absent when only a machine ID identifies it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub name: Option<String>,
    /// `name` came from an earlier result naming a machine ID, not the call.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub name_from_earlier: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub action: Option<ToolCallAction>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub effects: Vec<ToolCallEffect>,
    /// Fields of the row past the cap, which the card counts.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub effects_omitted: u32,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallBatchOperation {
    pub action: ToolCallAction,
    pub count: u32,
}

/// What a card says in a closed sentence: what the tool claims, always as the
/// tool's claim, and what nobody can know.
#[derive(
    Debug,
    Clone,
    Copy,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    Hash,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallChangeNote {
    /// The tool's annotations mark it as destructive.
    MarkedDestructive,
    /// The operator's configuration marks the tool as destructive.
    OperatorMarkedDestructive,
    /// What else goes, and whether it can be restored, is not known.
    DeleteOutcomeUnknown,
    ToolSaysPermanent,
    ToolSaysRestorable,
    ToolSaysReplacesList,
    ToolSaysAddsToList,
    /// Whether a list replaces the current one or adds to it is not known.
    ListReplaceUnknown,
    ToolSaysIgnoredIfMissing,
    /// How many rows the statement or filter touches is not known.
    RowCountUnknown,
    /// Another assistant decides what to do.
    InstructionOutcomeUnknown,
    /// Old values come from earlier results in the chat and may have changed.
    OldValuesFromEarlier,
    /// Every value equals what an earlier result showed.
    NothingChanges,
    /// A note from a newer version; clients skip it.
    #[serde(other)]
    Other,
}

/// What a call does. Reads, and anything none of the verbs fits, are `other`.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    Hash,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallAction {
    Create,
    Update,
    Delete,
    Move,
    Send,
    Comment,
    /// Gives others access: a share, a grant.
    Share,
    /// Runs something the card cannot read: SQL, a command, code, an instruction.
    Run,
    /// Creates or updates, the call does not say which.
    Upsert,
    /// Moves to an archive rather than deleting; a move to the trash is a delete.
    Archive,
    Upload,
    /// Only looks: a search, a get or a list. In the closed list for the
    /// rules' own checks, but never sent on a label: a read keeps the verb
    /// `other`, so a card draws it as before, and its description is
    /// [`ToolCallLabel::read`].
    Read,
    /// Also what a value from a newer version reads as.
    #[default]
    #[serde(other)]
    Other,
}

/// What kind of thing a call acts on.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    Hash,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallObjectKind {
    Page,
    Row,
    Database,
    Folder,
    Note,
    Comment,
    Paragraph,
    Document,
    Email,
    Message,
    Event,
    File,
    Task,
    /// Also what a value from a newer version reads as.
    #[default]
    #[serde(other)]
    Other,
}

/// Who chose a label's pointers. Values are always read by code.
#[derive(
    Debug,
    Clone,
    Copy,
    Default,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    Hash,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallLabelSource {
    /// Written by hand next to one of Erato's own tools.
    OwnMapping,
    /// Generic rules over the tool name and the arguments.
    Rules,
    /// A configured model, choosing among the call's real argument paths.
    Model,
    /// Nothing better is known: the card shows the tool, the server and the
    /// readable arguments. Also what a value from a newer version reads as.
    #[default]
    #[serde(other)]
    Generic,
}

/// Something the card says next to a label.
#[derive(
    Debug,
    Clone,
    Copy,
    Serialize,
    Deserialize,
    PartialEq,
    Eq,
    Hash,
    ToSchema,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallLabelWarning {
    /// The readable arguments leave some out; the raw input has them all.
    ArgumentsTruncated,
    /// A value or field name the label read had invisible characters (such as
    /// bidi controls or zero-width, filler, variation selector or tag
    /// characters) removed; the raw input still has them.
    HiddenCharacters,
    /// A warning from a newer version; clients skip it.
    #[serde(other)]
    Other,
}

/// One thing a call acts on, each part read through its own pointer.
#[derive(
    Debug, Clone, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
pub struct ToolCallLabelItem {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub title: Option<ToolCallLabelSlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub id: Option<ToolCallLabelSlot>,
    /// Where the item goes or lives: a parent, folder, channel or recipient.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub target: Option<ToolCallLabelSlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub before: Option<ToolCallLabelSlot>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub after: Option<ToolCallLabelSlot>,
    /// Key values worth showing, each with its argument's `name`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub fields: Vec<ToolCallLabelSlot>,
}

/// The values one pointer reached in a call's arguments.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallLabelSlot {
    /// A JSON pointer into the call's `input` where `*` stands for every
    /// element. A lookup key, never shown.
    pub pointer: String,
    /// The argument's name, display-cleaned; set on fields.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub name: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub values: Vec<ToolCallLabelValue>,
    /// Values the pointer reached beyond those kept.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub omitted: u32,
}

/// One value as the call wrote it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolCallLabelValue {
    /// Where the value sits in `input`, with indices in place of `*`.
    pub path: String,
    /// Display-cleaned and capped; an object reads as compact JSON.
    pub text: String,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub truncated: bool,
    /// What earlier results in the chat say about this value, never what the
    /// call itself says: on `id`, `target` and `before` the name of the record
    /// the value identifies; on a field of an update, the value the field held
    /// in the record the item's `id` names, where an earlier link shows as its
    /// record's name and never as a raw ID. Absent when no result has it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub resolved: Option<String>,
    /// A machine identifier (see `tool_display::label::machine_id`): a card
    /// never shows `text`, only `resolved` if a name is known, and Technical
    /// details keeps it.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub machine_id: bool,
}

/// One argument in the readable view. A member's name is the last segment of
/// its path; the value is read from `input` at `path`. Both are raw: the
/// reader unescapes the segment and cleans and caps both like other server text.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ToolArgumentNode {
    /// A JSON pointer into `input`; the empty pointer is the whole input.
    pub path: String,
    pub kind: ToolArgumentKind,
    /// A group's members or a list's entries, in argument order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[schema(no_recursion)]
    pub children: Vec<ToolArgumentNode>,
    /// Members or entries left out of `children`.
    #[serde(default, skip_serializing_if = "is_zero")]
    pub omitted: u32,
    /// The member's own name is a machine identifier, which a card does not show.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub machine_name: bool,
}

/// How the readable view shows one argument.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolArgumentKind {
    /// An object.
    Group,
    /// An array.
    List,
    /// An identifier, to show shortened and apart from prose.
    Id,
    /// A machine identifier, which a card does not show: see
    /// `tool_display::label::machine_id`.
    MachineId,
    /// Long or multi-line text, to show as a block.
    Text,
    /// A short string, a number, a boolean or null. Also what a kind from a
    /// newer version reads as.
    #[serde(other)]
    Value,
}

fn is_zero(count: &u32) -> bool {
    *count == 0
}

/// Which surface a durable approval stop belongs to. `McpTool` is the
/// default so rows written before the other kinds existed keep parsing.
#[derive(
    Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolApprovalKind {
    #[default]
    McpTool,
    DelegatedTask,
    TaskPlan,
    /// A per-message tool budget decision: approve doubles the budget,
    /// reject requests an answer without tools, withdraw stops generation.
    ToolCallLimit,
    /// A client tool the user set to ask. `mcp_server_id` carries the tool's
    /// namespace, so `namespace/tool_name` is the key its decision is saved under.
    ClientTool,
    /// One of Erato's own server tools, such as `cancel_reminder`. Its card asks
    /// about what the call does, offers no standing decision, and an approved
    /// call runs when the turn resumes. `display.title` names what the call acts
    /// on and `display.description` when, both in the user's language.
    BuiltinTool,
}

/// What let an MCP call run without asking the user.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ToolAllowedBy {
    /// The approval policy needed no prompt, or the approval gate is off.
    Policy,
    /// The user's saved "always allow" skipped a prompt the policy would ask.
    AlwaysAllow,
    /// A reason from a newer version; the call still ran without a card.
    #[serde(other)]
    Other,
}

/// What a context approval covers besides the call it was given on.
#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum ApprovalScopeCovers {
    /// Every task call of the tool on the document in this pane session.
    Document,
    /// Every task call of the tool in the parent turn.
    Turn,
}

/// What one decision on this item may cover besides the call itself.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ApprovalScope {
    /// The binding's host context kind, e.g. `word_document`.
    pub host_context: String,
    pub covers: ApprovalScopeCovers,
    /// Server-derived; items with the same host context, scope id and tool
    /// share a decision.
    pub scope_id: String,
    /// The scope's last approval ended because the host saw an outside change.
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub changed: bool,
}

/// The gated call a delegated child parked on, copied onto the parent's
/// approval item so the card renders without reading the child's chat.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ChildApprovalRef {
    pub child_chat_id: Uuid,
    pub child_message_id: Uuid,
    pub child_tool_call_id: String,
    pub tool_name: String,
    /// The child call's display. Its label carries no `resolved` values:
    /// those come from the child chat's results, which stay in that chat.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<ToolDisplayMetadata>,
    pub mcp_server_id: String,
    pub input: JsonValue,
    pub annotations: ToolApprovalAnnotations,
    pub preset: String,
    pub requested_at: String,
    /// The child's own `allow_always`. The part's flag describes the part's own
    /// call, which on a `client_tool` part is never bound by the MCP policy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub allow_always: Option<bool>,
    /// What the child's gated call is: `mcp_tool` or `client_tool`. Absent on
    /// items recorded before client tasks could park, which were all MCP.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub kind: Option<ToolApprovalKind>,
    /// Set when the child waits for a client to run its granted call rather
    /// than for a decision. Such an item is never decided: it stays open while
    /// the parent's slot for the child is in progress.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub waiting_for: Option<ChildWaitingFor>,
    /// The child's own request's scope: set when one decision may also cover
    /// the child's later calls of the tool on the same document or turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_scope: Option<ApprovalScope>,
}

/// The durable client operation a waiting child is parked on.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ChildWaitingFor {
    /// The `host_context.kind` of the binding the call waits for, e.g.
    /// `outlook_mailbox`.
    pub host_context: String,
    /// The child's parked attempt; the item settles only once it completed.
    pub attempt_id: Uuid,
}

/// One decision the user owes on a parked turn. A stop carries several of
/// these when a batch parked on more than one call.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ApprovalItem {
    pub approval_id: String,
    pub tool_call_id: String,
    /// The tool as its MCP server or Erato names it: what the card shows and
    /// a standing decision is stored for.
    pub tool_name: String,
    /// The name the model called the tool by, set only where it is not
    /// `tool_name`: a name qualified with the MCP server. The continued call
    /// is stored and replayed under it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub called_as: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<ToolDisplayMetadata>,
    pub input: JsonValue,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub child: Option<ChildApprovalRef>,
    /// The item of an earlier stop on the same message this one replaces: the
    /// user asked for that call to be changed and this is the model's
    /// corrected call of the same tool on the same server.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub replaces_approval_id: Option<String>,
    /// Set when the server itself made this call (the operation) after a
    /// proposal the client checked and accepted: the card is the host's own.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub follows: Option<ChainedApprovalRef>,
}

/// The accepted proposal a server-called operation follows.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ChainedApprovalRef {
    pub proposal_call_id: String,
    /// The user decides on screen: the card needs a tick or a row choice, so
    /// it offers no Always and takes no decision by voice.
    pub decide_on_screen: bool,
    /// The host's short code for why it asks again after it found, while
    /// writing, that the user must confirm something, such as
    /// `whole_document`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub reason: Option<String>,
}

/// A call of the parked batch that was never popped. The parked part is the
/// only record of these, so the continuation has to replay them from here.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct PendingToolCall {
    pub call_id: String,
    pub fn_name: String,
    pub fn_arguments: JsonValue,
}

/// A durable request for user approval before an MCP tool call is executed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartToolApprovalRequest {
    pub tool_call_id: String,
    pub tool_name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub display: Option<ToolDisplayMetadata>,
    pub mcp_server_id: String,
    pub input: JsonValue,
    pub annotations: ToolApprovalAnnotations,
    pub preset: String,
    /// Snapshot the global policy so the client can hide the option when
    /// persistent approval settings are disabled.
    pub allow_always: bool,
    pub requested_at: String,
    #[serde(default)]
    pub kind: ToolApprovalKind,
    /// Every decision this stop covers. An `mcp_tool` or `client_tool` stop
    /// carries its own call first, described by the flat fields above too,
    /// followed by any task children that parked in the same batch, each with
    /// `child` set. Readers must branch per item, not on `kind` alone.
    #[serde(default)]
    pub approvals: Vec<ApprovalItem>,
    #[serde(default)]
    pub pending_tool_calls: Vec<PendingToolCall>,
    /// Set on a delegated task's client tool stop when its decision may cover
    /// the task calls of the tool on the same document or turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_scope: Option<ApprovalScope>,
}

impl ContentPartToolApprovalRequest {
    /// Every decision this stop covers, in the order the calls were made.
    ///
    /// Rows written before `approvals` existed describe their single call in
    /// the flat fields only, so those are projected into one item keyed by the
    /// call id — the same id `gate_mcp_tool_call` now writes.
    pub fn approval_items(&self) -> Vec<ApprovalItem> {
        if !self.approvals.is_empty() {
            return self.approvals.clone();
        }
        vec![ApprovalItem {
            approval_id: self.tool_call_id.clone(),
            tool_call_id: self.tool_call_id.clone(),
            tool_name: self.tool_name.clone(),
            called_as: None,
            display: self.display.clone(),
            input: self.input.clone(),
            child: None,
            replaces_approval_id: None,
            follows: None,
        }]
    }
}

impl ApprovalItem {
    /// The name the model called the tool by.
    pub fn called_name(&self) -> &str {
        self.called_as.as_deref().unwrap_or(&self.tool_name)
    }
}

/// Records a user approval in the assistant message lifecycle.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartToolApproval {
    pub tool_call_id: String,
    #[serde(default)]
    pub always_allow: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub user_tool_approval_setting_id: Option<Uuid>,
    pub approved_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub child_chat_id: Option<Uuid>,
    /// Set when the user allowed the call for its whole document or turn.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub covers: Option<ApprovalScopeCovers>,
    /// The approval row that decision made.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub scope_approval_id: Option<Uuid>,
    /// Set when the user approved by voice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub voice: Option<VoiceDecisionRecord>,
}

/// Records a user rejection in the assistant message lifecycle.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartToolRejection {
    pub tool_call_id: String,
    /// Both fields default, so rejections stored before standing denials
    /// existed still parse.
    #[serde(default)]
    pub never_allow: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub user_tool_approval_setting_id: Option<Uuid>,
    pub rejected_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approval_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub child_chat_id: Option<Uuid>,
    /// Why the call was rejected when the user did not simply deny it:
    /// `withdrawn` when the user took the question back, `change_requested`
    /// when they asked for the call to be different.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The user's words when `reason` is `change_requested`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub change_request: Option<String>,
    /// Set when the user refused by voice.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub voice: Option<VoiceDecisionRecord>,
}

#[derive(
    Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, ToSchema, erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum VoiceDecisionOutcome {
    Approved,
    Refused,
}

/// A piece of the spoken card and what the user had heard of it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct VoiceDecisionPiece {
    pub id: String,
    pub role: crate::services::approval_voice_commands::CardPieceRole,
    pub state: crate::services::approval_voice_commands::CardPieceState,
}

/// How a decision was given by voice, kept with the decision for audits and
/// for tuning. Never the audio. Times are RFC 3339: `matched_at` by the
/// server's clock, the others by the device's.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct VoiceDecisionRecord {
    pub user_id: String,
    pub approval_id: String,
    /// What the card asked about: the call's tool and arguments, hashed.
    pub card_digest: String,
    pub language: String,
    pub pieces: Vec<VoiceDecisionPiece>,
    /// The phrase an approval needed, by its id.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub required_phrase: Option<String>,
    /// The words as matched: the phrase folded, a refusal in lower case,
    /// at most 100 characters.
    pub matched_words: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub match_kind: Option<crate::services::approval_voice_commands::PhraseMatchKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub request_heard_at: Option<String>,
    pub voice_stopped_at: String,
    pub recording_started_at: String,
    pub recording_ended_at: String,
    pub matched_at: String,
    /// How long the speech detector heard speech in the recording.
    pub speech_ms: u32,
    /// The share of the recording's detector frames heard as speech, in
    /// thousandths.
    pub speech_frames_permille: u16,
    /// From the request heard to the first speech of the answer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub answer_latency_ms: Option<u32>,
    pub outcome: VoiceDecisionOutcome,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
#[serde(rename_all = "snake_case")]
#[serde(tag = "content_type")]
pub enum ContentPart {
    CompactionMarker(ContentPartCompactionMarker),
    Text(ContentPartText),
    /// What the voice said for a reply in conversational audio mode, kept
    /// apart from the written answer in the `Text` parts after it. Not part
    /// of the message's text: titles, search, read aloud and exports use the
    /// written answer only.
    Spoken(ContentPartSpoken),
    Reasoning(ContentPartReasoning),
    ToolUse(ToolUse),
    ToolApprovalRequest(ContentPartToolApprovalRequest),
    ClientToolPending(#[heap_size(opaque)] crate::services::client_operations::ClientToolPending),
    ToolApproval(ContentPartToolApproval),
    ToolRejection(ContentPartToolRejection),
    TextFilePointer(ContentPartTextFilePointer),
    ImageFilePointer(ContentPartImageFilePointer),
    AudioFilePointer(ContentPartAudioFilePointer),
    Image(ContentPartImage),
    /// Reference to an action-facet directive that will be rendered fresh
    /// at request-build time. Persisted in `generation_input_messages` as a
    /// metadata-only marker (facet id + invocation args) instead of the
    /// rendered template text — mirrors the `TextFilePointer` pattern.
    /// Action facets are request-scoped: when this marker is loaded as part
    /// of *prior-turn* history, the resolver drops it; for the *current
    /// turn* it renders the template against the current config + args.
    ActionFacetMarker(ContentPartActionFacetMarker),
    /// Reference to the run directive of a delegated chat, resolved the same
    /// way as `ActionFacetMarker`: metadata in the persisted snapshot, text
    /// only in the request about to be sent, dropped when the snapshot is
    /// replayed as prior-turn history.
    DelegationPreambleMarker(ContentPartDelegationPreambleMarker),
    /// Reference to a turn instruction of one type. Resolved like
    /// `ActionFacetMarker`: the text comes from `turn_instructions.<type>`
    /// when the request is built, and the marker is dropped when the snapshot
    /// replays as prior-turn history.
    TurnInstructionMarker(ContentPartTurnInstructionMarker),
    /// The result of an `async` delegated task, delivered back into the chat
    /// the task was started from as a user-role row.
    ///
    /// A user row rather than an assistant one because the model has to react
    /// to it: it is material that arrived, not something the assistant said.
    /// The history walk keeps it (unlike the directive markers above, which
    /// are request-scoped) so later turns can still see what came back.
    TaskResult(ContentPartTaskResult),
}

/// A durable context boundary. Its replacement snapshot is authoritative;
/// this metadata is only for display and retry identification.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartCompactionMarker {
    pub version: u8,
    pub mode: String,
    pub operation_id: Uuid,
    pub summarizer_chat_provider_id: String,
    pub target_chat_provider_id: String,
    pub before_tokens: usize,
    pub after_tokens: usize,
    pub before_files: usize,
    pub after_files: usize,
    pub retained_file_ids: Vec<Uuid>,
    pub dropped_file_ids: Vec<Uuid>,
}

pub fn compaction_marker(
    message: &messages::Model,
) -> Result<Option<ContentPartCompactionMarker>, Report> {
    let parsed = MessageSchema::validate(&message.raw_message)?;
    for part in parsed.content {
        if let ContentPart::CompactionMarker(marker) = part {
            if marker.version != 1
                || marker.mode != "summarize"
                || message.generation_input_messages.is_none()
            {
                return Err(eyre!("Unsupported or incomplete compaction checkpoint"));
            }
            if parsed.role != MessageRole::Assistant {
                return Err(eyre!("Compaction checkpoint must be an assistant message"));
            }
            serde_json::from_value::<GenerationInputMessages>(
                message
                    .generation_input_messages
                    .clone()
                    .expect("checked above"),
            )?;
            return Ok(Some(marker));
        }
    }
    Ok(None)
}

/// The durable stop predicate shared by generation tails and child envelopes.
pub fn is_durable_stop(content: &[ContentPart]) -> bool {
    matches!(
        content.last(),
        Some(ContentPart::ToolApprovalRequest(_) | ContentPart::ClientToolPending(_))
    )
}

/// A delivered task result, as it sits in the conversation.
///
/// `summary` is the child's own answer, already bounded to
/// `delegation.result_max_chars`, and is the only untrusted field here: the
/// rest is written by the server. It is stored RAW — the untrusted-data frame
/// and the safety guidance are applied when the conversation is composed for
/// the model, so the UI can render the answer plainly.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartTaskResult {
    /// The child chat that produced this result; the link the UI offers.
    pub child_chat_id: Uuid,
    /// The `delegate_task` call in the origin turn that started it.
    pub parent_tool_call_id: String,
    /// Terminal status of the run, from the D-K vocabulary.
    pub status: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub reason: Option<String>,
    /// The child's answer, bounded. Untrusted.
    pub summary: String,
    /// Whether `summary` was shortened to fit.
    pub truncated: bool,
    /// Which delivery for this task this is. `0` is the first, and every
    /// further delivery of the same run bumps it — including the answer a
    /// parked `async` run delivers after its card is decided, which is a
    /// SECOND result and not the first one repeated. `redeliveries` is the
    /// field that says "you have seen this before".
    pub sequence: u32,
    /// How many times this same result was delivered again after the origin
    /// branched away from an earlier delivery of it. `0` on every first-time
    /// delivery, including a parked run's follow-up answer.
    #[serde(default)]
    pub redeliveries: u32,
    /// The model the run ran on. Absent on results of runs launched before
    /// the model was recorded.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub model: Option<crate::services::delegation::TaskModelReport>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartText {
    pub text: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartSpoken {
    pub text: String,
}

#[derive(
    Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, Default, erato_memory::HeapSize,
)]
#[serde(default)]
pub struct ContentPartReasoning {
    pub text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub started_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ended_at: Option<String>,
}

impl From<ContentPartText> for String {
    fn from(content: ContentPartText) -> Self {
        content.text
    }
}

impl From<String> for ContentPartText {
    fn from(text: String) -> Self {
        ContentPartText { text }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartAudioFilePointer {
    pub file_upload_id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartTextFilePointer {
    pub file_upload_id: Uuid,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartImageFilePointer {
    pub file_upload_id: Uuid,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub download_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartImage {
    pub content_type: String,
    pub base64_data: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartActionFacetMarker {
    /// Identifier of the action facet whose template should be rendered.
    pub facet_id: String,
    /// Arguments captured at the time of the user's request (e.g. the
    /// selected text for `outlook_rewrite_selection`, the compose body for
    /// `outlook_review_draft`).
    pub args: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartTurnInstructionMarker {
    /// The instruction type, e.g. `spoken_reply`.
    #[schema(value_type = String)]
    pub kind: StoredTurnInstructionKind,
    /// For `spoken_language`: the code of the language the user spoke.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub language: Option<String>,
    /// For `interrupted_reply`: what the user heard of the reply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub heard: Option<String>,
}

/// A type name stored in a snapshot. One the backend no longer knows still
/// reads, so the chat history loads, and resolves to nothing.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, erato_memory::HeapSize)]
#[serde(untagged)]
pub enum StoredTurnInstructionKind {
    Known(erato_config::config::TurnInstructionKind),
    Builtin(BuiltinTurnInstruction),
    Unknown(String),
}

/// A turn instruction whose text is built in, not configured: its wording
/// and the server's handling of the reply change together.
#[derive(
    Debug,
    Clone,
    Copy,
    PartialEq,
    Eq,
    PartialOrd,
    Ord,
    Hash,
    Serialize,
    Deserialize,
    erato_memory::HeapSize,
)]
#[serde(rename_all = "snake_case")]
pub enum BuiltinTurnInstruction {
    /// Write a spoken part in `<spoken>…</spoken>`, then the written answer.
    SpokenAndWritten,
}

/// The structured-brief fields of a delegated run, copied from the chat's
/// provenance envelope at composition time. The preamble template itself is
/// not carried: it is read from the config in force when the marker resolves.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, ToSchema, erato_memory::HeapSize)]
pub struct ContentPartDelegationPreambleMarker {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub expected_output: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub constraints: Option<String>,
    /// How the run relates to its origin turn; the preamble tells a background
    /// delegate its answer is read in place rather than returned, and an async
    /// one that its answer is delivered back later. Absent means awaited, so
    /// markers persisted before the field existed keep rendering the same text.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub run_mode: Option<ProvenanceRunMode>,
}

/// Statistics for a list of messages
#[derive(Debug, Clone)]
pub struct MessageListStats {
    /// Total number of messages in the chat
    pub total_count: i64,
    /// Current offset in the list
    pub current_offset: u64,
    /// Number of messages in the current response
    pub returned_count: usize,
    /// Whether there are more messages available
    pub has_more: bool,
}

/// Schema for validating message structure
///
/// This struct validates that messages have the required fields:
/// - content: string or array of strings
/// - role: either "system" or "user"
/// - name: optional string to identify the participant
///
/// Additional fields beyond these are allowed and will be preserved in the raw JSON.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MessageSchema {
    /// The contents of the message, can be a string or array of strings
    pub content: Vec<ContentPart>,

    /// The role of the message author (system or user)
    pub role: MessageRole,

    /// An optional name for the participant
    #[serde(default)]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,

    /// Additional fields that may be present in the message
    #[serde(flatten)]
    pub additional_fields: std::collections::HashMap<String, JsonValue>,
}

impl MessageSchema {
    /// Validate a JSON value against the MessageSchema
    pub fn validate(json: &JsonValue) -> Result<Self, Report> {
        let message: Self = serde_json::from_value(json.clone())
            .map_err(|e| eyre!("Invalid message format: {}", e))?;
        message.validate_tool_approval_lifecycle()?;
        Ok(message)
    }

    /// Validate the durable approval lifecycle while leaving historical tool
    /// messages (which predate approval content parts) untouched.
    fn validate_tool_approval_lifecycle(&self) -> Result<(), Report> {
        use std::collections::HashMap;

        #[derive(Clone, Copy)]
        enum State {
            Requested,
            /// A child waiting for a client: carried onto later stops, never
            /// decided.
            Waiting,
            Resolved,
        }

        let mut pending: HashMap<String, State> = HashMap::new();
        for part in &self.content {
            match part {
                ContentPart::ToolApprovalRequest(request) => {
                    // A batch park asks about more than one call, and its
                    // per-item decisions have to be able to land on the row.
                    for item in request.approval_items() {
                        let waiting = item
                            .child
                            .as_ref()
                            .is_some_and(|child| child.waiting_for.is_some());
                        let tool_call_id = item.tool_call_id;
                        // Only an UNANSWERED duplicate is a broken row. A
                        // delegated child that stops again puts its origin slot
                        // on a second card, and the slot never moves, so there
                        // is no later `ToolUse` closing the first question.
                        if let Some(State::Requested) = pending.insert(
                            tool_call_id.clone(),
                            if waiting {
                                State::Waiting
                            } else {
                                State::Requested
                            },
                        ) {
                            return Err(eyre!(
                                "Duplicate tool approval request for {}",
                                tool_call_id
                            ));
                        }
                    }
                }
                ContentPart::ToolApproval(approval) => {
                    match pending.get_mut(approval.tool_call_id.as_str()) {
                        Some(state @ State::Requested) => *state = State::Resolved,
                        _ => {
                            return Err(eyre!(
                                "Tool approval without a pending request for {}",
                                approval.tool_call_id
                            ));
                        }
                    }
                }
                ContentPart::ToolRejection(rejection) => {
                    match pending.get_mut(rejection.tool_call_id.as_str()) {
                        Some(state @ State::Requested) => *state = State::Resolved,
                        _ => {
                            return Err(eyre!(
                                "Tool rejection without a pending request for {}",
                                rejection.tool_call_id
                            ));
                        }
                    }
                }
                ContentPart::ToolUse(tool_use) => {
                    if matches!(
                        pending.get(tool_use.tool_call_id.as_str()),
                        Some(State::Resolved)
                    ) {
                        pending.remove(tool_use.tool_call_id.as_str());
                    }
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Convert the schema to a JSON value
    pub fn to_json(&self) -> Result<JsonValue, Report> {
        serde_json::to_value(self).map_err(|e| eyre!("Failed to serialize message: {}", e))
    }

    pub fn full_text(&self) -> String {
        self.content
            .iter()
            .filter_map(|part| match part {
                ContentPart::Text(text) => Some(text.text.as_str()),
                ContentPart::Spoken(_) => None,
                ContentPart::Reasoning(_) => None,
                ContentPart::ToolUse(_) => None,
                ContentPart::ClientToolPending(_) | ContentPart::ToolApprovalRequest(_) => None,
                ContentPart::ToolApproval(_) => None,
                ContentPart::ToolRejection(_) => None,
                ContentPart::TextFilePointer(_) => None,
                ContentPart::ImageFilePointer(_) | ContentPart::AudioFilePointer(_) => None,
                ContentPart::Image(_) => None,
                // Markers are placeholders for the directive resolver and do
                // not contribute to a message's full text representation.
                // A task result is likewise not the user's own words: it is a
                // child's answer that arrived, and letting it through here
                // would let a delegated run write the chat's title.
                ContentPart::ActionFacetMarker(_)
                | ContentPart::DelegationPreambleMarker(_)
                | ContentPart::TurnInstructionMarker(_)
                | ContentPart::TaskResult(_)
                | ContentPart::CompactionMarker(_) => None,
            })
            .collect::<Vec<&str>>()
            .join(" ")
    }
}

impl From<&messages::Model> for Resource {
    fn from(val: &messages::Model) -> Self {
        Resource::Message(val.id.as_hyphenated().to_string())
    }
}

/// The lineage write behind [`submit_message`], with authorization already
/// settled by the caller.
///
/// Takes a transaction it does not own and does not commit, so a caller that
/// must append a row and record the append in the same breath - the task-result
/// delivery, which sets `result_delivery.state = delivered` on the child in the
/// same transaction - cannot half-succeed. Without that the delivery's fence has
/// nothing to bite on: the row commits before the state write, and a sweeper
/// that requeued the claim in between double-inserts.
///
/// "Unchecked" is about authorization only: the schema is still validated here,
/// so no caller can write a malformed row by skipping the public entry point.
/// The only lawful callers are ones that have evaluated the `submit_message`
/// rule themselves; that rule is ownership-only.
#[allow(clippy::too_many_arguments)]
pub(crate) async fn append_message_unchecked(
    txn: &sea_orm::DatabaseTransaction,
    chat_id: &Uuid,
    raw_message: JsonValue,
    previous_message_id: Option<&Uuid>,
    sibling_message_id: Option<&Uuid>,
    generation_input_messages: Option<JsonValue>,
    input_files_ids: &[Uuid],
    generation_parameters_json: Option<JsonValue>,
    generation_metadata_json: Option<JsonValue>,
    input_parameters_json: Option<JsonValue>,
) -> Result<messages::Model, Report> {
    append_message_with_client_id(
        txn,
        chat_id,
        raw_message,
        previous_message_id,
        sibling_message_id,
        generation_input_messages,
        input_files_ids,
        generation_parameters_json,
        generation_metadata_json,
        input_parameters_json,
        None,
    )
    .await
}

/// The name of the unique index on `messages.client_message_id`.
const CLIENT_MESSAGE_ID_INDEX: &str = "messages_client_message_id_key";

/// A submit named a `client_message_id` that a saved message already carries:
/// the request is a re-send of one whose message is on disk.
///
/// Raised by the insert itself, so two submits with the same id that race past
/// any earlier lookup still save one message between them.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClientMessageIdTaken(pub Uuid);

impl fmt::Display for ClientMessageIdTaken {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "A message with client message id {} is already saved",
            self.0
        )
    }
}

impl std::error::Error for ClientMessageIdTaken {}

/// [`append_message_unchecked`], recording the id the client gave the message.
#[allow(clippy::too_many_arguments)]
async fn append_message_with_client_id(
    txn: &sea_orm::DatabaseTransaction,
    chat_id: &Uuid,
    raw_message: JsonValue,
    previous_message_id: Option<&Uuid>,
    sibling_message_id: Option<&Uuid>,
    generation_input_messages: Option<JsonValue>,
    input_files_ids: &[Uuid],
    generation_parameters_json: Option<JsonValue>,
    generation_metadata_json: Option<JsonValue>,
    input_parameters_json: Option<JsonValue>,
    client_message_id: Option<Uuid>,
) -> Result<messages::Model, Report> {
    // Validated again here rather than trusted from the caller: one
    // `from_value` plus a lifecycle loop is cheap, and it makes this safe for
    // a caller that never went through the public entry point.
    MessageSchema::validate(&raw_message)?;

    if let Some(prev_msg_id) = previous_message_id {
        // Find the previous message
        let previous_message = Messages::find_by_id(*prev_msg_id)
            .one(txn)
            .await?
            .ok_or_else(|| eyre!("Previous message with ID {} not found", prev_msg_id))?;

        // Verify that the previous message belongs to the same chat
        if previous_message.chat_id != *chat_id {
            return Err(eyre!(
                "Previous message does not belong to the specified chat"
            ));
        }
    }

    if let Some(sibling_id) = sibling_message_id {
        // Find the sibling message
        let sibling_message = Messages::find_by_id(*sibling_id)
            .one(txn)
            .await?
            .ok_or_else(|| eyre!("Sibling message with ID {} not found", sibling_id))?;

        // Verify that the sibling message belongs to the same chat
        if sibling_message.chat_id != *chat_id {
            return Err(eyre!(
                "Sibling message does not belong to the specified chat"
            ));
        }
    }

    // Step 1: Set all existing thread messages as inactive by default.
    let active_thread_update = messages::ActiveModel {
        is_message_in_active_thread: ActiveValue::Set(false),
        ..Default::default()
    };

    messages::Entity::update_many()
        .set(active_thread_update)
        .filter(messages::Column::ChatId.eq(*chat_id))
        .exec(txn)
        .await
        .map_err(|e| eyre!("Failed to update active thread flags: {}", e))?;

    // Step 2: Identify the lineage that should remain in the active thread.
    let mut active_thread_ids = Vec::new();
    if let Some(prev_msg_id) = previous_message_id {
        let mut current_msg_id = *prev_msg_id;

        // Keep track of visited message IDs to avoid infinite loops
        let mut visited_ids = std::collections::HashSet::new();

        while !visited_ids.contains(&current_msg_id) {
            visited_ids.insert(current_msg_id);
            active_thread_ids.push(current_msg_id);

            // Get the previous message ID
            let message = Messages::find_by_id(current_msg_id)
                .one(txn)
                .await
                .map_err(|e| eyre!("Failed to find message {}: {}", current_msg_id, e))?
                .ok_or_else(|| eyre!("Message with ID {} not found", current_msg_id))?;

            // If there's no previous message, break the loop
            if let Some(prev_id) = message.previous_message_id {
                current_msg_id = prev_id;
            } else {
                break;
            }
        }
    }

    // Step 3: Create and insert the new message
    let new_message = messages::ActiveModel {
        chat_id: ActiveValue::Set(*chat_id),
        raw_message: ActiveValue::Set(raw_message),
        previous_message_id: ActiveValue::Set(previous_message_id.copied()),
        sibling_message_id: ActiveValue::Set(sibling_message_id.copied()),
        is_message_in_active_thread: ActiveValue::Set(true), // New messages are active by default
        generation_input_messages: ActiveValue::Set(generation_input_messages),
        input_file_uploads: ActiveValue::Set(if input_files_ids.is_empty() {
            None
        } else {
            Some(input_files_ids.to_vec())
        }),
        generation_parameters: ActiveValue::Set(generation_parameters_json),
        generation_metadata: ActiveValue::Set(generation_metadata_json),
        input_parameters: ActiveValue::Set(input_parameters_json),
        client_message_id: ActiveValue::Set(client_message_id),
        ..Default::default()
    };

    let created_message = messages::Entity::insert(new_message)
        .exec_with_returning(txn)
        .await
        .map_err(|e| match client_message_id {
            Some(client_message_id) if is_client_message_id_violation(&e) => {
                Report::new(ClientMessageIdTaken(client_message_id))
            }
            _ => eyre!("Failed to insert new message: {}", e),
        })?;

    // Step 4: Reactivate this message and its active lineage.
    active_thread_ids.push(created_message.id);

    if !active_thread_ids.is_empty() {
        let active_thread_update = messages::ActiveModel {
            is_message_in_active_thread: ActiveValue::Set(true),
            ..Default::default()
        };

        messages::Entity::update_many()
            .set(active_thread_update)
            .filter(messages::Column::Id.is_in(active_thread_ids))
            .exec(txn)
            .await
            .map_err(|e| eyre!("Failed to reactivate target active thread messages: {}", e))?;
    }

    Ok(created_message)
}

/// Submit a new message to a chat.
///
/// If `previous_message_id` is specified, the previous message will be queried,
/// and the order_index of the new message will be set to the previous message's order_index + 1.
///
/// If `previous_message_id` is not specified, the order_index will be set to 0.
#[allow(clippy::too_many_arguments)]
pub async fn submit_message(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    raw_message: JsonValue,
    previous_message_id: Option<&Uuid>,
    sibling_message_id: Option<&Uuid>,
    generation_input_messages: Option<GenerationInputMessages>,
    input_files_ids: &[Uuid],
    generation_parameters: Option<GenerationParameters>,
    generation_metadata: Option<GenerationMetadata>,
    input_parameters: Option<InputParameters>,
) -> Result<messages::Model, Report> {
    submit_message_with_client_id(
        conn,
        policy,
        subject,
        chat_id,
        raw_message,
        previous_message_id,
        sibling_message_id,
        generation_input_messages,
        input_files_ids,
        generation_parameters,
        generation_metadata,
        input_parameters,
        None,
    )
    .await
}

/// [`submit_message`], recording the id the client gave the message.
///
/// When a saved message already carries `client_message_id`, nothing is
/// written and the error is a [`ClientMessageIdTaken`].
#[allow(clippy::too_many_arguments)]
pub async fn submit_message_with_client_id(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    raw_message: JsonValue,
    previous_message_id: Option<&Uuid>,
    sibling_message_id: Option<&Uuid>,
    generation_input_messages: Option<GenerationInputMessages>,
    input_files_ids: &[Uuid],
    generation_parameters: Option<GenerationParameters>,
    generation_metadata: Option<GenerationMetadata>,
    input_parameters: Option<InputParameters>,
    client_message_id: Option<Uuid>,
) -> Result<messages::Model, Report> {
    // Validate the message format
    MessageSchema::validate(&raw_message)?;
    let generation_input_messages: Option<JsonValue> =
        generation_input_messages.map(to_value).transpose()?;
    let generation_parameters_json: Option<JsonValue> =
        generation_parameters.map(to_value).transpose()?;
    let generation_metadata_json: Option<JsonValue> =
        generation_metadata.map(to_value).transpose()?;
    let input_parameters_json: Option<JsonValue> = input_parameters.map(to_value).transpose()?;

    // Authorize that the subject can submit messages to this chat
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat_id.as_hyphenated().to_string()),
        Action::SubmitMessage
    )?;

    let txn = conn
        .begin()
        .await
        .map_err(|e| eyre!("Failed to begin transaction: {}", e))?;

    let created_message = append_message_with_client_id(
        &txn,
        chat_id,
        raw_message,
        previous_message_id,
        sibling_message_id,
        generation_input_messages,
        input_files_ids,
        generation_parameters_json,
        generation_metadata_json,
        input_parameters_json,
        client_message_id,
    )
    .await?;

    txn.commit()
        .await
        .map_err(|e| eyre!("Failed to commit transaction: {}", e))?;

    Ok(created_message)
}

/// Whether an insert failed because another row holds its `client_message_id`.
fn is_client_message_id_violation(error: &DbErr) -> bool {
    matches!(
        error.sql_err(),
        Some(sea_orm::SqlErr::UniqueConstraintViolation(message))
            if message.contains(CLIENT_MESSAGE_ID_INDEX)
    )
}

/// The saved message carrying `client_message_id`, whoever wrote it.
///
/// Not authorized: the caller decides what an id written by someone else
/// means for the request in hand.
pub async fn find_message_by_client_message_id<C: ConnectionTrait>(
    conn: &C,
    client_message_id: Uuid,
) -> Result<Option<messages::Model>, Report> {
    Ok(Messages::find()
        .filter(messages::Column::ClientMessageId.eq(client_message_id))
        .one(conn)
        .await?)
}

/// The deepest system-delivered row still on the active thread below
/// `anchor_message_id`, if the chain below the anchor starts with one.
///
/// A client that last saw the assistant row above a delivered task result
/// anchors there; submitting on that anchor would branch the result and the
/// turn that reacted to it off the active thread, because `submit_message`
/// deactivates the whole chat and reactivates only the anchor's ancestors.
/// Walking down past the server's own rows puts the new turn below them
/// instead, and that reactivation then keeps them on the thread for free.
///
/// `None` means "leave the anchor alone": either nothing is below it, or what
/// The newest message on the chat's active thread.
///
/// The row a new message must hang off, so `submit_message`'s lineage walk
/// keeps the thread the user is looking at instead of resetting it to the new
/// row alone. `id` is a uuidv7 default, so the secondary sort is a real
/// tiebreaker for two rows written in the same instant.
pub async fn get_active_thread_tip<C: ConnectionTrait>(
    conn: &C,
    chat_id: &Uuid,
) -> Result<Option<messages::Model>, Report> {
    Ok(Messages::find()
        .filter(messages::Column::ChatId.eq(*chat_id))
        .filter(messages::Column::IsMessageInActiveThread.eq(true))
        .order_by_desc(messages::Column::CreatedAt)
        .order_by_desc(messages::Column::Id)
        .one(conn)
        .await?)
}

/// is below it is a row the user wrote. Branching below a user's own later
/// turn stays a feature.
pub async fn resolve_system_delivered_tip(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
    anchor_message_id: &Uuid,
) -> Result<Option<Uuid>, Report> {
    #[derive(Debug, FromQueryResult)]
    struct TipRow {
        id: Uuid,
    }

    // The join is served by the index on `previous_message_id`; the chat id and
    // the active flag are rechecks over the one row a parent normally has.
    //
    // UNION ALL with a depth cap rather than UNION: `previous_message_id` is a
    // self-referencing FK, so a cycle is representable even though a real chain
    // is two rows. The cap is a stop, not a business rule.
    //
    // The `is_task_result AND role = 'assistant'` clause is load-bearing, not
    // belt-and-braces. Regenerating a reaction rebuilds its generation
    // parameters through the ordinary request path, which writes no
    // `initiator`, so a regenerated reaction carries no marker. Keying on the
    // marker alone would stop the walk one row short and silently deactivate
    // the answer the user just pressed regenerate for.
    let sql = format!(
        r#"
        WITH RECURSIVE chain AS (
            SELECT "m"."id",
                   "m"."created_at",
                   0 AS depth,
                   ("m"."input_parameters"      #>> '{{task_result,delivery_id}}') IS NOT NULL AS is_task_result,
                   ("m"."generation_parameters" #>> '{{initiator}}') = '{initiator}'           AS is_reaction
            FROM "messages" AS "m"
            WHERE "m"."chat_id" = $1::uuid
              AND "m"."previous_message_id" = $2::uuid
              AND "m"."is_message_in_active_thread"
            UNION ALL
            SELECT "c"."id",
                   "c"."created_at",
                   chain.depth + 1,
                   ("c"."input_parameters"      #>> '{{task_result,delivery_id}}') IS NOT NULL,
                   ("c"."generation_parameters" #>> '{{initiator}}') = '{initiator}'
                       OR (chain.is_task_result AND ("c"."raw_message" ->> 'role') = 'assistant')
            FROM "messages" AS "c"
            JOIN chain ON "c"."previous_message_id" = chain.id
            WHERE "c"."chat_id" = $1::uuid
              AND "c"."is_message_in_active_thread"
              AND (chain.is_task_result OR chain.is_reaction)
              AND chain.depth < 64
        )
        SELECT id
        FROM chain
        WHERE is_task_result OR is_reaction
        ORDER BY depth DESC, created_at DESC, id DESC
        LIMIT 1
        "#,
        initiator = TASK_RESULT_INITIATOR_WIRE,
    );

    let row = TipRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_RESOLVE_SYSTEM_DELIVERED_TIP,
        sql,
        [(*chat_id).into(), (*anchor_message_id).into()],
    ))
    .one(conn)
    .await?;

    Ok(row.map(|row| row.id))
}

/// The origin-side `delegate_*` call a delegated child run answers, recovered
/// from the origin chat's persisted messages.
pub struct RecoveredDelegationCall {
    pub message_id: Uuid,
    pub previous_message_id: Option<Uuid>,
    pub tool_call_id: String,
    pub tool_name: String,
    /// The arguments the origin model actually sent. A retry rebuilds its
    /// brief from these rather than from the child, because the child's own
    /// rows are the run's output, not the request that produced it.
    pub input: JsonValue,
}

/// Find the origin message whose tool call dispatched `child_chat_id`.
///
/// The primary key is a JSONB containment probe on the persisted
/// `output.delegate_chat_id`: that marker is written by the server at dispatch
/// and is present on every delegated run ever launched, including runs from
/// before `TaskSpec.parent_tool_call_id` existed.
///
/// `expected_tool_call_id` is the child's own record of which call it answers,
/// when it has one. Supplying it turns a best-effort "newest matching row"
/// pick into an exact match, which matters when one turn dispatched several
/// children and their tool parts live on the same message.
///
/// Active-thread rows are preferred over rows an edit has branched away from,
/// because the live conversation is the one a retry should be parented to.
pub async fn find_delegation_tool_call(
    conn: &DatabaseConnection,
    origin_chat_id: &Uuid,
    child_chat_id: &Uuid,
    expected_tool_call_id: Option<&str>,
) -> Result<Option<RecoveredDelegationCall>, Report> {
    #[derive(Debug, FromQueryResult)]
    struct DelegationCallRow {
        id: Uuid,
        previous_message_id: Option<Uuid>,
        raw_message: JsonValue,
    }

    // Bound as text and cast, rather than handed over as a JSON value: the
    // probe is a literal this function builds, and text is the one binding
    // every driver path agrees about.
    let probe = serde_json::json!([{
        "content_type": "tool_use",
        "output": { "delegate_chat_id": child_chat_id },
    }])
    .to_string();

    let row = DelegationCallRow::find_by_statement(named_statement_from_sql_and_values(
        sea_orm::DatabaseBackend::Postgres,
        POSTGRES_QUERY_DELEGATION_TOOL_CALL,
        r#"
        SELECT "id", "previous_message_id", "raw_message"
        FROM "messages"
        WHERE "chat_id" = $1::uuid
          AND "raw_message" -> 'content' @> $2::jsonb
        ORDER BY "is_message_in_active_thread" DESC, "created_at" DESC
        LIMIT 1
        "#,
        [(*origin_chat_id).into(), probe.into()],
    ))
    .one(conn)
    .await?;

    let Some(row) = row else {
        return Ok(None);
    };

    // Validated rather than plucked straight out of the JSON: the containment
    // probe already proved a matching part exists, and going through the
    // schema means a retry reads the call exactly as the rest of the system
    // does.
    let message = MessageSchema::validate(&row.raw_message)?;
    let recovered = message.content.iter().find_map(|part| {
        let ContentPart::ToolUse(tool_use) = part else {
            return None;
        };
        let delegate_chat_id = tool_use
            .output
            .as_ref()
            .and_then(|output| output.get("delegate_chat_id"))
            .and_then(JsonValue::as_str)
            .and_then(|id| Uuid::parse_str(id).ok())?;
        if delegate_chat_id != *child_chat_id {
            return None;
        }
        if let Some(expected) = expected_tool_call_id
            && tool_use.tool_call_id != expected
        {
            return None;
        }
        let input = tool_use.input.clone()?;
        Some(RecoveredDelegationCall {
            message_id: row.id,
            previous_message_id: row.previous_message_id,
            tool_call_id: tool_use.tool_call_id.clone(),
            tool_name: tool_use.tool_name.clone(),
            input,
        })
    });

    Ok(recovered)
}

/// Get messages for a chat with pagination support.
///
/// This function retrieves messages for a given chat ID, after checking that
/// the subject has read permission for the chat. It supports pagination with
/// limit and offset parameters.
///
/// Returns a tuple of (messages, stats) where:
/// - messages: Vec<messages::Model> - The list of messages
/// - stats: MessageListStats - Statistics about the message list
pub async fn get_chat_messages(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    limit: Option<u64>,
    offset: Option<u64>,
) -> Result<(Vec<messages::Model>, MessageListStats), Report> {
    // Authorize that the subject can read this chat
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat_id.as_hyphenated().to_string()),
        Action::Read
    )?;

    // Owner route: return every branch (no active-thread filter).
    fetch_chat_messages(conn, chat_id, false, limit, offset).await
}

/// Get the shared view of a chat's messages: the active thread only, with
/// branches from edits/regenerations excluded.
///
/// Authorizes via [`Action::SharedRead`], which the policy grants to any
/// logged-in user when chat sharing is enabled and the chat has an enabled
/// share link and is not archived.
pub async fn get_shared_chat_messages(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    chat_id: &Uuid,
    limit: Option<u64>,
    offset: Option<u64>,
) -> Result<(Vec<messages::Model>, MessageListStats), Report> {
    authorize!(
        policy,
        subject,
        &Resource::Chat(chat_id.as_hyphenated().to_string()),
        Action::SharedRead
    )?;

    fetch_chat_messages(conn, chat_id, true, limit, offset).await
}

/// Fetch messages for a chat with pagination support, without any authorization
/// check.
///
/// When `active_thread_only` is true, only messages that are part of the chat's
/// active thread are returned (branches from edits/regenerations are excluded).
async fn fetch_chat_messages(
    conn: &DatabaseConnection,
    chat_id: &Uuid,
    active_thread_only: bool,
    limit: Option<u64>,
    offset: Option<u64>,
) -> Result<(Vec<messages::Model>, MessageListStats), Report> {
    // Set default pagination values
    let limit = limit.unwrap_or(100);
    let offset = offset.unwrap_or(0);

    // Query messages for this chat with pagination, ordered by creation time
    let mut query = Messages::find().filter(messages::Column::ChatId.eq(*chat_id));
    if active_thread_only {
        query = query.filter(messages::Column::IsMessageInActiveThread.eq(true));
    }
    let messages = query
        .order_by_desc(messages::Column::CreatedAt)
        .limit(limit)
        .offset(offset)
        .all(conn)
        .await?;

    // Use our pagination utility to efficiently calculate the total count
    let (total_count, has_more) =
        pagination::calculate_total_count(offset, limit, messages.len(), || async {
            let mut count_query = Messages::find().filter(messages::Column::ChatId.eq(*chat_id));
            if active_thread_only {
                count_query =
                    count_query.filter(messages::Column::IsMessageInActiveThread.eq(true));
            }
            count_query.count(conn).await
        })
        .await?;

    // Create the statistics object
    let stats = MessageListStats {
        total_count: pagination::u64_to_i64_count(total_count),
        current_offset: offset,
        returned_count: messages.len(),
        has_more,
    };

    Ok((messages, stats))
}

pub async fn get_message_by_id(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: &Uuid,
) -> Result<messages::Model, Report> {
    // Find the message
    let message = Messages::find_by_id(*message_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Message with ID {} not found", message_id))?;

    // Authorize that the subject can read this message
    authorize!(
        policy,
        subject,
        &Resource::Chat(message.chat_id.to_string()),
        Action::Read
    )?;

    Ok(message)
}

pub fn get_generation_chat_provider_id_from_message(
    message: &messages::Model,
) -> Result<Option<String>, Report> {
    // The checkpoint's generation parameters identify the auxiliary provider
    // for token accounting. Conversation model selection must retain its target.
    if let Some(marker) = compaction_marker(message)? {
        return Ok(Some(marker.target_chat_provider_id));
    }
    if let Some(generation_params_json) = &message.generation_parameters {
        let generation_params: GenerationParameters =
            serde_json::from_value(generation_params_json.clone()).map_err(|e| {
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

/// An action facet (id + args) as stored in generation parameters.
pub type StoredActionFacet = (String, std::collections::HashMap<String, String>);

/// The action facet (id + args) stored in a message's generation parameters,
/// if any. Used by regenerate to re-apply the facet the original generation
/// ran under when the request doesn't re-send one.
pub fn get_generation_action_facet_from_message(
    message: &messages::Model,
) -> Result<Option<StoredActionFacet>, Report> {
    if let Some(generation_params_json) = &message.generation_parameters {
        let generation_params: GenerationParameters =
            serde_json::from_value(generation_params_json.clone()).map_err(|e| {
                eyre!(
                    "Failed to parse generation parameters for message {}: {}",
                    message.id,
                    e
                )
            })?;
        return Ok(generation_params
            .action_facet_id
            .map(|id| (id, generation_params.action_facet_args.unwrap_or_default())));
    }
    Ok(None)
}

/// The action facet (id + args) stored in a user message's input parameters,
/// if any. Used by edit to re-apply the facet the original user message
/// carried when the edit request doesn't re-send one.
pub fn get_input_action_facet_from_message(
    message: &messages::Model,
) -> Result<Option<StoredActionFacet>, Report> {
    if let Some(input_params_json) = &message.input_parameters {
        let input_params: InputParameters = serde_json::from_value(input_params_json.clone())
            .map_err(|e| {
                eyre!(
                    "Failed to parse input parameters for message {}: {}",
                    message.id,
                    e
                )
            })?;
        return Ok(input_params
            .action_facet_id
            .map(|id| (id, input_params.action_facet_args.unwrap_or_default())));
    }
    Ok(None)
}

pub fn message_allows_assistant_discovery(message: &messages::Model) -> bool {
    message
        .input_parameters
        .as_ref()
        .and_then(|params| params.get("allow_assistant_discovery"))
        .and_then(|value| value.as_bool())
        .unwrap_or(false)
}

/// The assistant mentions stored in a user message's input parameters, if any.
/// Used by regenerate (and edit fallback) to replay the mentions the original
/// message carried when the request doesn't re-send them. Entries that are not
/// valid uuids are skipped.
pub fn get_input_mentioned_assistant_ids_from_message(
    message: &messages::Model,
) -> Result<Option<Vec<Uuid>>, Report> {
    let Some(input_params_json) = &message.input_parameters else {
        return Ok(None);
    };
    let input_params: InputParameters =
        serde_json::from_value(input_params_json.clone()).map_err(|e| {
            eyre!(
                "Failed to parse input parameters for message {}: {}",
                message.id,
                e
            )
        })?;
    Ok(input_params.mentioned_assistant_ids.map(|ids| {
        ids.iter()
            .filter_map(|id| match Uuid::parse_str(id) {
                Ok(parsed) => Some(parsed),
                Err(_) => {
                    tracing::warn!(
                        message_id = %message.id,
                        mentioned_assistant_id = %id,
                        "Skipping unparseable mentioned assistant id"
                    );
                    None
                }
            })
            .collect()
    }))
}

/// The delegation run mode stored in a user message's input parameters, if
/// any. Used by regenerate (and edit fallback) to replay the mode the original
/// message carried when the request doesn't re-send it.
pub fn get_input_delegation_run_mode_from_message(
    message: &messages::Model,
) -> Result<Option<DelegationRunMode>, Report> {
    Ok(input_parameters_of(message)?.and_then(|parameters| parameters.delegation_run_mode))
}

/// What the user heard of the spoken reply a user message answers, when they
/// cut its voice off.
pub fn get_input_interrupted_reply_from_message(
    message: &messages::Model,
) -> Result<Option<InterruptedReply>, Report> {
    Ok(input_parameters_of(message)?.and_then(|parameters| parameters.interrupted_reply))
}

fn input_parameters_of(message: &messages::Model) -> Result<Option<InputParameters>, Report> {
    let Some(input_params_json) = &message.input_parameters else {
        return Ok(None);
    };
    serde_json::from_value(input_params_json.clone())
        .map(Some)
        .map_err(|e| {
            eyre!(
                "Failed to parse input parameters for message {}: {}",
                message.id,
                e
            )
        })
}

/// Resolve a provider for a user message branch by checking the assistant response that follows
/// the user message. Prefer the active-thread assistant sibling; fall back to newest sibling.
pub async fn get_generation_chat_provider_id_for_replaced_user_message(
    conn: &DatabaseConnection,
    user_message_id: &Uuid,
) -> Result<Option<String>, Report> {
    let active_sibling = Messages::find()
        .filter(messages::Column::PreviousMessageId.eq(*user_message_id))
        .filter(messages::Column::GenerationParameters.is_not_null())
        .filter(messages::Column::IsMessageInActiveThread.eq(true))
        .order_by_desc(messages::Column::CreatedAt)
        .one(conn)
        .await?;

    if let Some(message) = active_sibling {
        return get_generation_chat_provider_id_from_message(&message);
    }

    let newest_sibling = Messages::find()
        .filter(messages::Column::PreviousMessageId.eq(*user_message_id))
        .filter(messages::Column::GenerationParameters.is_not_null())
        .order_by_desc(messages::Column::CreatedAt)
        .one(conn)
        .await?;

    if let Some(message) = newest_sibling {
        return get_generation_chat_provider_id_from_message(&message);
    }

    Ok(None)
}

/// PostgreSQL JSONB cannot store U+0000, including in nested tool inputs/results
/// and object keys. Work on decoded strings so literal `\u0000` text survives.
fn remove_json_null_characters(value: &mut JsonValue) {
    match value {
        JsonValue::String(text) => text.retain(|character| character != '\0'),
        JsonValue::Array(items) => {
            for item in items {
                remove_json_null_characters(item);
            }
        }
        JsonValue::Object(object) => {
            for item in object.values_mut() {
                remove_json_null_characters(item);
            }
            if object.keys().any(|key| key.contains('\0')) {
                *object = std::mem::take(object)
                    .into_iter()
                    .map(|(key, value)| (key.replace('\0', ""), value))
                    .collect();
            }
        }
        _ => {}
    }
}

pub async fn update_message_content(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: &Uuid,
    new_content_parts: Vec<ContentPart>,
) -> Result<messages::Model, Report> {
    // Find the message to get its current raw_message and chat_id for authorization
    let message = Messages::find_by_id(*message_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Message with ID {} not found for update", message_id))?;

    // Authorize that the subject can update this message (part of submitting to chat)
    authorize!(
        policy,
        subject,
        &Resource::Chat(message.chat_id.as_hyphenated().to_string()),
        Action::SubmitMessage
    )?;

    let active_model = messages::ActiveModel {
        id: ActiveValue::Set(*message_id),
        raw_message: ActiveValue::Set(updated_assistant_content(
            MessageSchema::validate(&message.raw_message)?,
            new_content_parts,
        )?),
        ..Default::default() // Only update raw_message, preserve other fields
    };

    messages::Entity::update(active_model)
        .exec(conn)
        .await
        .map_err(|e| eyre!("Failed to update message content: {}", e))?;

    // Re-fetch the message to return the updated model
    let updated_message_model = Messages::find_by_id(*message_id)
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Message with ID {} not found after update", message_id))?;

    Ok(updated_message_model)
}

fn updated_assistant_content(
    mut message: MessageSchema,
    content: Vec<ContentPart>,
) -> Result<JsonValue, Report> {
    if message.role != MessageRole::Assistant {
        return Err(eyre!(
            "Attempted to update content of a non-assistant message"
        ));
    }
    message.content = strip_image_urls_from_content(content);
    let mut raw = message.to_json()?;
    remove_json_null_characters(&mut raw);
    Ok(raw)
}

async fn lock_message_for_update(
    conn: &sea_orm::DatabaseTransaction,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: Uuid,
) -> Result<messages::Model, Report> {
    let message = Messages::find_by_id(message_id)
        .lock_exclusive()
        .one(conn)
        .await?
        .ok_or_else(|| eyre!("Message with ID {message_id} not found for update"))?;
    authorize!(
        policy,
        subject,
        &Resource::Chat(message.chat_id.to_string()),
        Action::SubmitMessage
    )?;
    Ok(message)
}

fn add_budget_usage(
    metadata: &mut Option<JsonValue>,
    contributions: &BudgetUsage,
) -> Result<(), Report> {
    let metadata = metadata.get_or_insert_with(|| serde_json::json!({}));
    let mut usage: BudgetUsage = metadata
        .get("budget_usage")
        .filter(|value| !value.is_null())
        .map(|value| serde_json::from_value(value.clone()))
        .transpose()?
        .unwrap_or_default();

    if metadata.get("budget_usage_settlements").is_none() {
        // A message written before settlements had timestamps can still resume.
        // Retain its earlier usage at the message creation time.
        if !usage.is_empty() {
            metadata["budget_usage_at_creation"] = to_value(&usage)?;
        }
        metadata["budget_usage_settlements"] = JsonValue::Array(Vec::new());
    }
    let settlements = metadata["budget_usage_settlements"]
        .as_array_mut()
        .ok_or_else(|| eyre!("Invalid budget usage settlements"))?;
    settlements.push(serde_json::json!({
        "settled_at": chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, false),
        "usage": contributions,
    }));

    for (identifier, counts) in contributions {
        usage
            .entry(identifier.clone())
            .or_default()
            .accumulate(*counts);
    }

    metadata["budget_usage"] = to_value(usage)?;
    Ok(())
}

pub(crate) async fn record_chat_budget_usage(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: Uuid,
    identifier: &str,
    usage: BudgetTokenUsage,
) -> Result<(), Report> {
    let tx = conn.begin().await?;
    let mut message = lock_message_for_update(&tx, policy, subject, message_id).await?;
    add_budget_usage(
        &mut message.generation_metadata,
        &BudgetUsage::from([(identifier.to_owned(), usage)]),
    )?;
    messages::Entity::update(messages::ActiveModel {
        id: ActiveValue::Set(message_id),
        generation_metadata: ActiveValue::Set(message.generation_metadata),
        ..Default::default()
    })
    .exec(&tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

/// Settle a metered tool and charge its usage in the same row write. The saved
/// tool result is the receipt, so writing the same settlement again is safe.
pub(crate) async fn settle_metered_tool_call(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: Uuid,
    call_id: &str,
    content: Vec<ContentPart>,
) -> Result<(), Report> {
    let tx = conn.begin().await?;
    let mut message = lock_message_for_update(&tx, policy, subject, message_id).await?;
    let previous = MessageSchema::validate(&message.raw_message)?;
    if previous.content.iter().any(|part| {
        matches!(part, ContentPart::ToolUse(tool) if tool.tool_call_id == call_id && tool.budget_usage.is_some())
    }) {
        return Ok(());
    }
    let usage = content
        .iter()
        .find_map(|part| match part {
            ContentPart::ToolUse(tool) if tool.tool_call_id == call_id => {
                tool.budget_usage.as_ref()
            }
            _ => None,
        })
        .ok_or_else(|| eyre!("Missing budget usage on settled tool call {call_id}"))?;
    add_budget_usage(&mut message.generation_metadata, usage)?;
    messages::Entity::update(messages::ActiveModel {
        id: ActiveValue::Set(message_id),
        raw_message: ActiveValue::Set(updated_assistant_content(previous, content)?),
        generation_metadata: ActiveValue::Set(message.generation_metadata),
        ..Default::default()
    })
    .exec(&tx)
    .await?;
    tx.commit().await?;
    Ok(())
}

const BUDGET_METADATA_KEYS: &[&str] = &[
    "budget_enforcement",
    "budget_usage",
    "budget_usage_at_creation",
    "budget_usage_settlements",
    "used_prompt_tokens",
    "used_completion_tokens",
    "used_total_tokens",
    "used_reasoning_tokens",
];

/// Carry the committed accounting fields through updates to generation status.
pub(crate) fn preserve_budget_metadata(replacement: &mut JsonValue, stored: Option<&JsonValue>) {
    for &key in BUDGET_METADATA_KEYS {
        if let Some(value) = stored.and_then(|metadata| metadata.get(key)) {
            replacement[key] = value.clone();
        }
    }
}

pub(crate) fn remove_budget_metadata(metadata: &mut JsonValue) {
    if let Some(fields) = metadata.as_object_mut() {
        for key in BUDGET_METADATA_KEYS {
            fields.remove(*key);
        }
    }
}

/// Update the generation metadata for a message.
pub async fn update_message_generation_metadata(
    conn: &DatabaseConnection,
    policy: &PolicyEngine,
    subject: &Subject,
    message_id: &Uuid,
    generation_metadata: GenerationMetadata,
) -> Result<messages::Model, Report> {
    let tx = conn.begin().await?;
    let message = lock_message_for_update(&tx, policy, subject, *message_id).await?;
    let mut generation_metadata_json = to_value(generation_metadata)?;
    preserve_budget_metadata(
        &mut generation_metadata_json,
        message.generation_metadata.as_ref(),
    );

    let active_model = messages::ActiveModel {
        id: ActiveValue::Set(*message_id),
        generation_metadata: ActiveValue::Set(Some(generation_metadata_json)),
        ..Default::default() // Only update generation_metadata, preserve other fields
    };

    let updated_message_model = messages::Entity::update(active_model)
        .exec(&tx)
        .await
        .map_err(|e| eyre!("Failed to update message generation metadata: {}", e))?;
    tx.commit().await?;
    Ok(updated_message_model)
}

/// One input message for an LLM generation.
/// In contrast to the `Message` model, which bundles multiple individual LLM messages, this is closer
/// to the native format of the LLM.
#[derive(Debug, Clone, Serialize, Deserialize, erato_memory::HeapSize)]
pub struct InputMessage {
    pub role: MessageRole,
    pub content: ContentPart,
}

impl InputMessage {
    pub fn full_text(&self) -> String {
        match &self.content {
            ContentPart::Text(content) => content.text.to_string(),
            ContentPart::Spoken(_) => String::new(),
            ContentPart::Reasoning(_) => String::new(),
            ContentPart::ToolUse(_) => String::new(),
            ContentPart::ClientToolPending(_) | ContentPart::ToolApprovalRequest(_) => {
                String::new()
            }
            ContentPart::ToolApproval(_) => String::new(),
            ContentPart::ToolRejection(_) => String::new(),
            ContentPart::TextFilePointer(_) => String::new(),
            ContentPart::ImageFilePointer(_) | ContentPart::AudioFilePointer(_) => String::new(),
            ContentPart::Image(_) => String::new(),
            // Markers are metadata-only; rendering happens in the resolver.
            // A task result renders there too, through the configured result
            // template and inside the untrusted-data frame.
            ContentPart::ActionFacetMarker(_)
            | ContentPart::DelegationPreambleMarker(_)
            | ContentPart::TurnInstructionMarker(_)
            | ContentPart::TaskResult(_)
            | ContentPart::CompactionMarker(_) => String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, erato_memory::HeapSize)]
pub struct GenerationInputMessages {
    pub(crate) messages: Vec<InputMessage>,
}

impl GenerationInputMessages {
    pub fn validate(json: &JsonValue) -> Result<Self, Report> {
        serde_json::from_value(json.clone())
            .map_err(|e| eyre!("Invalid input message format: {}", e))
    }
}

/// Action-facet templates (e.g. `outlook_review_draft`,
/// `outlook_rewrite_selection`) prefix every rendered prompt with the
/// literal string `"FOR THIS MESSAGE ONLY:"`. They are request-scoped and
/// must never replay into later turns — when they do, the model sees
/// multiple competing format directives in the same chat request and
/// drifts. We filter on the prefix rather than a sentinel marker so this
/// also cleans up history rows already saved before the filter existed,
/// without requiring a DB migration.
fn is_action_facet_system_message(message: &InputMessage) -> bool {
    if !matches!(message.role, MessageRole::System) {
        return false;
    }
    if let ContentPart::Text(ContentPartText { text }) = &message.content {
        return text.trim_start().starts_with("FOR THIS MESSAGE ONLY:");
    }
    false
}

/// Helper function to determine if a file is an image based on its extension
pub(crate) fn is_image_file(filename: &str) -> bool {
    if let Some(extension) = filename.rsplit('.').next() {
        matches!(
            extension.to_lowercase().as_str(),
            "jpg" | "jpeg" | "png" | "gif" | "webp" | "bmp" | "svg" | "tiff" | "tif" | "ico"
        )
    } else {
        false
    }
}

/// For now retrieves the last `n` (= default 10) messages in the chat to serve as input for generating the next message.
/// Supports both a global system prompt and an optional assistant-specific prompt.
pub async fn get_generation_input_messages_by_previous_message_id(
    conn: &DatabaseConnection,
    system_prompt: Option<String>,
    assistant_prompt: Option<String>,
    previous_message_id: &Uuid,
    num_previous_messages: Option<usize>,
    new_generation_files: Vec<FileContentsForGeneration>,
) -> Result<GenerationInputMessages, Report> {
    let num_previous_messages = num_previous_messages.unwrap_or(10);
    let mut messages_to_process: Vec<messages::Model> = vec![];
    let mut base_history: Option<GenerationInputMessages> = None;
    let mut current_message_id_opt = Some(*previous_message_id);

    while let Some(current_message_id) = current_message_id_opt {
        // Traverse the chat history, until we have `num_previous_messages` messages, or we reach the first message
        if messages_to_process.len() >= num_previous_messages {
            break;
        }

        let message = Messages::find_by_id(current_message_id)
            .one(conn)
            .await?
            .ok_or_else(|| eyre!("Message with ID {} not found", current_message_id))?;

        current_message_id_opt = message.previous_message_id;

        if let Some(gen_input_json) = &message.generation_input_messages {
            let validated = GenerationInputMessages::validate(gen_input_json)?;
            // Strip per-turn action-facet System messages that pollute prior
            // turns' snapshots. Each action-facet directive is request-scoped
            // ("FOR THIS MESSAGE ONLY") and must not leak into later turns —
            // when it does, the model sees competing format directives from
            // past turns and the current turn, and drifts toward whichever
            // pattern its history-bias prefers (typically the older one).
            let filtered = GenerationInputMessages {
                messages: validated
                    .messages
                    .into_iter()
                    .filter(|msg| !is_action_facet_system_message(msg))
                    .collect(),
            };
            base_history = Some(filtered);
            messages_to_process.push(message);
            break; // Found anchor
        } else {
            messages_to_process.push(message);
        }
    }

    // `messages_to_process` is in reverse chronological order. Reverse it to process chronologically.
    messages_to_process.reverse();

    // Start with the base history if we found one.
    let mut input_messages: Vec<InputMessage> = if let Some(history) = base_history {
        history.messages
    } else {
        vec![]
    };

    // Process the collected messages and add their content to the input_messages.
    for message in messages_to_process {
        let parsed_raw_message = MessageSchema::validate(&message.raw_message)?;
        for content_part in parsed_raw_message.content {
            input_messages.push(InputMessage {
                role: parsed_raw_message.role.clone(),
                content: content_part,
            });
        }
    }

    // Add system prompts if not already present
    // Only add prompts if there are no system messages in the input messages yet
    if !input_messages.iter().any(|m| m.role == MessageRole::System) {
        let mut prompts_to_add = vec![];

        // First add the global system prompt if present
        if let Some(prompt) = system_prompt {
            prompts_to_add.push(InputMessage {
                role: MessageRole::System,
                content: ContentPart::Text(ContentPartText { text: prompt }),
            });
        }

        // Then add the assistant prompt as a second system message if present
        if let Some(prompt) = assistant_prompt {
            prompts_to_add.push(InputMessage {
                role: MessageRole::System,
                content: ContentPart::Text(ContentPartText { text: prompt }),
            });
        }

        // Insert all prompts at the beginning
        for (i, prompt) in prompts_to_add.into_iter().enumerate() {
            input_messages.insert(i, prompt);
        }
    }

    // Now add the new generation files to the input messages as file pointers
    // The actual content extraction/encoding will happen JIT when preparing for LLM generation
    for file in new_generation_files {
        let content = if is_image_file(&file.filename) {
            ContentPart::ImageFilePointer(ContentPartImageFilePointer {
                file_upload_id: file.id,
                download_url: None,
                preview_url: None,
            })
        } else {
            ContentPart::TextFilePointer(ContentPartTextFilePointer {
                file_upload_id: file.id,
            })
        };

        input_messages.push(InputMessage {
            role: MessageRole::User,
            content,
        });
    }

    Ok(GenerationInputMessages {
        messages: input_messages,
    })
}

/// Remove request-scoped URLs from image pointers before storing them.
pub fn strip_image_urls_from_content(content: Vec<ContentPart>) -> Vec<ContentPart> {
    content
        .into_iter()
        .map(|part| match part {
            ContentPart::AudioFilePointer(mut pointer) => {
                pointer.download_url = None;
                ContentPart::AudioFilePointer(pointer)
            }
            ContentPart::ImageFilePointer(pointer) => {
                ContentPart::ImageFilePointer(ContentPartImageFilePointer {
                    file_upload_id: pointer.file_upload_id,
                    download_url: None,
                    preview_url: None,
                })
            }
            other => other,
        })
        .collect()
}

/// Regenerate presigned URLs for ImageFilePointer content parts.
///
/// This function takes message content and hydrates fresh presigned URLs for any
/// ImageFilePointer content parts, without relying on URLs stored in the database.
pub async fn regenerate_image_urls_in_content(
    conn: &DatabaseConnection,
    content: Vec<ContentPart>,
    file_storage_providers: &std::collections::HashMap<
        String,
        crate::services::file_storage::FileStorage,
    >,
) -> Result<Vec<ContentPart>, Report> {
    use crate::db::entity::file_uploads;

    let mut updated_content = Vec::with_capacity(content.len());

    for part in content {
        let updated_part = match part {
            ContentPart::AudioFilePointer(mut pointer) => {
                pointer.download_url = None;
                if let Some(file) = file_uploads::Entity::find_by_id(pointer.file_upload_id)
                    .one(conn)
                    .await?
                    && let Some(storage) =
                        file_storage_providers.get(&file.file_storage_provider_id)
                {
                    pointer.download_url = storage
                        .generate_presigned_download_url_with_context(
                            &file.file_storage_path,
                            None,
                            Some(&file.filename),
                            None,
                        )
                        .await
                        .ok();
                }
                ContentPart::AudioFilePointer(pointer)
            }
            ContentPart::ImageFilePointer(ref pointer) => {
                // Fetch the file upload record to get storage path and provider
                let file_upload = file_uploads::Entity::find_by_id(pointer.file_upload_id)
                    .one(conn)
                    .await?;

                if let Some(file) = file_upload {
                    // Get the file storage provider
                    let file_storage = file_storage_providers.get(&file.file_storage_provider_id);

                    if let Some(storage) = file_storage {
                        let download_url = match storage
                            .generate_presigned_download_url_with_context(
                                &file.file_storage_path,
                                None,
                                Some(&file.filename),
                                None, // No Sharepoint context for now (image generation uses default provider)
                            )
                            .await
                        {
                            Ok(url) => url,
                            Err(err) => {
                                tracing::warn!(
                                    file_id = %file.id,
                                    provider = %file.file_storage_provider_id,
                                    error = %err,
                                    "Failed to regenerate download URL, using placeholder"
                                );
                                // Return placeholder URL that the frontend can use to fetch via API
                                format!("/api/v1beta/files/{}", file.id)
                            }
                        };
                        ContentPart::ImageFilePointer(ContentPartImageFilePointer {
                            file_upload_id: pointer.file_upload_id,
                            download_url: Some(download_url),
                            preview_url: Some(proxied_preview_url_for_file(&file.id)),
                        })
                    } else {
                        tracing::warn!(
                            file_id = %file.id,
                            provider = %file.file_storage_provider_id,
                            "File storage provider not found, keeping original URL"
                        );
                        part
                    }
                } else {
                    tracing::warn!(
                        file_upload_id = %pointer.file_upload_id,
                        "File upload not found for ImageFilePointer, keeping original URL"
                    );
                    part
                }
            }
            // Pass through all other content types unchanged
            other => other,
        };

        updated_content.push(updated_part);
    }

    Ok(updated_content)
}

#[cfg(test)]
mod budget_usage_tests {
    use super::BudgetTokenUsage;
    use genai::chat::{PromptTokensDetails, Usage};

    #[test]
    fn cache_reads_are_optional_and_bounded_by_prompt_tokens() {
        for (prompt, cached, expected) in [
            (Some(10), None, None),
            (Some(10), Some(0), Some(0)),
            (Some(10), Some(4), Some(4)),
            (Some(10), Some(-1), None),
            (Some(10), Some(11), None),
            (None, Some(4), None),
            (None, Some(0), Some(0)),
        ] {
            let usage = BudgetTokenUsage::from_chat(&Usage {
                prompt_tokens: prompt,
                prompt_tokens_details: Some(PromptTokensDetails {
                    cached_tokens: cached,
                    ..Default::default()
                }),
                completion_tokens: Some(3),
                ..Default::default()
            })
            .unwrap();
            assert_eq!(usage.cached_input_tokens, expected);
            assert_eq!(usage.prompt_tokens, prompt.unwrap_or_default() as u64);
            assert_eq!(usage.completion_tokens, 3);
            assert_eq!(usage.total_tokens, usage.prompt_tokens + 3);
        }
    }
}

#[cfg(test)]
mod json_null_character_tests {
    use super::remove_json_null_characters;
    use serde_json::json;

    #[test]
    fn removes_nuls_from_nested_strings_and_keys_preserving_unicode_and_literal_escapes() {
        let mut value = json!({
            "text": "Lichtstärke\0 😀",
            "input": {"nested": [{"query\0": "Lichtst\0e4rke"}]},
            "output": ["result\0", {"literal": r"\u0000", "backslashes": r"\\u0000"}],
            "unchanged": [null, true, 42, 1.5, "\n\t\r"]
        });
        let expected = json!({
            "text": "Lichtstärke 😀",
            "input": {"nested": [{"query": "Lichtste4rke"}]},
            "output": ["result", {"literal": r"\u0000", "backslashes": r"\\u0000"}],
            "unchanged": [null, true, 42, 1.5, "\n\t\r"]
        });
        remove_json_null_characters(&mut value);
        assert_eq!(value, expected);
        remove_json_null_characters(&mut value);
        assert_eq!(value, expected);
    }
}

#[cfg(test)]
mod action_facet_filter_tests {
    use super::is_action_facet_system_message;
    use super::{
        ContentPart, ContentPartImageFilePointer, ContentPartText, InputMessage, MessageRole,
        strip_image_urls_from_content,
    };
    use sqlx::types::Uuid;

    fn system_text(text: &str) -> InputMessage {
        InputMessage {
            role: MessageRole::System,
            content: ContentPart::Text(ContentPartText {
                text: text.to_string(),
            }),
        }
    }

    fn user_text(text: &str) -> InputMessage {
        InputMessage {
            role: MessageRole::User,
            content: ContentPart::Text(ContentPartText {
                text: text.to_string(),
            }),
        }
    }

    #[test]
    fn flags_action_facet_directives_for_both_outlook_templates() {
        assert!(is_action_facet_system_message(&system_text(
            "FOR THIS MESSAGE ONLY: The user is composing an email (format: text). The full draft body is:\n\nHi"
        )));
        assert!(is_action_facet_system_message(&system_text(
            "FOR THIS MESSAGE ONLY: The user is composing an email in html format and has selected the following text from the email body:\n\nHi"
        )));
    }

    #[test]
    fn tolerates_leading_whitespace_in_rendered_template() {
        // The rendered template is wrapped in r#"..."# string literals that
        // begin with a newline; the trim before prefix-match handles that.
        assert!(is_action_facet_system_message(&system_text(
            "\nFOR THIS MESSAGE ONLY: The user is composing an email"
        )));
    }

    #[test]
    fn ignores_user_messages_even_with_matching_text() {
        assert!(!is_action_facet_system_message(&user_text(
            "FOR THIS MESSAGE ONLY: not really, just user prose"
        )));
    }

    #[test]
    fn ignores_unrelated_system_messages() {
        assert!(!is_action_facet_system_message(&system_text(
            "You are a helpful assistant."
        )));
        assert!(!is_action_facet_system_message(&system_text(
            "Respond in plain text."
        )));
    }

    #[test]
    fn strips_hydrated_urls_from_image_file_pointers() {
        let file_upload_id = Uuid::new_v4();
        let stripped = strip_image_urls_from_content(vec![ContentPart::ImageFilePointer(
            ContentPartImageFilePointer {
                file_upload_id,
                download_url: Some("https://storage.example/download".to_string()),
                preview_url: Some("https://storage.example/preview".to_string()),
            },
        )]);

        assert_eq!(
            stripped,
            vec![ContentPart::ImageFilePointer(ContentPartImageFilePointer {
                file_upload_id,
                download_url: None,
                preview_url: None,
            })]
        );
    }
}

#[cfg(test)]
mod provenance_run_mode_tests {
    use super::{DelegationRunMode, ProvenanceRunMode};

    /// The persisted spellings, and what absence means.
    ///
    /// `run_mode` is stored inside a JSON envelope that predates this type, so
    /// the wire strings are not free to change: `"background"` rows written
    /// before `async` existed must still parse, and a row with no `run_mode` at
    /// all must read as the awaited mode rather than failing. `Wait` is never
    /// written, which is what keeps those old envelopes byte-identical.
    #[test]
    fn provenance_run_mode_round_trips_and_absence_means_wait() {
        for (mode, wire) in [
            (ProvenanceRunMode::Wait, "wait"),
            (ProvenanceRunMode::Background, "background"),
            (ProvenanceRunMode::Async, "async"),
        ] {
            let value = serde_json::to_value(mode).expect("serializes");
            assert_eq!(value.as_str(), Some(wire), "{mode:?} must spell {wire}");
            assert_eq!(
                serde_json::from_value::<ProvenanceRunMode>(value).expect("parses"),
                mode
            );
        }

        // Absence is the awaited mode, which is why nothing writes `wait`.
        let absent: Option<ProvenanceRunMode> =
            serde_json::from_value(serde_json::json!(null)).expect("parses");
        assert_eq!(absent, None);
        assert_eq!(absent.unwrap_or_default(), ProvenanceRunMode::Wait);

        // The request wire stays at two variants: a client cannot ask for a
        // mode only the server may choose.
        assert!(serde_json::from_value::<DelegationRunMode>(serde_json::json!("async")).is_err());

        // Both detached modes take the dispatch branch and consume a slot.
        assert!(!ProvenanceRunMode::Wait.is_detached());
        assert!(ProvenanceRunMode::Background.is_detached());
        assert!(ProvenanceRunMode::Async.is_detached());
    }
}

#[cfg(test)]
mod task_result_marker_tests {
    use super::{GenerationInitiator, TASK_RESULT_INITIATOR_WIRE};

    /// The re-anchoring walk compares a literal against the stored JSON; the
    /// enum decides what is stored. If they drift, re-anchoring stops one row
    /// short of the reaction and nothing fails loudly — the user just loses
    /// the answer off the active thread.
    #[test]
    fn task_result_initiator_wire_spelling_matches_the_sql_predicate() {
        assert_eq!(
            serde_json::to_value(GenerationInitiator::TaskResult)
                .unwrap()
                .as_str(),
            Some(TASK_RESULT_INITIATOR_WIRE),
        );
    }
}

#[cfg(test)]
mod tool_approval_part_tests {
    use super::{
        ContentPart, ContentPartToolRejection, MessageSchema, ToolAllowedBy, ToolApprovalKind,
    };
    use serde_json::json;

    #[test]
    fn a_waiting_item_can_be_asked_again_but_never_decided() {
        let child = |waiting: bool| {
            let mut child = json!({
                "child_chat_id": uuid::Uuid::nil(), "child_message_id": uuid::Uuid::nil(),
                "child_tool_call_id": "child-call", "tool_name": "read_message",
                "mcp_server_id": "outlook", "input": {},
                "annotations": {"readOnlyHint": false, "destructiveHint": true,
                                "idempotentHint": false, "openWorldHint": true},
                "preset": "", "requested_at": "2026-10-29T00:00:00Z", "kind": "client_tool",
            });
            if waiting {
                child["waiting_for"] =
                    json!({"host_context": "outlook_mailbox", "attempt_id": uuid::Uuid::nil()});
            }
            child
        };
        let item = |call: &str, waiting: bool| {
            json!({"approval_id": call, "tool_call_id": call, "tool_name": "delegate_task",
                   "input": {}, "child": child(waiting)})
        };
        let stop = |items: Vec<serde_json::Value>| {
            json!({"content_type": "tool_approval_request", "tool_call_id": "task-w",
                   "tool_name": "delegate_task", "mcp_server_id": "", "input": {},
                   "annotations": {"readOnlyHint": false, "destructiveHint": true,
                                   "idempotentHint": false, "openWorldHint": true},
                   "preset": "", "allow_always": false,
                   "requested_at": "2026-10-29T00:00:00Z", "kind": "delegated_task",
                   "approvals": items})
        };
        let approval = |call: &str| {
            json!({"content_type": "tool_approval", "tool_call_id": call,
                   "approved_at": "2026-10-29T00:00:01Z", "approval_id": call})
        };
        let row = |content: Vec<serde_json::Value>| {
            MessageSchema::validate(&json!({"role": "assistant", "content": content}))
        };
        let first = stop(vec![item("task-w", true), item("task-d", false)]);
        row(vec![
            first.clone(),
            approval("task-d"),
            stop(vec![item("task-w", true)]),
        ])
        .expect("a re-park carries the waiting item again");
        row(vec![
            stop(vec![item("task-w", true)]),
            stop(vec![item("task-w", false)]),
        ])
        .expect("a waiting item may become an approval on a later stop");
        assert!(row(vec![first.clone(), approval("task-w")]).is_err());
        assert!(
            row(vec![
                stop(vec![item("task-a", false)]),
                stop(vec![item("task-a", false)]),
            ])
            .is_err()
        );
    }

    #[test]
    fn a_stored_label_this_version_cannot_read_never_fails_its_row() {
        let display = json!({
            "title": "Create pages",
            "description_truncated": false,
            "server_name": "Notion",
            "label": {"action": "create", "object_kind": "row", "source": "rules",
                      "items": [{"title": {"pointer": "/t", "values": [{"path": 1}]}}]},
        });
        let message = MessageSchema::validate(&json!({
            "role": "assistant",
            "content": [{"content_type": "tool_use", "tool_call_id": "call-1",
                         "status": "success", "tool_name": "create_pages",
                         "display": display, "input": {"t": "Plan"}}],
        }))
        .expect("a label it cannot read leaves the row readable");
        let [ContentPart::ToolUse(tool)] = &message.content[..] else {
            panic!("expected one tool row");
        };
        let display = tool.display.as_ref().unwrap();
        assert_eq!(
            (display.title.as_str(), &display.label),
            ("Create pages", &None)
        );
        assert_eq!(display.server_name.as_deref(), Some("Notion"));
    }

    #[test]
    fn a_stored_display_reads_without_the_new_fields_and_with_unknown_ones() {
        let tool = |display: serde_json::Value| {
            let message = MessageSchema::validate(&json!({
                "role": "assistant",
                "content": [{"content_type": "tool_use", "tool_call_id": "call-1",
                             "status": "success", "tool_name": "get_x", "display": display}],
            }))
            .expect("the row stays readable");
            let [ContentPart::ToolUse(tool)] = &message.content[..] else {
                panic!("expected one tool row");
            };
            tool.display.clone().unwrap()
        };
        let older = tool(json!({"title": "get_x", "description_truncated": false}));
        assert_eq!(
            (&older.title_translation_id, &older.client_namespace),
            (&None, &None)
        );
        let newer = tool(json!({"title": "Get x", "description_truncated": false,
                                "title_translation_id": "client_tools.desktop/get_x.title",
                                "client_namespace": "desktop", "added_later": {"x": 1}}));
        assert_eq!(newer.title, "Get x");
        assert_eq!(newer.client_namespace.as_deref(), Some("desktop"));
        let stored = serde_json::to_value(&newer).unwrap();
        assert_eq!(
            stored["title_translation_id"],
            "client_tools.desktop/get_x.title"
        );
        let unset = serde_json::to_value(&older).unwrap();
        assert!(unset.get("title_translation_id").is_none());
        assert!(unset.get("client_namespace").is_none());
    }

    #[test]
    fn stored_result_details_this_version_cannot_read_never_fail_their_row() {
        let link = json!({"uri": "https://records.example.test/rows/1",
                          "host": "records.example.test", "matches_server_host": false});
        let row = |details: serde_json::Value| {
            let message = MessageSchema::validate(&json!({
                "role": "assistant",
                "content": [{"content_type": "tool_use", "tool_call_id": "call-1",
                             "status": "success", "tool_name": "create_row",
                             "output": "Created.", "result_details": details}],
            }))
            .expect("details it cannot read leave the row readable");
            let [ContentPart::ToolUse(tool)] = &message.content[..] else {
                panic!("expected one tool row");
            };
            assert_eq!(tool.output, Some(json!("Created.")));
            tool.result_details.clone()
        };

        for unreadable in [
            json!(5),
            json!("links"),
            json!([link]),
            json!({"links": "https://records.example.test/rows/1"}),
            json!({"links": [{"uri": "https://records.example.test/rows/1"}]}),
            json!({"links": [link, {"uri": 1, "host": [], "matches_server_host": "yes"}]}),
        ] {
            assert_eq!(row(unreadable.clone()), None, "{unreadable}");
        }
        assert_eq!(row(json!(null)), None);
        // An earlier build stored structured content and resources beside the links.
        let earlier = row(json!({"structured": {"title": "Plan"}, "links": [link],
                                 "resources": [{"uri": "records://rows/1", "text": "x"}]}))
        .expect("the links of an earlier row still read");
        assert_eq!(earlier.links.len(), 1);
        assert_eq!(earlier.links[0].host, "records.example.test");
    }

    #[test]
    fn a_stored_decision_note_this_version_cannot_read_never_fails_its_row() {
        let row = |allowed_by: serde_json::Value, read_only: serde_json::Value| {
            let message = MessageSchema::validate(&json!({
                "role": "assistant",
                "content": [{"content_type": "tool_use", "tool_call_id": "call-1",
                             "status": "error", "tool_name": "create_row",
                             "output": {"status": "rejected"}, "allowed_by": allowed_by,
                             "display": {"title": "Create row", "description_truncated": false,
                                         "read_only": read_only}}],
            }))
            .expect("a note it cannot read leaves the row readable");
            let [ContentPart::ToolUse(tool)] = &message.content[..] else {
                panic!("expected one tool row");
            };
            assert_eq!(tool.output, Some(json!({"status": "rejected"})));
            let display = tool.display.as_ref().unwrap();
            assert_eq!(display.title, "Create row");
            (tool.allowed_by, display.read_only)
        };

        for odd in [
            json!(5),
            json!(["policy"]),
            json!({"policy": true}),
            json!(null),
        ] {
            assert_eq!(row(odd.clone(), odd.clone()), (None, false), "{odd}");
        }
        for newer in [json!("granted_by_a_later_release"), json!("Policy")] {
            assert_eq!(
                row(newer.clone(), json!(false)),
                (Some(ToolAllowedBy::Other), false),
                "{newer}"
            );
        }
        assert_eq!(
            row(json!("always_allow"), json!(true)),
            (Some(ToolAllowedBy::AlwaysAllow), true)
        );
        let old = MessageSchema::validate(&json!({
            "role": "assistant",
            "content": [{"content_type": "tool_use", "tool_call_id": "call-1",
                         "status": "success", "tool_name": "create_row",
                         "display": {"title": "Create row", "description_truncated": false}}],
        }))
        .unwrap();
        let [ContentPart::ToolUse(tool)] = &old.content[..] else {
            panic!("expected one tool row");
        };
        assert_eq!(
            (tool.allowed_by, tool.display.as_ref().unwrap().read_only),
            (None, false)
        );
    }

    /// Approval rows are durable and predate every field this stop now carries,
    /// so a row written by an older release has to keep resuming — as an
    /// `mcp_tool` stop describing the one call it recorded.
    #[test]
    fn approval_request_old_row_parses_as_mcp_tool() {
        let row = json!({
            "content_type": "tool_approval_request",
            "tool_call_id": "call-1",
            "tool_name": "publish",
            "mcp_server_id": "server",
            "input": {"topic": "news"},
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": true,
                "idempotentHint": false,
                "openWorldHint": true
            },
            "preset": "restrictive",
            "allow_always": true,
            "requested_at": "2026-01-01T00:00:00Z"
        });

        let ContentPart::ToolApprovalRequest(request) =
            serde_json::from_value::<ContentPart>(row).expect("an old row still parses")
        else {
            panic!("expected an approval request");
        };
        assert_eq!(request.kind, ToolApprovalKind::McpTool);
        assert!(request.approvals.is_empty());
        assert!(request.pending_tool_calls.is_empty());

        let items = request.approval_items();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].approval_id, "call-1");
        assert_eq!(items[0].tool_call_id, "call-1");
        assert_eq!(items[0].tool_name, "publish");
        assert_eq!(items[0].input, json!({"topic": "news"}));
        assert!(items[0].child.is_none());
    }

    /// The projection has to agree with what the gate writes, or a row written
    /// now and a row written before would be decided under different ids.
    #[test]
    fn approval_items_prefers_the_recorded_list() {
        let row = json!({
            "content_type": "tool_approval_request",
            "tool_call_id": "call-1",
            "tool_name": "publish",
            "mcp_server_id": "server",
            "input": {},
            "annotations": {
                "readOnlyHint": false,
                "destructiveHint": false,
                "idempotentHint": false,
                "openWorldHint": false
            },
            "preset": "permissive",
            "allow_always": false,
            "requested_at": "2026-01-01T00:00:00Z",
            "kind": "delegated_task",
            "approvals": [
                {
                    "approval_id": "parent-call-1",
                    "tool_call_id": "parent-call-1",
                    "tool_name": "delegate_task",
                    "input": {"task": "summarize"}
                }
            ],
            "pending_tool_calls": [
                {"call_id": "call-2", "fn_name": "search", "fn_arguments": {}}
            ]
        });

        let ContentPart::ToolApprovalRequest(request) =
            serde_json::from_value::<ContentPart>(row).expect("a kinded row parses")
        else {
            panic!("expected an approval request");
        };
        assert_eq!(request.kind, ToolApprovalKind::DelegatedTask);
        let items = request.approval_items();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].approval_id, "parent-call-1");
        assert_eq!(request.pending_tool_calls.len(), 1);
        assert_eq!(request.pending_tool_calls[0].call_id, "call-2");
    }

    #[test]
    fn approval_scope_fields_round_trip_and_old_rows_parse() {
        use super::{ApprovalScope, ApprovalScopeCovers, ContentPartToolApproval};
        let annotations = json!({"readOnlyHint": false, "destructiveHint": true,
                                 "idempotentHint": false, "openWorldHint": true});
        let child = json!({
            "child_chat_id": uuid::Uuid::nil(), "child_message_id": uuid::Uuid::nil(),
            "child_tool_call_id": "child-call", "tool_name": "read_document_blocks",
            "mcp_server_id": "word", "input": {}, "annotations": annotations,
            "preset": "", "requested_at": "2026-10-30T00:00:00Z", "kind": "client_tool",
            "approval_scope": {"host_context": "word_document", "covers": "document",
                               "scope_id": "identity", "changed": true},
        });
        let stop = json!({"content_type": "tool_approval_request", "tool_call_id": "task-a",
            "tool_name": "delegate_task", "mcp_server_id": "", "input": {},
            "annotations": annotations, "preset": "", "allow_always": false,
            "requested_at": "2026-10-30T00:00:00Z", "kind": "delegated_task",
            "approvals": [{"approval_id": "task-a", "tool_call_id": "task-a",
                           "tool_name": "delegate_task", "input": {}, "child": child}],
            "approval_scope": {"host_context": "outlook_mailbox", "covers": "turn",
                               "scope_id": "turn-1"}});
        let ContentPart::ToolApprovalRequest(request) =
            serde_json::from_value::<ContentPart>(stop.clone()).expect("a scoped stop parses")
        else {
            panic!("expected an approval request");
        };
        assert_eq!(
            request.approval_scope,
            Some(ApprovalScope {
                host_context: "outlook_mailbox".into(),
                covers: ApprovalScopeCovers::Turn,
                scope_id: "turn-1".into(),
                changed: false,
            })
        );
        let item_scope = request.approvals[0]
            .child
            .as_ref()
            .and_then(|child| child.approval_scope.clone())
            .expect("the child's scope parses");
        assert_eq!(item_scope.covers, ApprovalScopeCovers::Document);
        assert!(item_scope.changed);
        let written = serde_json::to_value(ContentPart::ToolApprovalRequest(request)).unwrap();
        assert_eq!(written["approval_scope"], stop["approval_scope"]);
        assert!(written["approval_scope"].get("changed").is_none());
        assert_eq!(
            written["approvals"][0]["child"]["approval_scope"]["changed"],
            true
        );

        let approval = json!({"content_type": "tool_approval", "tool_call_id": "call-1",
            "always_allow": false, "approved_at": "2026-10-30T00:00:01Z", "approval_id": "call-1",
            "covers": "document", "scope_approval_id": uuid::Uuid::nil()});
        let ContentPart::ToolApproval(parsed) =
            serde_json::from_value::<ContentPart>(approval.clone()).unwrap()
        else {
            panic!("expected an approval");
        };
        assert_eq!(parsed.covers, Some(ApprovalScopeCovers::Document));
        assert_eq!(parsed.scope_approval_id, Some(uuid::Uuid::nil()));
        assert_eq!(
            serde_json::to_value(ContentPart::ToolApproval(parsed)).unwrap(),
            approval
        );

        let ContentPart::ToolApproval(ContentPartToolApproval {
            covers,
            scope_approval_id,
            ..
        }) = serde_json::from_value::<ContentPart>(json!({"content_type": "tool_approval",
            "tool_call_id": "call-1", "approved_at": "2026-10-30T00:00:01Z"}))
        .expect("an old approval still parses")
        else {
            panic!("expected an approval");
        };
        assert!(covers.is_none() && scope_approval_id.is_none());
        let mut old_stop = stop;
        old_stop.as_object_mut().unwrap().remove("approval_scope");
        old_stop["approvals"][0]["child"]
            .as_object_mut()
            .unwrap()
            .remove("approval_scope");
        let ContentPart::ToolApprovalRequest(old) =
            serde_json::from_value::<ContentPart>(old_stop).expect("an old stop still parses")
        else {
            panic!("expected an approval request");
        };
        assert!(old.approval_scope.is_none());
        assert!(
            old.approvals[0]
                .child
                .as_ref()
                .unwrap()
                .approval_scope
                .is_none()
        );
    }

    #[test]
    fn rejection_row_without_the_new_fields_parses() {
        let row = json!({
            "content_type": "tool_rejection",
            "tool_call_id": "call-1",
            "rejected_at": "2026-01-01T00:00:00Z"
        });
        let ContentPart::ToolRejection(ContentPartToolRejection {
            approval_id,
            child_chat_id,
            reason,
            ..
        }) = serde_json::from_value::<ContentPart>(row).expect("an old rejection still parses")
        else {
            panic!("expected a rejection");
        };
        assert!(approval_id.is_none());
        assert!(child_chat_id.is_none());
        assert!(reason.is_none());
    }
}

#[cfg(test)]
mod generation_request_context_tests {
    use super::GenerationRequestContext;
    use crate::config::{ClientToolConfig, ClientToolDurableConfig, ClientToolHostContext};
    use crate::services::client_operations::{ExecutionRealm, ExecutorBinding, HostContext};

    fn binding(realm: ExecutionRealm, kind: &str) -> ExecutorBinding {
        ExecutorBinding {
            device_id: format!("{kind}-device"),
            realm,
            host_context: Some(HostContext {
                kind: kind.into(),
                identity: "identity".into(),
            }),
        }
    }

    fn tool(
        host: Option<ClientToolHostContext>,
        durable: Option<ClientToolHostContext>,
    ) -> ClientToolConfig {
        ClientToolConfig {
            name: "tool".into(),
            host_context: host,
            durable: durable.map(|host_context| ClientToolDurableConfig {
                host_context,
                result_schema: None,
                attempt_expiry_secs: 3600,
                claim_lease_secs: 120,
            }),
            ..Default::default()
        }
    }

    #[test]
    fn each_tool_is_routed_to_the_binding_of_its_host() {
        let office = binding(ExecutionRealm::OfficeAddin, "outlook_mailbox");
        let sidecar = binding(ExecutionRealm::DesktopSidecar, "desktop_sidecar");
        let context = GenerationRequestContext {
            executor: Some(office.clone()),
            additional_executors: vec![sidecar.clone()],
            ..Default::default()
        };
        assert_eq!(context.executors().collect::<Vec<_>>(), [&office, &sidecar]);
        let sidecar_tool = tool(Some(ClientToolHostContext::DesktopSidecar), None);
        assert_eq!(context.executor_for_tool(&sidecar_tool), Some(&sidecar));
        let durable_only = tool(None, Some(ClientToolHostContext::DesktopSidecar));
        assert_eq!(context.executor_for_tool(&durable_only), Some(&sidecar));
        let mail_tool = tool(Some(ClientToolHostContext::OutlookMailbox), None);
        assert_eq!(context.executor_for_tool(&mail_tool), Some(&office));
        let word_tool = tool(Some(ClientToolHostContext::WordDocument), None);
        assert_eq!(context.executor_for_tool(&word_tool), Some(&office));
        assert_eq!(context.executor_for_tool(&tool(None, None)), Some(&office));

        assert_eq!(context.executor_for_host("desktop_sidecar"), Some(&sidecar));
        assert_eq!(context.executor_for_host("outlook_mailbox"), Some(&office));
        assert_eq!(context.executor_for_host("word_document"), None);

        let without_primary = GenerationRequestContext {
            additional_executors: vec![sidecar.clone()],
            ..Default::default()
        };
        assert_eq!(without_primary.executor_for_tool(&word_tool), None);
        assert_eq!(
            without_primary.executor_for_tool(&sidecar_tool),
            Some(&sidecar)
        );
    }

    #[test]
    fn a_context_stored_before_additional_bindings_parses_and_serializes_as_before() {
        let stored = serde_json::json!({
            "platform": "outlook",
            "registered_client_tools": ["outlook/read_message"],
            "executor": {"device_id": "d", "realm": "office-addin",
                "host_context": {"kind": "outlook_mailbox", "identity": "m"}}
        });
        let context: GenerationRequestContext = serde_json::from_value(stored.clone()).unwrap();
        assert!(context.additional_executors.is_empty());
        assert_eq!(serde_json::to_value(&context).unwrap(), stored);
    }

    #[test]
    fn the_strict_mode_word_is_never_stored_with_the_turn() {
        let sidecar = binding(ExecutionRealm::DesktopSidecar, "desktop_sidecar");
        let context = GenerationRequestContext {
            additional_executors: vec![sidecar.clone()],
            strict_mode_executors: vec![sidecar.clone()],
            ..Default::default()
        };
        assert!(context.says_strict_mode(&sidecar));
        let stored = serde_json::to_value(&context).unwrap();
        assert!(stored.get("strict_mode_executors").is_none(), "{stored}");
        let mut forged = stored.clone();
        forged["strict_mode_executors"] = serde_json::json!([sidecar]);
        let read: GenerationRequestContext = serde_json::from_value(forged).unwrap();
        assert!(!read.says_strict_mode(&sidecar));
    }
}
