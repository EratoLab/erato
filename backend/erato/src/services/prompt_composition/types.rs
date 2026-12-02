use super::replay_policy::ToolReplayPolicy;
use crate::config::TurnInstructionKind;
use crate::models::message::{
    BuiltinTurnInstruction, GenerationInputMessages, InputMessage, StoredTurnInstructionKind,
};
use genai::chat::ChatRequest;
use sea_orm::prelude::Uuid;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};

/// A turn instruction placed right before the user's words: one configured
/// under `turn_instructions.<type>`, or one whose text is built in. The
/// configured ones come first.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
pub enum TurnInstruction {
    Configured(TurnInstructionKind),
    Builtin(BuiltinTurnInstruction),
    /// The language the user spoke this turn in, as a code such as `de`.
    SpokenLanguage(String),
    /// What the user heard of the reply this turn answers, whose voice they
    /// stopped before its end.
    InterruptedReply(String),
}

impl TurnInstruction {
    pub fn stored(&self) -> StoredTurnInstructionKind {
        match self {
            Self::Configured(kind) => StoredTurnInstructionKind::Known(*kind),
            Self::Builtin(kind) => StoredTurnInstructionKind::Builtin(*kind),
            Self::SpokenLanguage(_) => {
                StoredTurnInstructionKind::Known(TurnInstructionKind::SpokenLanguage)
            }
            Self::InterruptedReply(_) => {
                StoredTurnInstructionKind::Known(TurnInstructionKind::InterruptedReply)
            }
        }
    }

    /// The language a [`TurnInstruction::SpokenLanguage`] names.
    pub fn language(&self) -> Option<&str> {
        match self {
            Self::SpokenLanguage(code) => Some(code),
            _ => None,
        }
    }

    /// What a [`TurnInstruction::InterruptedReply`] says was heard.
    pub fn heard(&self) -> Option<&str> {
        match self {
            Self::InterruptedReply(heard) => Some(heard),
            _ => None,
        }
    }
}

/// Contains the latest user input data for prompt composition.
///
/// This struct encapsulates the newly submitted user message and its associated
/// metadata to differentiate it from historical messages in the chat.
/// It serves as a clear boundary between new input and existing chat history.
#[derive(Debug, Clone)]
pub struct PromptCompositionUserInput {
    /// The ID of the user message that was just submitted.
    /// This identifies the latest message in the chat sequence.
    pub just_submitted_user_message_id: Uuid,

    /// The ID of the chat provider requested by the user for this generation.
    /// If None, the system will use the default provider based on configuration.
    pub requested_chat_provider_id: Option<String>,
    /// Apply per-chat picker settings for an interactive turn or revision.
    pub use_reasoning_effort_picker: bool,

    /// IDs of files attached to the newly submitted user message.
    /// These are file references that will be resolved to actual content
    /// via the centralized file resolution in `resolve_file_pointers_in_generation_input`.
    pub new_input_file_ids: Vec<Uuid>,

    /// IDs of facets selected by the user for this generation.
    pub selected_facet_ids: Vec<String>,

    /// Optional action facet requested by the user for this generation.
    pub action_facet: Option<ActionFacetUserInput>,

    /// Turn instructions that apply to this turn. The set's order is the
    /// order they are placed in.
    pub turn_instructions: BTreeSet<TurnInstruction>,

    /// The effective discovery opt-in for this turn.
    pub allow_assistant_discovery: bool,
    /// Validated delegation targets from the user's assistant mentions.
    pub delegation_targets: Vec<crate::services::delegation::DelegationTarget>,

    /// Effective run mode of any delegated runs this turn dispatches — the
    /// gate-downgraded value, i.e. what dispatch will actually do. Varies the
    /// tool offer's wording so the model briefs a background delegate whose
    /// answer never comes back accordingly.
    pub delegation_run_mode: crate::models::message::DelegationRunMode,

    /// Withhold the `erato/delegate_task` offer from this turn even where it
    /// would otherwise be made. Set for a task-result reaction turn: it runs in
    /// the ORIGIN chat, so the delegated-run suppression does not reach it, and
    /// a reaction that plans its own tasks is a loop nothing bounds.
    pub suppress_task_offer: bool,
}

/// Action facet input for prompt composition.
#[derive(Debug, Clone)]
pub struct ActionFacetUserInput {
    /// The unique identifier of the action facet.
    pub id: String,
    /// Key-value arguments for the action facet.
    pub args: HashMap<String, String>,
}

/// Represents the abstract sequence of chat messages before any I/O operations.
/// This phase determines the logical structure and ordering of messages without
/// fetching any external resources.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AbstractChatSequence {
    pub parts: Vec<AbstractChatSequencePart>,
    /// How tool calls from earlier user turns replay. Read from configuration
    /// on every composition rather than persisted with the sequence.
    #[serde(skip)]
    pub replay_policy: ToolReplayPolicy,
}

/// Individual parts that make up an abstract chat sequence.
/// Each variant represents a different type of message or content that will
/// be included in the final chat request.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type")]
pub enum AbstractChatSequencePart {
    /// Global system prompt from configuration or Langfuse
    SystemPrompt { spec: PromptSpec },

    /// Assistant-specific system prompt
    AssistantPrompt { spec: PromptSpec },

    /// Normal facet template, rendered with metadata as a User-role reminder.
    FacetPromptTemplate {
        spec: PromptSpec,
        facet_id: String,
        facet_display_name: String,
        facet_tools_list: Vec<String>,
    },

    /// Newly activated normal facet directive, placed at the current tip as a
    /// User-role reminder. Persisted as rendered text with the existing lifetime.
    NormalFacetAdditionalPrompt { spec: PromptSpec, facet_id: String },

    /// Hidden baseline facet prompt, injected as a System-role instruction at
    /// conversation start (or deliberate rebase), then replayed from history.
    FacetAdditionalSystemPrompt { spec: PromptSpec, facet_id: String },

    /// Action-facet directive (request-scoped, parameterized). Carries the
    /// facet identity + invocation args; rendering happens later in the
    /// resolver step so persisted history stores a metadata-only marker
    /// instead of the rendered template text.
    ActionFacetPrompt {
        facet_id: String,
        args: HashMap<String, String>,
    },

    /// Turn instruction of one type (request-scoped). A marker like
    /// `ActionFacetPrompt`: the text is rendered in the resolver step from
    /// `turn_instructions.<type>`.
    TurnInstruction { kind: TurnInstruction },

    /// Run directive of a delegated chat, carrying the structured-brief fields
    /// and the run mode off the chat's provenance envelope. Rendered in the
    /// resolver step from the configured template, for the same reason as
    /// `ActionFacetPrompt`.
    DelegationPreamble {
        expected_output: Option<String>,
        constraints: Option<String>,
        run_mode: Option<crate::models::message::ProvenanceRunMode>,
    },

    /// The result of a finished `async` delegated task, delivered into this
    /// chat as a user row.
    ///
    /// Unlike the two directive markers above, this is history: it stays in
    /// every later turn's context, because the conversation genuinely contains
    /// it. Rendered in the resolver step so the configured result template and
    /// the untrusted-data frame are applied at request-build time rather than
    /// baked into what was stored.
    TaskResult {
        part: crate::models::message::ContentPartTaskResult,
    },

    /// File attached to the current user input
    UserFile { file_id: Uuid },

    /// The current user input content being submitted
    CurrentUserContent { content: String },

    /// Reference to a previous assistant message in the chat history
    PreviousAssistantMessage {
        message_id: Uuid,
        /// What the user heard of it, when they cut its voice off: it is
        /// replayed with its spoken parts only as heard.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        heard: Option<crate::models::message::InterruptedReply>,
    },

    /// Reference point for reconstructing history from generation_input_messages
    HistoricMessagesFromGenerationInputMessages { message_id: Uuid },

    /// File attached to an assistant (added on first message only)
    AssistantFile { file_id: Uuid },
}

/// Specification for how to retrieve a prompt
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "source")]
pub enum PromptSpec {
    /// Static prompt string (from config or assistant)
    Static { content: String },

    /// Prompt to be fetched from Langfuse
    Langfuse { prompt_name: String },
}

/// Represents a chat sequence after all file pointers and prompts have been resolved.
/// All external resources have been fetched and the sequence is ready for
/// conversion to the final LLM request format.
#[derive(Debug, Clone)]
pub struct ResolvedChatSequence {
    pub messages: Vec<InputMessage>,
}

/// Final concrete chat request ready to be sent to the LLM provider.
/// Includes both the resolved request and an unresolved version for DB storage.
#[derive(Debug, Clone)]
pub struct ConcreteChatRequest {
    /// The fully resolved chat request ready for the LLM
    pub request: ChatRequest,

    /// Unresolved version with file pointers (for DB storage to avoid duplicating file contents)
    pub unresolved: GenerationInputMessages,
}

impl AbstractChatSequence {
    /// Create a new empty abstract sequence
    pub fn new() -> Self {
        Self {
            parts: Vec::new(),
            replay_policy: ToolReplayPolicy::default(),
        }
    }

    /// Add a part to the sequence
    pub fn push(&mut self, part: AbstractChatSequencePart) {
        self.parts.push(part);
    }

    /// Get the number of parts in the sequence
    pub fn len(&self) -> usize {
        self.parts.len()
    }

    /// Check if the sequence is empty
    pub fn is_empty(&self) -> bool {
        self.parts.is_empty()
    }
}

impl Default for AbstractChatSequence {
    fn default() -> Self {
        Self::new()
    }
}

impl ResolvedChatSequence {
    /// Create a new resolved sequence from a list of input messages
    pub fn new(messages: Vec<InputMessage>) -> Self {
        Self { messages }
    }

    /// Get the number of messages in the sequence
    pub fn len(&self) -> usize {
        self.messages.len()
    }

    /// Check if the sequence is empty
    pub fn is_empty(&self) -> bool {
        self.messages.is_empty()
    }
}
