pub mod adaptive_cards;
pub(crate) mod approval_change_requests;
pub mod approval_scope;
pub mod approval_voice_commands;
pub(crate) mod audio_transcription;
pub mod background_tasks;
pub mod browser_inbox;
pub(crate) mod budget;
pub mod chained_apply;
pub mod chat_history_compaction;
pub mod client_actions;
pub mod client_tools;
pub mod config_redaction;
pub mod configuration_reload_listener;
pub mod decision;
pub mod delegated_client_tools;
pub mod delegation;
pub mod delegation_trace;
pub mod submission_correction;
pub(crate) mod tool_arguments;
pub(crate) mod tool_call_budget;
pub mod tool_display;
pub mod tool_labeller;

pub mod display_text;
pub(crate) mod embedded_images;
pub mod entra_group_overage;
pub(crate) mod file_cleanup;
pub mod file_context;
pub mod file_parsing;
pub mod file_processing_cached;
pub mod file_processor;
pub(crate) mod file_retrieval;
pub mod file_storage;
pub mod file_type_detection;
pub mod genai;
pub mod genai_langfuse;
pub mod interrupted_parts;
pub mod langfuse;
pub mod mcp_apps;
pub mod mcp_call_error;
pub mod mcp_elicitation;
pub mod mcp_manager;
pub mod mcp_oauth;
pub mod mcp_session_manager;
mod mcp_stateless;
pub mod mcp_surface;
mod mcp_token_exchange;
pub mod mcp_tool_annotations;
pub mod mcp_tool_approval;
pub mod mcp_tool_names;
pub mod mcp_transports;
pub mod mcp_wait;
pub mod ms_graph;
pub mod policy_guides;
pub mod prompt_composition;
pub mod prompt_guardrails;
pub mod scheduled_deliveries;
pub mod scheduled_items;
pub mod stringified_arguments;
pub mod task_delivery;
pub mod template_rendering;
pub mod text_language;

#[cfg(feature = "sentry")]
pub mod sentry;
#[cfg(not(feature = "sentry"))]
pub mod sentry_stub;

#[cfg(not(feature = "sentry"))]
pub use sentry_stub as sentry;

pub mod client_operations;

pub mod speech;
pub mod spoken_language;
