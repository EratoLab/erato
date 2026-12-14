use base64::Engine;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::SystemTime;

const EXPLICIT_ID_FLAG: &str = "js-lingui-explicit-id";
const UNIT_SEPARATOR: char = '\u{1f}';

#[derive(Debug, erato_memory::HeapSize)]
pub struct TranslationPoCache {
    entries: Mutex<HashMap<PathBuf, CachedCatalog>>,
    fallback_locale: String,
}

#[derive(Debug, erato_memory::HeapSize)]
struct CachedCatalog {
    sources: CatalogSources,
    compiled: CompiledMessagesJson,
}

/// A compiled `messages.json` body with an ETag derived from its content.
#[derive(Clone, Debug, erato_memory::HeapSize)]
pub struct CompiledMessagesJson {
    pub body: Vec<u8>,
    pub etag: String,
}

impl CompiledMessagesJson {
    fn new(body: Vec<u8>) -> Self {
        Self {
            etag: crate::http_validators::content_etag(&Sha256::digest(&body)),
            body,
        }
    }
}

/// A cached catalog is reused only while its PO files still match these.
#[derive(Debug, PartialEq, Eq, erato_memory::HeapSize)]
struct CatalogSources {
    po: SourceStamp,
    fallback: Option<SourceStamp>,
}

#[derive(Debug, PartialEq, Eq, erato_memory::HeapSize)]
pub(crate) struct SourceStamp {
    modified: SystemTime,
    len: u64,
}

impl SourceStamp {
    pub(crate) fn read(path: &Path) -> io::Result<Self> {
        let metadata = fs::metadata(path)?;
        Ok(Self {
            modified: metadata.modified()?,
            len: metadata.len(),
        })
    }
}

impl TranslationPoCache {
    pub fn new(fallback_locale: impl Into<String>) -> Self {
        Self {
            entries: Mutex::new(HashMap::new()),
            fallback_locale: fallback_locale.into(),
        }
    }

    pub fn compile_messages_json(&self, po_path: &Path) -> io::Result<CompiledMessagesJson> {
        let po_path = po_path.canonicalize()?;
        let fallback_path = fallback_po_path(&po_path, &self.fallback_locale)
            .filter(|fallback_path| fallback_path != &po_path);
        // Stamped before reading: a write racing the read then leaves an
        // outdated stamp, which forces a recompile instead of a stale entry.
        let sources = CatalogSources {
            po: SourceStamp::read(&po_path)?,
            fallback: fallback_path
                .as_deref()
                .map(SourceStamp::read)
                .transpose()?,
        };
        if let Some(cached) = self
            .entries
            .lock()
            .expect("translation po cache should not be poisoned")
            .get(&po_path)
            .filter(|cached| cached.sources == sources)
            .map(|cached| cached.compiled.clone())
        {
            return Ok(cached);
        }

        let po_contents = fs::read_to_string(&po_path)?;
        let fallback_messages = fallback_path
            .map(|fallback_path| {
                fs::read_to_string(&fallback_path).and_then(|contents| {
                    compile_po_catalog_to_messages(&contents).map_err(|err| {
                        io::Error::new(
                            io::ErrorKind::InvalidData,
                            format!("failed to compile {}: {err}", fallback_path.display()),
                        )
                    })
                })
            })
            .transpose()?
            .unwrap_or_default();
        let mut messages = fallback_messages;
        messages.extend(compile_po_catalog_to_messages(&po_contents).map_err(|err| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("failed to compile {}: {err}", po_path.display()),
            )
        })?);
        let compiled = CompiledMessagesJson::new(
            serde_json::to_vec(&json!({ "messages": messages }))
                .map_err(|err| io::Error::new(io::ErrorKind::InvalidData, err))?,
        );

        self.entries
            .lock()
            .expect("translation po cache should not be poisoned")
            .insert(
                po_path,
                CachedCatalog {
                    sources,
                    compiled: compiled.clone(),
                },
            );
        Ok(compiled)
    }

    /// Compile an in-memory PO catalog. Runtime catalogs are loaded from the
    /// database rather than from the frontend bundle, so they cannot use the
    /// filesystem-backed cache above.
    pub fn compile_messages_json_from_contents(&self, po_contents: &str) -> io::Result<Vec<u8>> {
        let messages = compile_po_catalog_to_messages(po_contents).map_err(|error| {
            io::Error::new(
                io::ErrorKind::InvalidData,
                format!("failed to compile runtime translation catalog: {error}"),
            )
        })?;
        serde_json::to_vec(&json!({ "messages": messages }))
            .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))
    }
}

impl Default for TranslationPoCache {
    fn default() -> Self {
        Self::new("en")
    }
}

fn fallback_po_path(po_path: &Path, fallback_locale: &str) -> Option<PathBuf> {
    let locale_dir = po_path.parent()?;
    let locales_dir = locale_dir.parent()?;
    let fallback_path = locales_dir.join(fallback_locale).join("messages.po");
    fallback_path.is_file().then_some(fallback_path)
}

fn compile_po_catalog_to_messages(po_contents: &str) -> Result<Map<String, Value>, String> {
    let entries = parse_po_catalog(po_contents)?;
    let mut messages = Map::new();

    for entry in entries {
        if entry.msgid.is_empty() || entry.obsolete {
            continue;
        }

        let is_explicit_id = entry
            .extracted_comments
            .iter()
            .any(|comment| comment == EXPLICIT_ID_FLAG);
        let id = if is_explicit_id {
            entry.msgid.clone()
        } else {
            generate_message_id(&entry.msgid, entry.msgctxt.as_deref())
        };

        // For explicit IDs, the msgid is the stable translation key rather
        // than the source-language message. If the translation is empty,
        // including the entry would make Lingui render that key instead of
        // using the call site's fallback message.
        if is_explicit_id && entry.msgstr.is_empty() {
            continue;
        }

        let message = if entry.msgstr.is_empty() {
            entry.msgid.as_str()
        } else {
            entry.msgstr.as_str()
        };

        messages.insert(id, compile_message(message)?);
    }

    Ok(messages)
}

#[cfg(test)]
fn compile_po_catalog_to_json(po_contents: &str) -> Result<Vec<u8>, String> {
    let messages = compile_po_catalog_to_messages(po_contents)?;
    serde_json::to_vec(&json!({ "messages": messages })).map_err(|err| err.to_string())
}

fn generate_message_id(msg: &str, context: Option<&str>) -> String {
    let mut hasher = Sha256::new();
    hasher.update(msg.as_bytes());
    hasher.update(UNIT_SEPARATOR.to_string().as_bytes());
    hasher.update(context.unwrap_or_default().as_bytes());
    let hash = BASE64_STANDARD.encode(hasher.finalize());
    hash.chars().take(6).collect()
}

#[derive(Debug, Default)]
struct PoEntry {
    extracted_comments: Vec<String>,
    msgctxt: Option<String>,
    msgid: String,
    msgstr: String,
    obsolete: bool,
}

#[derive(Debug, Clone, Copy)]
enum PoField {
    Msgctxt,
    Msgid,
    Msgstr,
}

fn parse_po_catalog(contents: &str) -> Result<Vec<PoEntry>, String> {
    let mut entries = Vec::new();
    let mut current = PoEntry::default();
    let mut field = None;
    let mut has_message = false;

    for line in contents.lines() {
        let trimmed = line.trim_start();

        if trimmed.is_empty() {
            finish_po_entry(&mut entries, &mut current, &mut has_message);
            field = None;
            continue;
        }

        if let Some(comment) = trimmed.strip_prefix("#. ") {
            current.extracted_comments.push(comment.to_string());
            continue;
        }

        if trimmed.starts_with("#~") {
            current.obsolete = true;
            continue;
        }

        if trimmed.starts_with('#') {
            continue;
        }

        if let Some(value) = trimmed.strip_prefix("msgctxt") {
            current.msgctxt = Some(parse_po_quoted(value.trim())?);
            field = Some(PoField::Msgctxt);
            has_message = true;
            continue;
        }

        if let Some(value) = trimmed.strip_prefix("msgid") {
            if has_message {
                finish_po_entry(&mut entries, &mut current, &mut has_message);
            }
            current.msgid = parse_po_quoted(value.trim())?;
            field = Some(PoField::Msgid);
            has_message = true;
            continue;
        }

        if let Some(value) = trimmed
            .strip_prefix("msgstr[0]")
            .or_else(|| trimmed.strip_prefix("msgstr"))
        {
            current.msgstr = parse_po_quoted(value.trim())?;
            field = Some(PoField::Msgstr);
            has_message = true;
            continue;
        }

        if trimmed.starts_with('"') {
            let value = parse_po_quoted(trimmed)?;
            match field {
                Some(PoField::Msgctxt) => current
                    .msgctxt
                    .get_or_insert_with(String::new)
                    .push_str(&value),
                Some(PoField::Msgid) => current.msgid.push_str(&value),
                Some(PoField::Msgstr) => current.msgstr.push_str(&value),
                None => return Err(format!("unexpected PO string continuation: {trimmed}")),
            }
            continue;
        }
    }

    finish_po_entry(&mut entries, &mut current, &mut has_message);
    Ok(entries)
}

fn finish_po_entry(entries: &mut Vec<PoEntry>, current: &mut PoEntry, has_message: &mut bool) {
    if *has_message {
        entries.push(std::mem::take(current));
        *has_message = false;
    } else {
        current.extracted_comments.clear();
        current.obsolete = false;
    }
}

fn parse_po_quoted(input: &str) -> Result<String, String> {
    let input = input.trim();
    if !input.starts_with('"') {
        return Err(format!("expected quoted PO string, got: {input}"));
    }

    let mut output = String::new();
    let mut chars = input.chars().peekable();
    while let Some(ch) = chars.next() {
        if ch != '"' {
            if ch.is_whitespace() {
                continue;
            }
            return Err(format!("unexpected character before PO string: {ch}"));
        }

        loop {
            let Some(ch) = chars.next() else {
                return Err("unterminated PO string".to_string());
            };
            match ch {
                '"' => break,
                '\\' => {
                    let escaped = chars
                        .next()
                        .ok_or_else(|| "unterminated PO escape".to_string())?;
                    match escaped {
                        'n' => output.push('\n'),
                        'r' => output.push('\r'),
                        't' => output.push('\t'),
                        '"' => output.push('"'),
                        '\\' => output.push('\\'),
                        other => output.push(other),
                    }
                }
                other => output.push(other),
            }
        }
    }

    Ok(output)
}

fn compile_message(message: &str) -> Result<Value, String> {
    let mut parser = MessageParser::new(message);
    let tokens = parser.parse_tokens(None)?;
    Ok(Value::Array(tokens))
}

struct MessageParser<'a> {
    input: &'a str,
    pos: usize,
}

impl<'a> MessageParser<'a> {
    fn new(input: &'a str) -> Self {
        Self { input, pos: 0 }
    }

    fn parse_tokens(&mut self, end: Option<char>) -> Result<Vec<Value>, String> {
        let mut tokens = Vec::new();
        let mut text_start = self.pos;

        while let Some(ch) = self.peek_char() {
            if Some(ch) == end {
                break;
            }

            match ch {
                '{' => {
                    self.push_text(&mut tokens, text_start);
                    self.bump_char();
                    tokens.push(self.parse_placeholder()?);
                    text_start = self.pos;
                }
                '}' if end.is_none() => {
                    return Err("unexpected closing brace in message".to_string());
                }
                '#' => {
                    self.push_text(&mut tokens, text_start);
                    self.bump_char();
                    tokens.push(Value::String("#".to_string()));
                    text_start = self.pos;
                }
                _ => {
                    self.bump_char();
                }
            }
        }

        self.push_text(&mut tokens, text_start);
        Ok(tokens)
    }

    fn parse_placeholder(&mut self) -> Result<Value, String> {
        self.skip_whitespace();
        let arg = self.read_until(&[',', '}']).trim().to_string();
        if arg.is_empty() {
            return Err("empty ICU argument".to_string());
        }

        match self.peek_char() {
            Some('}') => {
                self.bump_char();
                Ok(json!([arg]))
            }
            Some(',') => {
                self.bump_char();
                self.skip_whitespace();
                let format = self.read_until(&[',', '}']).trim().to_string();
                match self.peek_char() {
                    Some('}') => {
                        self.bump_char();
                        Ok(json!([arg, format]))
                    }
                    Some(',') => {
                        self.bump_char();
                        if matches!(format.as_str(), "plural" | "select" | "selectordinal") {
                            self.parse_format_cases(arg, format)
                        } else {
                            let param = self.read_until(&['}']).trim().to_string();
                            self.expect_char('}')?;
                            Ok(json!([arg, format, param]))
                        }
                    }
                    _ => Err("unterminated ICU argument".to_string()),
                }
            }
            _ => Err("unterminated ICU argument".to_string()),
        }
    }

    fn parse_format_cases(&mut self, arg: String, format: String) -> Result<Value, String> {
        let mut cases = Map::new();

        loop {
            self.skip_whitespace();
            if self.peek_char() == Some('}') {
                self.bump_char();
                break;
            }

            if self.input[self.pos..].starts_with("offset:") {
                self.pos += "offset:".len();
                self.skip_whitespace();
                let offset = self.read_case_key();
                if !offset.is_empty() {
                    cases.insert(
                        "offset".to_string(),
                        json!(offset.parse::<i64>().unwrap_or(0)),
                    );
                }
                continue;
            }

            let raw_key = self.read_case_key();
            if raw_key.is_empty() {
                return Err("empty ICU case key".to_string());
            }
            let key = raw_key.strip_prefix('=').unwrap_or(&raw_key).to_string();
            self.skip_whitespace();
            self.expect_char('{')?;
            let tokens = self.parse_tokens(Some('}'))?;
            self.expect_char('}')?;
            cases.insert(key, Value::Array(tokens));
        }

        Ok(json!([arg, format, cases]))
    }

    fn read_case_key(&mut self) -> String {
        let start = self.pos;
        while let Some(ch) = self.peek_char() {
            if ch.is_whitespace() || ch == '{' || ch == '}' {
                break;
            }
            self.bump_char();
        }
        self.input[start..self.pos].to_string()
    }

    fn read_until(&mut self, chars: &[char]) -> &'a str {
        let start = self.pos;
        while let Some(ch) = self.peek_char() {
            if chars.contains(&ch) {
                break;
            }
            self.bump_char();
        }
        &self.input[start..self.pos]
    }

    fn push_text(&self, tokens: &mut Vec<Value>, start: usize) {
        if start < self.pos {
            tokens.push(Value::String(self.input[start..self.pos].to_string()));
        }
    }

    fn expect_char(&mut self, expected: char) -> Result<(), String> {
        match self.peek_char() {
            Some(ch) if ch == expected => {
                self.bump_char();
                Ok(())
            }
            Some(ch) => Err(format!("expected `{expected}`, got `{ch}`")),
            None => Err(format!("expected `{expected}`, got end of message")),
        }
    }

    fn skip_whitespace(&mut self) {
        while self.peek_char().is_some_and(char::is_whitespace) {
            self.bump_char();
        }
    }

    fn peek_char(&self) -> Option<char> {
        self.input[self.pos..].chars().next()
    }

    fn bump_char(&mut self) -> Option<char> {
        let ch = self.peek_char()?;
        self.pos += ch.len_utf8();
        Some(ch)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_lingui_message_ids() {
        assert_eq!(
            generate_message_id("Shared Chat - {effectiveSharedChatTitle}", None),
            "gNNfb4"
        );
    }

    #[test]
    fn compiles_variable_messages() {
        assert_eq!(
            compile_message("Audio file: {filename} · Status: {status}").unwrap(),
            json!(["Audio file: ", ["filename"], " · Status: ", ["status"]])
        );
    }

    #[test]
    fn compiles_plural_messages() {
        assert_eq!(
            compile_message("{0, plural, =0 {No files} one {# file} other {# files}}").unwrap(),
            json!([[
                "0",
                "plural",
                {
                    "0": ["No files"],
                    "one": ["#", " file"],
                    "other": ["#", " files"]
                }
            ]])
        );
    }

    #[test]
    fn compiles_po_catalog_to_lingui_json() {
        let po = r#"
#. js-lingui-explicit-id
msgid "about.title"
msgstr "About"

#. js-lingui-explicit-id
msgid "navigation.page.new_chat"
msgstr ""

#: src/pages/SharedChatPage.tsx
msgid "Shared Chat - {effectiveSharedChatTitle}"
msgstr ""
"#;
        let compiled = compile_po_catalog_to_json(po).unwrap();
        let value: Value = serde_json::from_slice(&compiled).unwrap();
        assert_eq!(value["messages"]["about.title"], json!(["About"]));
        assert!(value["messages"].get("navigation.page.new_chat").is_none());
        assert_eq!(
            value["messages"]["gNNfb4"],
            json!(["Shared Chat - ", ["effectiveSharedChatTitle"]])
        );
    }

    #[test]
    fn compiles_current_frontend_catalog_examples() {
        let compiled = compile_po_catalog_to_json(include_str!(
            "../../../frontend/src/locales/de/messages.po"
        ))
        .unwrap();
        let value: Value = serde_json::from_slice(&compiled).unwrap();

        assert_eq!(value["messages"]["about.title"], json!(["Über uns"]));
        // The German catalog translates every message the frontend uses (its coverage test);
        // an empty msgstr staying out of the compiled catalog is the synthetic catalog's case.
        assert_eq!(
            value["messages"]["navigation.page.new_chat"],
            json!(["Neuer Chat"])
        );
        assert_eq!(
            value["messages"]["5FapVx"],
            json!(["Abtastrate: ", ["sampleRate"], " Hz"])
        );
        assert_eq!(
            value["messages"]["chat.history.files.count"],
            json!([[
                "count",
                "plural",
                {
                    "0": ["Keine Dateien"],
                    "one": ["#", " Datei"],
                    "other": ["#", " Dateien"]
                }
            ]])
        );
    }

    #[test]
    fn jit_catalog_includes_default_locale_messages_for_missing_translations() {
        let tempdir = tempfile::tempdir().unwrap();
        let locales_dir = tempdir.path().join("locales");
        let en_dir = locales_dir.join("en");
        let de_dir = locales_dir.join("de");
        std::fs::create_dir_all(&en_dir).unwrap();
        std::fs::create_dir_all(&de_dir).unwrap();

        std::fs::write(
            en_dir.join("messages.po"),
            r#"
#. js-lingui-explicit-id
msgid "navigation.page.new_chat"
msgstr "New chat"

#. js-lingui-explicit-id
msgid "common.cancel"
msgstr "Cancel"

#. js-lingui-explicit-id
msgid "common.close"
msgstr "Close"
"#,
        )
        .unwrap();
        let de_path = de_dir.join("messages.po");
        std::fs::write(
            &de_path,
            r#"
#. js-lingui-explicit-id
msgid "navigation.page.new_chat"
msgstr ""

#. js-lingui-explicit-id
msgid "common.cancel"
msgstr "Abbrechen"
"#,
        )
        .unwrap();

        let compiled = TranslationPoCache::new("en")
            .compile_messages_json(&de_path)
            .unwrap();
        let value: Value = serde_json::from_slice(&compiled.body).unwrap();

        assert_eq!(
            value["messages"]["navigation.page.new_chat"],
            json!(["New chat"])
        );
        assert_eq!(value["messages"]["common.cancel"], json!(["Abbrechen"]));
        assert_eq!(value["messages"]["common.close"], json!(["Close"]));
    }

    #[test]
    fn jit_catalog_recompiles_when_po_sources_change() {
        fn write_po(path: &Path, contents: &str, modified: SystemTime) {
            std::fs::write(path, contents).unwrap();
            std::fs::File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_modified(modified)
                .unwrap();
        }

        let tempdir = tempfile::tempdir().unwrap();
        let en_dir = tempdir.path().join("locales/en");
        let de_dir = tempdir.path().join("locales/de");
        std::fs::create_dir_all(&en_dir).unwrap();
        std::fs::create_dir_all(&de_dir).unwrap();
        let en_path = en_dir.join("messages.po");
        let de_path = de_dir.join("messages.po");
        let initial = SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        let changed = initial + std::time::Duration::from_secs(10);

        let en_contents = r#"
#. js-lingui-explicit-id
msgid "common.close"
msgstr "Close"
"#;
        write_po(&en_path, en_contents, initial);
        write_po(
            &de_path,
            r#"
#. js-lingui-explicit-id
msgid "common.cancel"
msgstr "Abbrechen"
"#,
            initial,
        );

        let cache = TranslationPoCache::new("en");
        let compile = |path: &Path| -> Value {
            serde_json::from_slice(&cache.compile_messages_json(path).unwrap().body).unwrap()
        };
        let value = compile(&de_path);
        assert_eq!(value["messages"]["common.cancel"], json!(["Abbrechen"]));
        assert_eq!(value["messages"]["common.close"], json!(["Close"]));

        // Same size and mtime: the cached catalog is served without rereading.
        write_po(
            &de_path,
            r#"
#. js-lingui-explicit-id
msgid "common.cancel"
msgstr "Abbrechxn"
"#,
            initial,
        );
        assert_eq!(compile(&de_path), value);

        write_po(
            &de_path,
            r#"
#. js-lingui-explicit-id
msgid "common.cancel"
msgstr "Abbrechen"

#. js-lingui-explicit-id
msgid "messageList.scrollToBottom.newMessageCount"
msgstr "{count} neue Nachrichten"
"#,
            changed,
        );
        let value = compile(&de_path);
        assert_eq!(
            value["messages"]["messageList.scrollToBottom.newMessageCount"],
            json!([["count"], " neue Nachrichten"])
        );

        write_po(
            &en_path,
            &format!(
                "{en_contents}\n#. js-lingui-explicit-id\nmsgid \"common.save\"\nmsgstr \"Save\"\n"
            ),
            changed,
        );
        let value = compile(&de_path);
        assert_eq!(value["messages"]["common.save"], json!(["Save"]));
        assert_eq!(value["messages"]["common.cancel"], json!(["Abbrechen"]));
    }

    #[test]
    fn compiles_runtime_catalog_from_memory_without_fallback_messages() {
        let compiled = TranslationPoCache::default()
            .compile_messages_json_from_contents(
                r#"
#. js-lingui-explicit-id
msgid "common.cancel"
msgstr "Abbrechen"
"#,
            )
            .unwrap();
        let value: Value = serde_json::from_slice(&compiled).unwrap();

        assert_eq!(value["messages"]["common.cancel"], json!(["Abbrechen"]));
        assert_eq!(value["messages"].as_object().unwrap().len(), 1);
    }
}
