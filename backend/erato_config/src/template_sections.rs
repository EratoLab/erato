//! Conditional sections in action-facet templates and in the `description`
//! and `parameters` of client tools, decided by the action-facet arguments a
//! client sends.
//!
//! `{{#key}}…{{/key}}` keeps its content when `key` is true and
//! `{{^key}}…{{/key}}` keeps it when `key` is false; the tags themselves are
//! removed. A key is true when the request's action facet lists the argument
//! `key` in its `allowed_args` and the request sends it with a value that is
//! not empty or whitespace only, or when the facet lists [`PANE_FEATURES_ARG`]
//! and that argument names `key` as one of its tokens (separated by commas or
//! whitespace). Every other key is false, also when no action facet is active.
//!
//! Sections nest: a `{{/key}}` closes the innermost open section, which must
//! have the same key. A key is 1 to 64 ASCII letters, digits, `_`, `-` or `.`;
//! anything else that looks like a tag, and every `{{placeholder}}`, stays as
//! it is. A text without section tags renders to itself, byte for byte.
//!
//! Sections are rendered from the configured text only, before any argument
//! value is put into it, and argument values are never put into `parameters`
//! or tool descriptions: a value cannot open, close or decide a section.

use std::borrow::Cow;
use std::collections::{BTreeSet, HashMap};
use std::fmt;

/// The action-facet argument with which a client declares the features it
/// supports, as tokens separated by commas or whitespace.
pub const PANE_FEATURES_ARG: &str = "pane_features";

/// Longest section key.
pub const MAX_SECTION_KEY_LEN: usize = 64;

/// Up to this many distinct keys, every combination of them is checked at
/// config load.
pub const EXHAUSTIVE_CHECK_MAX_KEYS: usize = 6;

/// The keys that are true for one request.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SectionKeys(BTreeSet<String>);

impl SectionKeys {
    /// The true keys of a request whose action facet allows `allowed_args`
    /// and was sent `args`. Arguments the facet does not allow decide nothing.
    pub fn from_facet_args(allowed_args: &[String], args: &HashMap<String, String>) -> Self {
        let mut keys = BTreeSet::new();
        for (name, value) in args {
            if !allowed_args.iter().any(|allowed| allowed == name) {
                continue;
            }
            if !value.trim().is_empty() {
                keys.insert(name.clone());
            }
            if name == PANE_FEATURES_ARG {
                keys.extend(pane_feature_tokens(value).map(str::to_string));
            }
        }
        Self(keys)
    }

    /// Keys stored earlier by [`SectionKeys::into_names`].
    pub fn from_names(names: impl IntoIterator<Item = String>) -> Self {
        Self(names.into_iter().collect())
    }

    pub fn contains(&self, key: &str) -> bool {
        self.0.contains(key)
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The true keys, sorted.
    pub fn into_names(self) -> Vec<String> {
        self.0.into_iter().collect()
    }
}

/// The tokens of a `pane_features` value.
pub fn pane_feature_tokens(value: &str) -> impl Iterator<Item = &str> {
    value
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|token| !token.is_empty())
}

/// Why a text's sections cannot be rendered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SectionError(String);

impl fmt::Display for SectionError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for SectionError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Tag<'t> {
    Open { key: &'t str, inverted: bool },
    Close { key: &'t str },
}

fn is_section_key(key: &[u8]) -> bool {
    !key.is_empty()
        && key.len() <= MAX_SECTION_KEY_LEN
        && key
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.'))
}

/// The next section tag at or after `from`: its start, its end and the tag.
fn next_tag(text: &str, from: usize) -> Option<(usize, usize, Tag<'_>)> {
    let mut search = from;
    while let Some(found) = text[search..].find("{{") {
        let start = search + found;
        let after = &text[start + 2..];
        let bytes = after.as_bytes();
        if let Some(&sigil @ (b'#' | b'^' | b'/')) = bytes.first() {
            // A key is short, so its `}}` is near.
            let window = &bytes[1..bytes.len().min(1 + MAX_SECTION_KEY_LEN + 2)];
            if let Some(close) = window.windows(2).position(|pair| pair == b"}}")
                && is_section_key(&window[..close])
            {
                // The key is ASCII and `}` follows it: both ends are char boundaries.
                let key = &after[1..1 + close];
                let end = start + 2 + 1 + close + 2;
                let tag = match sigil {
                    b'/' => Tag::Close { key },
                    _ => Tag::Open {
                        key,
                        inverted: sigil == b'^',
                    },
                };
                return Some((start, end, tag));
            }
        }
        // One byte on, so `{{{#key}}` (a JSON object opening a section) is
        // read as `{` and a tag. `{` is ASCII, so this stays on a boundary.
        search = start + 1;
    }
    None
}

fn line_of(text: &str, at: usize) -> usize {
    text[..at].matches('\n').count() + 1
}

/// Renders the sections of `text`, keeping the content of those whose
/// condition `is_true` meets. Borrows `text` when it has no section tags.
fn render_with<'t>(
    text: &'t str,
    is_true: impl Fn(&str) -> bool,
) -> Result<Cow<'t, str>, SectionError> {
    // (key, kept before the section opened, where it opened)
    let mut open: Vec<(&str, bool, usize)> = Vec::new();
    let mut keep = true;
    let mut out = String::new();
    let mut pos = 0;
    let mut any = false;
    while let Some((start, end, tag)) = next_tag(text, pos) {
        any = true;
        if keep {
            out.push_str(&text[pos..start]);
        }
        match tag {
            Tag::Open { key, inverted } => {
                open.push((key, keep, start));
                keep = keep && (is_true(key) != inverted);
            }
            Tag::Close { key } => {
                let Some((opened, outer, _)) = open.pop() else {
                    return Err(SectionError(format!(
                        "{{{{/{key}}}}} on line {} closes no open section",
                        line_of(text, start)
                    )));
                };
                if opened != key {
                    return Err(SectionError(format!(
                        "{{{{/{key}}}}} on line {} closes the section of '{opened}'; sections close innermost first, with their own key",
                        line_of(text, start)
                    )));
                }
                keep = outer;
            }
        }
        pos = end;
    }
    if let Some((key, _, start)) = open.last() {
        return Err(SectionError(format!(
            "the section of '{key}' opened on line {} is never closed with {{{{/{key}}}}}",
            line_of(text, *start)
        )));
    }
    if !any {
        return Ok(Cow::Borrowed(text));
    }
    if keep {
        out.push_str(&text[pos..]);
    }
    Ok(Cow::Owned(out))
}

/// Renders the sections of `text` for a request whose true keys are `keys`.
/// Borrows `text` unchanged when it has no section tags.
pub fn render_sections<'t>(
    text: &'t str,
    keys: &SectionKeys,
) -> Result<Cow<'t, str>, SectionError> {
    render_with(text, |key| keys.contains(key))
}

/// [`render_sections`] for configured text, which config load has checked:
/// should it still fail, the text is used as it is, with a warning.
pub fn render_sections_or_raw<'t>(text: &'t str, keys: &SectionKeys) -> Cow<'t, str> {
    render_sections(text, keys).unwrap_or_else(|error| {
        tracing::warn!(%error, "Cannot render template sections; using the text as configured");
        Cow::Borrowed(text)
    })
}

/// Whether `text` holds a section tag.
pub fn has_sections(text: &str) -> bool {
    next_tag(text, 0).is_some()
}

/// The keys the sections of `text` name, once its sections are known to
/// render.
pub fn section_keys(text: &str) -> Result<BTreeSet<String>, SectionError> {
    let mut keys = BTreeSet::new();
    let mut pos = 0;
    while let Some((_, end, tag)) = next_tag(text, pos) {
        match tag {
            Tag::Open { key, .. } | Tag::Close { key } => keys.insert(key.to_string()),
        };
        pos = end;
    }
    render_with(text, |_| false)?;
    Ok(keys)
}

/// The key sets texts with sections naming `keys` are checked under at config
/// load: every combination for up to [`EXHAUSTIVE_CHECK_MAX_KEYS`] keys,
/// otherwise all true, all false, and each key alone true or alone false.
pub fn check_combinations(keys: &BTreeSet<String>) -> Vec<SectionKeys> {
    let keys: Vec<&String> = keys.iter().collect();
    let set = |pick: &dyn Fn(usize) -> bool| {
        SectionKeys(
            keys.iter()
                .enumerate()
                .filter(|(index, _)| pick(*index))
                .map(|(_, key)| (*key).clone())
                .collect(),
        )
    };
    let mut combinations = Vec::new();
    if keys.len() <= EXHAUSTIVE_CHECK_MAX_KEYS {
        for mask in 0u32..(1 << keys.len()) {
            combinations.push(set(&|index| mask & (1 << index) != 0));
        }
    } else {
        combinations.push(set(&|_| false));
        combinations.push(set(&|_| true));
        for alone in 0..keys.len() {
            combinations.push(set(&|index| index == alone));
            combinations.push(set(&|index| index != alone));
        }
    }
    combinations
}

/// Describes a key set for a config load error, e.g. `with a, b true and c false`.
pub fn describe_combination(all: &BTreeSet<String>, keys: &SectionKeys) -> String {
    let (on, off): (Vec<&str>, Vec<&str>) = all
        .iter()
        .map(String::as_str)
        .partition(|key| keys.contains(key));
    match (on.is_empty(), off.is_empty()) {
        (true, true) => "without sections".to_string(),
        (false, true) => format!("with {} true", on.join(", ")),
        (true, false) => format!("with {} false", off.join(", ")),
        (false, false) => format!("with {} true and {} false", on.join(", "), off.join(", ")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn keys(names: &[&str]) -> SectionKeys {
        SectionKeys::from_names(names.iter().map(|name| name.to_string()))
    }

    fn keys_of(names: &[&str]) -> SectionKeys {
        keys(names)
    }

    fn render(text: &str, names: &[&str]) -> String {
        render_sections(text, &keys(names)).unwrap().into_owned()
    }

    fn args(pairs: &[(&str, &str)]) -> HashMap<String, String> {
        pairs
            .iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            .collect()
    }

    fn allowed(names: &[&str]) -> Vec<String> {
        names.iter().map(|name| name.to_string()).collect()
    }

    #[test]
    fn a_section_keeps_its_content_only_when_its_key_is_true() {
        let text = "A{{#language}} lang{{/language}}{{^language}} none{{/language}}.";
        assert_eq!(render(text, &["language"]), "A lang.");
        assert_eq!(render(text, &[]), "A none.");
        assert_eq!(render(text, &["other"]), "A none.");
    }

    #[test]
    fn a_text_without_sections_is_borrowed_unchanged() {
        for text in [
            "",
            "plain",
            "Rewrite {{content}} in {{tone}}.",
            "{{#}} {{# key}} {{#a b}} {{/}} {{^}} {{#if erato_flag}}x{{/if erato_flag}} {{#unclosed",
            "{\"type\":\"object\",\"properties\":{\"a\":{\"type\":\"string\"}}}",
            "{{#ünicode}}",
        ] {
            let rendered = render_sections(text, &keys(&["key", "a"])).unwrap();
            assert!(matches!(rendered, Cow::Borrowed(_)), "{text}");
            assert_eq!(rendered, text);
            assert!(!has_sections(text), "{text}");
        }
    }

    #[test]
    fn sections_nest_and_close_innermost_first() {
        let text = "{{#a}}A{{#b}}B{{/b}}{{^b}}b{{/b}}{{/a}}{{^a}}-{{#b}}B{{/b}}{{/a}}";
        assert_eq!(render(text, &["a", "b"]), "AB");
        assert_eq!(render(text, &["a"]), "Ab");
        assert_eq!(render(text, &["b"]), "-B");
        assert_eq!(render(text, &[]), "-");
        assert_eq!(render("{{#a}}{{#a}}x{{/a}}{{/a}}", &["a"]), "x");
    }

    #[test]
    fn a_tag_right_after_a_brace_is_still_a_tag() {
        let text = r#"{"properties":{{{#language}}"language":{"type":"string"},{{/language}}"text":{"type":"string"}}}"#;
        assert_eq!(
            render(text, &["language"]),
            r#"{"properties":{"language":{"type":"string"},"text":{"type":"string"}}}"#
        );
        assert_eq!(
            render(text, &[]),
            r#"{"properties":{"text":{"type":"string"}}}"#
        );
    }

    #[test]
    fn malformed_sections_are_errors_that_name_the_line() {
        let unclosed = render_sections("a\n{{#x}}b", &keys(&[])).unwrap_err();
        assert!(
            unclosed.to_string().contains("'x' opened on line 2"),
            "{unclosed}"
        );
        let stray = render_sections("{{/x}}", &keys(&[])).unwrap_err();
        assert!(
            stray.to_string().contains("closes no open section"),
            "{stray}"
        );
        let crossed = render_sections("{{#a}}{{#b}}{{/a}}{{/b}}", &keys(&[])).unwrap_err();
        assert!(
            crossed.to_string().contains("closes the section of 'b'"),
            "{crossed}"
        );
        assert!(section_keys("{{#a}}").is_err());
        assert_eq!(
            section_keys("{{#a}}{{^b}}{{/b}}{{/a}}").unwrap(),
            BTreeSet::from(["a".to_string(), "b".to_string()])
        );
    }

    #[test]
    fn a_key_is_true_for_an_allowed_argument_with_a_value() {
        let allowed_args = allowed(&["language", "selection", "notes"]);
        let keys = SectionKeys::from_facet_args(
            &allowed_args,
            &args(&[("language", "de"), ("selection", ""), ("notes", " \n")]),
        );
        assert!(keys.contains("language"));
        assert!(!keys.contains("selection"), "an empty argument is false");
        assert!(
            !keys.contains("notes"),
            "a whitespace-only argument is false"
        );
        assert!(!keys.contains("absent"), "an argument not sent is false");
    }

    #[test]
    fn an_argument_the_facet_does_not_allow_decides_nothing() {
        let keys = SectionKeys::from_facet_args(
            &allowed(&["language"]),
            &args(&[("rogue", "1"), (PANE_FEATURES_ARG, "language,chart_old")]),
        );
        assert!(keys.is_empty(), "{keys:?}");
    }

    #[test]
    fn pane_features_tokens_are_true_keys() {
        let allowed_args = allowed(&["language", PANE_FEATURES_ARG]);
        let keys = SectionKeys::from_facet_args(
            &allowed_args,
            &args(&[(PANE_FEATURES_ARG, " chart_old,set_notes  hide_slides,\n,, ")]),
        );
        for key in ["chart_old", "set_notes", "hide_slides", PANE_FEATURES_ARG] {
            assert!(keys.contains(key), "{key}: {keys:?}");
        }
        assert!(!keys.contains("language"));
        assert!(!keys.contains(""));
        // Separators only: no feature, though the argument itself has a value.
        assert_eq!(
            SectionKeys::from_facet_args(&allowed_args, &args(&[(PANE_FEATURES_ARG, " , ")])),
            keys_of(&[PANE_FEATURES_ARG])
        );
        assert_eq!(
            SectionKeys::from_facet_args(&allowed_args, &args(&[(PANE_FEATURES_ARG, " ")])),
            SectionKeys::default()
        );
    }

    #[test]
    fn stored_keys_round_trip() {
        let keys = keys(&["b", "a"]);
        assert_eq!(keys.clone().into_names(), vec!["a", "b"]);
        assert_eq!(SectionKeys::from_names(keys.clone().into_names()), keys);
    }

    #[test]
    fn few_keys_are_checked_in_every_combination_many_in_the_corners() {
        let few: BTreeSet<String> = ["a", "b", "c"].iter().map(|k| k.to_string()).collect();
        let combinations = check_combinations(&few);
        assert_eq!(combinations.len(), 8);
        assert!(combinations.contains(&SectionKeys::default()));
        assert!(combinations.contains(&keys(&["a", "c"])));
        let many: BTreeSet<String> = (0..8).map(|index| format!("k{index}")).collect();
        let combinations = check_combinations(&many);
        assert_eq!(combinations.len(), 2 + 2 * 8);
        assert!(combinations.contains(&SectionKeys::default()));
        assert!(combinations.contains(&SectionKeys::from_names(many.iter().cloned())));
        assert!(combinations.contains(&keys(&["k3"])));
        assert_eq!(
            check_combinations(&BTreeSet::new()),
            vec![SectionKeys::default()]
        );
        assert_eq!(
            describe_combination(&few, &keys(&["a"])),
            "with a true and b, c false"
        );
    }
}
