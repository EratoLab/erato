//! What the user heard of a spoken reply whose voice they stopped or talked
//! over before its end. The page reports what the voice had said, in the
//! voice's words; it is checked against the reply read the way the voice
//! reads it, and the reply's spoken parts are kept up to there.

use super::sentences::Sentences;
use super::spoken::SpeechLanguage;
use crate::db::entity::messages;
use crate::models::message::{
    ContentPart, GenerationMetadata, InterruptedReply, MessageRole, MessageSchema,
};
use sea_orm::prelude::Uuid;

/// The longest heard text a page may send; it shortens a longer one to its
/// end, starting it with [`SHORTENED`].
pub const HEARD_MAX_CHARS: usize = 2000;

const SHORTENED: char = '…';

const SENTENCE_ENDS: [char; 7] = ['.', '!', '?', '…', '。', '！', '？'];

/// Marks text the voice stopped in the middle of a sentence.
fn mark_cut(text: &mut String) {
    if !text.ends_with(SENTENCE_ENDS) {
        text.push(SHORTENED);
    }
}

/// What the voice says of `text` on its own.
fn read_aloud(text: &str, language: &SpeechLanguage) -> String {
    let mut sentences = Sentences::new(language.clone());
    let mut said = sentences.push(text);
    said.extend(sentences.finish());
    said.join(" ")
}

/// The lowercased letters and digits of `text`, each with its byte range:
/// how the voice spaced and punctuated its passages does not count.
fn letters(text: &str) -> impl Iterator<Item = (char, usize, usize)> + '_ {
    text.char_indices()
        .filter(|(_, c)| c.is_alphanumeric())
        .flat_map(|(at, c)| {
            c.to_lowercase()
                .map(move |lower| (lower, at, at + c.len_utf8()))
        })
}

fn key(text: &str) -> String {
    letters(text).map(|(c, ..)| c).collect()
}

/// A part the voice read: a spoken part, or the text of a model call that
/// wrote none, which the voice read as written.
struct Voiced<'a> {
    index: usize,
    text: &'a str,
    /// Said as a spoken part, so what the voice did not reach of it is cut.
    spoken: bool,
}

/// The parts the voice read in the last response that spoke for the reply:
/// after an approval the page hears only the answer that follows it.
/// `text_spoken`: the reply's text parts are its spoken parts, settled.
fn voiced<'a>(content: &'a [ContentPart], text_spoken: bool) -> Vec<Voiced<'a>> {
    let from = content
        .iter()
        .rposition(|part| {
            matches!(
                part,
                ContentPart::ToolApproval(_) | ContentPart::ToolRejection(_)
            )
        })
        .map_or(0, |index| index + 1);
    let mut parts = Vec::new();
    let mut call: Vec<(Voiced<'a>, bool)> = Vec::new();
    let end_call = |call: &mut Vec<(Voiced<'a>, bool)>, parts: &mut Vec<Voiced<'a>>| {
        let spoke = call.iter().any(|(_, spoken_part)| *spoken_part);
        parts.extend(
            call.drain(..)
                .filter(|(_, spoken_part)| *spoken_part || !spoke)
                .map(|(part, _)| part),
        );
    };
    for (index, part) in content.iter().enumerate().skip(from) {
        match part {
            ContentPart::Spoken(spoken) => call.push((
                Voiced {
                    index,
                    text: &spoken.text,
                    spoken: true,
                },
                true,
            )),
            ContentPart::Text(text) => call.push((
                Voiced {
                    index,
                    text: &text.text,
                    spoken: text_spoken,
                },
                false,
            )),
            ContentPart::Reasoning(_) => {}
            _ => end_call(&mut call, &mut parts),
        }
    }
    end_call(&mut call, &mut parts);
    parts
}

/// What the voice said of each part, read as live speech reads a response:
/// one reader throughout, a spoken part said to its end before what follows,
/// text read as written running on into the next call's.
fn read_response(parts: &[Voiced<'_>], language: &SpeechLanguage) -> Vec<String> {
    let mut sentences = Sentences::new(language.clone());
    let mut readings: Vec<Vec<String>> = Vec::with_capacity(parts.len());
    for part in parts {
        let mut said = sentences.push(part.text);
        if part.spoken {
            said.extend(sentences.finish());
        }
        readings.push(said);
    }
    if let Some(last) = readings.last_mut() {
        last.extend(sentences.finish());
    }
    readings.into_iter().map(|said| said.join(" ")).collect()
}

/// The reply read the way its voice read it, for the last response that spoke.
#[cfg(test)]
pub(crate) fn read_as_the_voice(
    content: &[ContentPart],
    text_spoken: bool,
    language: &SpeechLanguage,
) -> String {
    read_response(&voiced(content, text_spoken), language).join(" ")
}

/// How far into `text` the voice had come once it had said `said` of it: the
/// longest stretch up to a word's end, or in text without spaces any
/// character, whose reading `said` holds.
fn reached(text: &str, said: &str, language: &SpeechLanguage) -> usize {
    let said = key(said);
    let spaced = text.contains(char::is_whitespace);
    let ends: Vec<usize> = text
        .char_indices()
        .filter(|(_, c)| !spaced || !c.is_alphanumeric())
        .map(|(at, _)| at)
        .chain([text.len()])
        .collect();
    let holds = |end: usize| said.starts_with(&key(&read_aloud(&text[..end], language)));
    // A reading grows with the text, so the ends that hold come first; a
    // reading that only applies once its word is whole ("ca." for "circa")
    // can fail for an end just before the one that holds.
    let first_failing = ends.partition_point(|&end| holds(end));
    ends.iter()
        .skip(first_failing)
        .take(3)
        .rev()
        .find(|&&end| holds(end))
        .or_else(|| first_failing.checked_sub(1).map(|at| &ends[at]))
        .copied()
        .unwrap_or(0)
}

/// What `heard` (what the page says the voice had said, from the start of
/// what the voice read for the reply's last response) tells about `content`.
/// `None` when it is not that, and for a reply heard to its end: that changes
/// nothing.
pub fn interrupted_reply(
    reply_id: Uuid,
    content: &[ContentPart],
    text_spoken: bool,
    heard: &str,
    language: &SpeechLanguage,
) -> Option<InterruptedReply> {
    if heard.chars().count() > HEARD_MAX_CHARS {
        return None;
    }
    let wanted = key(heard);
    if wanted.is_empty() {
        return None;
    }
    let parts = voiced(content, text_spoken);
    let readings = read_response(&parts, language);
    let mut all = String::new();
    // Per letter of `all`: where it ends there, its part, and its range in that part's reading.
    let mut spots: Vec<(usize, usize, usize, usize)> = Vec::new();
    for (part, reading) in readings.iter().enumerate() {
        for (c, start, end) in letters(reading) {
            all.push(c);
            spots.push((all.len(), part, start, end));
        }
    }
    let shortened = heard.trim_start().starts_with(SHORTENED);
    let start = if shortened {
        all.rfind(&wanted)?
    } else if all.starts_with(&wanted) {
        0
    } else {
        return None;
    };
    let stop = start + wanted.len();
    if stop == all.len() {
        return None;
    }
    let (_, first_part, first_start, _) = spots[spots.partition_point(|spot| spot.0 <= start)];
    let (_, part, _, end) = spots[spots.partition_point(|spot| spot.0 < stop)];
    let end = end
        + readings[part][end..]
            .chars()
            .take_while(|c| !c.is_whitespace() && !c.is_alphanumeric())
            .map(char::len_utf8)
            .sum::<usize>();
    let quoted: Vec<&str> = (first_part..=part)
        .map(|index| {
            let from = if index == first_part { first_start } else { 0 };
            let to = if index == part {
                end
            } else {
                readings[index].len()
            };
            &readings[index][from..to]
        })
        .collect();
    let mut quote = quoted
        .join(" ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    if shortened {
        quote.insert(0, SHORTENED);
    }
    mark_cut(&mut quote);
    let cut = &parts[part];
    let mut spoken = Vec::new();
    for (index, said) in spoken_parts(content, text_spoken) {
        if index < cut.index {
            spoken.push(said.to_string());
            continue;
        }
        if index == cut.index && cut.spoken {
            // Text read as written in calls before it was said only with this
            // part, so the voice's words for it start with that text.
            let before = parts[..part]
                .iter()
                .rposition(|voiced| voiced.spoken)
                .map_or(0, |at| at + 1);
            let pending: String = parts[before..part]
                .iter()
                .map(|voiced| voiced.text)
                .collect();
            let said = readings[before..part]
                .iter()
                .map(String::as_str)
                .chain([&readings[part][..end]])
                .collect::<Vec<_>>()
                .join(" ");
            let reached = reached(&format!("{pending}{}", cut.text), &said, language)
                .saturating_sub(pending.len());
            let mut kept = cut.text[..reached]
                .trim_end_matches(|c: char| !c.is_alphanumeric() && !SENTENCE_ENDS.contains(&c))
                .to_string();
            if !kept.is_empty() {
                if kept.len() < cut.text.trim_end().len() {
                    mark_cut(&mut kept);
                }
                spoken.push(kept);
            }
        }
        break;
    }
    Some(InterruptedReply {
        reply_id,
        heard: quote,
        spoken,
        text_spoken,
    })
}

/// The parts a reply said as spoken parts, with their place in `content`.
fn spoken_parts(content: &[ContentPart], text_spoken: bool) -> impl Iterator<Item = (usize, &str)> {
    content
        .iter()
        .enumerate()
        .filter_map(move |(index, part)| match part {
            ContentPart::Spoken(spoken) => Some((index, spoken.text.as_str())),
            ContentPart::Text(text) if text_spoken => Some((index, text.text.as_str())),
            _ => None,
        })
}

/// The reply as the model sees it from then on: its spoken parts as the user
/// heard them, those the voice never reached left out. Its written text and
/// its tool calls stay, as the chat shows them.
pub fn cut_off(content: Vec<ContentPart>, heard: &InterruptedReply) -> Vec<ContentPart> {
    let mut kept = heard.spoken.iter();
    content
        .into_iter()
        .filter_map(|part| match part {
            ContentPart::Spoken(mut spoken) => {
                spoken.text = kept.next()?.clone();
                Some(ContentPart::Spoken(spoken))
            }
            ContentPart::Text(mut text) if heard.text_spoken => {
                text.text = kept.next()?.clone();
                Some(ContentPart::Text(text))
            }
            part => Some(part),
        })
        .collect()
}

/// Whether `reply`'s text parts are what it said: it wrote no written part.
pub fn text_spoken(reply: &messages::Model) -> bool {
    reply
        .generation_metadata
        .clone()
        .and_then(|metadata| serde_json::from_value::<GenerationMetadata>(metadata).ok())
        .and_then(|metadata| metadata.text_spoken)
        .unwrap_or(false)
}

/// What a submit says the user heard of `reply`, the message it answers,
/// when that holds: `reply` is an assistant message of the chat and `heard`
/// is what its voice read. Anything else is ignored rather than failing the
/// message.
pub fn heard_of_reply(
    reply: &messages::Model,
    chat_id: Uuid,
    heard: &str,
    language: &SpeechLanguage,
) -> Option<InterruptedReply> {
    if reply.chat_id != chat_id {
        return None;
    }
    let parsed = MessageSchema::validate(&reply.raw_message).ok()?;
    if parsed.role != MessageRole::Assistant {
        return None;
    }
    interrupted_reply(
        reply.id,
        &parsed.content,
        text_spoken(reply),
        heard,
        language,
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::message::{ContentPartSpoken, ContentPartText};

    fn spoken(text: &str) -> ContentPart {
        ContentPart::Spoken(ContentPartSpoken { text: text.into() })
    }

    fn text(text: &str) -> ContentPart {
        ContentPart::Text(ContentPartText { text: text.into() })
    }

    fn part(value: serde_json::Value) -> ContentPart {
        serde_json::from_value(value).unwrap()
    }

    fn tool() -> ContentPart {
        part(serde_json::json!({
            "content_type": "tool_use", "tool_call_id": "call", "status": "success",
            "tool_name": "create_event"
        }))
    }

    fn approved() -> ContentPart {
        part(serde_json::json!({
            "content_type": "tool_approval", "tool_call_id": "call",
            "approved_at": "2026-11-29T10:00:00Z"
        }))
    }

    const TABLE: &str = "| Tag | Zeit |\n|---|---|\n| Mo | 14:00 |";

    fn german() -> SpeechLanguage {
        SpeechLanguage::new("de")
    }

    fn heard(content: &[ContentPart], heard: &str) -> Option<InterruptedReply> {
        interrupted_reply(Uuid::nil(), content, false, heard, &german())
    }

    fn reply(heard: &str, spoken: &[&str]) -> Option<InterruptedReply> {
        Some(InterruptedReply {
            reply_id: Uuid::nil(),
            heard: heard.into(),
            spoken: spoken.iter().map(|text| text.to_string()).collect(),
            text_spoken: false,
        })
    }

    #[test]
    fn the_spoken_part_ends_where_the_voice_was_and_the_written_answer_stays() {
        let content = vec![
            spoken("Morgen um zwei. Soll ich ihn eintragen?"),
            text(TABLE),
        ];
        let cut = heard(&content, "Morgen um zwei.").unwrap();
        assert_eq!(
            Some(cut.clone()),
            reply("Morgen um zwei.", &["Morgen um zwei."])
        );
        assert_eq!(
            cut_off(content, &cut),
            [spoken("Morgen um zwei."), text(TABLE)]
        );
        assert_eq!(
            heard(
                &[spoken("Morgen um zwei. Soll ich?")],
                "  morgen um   zwei soll"
            ),
            reply("Morgen um zwei. Soll…", &["Morgen um zwei. Soll…"])
        );
    }

    #[test]
    fn a_tool_call_after_the_cut_stays_and_only_the_unheard_spoken_part_goes() {
        let content = vec![
            spoken("Ich trage den Termin ein und schaue dann nach."),
            tool(),
            spoken("Erledigt. Er steht morgen um zwei."),
            text(TABLE),
        ];
        let cut = heard(&content, "Ich trage den Termin").unwrap();
        assert_eq!(cut.spoken, ["Ich trage den Termin…"]);
        assert_eq!(
            cut_off(content, &cut),
            [spoken("Ich trage den Termin…"), tool(), text(TABLE)]
        );
    }

    #[test]
    fn a_reply_that_only_spoke_is_cut_in_its_settled_text() {
        let content = vec![text("Hallo! Schön, dass du da bist. Wie kann ich helfen?")];
        let cut =
            interrupted_reply(Uuid::nil(), &content, true, "Hallo! Schön", &german()).unwrap();
        assert_eq!(cut.spoken, ["Hallo! Schön…"]);
        assert_eq!(cut_off(content.clone(), &cut), [text("Hallo! Schön…")]);
        // Read as written, the same text is the written answer and stays.
        let read = heard(&content, "Hallo! Schön").unwrap();
        assert_eq!(cut_off(content.clone(), &read), content);
    }

    #[test]
    fn text_without_spaces_is_cut_at_any_character() {
        let content = [spoken("明日の午後二時です。予定を入れますか？")];
        let cut = interrupted_reply(
            Uuid::nil(),
            &content,
            false,
            "明日の午後二",
            &SpeechLanguage::new("ja"),
        )
        .unwrap();
        assert_eq!(cut.spoken, ["明日の午後二…"]);
    }

    #[test]
    fn what_was_heard_is_matched_as_the_voice_read_it() {
        assert_eq!(
            heard(
                &[spoken(
                    "Es kommen ca. 20 Leute, z. B. aus Köln. Soll ich buchen?"
                )],
                "Es kommen circa 20 Leute, zum Beispiel aus Köln."
            ),
            reply(
                "Es kommen circa 20 Leute, zum Beispiel aus Köln.",
                &["Es kommen ca. 20 Leute, z. B. aus Köln."]
            )
        );
        let list = [text("So geht es:\n\n1. Öffnen\n2. Prüfen\n3. Senden")];
        let said = read_aloud("So geht es:\n\n1. Öffnen\n2. Prüfen", &german());
        assert_eq!(heard(&list, &said).map(|cut| cut.spoken), Some(vec![]));
        let link = [text(
            "Siehe [die Anleitung](https://example.com/a) und dann weiter. Danach mehr.",
        )];
        assert!(heard(&link, "Siehe die Anleitung und dann").is_some());
        assert!(heard(&link, "Siehe die Anleitung example com").is_none());
        let table = [text(&format!(
            "Hier die Zeiten:\n\n{TABLE}\n\nSoll ich buchen?"
        ))];
        assert_eq!(
            heard(&table, "Hier die Zeiten: Die Tabelle steht im Chat.").map(|cut| cut.heard),
            Some("Hier die Zeiten: Die Tabelle steht im Chat.".into())
        );
    }

    #[test]
    fn one_reader_reads_the_whole_response_as_live_speech_does() {
        // Tables in two calls with nothing said between are one run: their
        // stand-in sentence is said once.
        let table = format!("{TABLE}\n\n");
        let tables = [text(&table), tool(), text(&table), tool(), text("Fertig.")];
        let read = read_as_the_voice(&tables, false, &german());
        assert_eq!(
            read.matches("Die Tabelle steht im Chat.").count(),
            1,
            "{read}"
        );
        assert!(read.trim_end().ends_with("Fertig."), "{read}");
        assert!(heard(&tables, "Die Tabelle steht im Chat.").is_some());
        // Text read as written runs on into the next call's, as the voice
        // read it: a table's last row takes in what follows it.
        let joined = [text(TABLE), tool(), text("Fertig.")];
        assert!(!read_as_the_voice(&joined, false, &german()).contains("Fertig"));
    }

    #[test]
    fn a_spoken_part_said_with_an_earlier_call_s_text_is_cut_where_the_voice_was() {
        let content = vec![
            text("Ich schaue nach."),
            tool(),
            spoken("Morgen um zwei. Soll ich ihn eintragen?"),
            text(TABLE),
        ];
        let cut = heard(&content, "Ich schaue nach. Morgen um").unwrap();
        assert_eq!(cut.spoken, ["Morgen um…"]);
        assert_eq!(
            cut_off(content, &cut),
            [
                text("Ich schaue nach."),
                tool(),
                spoken("Morgen um…"),
                text(TABLE)
            ]
        );
    }

    #[test]
    fn a_call_that_wrote_no_spoken_part_was_read_as_written() {
        let content = vec![
            spoken("Ich schaue nach."),
            tool(),
            text("Morgen um zwei. Danach ist frei."),
        ];
        let cut = heard(&content, "Ich schaue nach. Morgen um zwei.").unwrap();
        assert_eq!(cut.spoken, ["Ich schaue nach."]);
        assert_eq!(cut_off(content.clone(), &cut), content);
    }

    #[test]
    fn it_matches_from_the_start_or_a_shortened_end_at_its_last_occurrence() {
        let content = [spoken("Ja. Ja. Gut so, dann buche ich.")];
        assert_eq!(heard(&content, "Gut so"), None);
        assert_eq!(heard(&content, "Ja."), reply("Ja.", &["Ja."]));
        assert_eq!(heard(&content, "…Ja."), reply("…Ja.", &["Ja. Ja."]));
    }

    #[test]
    fn after_an_approval_it_is_matched_against_the_answer_that_followed() {
        let content = vec![
            spoken("Ich lege den Termin an."),
            approved(),
            tool(),
            spoken("Erledigt. Er steht morgen um zwei."),
            text(TABLE),
        ];
        assert_eq!(heard(&content, "Ich lege den"), None);
        assert_eq!(
            heard(&content, "Erledigt."),
            reply("Erledigt.", &["Ich lege den Termin an.", "Erledigt."])
        );
    }

    #[test]
    fn a_reply_heard_to_its_end_or_anything_else_changes_nothing() {
        let content = [
            spoken("Morgen um zwei. Soll ich ihn eintragen?"),
            text(TABLE),
        ];
        for said in [
            "Morgen um zwei. Soll ich ihn eintragen?",
            "",
            " ... ",
            "Übermorgen um drei.",
            "Mo 14:00",
        ] {
            assert_eq!(heard(&content, said), None, "{said:?}");
        }
        assert_eq!(heard(&content, &"Morgen ".repeat(400)), None);
    }

    fn row(chat_id: Uuid, role: &str) -> messages::Model {
        messages::Model {
            client_message_id: None,
            id: Uuid::new_v4(),
            chat_id,
            raw_message: serde_json::json!({
                "role": role,
                "content": [{ "content_type": "text", "text": "Morgen um zwei. Soll ich?" }],
            }),
            created_at: chrono::Utc::now().into(),
            updated_at: chrono::Utc::now().into(),
            previous_message_id: None,
            sibling_message_id: None,
            is_message_in_active_thread: true,
            generation_input_messages: None,
            input_file_uploads: None,
            generation_parameters: None,
            generation_metadata: Some(serde_json::json!({ "text_spoken": true })),
            input_parameters: None,
        }
    }

    #[test]
    fn only_an_assistant_reply_of_the_chat_takes_what_was_heard_and_by_its_id() {
        let chat = Uuid::new_v4();
        let of =
            |reply: &messages::Model, chat| heard_of_reply(reply, chat, "Morgen um", &german());
        let assistant = row(chat, "assistant");
        let cut = of(&assistant, chat).unwrap();
        assert_eq!((cut.reply_id, cut.text_spoken), (assistant.id, true));
        assert_eq!(cut.spoken, ["Morgen um…"]);
        assert!(of(&assistant, Uuid::new_v4()).is_none());
        assert!(of(&row(chat, "user"), chat).is_none());
    }
}
