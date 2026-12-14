//! The server-chained apply.
//!
//! A submission (the proposal) is checked by the client as before. Once the
//! client accepts it, the server itself calls the `called_by = "server"` tool
//! whose `follows_tool` names the submission (the operation) with the accepted
//! submission's call id, through the normal client tool approval. The model
//! never calls the operation, so the change the user approves is always the
//! change the client checked.
//!
//! After the operation's result, the answer ends without another model
//! request unless the result needs it (it did not fully apply, or the host
//! asks for a follow-up) or the submission said more steps follow
//! (`more_steps_key`).
//!
//! A receipt with `nothing_to_apply: true` accepts the submission without an
//! operation, as when the host keeps every change for the user to make by
//! hand: nothing is applied and the model goes on to answer.

use std::collections::{BTreeMap, HashMap, HashSet};

use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

use crate::config::{ClientToolApproval, ClientToolCalledBy, ClientToolConfig, ClientToolsConfig};
use crate::models::message::{ContentPart, InputMessage, MessageRole, ToolDisplayMetadata};
use crate::models::user_preference::ClientToolDecision;
use crate::services::client_operations::{OperationOutcome, ToolCallCharge};
use crate::services::client_tools::{ClientToolOutcome, OfferedClientTool};
use crate::services::display_text::{MAX_DISPLAY_NAME_CHARS, sanitize_display_text};
use crate::services::prompt_composition::replay_policy::ToolReplayPolicy;
use crate::services::submission_correction::SubmissionOutcome;

/// Appended to the accepted submission's call id. A model's call id never
/// carries it, so the chained call cannot collide with one.
pub const CALL_ID_SUFFIX: &str = ".apply";
/// Length of a chained call's id as a model provider sees it.
const PROVIDER_CALL_ID_CHARS: usize = 9;

/// The id a model provider sees for a chained call: `.` is not a valid call id
/// character for some providers, and Mistral takes only 9 characters of
/// `[A-Za-z0-9]`. Derived from the chained id, so every request of the answer
/// and every later replay sends the same one.
pub fn provider_call_id(call_id: &str) -> Option<String> {
    call_id.strip_suffix(CALL_ID_SUFFIX)?;
    Some(short_call_id(call_id))
}

fn short_call_id(seed: &str) -> String {
    use sha2::{Digest, Sha256};
    const ALPHABET: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    Sha256::digest(seed.as_bytes())
        .iter()
        .take(PROVIDER_CALL_ID_CHARS)
        .map(|byte| ALPHABET[usize::from(*byte) % ALPHABET.len()] as char)
        .collect()
}

/// The provider call id of a proposal the server makes for a model turn, in
/// the same form as a chained call's.
pub fn server_proposal_call_id(turn_seed: &str) -> String {
    short_call_id(&format!("{turn_seed}:proposal"))
}

fn closed_block_languages(markdown: &str) -> Vec<&str> {
    use crate::services::speech::sentences::{closes_fence, opens_fence};
    let mut languages = Vec::new();
    let mut open: Option<((char, usize), &str)> = None;
    for line in markdown.lines() {
        open = match open {
            Some((fence, language)) if closes_fence(line, fence) => {
                languages.push(language);
                None
            }
            Some(open) => Some(open),
            None => opens_fence(line).map(|fence| {
                let info = &line.trim_start()[fence.1..];
                (fence, info.split_whitespace().next().unwrap_or_default())
            }),
        };
    }
    languages
}

/// The action the answer's one draft block stands for, when the facet maps
/// its language to an action an offered proposal tool carries out. None for
/// no such block or several, which leave the choice to the user.
pub fn drafted_action(
    offered: &HashMap<String, OfferedClientTool>,
    content: &[ContentPart],
) -> Option<String> {
    let actions: HashMap<&str, &str> = offered
        .values()
        .filter(|tool| tool.proposal)
        .flat_map(|tool| tool.draft_block_actions.iter())
        .map(|(language, action)| (language.as_str(), action.as_str()))
        .collect();
    if actions.is_empty() {
        return None;
    }
    let mut found = None;
    let mut count = 0;
    for part in content {
        let ContentPart::Text(text) = part else {
            continue;
        };
        for language in closed_block_languages(&text.text) {
            if let Some(action) = actions.get(language) {
                count += 1;
                found = Some(*action);
            }
        }
    }
    (count == 1).then(|| found.map(str::to_owned)).flatten()
}

/// The reason of a chained call whose client went away before it answered.
pub const PANE_GONE: &str = "pane_gone";
/// The reason of a proposed action whose answer offers several versions: the
/// user picks one with its own button, so there is nothing to carry out or
/// explain.
pub const USER_PICKS: &str = "user_picks";
/// Largest `client_confirmation` a decision may carry, as JSON.
pub const MAX_CLIENT_CONFIRMATION_BYTES: usize = 4096;
const MAX_REASON_CHARS: usize = 64;
/// The short summary over the card's list: the intent and what the items add
/// up to. It no longer carries the list itself, so this bound never cuts a
/// change off the card; the items have their own bounds below.
const MAX_SUMMARY_CHARS: usize = 500;
const MAX_DRAFT_ID_CHARS: usize = 128;
/// Items of a change the card lists, kept as data and rendered by the host in
/// `language`: one per cell, text or slide, so a large change has many.
const MAX_ITEMS: usize = 400;
/// The items as JSON at most; past it, the rest are left out, and the host
/// still lists them from its own receipt.
const MAX_ITEMS_BYTES: usize = 64 * 1024;
/// A text within an item: old and new texts arrive already cut to the part
/// that changes.
const MAX_ITEM_TEXT_CHARS: usize = 400;
/// A BCP 47 tag such as `de` or `en-GB`.
const MAX_LANGUAGE_CHARS: usize = 35;

const SUBMISSION_NOTE: &str = "The checked change was accepted. Its result is shortened here; the result of applying it follows.";
pub const DECLINED_REMAINING_CHANGES_NOTE: &str = "The user cancelled this change and the remaining changes of this answer. Do not make or plan any more changes. Tell the user briefly which changes were made in this answer and which were not. No tools are available.";
const CONSUMED_READ_NOTE: &str = "This result is from before a change attempt in this answer, so its content is left out. Read again for the current state.";

/// One chained apply of the answer, kept with the turn's consumption.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ChainedApplyState {
    pub submission_call_id: String,
    /// Qualified name of the submission tool.
    pub submission_tool: String,
    /// Qualified name of the apply tool.
    pub apply_tool: String,
    #[serde(default)]
    pub more_steps: bool,
    /// The facet actions the change uses, from the receipt; empty means all of
    /// the apply tool's `client_actions`.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub actions: Vec<String>,
    /// The user decides on screen: no Always, no voice.
    #[serde(default)]
    pub decide_on_screen: bool,
    /// The host's code for a re-park after `needs_decision`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    /// The call was parked again once after `needs_decision`.
    #[serde(default)]
    pub reparked: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub title: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub summary: Option<String>,
    /// The conversation's language, which the host shows the items in.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub language: Option<String>,
    /// Every change the user approves, as data: rendered when shown, never
    /// stored as finished text, so they follow `language` and not the
    /// language the receipt was written in.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub items: Vec<Value>,
    /// How many chained applies the answer had made before this one.
    #[serde(default)]
    pub order: u32,
    /// The accepted submission's outcome, which the message keeps once the
    /// next change has not started.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub submission_outcome: Option<SubmissionOutcome>,
}

/// The latest chained apply's submission outcome.
pub fn latest_outcome(chained: &BTreeMap<String, ChainedApplyState>) -> Option<&SubmissionOutcome> {
    chained
        .values()
        .filter(|state| state.submission_outcome.is_some())
        .max_by_key(|state| state.order)
        .and_then(|state| state.submission_outcome.as_ref())
}

/// What the client's receipt says about the change, for the card and the
/// gate. Facts only: neither field can make a call skip a question.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ApplyPreview {
    pub title: Option<String>,
    pub summary: Option<String>,
    pub actions: Vec<String>,
    pub decide_on_screen: bool,
    pub language: Option<String>,
    pub items: Vec<Value>,
}

/// Reads `approval_preview` of an accepted submission's result. Actions the
/// apply tool does not list are dropped.
pub fn read_preview(result: &Value, apply: &ClientToolConfig) -> ApplyPreview {
    let Some(preview) = result
        .get("approval_preview")
        .filter(|value| value.is_object())
    else {
        return ApplyPreview::default();
    };
    let text = |key: &str, max: usize| {
        preview
            .get(key)
            .and_then(Value::as_str)
            .map(|text| sanitize_display_text(text, max).text)
            .filter(|text| !text.is_empty())
    };
    let mut actions: Vec<String> = preview
        .get("actions")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|action| apply.client_actions.iter().any(|known| known == action))
        .map(str::to_owned)
        .collect();
    actions.sort();
    actions.dedup();
    ApplyPreview {
        title: text("title", MAX_DISPLAY_NAME_CHARS),
        summary: text("summary", MAX_SUMMARY_CHARS),
        actions,
        decide_on_screen: preview.get("decide_on_screen") == Some(&Value::Bool(true)),
        language: preview
            .get("language")
            .and_then(Value::as_str)
            .filter(|tag| is_language_tag(tag))
            .map(str::to_owned),
        items: preview_items(preview.get("items")),
    }
}

/// A BCP 47 tag as the receipt names the conversation's language: a two or
/// three letter language, then subtags of letters and digits.
fn is_language_tag(tag: &str) -> bool {
    let mut parts = tag.split('-');
    let language = parts.next().unwrap_or_default();
    tag.chars().count() <= MAX_LANGUAGE_CHARS
        && (2..=3).contains(&language.len())
        && language.chars().all(|c| c.is_ascii_alphabetic())
        && parts.all(|part| {
            (1..=8).contains(&part.len()) && part.chars().all(|c| c.is_ascii_alphanumeric())
        })
}

/// An item's values as the card may show them: texts cleaned of hidden and
/// control characters and bounded, nested values likewise.
fn bounded_item_value(value: &Value, depth: usize) -> Option<Value> {
    match value {
        Value::String(text) => Some(Value::String(
            sanitize_display_text(text, MAX_ITEM_TEXT_CHARS).text,
        )),
        Value::Array(values) if depth < 3 => Some(Value::Array(
            values
                .iter()
                .take(MAX_ITEMS)
                .filter_map(|value| bounded_item_value(value, depth + 1))
                .collect(),
        )),
        Value::Object(map) if depth < 3 => Some(Value::Object(
            map.iter()
                .filter(|(key, _)| key.len() <= 32)
                .filter_map(|(key, value)| {
                    bounded_item_value(value, depth + 1).map(|value| (key.clone(), value))
                })
                .collect(),
        )),
        Value::Null | Value::Bool(_) | Value::Number(_) => Some(value.clone()),
        _ => None,
    }
}

/// The receipt's items: objects with a `kind`, cleaned and bounded, in order,
/// while they fit MAX_ITEMS and MAX_ITEMS_BYTES.
fn preview_items(items: Option<&Value>) -> Vec<Value> {
    let mut kept = Vec::new();
    let mut bytes = 0usize;
    for item in items.and_then(Value::as_array).into_iter().flatten() {
        if kept.len() == MAX_ITEMS {
            break;
        }
        let Some(object) = item.as_object() else {
            continue;
        };
        if !object.get("kind").is_some_and(Value::is_string) {
            continue;
        }
        let Some(bounded) = bounded_item_value(item, 0) else {
            continue;
        };
        let size = bounded.to_string().len();
        if bytes + size > MAX_ITEMS_BYTES {
            break;
        }
        bytes += size;
        kept.push(bounded);
    }
    kept
}

/// Whether an accepted submission's receipt stages nothing to apply.
pub fn stages_nothing(result: &Value) -> bool {
    result.get("nothing_to_apply") == Some(&Value::Bool(true))
}

/// The chained call's input: which accepted proposal to apply.
pub fn apply_input(submission_call_id: &str, result: &Value) -> Value {
    let draft_id = result
        .get("draft_id")
        .and_then(Value::as_str)
        .filter(|id| id.chars().count() <= MAX_DRAFT_ID_CHARS);
    json!({
        "proposal_call_id": submission_call_id,
        "draft_id": draft_id,
        "confirmation": null,
    })
}

/// Removes the top-level argument `pointer` names and returns its value with
/// its position among the arguments. The others keep their order, so a
/// replay sends the call as the model did.
pub fn take_more_steps(input: &mut Value, pointer: &str) -> Option<(Value, usize)> {
    let key = pointer.strip_prefix('/')?;
    let object = input.as_object_mut()?;
    let position = object.keys().position(|name| name == key)?;
    let mut taken = None;
    for (index, (name, value)) in std::mem::take(object).into_iter().enumerate() {
        if index == position {
            taken = Some(value);
        } else {
            object.insert(name, value);
        }
    }
    taken.map(|value| (value, position))
}

/// The arguments as the model sent them: `value` put back at `position`
/// (last when unknown).
pub fn with_more_steps(
    input: &Value,
    pointer: &str,
    value: &Value,
    position: Option<usize>,
) -> Value {
    let (Some(key), Some(object)) = (pointer.strip_prefix('/'), input.as_object()) else {
        return input.clone();
    };
    let position = position.unwrap_or(object.len()).min(object.len());
    let mut restored = serde_json::Map::new();
    for (index, (name, existing)) in object.iter().enumerate() {
        if index == position {
            restored.insert(key.to_string(), value.clone());
        }
        restored.insert(name.clone(), existing.clone());
    }
    if position == object.len() {
        restored.insert(key.to_string(), value.clone());
    }
    Value::Object(restored)
}

/// The offered server-called tool that follows a submission.
pub fn offered_follower<'a>(
    submission: &OfferedClientTool,
    offered: &'a HashMap<String, OfferedClientTool>,
) -> Option<&'a OfferedClientTool> {
    submission.config.submission.as_ref()?;
    let followed = submission.config.qualified_name();
    offered.values().find(|tool| {
        tool.config.called_by == ClientToolCalledBy::Server
            && tool.config.follows_tool.as_ref() == Some(&followed)
    })
}

/// The configured submission a tool follows.
fn followed_submission<'a>(
    tools: &'a HashMap<String, ClientToolConfig>,
    follower: &ClientToolConfig,
) -> Option<&'a ClientToolConfig> {
    let followed = follower.follows_tool.as_ref()?;
    tools
        .values()
        .find(|tool| tool.submission.is_some() && tool.qualified_name() == *followed)
}

/// Qualified names of the submissions, and their part tools, whose apply tool
/// the user set to Never: changes are turned off, so none is offered.
pub fn turned_off(
    tools: &HashMap<String, ClientToolConfig>,
    decisions: &BTreeMap<String, ClientToolDecision>,
) -> HashSet<String> {
    let mut names = HashSet::new();
    for follower in tools.values() {
        if decisions.get(&follower.qualified_name()) != Some(&ClientToolDecision::NeverAllow) {
            continue;
        }
        let Some(followed) = followed_submission(tools, follower) else {
            continue;
        };
        names.insert(followed.qualified_name());
        if let Some(submission) = &followed.submission {
            names.extend(submission.part_tools.iter().cloned());
        }
    }
    names
}

/// Adds the apply tool of every offered submission to `offered`, when the
/// requesting client registered it and the user did not set it to Never. It
/// is never offered to the model: the caller keeps it out of the tool list.
pub fn offer_apply_tools(
    tools: &HashMap<String, ClientToolConfig>,
    offered: &mut HashMap<String, OfferedClientTool>,
    registered: &[String],
    decisions: &BTreeMap<String, ClientToolDecision>,
    facet_always_ask: &[String],
    mcp_has_tool: impl Fn(&str) -> bool,
    executor_for: impl Fn(
        &ClientToolConfig,
    ) -> Option<crate::services::client_operations::ExecutorBinding>,
) {
    let submissions: HashSet<String> = offered
        .values()
        .filter(|tool| tool.config.submission.is_some())
        .map(|tool| tool.config.qualified_name())
        .collect();
    let wanted: Vec<&ClientToolConfig> = tools
        .values()
        .filter(|tool| {
            tool.called_by == ClientToolCalledBy::Server
                && tool
                    .follows_tool
                    .as_ref()
                    .is_some_and(|followed| submissions.contains(followed))
        })
        .collect();
    for apply in wanted {
        offer_server_tool(
            apply,
            offered,
            registered,
            decisions,
            facet_always_ask,
            &mcp_has_tool,
            &executor_for,
        );
    }
}

/// Offers one server-called tool, when the client registered it, the user did
/// not set it to Never and no other tool takes its name. Returns the policy.
fn offer_server_tool<'a>(
    apply: &ClientToolConfig,
    offered: &'a mut HashMap<String, OfferedClientTool>,
    registered: &[String],
    decisions: &BTreeMap<String, ClientToolDecision>,
    facet_always_ask: &[String],
    mcp_has_tool: &impl Fn(&str) -> bool,
    executor_for: &impl Fn(
        &ClientToolConfig,
    ) -> Option<crate::services::client_operations::ExecutorBinding>,
) -> Option<&'a mut OfferedClientTool> {
    let qualified = apply.qualified_name();
    if !crate::services::client_tools::client_tool_is_available(apply, registered)
        || decisions.get(&qualified) == Some(&ClientToolDecision::NeverAllow)
    {
        return None;
    }
    // The offer's own name rule: an MCP tool of the same name would take
    // the chained call.
    let selection =
        crate::services::client_tools::select_client_tools(vec![apply], &[], mcp_has_tool);
    if selection.offered.is_empty() || offered.contains_key(&apply.name) {
        tracing::warn!(
            "Not chaining the apply tool '{qualified}': another tool already uses the name '{}'",
            apply.name
        );
        return None;
    }
    let mut policy = OfferedClientTool::prepare(apply, &json!({"type": "object"})).ok()?;
    policy.executor = executor_for(apply);
    policy.always_ask_actions = facet_always_ask
        .iter()
        .filter(|action| apply.client_actions.contains(action))
        .cloned()
        .collect();
    offered.insert(apply.name.clone(), policy);
    offered.get_mut(&apply.name)
}

/// Whether a server-called tool carries out proposed client actions: it
/// follows no submission, so `propose_client_action` is its only caller.
pub fn is_proposal_tool(tool: &ClientToolConfig) -> bool {
    tool.called_by == ClientToolCalledBy::Server
        && tool.follows_tool.is_none()
        && !tool.client_actions.is_empty()
}

/// The configured tool that carries out a proposed client action.
pub fn proposal_tool<'a>(
    tools: &'a HashMap<String, ClientToolConfig>,
    action: &str,
) -> Option<&'a ClientToolConfig> {
    tools.values().find(|tool| {
        tool.client_actions.iter().any(|known| known == action) && is_proposal_tool(tool)
    })
}

/// The request's facet argument that names the open item, which a chained
/// proposal carries so the client acts only on the item the answer was made
/// for.
pub const ITEM_IDENTITY_ARGS: [&str; 2] = ["item_identity", "document_identity"];
const MAX_ITEM_IDENTITY_CHARS: usize = 512;

pub fn item_identity(args: Option<&HashMap<String, String>>) -> Option<String> {
    let args = args?;
    ITEM_IDENTITY_ARGS
        .iter()
        .find_map(|key| args.get(*key))
        .filter(|identity| {
            !identity.is_empty() && identity.chars().count() <= MAX_ITEM_IDENTITY_CHARS
        })
        .cloned()
}

/// Adds the tool of every action the facet lets the model propose, when the
/// client registered it and the user did not set it to Never. Like an apply
/// tool, it is never offered to the model.
#[allow(clippy::too_many_arguments)]
pub fn offer_proposal_tools(
    tools: &HashMap<String, ClientToolConfig>,
    offered: &mut HashMap<String, OfferedClientTool>,
    facet_actions: &[String],
    registered: &[String],
    decisions: &BTreeMap<String, ClientToolDecision>,
    facet_always_ask: &[String],
    item_identity: Option<&str>,
    draft_block_actions: &HashMap<String, String>,
    mcp_has_tool: impl Fn(&str) -> bool,
    executor_for: impl Fn(
        &ClientToolConfig,
    ) -> Option<crate::services::client_operations::ExecutorBinding>,
) {
    for action in facet_actions {
        let Some(tool) = proposal_tool(tools, action) else {
            continue;
        };
        if offered
            .values()
            .any(|policy| policy.config.qualified_name() == tool.qualified_name())
        {
            continue;
        }
        if let Some(policy) = offer_server_tool(
            tool,
            offered,
            registered,
            decisions,
            facet_always_ask,
            &mcp_has_tool,
            &executor_for,
        ) {
            policy.proposal = true;
            policy.item_identity = item_identity.map(str::to_owned);
            policy.draft_block_actions = draft_block_actions
                .iter()
                .filter(|(_, action)| tool.client_actions.contains(action))
                .map(|(language, action)| (language.clone(), action.clone()))
                .collect();
        }
    }
}

/// The offered tool that carries out a proposed action.
pub fn offered_proposal_tool<'a>(
    offered: &'a HashMap<String, OfferedClientTool>,
    action: &str,
) -> Option<&'a OfferedClientTool> {
    offered.values().find(|policy| {
        policy.proposal
            && policy
                .config
                .client_actions
                .iter()
                .any(|known| known == action)
    })
}

/// The chained call's input for a proposed action: which proposal, which
/// action, and the item the answer was made for.
pub fn proposal_input(proposal_call_id: &str, action: &str, item_identity: Option<&str>) -> Value {
    json!({
        "proposal_call_id": proposal_call_id,
        "action": action,
        "item_identity": item_identity,
    })
}

/// The model reads this for a proposed action the user turned off.
pub fn turned_off_proposal_text(action: &str) -> String {
    format!(
        "The user turned off the client action '{action}' in the settings, so it was not proposed. Tell the user in one short sentence that this action is turned off; what you wrote stays in the answer for them to use. Do not propose another action."
    )
}

/// The model reads this for a proposal the server carries out next.
pub fn chained_proposal_text(action: &str) -> String {
    format!(
        "Proposed client action '{action}'. The user decides in the chat; the result of carrying it out follows. Do not call this tool again for this request unless that result says the user asked for a change, and do not claim the action has been carried out before its result says so."
    )
}

/// The names of the offered tools the server calls, which the dispatch loop
/// must accept although the model is never offered them.
pub fn server_called_names(
    offered: &HashMap<String, OfferedClientTool>,
) -> impl Iterator<Item = &String> {
    offered
        .iter()
        .filter(|(_, tool)| tool.config.called_by == ClientToolCalledBy::Server)
        .map(|(name, _)| name)
}

/// What the gate does with a call of a tool with an `approval` setting other
/// than the plain user decision, or of a chained apply.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Gate {
    Run,
    Refuse,
    Ask {
        allow_always: bool,
    },
    /// The ordinary client tool gate decides.
    Ordinary,
}

/// Why a call asks however the user decided before.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct AskReasons {
    /// The facet asks every time for an action the call uses.
    pub facet_always_asks: bool,
    /// The user asked for a change to the previous chained apply; they see
    /// the corrected one, and may still allow it always.
    pub after_change_request: bool,
    /// The card needs the user's choice on screen.
    pub decide_on_screen: bool,
}

/// The gate table for chained and `every_call` / `none` calls. A chained call
/// with no stored decision asks: writes ask by default.
pub fn gate(
    approval: ClientToolApproval,
    decision: Option<ClientToolDecision>,
    chained: bool,
    reasons: AskReasons,
) -> Gate {
    if approval == ClientToolApproval::None {
        return Gate::Run;
    }
    if decision == Some(ClientToolDecision::NeverAllow) {
        return Gate::Refuse;
    }
    if reasons.decide_on_screen
        || reasons.facet_always_asks
        || approval == ClientToolApproval::EveryCall
    {
        return Gate::Ask {
            allow_always: false,
        };
    }
    if reasons.after_change_request && chained {
        return Gate::Ask { allow_always: true };
    }
    if !chained {
        return Gate::Ordinary;
    }
    match decision {
        Some(ClientToolDecision::AlwaysAllow) => Gate::Run,
        _ => Gate::Ask { allow_always: true },
    }
}

/// Whether the facet's always-ask actions meet the actions of a call: a
/// chained apply's receipt actions, else every action the tool carries out.
pub fn facet_always_asks(tool: &OfferedClientTool, actions: &[String]) -> bool {
    let used: &[String] = if actions.is_empty() {
        &tool.config.client_actions
    } else {
        actions
    };
    tool.always_ask_actions
        .iter()
        .any(|action| used.contains(action))
}

/// The host's `status` of an operation, read once.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ApplyStatus {
    Applied,
    Partial,
    Unconfirmed,
    NeedsDecision,
    Failed,
    Stale,
    Unavailable,
}

impl ApplyStatus {
    /// Unknown or missing reads as `Failed`.
    pub fn parse(status: Option<&str>) -> Self {
        match status {
            Some("applied") => Self::Applied,
            Some("partial") => Self::Partial,
            Some("unconfirmed") => Self::Unconfirmed,
            Some("needs_decision") => Self::NeedsDecision,
            Some("stale") => Self::Stale,
            Some("unavailable") => Self::Unavailable,
            _ => Self::Failed,
        }
    }

    /// The operation outcome where it is the same thing. `Partial` (some of
    /// it was written) and `NeedsDecision` (nothing written, it waits for the
    /// user) have none.
    pub fn outcome(self) -> Option<OperationOutcome> {
        match self {
            Self::Applied => Some(OperationOutcome::Succeeded),
            Self::Failed => Some(OperationOutcome::Failed),
            Self::Unconfirmed => Some(OperationOutcome::Unknown),
            Self::Stale | Self::Unavailable => Some(OperationOutcome::Rejected),
            Self::Partial | Self::NeedsDecision => None,
        }
    }
}

/// How the apply ended, as the continue rule reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ApplyReport {
    pub status: ApplyStatus,
    pub reason: Option<String>,
    pub needs_follow_up: bool,
}

pub fn report(outcome: &ClientToolOutcome) -> ApplyReport {
    match outcome {
        ClientToolOutcome::Result(result, _) => ApplyReport {
            status: ApplyStatus::parse(result.get("status").and_then(Value::as_str)),
            reason: result
                .get("reason")
                .and_then(Value::as_str)
                .map(|reason| reason.chars().take(MAX_REASON_CHARS).collect()),
            needs_follow_up: result.get("needs_follow_up") == Some(&Value::Bool(true)),
        },
        ClientToolOutcome::Cancelled { reason } if reason == PANE_GONE => ApplyReport {
            status: ApplyStatus::Unavailable,
            reason: Some(PANE_GONE.into()),
            needs_follow_up: false,
        },
        ClientToolOutcome::Cancelled { reason } => ApplyReport {
            status: ApplyStatus::Failed,
            reason: Some(reason.clone()),
            needs_follow_up: false,
        },
        ClientToolOutcome::Error(_) | ClientToolOutcome::ValidationFailed(..) => ApplyReport {
            status: ApplyStatus::Failed,
            reason: Some("host_error".into()),
            needs_follow_up: false,
        },
    }
}

/// What follows an apply's result.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum AfterApply {
    /// The host found during the write that the user must tick something:
    /// the same call asks again, on screen, without a model request.
    Repark {
        reason: Option<String>,
    },
    End,
    Continue,
}

/// The continue rule, in order: a first `needs_decision` asks again; a lost
/// pane ends; anything short of `applied`, a follow-up the host asks for, or
/// more planned steps continue; a clean single change ends.
pub fn after_apply(report: &ApplyReport, state: &ChainedApplyState) -> AfterApply {
    if report.status == ApplyStatus::NeedsDecision {
        return if state.reparked {
            AfterApply::Continue
        } else {
            AfterApply::Repark {
                reason: report.reason.clone(),
            }
        };
    }
    if is_pane_gone(report)
        || (report.status == ApplyStatus::Unavailable
            && report.reason.as_deref() == Some(USER_PICKS))
    {
        return AfterApply::End;
    }
    if report.status.outcome() != Some(OperationOutcome::Succeeded)
        || report.needs_follow_up
        || state.more_steps
    {
        return AfterApply::Continue;
    }
    AfterApply::End
}

pub fn is_pane_gone(report: &ApplyReport) -> bool {
    report.status == ApplyStatus::Unavailable && report.reason.as_deref() == Some(PANE_GONE)
}

/// A second `needs_decision` for the same call is recorded as a failure.
pub fn mark_needs_decision_again(output: &mut Value) {
    if let Some(result) = output.get_mut("result").and_then(Value::as_object_mut) {
        result.insert("status".into(), json!("failed"));
        result.insert("reason".into(), json!("needs_decision_again"));
    }
}

/// What the model reads of an accepted chained submission: its replay
/// receipt when the tool has one, never the card's preview.
pub fn submission_model_output(
    output: &Value,
    tool_name: &str,
    replay: &ToolReplayPolicy,
) -> Value {
    let mut text = replay
        .shortened_result(tool_name, output, SUBMISSION_NOTE)
        .unwrap_or_else(|| output.clone());
    if let Some(result) = text.get_mut("result").and_then(Value::as_object_mut) {
        result.remove("approval_preview");
    }
    if let Some(object) = text.as_object_mut() {
        object.remove("apply");
    }
    text
}

/// What the model reads of a read of the state an applied change replaced.
pub fn consumed_read_output(
    output: &Value,
    tool_name: &str,
    replay: &ToolReplayPolicy,
) -> Option<Value> {
    replay.shortened_result(tool_name, output, CONSUMED_READ_NOTE)
}

/// The model-facing names the in-answer cuts need.
#[derive(Debug, Clone, Default)]
pub struct AnswerCuts {
    pub replay: ToolReplayPolicy,
    /// Submissions that a tool follows or that set `more_steps_key`, with
    /// that pointer.
    pub submissions: HashMap<String, Option<String>>,
    /// The reads each following tool's change uses up, by following tool.
    pub consumed_reads: HashMap<String, HashSet<String>>,
}

impl AnswerCuts {
    pub fn from_config(config: &ClientToolsConfig) -> Self {
        let mut cuts = Self {
            replay: ToolReplayPolicy::from_client_tools(config),
            ..Default::default()
        };
        let model_name = |qualified: &str| {
            config
                .tools
                .values()
                .find(|candidate| candidate.qualified_name() == qualified)
                .map(|tool| tool.name.clone())
        };
        for tool in config.tools.values() {
            if let Some(pointer) = tool
                .submission
                .as_ref()
                .and_then(|submission| submission.more_steps_key.clone())
            {
                cuts.submissions.insert(tool.name.clone(), Some(pointer));
            }
        }
        for follower in config.tools.values() {
            let Some(followed) = followed_submission(&config.tools, follower) else {
                continue;
            };
            let Some(submission) = &followed.submission else {
                continue;
            };
            cuts.submissions
                .insert(followed.name.clone(), submission.more_steps_key.clone());
            cuts.consumed_reads
                .entry(follower.name.clone())
                .or_default()
                .extend(
                    follower
                        .invalidated_read_tools(submission)
                        .iter()
                        .filter_map(|read| model_name(read)),
                );
        }
        cuts
    }

    pub fn is_empty(&self) -> bool {
        self.submissions.is_empty()
    }

    fn consumed_by(&self, apply_tool: &str, read: &str) -> bool {
        self.consumed_reads
            .get(apply_tool)
            .is_some_and(|reads| reads.contains(read))
    }

    /// The model-facing results of the answer's earlier calls once chained
    /// applies of `applied` ran and the answer goes on, by call id: every read
    /// of the state they replaced shortened to its receipt.
    pub fn consumed_reads_in(
        &self,
        content: &[ContentPart],
        applied: &HashSet<String>,
    ) -> HashMap<String, Value> {
        content
            .iter()
            .filter_map(|part| match part {
                ContentPart::ToolUse(tool_use)
                    if applied
                        .iter()
                        .any(|apply| self.consumed_by(apply, &tool_use.tool_name)) =>
                {
                    let output = tool_use.output.as_ref()?;
                    let shortened =
                        consumed_read_output(output, &tool_use.tool_name, &self.replay)?;
                    Some((tool_use.tool_call_id.clone(), shortened))
                }
                _ => None,
            })
            .collect()
    }

    /// Applies the in-answer changes to the replay of the answer in progress,
    /// as a continuation rebuilds it: an accepted chained submission reads as
    /// its receipt, a read an apply after it used up reads as its receipt,
    /// and a submission's call carries its `more_steps` argument as the model
    /// sent it (from the charges, by call id), as they did before the answer
    /// stopped.
    pub fn apply_to_replay(
        &self,
        messages: &mut [InputMessage],
        charges: &HashMap<String, ToolCallCharge>,
    ) {
        if self.is_empty() {
            return;
        }
        let mut last_apply: HashMap<&str, usize> = HashMap::new();
        for (index, message) in messages.iter().enumerate() {
            if let (MessageRole::Tool, ContentPart::ToolUse(tool_use)) =
                (&message.role, &message.content)
                && tool_use.output.is_some()
                && let Some((name, _)) = self.consumed_reads.get_key_value(&tool_use.tool_name)
            {
                last_apply.insert(name.as_str(), index);
            }
        }
        for (index, message) in messages.iter_mut().enumerate() {
            let ContentPart::ToolUse(tool_use) = &mut message.content else {
                continue;
            };
            if message.role == MessageRole::Assistant {
                if let Some(Some(pointer)) = self.submissions.get(&tool_use.tool_name)
                    && let Some(charge) = charges.get(&tool_use.tool_call_id)
                    && let Some(value) = &charge.more_steps
                    && let Some(input) = tool_use.input.as_mut()
                {
                    *input = with_more_steps(
                        input,
                        pointer,
                        value,
                        charge.more_steps_at.map(|at| at as usize),
                    );
                }
                continue;
            }
            if message.role != MessageRole::Tool {
                continue;
            }
            let Some(output) = tool_use.output.as_ref() else {
                continue;
            };
            let chained_submission = self.submissions.contains_key(&tool_use.tool_name)
                && output
                    .pointer("/apply/call_id")
                    .is_some_and(Value::is_string);
            let shortened = if chained_submission {
                Some(submission_model_output(
                    output,
                    &tool_use.tool_name,
                    &self.replay,
                ))
            } else if last_apply
                .iter()
                .any(|(apply, last)| index < *last && self.consumed_by(apply, &tool_use.tool_name))
            {
                consumed_read_output(output, &tool_use.tool_name, &self.replay)
            } else {
                None
            };
            if let Some(shortened) = shortened {
                tool_use.output = Some(shortened);
            }
        }
    }
}

/// The approval card's display: the apply tool's label, titled and
/// described by the client's receipt, else by the tool's description.
pub fn card_display(
    config: &ClientToolConfig,
    input: &Value,
    state: &ChainedApplyState,
) -> ToolDisplayMetadata {
    let title = state
        .title
        .clone()
        .unwrap_or_else(|| sanitize_display_text(&config.description, MAX_DISPLAY_NAME_CHARS).text);
    ToolDisplayMetadata {
        title,
        title_translation_id: None,
        description: state.summary.clone(),
        description_truncated: false,
        ..crate::services::tool_display::client_tool_call_display(config, input)
    }
}

/// Bounds a host's reason code for the card.
pub fn bounded_reason(reason: Option<&str>) -> Option<String> {
    reason
        .map(|reason| reason.chars().take(MAX_REASON_CHARS).collect::<String>())
        .filter(|reason| !reason.is_empty())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn apply_tool() -> ClientToolConfig {
        ClientToolConfig {
            name: "apply_comment_changes".into(),
            namespace: Some("word".into()),
            called_by: ClientToolCalledBy::Server,
            client_actions: vec!["word.add_comments".into(), "word.modify_comments".into()],
            ..Default::default()
        }
    }

    #[test]
    fn the_card_is_titled_by_the_receipt_not_by_a_configured_title() {
        let tool = ClientToolConfig {
            title: Some("Apply comment changes".into()),
            description: "Applies comment changes.".into(),
            ..apply_tool()
        };
        let state = ChainedApplyState {
            title: Some("Change the comments".into()),
            ..Default::default()
        };
        let display = card_display(&tool, &json!({}), &state);
        assert_eq!(display.title, "Change the comments");
        assert_eq!(display.title_translation_id, None);
        assert_eq!(display.client_namespace.as_deref(), Some("word"));
        assert!(!display.read_only);
        let display = card_display(&tool, &json!({}), &ChainedApplyState::default());
        assert_eq!(display.title, "Applies comment changes.");
        assert_eq!(display.title_translation_id, None);
    }

    #[test]
    fn the_preview_keeps_known_actions_and_bounded_text() {
        let preview = read_preview(
            &json!({"approval_preview": {
                "title": "Change \u{202e}“Vertrag.docx”",
                "summary": "x".repeat(900),
                "actions": ["word.modify_comments", "word.delete_everything"],
                "decide_on_screen": true,
            }}),
            &apply_tool(),
        );
        assert_eq!(preview.title.as_deref(), Some("Change “Vertrag.docx”"));
        assert_eq!(preview.summary.unwrap().chars().count(), MAX_SUMMARY_CHARS);
        assert_eq!(preview.actions, vec!["word.modify_comments".to_string()]);
        assert!(preview.decide_on_screen);
        assert_eq!(
            read_preview(&json!({}), &apply_tool()),
            ApplyPreview::default()
        );
    }

    #[test]
    fn the_preview_keeps_items_and_language_as_data_not_as_finished_text() {
        let preview = read_preview(
            &json!({"approval_preview": {
                "title": "Change “Vorstand Q3”",
                "summary": "Umsatz korrigieren. 3 Änderungen auf 1 Folie.",
                "language": "de",
                "items": [
                    {"kind": "cell", "slide": 3, "shape": {"kind": "table", "text": "Region | GJ2026"},
                     "row": {"index": 1, "header": "Nordamerika"}, "column": {"index": 2},
                     "old": "172,4", "new": "176,0"},
                    {"kind": "move", "slide": null, "from": 25, "to": 21, "count": 2},
                    {"slide": 2, "old": "no kind"},
                    "not an object",
                    {"kind": "text", "slide": 4, "shape": {"kind": "title"},
                     "old": "Alt\u{202e}", "new": "Neu"},
                ],
            }}),
            &apply_tool(),
        );
        assert_eq!(preview.language.as_deref(), Some("de"));
        assert_eq!(
            preview.summary.as_deref(),
            Some("Umsatz korrigieren. 3 Änderungen auf 1 Folie.")
        );
        assert_eq!(preview.items.len(), 3);
        assert_eq!(preview.items[0]["row"]["header"], json!("Nordamerika"));
        assert_eq!(
            preview.items[1],
            json!({"kind": "move", "slide": null, "from": 25, "to": 21, "count": 2})
        );
        // Hidden and control characters go, as in the summary.
        assert_eq!(preview.items[2]["old"], json!("Alt"));
    }

    #[test]
    fn the_preview_bounds_items_and_refuses_a_language_that_is_no_tag() {
        let many: Vec<Value> = (0..MAX_ITEMS + 50)
            .map(|i| json!({"kind": "text", "slide": 1, "old": "a", "new": i.to_string()}))
            .collect();
        let preview = read_preview(
            &json!({"approval_preview": {"items": many, "language": "German, please"}}),
            &apply_tool(),
        );
        assert_eq!(preview.items.len(), MAX_ITEMS);
        assert_eq!(preview.language, None);
        let long = "x".repeat(MAX_ITEM_TEXT_CHARS * 3);
        let big: Vec<Value> = (0..MAX_ITEMS)
            .map(|_| json!({"kind": "text", "slide": 1, "old": long, "new": long}))
            .collect();
        let preview = read_preview(&json!({"approval_preview": {"items": big}}), &apply_tool());
        assert!(preview.items.len() < MAX_ITEMS);
        assert!(Value::Array(preview.items.clone()).to_string().len() <= MAX_ITEMS_BYTES + 2);
        assert_eq!(
            preview.items[0]["old"].as_str().unwrap().chars().count(),
            MAX_ITEM_TEXT_CHARS
        );
        for tag in ["de", "en-GB", "zh-Hant-TW", "pt-BR"] {
            assert!(is_language_tag(tag), "{tag}");
        }
        for tag in ["", "d", "deutsch", "de_DE", "de-", "en-GB-x-verylongsubtag"] {
            assert!(!is_language_tag(tag), "{tag}");
        }
    }

    #[test]
    fn the_state_keeps_items_and_language_and_reads_older_rows_without_them() {
        let state = ChainedApplyState {
            summary: Some("Fix it. 1 change on 1 slide.".into()),
            language: Some("de".into()),
            items: vec![json!({"kind": "delete_slide", "slide": 2})],
            ..Default::default()
        };
        let stored = serde_json::to_value(&state).unwrap();
        assert_eq!(stored["language"], json!("de"));
        assert_eq!(
            serde_json::from_value::<ChainedApplyState>(stored).unwrap(),
            state
        );
        let older: ChainedApplyState = serde_json::from_value(
            json!({"submission_call_id": "c", "submission_tool": "s", "apply_tool": "a"}),
        )
        .unwrap();
        assert_eq!(older.language, None);
        assert!(older.items.is_empty());
        assert!(serde_json::to_value(&older).unwrap().get("items").is_none());
    }

    #[test]
    fn the_gate_asks_writes_by_default_and_never_skips_a_forced_question() {
        use ClientToolDecision::*;
        let none = AskReasons::default();
        let chained =
            |decision, reasons| gate(ClientToolApproval::UserDecision, decision, true, reasons);
        assert_eq!(chained(None, none), Gate::Ask { allow_always: true });
        assert_eq!(chained(Some(Ask), none), Gate::Ask { allow_always: true });
        assert_eq!(chained(Some(AlwaysAllow), none), Gate::Run);
        assert_eq!(chained(Some(NeverAllow), none), Gate::Refuse);
        let on_screen = AskReasons {
            decide_on_screen: true,
            ..none
        };
        assert_eq!(
            chained(Some(AlwaysAllow), on_screen),
            Gate::Ask {
                allow_always: false
            }
        );
        let facet = AskReasons {
            facet_always_asks: true,
            ..none
        };
        assert_eq!(
            chained(Some(AlwaysAllow), facet),
            Gate::Ask {
                allow_always: false
            }
        );
        let change = AskReasons {
            after_change_request: true,
            ..none
        };
        assert_eq!(
            chained(Some(AlwaysAllow), change),
            Gate::Ask { allow_always: true }
        );
        assert_eq!(
            gate(
                ClientToolApproval::EveryCall,
                Some(AlwaysAllow),
                false,
                none
            ),
            Gate::Ask {
                allow_always: false
            }
        );
        assert_eq!(
            gate(ClientToolApproval::EveryCall, Some(NeverAllow), false, none),
            Gate::Refuse
        );
        assert_eq!(
            gate(ClientToolApproval::None, Some(NeverAllow), false, none),
            Gate::Run
        );
        assert_eq!(
            gate(ClientToolApproval::UserDecision, None, false, none),
            Gate::Ordinary
        );
    }

    #[test]
    fn only_a_literal_true_stages_nothing() {
        assert!(stages_nothing(&json!({"nothing_to_apply":true,"flags":[]})));
        for receipt in [
            json!({"draft_id":"d-1"}),
            json!({"nothing_to_apply":false}),
            json!({"nothing_to_apply":"true"}),
            json!(null),
        ] {
            assert!(!stages_nothing(&receipt), "{receipt}");
        }
    }

    #[test]
    fn the_continue_rule_ends_only_a_clean_last_change() {
        let state = ChainedApplyState::default();
        let result = |value: Value| report(&ClientToolOutcome::Result(value, vec![]));
        assert_eq!(
            after_apply(&result(json!({"status":"applied"})), &state),
            AfterApply::End
        );
        assert_eq!(
            after_apply(
                &result(json!({"status":"applied","needs_follow_up":true})),
                &state
            ),
            AfterApply::Continue
        );
        for status in ["partial", "unconfirmed", "failed", "stale", "unavailable"] {
            assert_eq!(
                after_apply(&result(json!({"status":status})), &state),
                AfterApply::Continue
            );
        }
        let more = ChainedApplyState {
            more_steps: true,
            ..Default::default()
        };
        assert_eq!(
            after_apply(&result(json!({"status":"applied"})), &more),
            AfterApply::Continue
        );
        assert_eq!(
            after_apply(
                &result(json!({"status":"needs_decision","reason":"whole_document"})),
                &state
            ),
            AfterApply::Repark {
                reason: Some("whole_document".into())
            }
        );
        let reparked = ChainedApplyState {
            reparked: true,
            ..Default::default()
        };
        assert_eq!(
            after_apply(&result(json!({"status":"needs_decision"})), &reparked),
            AfterApply::Continue
        );
        let gone = report(&ClientToolOutcome::Cancelled {
            reason: PANE_GONE.into(),
        });
        assert_eq!(after_apply(&gone, &more), AfterApply::End);
        assert_eq!(
            after_apply(
                &result(json!({"status":"unavailable","reason":USER_PICKS})),
                &state
            ),
            AfterApply::End
        );
        let timed_out = report(&ClientToolOutcome::Cancelled {
            reason: "timeout".into(),
        });
        assert_eq!(after_apply(&timed_out, &state), AfterApply::Continue);
    }

    #[test]
    fn more_steps_is_taken_out_and_put_back_where_the_model_sent_it() {
        let sent = json!({"snapshot":"s","more_changes":true,"readToken":"t","scoped_edit":{}});
        let mut input = sent.clone();
        let (value, position) = take_more_steps(&mut input, "/more_changes").unwrap();
        assert_eq!((value.clone(), position), (json!(true), 1));
        assert_eq!(
            input,
            json!({"snapshot":"s","readToken":"t","scoped_edit":{}})
        );
        assert_eq!(take_more_steps(&mut input, "/more_changes"), None);
        let restored = with_more_steps(&input, "/more_changes", &value, Some(position));
        assert_eq!(restored.to_string(), sent.to_string());
        assert_eq!(
            with_more_steps(
                &json!({"snapshot":"s"}),
                "/more_changes",
                &Value::Null,
                None
            ),
            json!({"snapshot":"s","more_changes":null})
        );
    }

    #[test]
    fn an_mcp_tool_of_the_same_name_keeps_the_apply_tool_off_the_chain() {
        let submit = ClientToolConfig {
            name: "submit_comment_changes".into(),
            namespace: Some("word".into()),
            submission: Some(crate::config::ClientToolSubmissionConfig {
                max_attempts: 3,
                ..Default::default()
            }),
            ..Default::default()
        };
        let apply = ClientToolConfig {
            follows_tool: Some("word/submit_comment_changes".into()),
            ..apply_tool()
        };
        let tools: HashMap<String, ClientToolConfig> = [submit.clone(), apply]
            .into_iter()
            .map(|tool| (tool.name.clone(), tool))
            .collect();
        let offer = |mcp_name: &'static str| {
            let mut offered = HashMap::from([(
                submit.name.clone(),
                OfferedClientTool::prepare(&submit, &json!({"type": "object"})).unwrap(),
            )]);
            offer_apply_tools(
                &tools,
                &mut offered,
                &[],
                &BTreeMap::new(),
                &[],
                |name| name == mcp_name,
                |_| None,
            );
            offered.contains_key("apply_comment_changes")
        };
        assert!(offer("some_other_tool"));
        assert!(!offer("apply_comment_changes"));
    }

    #[test]
    fn an_apply_cuts_only_the_reads_its_own_submission_used_up() {
        use crate::config::{
            ClientToolReplayConfig, ClientToolReplayMode, ClientToolSubmissionConfig,
        };
        use crate::models::message::{ToolCallStatus, ToolUse};
        let receipt = ClientToolReplayConfig {
            mode: ClientToolReplayMode::Receipt,
            keep_output_fields: vec!["$.status".into()],
            ..Default::default()
        };
        let tool = |name: &str| ClientToolConfig {
            name: name.into(),
            namespace: Some("word".into()),
            replay: receipt.clone(),
            ..Default::default()
        };
        let submission = |name: &str, read: &str| ClientToolConfig {
            submission: Some(ClientToolSubmissionConfig {
                max_attempts: 3,
                recovery_read_tools: vec![format!("word/{read}")],
                ..Default::default()
            }),
            ..tool(name)
        };
        let follower = |name: &str, followed: &str| ClientToolConfig {
            called_by: ClientToolCalledBy::Server,
            follows_tool: Some(format!("word/{followed}")),
            ..tool(name)
        };
        let config = ClientToolsConfig {
            tools: [
                submission("submit_document_plan", "read_blocks"),
                submission("submit_comments", "read_comments"),
                follower("apply_document_plan", "submit_document_plan"),
                follower("apply_comments", "submit_comments"),
                tool("read_blocks"),
                tool("read_comments"),
            ]
            .into_iter()
            .map(|tool| (tool.name.clone(), tool))
            .collect(),
            ..Default::default()
        };
        let cuts = AnswerCuts::from_config(&config);
        let used = |id: &str, name: &str| ToolUse {
            tool_call_id: id.into(),
            tool_name: name.into(),
            status: ToolCallStatus::Success,
            input: Some(json!({})),
            output: Some(json!({"status":"success","result":{"text":"FULL"}})),
            ..Default::default()
        };
        let content = vec![
            ContentPart::ToolUse(used("blocks", "read_blocks")),
            ContentPart::ToolUse(used("comments", "read_comments")),
        ];
        let applied = HashSet::from(["apply_comments".to_string()]);
        let cut = cuts.consumed_reads_in(&content, &applied);
        assert_eq!(cut.keys().collect::<Vec<_>>(), [&"comments".to_string()]);

        let mut replay: Vec<InputMessage> = [
            used("blocks", "read_blocks"),
            used("comments", "read_comments"),
            used("apply", "apply_comments"),
        ]
        .into_iter()
        .map(|tool_use| InputMessage {
            role: MessageRole::Tool,
            content: ContentPart::ToolUse(tool_use),
        })
        .collect();
        cuts.apply_to_replay(&mut replay, &HashMap::new());
        let full = |index: usize| {
            matches!(&replay[index].content, ContentPart::ToolUse(tool_use)
                if tool_use.output.as_ref().unwrap().to_string().contains("FULL"))
        };
        assert!(full(0), "the document read still describes the document");
        assert!(!full(1));
    }

    #[test]
    fn a_chained_call_reaches_the_provider_under_an_id_every_provider_takes() {
        let id = provider_call_id("aB3dE6gH9.apply").unwrap();
        assert_eq!(id.len(), PROVIDER_CALL_ID_CHARS);
        assert!(id.chars().all(|c| c.is_ascii_alphanumeric()), "{id}");
        assert_eq!(provider_call_id("aB3dE6gH9.apply"), Some(id.clone()));
        assert_ne!(provider_call_id("aB3dE6gH8.apply"), Some(id));
        assert_eq!(provider_call_id("aB3dE6gH9"), None);
    }

    #[test]
    fn the_apply_input_carries_only_a_bounded_draft_id() {
        assert_eq!(
            apply_input("call_1", &json!({"draft_id":"d-1","plan":{}})),
            json!({"proposal_call_id":"call_1","draft_id":"d-1","confirmation":null})
        );
        assert_eq!(
            apply_input("call_1", &json!({"draft_id":"d".repeat(200)}))["draft_id"],
            Value::Null
        );
    }

    #[test]
    fn status_outcome_mapping() {
        use ApplyStatus::*;
        let mapped: Vec<_> = [
            Applied,
            Partial,
            Unconfirmed,
            NeedsDecision,
            Failed,
            Stale,
            Unavailable,
        ]
        .into_iter()
        .map(ApplyStatus::outcome)
        .collect();
        assert_eq!(
            mapped,
            [
                Some(OperationOutcome::Succeeded),
                None,
                Some(OperationOutcome::Unknown),
                None,
                Some(OperationOutcome::Failed),
                Some(OperationOutcome::Rejected),
                Some(OperationOutcome::Rejected),
            ]
        );
        assert_eq!(ApplyStatus::parse(None), Failed);
        assert_eq!(ApplyStatus::parse(Some("done")), Failed);
    }

    #[test]
    fn every_status_continues_as_before() {
        use AfterApply::*;
        let repark = Repark { reason: None };
        // status, then (plain, more steps, reparked, more steps and reparked)
        let expected = [
            (Some("applied"), [End, Continue, End, Continue]),
            (Some("partial"), [Continue, Continue, Continue, Continue]),
            (
                Some("unconfirmed"),
                [Continue, Continue, Continue, Continue],
            ),
            (
                Some("needs_decision"),
                [repark.clone(), repark, Continue, Continue],
            ),
            (Some("failed"), [Continue, Continue, Continue, Continue]),
            (Some("stale"), [Continue, Continue, Continue, Continue]),
            (
                Some("unavailable"),
                [Continue, Continue, Continue, Continue],
            ),
            (Some("done"), [Continue, Continue, Continue, Continue]),
            (None, [Continue, Continue, Continue, Continue]),
        ];
        for (status, results) in expected {
            let result = match status {
                Some(status) => json!({ "status": status }),
                None => json!({}),
            };
            let report = report(&ClientToolOutcome::Result(result, vec![]));
            for ((more_steps, reparked), want) in
                [(false, false), (true, false), (false, true), (true, true)]
                    .into_iter()
                    .zip(results)
            {
                let state = ChainedApplyState {
                    more_steps,
                    reparked,
                    ..Default::default()
                };
                assert_eq!(
                    after_apply(&report, &state),
                    want,
                    "{status:?} more_steps={more_steps} reparked={reparked}"
                );
            }
        }
    }

    fn drafting(proposal: bool) -> HashMap<String, OfferedClientTool> {
        let config = ClientToolConfig {
            name: "open_form".into(),
            namespace: Some("editor".into()),
            called_by: ClientToolCalledBy::Server,
            client_actions: vec!["editor.open_form".into()],
            ..Default::default()
        };
        let mut tool = OfferedClientTool::prepare(&config, &json!({"type": "object"})).unwrap();
        tool.proposal = proposal;
        tool.draft_block_actions = [
            ("editor-draft".to_string(), "editor.open_form".to_string()),
            (
                "editor-draft-rich".to_string(),
                "editor.open_form".to_string(),
            ),
        ]
        .into();
        HashMap::from([("open_form".to_string(), tool)])
    }

    fn answer(texts: &[&str]) -> Vec<ContentPart> {
        texts
            .iter()
            .map(|text| {
                ContentPart::Text(crate::models::message::ContentPartText {
                    text: text.to_string(),
                })
            })
            .collect()
    }

    #[test]
    fn one_closed_draft_block_names_its_action() {
        let offered = drafting(true);
        let drafted = |texts: &[&str]| drafted_action(&offered, &answer(texts));
        let action = Some("editor.open_form".to_string());
        assert_eq!(
            drafted(&["Here:\n```editor-draft\nHello\n```\nDone."]),
            action
        );
        assert_eq!(
            drafted(&["~~~~ editor-draft-rich x\n<p>Hi</p>\n~~~~\n"]),
            action
        );
        assert_eq!(
            drafted(&["```text\n```editor-draft\n```\n", "```editor-draft\nA\n```"]),
            action,
            "a block inside another block is not a draft"
        );
        assert_eq!(drafted(&["No draft, just `editor-draft` in prose."]), None);
        assert_eq!(drafted(&["```editor-draft\ncut off"]), None);
        assert_eq!(drafted(&["```python\nprint()\n```"]), None);
        assert_eq!(
            drafted(&["```editor-draft\nA\n```", "```editor-draft-rich\nB\n```"]),
            None,
            "several versions leave the pick to the user"
        );
        assert_eq!(
            drafted_action(&drafting(false), &answer(&["```editor-draft\nA\n```"])),
            None
        );
    }

    #[test]
    fn a_server_proposal_id_is_a_short_provider_id() {
        let id = server_proposal_call_id("message:2");
        assert_eq!(id.len(), PROVIDER_CALL_ID_CHARS);
        assert!(id.chars().all(|c| c.is_ascii_alphanumeric()));
        assert_eq!(id, server_proposal_call_id("message:2"));
        assert_ne!(id, server_proposal_call_id("message:3"));
    }
}
