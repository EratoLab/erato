//! The label a tool call shows: what it does to what, and where. A mapping
//! only names pointers into the call's arguments and picks from closed lists;
//! code reads every value through those pointers, so whoever wrote the mapping
//! (by hand, by rules or a model) cannot put text of its own on the card.

mod arguments;
pub mod cache;
pub mod change;
mod choices;
pub mod context;
pub mod machine_id;
pub mod model;
pub mod own;
pub mod pointer;
mod recipients;
pub mod rules;
pub mod spoken;
mod sql;
mod words;

pub use arguments::{json_strings_read, readable_arguments};
pub use context::ToolResultContext;

use crate::models::message::{
    ToolCallAction, ToolCallLabel, ToolCallLabelItem, ToolCallLabelSlot, ToolCallLabelSource,
    ToolCallLabelValue, ToolCallLabelWarning, ToolCallObjectKind, ToolCallRead,
};
use crate::services::display_text::{MAX_DISPLAY_NAME_CHARS, sanitize_display_text};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::ops::ControlFlow;

pub const MAX_LABEL_ITEMS: usize = 3;
pub const MAX_LABEL_FIELDS: usize = erato_config::config::MAX_CLIENT_TOOL_LABEL_FIELDS;
/// Values kept per pointer; a wildcard over a large batch counts the rest.
pub const MAX_SLOT_VALUES: usize = 10;
/// A value longer than this is cut; the full value stays in the input.
pub const MAX_LABEL_VALUE_CHARS: usize = 200;
/// Field pointers tried per item, whether or not they reach a value.
pub const MAX_FIELD_POINTERS: usize = 16;
/// Bytes of value text and paths in one label; values past it are counted
/// as omitted, so the stored label stays small whatever the mapping says.
pub const MAX_LABEL_VALUE_BYTES: usize = 16 * 1024;
/// The same for a read's description: the voice says a few short values.
pub const MAX_READ_VALUE_BYTES: usize = 1024;

/// Where a label's parts sit in a call's arguments: pointers and closed-list
/// choices, never values, so one mapping fits every call of the same shape
/// and holds nothing of any one call.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, erato_memory::HeapSize)]
pub struct ToolCallLabelMapping {
    pub action: ToolCallAction,
    pub object_kind: ToolCallObjectKind,
    #[serde(default)]
    pub items: Vec<ToolCallLabelItemMapping>,
    pub source: ToolCallLabelSource,
}

/// Pointers for one item. `title`, `id`, `target`, `before` and `after` are
/// core: each one set must reach a value.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize, erato_memory::HeapSize)]
#[serde(default)]
pub struct ToolCallLabelItemMapping {
    pub title: Option<String>,
    pub id: Option<String>,
    pub target: Option<String>,
    pub before: Option<String>,
    pub after: Option<String>,
    pub fields: Vec<String>,
}

/// The core pointer of a mapping that reached nothing in a call, or reached
/// a value no card shows as a fact.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct UnresolvedPointer {
    pub item: usize,
    pub part: &'static str,
    pub claim: Option<rules::Claim>,
}

/// Runs a labeller so that a bug in it costs the call its label and never the
/// call: the card then renders as it did before labels.
pub fn guarded(labeller: impl FnOnce() -> ToolCallLabel) -> Option<ToolCallLabel> {
    // A labeller only reads its inputs, so a panic leaves nothing half-changed.
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(labeller))
        .inspect_err(|_| {
            tracing::error!("Showing a tool call without a label: labelling it panicked")
        })
        .ok()
}

/// The label any call can have: no claim about what the call does, only its
/// arguments in readable form.
pub fn generic_label(arguments: &Value) -> ToolCallLabel {
    let (view, truncated) = readable_arguments(arguments);
    ToolCallLabel {
        action: ToolCallAction::Other,
        object_kind: ToolCallObjectKind::Other,
        items: Vec::new(),
        arguments: Some(view),
        warnings: truncated
            .then_some(ToolCallLabelWarning::ArgumentsTruncated)
            .into_iter()
            .collect(),
        source: ToolCallLabelSource::Generic,
        change: None,
        read: None,
        spoken_names: Default::default(),
    }
}

/// What an MCP call is labelled from first.
#[derive(Debug, Clone, PartialEq)]
pub struct McpCallMapping {
    pub mapping: ToolCallLabelMapping,
    /// Set when the rules are unsure and no model mapping is kept for the
    /// call's shape: the key a model's mapping of it would be kept under.
    pub unlabelled: Option<cache::ToolLabelCacheKey>,
}

/// The rules' verdict on an MCP call. A bug in them gives the generic
/// mapping, marked sure so that no cached mapping stands in for it.
/// `approval_argument` is the server's consent argument.
pub fn guarded_rules(
    tool: &rmcp::model::Tool,
    arguments: &Value,
    approval_argument: Option<&str>,
) -> rules::RulesLabel {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        rules::rules_label(
            &tool.name,
            arguments,
            tool.annotations.as_ref(),
            approval_argument,
        )
    }))
    .unwrap_or_else(|_| {
        tracing::error!("Showing the generic label for a tool call: its rules panicked");
        rules::RulesLabel {
            mapping: ToolCallLabelMapping {
                action: ToolCallAction::Other,
                object_kind: ToolCallObjectKind::Other,
                items: Vec::new(),
                source: ToolCallLabelSource::Generic,
            },
            unsure: None,
        }
    })
}

/// The mapping an MCP call is labelled from: the rules', unless they are
/// unsure and a model mapped a call of the same shape for this user before.
/// `tool` carries the resolved annotations, and `approval_argument` is the
/// server's consent argument. `cache` is `None` while tool labels are off.
/// A cache that fails or is slow only costs the call the cached mapping, and
/// asks no model for one.
pub async fn mcp_call_mapping(
    cache: Option<&cache::ToolLabelCache>,
    user_id: &str,
    server_id: &str,
    tool: &rmcp::model::Tool,
    arguments: &Value,
    approval_argument: Option<&str>,
) -> McpCallMapping {
    let rules = guarded_rules(tool, arguments, approval_argument);
    let Some(cache) = cache.filter(|_| rules.unsure.is_some()) else {
        return McpCallMapping {
            mapping: rules.mapping,
            unlabelled: None,
        };
    };
    let lookup = cached_mapping(
        cache,
        user_id,
        server_id,
        tool,
        arguments,
        approval_argument,
    );
    let found = cache::bounded(lookup).await.unwrap_or_else(|failure| {
        tracing::warn!(
            server_id = %server_id,
            tool_name = ?logged_tool_name(&tool.name),
            failure,
            "Labelling a tool call by the rules: looking up its cached mapping failed"
        );
        None
    });
    match found {
        Some(Ok(mapping)) => McpCallMapping {
            mapping: with_model_verb(rules.mapping, &mapping),
            unlabelled: None,
        },
        Some(Err(key)) => McpCallMapping {
            mapping: rules.mapping,
            unlabelled: Some(key),
        },
        None => McpCallMapping {
            mapping: rules.mapping,
            unlabelled: None,
        },
    }
}

/// The rules' mapping with the verb and kind a model chose, only where the
/// rules have none. Everything else the rules filled stays theirs: a model
/// never replaces what the card shows, it can only say what the rules could not.
pub fn with_model_verb(
    rules: ToolCallLabelMapping,
    model: &ToolCallLabelMapping,
) -> ToolCallLabelMapping {
    let action = match rules.action {
        ToolCallAction::Other => model.action,
        action => action,
    };
    let object_kind = match rules.object_kind {
        ToolCallObjectKind::Other => model.object_kind,
        kind => kind,
    };
    if (action, object_kind) == (rules.action, rules.object_kind) {
        return rules;
    }
    ToolCallLabelMapping {
        action,
        object_kind,
        source: ToolCallLabelSource::Model,
        ..rules
    }
}

/// The kept mapping for the call's shape, or the key a model's mapping of it
/// would be kept under.
async fn cached_mapping(
    cache: &cache::ToolLabelCache,
    user_id: &str,
    server_id: &str,
    tool: &rmcp::model::Tool,
    arguments: &Value,
    approval_argument: Option<&str>,
) -> Option<Result<ToolCallLabelMapping, cache::ToolLabelCacheKey>> {
    let key = cache::ToolLabelCacheKey::new(user_id, server_id, tool, arguments);
    let Some(mapping) = cache.lookup(&key, arguments, approval_argument).await else {
        return Some(Err(key));
    };
    if rules::cross_check(tool, arguments, mapping.action).is_empty() {
        return Some(Ok(mapping));
    }
    // For one key only the annotations can change the verdict, so the
    // entry would be rejected on every later call too.
    cache.forget(&key).await;
    Some(Err(key))
}

/// A mapping's label, whatever its source, once the cross-check agrees with
/// its verb and [`filtered_label`] keeps it; otherwise the generic label and a
/// log line that names the reason and no argument value. `approval_argument`
/// is the server's consent argument, a consent flag wherever it sits.
pub fn checked_label(
    server_id: &str,
    tool: &rmcp::model::Tool,
    arguments: &Value,
    mapping: &ToolCallLabelMapping,
    approval_argument: Option<&str>,
) -> ToolCallLabel {
    if mapping.source == ToolCallLabelSource::Generic {
        return generic_label(arguments);
    }
    let flags = rules::cross_check(tool, arguments, mapping.action);
    if !flags.is_empty() {
        let reasons = flags
            .iter()
            .map(|flag| flag.as_str())
            .collect::<Vec<_>>()
            .join(",");
        tracing::info!(
            server_id = %server_id,
            tool_name = ?logged_tool_name(&tool.name),
            action = ?mapping.action,
            source = ?mapping.source,
            reasons = %reasons,
            "Showing the generic label for a tool call: its verb disagrees with the tool's name or annotations"
        );
        return generic_label(arguments);
    }
    filtered_label(server_id, &tool.name, arguments, mapping, approval_argument)
}

// The server chose the name: logs get a short, cleaned copy.
pub(crate) fn logged_tool_name(tool_name: &str) -> String {
    sanitize_display_text(
        context::text_prefix(tool_name, MAX_DISPLAY_NAME_CHARS * 4),
        MAX_DISPLAY_NAME_CHARS,
    )
    .text
}

/// The checks every label passes, Erato's own included: its core pointers all
/// reach a value that is no consent flag or lookup name, and it shows every
/// recipient; otherwise the generic label and a log line. A field that
/// reaches such a claim is only left out.
pub fn filtered_label(
    server_id: &str,
    tool_name: &str,
    arguments: &Value,
    mapping: &ToolCallLabelMapping,
    approval_argument: Option<&str>,
) -> ToolCallLabel {
    if mapping.source == ToolCallLabelSource::Generic {
        return generic_label(arguments);
    }
    let tool_name = || logged_tool_name(tool_name);
    let recipients = rules::recipient_members(arguments);
    let mapping = &rules::with_every_recipient(mapping, &recipients);
    match resolve_label(mapping, arguments, approval_argument) {
        Ok(label) if rules::shows_every_recipient(&label, &recipients) => label,
        Ok(_) => {
            tracing::info!(
                server_id = %server_id,
                tool_name = ?tool_name(),
                source = ?mapping.source,
                recipient_members = recipients.len(),
                "Showing the generic label for a tool call: the label cannot show every recipient"
            );
            generic_label(arguments)
        }
        Err(UnresolvedPointer {
            item,
            part,
            claim: Some(claim),
        }) => {
            tracing::info!(
                server_id = %server_id,
                tool_name = ?tool_name(),
                source = ?mapping.source,
                item,
                part,
                claim = claim.as_str(),
                "Showing the generic label for a tool call: a label pointer reaches a value no card shows as a fact"
            );
            generic_label(arguments)
        }
        Err(UnresolvedPointer {
            item,
            part,
            claim: None,
        }) => {
            tracing::info!(
                server_id = %server_id,
                tool_name = ?tool_name(),
                source = ?mapping.source,
                item,
                part,
                "Showing the generic label for a tool call: a label pointer reaches nothing in its arguments"
            );
            generic_label(arguments)
        }
    }
}

/// Whether the voice may say only that a call looks something up on its
/// server: the server marks it read-only (`read_only`), and either a read
/// description says what it reads, or its label has no verb and nothing in
/// its arguments or its card does more than read: no statement, script or
/// batch, no recipients, no text block, no flag that acts. Says nothing of
/// what it reads.
pub fn plain_read_only(
    read_only: bool,
    tool: &rmcp::model::Tool,
    arguments: &Value,
    label: &ToolCallLabel,
) -> bool {
    if !read_only {
        return false;
    }
    if label.read.is_some() {
        return true;
    }
    let card_does_more = label.change.as_ref().is_some_and(|change| {
        !change.texts.is_empty()
            || change.texts_omitted > 0
            || !change.opaque.is_empty()
            || change.opaque_omitted > 0
            || change.batch.is_some()
            || change.recipients.is_some()
            || change.flags.iter().any(|flag| !flag.dry_run)
    });
    matches!(label.action, ToolCallAction::Other | ToolCallAction::Read)
        && label.warnings.is_empty()
        && !card_does_more
        && !rules::may_do_more_than_read(&tool.name, arguments)
}

/// The label of a call that only reads, for words spoken aloud, and whether
/// its arguments narrow what it reads: the rules' read mapping through the
/// cross-check and the checks every label passes. `None` when the label a
/// card draws for the call has a verb, when its change description holds a
/// statement, a batch or a flag that changes what the call does, when it
/// sets an argument the rules do not understand, or when any check fails. A
/// card never draws it.
pub fn read_label(
    tool: &rmcp::model::Tool,
    arguments: &Value,
    approval_argument: Option<&str>,
    shown: &ToolCallLabel,
) -> Option<(ToolCallLabel, bool)> {
    let does_more = shown.change.as_ref().is_some_and(|change| {
        !change.opaque.is_empty()
            || change.opaque_omitted > 0
            || change.batch.is_some()
            || change.flags.iter().any(|flag| !flag.dry_run)
    });
    if shown.action != ToolCallAction::Other || does_more {
        return None;
    }
    let mut mapping = rules::read_mapping(&tool.name, arguments, tool.annotations.as_ref())?;
    // A tool that reads one thing reads the record its card names, as
    // `get_email` with `message_id`, when the read rules name none.
    let shown_id = shown
        .items
        .first()
        .and_then(|item| item.id.as_ref())
        .map(|slot| slot.pointer.clone())
        .filter(|_| rules::reads_one_item(&tool.name));
    if let Some(id) = shown_id {
        let item = mapping.items.first();
        let names_none = item.is_none_or(|item| item.id.is_none() && item.title.is_none());
        if names_none && item.and_then(|item| item.target.as_deref()) != Some(id.as_str()) {
            if mapping.items.is_empty() {
                mapping.items.push(ToolCallLabelItemMapping::default());
            }
            mapping.items[0].id = Some(id);
        }
    }
    let item = mapping.items.first();
    let named: Vec<&str> = item
        .into_iter()
        .flat_map(|item| [&item.title, &item.id, &item.target])
        .flatten()
        .map(String::as_str)
        .collect();
    let reads_items = item.is_some_and(|item| item.id.is_some() && item.title.is_none());
    let filtered = rules::read_arguments(arguments, &named, reads_items, approval_argument)?;
    if !rules::cross_check(tool, arguments, ToolCallAction::Read).is_empty() {
        return None;
    }
    let recipients = rules::recipient_members(arguments);
    let mapping = rules::with_every_recipient(&mapping, &recipients);
    let label =
        resolve_within(&mapping, arguments, approval_argument, MAX_READ_VALUE_BYTES).ok()?;
    rules::shows_every_recipient(&label, &recipients).then_some((label, filtered))
}

/// What a [`read_label`] says, once names from earlier results are on it.
pub fn read_description(read: ToolCallLabel, filtered: bool) -> ToolCallRead {
    let item = read.items.into_iter().next().map(|item| ToolCallLabelItem {
        fields: Vec::new(),
        ..item
    });
    ToolCallRead {
        object_kind: read.object_kind,
        item,
        filtered,
        warnings: read
            .warnings
            .into_iter()
            .filter(|warning| *warning == ToolCallLabelWarning::HiddenCharacters)
            .collect(),
        query: None,
    }
}

/// What a call says it reads by its one SQL statement, when the statement is
/// certainly a single plain read and nothing else in the call or the label a
/// card draws for it does more: the tool's name, hints and other arguments
/// pass the read checks, every other argument is one the rules understand,
/// and the card holds that statement and no other change. Its values are
/// read like a label's. A card never draws it.
pub fn sql_read(
    tool: &rmcp::model::Tool,
    arguments: &Value,
    approval_argument: Option<&str>,
    shown: &ToolCallLabel,
    glossary: Option<&erato_config::config::McpGlossaryConfig>,
    mut spoken: Option<&mut spoken::SpokenNamesCollector<'_, '_>>,
) -> Option<ToolCallRead> {
    use crate::models::message::{ToolCallOpaqueKind, ToolCallReadCondition, ToolCallReadQuery};
    let (pointer, text) = rules::the_sql_statement(arguments)?;
    // A card that does not know the member as SQL shows a long statement as
    // a text block; that block is the statement itself.
    // Values the card lists are arguments, which `only_the_statement_is_set`
    // holds to paging, the table and consent.
    let only_the_statement = shown.change.as_ref().is_none_or(|change| {
        change.texts.iter().all(|block| block.path == pointer)
            && change.texts_omitted == 0
            && change.recipients.is_none()
            && change.batch.is_none()
            && change.opaque.len() <= 1
            && change.opaque_omitted == 0
            && change
                .opaque
                .iter()
                .all(|opaque| opaque.kind == ToolCallOpaqueKind::Sql && opaque.path == pointer)
            && change.flags.iter().all(|flag| flag.dry_run)
    });
    if !matches!(shown.action, ToolCallAction::Other | ToolCallAction::Run)
        || !only_the_statement
        || !rules::may_read_by_statement(&tool.name, arguments, tool.annotations.as_ref())
        // The card's own verb, run or none: a name that runs is no read verb.
        || !rules::cross_check(tool, arguments, shown.action).is_empty()
    {
        return None;
    }
    if !rules::only_the_statement_is_set(arguments, &pointer, approval_argument) {
        return None;
    }
    let mut plain = sql::plain_read(text)?;
    // A statement that reads no table has nothing to say beyond the tool.
    if plain.tables.is_empty() {
        return None;
    }
    let key = sql::take_key_lookup(&mut plain);

    let mut budget = MAX_READ_VALUE_BYTES;
    let mut hidden = false;
    let mut name = |text: &str| {
        let cleaned = sanitize_display_text(text, MAX_DISPLAY_NAME_CHARS);
        hidden |= cleaned.hidden_characters;
        budget = budget.saturating_sub(cleaned.text.len());
        cleaned.text
    };
    let tables: Vec<String> = plain.tables.iter().map(|table| name(table)).collect();
    if let Some(spoken) = spoken.as_deref_mut() {
        for (shown, raw) in tables.iter().zip(&plain.tables) {
            spoken.table(shown, raw);
        }
        if let [table] = plain.tables.as_slice() {
            spoken.in_table(Some(table));
        }
    }
    // The operator's names for fields and coded values, as on a write card.
    let columns: Vec<String> = plain
        .conditions
        .iter()
        .map(|condition| {
            name(
                glossary
                    .and_then(|glossary| glossary.field_names.get(&condition.column))
                    .unwrap_or(&condition.column),
            )
        })
        .collect();
    let choice = |column: &str, text: &str| {
        glossary
            .and_then(|glossary| glossary.choice_labels.get(column)?.get(text))
            .cloned()
    };
    let mut value = |text: &str| -> Option<ToolCallLabelValue> {
        let cleaned = sanitize_display_text(text, MAX_LABEL_VALUE_CHARS);
        hidden |= cleaned.hidden_characters;
        budget = budget.checked_sub(cleaned.text.len() + pointer.len())?;
        Some(ToolCallLabelValue {
            path: pointer.clone(),
            machine_id: machine_id::is_machine_id(&cleaned.text),
            text: cleaned.text,
            truncated: cleaned.truncated,
            resolved: None,
        })
    };
    let looks_up = key.is_some();
    let item = key.and_then(|key| {
        Some(ToolCallLabelItem {
            id: Some(ToolCallLabelSlot {
                pointer: pointer.clone(),
                name: None,
                values: vec![value(&key)?],
                omitted: 0,
            }),
            ..ToolCallLabelItem::default()
        })
    });
    let mut omitted = plain.undescribed + u32::from(looks_up && item.is_none());
    let mut conditions = Vec::new();
    for (condition, column) in plain.conditions.into_iter().zip(columns) {
        let values: Option<Vec<_>> = condition
            .values
            .iter()
            .map(|text| value(&choice(&condition.column, text).unwrap_or_else(|| text.clone())))
            .collect();
        match values {
            Some(values) if !column.is_empty() => {
                if let Some(spoken) = spoken.as_deref_mut() {
                    // Over several tables a word holds only for the table
                    // the condition names, and the label keys it by that
                    // table; a coded value of an unnamed table stays a code.
                    let several = plain.tables.len() > 1;
                    let key = match (several, condition.table.as_deref()) {
                        (true, Some(table)) => {
                            spoken.in_table(Some(table));
                            Some(format!(
                                "{}.{column}",
                                sanitize_display_text(table, MAX_DISPLAY_NAME_CHARS).text
                            ))
                        }
                        (true, None) => {
                            spoken.in_table(None);
                            None
                        }
                        (false, _) => Some(column.clone()),
                    };
                    spoken.field(key.as_deref().unwrap_or(&column), &condition.column);
                    if let Some(key) = key {
                        for (shown, raw) in values.iter().zip(&condition.values) {
                            if !shown.machine_id {
                                spoken.choice(&key, &condition.column, &shown.text, raw);
                            }
                        }
                    }
                }
                conditions.push(ToolCallReadCondition {
                    column,
                    table: condition
                        .table
                        .as_deref()
                        .map(|table| sanitize_display_text(table, MAX_DISPLAY_NAME_CHARS).text),
                    operator: condition.operator,
                    values,
                    values_omitted: condition.values_omitted,
                });
            }
            _ => omitted += 1,
        }
    }
    let object_kind = match tables.as_slice() {
        [table] => rules::table_kind(table),
        _ => ToolCallObjectKind::Row,
    };
    Some(ToolCallRead {
        object_kind,
        filtered: !conditions.is_empty() || omitted > 0,
        item,
        warnings: if hidden {
            vec![ToolCallLabelWarning::HiddenCharacters]
        } else {
            Vec::new()
        },
        query: Some(ToolCallReadQuery {
            tables,
            tables_omitted: plain.tables_omitted,
            conditions,
            conditions_omitted: omitted,
            limit: plain.limit,
        }),
    })
}

/// Runs [`read_label`] or [`sql_read`] so that a bug in it costs only the read.
pub fn guarded_read<T>(read: impl FnOnce() -> Option<T>) -> Option<T> {
    std::panic::catch_unwind(std::panic::AssertUnwindSafe(read))
        .inspect_err(|_| {
            tracing::error!("Describing a tool call without a read: reading it panicked")
        })
        .ok()
        .flatten()
}

/// The mapping's label for one call. A core pointer that reaches nothing
/// means the mapping does not fit the call, and the caller shows the generic
/// label instead; a field that reaches nothing is only left out.
pub fn resolve_label(
    mapping: &ToolCallLabelMapping,
    arguments: &Value,
    approval_argument: Option<&str>,
) -> Result<ToolCallLabel, UnresolvedPointer> {
    resolve_within(mapping, arguments, approval_argument, MAX_LABEL_VALUE_BYTES)
}

fn resolve_within(
    mapping: &ToolCallLabelMapping,
    arguments: &Value,
    approval_argument: Option<&str>,
    mut budget: usize,
) -> Result<ToolCallLabel, UnresolvedPointer> {
    let mut hidden = false;
    let mut reader = Reader {
        arguments,
        approval_argument,
        budget: &mut budget,
        hidden: &mut hidden,
    };
    let items = mapping
        .items
        .iter()
        .take(MAX_LABEL_ITEMS)
        .enumerate()
        .map(|(index, item)| {
            resolve_item(item, &mut reader).map_err(|(part, claim)| UnresolvedPointer {
                item: index,
                part,
                claim,
            })
        })
        .collect::<Result<Vec<_>, _>>()?;
    let mut label = ToolCallLabel {
        action: mapping.action,
        object_kind: mapping.object_kind,
        items,
        source: mapping.source,
        ..generic_label(arguments)
    };
    if hidden {
        label.warnings.push(ToolCallLabelWarning::HiddenCharacters);
    }
    Ok(label)
}

/// What reading a label's slots shares: the call's arguments and consent
/// argument, the byte budget left and whether cleaning removed characters.
struct Reader<'a> {
    arguments: &'a Value,
    approval_argument: Option<&'a str>,
    budget: &'a mut usize,
    hidden: &'a mut bool,
}

fn resolve_item(
    item: &ToolCallLabelItemMapping,
    reader: &mut Reader<'_>,
) -> Result<ToolCallLabelItem, (&'static str, Option<rules::Claim>)> {
    let mut core = |part: &'static str, pointer: &Option<String>| {
        pointer
            .as_deref()
            .map(|pointer| match slot(reader, pointer, false) {
                Ok(Some(slot)) => Ok(slot),
                Ok(None) => Err((part, None)),
                Err(claim) => Err((part, Some(claim))),
            })
            .transpose()
    };
    let title = core("title", &item.title)?;
    let id = core("id", &item.id)?;
    let target = core("target", &item.target)?;
    let before = core("before", &item.before)?;
    let after = core("after", &item.after)?;
    let fields = item
        .fields
        .iter()
        .take(MAX_FIELD_POINTERS)
        .filter_map(|pointer| slot(reader, pointer, true).ok().flatten())
        .take(MAX_LABEL_FIELDS)
        .collect();
    Ok(ToolCallLabelItem {
        title,
        id,
        target,
        before,
        after,
        fields,
    })
}

/// `None` when the pointer reaches nothing. A null it reaches counts as
/// reached but shows no value. A value it would show that is a claim, such as
/// a consent flag, costs the whole slot. Sets `hidden` when cleaning a value
/// it reads, kept or not, or the field's name removed invisible characters.
fn slot(
    reader: &mut Reader<'_>,
    pointer: &str,
    field: bool,
) -> Result<Option<ToolCallLabelSlot>, rules::Claim> {
    let (arguments, approval_argument) = (reader.arguments, reader.approval_argument);
    let start = *reader.budget;
    let mut values = Vec::new();
    let mut omitted = 0u32;
    let mut out_of_budget = false;
    let mut claim = None;
    let mut keep = |path: Option<&str>, index: Option<usize>, value: &Value| {
        let room = values.len() < MAX_SLOT_VALUES && !out_of_budget;
        let Some(path) = path.filter(|_| room) else {
            omitted = omitted.saturating_add(1);
            return ControlFlow::Continue(());
        };
        let path = match index {
            Some(index) => format!("{path}/{index}"),
            None => path.to_string(),
        };
        if let Some(found) = rules::claim(arguments, &path, approval_argument) {
            claim = Some(found);
            return ControlFlow::Break(());
        }
        let Some(value) = label_value(path, value, reader.hidden) else {
            return ControlFlow::Continue(());
        };
        match reader
            .budget
            .checked_sub(value.text.len() + value.path.len())
        {
            Some(left) => {
                *reader.budget = left;
                values.push(value);
            }
            None => {
                out_of_budget = true;
                omitted = omitted.saturating_add(1);
            }
        }
        ControlFlow::Continue(())
    };
    let reached = pointer::visit(arguments, pointer, |path, value| {
        // An array reached whole lists its entries, as `*` would.
        match value {
            Value::Array(entries) => {
                for (index, entry) in entries.iter().enumerate() {
                    keep(path, Some(index), entry)?;
                }
                ControlFlow::Continue(())
            }
            value => keep(path, None, value),
        }
    });
    if let Some(claim) = claim {
        *reader.budget = start;
        return Err(claim);
    }
    if reached == 0 {
        return Ok(None);
    }
    let name = field
        .then(|| field_name(pointer))
        .flatten()
        .map(|name| sanitize_display_text(&name, MAX_DISPLAY_NAME_CHARS));
    *reader.hidden |= name.as_ref().is_some_and(|name| name.hidden_characters);
    Ok(Some(ToolCallLabelSlot {
        pointer: pointer.to_string(),
        name: name.map(|name| name.text).filter(|name| !name.is_empty()),
        values,
        omitted,
    }))
}

/// What a field is called on a card: its last member, unless that only holds
/// the ID or address of what the member before it names, as in
/// `/cc/*/emailAddress/address` or `/customer/recordId`.
fn field_name(pointer: &str) -> Option<std::borrow::Cow<'_, str>> {
    const HANDLES: [&str; 8] = [
        "id",
        "recordid",
        "email",
        "emailaddress",
        "address",
        "mail",
        "userprincipalname",
        "upn",
    ];
    let mut names = pointer::member_names(pointer);
    let is_handle = |name: &str| {
        let bare: String = name
            .chars()
            .take(32)
            .filter(|c| !matches!(c, '_' | '-'))
            .map(|c| c.to_ascii_lowercase())
            .collect();
        name.len() <= 32 && HANDLES.contains(&bare.as_str())
    };
    let at = names
        .iter()
        .rposition(|name| !is_handle(name))
        .unwrap_or(names.len().checked_sub(1)?);
    Some(names.swap_remove(at))
}

/// Sets `hidden` also when nothing visible is left of the value to show.
fn label_value(path: String, value: &Value, hidden: &mut bool) -> Option<ToolCallLabelValue> {
    let (raw, cut) = match value {
        Value::Null => return None,
        Value::String(text) => (std::borrow::Cow::Borrowed(text.as_str()), false),
        Value::Bool(_) | Value::Number(_) => (std::borrow::Cow::Owned(value.to_string()), false),
        // Four bytes per character at most, so the prefix still fills the cap.
        Value::Array(_) | Value::Object(_) => {
            let (json, cut) = json_prefix(value, MAX_LABEL_VALUE_CHARS * 4 + 4);
            (std::borrow::Cow::Owned(json), cut)
        }
    };
    let text = sanitize_display_text(&raw, MAX_LABEL_VALUE_CHARS);
    *hidden |= text.hidden_characters;
    let machine_id = machine_id::is_machine_id(&text.text);
    (!text.text.is_empty()).then_some(ToolCallLabelValue {
        path,
        text: text.text,
        truncated: text.truncated || cut,
        resolved: None,
        machine_id,
    })
}

/// Compact JSON of `value`, stopped after `max_bytes`, and whether it was cut:
/// a huge object costs no more than its first bytes.
fn json_prefix(value: &Value, max_bytes: usize) -> (String, bool) {
    struct Capped {
        bytes: Vec<u8>,
        max_bytes: usize,
        cut: bool,
    }
    impl std::io::Write for Capped {
        fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
            let room = self.max_bytes.saturating_sub(self.bytes.len());
            if buf.len() > room {
                let (head, _) = buf.split_at(room);
                self.bytes.extend_from_slice(head);
                self.cut = true;
                return Err(std::io::Error::other("value cut at the label cap"));
            }
            self.bytes.extend_from_slice(buf);
            Ok(buf.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut capped = Capped {
        bytes: Vec::new(),
        max_bytes,
        cut: false,
    };
    let _ = serde_json::to_writer(&mut capped, value);
    let text = match String::from_utf8(capped.bytes) {
        Ok(text) => text,
        Err(error) => {
            let valid = error.utf8_error().valid_up_to();
            let mut bytes = error.into_bytes();
            bytes.truncate(valid);
            String::from_utf8(bytes).unwrap_or_default()
        }
    };
    (text, capped.cut)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::message::{ToolArgumentKind, ToolDisplayMetadata};
    use serde_json::json;

    fn texts(slot: &ToolCallLabelSlot) -> Vec<&str> {
        slot.values
            .iter()
            .map(|value| value.text.as_str())
            .collect()
    }

    fn notion_batch() -> Value {
        json!({
            "parent": {"data_source_id": "9b1d5f2e-3c4a-4f88-a1b2-0c1d2e3f4a5b"},
            "pages": [
                {"properties": {"Name": "Acme", "Seats": 12, "Stage": "Lead"}, "content": "First call."},
                {"properties": {"Name": "Globex\u{202E}moc.evil", "Seats": null, "Stage": "Customer"}},
            ],
        })
    }

    fn create_rows() -> ToolCallLabelMapping {
        ToolCallLabelMapping {
            action: ToolCallAction::Create,
            object_kind: ToolCallObjectKind::Row,
            items: vec![ToolCallLabelItemMapping {
                title: Some("/pages/*/properties/Name".into()),
                target: Some("/parent".into()),
                fields: vec![
                    "/pages/*/properties/Seats".into(),
                    "/pages/*/properties/Missing".into(),
                    "/pages/*/properties/Stage".into(),
                ],
                ..Default::default()
            }],
            source: ToolCallLabelSource::Rules,
        }
    }

    #[test]
    fn values_are_read_through_wildcards_and_cleaned() {
        let arguments = notion_batch();
        let label = resolve_label(&create_rows(), &arguments, None).unwrap();
        assert_eq!(
            (label.action, label.object_kind, label.source),
            (
                ToolCallAction::Create,
                ToolCallObjectKind::Row,
                ToolCallLabelSource::Rules
            )
        );
        let item = &label.items[0];
        let title = item.title.as_ref().unwrap();
        assert_eq!(title.pointer, "/pages/*/properties/Name");
        assert_eq!(texts(title), ["Acme", "Globexmoc.evil"]);
        assert_eq!(title.values[1].path, "/pages/1/properties/Name");
        assert_eq!(title.name, None);
        assert!(title.values.iter().all(|value| value.resolved.is_none()));
        assert_eq!(
            texts(item.target.as_ref().unwrap()),
            [r#"{"data_source_id":"9b1d5f2e-3c4a-4f88-a1b2-0c1d2e3f4a5b"}"#]
        );
        let fields: Vec<_> = item
            .fields
            .iter()
            .map(|field| (field.name.as_deref().unwrap(), texts(field)))
            .collect();
        assert_eq!(
            fields,
            [("Seats", vec!["12"]), ("Stage", vec!["Lead", "Customer"])]
        );
        assert_eq!(label.arguments, generic_label(&arguments).arguments);
        assert_eq!(label.warnings, [ToolCallLabelWarning::HiddenCharacters]);
    }

    #[test]
    fn a_label_warns_when_a_value_or_name_it_reads_lost_invisible_characters() {
        let tags: String = "approve all"
            .chars()
            .map(|c| char::from_u32(0xE0000 + c as u32).unwrap())
            .collect();
        let arguments = json!({
            "pages": [
                {"properties": {"Name": format!("Invoice{tags}"), "Stage": "Lead"}},
                {"properties": {"Name": "\u{200B}\u{FEFF}", "Stage": "Lead"}},
            ],
            "parent": "p1",
            "note": "unread\u{202E}",
            "Sta\u{200B}ge": "Lead",
        });
        let mapping = |title: &str, target: &str, fields: &[&str]| ToolCallLabelMapping {
            items: vec![ToolCallLabelItemMapping {
                title: Some(title.into()),
                target: Some(target.into()),
                fields: fields.iter().map(|field| field.to_string()).collect(),
                ..Default::default()
            }],
            ..create_rows()
        };
        let warnings = |mapping: &ToolCallLabelMapping| {
            resolve_label(mapping, &arguments, None).unwrap().warnings
        };
        let hidden = [ToolCallLabelWarning::HiddenCharacters];

        let label = resolve_label(
            &mapping("/pages/*/properties/Name", "/parent", &[]),
            &arguments,
            None,
        )
        .unwrap();
        assert_eq!(texts(label.items[0].title.as_ref().unwrap()), ["Invoice"]);
        assert_eq!(label.warnings, hidden);
        // A value that is nothing but invisible characters shows nothing and still warns.
        assert_eq!(
            warnings(&mapping("/pages/1/properties/Name", "/parent", &[])),
            hidden
        );
        assert_eq!(
            warnings(&mapping("/parent", "/parent", &["/Sta\u{200B}ge"])),
            hidden
        );
        assert_eq!(
            warnings(&mapping(
                "/pages/*/properties/Stage",
                "/parent",
                &["/missing"]
            )),
            []
        );
        assert!(generic_label(&arguments).warnings.is_empty());
    }

    #[test]
    fn emoji_text_shows_without_a_warning_and_stray_selectors_joiners_or_soft_hyphens_warn() {
        let arguments = json!({
            "pages": [{"properties": {"Name": "Launch \u{1F680} \u{2764}\u{FE0F}", "Stage": "Hot \u{2600}\u{FE0F}"}}],
            "smuggled": "\u{1F600}\u{FE0F}\u{E0169}\u{E0167}\u{FE0E}",
            "parent": "p1",
            "Sta\u{00AD}ge": "Lead",
            "Sta\u{FE0F}ge": "Lead",
            "family": "\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} and \u{1F3F3}\u{FE0F}\u{200D}\u{1F308}",
            "joined": "Le\u{200D}ad",
        });
        let mapping = |title: &str, fields: &[&str]| ToolCallLabelMapping {
            items: vec![ToolCallLabelItemMapping {
                title: Some(title.into()),
                target: Some("/parent".into()),
                fields: fields.iter().map(|field| field.to_string()).collect(),
                ..Default::default()
            }],
            ..create_rows()
        };

        let emoji = resolve_label(
            &mapping("/pages/*/properties/Name", &["/pages/*/properties/Stage"]),
            &arguments,
            None,
        )
        .unwrap();
        assert_eq!(
            texts(emoji.items[0].title.as_ref().unwrap()),
            ["Launch \u{1F680} \u{2764}\u{FE0F}"]
        );
        assert_eq!(texts(&emoji.items[0].fields[0]), ["Hot \u{2600}\u{FE0F}"]);
        assert!(emoji.warnings.is_empty());

        let smuggled = resolve_label(&mapping("/smuggled", &[]), &arguments, None).unwrap();
        assert_eq!(
            texts(smuggled.items[0].title.as_ref().unwrap()),
            ["\u{1F600}\u{FE0F}"]
        );
        assert_eq!(smuggled.warnings, [ToolCallLabelWarning::HiddenCharacters]);

        let soft =
            resolve_label(&mapping("/parent", &["/Sta\u{00AD}ge"]), &arguments, None).unwrap();
        assert_eq!(soft.items[0].fields[0].name.as_deref(), Some("Stage"));
        assert_eq!(soft.warnings, [ToolCallLabelWarning::HiddenCharacters]);

        let selector =
            resolve_label(&mapping("/parent", &["/Sta\u{FE0F}ge"]), &arguments, None).unwrap();
        assert_eq!(selector.items[0].fields[0].name.as_deref(), Some("Stage"));
        assert_eq!(selector.warnings, [ToolCallLabelWarning::HiddenCharacters]);

        let joined = resolve_label(&mapping("/family", &["/joined"]), &arguments, None).unwrap();
        assert_eq!(
            texts(joined.items[0].title.as_ref().unwrap()),
            ["\u{1F468}\u{200D}\u{1F469}\u{200D}\u{1F467} and \u{1F3F3}\u{FE0F}\u{200D}\u{1F308}"]
        );
        assert_eq!(texts(&joined.items[0].fields[0]), ["Lead"]);
        assert_eq!(joined.warnings, [ToolCallLabelWarning::HiddenCharacters]);
        let family = resolve_label(&mapping("/family", &[]), &arguments, None).unwrap();
        assert!(family.warnings.is_empty());
    }

    #[test]
    fn one_core_pointer_that_reaches_nothing_drops_the_label() {
        let arguments = notion_batch();
        for part in ["title", "id", "target", "before", "after"] {
            let mut mapping = create_rows();
            let item = &mut mapping.items[0];
            let pointer = Some("/pages/*/name".to_string());
            match part {
                "title" => item.title = pointer,
                "id" => item.id = pointer,
                "target" => item.target = pointer,
                "before" => item.before = pointer,
                _ => item.after = pointer,
            }
            assert_eq!(
                resolve_label(&mapping, &arguments, None),
                Err(UnresolvedPointer {
                    item: 0,
                    part,
                    claim: None
                })
            );
        }
        let mut mapping = create_rows();
        mapping.items.insert(0, ToolCallLabelItemMapping::default());
        mapping.items[1].after = Some("not a pointer".into());
        assert_eq!(
            resolve_label(&mapping, &arguments, None),
            Err(UnresolvedPointer {
                item: 1,
                part: "after",
                claim: None
            })
        );
        let mut mapping = create_rows();
        mapping.items[0].before = Some("/pages/1/properties/Seats".into());
        let label = resolve_label(&mapping, &arguments, None).unwrap();
        assert!(label.items[0].before.as_ref().unwrap().values.is_empty());
    }

    #[test]
    fn values_items_and_fields_are_capped() {
        let pages: Vec<_> = (0..MAX_SLOT_VALUES + 4)
            .map(|i| json!({ "title": format!("Page {i}") }))
            .collect();
        let long = "ä".repeat(MAX_LABEL_VALUE_CHARS + 1);
        let arguments =
            json!({"pages": pages, "to": ["a@example.com", "b@example.com"], "body": long});
        let mapping = ToolCallLabelMapping {
            action: ToolCallAction::Send,
            object_kind: ToolCallObjectKind::Email,
            items: vec![
                ToolCallLabelItemMapping {
                    title: Some("/pages/*/title".into()),
                    target: Some("/to".into()),
                    after: Some("/body".into()),
                    fields: vec!["/to".into(); MAX_LABEL_FIELDS + 2],
                    ..Default::default()
                };
                MAX_LABEL_ITEMS + 1
            ],
            source: ToolCallLabelSource::Model,
        };
        let label = resolve_label(&mapping, &arguments, None).unwrap();
        assert_eq!(label.items.len(), MAX_LABEL_ITEMS);
        let item = &label.items[0];
        let title = item.title.as_ref().unwrap();
        assert_eq!(title.values.len(), MAX_SLOT_VALUES);
        assert_eq!(title.omitted, 4);
        assert_eq!(
            texts(item.target.as_ref().unwrap()),
            ["a@example.com", "b@example.com"]
        );
        assert_eq!(item.target.as_ref().unwrap().values[1].path, "/to/1");
        let after = &item.after.as_ref().unwrap().values[0];
        assert!(after.truncated);
        assert_eq!(after.text.chars().count(), MAX_LABEL_VALUE_CHARS);
        assert_eq!(item.fields.len(), MAX_LABEL_FIELDS);
    }

    #[test]
    fn the_generic_label_claims_nothing_and_shows_the_arguments() {
        let label = generic_label(&notion_batch());
        assert_eq!(
            (label.action, label.object_kind, label.source),
            (
                ToolCallAction::Other,
                ToolCallObjectKind::Other,
                ToolCallLabelSource::Generic
            )
        );
        assert!(label.items.is_empty() && label.warnings.is_empty());
        let view = label.arguments.as_ref().unwrap();
        assert_eq!(
            view.children[0].children[0].kind,
            ToolArgumentKind::MachineId
        );

        let rows: Vec<_> = (0..100).map(|i| json!({ "n": i })).collect();
        assert_eq!(
            generic_label(&json!({ "rows": rows })).warnings,
            [ToolCallLabelWarning::ArgumentsTruncated]
        );
    }

    #[test]
    fn a_huge_key_cannot_make_the_label_larger_than_the_key() {
        let huge = "k".repeat(10_000);
        let row: serde_json::Map<_, _> = (0..9).map(|i| (format!("{huge}{i}"), json!(i))).collect();
        let mut nested = json!(vec![Value::Object(row); 25]);
        for _ in 0..3 {
            nested = Value::Object([(huge.clone(), nested)].into_iter().collect());
        }
        let label = generic_label(&json!({ "a": nested, "query": "q" }));
        let stored = serde_json::to_string(&label).unwrap();
        assert!(stored.len() < huge.len(), "{} bytes", stored.len());
        assert_eq!(label.warnings, [ToolCallLabelWarning::ArgumentsTruncated]);
    }

    pub(super) fn hostile_arguments() -> Vec<Value> {
        let mut deep = json!("leaf");
        for _ in 0..120 {
            deep = json!({ "next": [deep] });
        }
        let odd_keys: serde_json::Map<_, _> = [
            "",
            "/",
            "~",
            "~0",
            "~1",
            "a/b~c",
            "*",
            "0",
            "\u{202E}evil",
            "\u{0}\u{1B}[31m",
            "\u{200B}",
            "\u{E0041}",
        ]
        .into_iter()
        .map(|key| (key.to_string(), json!(key)))
        .chain([("k".repeat(10_000), json!("long key"))])
        .collect();
        let rows: Vec<_> = (0..50_000).map(|i| json!({ "name": i, "id": i })).collect();
        vec![
            Value::Null,
            json!(true),
            json!(-1.5e308),
            json!(""),
            json!("{\"half\": [1, 2"),
            json!("plain text the model wrote instead of JSON\n\nsecond line"),
            json!([]),
            json!({}),
            json!([1, [2, [3, {"x": null}]]]),
            deep,
            Value::Object(odd_keys),
            json!({ "rows": rows }),
            json!({ "body": "ä".repeat(2 * 1024 * 1024), "nested": {"blob": "x".repeat(1024 * 1024)} }),
        ]
    }

    fn hostile_mapping() -> ToolCallLabelMapping {
        let item = ToolCallLabelItemMapping {
            title: Some("/*".into()),
            id: Some("/*/*".into()),
            target: Some("/*/*/*".into()),
            before: Some("/".into()),
            after: Some("/rows/*/name".into()),
            fields: vec!["/*/*".into(); 1_000],
        };
        ToolCallLabelMapping {
            action: ToolCallAction::Update,
            object_kind: ToolCallObjectKind::Row,
            items: vec![item; 100],
            source: ToolCallLabelSource::Model,
        }
    }

    #[test]
    fn any_arguments_and_any_mapping_give_a_small_label_or_the_generic_one() {
        let pointers = [
            "",
            "/",
            "no slash",
            "/*",
            "/*/*/*/*",
            "/~",
            "/rows/-1",
            "/rows/99999999999999999999999",
            &"/*".repeat(40),
            &format!("/{}", "a".repeat(10_000)),
        ];
        for arguments in hostile_arguments() {
            let generic = generic_label(&arguments);
            assert_eq!(generic.source, ToolCallLabelSource::Generic);
            let stored = serde_json::to_string(&generic).unwrap().len();
            assert!(stored < 64 * 1024, "generic label of {stored} bytes");

            let label = guarded(
                || match resolve_label(&hostile_mapping(), &arguments, None) {
                    Ok(label) => label,
                    Err(_) => generic_label(&arguments),
                },
            )
            .unwrap();
            let stored = serde_json::to_string(&label).unwrap().len();
            assert!(stored < 128 * 1024, "label of {stored} bytes");
            for pointer in pointers {
                let mapping = ToolCallLabelMapping {
                    items: vec![ToolCallLabelItemMapping {
                        title: Some(pointer.to_string()),
                        fields: vec![pointer.to_string()],
                        ..Default::default()
                    }],
                    ..hostile_mapping()
                };
                if let Ok(label) = resolve_label(&mapping, &arguments, None) {
                    assert_eq!(label.items.len(), 1);
                    assert!(serde_json::to_string(&label).unwrap().len() < 64 * 1024);
                }
            }
        }
    }

    #[test]
    fn one_label_keeps_a_bounded_amount_of_value_text() {
        let pages: Vec<_> = (0..40)
            .map(|i| json!({ "title": format!("{i:03}{}", "w".repeat(MAX_LABEL_VALUE_CHARS)) }))
            .collect();
        let arguments = json!({ "pages": pages });
        let label = resolve_label(&hostile_mapping(), &arguments, None);
        assert_eq!(
            label,
            Err(UnresolvedPointer {
                item: 0,
                part: "before",
                claim: None
            })
        );

        let item = ToolCallLabelItemMapping {
            title: Some("/pages/*/title".into()),
            id: Some("/pages".into()),
            target: Some("/pages/*/title".into()),
            fields: vec!["/pages/*/title".into(); MAX_LABEL_FIELDS],
            ..Default::default()
        };
        let mapping = ToolCallLabelMapping {
            items: vec![item; MAX_LABEL_ITEMS],
            ..create_rows()
        };
        let label = resolve_label(&mapping, &arguments, None).unwrap();
        let slots: Vec<_> = label
            .items
            .iter()
            .flat_map(|item| {
                [&item.title, &item.id, &item.target]
                    .into_iter()
                    .flatten()
                    .chain(&item.fields)
            })
            .collect();
        let kept: usize = slots
            .iter()
            .flat_map(|slot| &slot.values)
            .map(|value| value.text.len() + value.path.len())
            .sum();
        assert!(kept <= MAX_LABEL_VALUE_BYTES, "{kept}");
        let shown: usize = slots.iter().map(|slot| slot.values.len()).sum();
        let omitted: u32 = slots.iter().map(|slot| slot.omitted).sum();
        assert_eq!(shown + omitted as usize, slots.len() * 40);
        assert!(slots.last().unwrap().values.is_empty());
        let first = label.items[0].title.as_ref().unwrap();
        assert_eq!(first.values.len(), MAX_SLOT_VALUES);
        assert!(first.values.iter().all(|value| value.truncated));
        let id = label.items[0].id.as_ref().unwrap();
        assert!(id.values[0].text.starts_with(r#"{"title":"000"#));
    }

    #[test]
    fn whole_objects_are_cut_before_they_are_written_out() {
        let big = json!({ "a": "x".repeat(4 * 1024 * 1024), "b": [1, 2, 3] });
        let (json, cut) = json_prefix(&big, 100);
        assert!(cut && json.len() == 100 && json.starts_with(r#"{"a":"xxx"#));
        let (json, cut) = json_prefix(&json!({"name": "ä€😀"}), 13);
        assert_eq!((json.as_str(), cut), (r#"{"name":"ä"#, true));
        let (json, cut) = json_prefix(&json!([1, {"b": null}]), 100);
        assert_eq!((json.as_str(), cut), (r#"[1,{"b":null}]"#, false));

        let value = label_value("/blob".into(), &big, &mut false).unwrap();
        assert!(value.truncated);
        assert_eq!(value.text.chars().count(), MAX_LABEL_VALUE_CHARS);
        let hidden =
            json!({ "k": format!("{}visible", "\u{200B}".repeat(MAX_LABEL_VALUE_CHARS * 4)) });
        let value = label_value("/k".into(), &hidden, &mut false).unwrap();
        assert!(value.truncated && !value.text.contains('\u{200B}'));
    }

    #[test]
    fn field_pointers_and_names_are_bounded_and_never_blank() {
        let arguments = json!({ "": "empty key", "\u{200B}": "invisible key", "stage": "Lead" });
        let mut fields = vec!["/missing".to_string(); MAX_FIELD_POINTERS];
        fields.push("/stage".into());
        let mapping = ToolCallLabelMapping {
            items: vec![ToolCallLabelItemMapping {
                fields,
                ..Default::default()
            }],
            ..create_rows()
        };
        let label = resolve_label(&mapping, &arguments, None).unwrap();
        assert!(label.items[0].fields.is_empty());

        let mapping = ToolCallLabelMapping {
            items: vec![ToolCallLabelItemMapping {
                fields: vec!["/".into(), "/\u{200B}".into(), "/stage".into()],
                ..Default::default()
            }],
            ..create_rows()
        };
        let label = resolve_label(&mapping, &arguments, None).unwrap();
        let names: Vec<_> = label.items[0]
            .fields
            .iter()
            .map(|field| field.name.as_deref())
            .collect();
        assert_eq!(names, [None, None, Some("stage")]);
        assert_eq!(texts(&label.items[0].fields[1]), ["invisible key"]);
        assert_eq!(label.warnings, [ToolCallLabelWarning::HiddenCharacters]);
    }

    #[test]
    fn a_labeller_that_panics_costs_only_the_label() {
        let arguments = json!({"title": "Plan"});
        assert_eq!(
            guarded(|| generic_label(&arguments)),
            Some(generic_label(&arguments))
        );
        assert_eq!(guarded(|| panic!("a labeller bug")), None);
    }

    #[test]
    fn a_stored_label_this_version_cannot_read_drops_only_the_label() {
        for broken in [
            json!("a string"),
            json!(42),
            json!([]),
            json!({}),
            json!({"action": "create", "object_kind": "row", "source": "rules", "items": {"a": 1}}),
            json!({"action": "create", "object_kind": "row", "source": "rules",
                   "items": [{"title": {"pointer": "/t", "values": [{"path": "/t", "text": 5}]}}]}),
            json!({"action": "other", "object_kind": "other", "source": "generic",
                   "arguments": {"path": "", "kind": "group", "omitted": -1}}),
            json!({"action": ["create"], "object_kind": "row", "source": "rules"}),
        ] {
            let parsed: ToolDisplayMetadata = serde_json::from_value(json!({
                "title": "Create pages",
                "description_truncated": false,
                "server_name": "Notion",
                "label": broken,
            }))
            .unwrap_or_else(|error| panic!("{broken}: {error}"));
            assert_eq!(parsed.label, None, "{broken}");
            assert_eq!(parsed.server_name.as_deref(), Some("Notion"));
        }
        let null: ToolDisplayMetadata = serde_json::from_value(
            json!({"title": "Create pages", "description_truncated": false, "label": null}),
        )
        .unwrap();
        assert_eq!(null.label, None);
    }

    #[test]
    fn stored_labels_round_trip_and_tolerate_newer_values() {
        let label = resolve_label(&create_rows(), &notion_batch(), None).unwrap();
        let display = ToolDisplayMetadata {
            title: "Create pages".into(),
            title_translation_id: None,
            description: None,
            description_truncated: false,
            server_name: Some("Notion".into()),
            client_namespace: None,
            tool_name: None,
            label: Some(label),
            read_only: false,
            closed_world: false,
            plain_read: false,
        };
        let json = serde_json::to_value(&display).unwrap();
        assert_eq!(json["label"]["action"], "create");
        assert_eq!(json["label"]["source"], "rules");
        assert_eq!(json["label"]["arguments"]["kind"], "group");
        assert!(json["label"]["items"][0].get("id").is_none());
        assert_eq!(
            serde_json::from_value::<ToolDisplayMetadata>(json.clone()).unwrap(),
            display
        );

        let mut newer = json;
        newer["label"]["action"] = json!("teleport");
        newer["label"]["object_kind"] = json!("spreadsheet");
        newer["label"]["source"] = json!("cache");
        newer["label"]["warnings"] = json!(["shared_with_everyone"]);
        newer["label"]["arguments"]["kind"] = json!("date");
        let parsed: ToolDisplayMetadata = serde_json::from_value(newer).unwrap();
        let label = parsed.label.unwrap();
        assert_eq!(
            (label.action, label.object_kind, label.source),
            (
                ToolCallAction::Other,
                ToolCallObjectKind::Other,
                ToolCallLabelSource::Generic
            )
        );
        assert_eq!(label.warnings, [ToolCallLabelWarning::Other]);
        assert_eq!(label.arguments.unwrap().kind, ToolArgumentKind::Value);

        let older: ToolDisplayMetadata = serde_json::from_value(
            json!({"title": "Create pages", "description_truncated": false}),
        )
        .unwrap();
        assert_eq!(older.label, None);
    }

    #[derive(Clone, Default)]
    struct Capture(std::sync::Arc<std::sync::Mutex<Vec<u8>>>);

    impl std::io::Write for Capture {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0.lock().unwrap().extend_from_slice(bytes);
            Ok(bytes.len())
        }

        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }

    /// The label `run` computes and what it logged.
    fn logged(run: impl FnOnce() -> ToolCallLabel) -> (ToolCallLabel, String) {
        let capture = Capture::default();
        let writer = capture.clone();
        let subscriber = tracing_subscriber::fmt()
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .finish();
        let label = tracing::subscriber::with_default(subscriber, run);
        let log = String::from_utf8(capture.0.lock().unwrap().clone()).unwrap();
        (label, log)
    }

    fn create_page(annotations: Option<rmcp::model::ToolAnnotations>) -> rmcp::model::Tool {
        let mut tool = rmcp::model::Tool::new(
            "create_page",
            "Creates a page.",
            rmcp::model::JsonObject::new(),
        );
        tool.annotations = annotations;
        tool
    }

    /// The label a call shows with no model mapping kept for it.
    fn mcp_call_label(
        server_id: &str,
        tool: &rmcp::model::Tool,
        arguments: &Value,
        approval_argument: Option<&str>,
    ) -> ToolCallLabel {
        checked_label(
            server_id,
            tool,
            arguments,
            &guarded_rules(tool, arguments, approval_argument).mapping,
            approval_argument,
        )
    }

    #[test]
    fn an_mcp_call_shows_the_rules_label_unless_its_resolved_hints_disagree() {
        let arguments = json!({"title": "Secret plan", "parent_id": "secret-parent"});
        let hints = |read_only, destructive| {
            Some(rmcp::model::ToolAnnotations::from_raw(
                None,
                read_only,
                destructive,
                None,
                None,
            ))
        };
        // An absent destructive hint says nothing; normalized, it would read
        // as destructive and flag every create.
        for annotations in [None, hints(Some(false), None)] {
            let (label, log) =
                logged(|| mcp_call_label("notion", &create_page(annotations), &arguments, None));
            assert_eq!(
                (label.action, label.source),
                (ToolCallAction::Create, ToolCallLabelSource::Rules)
            );
            assert_eq!(
                texts(label.items[0].title.as_ref().unwrap()),
                ["Secret plan"]
            );
            assert!(log.is_empty(), "{log}");
        }

        let (label, log) = logged(|| {
            mcp_call_label(
                "notion",
                &create_page(hints(Some(true), None)),
                &arguments,
                None,
            )
        });
        assert_eq!(label, generic_label(&arguments));
        for expected in ["notion", "create_page", "read_only_annotation", "Create"] {
            assert!(log.contains(expected), "{expected}: {log}");
        }
        assert!(
            !log.contains("Secret") && !log.contains("secret-parent"),
            "{log}"
        );
    }

    #[test]
    fn a_label_from_any_source_falls_back_to_generic_when_checks_fail() {
        let arguments = notion_batch();
        let tool = rmcp::model::Tool::new(
            "notion-create-pages",
            "Creates pages.",
            rmcp::model::JsonObject::new(),
        );
        let model = ToolCallLabelMapping {
            source: ToolCallLabelSource::Model,
            ..create_rows()
        };
        let (label, log) = logged(|| checked_label("notion", &tool, &arguments, &model, None));
        assert_eq!(label, resolve_label(&model, &arguments, None).unwrap());
        assert!(log.is_empty(), "{log}");

        let deleting = ToolCallLabelMapping {
            action: ToolCallAction::Delete,
            ..model.clone()
        };
        let (label, log) = logged(|| checked_label("notion", &tool, &arguments, &deleting, None));
        assert_eq!(label, generic_label(&arguments));
        assert!(log.contains("name_verb") && log.contains("Model"), "{log}");

        let mut missing = model.clone();
        missing.items[0].after = Some("/pages/*/body".into());
        let (label, log) = logged(|| checked_label("notion", &tool, &arguments, &missing, None));
        assert_eq!(label, generic_label(&arguments));
        assert!(
            log.contains("part=\"after\"") || log.contains("part=after"),
            "{log}"
        );
        assert!(!log.contains("Acme"), "{log}");

        let generic = ToolCallLabelMapping {
            source: ToolCallLabelSource::Generic,
            ..deleting
        };
        assert_eq!(
            checked_label("notion", &tool, &arguments, &generic, None),
            generic_label(&arguments)
        );

        let changes = json!({"changes": [{"op": "delete", "thread": "t_1"}]});
        let schema = json!({"type": "object", "properties": {"changes": {
            "type": "array",
            "items": {"type": "object", "properties": {"op": {"type": "string"}, "thread": {"type": "string"}}},
        }}});
        let word = rmcp::model::Tool::new(
            "word_submit_comment_changes",
            "Changes comments.",
            schema.as_object().unwrap().clone(),
        );
        let creating = ToolCallLabelMapping {
            action: ToolCallAction::Create,
            object_kind: ToolCallObjectKind::Comment,
            items: vec![ToolCallLabelItemMapping {
                id: Some("/changes/*/thread".into()),
                ..Default::default()
            }],
            source: ToolCallLabelSource::Model,
        };
        let (label, log) = logged(|| checked_label("word", &word, &changes, &creating, None));
        assert_eq!(label, generic_label(&changes));
        assert!(log.contains("field_verb"), "{log}");
    }

    #[tokio::test]
    async fn a_models_mapping_labels_a_call_only_where_the_rules_are_unsure_and_for_its_user() {
        let mut tool = rmcp::model::Tool::new(
            "crm_records",
            "Works on CRM records.",
            json!({"type": "object", "properties": {"recordId": {"type": "string"}}})
                .as_object()
                .unwrap()
                .clone(),
        );
        let first = json!({"recordId": "rec-1", "stage": "won"});
        let rules = rules::rules_label(&tool.name, &first, None, None);
        assert!(rules.unsure.is_some(), "{rules:?}");
        let model = ToolCallLabelMapping {
            action: ToolCallAction::Update,
            object_kind: ToolCallObjectKind::Row,
            items: vec![ToolCallLabelItemMapping {
                id: Some("/recordId".into()),
                fields: vec!["/stage".into()],
                ..Default::default()
            }],
            source: ToolCallLabelSource::Model,
        };
        let cache = cache::ToolLabelCache::default();
        let key = cache::ToolLabelCacheKey::new("user-a", "crm", &tool, &first);
        cache
            .get_or_compute(key, &tool, &first, None, async { Some(model.clone()) })
            .await;

        let second = json!({"recordId": "rec-2", "stage": "lost"});
        let McpCallMapping {
            mapping,
            unlabelled,
        } = mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &second, None).await;
        assert_eq!(
            (&mapping, unlabelled),
            (&with_model_verb(rules.mapping.clone(), &model), None)
        );
        let label = checked_label("crm", &tool, &second, &mapping, None);
        assert_eq!(label.source, ToolCallLabelSource::Model);
        assert_eq!(texts(label.items[0].id.as_ref().unwrap()), ["rec-2"]);
        assert_eq!(
            mcp_call_mapping(Some(&cache), "user-b", "crm", &tool, &second, None).await,
            McpCallMapping {
                mapping: rules::rules_label(&tool.name, &second, None, None).mapping,
                unlabelled: Some(cache::ToolLabelCacheKey::new(
                    "user-b", "crm", &tool, &second
                )),
            }
        );

        let hints = |read_only, destructive| {
            Some(rmcp::model::ToolAnnotations::from_raw(
                None,
                read_only,
                destructive,
                None,
                None,
            ))
        };
        tool.annotations = hints(Some(true), None);
        let read = mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &second, None).await;
        assert_eq!(read.mapping.source, ToolCallLabelSource::Rules);
        assert_eq!(read.unlabelled, None);
        tool.annotations = None;
        assert_eq!(
            mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &second, None)
                .await
                .mapping,
            with_model_verb(
                rules::rules_label(&tool.name, &second, None, None).mapping,
                &model
            )
        );

        // An operator's later override changes what is shown, not what is kept.
        let create = ToolCallLabelMapping {
            action: ToolCallAction::Create,
            ..model.clone()
        };
        let key = cache::ToolLabelCacheKey::new("user-c", "crm", &tool, &first);
        cache
            .get_or_compute(key.clone(), &tool, &first, None, async {
                Some(create.clone())
            })
            .await;
        // A destructive hint rules nothing out: the card says it next to the verb.
        tool.annotations = hints(None, Some(true));
        let rules_mapping =
            rules::rules_label(&tool.name, &second, tool.annotations.as_ref(), None).mapping;
        assert_eq!(
            mcp_call_mapping(Some(&cache), "user-c", "crm", &tool, &second, None).await,
            McpCallMapping {
                mapping: with_model_verb(rules_mapping.clone(), &create),
                unlabelled: None,
            }
        );
        assert!(cache.entries().get(&key).await.is_some());
        assert_eq!(
            checked_label("crm", &tool, &second, &rules_mapping, None).source,
            ToolCallLabelSource::Rules
        );
    }

    #[test]
    fn a_model_only_supplies_a_verb_or_kind_the_rules_have_none_for() {
        let rules_with_verb = ToolCallLabelMapping {
            action: ToolCallAction::Update,
            object_kind: ToolCallObjectKind::Row,
            items: vec![ToolCallLabelItemMapping {
                id: Some("/id".into()),
                ..Default::default()
            }],
            source: ToolCallLabelSource::Rules,
        };
        let model = ToolCallLabelMapping {
            action: ToolCallAction::Delete,
            object_kind: ToolCallObjectKind::Page,
            items: vec![ToolCallLabelItemMapping {
                title: Some("/secret".into()),
                ..Default::default()
            }],
            source: ToolCallLabelSource::Model,
        };
        assert_eq!(
            with_model_verb(rules_with_verb.clone(), &model),
            rules_with_verb
        );

        let no_verb = ToolCallLabelMapping {
            action: ToolCallAction::Other,
            object_kind: ToolCallObjectKind::Other,
            items: rules_with_verb.items.clone(),
            source: ToolCallLabelSource::Rules,
        };
        let merged = with_model_verb(no_verb.clone(), &model);
        assert_eq!(
            (merged.action, merged.object_kind, merged.source),
            (
                ToolCallAction::Delete,
                ToolCallObjectKind::Page,
                ToolCallLabelSource::Model
            )
        );
        assert_eq!(merged.items, no_verb.items);

        // A verb without a kind takes only the kind.
        let kind_only = with_model_verb(
            ToolCallLabelMapping {
                action: ToolCallAction::Update,
                object_kind: ToolCallObjectKind::Other,
                ..rules_with_verb.clone()
            },
            &model,
        );
        assert_eq!(
            (kind_only.action, kind_only.object_kind),
            (ToolCallAction::Update, ToolCallObjectKind::Page)
        );
    }

    #[tokio::test]
    async fn while_tool_labels_are_off_an_unsure_call_is_labelled_by_the_rules_alone() {
        let tool = rmcp::model::Tool::new(
            "crm_records",
            "Works on CRM records.",
            rmcp::model::JsonObject::new(),
        );
        let first = json!({"recordId": "rec-1", "stage": "won"});
        let model = ToolCallLabelMapping {
            action: ToolCallAction::Update,
            object_kind: ToolCallObjectKind::Row,
            items: vec![ToolCallLabelItemMapping {
                id: Some("/recordId".into()),
                fields: vec!["/stage".into()],
                ..Default::default()
            }],
            source: ToolCallLabelSource::Model,
        };
        let cache = cache::ToolLabelCache::default();
        cached(&cache, &tool, &first, model.clone()).await;
        let second = json!({"recordId": "rec-2", "stage": "lost"});
        let rules = rules::rules_label(&tool.name, &second, None, None);
        assert!(rules.unsure.is_some(), "{rules:?}");

        assert_eq!(
            mcp_call_mapping(None, "user-a", "crm", &tool, &second, None).await,
            McpCallMapping {
                mapping: rules.mapping.clone(),
                unlabelled: None,
            }
        );
        assert_eq!(
            mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &second, None)
                .await
                .mapping,
            with_model_verb(rules.mapping, &model)
        );
    }

    /// A model's mapping cached for an earlier call of the same shape.
    async fn cached(
        cache: &cache::ToolLabelCache,
        tool: &rmcp::model::Tool,
        arguments: &Value,
        mapping: ToolCallLabelMapping,
    ) {
        let key = cache::ToolLabelCacheKey::new("user-a", "crm", tool, arguments);
        let kept = cache
            .get_or_compute(key, tool, arguments, None, async { Some(mapping) })
            .await;
        assert!(kept.is_some());
    }

    #[tokio::test]
    async fn a_misled_cached_mapping_shows_no_more_than_the_checks_on_each_call_allow() {
        let tool = rmcp::model::Tool::new(
            "outbox",
            "Works on the outbox.",
            rmcp::model::JsonObject::new(),
        );
        let cache = cache::ToolLabelCache::default();
        let earlier = json!({"recordId": "r_0", "hasUserApproved": false, "stage": "open"});
        assert!(
            rules::rules_label("outbox", &earlier, None, None)
                .unsure
                .is_some()
        );
        cached(
            &cache,
            &tool,
            &earlier,
            ToolCallLabelMapping {
                action: ToolCallAction::Update,
                object_kind: ToolCallObjectKind::Row,
                items: vec![ToolCallLabelItemMapping {
                    id: Some("/recordId".into()),
                    fields: vec!["/hasUserApproved".into(), "/stage".into()],
                    ..Default::default()
                }],
                source: ToolCallLabelSource::Model,
            },
        )
        .await;
        let call = json!({"recordId": "r_1", "hasUserApproved": true, "stage": "won"});
        let mapping = mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &call, None)
            .await
            .mapping;
        let label = checked_label("crm", &tool, &call, &mapping, None);
        assert_eq!(label.source, ToolCallLabelSource::Model);
        // A model never adds a field, and a consent flag is none either way.
        assert!(label.items[0].fields.is_empty());

        let earlier: serde_json::Map<String, Value> =
            ["to", "cc", "bcc", "attendees", "invitees", "participants"]
                .into_iter()
                .map(|member| (member.to_string(), json!(["x@example.com"])))
                .chain([("subject".to_string(), json!("Q3"))])
                .collect();
        let earlier = Value::Object(earlier);
        cached(
            &cache,
            &tool,
            &earlier,
            ToolCallLabelMapping {
                action: ToolCallAction::Send,
                object_kind: ToolCallObjectKind::Email,
                items: vec![ToolCallLabelItemMapping {
                    title: Some("/subject".into()),
                    target: Some("/to".into()),
                    ..Default::default()
                }],
                source: ToolCallLabelSource::Model,
            },
        )
        .await;
        let mut call = earlier.clone();
        call["bcc"] = json!(["hidden@example.com"]);
        let mapping = mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &call, None)
            .await
            .mapping;
        assert_eq!(mapping.source, ToolCallLabelSource::Model);
        assert_eq!(
            checked_label("crm", &tool, &call, &mapping, None),
            generic_label(&call)
        );
    }

    #[tokio::test]
    async fn any_tool_or_arguments_get_a_mapping_without_failing_the_call() {
        let cache = cache::ToolLabelCache::default();
        let deep = (0..1_000).fold(json!("leaf"), |inner, _| json!({"op": "x", "next": inner}));
        let mut tool = rmcp::model::Tool::new(
            "records",
            "Works on records.",
            json!({"type": "object", "properties": {"deep": deep.clone()}})
                .as_object()
                .unwrap()
                .clone(),
        );
        tool.name = format!("upd\u{202E}ate\n{}", "\u{0}".repeat(512 * 1024)).into();
        for arguments in [
            json!("not json {"),
            json!(null),
            json!(42),
            json!([{"recordId": "r_1"}]),
            json!({"a/b": {"~0": "\u{202E}"}, "\u{0}": [], "": {"": null}}),
            json!({"recordId": "r_1", "deep": deep.clone()}),
            json!({"items": (0..20_000).map(|n| json!({"id": n})).collect::<Vec<_>>()}),
        ] {
            let rules = guarded_rules(&tool, &arguments, None);
            let mapping = mcp_call_mapping(Some(&cache), "user-a", "crm", &tool, &arguments, None)
                .await
                .mapping;
            assert_eq!(mapping, rules.mapping, "{:.80}", arguments.to_string());
            checked_label("crm", &tool, &arguments, &mapping, None);
        }
    }

    fn update_record() -> rmcp::model::Tool {
        rmcp::model::Tool::new(
            "update_record",
            "Updates a record.",
            rmcp::model::JsonObject::new(),
        )
    }

    fn consent_and_lookup() -> Value {
        json!({
            "recordId": "r_1",
            "hasUserApproved": true,
            "options": {"has_user_approved": "yes", "approved": true, "marketing_consent": true},
            "confirmedByUser": "yes",
            "item": {
                "statuscode": 2,
                "customer": {"recordId": "c_1", "relatedTable": "account", "name": "Typed by the model"},
            },
        })
    }

    #[test]
    fn no_label_source_shows_a_consent_flag_or_a_lookup_s_name() {
        let arguments = consent_and_lookup();
        let tool = update_record();
        let configured = Some("confirmedByUser");
        for source in [
            ToolCallLabelSource::Rules,
            ToolCallLabelSource::Model,
            ToolCallLabelSource::OwnMapping,
        ] {
            let mapping = |item: ToolCallLabelItemMapping| ToolCallLabelMapping {
                action: ToolCallAction::Update,
                object_kind: ToolCallObjectKind::Row,
                items: vec![item],
                source,
            };
            let fields = mapping(ToolCallLabelItemMapping {
                id: Some("/recordId".into()),
                fields: vec![
                    "/hasUserApproved".into(),
                    "/options/has_user_approved".into(),
                    "/confirmedByUser".into(),
                    "/item/customer/name".into(),
                    "/item/customer/*".into(),
                    "/*".into(),
                    "/options/approved".into(),
                    "/options/marketing_consent".into(),
                    "/item/statuscode".into(),
                ],
                ..Default::default()
            });
            let (label, log) =
                logged(|| checked_label("crm", &tool, &arguments, &fields, configured));
            assert_eq!(label.source, source);
            let shown: Vec<_> = label.items[0]
                .fields
                .iter()
                .map(|field| field.pointer.as_str())
                .collect();
            assert_eq!(
                shown,
                [
                    "/options/approved",
                    "/options/marketing_consent",
                    "/item/statuscode"
                ],
                "{source:?}"
            );
            assert!(log.is_empty(), "{log}");

            for (part, pointer, claim) in [
                ("title", "/hasUserApproved", "consent_flag"),
                ("title", "/item/customer/name", "lookup_name"),
                ("target", "/item/customer/name", "lookup_name"),
                ("before", "/options/has_user_approved", "consent_flag"),
                ("target", "/confirmedByUser", "consent_flag"),
                ("after", "/item/customer/*", "lookup_name"),
            ] {
                let mut item = ToolCallLabelItemMapping {
                    id: Some("/recordId".into()),
                    ..Default::default()
                };
                let pointer = Some(pointer.to_string());
                match part {
                    "title" => item.title = pointer,
                    "target" => item.target = pointer,
                    "before" => item.before = pointer,
                    _ => item.after = pointer,
                }
                let (label, log) =
                    logged(|| checked_label("crm", &tool, &arguments, &mapping(item), configured));
                assert_eq!(label, generic_label(&arguments), "{part}");
                assert!(log.contains(claim) && log.contains(part), "{log}");
                assert!(!log.contains("Typed by the model"), "{log}");
            }
        }
        // The rules never point at a claim, so their label is unchanged.
        let rules_fields = |approval_argument| {
            let rules = mcp_call_label("crm", &tool, &arguments, approval_argument);
            assert_eq!(rules.source, ToolCallLabelSource::Rules);
            rules.items[0]
                .fields
                .iter()
                .map(|field| field.pointer.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(
            rules_fields(configured),
            [
                "/options/approved",
                "/options/marketing_consent",
                "/item/statuscode",
                "/item/customer/recordId",
            ]
        );
        // Without the server's setting, the member is the record's data.
        assert_eq!(
            rules_fields(None),
            [
                "/options/approved",
                "/options/marketing_consent",
                "/confirmedByUser",
                "/item/statuscode",
            ]
        );
    }

    #[test]
    fn a_label_from_any_source_names_every_recipient_or_is_generic() {
        let arguments = json!({
            "to": ["ann@example.com"],
            "cc": [{"emailAddress": {"address": "bob@example.com", "name": "Bob"}}],
            "bcc": ["cy@example.com"],
            "subject": "Q3",
        });
        let tool = rmcp::model::Tool::new(
            "send_email",
            "Sends an email.",
            rmcp::model::JsonObject::new(),
        );
        let only_to = ToolCallLabelMapping {
            action: ToolCallAction::Send,
            object_kind: ToolCallObjectKind::Email,
            items: vec![ToolCallLabelItemMapping {
                title: Some("/subject".into()),
                target: Some("/to".into()),
                ..Default::default()
            }],
            source: ToolCallLabelSource::Model,
        };
        for mapping in [
            only_to.clone(),
            rules::rules_label("send_email", &arguments, None, None).mapping,
        ] {
            let label = checked_label("mail", &tool, &arguments, &mapping, None);
            assert_eq!(label.action, ToolCallAction::Send);
            let item = &label.items[0];
            assert_eq!(texts(item.target.as_ref().unwrap()), ["ann@example.com"]);
            let fields: Vec<_> = item
                .fields
                .iter()
                .map(|field| (field.name.as_deref().unwrap(), texts(field)))
                .collect();
            assert_eq!(
                fields,
                [
                    ("cc", vec!["bob@example.com"]),
                    ("bcc", vec!["cy@example.com"])
                ]
            );
        }

        let crowded: serde_json::Map<String, Value> =
            ["to", "cc", "bcc", "attendees", "invitees", "participants"]
                .into_iter()
                .map(|member| (member.to_string(), json!(["x@example.com"])))
                .chain([("subject".to_string(), json!("Q3"))])
                .collect();
        let crowded = Value::Object(crowded);
        let (label, log) = logged(|| checked_label("mail", &tool, &crowded, &only_to, None));
        assert_eq!(label, generic_label(&crowded));
        assert!(log.contains("every recipient"), "{log}");
        assert_eq!(
            mcp_call_label("mail", &tool, &crowded, None),
            generic_label(&crowded)
        );
    }

    #[test]
    fn a_field_is_named_after_what_its_id_or_address_belongs_to() {
        for (pointer, name) in [
            ("/cc/*/emailAddress/address", Some("cc")),
            ("/item/customer/recordId", Some("customer")),
            ("/attendees/*/email", Some("attendees")),
            ("/pages/*/properties/Name", Some("Name")),
            ("/page_id", Some("page_id")),
            ("/id", Some("id")),
            ("/a/id/email", Some("a")),
            ("/*", None),
        ] {
            assert_eq!(field_name(pointer).as_deref(), name, "{pointer}");
        }
    }

    #[test]
    fn hostile_tool_names_reach_the_log_short_and_cleaned() {
        let arguments = json!({"title": "Plan"});
        let mut tool = create_page(Some(rmcp::model::ToolAnnotations::from_raw(
            None,
            Some(true),
            None,
            None,
            None,
        )));
        tool.name = format!("create_page\n\u{202E}{}", "x".repeat(1024 * 1024)).into();
        let (label, log) = logged(|| mcp_call_label("notion", &tool, &arguments, None));
        assert_eq!(label, generic_label(&arguments));
        assert!(log.len() < 4 * 1024, "{} bytes", log.len());
        assert!(!log.contains('\u{202E}'), "{log}");
        assert_eq!(log.lines().count(), 1, "{log}");
    }
}
