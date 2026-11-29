//! What the user heard of a spoken reply whose voice they stopped or talked
//! over before its end: the reply's own text up to where the voice was. From
//! the next turn on the model sees that reply only up to there; the stored
//! message and what the chat shows stay whole.

use super::reply_split::said_aloud_cut_off;
use crate::db::entity::messages;
use crate::models::message::{ContentPart, ContentPartText, MessageRole, MessageSchema};
use sea_orm::prelude::Uuid;

/// A longer heard text from a client is no stretch of one reply's voice.
pub const HEARD_MAX_CHARS: usize = 2000;

/// Where the voice was stopped in a reply.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cut {
    /// The stretch heard up to the cut, in the reply's own words.
    pub heard: String,
    /// The voiced part the voice was stopped in, counted among those parts.
    part: usize,
    /// Where in that part's text, in bytes.
    end: usize,
}

/// The parts a reply's voice reads: its spoken parts, or, without any, its
/// text, which the voice then read as written.
fn voiced(part: &ContentPart, has_spoken: bool) -> Option<&str> {
    match part {
        ContentPart::Spoken(spoken) if has_spoken => Some(&spoken.text),
        ContentPart::Text(text) if !has_spoken => Some(&text.text),
        _ => None,
    }
}

fn has_spoken(content: &[ContentPart]) -> bool {
    content
        .iter()
        .any(|part| matches!(part, ContentPart::Spoken(_)))
}

/// The letters and digits of `text`, lowercased, each with its byte range in
/// `text`: the voice's own punctuation, marks and spacing do not count.
fn letters(text: &str) -> impl Iterator<Item = (char, usize, usize)> + '_ {
    text.char_indices()
        .filter(|(_, c)| c.is_alphanumeric())
        .flat_map(|(at, c)| {
            c.to_lowercase()
                .map(move |lower| (lower, at, at + c.len_utf8()))
        })
}

/// Where the voice was stopped, when `heard` (what the client says the voice
/// had said, as the voice said it) is the voiced text from its start or a
/// stretch of it. `None` for anything else, and for a reply heard to its end:
/// that changes nothing.
pub fn locate(content: &[ContentPart], heard: &str) -> Option<Cut> {
    if heard.chars().count() > HEARD_MAX_CHARS {
        return None;
    }
    let wanted: String = letters(heard).map(|(c, ..)| c).collect();
    if wanted.is_empty() {
        return None;
    }
    let has_spoken = has_spoken(content);
    let texts: Vec<&str> = content
        .iter()
        .filter_map(|part| voiced(part, has_spoken))
        .collect();
    let mut key = String::new();
    // Per letter of `key`: where it ends in `key`, its part, and its range there.
    let mut spots: Vec<(usize, usize, usize, usize)> = Vec::new();
    for (part, text) in texts.iter().enumerate() {
        for (c, start, end) in letters(text) {
            key.push(c);
            spots.push((key.len(), part, start, end));
        }
    }
    let start = key.find(&wanted)?;
    let stop = start + wanted.len();
    if stop == key.len() {
        return None;
    }
    let (_, first_part, first_start, _) = spots[spots.partition_point(|spot| spot.0 <= start)];
    let (_, part, _, end) = spots[spots.partition_point(|spot| spot.0 < stop)];
    let text = texts[part];
    let end = end
        + text[end..]
            .chars()
            .take_while(|c| !c.is_whitespace() && !c.is_alphanumeric())
            .map(char::len_utf8)
            .sum::<usize>();
    let stretch: Vec<&str> = (first_part..=part)
        .map(|index| {
            let from = if index == first_part { first_start } else { 0 };
            let to = if index == part {
                end
            } else {
                texts[index].len()
            };
            &texts[index][from..to]
        })
        .collect();
    Some(Cut {
        heard: stretch
            .join(" ")
            .split_whitespace()
            .collect::<Vec<_>>()
            .join(" "),
        part,
        end,
    })
}

/// The reply as the model sees it from then on: its parts before the cut,
/// the part the voice was stopped in said aloud up to there and marked as cut
/// off, and nothing after it. `content` is the one `cut` was located in.
pub fn cut_off(content: Vec<ContentPart>, cut: &Cut) -> Vec<ContentPart> {
    let has_spoken = has_spoken(&content);
    let mut index = 0;
    let mut kept = Vec::new();
    for part in content {
        if let Some(text) = voiced(&part, has_spoken) {
            if index == cut.part {
                kept.push(ContentPart::Text(ContentPartText {
                    text: said_aloud_cut_off(&text[..cut.end]),
                }));
                break;
            }
            index += 1;
        }
        kept.push(part);
    }
    kept
}

/// What a submit says the user heard of `reply`, in the reply's own words,
/// when it holds: `reply` is an assistant message of the chat, the new
/// message answers it, and `heard` is a stretch of what its voice read.
/// Anything else is ignored rather than failing the message.
pub fn heard_of_reply(
    reply: &messages::Model,
    chat_id: Uuid,
    answers: Option<Uuid>,
    heard: &str,
) -> Option<String> {
    if answers != Some(reply.id) || reply.chat_id != chat_id {
        return None;
    }
    let parsed = MessageSchema::validate(&reply.raw_message).ok()?;
    if parsed.role != MessageRole::Assistant {
        return None;
    }
    locate(&parsed.content, heard).map(|cut| cut.heard)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::message::ContentPartSpoken;

    fn spoken(text: &str) -> ContentPart {
        ContentPart::Spoken(ContentPartSpoken { text: text.into() })
    }

    fn text(text: &str) -> ContentPart {
        ContentPart::Text(ContentPartText { text: text.into() })
    }

    fn tool() -> ContentPart {
        ContentPart::ToolUse(
            serde_json::from_value(serde_json::json!({
                "tool_call_id": "call", "status": "success", "tool_name": "calendar"
            }))
            .unwrap(),
        )
    }

    fn reply() -> Vec<ContentPart> {
        vec![
            spoken("Morgen um zwei. Soll ich ihn eintragen?"),
            text("| Tag | Zeit |\n|---|---|\n| Mo | 14:00 |"),
        ]
    }

    #[test]
    fn the_voice_stopped_in_its_spoken_part_cuts_the_reply_there() {
        let cut = locate(&reply(), "Morgen um zwei.").unwrap();
        assert_eq!(cut.heard, "Morgen um zwei.");
        assert_eq!(
            cut_off(reply(), &cut),
            [text(
                "[Said aloud, cut off by the user after: “Morgen um zwei.”]"
            )]
        );
    }

    #[test]
    fn the_voice_s_own_spacing_and_punctuation_do_not_matter() {
        let cut = locate(&reply(), "  morgen um   zwei soll").unwrap();
        assert_eq!(cut.heard, "Morgen um zwei. Soll");
    }

    #[test]
    fn a_stretch_from_later_in_the_reply_cuts_at_its_end() {
        let content = vec![
            spoken("Ich schaue nach."),
            tool(),
            spoken("Morgen um zwei. Soll ich ihn eintragen?"),
            text("Der Termin ist morgen um 14:00."),
        ];
        let cut = locate(&content, "Morgen um zwei.").unwrap();
        assert_eq!(cut.heard, "Morgen um zwei.");
        assert_eq!(
            cut_off(content, &cut),
            [
                spoken("Ich schaue nach."),
                tool(),
                text("[Said aloud, cut off by the user after: “Morgen um zwei.”]"),
            ]
        );
    }

    #[test]
    fn a_reply_read_as_written_is_cut_in_its_text() {
        let content = vec![text("Der Termin ist **morgen** um 14 Uhr. Danach frei.")];
        let cut = locate(&content, "Der Termin ist morgen um").unwrap();
        assert_eq!(
            cut_off(content, &cut),
            [text(
                "[Said aloud, cut off by the user after: “Der Termin ist **morgen** um”]"
            )]
        );
    }

    #[test]
    fn a_reply_heard_to_its_end_or_anything_else_changes_nothing() {
        for heard in [
            "Morgen um zwei. Soll ich ihn eintragen?",
            "",
            " ... ",
            "Übermorgen um drei.",
            "14:00",
        ] {
            assert_eq!(locate(&reply(), heard), None, "{heard:?}");
        }
        assert_eq!(locate(&reply(), &"Morgen ".repeat(400)), None);
    }

    fn row(chat_id: Uuid, role: &str) -> messages::Model {
        messages::Model {
            id: Uuid::new_v4(),
            chat_id,
            raw_message: serde_json::json!({
                "role": role,
                "content": serde_json::to_value(reply()).unwrap(),
            }),
            created_at: chrono::Utc::now().into(),
            updated_at: chrono::Utc::now().into(),
            previous_message_id: None,
            sibling_message_id: None,
            is_message_in_active_thread: true,
            generation_input_messages: None,
            input_file_uploads: None,
            generation_parameters: None,
            generation_metadata: None,
            input_parameters: None,
        }
    }

    #[test]
    fn only_the_reply_the_message_answers_in_its_own_chat_takes_what_was_heard() {
        let chat = Uuid::new_v4();
        let reply = row(chat, "assistant");
        assert_eq!(
            heard_of_reply(&reply, chat, Some(reply.id), "Morgen um zwei").as_deref(),
            Some("Morgen um zwei.")
        );
        assert_eq!(heard_of_reply(&reply, chat, None, "Morgen um zwei"), None);
        assert_eq!(
            heard_of_reply(&reply, chat, Some(Uuid::new_v4()), "Morgen um zwei"),
            None
        );
        assert_eq!(
            heard_of_reply(&reply, Uuid::new_v4(), Some(reply.id), "Morgen um zwei"),
            None
        );
        let user = row(chat, "user");
        assert_eq!(
            heard_of_reply(&user, chat, Some(user.id), "Morgen um zwei"),
            None
        );
    }
}
