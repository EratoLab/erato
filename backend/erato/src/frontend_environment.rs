//! Inlined version of the frontend-environment crate (to simplify dependency version alignment)
pub use self::axum::frontend_files_service;
#[cfg(test)]
use self::axum::serve_files_with_script;
use crate::config::{AppConfig, MsOfficeAddinWordApplyPolicy, VoiceSwitches};
use crate::distribution::Distribution;
use crate::distribution::component_kits::ComponentKit;
use crate::distribution::frontend_bundles::{
    FingerprintedFiles, FrontendRewrite, MAIN_FRONTEND_MOUNT_PATH, OFFICE_ADDIN_LEGACY_MOUNT_PATH,
    OFFICE_ADDIN_MOUNT_PATH,
};
use crate::distribution::translations::TranslationCatalogs;
use crate::models::chat::ChatCreatedVia;
use ::axum::http::HeaderValue;
use lol_html::html_content::ContentType;
use lol_html::{HtmlRewriter, Settings, element};
use ordered_multimap::ListOrderedMultimap;
use serde_json::Value;
use std::fmt::Write;
use std::io;

// Default maximum body limit in bytes (50MB) - must match DEFAULT_MAX_BODY_LIMIT_BYTES in server/api/v1beta/mod.rs
const DEFAULT_MAX_BODY_LIMIT_BYTES: u64 = 50 * 1024 * 1024;
/// Where the add-in build puts the vendored Office.js runtime (office-addin/vite.config.ts).
const OFFICE_JS_RUNTIME_DIR: &str = "office-js/";

// The following keys are aligned with the `env.ts` of the frontend.
// If you change the keys, you must also update them in the frontend.
const FRONTEND_ENV_KEY_API_ROOT_URL: &str = "API_ROOT_URL";
const FRONTEND_ENV_KEY_FRONTEND_PLATFORM: &str = "FRONTEND_PLATFORM";
const FRONTEND_ENV_KEY_FRONTEND_PUBLIC_BASE_PATH: &str = "FRONTEND_PUBLIC_BASE_PATH";
const FRONTEND_ENV_KEY_COMMON_PUBLIC_BASE_PATH: &str = "COMMON_PUBLIC_BASE_PATH";
const FRONTEND_ENV_KEY_THEME_CUSTOMER_NAME: &str = "THEME_CUSTOMER_NAME";
const FRONTEND_ENV_KEY_FAVICON_PATH: &str = "FAVICON_PATH";
const FRONTEND_ENV_KEY_MESSAGE_EDITING_ENABLED: &str = "MESSAGE_EDITING_ENABLED";
const FRONTEND_ENV_KEY_MESSAGE_REGENERATION_ENABLED: &str = "MESSAGE_REGENERATION_ENABLED";
const FRONTEND_ENV_KEY_CHAT_HISTORY_FILTERS_ENABLED: &str = "CHAT_HISTORY_FILTERS_ENABLED";
const FRONTEND_ENV_KEY_DISABLE_UPLOAD: &str = "DISABLE_UPLOAD";
const FRONTEND_ENV_KEY_MAX_FILES_PER_MESSAGE: &str = "MAX_FILES_PER_MESSAGE";
const FRONTEND_ENV_KEY_DISABLE_CHAT_INPUT_AUTOFOCUS: &str = "DISABLE_CHAT_INPUT_AUTOFOCUS";
const FRONTEND_ENV_KEY_KEEP_TOOLS_DROPDOWN_OPEN: &str = "KEEP_TOOLS_DROPDOWN_OPEN";
const FRONTEND_ENV_KEY_SHARING_USER_DISPLAY_MODE: &str = "SHARING_USER_DISPLAY_MODE";
const FRONTEND_ENV_KEY_ASSISTANT_GROUP_SHARING_NOTICE: &str = "ASSISTANT_GROUP_SHARING_NOTICE";
const FRONTEND_ENV_KEY_SHOW_USAGE_ADVISORY: &str = "SHOW_USAGE_ADVISORY";
const FRONTEND_ENV_KEY_CITATION_STYLE: &str = "CITATION_STYLE";
const FRONTEND_ENV_KEY_CHAT_INPUT_EMPTY_STATE_LAYOUT: &str = "CHAT_INPUT_EMPTY_STATE_LAYOUT";
const FRONTEND_ENV_KEY_DISABLE_LOGOUT: &str = "DISABLE_LOGOUT";
const FRONTEND_ENV_KEY_ASSISTANTS_ENABLED: &str = "ASSISTANTS_ENABLED";
const FRONTEND_ENV_KEY_ASSISTANTS_ENABLE_EDIT_SHARING: &str = "ASSISTANTS_ENABLE_EDIT_SHARING";
const FRONTEND_ENV_KEY_ASSISTANTS_ENABLE_DIRECT_ORGANIZATION_SHARING: &str =
    "ASSISTANTS_ENABLE_DIRECT_ORGANIZATION_SHARING";
const FRONTEND_ENV_KEY_ASSISTANTS_SHOW_RECENT_ITEMS: &str = "ASSISTANTS_SHOW_RECENT_ITEMS";
const FRONTEND_ENV_KEY_ASSISTANTS_SHOW_RECENT_ITEMS_COLLAPSIBLE: &str =
    "ASSISTANTS_SHOW_RECENT_ITEMS_COLLAPSIBLE";
const FRONTEND_ENV_KEY_ASSISTANTS_CONTEXT_WARNING_THRESHOLD: &str =
    "ASSISTANTS_CONTEXT_WARNING_THRESHOLD";
const FRONTEND_ENV_KEY_ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD: &str =
    "ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD";
const FRONTEND_ENV_KEY_ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH: &str =
    "ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH";
const FRONTEND_ENV_KEY_ASSISTANTS_MAX_FILES: &str = "ASSISTANTS_MAX_FILES";
const FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_ENABLED: &str = "ASSISTANTS_DELEGATION_ENABLED";
const FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_DEDICATED_PICKER: &str =
    "ASSISTANTS_DELEGATION_DEDICATED_PICKER";
const FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND: &str =
    "ASSISTANTS_DELEGATION_ALLOW_BACKGROUND";
const FRONTEND_ENV_KEY_DELEGATION_TASKS_ENABLED: &str = "DELEGATION_TASKS_ENABLED";
const FRONTEND_ENV_KEY_DELEGATION_TASKS_ALLOW_ASYNC: &str = "DELEGATION_TASKS_ALLOW_ASYNC";
const FRONTEND_ENV_KEY_STARTER_PROMPTS_ENABLED: &str = "STARTER_PROMPTS_ENABLED";
const FRONTEND_ENV_KEY_SCHEDULED_ENABLED: &str = "SCHEDULED_ENABLED";
const FRONTEND_ENV_KEY_TEAMS_APP_NAME: &str = "TEAMS_APP_NAME";
const FRONTEND_ENV_KEY_PROMPT_OPTIMIZER_ENABLED: &str = "PROMPT_OPTIMIZER_ENABLED";
const FRONTEND_ENV_KEY_MESSAGE_TEXT_QUOTE_ENABLED: &str = "MESSAGE_TEXT_QUOTE_ENABLED";
const FRONTEND_ENV_KEY_MESSAGE_TEXT_EXPLAIN_ENABLED: &str = "MESSAGE_TEXT_EXPLAIN_ENABLED";
const FRONTEND_ENV_KEY_USER_PREFERENCES_ENABLED: &str = "USER_PREFERENCES_ENABLED";
const FRONTEND_ENV_KEY_DISCLAIMERS_TAB_ENABLED: &str = "DISCLAIMERS_TAB_ENABLED";
const FRONTEND_ENV_KEY_BUDGET_TAB_ENABLED: &str = "BUDGET_TAB_ENABLED";
const FRONTEND_ENV_KEY_USER_PREFERENCES_DATA_TAB_ENABLED: &str =
    "USER_PREFERENCES_DATA_TAB_ENABLED";
const FRONTEND_ENV_KEY_MCP_SERVERS_TAB_ENABLED: &str = "MCP_SERVERS_TAB_ENABLED";
const FRONTEND_ENV_KEY_MCP_SERVERS_IN_CHAT_INPUT_ENABLED: &str =
    "MCP_SERVERS_IN_CHAT_INPUT_ENABLED";
const FRONTEND_ENV_KEY_MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED: &str =
    "MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED";
const FRONTEND_ENV_KEY_SHAREPOINT_ENABLED: &str = "SHAREPOINT_ENABLED";
const FRONTEND_ENV_KEY_SHAREPOINT_FILE_SEARCH_ENABLED: &str = "SHAREPOINT_FILE_SEARCH_ENABLED";
const FRONTEND_ENV_KEY_SHAREPOINT_SHOW_DISCLAIMER: &str = "SHAREPOINT_SHOW_DISCLAIMER";
const FRONTEND_ENV_KEY_CHAT_SHARING_ENABLED: &str = "CHAT_SHARING_ENABLED";
const FRONTEND_ENV_KEY_MESSAGE_FEEDBACK_ENABLED: &str = "MESSAGE_FEEDBACK_ENABLED";
const FRONTEND_ENV_KEY_MESSAGE_FEEDBACK_COMMENTS_ENABLED: &str =
    "MESSAGE_FEEDBACK_COMMENTS_ENABLED";
const FRONTEND_ENV_KEY_MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS: &str =
    "MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS";
const FRONTEND_ENV_KEY_SHOW_VERBOSE_ASSISTANT_ERRORS: &str = "SHOW_VERBOSE_ASSISTANT_ERRORS";
const FRONTEND_ENV_KEY_SHOW_COPY_ERROR_REPORT: &str = "SHOW_COPY_ERROR_REPORT";
const FRONTEND_ENV_KEY_ERROR_REPORT_TEMPLATE: &str = "ERROR_REPORT_TEMPLATE";
const FRONTEND_ENV_KEY_ERROR_REPORT_ENVIRONMENT: &str = "ERROR_REPORT_ENVIRONMENT";
const FRONTEND_ENV_KEY_MAX_UPLOAD_SIZE_BYTES: &str = "MAX_UPLOAD_SIZE_BYTES";
const FRONTEND_ENV_KEY_AUDIO_TRANSCRIPTION_ENABLED: &str = "AUDIO_TRANSCRIPTION_ENABLED";
const FRONTEND_ENV_KEY_AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS: &str =
    "AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS";
const FRONTEND_ENV_KEY_AUDIO_DICTATION_ENABLED: &str = "AUDIO_DICTATION_ENABLED";
const FRONTEND_ENV_KEY_AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS: &str =
    "AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_ENABLED: &str = "AUDIO_CONVERSATIONAL_ENABLED";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS: &str =
    "AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS: &str =
    "AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS: &str =
    "AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_MIN_SPEECH_MS: &str =
    "AUDIO_CONVERSATIONAL_MIN_SPEECH_MS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS: &str =
    "AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS: &str =
    "AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS: &str =
    "AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATION_WORDS: &str =
    "AUDIO_CONVERSATIONAL_HESITATION_WORDS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATIONS: &str = "AUDIO_CONVERSATIONAL_HESITATIONS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_LISTENING_WORDS: &str =
    "AUDIO_CONVERSATIONAL_LISTENING_WORDS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_STOP_WORDS: &str = "AUDIO_CONVERSATIONAL_STOP_WORDS";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE: &str =
    "AUDIO_CONVERSATIONAL_TALK_OVER_VOICE";
const FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS: &str =
    "AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS";
const FRONTEND_ENV_KEY_SIDEBAR_COLLAPSED_MODE: &str = "SIDEBAR_COLLAPSED_MODE";
const FRONTEND_ENV_KEY_SIDEBAR_LOGO_PATH: &str = "SIDEBAR_LOGO_PATH";
const FRONTEND_ENV_KEY_SIDEBAR_LOGO_DARK_PATH: &str = "SIDEBAR_LOGO_DARK_PATH";
const FRONTEND_ENV_KEY_SIDEBAR_CHAT_HISTORY_SHOW_METADATA: &str =
    "SIDEBAR_CHAT_HISTORY_SHOW_METADATA";
const FRONTEND_ENV_KEY_PINNED_CHATS_ENABLED: &str = "PINNED_CHATS_ENABLED";
const FRONTEND_ENV_KEY_PINNED_CHATS_LIMIT: &str = "PINNED_CHATS_LIMIT";
const FRONTEND_ENV_KEY_CHAT_CREATED_VIA_SOURCES: &str = "CHAT_CREATED_VIA_SOURCES";
const FRONTEND_ENV_KEY_CLIENT_TOOL_NAMESPACES: &str = "CLIENT_TOOL_NAMESPACES";
const FRONTEND_ENV_KEY_MSAL_CLIENT_ID: &str = "MSAL_CLIENT_ID";
const FRONTEND_ENV_KEY_MSAL_AUTHORITY: &str = "MSAL_AUTHORITY";
const FRONTEND_ENV_KEY_MASK_REASONING_TRACE_TEXT: &str = "MASK_REASONING_TRACE_TEXT";
const FRONTEND_ENV_KEY_DESKTOP_SIDECAR_SHOW_SETTINGS_TAB: &str =
    "DESKTOP_SIDECAR_SHOW_SETTINGS_TAB";
const FRONTEND_ENV_KEY_MS_OFFICE_ADDIN_DEFAULT_SETTINGS: &str = "MS_OFFICE_ADDIN_DEFAULT_SETTINGS";
// Frontend bundles built before ERMAIN-460 used this stable runtime path.
const LEGACY_COMPONENT_KIT_REACT_RUNTIME_SCRIPT_PATH: &str =
    "/public/common/assets/component-kit-react-runtime.js";
const COMPONENT_KIT_REACT_RUNTIME_SCRIPT_PATH_PREFIX: &str =
    "/public/common/assets/component-kit-react-runtime-";
const OUTLOOK_OFFICE_FRAME_ANCESTORS: &[&str] = &[
    "https://outlook.office.com",
    "https://outlook.cloud.microsoft",
];
/// Hosts that frame the Teams personal tab, per the Microsoft tab requirements
/// table. `*.cloud.microsoft` is additive to the legacy origins, not a replacement.
const TEAMS_M365_FRAME_ANCESTORS: &[&str] = &[
    "https://teams.microsoft.com",
    "https://*.teams.microsoft.com",
    "https://*.microsoft365.com",
    "https://*.office.com",
    "https://*.cloud.microsoft",
    // Outlook web also serves the tab from office365.com, which no wildcard above matches.
    "https://outlook.office365.com",
    "https://outlook-sdf.office365.com",
];
/// CSP requires every ancestor to match, including the Word web frame and SharePoint host.
/// Deployments can extend this set through frontend.extra_frame_ancestors.
const WORD_OFFICE_FRAME_ANCESTORS: &[&str] =
    &["https://*.officeapps.live.com", "https://*.sharepoint.com"];

#[derive(Debug, Clone, Default)]
/// Map of values that will be provided as environment-variable-like global variables to the frontend.
///
/// Values can be injected from AppConfig.frontend.additional_environment, and can be strings or maps (string key, string value).
/// The values are only ordered, so that we have control over whether our keys or the user-provided keys have priority.
/// The values provided by users are not guaranteed to be in the order provided in the config file.
pub struct FrontedEnvironment {
    pub additional_environment: ListOrderedMultimap<String, Value>,
    /// Generated icon files no source can supply; the page does not link them.
    pub missing_icons: Vec<&'static str>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum FrontendKind {
    Web,
    OfficeAddin,
}

#[derive(Debug, Clone, erato_memory::HeapSize)]
pub struct ServedFrontend {
    pub bundle_path: String,
    pub environment: FrontedEnvironment,
    pub mount_path: String,
    pub enabled: bool,
    pub fallback_to_404: bool,
    pub inject_environment: bool,
    pub component_kits: Vec<ComponentKit>,
    pub rewrites: Vec<FrontendRewrite>,
    pub content_security_policy: Option<HeaderValue>,
    /// Pre-serialized import map injected as the first `<head>` child so
    /// component kits resolve shared bare specifiers to app-bundle chunks.
    /// Set for host frontends that expose component-kit shared modules.
    pub import_map_json: Option<String>,
    pub fingerprinted_files: FingerprintedFiles,
}

#[derive(Debug, erato_memory::HeapSize)]
pub struct FrontendRegistry {
    frontends: Vec<ServedFrontend>,
    configured_voices: ConfiguredVoices,
    branding: crate::distribution::branding::BrandingAssets,
    #[heap_size(opaque)]
    assets: crate::frontend_assets::FrontendAssets,
    #[heap_size(skip)]
    file_etags: crate::frontend_static_files::FileEtags,
}

impl FrontendRegistry {
    fn resolve(&self, request_path: &str) -> Option<&ServedFrontend> {
        if let Some(frontend) = self
            .frontends
            .iter()
            .filter(|frontend| frontend.mount_path != "/")
            .find(|frontend| matches_mount_path(request_path, &frontend.mount_path))
        {
            return frontend.enabled.then_some(frontend);
        }

        self.frontends
            .iter()
            .find(|frontend| frontend.mount_path == "/" && frontend.enabled)
    }

    fn missing_icons(&self, base: &str, now: tokio::time::Instant) -> Vec<&'static str> {
        ["favicon.ico", "favicon.svg", "apple-touch-icon.png"]
            .into_iter()
            .filter(|name| {
                let url = format!("{base}/{name}");
                let variant = crate::favicon::Variant::from_filename(name);
                let asset = self.assets.load(&url, variant, now, || {
                    let candidates = self.branding.served_candidates(&url).transpose()?;
                    Ok((candidates.unwrap_or_default(), true))
                });
                !matches!(asset, Ok(Some(_)))
            })
            .collect()
    }

    /// `THEME_START_COLORS` and `THEME_START_CONFIG` for the web page, from
    /// its `theme.json` walk as this server answers each location (shape:
    /// `ThemeStartConfig` in env.ts). Neither, so the page fetches, when the
    /// walk reaches a location this server does not serve, or the file found
    /// is not UTF-8 JSON; no config when it is over `START_THEME_MAX_BYTES`.
    fn start_theme(&self, now: tokio::time::Instant) -> Vec<(&'static str, Value)> {
        let Some(paths) = self.branding.web_theme_json_candidates() else {
            return Vec::new();
        };
        let mut absent = Vec::new();
        for path in paths {
            let Some(candidates) = self.branding.served_candidates(&path) else {
                return Vec::new();
            };
            match self
                .assets
                .load(&path, None, now, || Ok((candidates?, true)))
            {
                Ok(Some(asset)) => {
                    let Ok(text) = std::str::from_utf8(&asset.bytes) else {
                        return Vec::new();
                    };
                    // `Response.json()` skips a byte order mark; `JSON.parse` does not.
                    let text = text.strip_prefix('\u{feff}').unwrap_or(text);
                    let Ok(theme) = serde_json::from_str::<Value>(text) else {
                        return Vec::new();
                    };
                    let mut entries = Vec::new();
                    if let Some(colors) = crate::distribution::branding::page_colors(&theme) {
                        entries.push(("THEME_START_COLORS", Value::Object(colors)));
                    }
                    if asset.bytes.len() <= START_THEME_MAX_BYTES {
                        entries.push((
                            "THEME_START_CONFIG",
                            serde_json::json!({ "absent": absent, "path": path, "json": text }),
                        ));
                    }
                    return entries;
                }
                Err(error) if is_not_found(&error) => absent.push(path),
                _ => return Vec::new(),
            }
        }
        vec![(
            "THEME_START_CONFIG",
            serde_json::json!({ "absent": absent, "path": null }),
        )]
    }
}

/// The error the file route answers with 404.
fn is_not_found(error: &eyre::Report) -> bool {
    error
        .downcast_ref::<io::Error>()
        .is_some_and(|err| err.kind() == io::ErrorKind::NotFound)
}

/// A larger `theme.json` (embedded images) stays a request of its own rather
/// than weigh on every page; themes are about 8 KB.
const START_THEME_MAX_BYTES: usize = 64 * 1024;

/// `voice_command_words` are the lists built at startup, whose checked
/// confirmation phrases the web app shows.
pub fn build_frontend_registry(
    config: &AppConfig,
    distribution: &Distribution,
    voice_command_words: &crate::services::approval_voice_commands::CommandWordsByLanguage,
) -> FrontendRegistry {
    let phrases = approval_voice_phrases(config, voice_command_words);
    let stop_words = stop_words(voice_command_words);
    let build_frontend_environment = |config: &AppConfig, kind: FrontendKind| {
        build_frontend_environment_with(config, kind, phrases.as_ref(), &stop_words)
    };
    let component_kits = distribution.component_kits.kits().to_vec();
    let content_security_policy = build_content_security_policy(config);
    let bundles = &distribution.frontend_bundles;
    let addin_import_map_json = bundles
        .office_addin
        .import_map_json()
        .map(ToOwned::to_owned);
    // The production bundle's module scripts always use Vite's canonical
    // `/public/platform-office-addin` base, even when the HTML document itself
    // is served from the legacy `/office-addin` route. Keep the import-map URLs
    // canonical as well: ESM module identity is URL-based, so prefixing these
    // entries with the legacy route would create second React/Lingui instances.
    let addin_legacy_import_map_json = addin_import_map_json.clone();
    let mut frontends = vec![ServedFrontend {
        bundle_path: bundles.office_addin.root().to_string_lossy().into_owned(),
        environment: build_frontend_environment(config, FrontendKind::OfficeAddin),
        mount_path: OFFICE_ADDIN_MOUNT_PATH.to_string(),
        enabled: bundles.office_addin.enabled(),
        fallback_to_404: true,
        inject_environment: true,
        component_kits: component_kits.clone(),
        rewrites: bundles.office_addin.rewrites().to_vec(),
        content_security_policy: content_security_policy.clone(),
        import_map_json: addin_import_map_json,
        fingerprinted_files: bundles.office_addin.fingerprinted_files().clone(),
    }];

    if bundles.office_addin.serve_legacy_path() {
        frontends.push(ServedFrontend {
            bundle_path: bundles.office_addin.root().to_string_lossy().into_owned(),
            environment: build_frontend_environment(config, FrontendKind::OfficeAddin),
            mount_path: OFFICE_ADDIN_LEGACY_MOUNT_PATH.to_string(),
            enabled: bundles.office_addin.enabled(),
            fallback_to_404: true,
            inject_environment: true,
            component_kits: component_kits.clone(),
            rewrites: bundles.office_addin.rewrites().to_vec(),
            content_security_policy: content_security_policy.clone(),
            import_map_json: addin_legacy_import_map_json,
            fingerprinted_files: bundles.office_addin.fingerprinted_files().clone(),
        });
    }

    frontends.push(ServedFrontend {
        bundle_path: bundles.main.root().to_string_lossy().into_owned(),
        environment: build_frontend_environment(config, FrontendKind::Web),
        mount_path: MAIN_FRONTEND_MOUNT_PATH.to_string(),
        enabled: true,
        fallback_to_404: true,
        inject_environment: true,
        component_kits: component_kits.clone(),
        rewrites: bundles.main.rewrites().to_vec(),
        content_security_policy: content_security_policy.clone(),
        import_map_json: bundles.main.import_map_json().map(ToOwned::to_owned),
        fingerprinted_files: bundles.main.fingerprinted_files().clone(),
    });

    for component_kit in component_kits {
        frontends.push(ServedFrontend {
            bundle_path: component_kit.root.to_string_lossy().into_owned(),
            environment: FrontedEnvironment::default(),
            mount_path: component_kit.mount_path,
            enabled: true,
            fallback_to_404: false,
            inject_environment: false,
            component_kits: Vec::new(),
            rewrites: Vec::new(),
            content_security_policy: content_security_policy.clone(),
            import_map_json: None,
            // Kits can change without a server update; none of their files
            // count as fingerprinted.
            fingerprinted_files: FingerprintedFiles::default(),
        });
    }

    FrontendRegistry {
        frontends,
        configured_voices: ConfiguredVoices::of(config),
        branding: distribution.branding.clone(),
        assets: crate::frontend_assets::FrontendAssets::new(
            config.frontend.asset_revalidation_interval_seconds,
        ),
        file_etags: crate::frontend_static_files::FileEtags::default(),
    }
}

fn build_content_security_policy(config: &AppConfig) -> Option<HeaderValue> {
    if config.frontend.allow_any_frame_ancestor {
        return None;
    }

    let mut frame_ancestors = vec!["'self'".to_string()];
    if config.integrations.ms_office.addin.enabled {
        frame_ancestors.extend(
            OUTLOOK_OFFICE_FRAME_ANCESTORS
                .iter()
                .chain(TEAMS_M365_FRAME_ANCESTORS.iter())
                .chain(WORD_OFFICE_FRAME_ANCESTORS.iter())
                .map(ToString::to_string),
        );
    }
    frame_ancestors.extend(
        config
            .frontend
            .extra_frame_ancestors
            .iter()
            .map(|ancestor| ancestor.trim())
            .filter(|ancestor| !ancestor.is_empty())
            .map(ToOwned::to_owned),
    );

    let content_security_policy = format!("frame-ancestors {}", frame_ancestors.join(" "));
    Some(
        HeaderValue::from_str(&content_security_policy)
            .expect("generated Content-Security-Policy header should be valid"),
    )
}

/// Whether a voice is configured for conversational mode and for read
/// aloud, so a feature switched on while Erato runs speaks only with one.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, erato_memory::HeapSize)]
pub struct ConfiguredVoices {
    conversational: bool,
    read_aloud: bool,
}

impl ConfiguredVoices {
    fn of(config: &AppConfig) -> Self {
        let voice = |id: &Option<String>| config.speech_provider(id.as_deref()).is_some();
        Self {
            conversational: voice(&config.audio_conversational.speech_provider),
            read_aloud: voice(&config.audio_read_aloud.speech_provider),
        }
    }
}

/// The page's voice switches. Injected per request from the live switches,
/// so the admin panel switches a voice feature without a restart.
fn voice_switch_environment(
    voices: ConfiguredVoices,
    switches: VoiceSwitches,
) -> [(&'static str, Value); 5] {
    [
        (
            FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_ENABLED,
            Value::Bool(switches.conversational),
        ),
        (
            "SPEECH_ENABLED",
            Value::Bool(switches.conversational && voices.conversational),
        ),
        (
            "APPROVAL_VOICE_COMMANDS_ENABLED",
            Value::Bool(switches.voice_commands),
        ),
        (
            "APPROVAL_VOICE_DECISIONS_ENABLED",
            Value::Bool(switches.voice_decisions),
        ),
        (
            "READ_ALOUD_ENABLED",
            Value::Bool(switches.read_aloud && voices.read_aloud),
        ),
    ]
}

/// Which optional translation files exist, so the page asks for nothing that
/// would answer "not found". Read per request: theme files and translation
/// overrides change without a restart.
fn start_environment(
    branding: &crate::distribution::branding::BrandingAssets,
    override_locales: Vec<&str>,
) -> Vec<(&'static str, Value)> {
    let mut entries = vec![(
        "TRANSLATION_OVERRIDE_LOCALES",
        Value::from(override_locales),
    )];
    if let Some(locales) = branding.theme_translation_locales() {
        entries.push(("THEME_TRANSLATION_LOCALES", Value::from(locales)));
    }
    entries
}

/// The confirmation phrase each language approves with, as shown, once a
/// deployment configures one; the web app ships the built-in ones.
fn approval_voice_phrases(
    config: &AppConfig,
    words: &crate::services::approval_voice_commands::CommandWordsByLanguage,
) -> Option<Value> {
    (!config.approval_voice_decisions.phrases.is_empty())
        .then(|| serde_json::to_value(words.shown_phrases()).unwrap_or(Value::Null))
}

/// The voice commands' words that stop the voice, by language: what said
/// briefly over a reply stops it, however short (`{ stop, fillers }`).
fn stop_words(words: &crate::services::approval_voice_commands::CommandWordsByLanguage) -> Value {
    Value::Object(
        words
            .stop_words_by_language()
            .into_iter()
            .map(|(language, lists)| {
                (
                    language,
                    serde_json::json!({ "stop": lists.stop, "fillers": lists.fillers }),
                )
            })
            .collect(),
    )
}

#[cfg(test)]
fn build_frontend_environment(
    config: &AppConfig,
    frontend_kind: FrontendKind,
) -> FrontedEnvironment {
    let (words, _) = crate::services::approval_voice_commands::CommandWordsByLanguage::build(
        &config.approval_voice_commands.words,
        &config.approval_voice_decisions.phrases,
    );
    build_frontend_environment_with(
        config,
        frontend_kind,
        approval_voice_phrases(config, &words).as_ref(),
        &stop_words(&words),
    )
}

fn build_frontend_environment_with(
    config: &AppConfig,
    frontend_kind: FrontendKind,
    approval_voice_phrases: Option<&Value>,
    stop_words: &Value,
) -> FrontedEnvironment {
    let mut env = FrontedEnvironment::default();

    // Public asset URLs only; never expose local branding source paths.
    let office = &config.integrations.ms_office;
    env.additional_environment.insert(
        "BRANDING_OVERVIEW".to_string(),
        serde_json::json!({
            "officeEnabled": office.addin.enabled,
            "teamsEnabled": office.teams.enabled,
            "office": {
                "icon": office.addin.manifest.icon_path,
                "highResolutionIcon": office.addin.manifest.high_resolution_icon_path,
                "icon16": office.addin.manifest.icon_16_path,
                "icon32": office.addin.manifest.icon_32_path,
                "icon80": office.addin.manifest.icon_80_path,
            },
            "teams": {
                "color": office.teams.manifest.color_icon,
                "outline": office.teams.manifest.outline_icon,
                "color32x32": office.teams.manifest.small_color_icon,
            },
        }),
    );

    let api_root_url = "/api/".to_string();

    env.additional_environment.insert(
        FRONTEND_ENV_KEY_API_ROOT_URL.to_string(),
        Value::String(api_root_url.clone()),
    );
    let (frontend_platform, frontend_public_base_path) = match frontend_kind {
        FrontendKind::Web => ("common", "/public/common"),
        FrontendKind::OfficeAddin => ("platform-office-addin", "/public/platform-office-addin"),
    };
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_FRONTEND_PLATFORM.to_string(),
        Value::String(frontend_platform.to_string()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_FRONTEND_PUBLIC_BASE_PATH.to_string(),
        Value::String(frontend_public_base_path.to_string()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_COMMON_PUBLIC_BASE_PATH.to_string(),
        Value::String("/public/common".to_string()),
    );
    if let Some(theme) = &config.frontend.theme {
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_THEME_CUSTOMER_NAME.to_string(),
            Value::String(theme.clone()),
        );
    }

    for (key, enabled) in [
        (
            FRONTEND_ENV_KEY_MESSAGE_EDITING_ENABLED,
            config.frontend.enable_message_editing,
        ),
        (
            FRONTEND_ENV_KEY_MESSAGE_REGENERATION_ENABLED,
            config.frontend.enable_message_regeneration,
        ),
        (
            FRONTEND_ENV_KEY_CHAT_HISTORY_FILTERS_ENABLED,
            config.frontend.enable_chat_history_filters,
        ),
    ] {
        env.additional_environment
            .insert(key.to_string(), Value::Bool(enabled));
    }

    // Inject frontend configuration flags
    let web_source = config.frontend.favicon_source();
    let (source, mount) = match frontend_kind {
        FrontendKind::Web => (web_source, ""),
        FrontendKind::OfficeAddin => (
            config
                .integrations
                .ms_office
                .addin
                .favicon_path
                .as_deref()
                .unwrap_or(web_source),
            OFFICE_ADDIN_MOUNT_PATH,
        ),
    };
    let icon_url = if external_icon_url(source) {
        source.into()
    } else {
        format!("{mount}/favicon.svg")
    };
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_FAVICON_PATH.into(),
        Value::String(icon_url),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DISABLE_UPLOAD.to_string(),
        Value::Bool(config.frontend.disable_upload),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MAX_FILES_PER_MESSAGE.to_string(),
        Value::Number(config.frontend.max_files.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DISABLE_CHAT_INPUT_AUTOFOCUS.to_string(),
        Value::Bool(config.frontend.disable_chat_input_autofocus),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_KEEP_TOOLS_DROPDOWN_OPEN.to_string(),
        Value::Bool(config.frontend.keep_tools_dropdown_open),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHARING_USER_DISPLAY_MODE.to_string(),
        serde_json::json!(config.frontend.sharing.user_display_mode),
    );
    if let Some(notice) = &config.frontend.sharing.assistant_group_sharing_notice {
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_ASSISTANT_GROUP_SHARING_NOTICE.to_string(),
            Value::String(notice.clone()),
        );
    }
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHOW_USAGE_ADVISORY.to_string(),
        Value::Bool(config.frontend.show_usage_advisory),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_CITATION_STYLE.to_string(),
        Value::String(config.frontend.citation_style.as_str().to_string()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_CHAT_INPUT_EMPTY_STATE_LAYOUT.to_string(),
        Value::String(config.frontend.chat_input_empty_state_layout.clone()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DISABLE_LOGOUT.to_string(),
        Value::Bool(config.frontend.disable_logout),
    );
    env.additional_environment.insert(
        "ASSISTANTS_USAGE_VIEW_ENABLED".to_string(),
        Value::Bool(config.assistants.enabled && config.assistants.usage_view_enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_ENABLED.to_string(),
        Value::Bool(config.assistants.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_ENABLE_EDIT_SHARING.to_string(),
        Value::Bool(config.assistants.enable_edit_sharing),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_ENABLE_DIRECT_ORGANIZATION_SHARING.to_string(),
        Value::Bool(config.assistants.enable_direct_organization_sharing),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_SHOW_RECENT_ITEMS.to_string(),
        Value::Bool(config.assistants.show_recent_items),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_SHOW_RECENT_ITEMS_COLLAPSIBLE.to_string(),
        Value::Bool(config.assistants.show_recent_items_collapsible),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_CONTEXT_WARNING_THRESHOLD.to_string(),
        Value::from(config.assistants.context_warning_threshold),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_CONTEXT_FILE_CONTRIBUTOR_THRESHOLD.to_string(),
        Value::from(config.assistants.context_file_contributor_threshold),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_MAX_FILES.to_string(),
        Value::Number(config.assistants.max_files.into()),
    );
    env.additional_environment.insert(
        "ASSISTANTS_TOOLS_MENU_DESCRIPTION_DISPLAY".to_string(),
        serde_json::to_value(config.assistants.tools_menu_description_display)
            .expect("assistant description display is serializable"),
    );
    if let Some(max_length) = config.assistants.max_system_prompt_length {
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_ASSISTANTS_MAX_SYSTEM_PROMPT_LENGTH.to_string(),
            Value::Number(max_length.into()),
        );
    }
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_ENABLED.to_string(),
        Value::Bool(config.delegation.assistants.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_DEDICATED_PICKER.to_string(),
        Value::Bool(config.delegation.assistants.dedicated_picker),
    );
    env.additional_environment.insert(
        "ASSISTANTS_DISCOVERY_ENABLED".to_string(),
        Value::Bool(config.delegation.assistants.discovery_available()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND.to_string(),
        Value::Bool(config.delegation.allow_background),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DELEGATION_TASKS_ENABLED.to_string(),
        Value::Bool(config.delegation.tasks.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DELEGATION_TASKS_ALLOW_ASYNC.to_string(),
        // Derived, not a config leaf of its own: the flag is exactly "may the
        // model offer async", which `run_modes` already says.
        Value::Bool(
            config.delegation.tasks.enabled
                && config
                    .delegation
                    .tasks
                    .run_modes
                    .contains(&erato_config::config::TaskRunMode::Async),
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_STARTER_PROMPTS_ENABLED.to_string(),
        Value::Bool(config.starter_prompts.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SCHEDULED_ENABLED.to_string(),
        // Reminders only arrive while the executor runs, so the page follows it.
        Value::Bool(config.scheduled_deliveries.enabled),
    );
    let teams = &config.integrations.ms_office.teams;
    if teams.bot.enabled {
        // The name users search for in Teams, as the bot names itself.
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_TEAMS_APP_NAME.to_string(),
            Value::String(teams.manifest.short_name.clone()),
        );
    }
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_PROMPT_OPTIMIZER_ENABLED.to_string(),
        Value::Bool(config.prompt_optimizer.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MESSAGE_TEXT_QUOTE_ENABLED.to_string(),
        Value::Bool(config.message_text_actions.quote_enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MESSAGE_TEXT_EXPLAIN_ENABLED.to_string(),
        Value::Bool(config.message_text_actions.explain.enabled),
    );
    env.additional_environment.insert(
        "CHAT_HISTORY_COMPACTION_ENABLED".into(),
        Value::Bool(config.chat_history_compaction.enabled),
    );
    env.additional_environment.insert(
        "CHAT_HISTORY_COMPACTION_THRESHOLD_PERCENTAGE".into(),
        serde_json::json!(
            config
                .chat_history_compaction
                .trigger_on_token_limit_threshold_percentage
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_USER_PREFERENCES_ENABLED.to_string(),
        Value::Bool(config.user_preferences.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DISCLAIMERS_TAB_ENABLED.to_string(),
        Value::Bool(config.disclaimers.settings_tab_visible()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_BUDGET_TAB_ENABLED.to_string(),
        Value::Bool(frontend_kind == FrontendKind::Web && config.budget.frontend_tab_enabled()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_USER_PREFERENCES_DATA_TAB_ENABLED.to_string(),
        Value::Bool(config.user_preferences.data_tab_enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MCP_SERVERS_TAB_ENABLED.to_string(),
        Value::Bool(config.mcp_servers_global.show_frontend_tab),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MCP_SERVERS_IN_CHAT_INPUT_ENABLED.to_string(),
        Value::Bool(
            config
                .mcp_servers_global
                .show_in_chat_input
                .unwrap_or(config.mcp_servers_global.show_frontend_tab),
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED.to_string(),
        Value::Bool(
            config
                .mcp_servers_global
                .show_in_assistant_editor
                .unwrap_or(config.mcp_servers_global.show_frontend_tab),
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHAREPOINT_ENABLED.to_string(),
        Value::Bool(
            config.integrations.sharepoint.enabled
                && config.integrations.sharepoint.file_upload_enabled,
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHAREPOINT_FILE_SEARCH_ENABLED.to_string(),
        Value::Bool(config.integrations.sharepoint.file_search_enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHAREPOINT_SHOW_DISCLAIMER.to_string(),
        Value::Bool(config.integrations.sharepoint.show_disclaimer),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_CHAT_SHARING_ENABLED.to_string(),
        Value::Bool(config.chat_sharing.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MESSAGE_FEEDBACK_ENABLED.to_string(),
        Value::Bool(config.frontend.enable_message_feedback),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MESSAGE_FEEDBACK_COMMENTS_ENABLED.to_string(),
        Value::Bool(config.frontend.enable_message_feedback_comments),
    );
    if let Some(limit) = config.frontend.message_feedback_edit_time_limit_seconds {
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_MESSAGE_FEEDBACK_EDIT_TIME_LIMIT_SECONDS.to_string(),
            Value::Number(limit.into()),
        );
    }
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHOW_VERBOSE_ASSISTANT_ERRORS.to_string(),
        Value::Bool(config.frontend.error_report.show_verbose_assistant_errors),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SHOW_COPY_ERROR_REPORT.to_string(),
        Value::Bool(config.frontend.error_report.show_copy_error_report),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ERROR_REPORT_TEMPLATE.to_string(),
        Value::String(config.frontend.error_report.error_report_template.clone()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_ERROR_REPORT_ENVIRONMENT.to_string(),
        Value::String(config.environment.clone()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_TRANSCRIPTION_ENABLED.to_string(),
        Value::Bool(config.audio_transcription.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_TRANSCRIPTION_MAX_RECORDING_DURATION_SECONDS.to_string(),
        Value::Number(
            config
                .audio_transcription
                .max_recording_duration_seconds
                .into(),
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_DICTATION_ENABLED.to_string(),
        Value::Bool(config.audio_dictation.enabled),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_DICTATION_MAX_RECORDING_DURATION_SECONDS.to_string(),
        Value::Number(config.audio_dictation.max_recording_duration_seconds.into()),
    );
    for (key, value) in voice_switch_environment(
        ConfiguredVoices::of(config),
        VoiceSwitches::from_app_config(config),
    ) {
        env.additional_environment.insert(key.to_string(), value);
    }
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_MAX_RECORDING_DURATION_SECONDS.to_string(),
        Value::Number(
            config
                .audio_conversational
                .transcription
                .max_recording_duration_seconds
                .into(),
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS.to_string(),
        Value::Number(config.audio_conversational.end_of_turn_silence_ms.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS.to_string(),
        Value::Number(
            config
                .audio_conversational
                .card_end_of_turn_silence_ms
                .into(),
        ),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_MIN_SPEECH_MS.to_string(),
        Value::Number(config.audio_conversational.min_speech_ms.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS.to_string(),
        Value::Number(config.audio_conversational.card_min_speech_ms.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS.to_string(),
        Value::Number(config.audio_conversational.voice_start_buffer_ms.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS.to_string(),
        Value::Number(config.audio_conversational.voice_start_max_wait_ms.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATION_WORDS.to_string(),
        Value::Array(
            config
                .audio_conversational
                .effective_hesitation_words()
                .into_iter()
                .map(Value::String)
                .collect(),
        ),
    );
    if !config.audio_conversational.hesitations.is_empty() {
        let by_language: serde_json::Map<String, Value> = config
            .audio_conversational
            .hesitations
            .keys()
            .map(|language| {
                let words = config
                    .audio_conversational
                    .effective_hesitation_words_for(language);
                (
                    language.clone(),
                    Value::Array(words.into_iter().map(Value::String).collect()),
                )
            })
            .collect();
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATIONS.to_string(),
            Value::Object(by_language),
        );
    }
    let listening_words: serde_json::Map<String, Value> = config
        .audio_conversational
        .effective_listening_words()
        .into_iter()
        .map(|(language, words)| {
            (
                language,
                Value::Array(words.into_iter().map(Value::String).collect()),
            )
        })
        .collect();
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_LISTENING_WORDS.to_string(),
        Value::Object(listening_words),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_STOP_WORDS.to_string(),
        stop_words.clone(),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE.to_string(),
        Value::Bool(config.audio_conversational.talk_over_voice),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS.to_string(),
        Value::Number(
            config
                .audio_conversational
                .talk_over_voice_min_speech_ms
                .into(),
        ),
    );
    if let Some(phrases) = approval_voice_phrases {
        env.additional_environment
            .insert("APPROVAL_VOICE_PHRASES".to_string(), phrases.clone());
    }
    // The deployment's natural sentence variants for approval cards read
    // aloud; how much is said and how it is worded is asked per user.
    if !config.approval_speech.sentences.is_empty() {
        env.additional_environment.insert(
            "APPROVAL_SPEECH_SENTENCES".to_string(),
            serde_json::to_value(&config.approval_speech.sentences).unwrap_or(Value::Null),
        );
    }
    if !config.approval_speech.words.is_empty() {
        env.additional_environment.insert(
            "APPROVAL_SPEECH_WORDS".to_string(),
            serde_json::to_value(erato_config::approval_speech_words::spoken_card_languages(
                &config.approval_speech.words,
            ))
            .unwrap_or(Value::Null),
        );
    }
    // The deployment's number words, so that the voice can tell a number or
    // date a person said in words.
    if !config.spoken_number_words.is_empty() {
        env.additional_environment.insert(
            "SPOKEN_NUMBER_WORDS".to_string(),
            serde_json::to_value(&config.spoken_number_words).unwrap_or(Value::Null),
        );
    }
    // Always inject max upload size (use configured value or default)
    let max_upload_size = config
        .max_upload_size_bytes()
        .unwrap_or(DEFAULT_MAX_BODY_LIMIT_BYTES);
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MAX_UPLOAD_SIZE_BYTES.to_string(),
        Value::Number(max_upload_size.into()),
    );

    // Inject sidebar configuration
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SIDEBAR_COLLAPSED_MODE.to_string(),
        Value::String(config.frontend.sidebar_collapsed_mode.clone()),
    );

    if let Some(path) = &config.frontend.sidebar_logo_path {
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_SIDEBAR_LOGO_PATH.to_string(),
            Value::String(path.clone()),
        );
    }

    if let Some(path) = &config.frontend.sidebar_logo_dark_path {
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_SIDEBAR_LOGO_DARK_PATH.to_string(),
            Value::String(path.clone()),
        );
    }

    env.additional_environment.insert(
        FRONTEND_ENV_KEY_SIDEBAR_CHAT_HISTORY_SHOW_METADATA.to_string(),
        Value::Bool(config.frontend.sidebar_chat_history_show_metadata),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_PINNED_CHATS_ENABLED.to_string(),
        Value::Bool(config.frontend.enable_pinned_chats),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_PINNED_CHATS_LIMIT.to_string(),
        Value::Number(config.frontend.pinned_chats_limit.into()),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_CHAT_CREATED_VIA_SOURCES.to_string(),
        Value::Array(
            chat_created_via_sources(config)
                .into_iter()
                .map(|via| Value::String(via.as_str().to_owned()))
                .collect(),
        ),
    );

    // What the page may draw for a client tool's stored calls (a map) stays
    // with the namespaces the server still configures.
    let namespaces: std::collections::BTreeSet<&str> = config
        .client_tools
        .tools
        .values()
        .map(|tool| tool.namespace_or_default())
        .collect();
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_CLIENT_TOOL_NAMESPACES.to_string(),
        Value::from(namespaces.into_iter().collect::<Vec<_>>()),
    );

    env.additional_environment.insert(
        FRONTEND_ENV_KEY_MASK_REASONING_TRACE_TEXT.to_string(),
        Value::Bool(config.frontend.mask_reasoning_trace_text),
    );
    env.additional_environment.insert(
        FRONTEND_ENV_KEY_DESKTOP_SIDECAR_SHOW_SETTINGS_TAB.to_string(),
        Value::Bool(match frontend_kind {
            FrontendKind::Web => config.desktop_sidecar.show_settings_tab,
            FrontendKind::OfficeAddin => config
                .desktop_sidecar
                .show_settings_tab_office_addin
                .unwrap_or(config.desktop_sidecar.show_settings_tab),
        }),
    );

    if let Some(endpoint) = config.desktop_sidecar.endpoint() {
        env.additional_environment
            .insert("DESKTOP_SIDECAR_URL".to_owned(), Value::String(endpoint));
    }
    env.additional_environment.insert(
        "DESKTOP_SIDECAR_WINDOWS_LAUNCH_SCHEME".into(),
        Value::String(config.desktop_sidecar.windows_launch_scheme()),
    );

    // Inject pairs from frontend.additional_environment
    for (key, value) in &config.additional_frontend_environment() {
        // An explicit sidecar port is the shared source of truth for downloads and clients.
        if (key == "DESKTOP_SIDECAR_URL" && config.desktop_sidecar.port.is_some())
            || key == FRONTEND_ENV_KEY_FAVICON_PATH
            || key == "DESKTOP_SIDECAR_WINDOWS_LAUNCH_SCHEME"
        {
            continue;
        }
        env.additional_environment
            .insert(key.clone(), value.clone());
    }

    for (key, path) in [
        ("THEME_LOGO_PATH", &config.frontend.logo_path),
        ("THEME_LOGO_DARK_PATH", &config.frontend.logo_dark_path),
        (
            "THEME_ASSISTANT_AVATAR_PATH",
            &config.frontend.assistant_avatar_path,
        ),
        ("SIDEBAR_LOGO_PATH", &config.frontend.sidebar_logo_path),
        (
            "SIDEBAR_LOGO_DARK_PATH",
            &config.frontend.sidebar_logo_dark_path,
        ),
    ] {
        if let Some(path) = path {
            env.additional_environment
                .insert(key.to_string(), Value::String(path.clone()));
        }
    }

    if frontend_kind == FrontendKind::OfficeAddin {
        if let Some(msal_client_id) = &config.integrations.ms_office.addin.msal_client_id {
            env.additional_environment.insert(
                FRONTEND_ENV_KEY_MSAL_CLIENT_ID.to_string(),
                Value::String(msal_client_id.clone()),
            );
        }
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_MSAL_AUTHORITY.to_string(),
            Value::String(config.integrations.ms_office.addin.msal_authority.clone()),
        );
        let default_settings = &config.integrations.ms_office.addin.default_settings;
        let word_apply = &default_settings.word_apply;
        let comment_writes = &default_settings.comment_writes;
        let powerpoint_limits = &default_settings.powerpoint_limits;
        let role_weights = &default_settings.powerpoint_layout_roles.weights;
        let powerpoint_fit = &default_settings.powerpoint_fit;
        let word_apply_host = |policy: MsOfficeAddinWordApplyPolicy| {
            serde_json::json!({
                "in_place": policy.in_place,
                "whole_document_import": policy.whole_document_import,
                "package_read": policy.package_read,
            })
        };
        env.additional_environment.insert(
            FRONTEND_ENV_KEY_MS_OFFICE_ADDIN_DEFAULT_SETTINGS.to_string(),
            serde_json::json!({
                "mode": default_settings.mode,
                "pictures_per_answer": config.generation.pictures_per_message,
                "compose_inherits_from_read": default_settings.compose_inherits_from_read,
                "word_include_document": default_settings.word_include_document,
                "word_apply": {
                    "pc": word_apply_host(word_apply.pc_policy()),
                    "mac": word_apply_host(word_apply.mac_policy()),
                    "web": word_apply_host(word_apply.web_policy()),
                },
                "comment_label": default_settings.comment_label,
                "comment_author": default_settings.comment_author,
                "comment_author_enforced": default_settings.comment_author_enforced,
                "comment_assistant_author": default_settings.comment_assistant_author,
                "comment_writes": {
                    "add": comment_writes.add,
                    "respond": comment_writes.respond,
                    "modify": comment_writes.modify,
                    "assistant_author": comment_writes.assistant_author,
                    "max_rows": {
                        "add": comment_writes.max_rows.add,
                        "respond": comment_writes.max_rows.respond,
                        "modify": comment_writes.max_rows.modify,
                    },
                },
                "powerpoint_limits": {
                    "changes_per_call": powerpoint_limits.changes_per_call,
                    "slides_per_inserted_file": powerpoint_limits.slides_per_inserted_file,
                    "slide_pictures_per_answer": powerpoint_limits.slide_pictures_per_answer,
                    "layouts_per_read": powerpoint_limits.layouts_per_read,
                    "kb_per_template_picture": powerpoint_limits.kb_per_template_picture,
                    "kb_template_pictures_total": powerpoint_limits.kb_template_pictures_total,
                    "kb_per_inserted_file": powerpoint_limits.kb_per_inserted_file,
                    "kb_per_master_file": powerpoint_limits.kb_per_master_file,
                    "template_file_timeout_ms": powerpoint_limits.template_file_timeout_ms,
                    "template_copies_per_pane": powerpoint_limits.template_copies_per_pane,
                    "footer_evidence_slides": powerpoint_limits.footer_evidence_slides,
                    "footer_majority_percent": powerpoint_limits.footer_majority_percent,
                    "characters_per_footer": powerpoint_limits.characters_per_footer,
                },
                "powerpoint_fit": {
                    "min_title_pt": powerpoint_fit.min_title_pt,
                    "min_text_pt": powerpoint_fit.min_text_pt,
                    "min_small_text_pt": powerpoint_fit.min_small_text_pt,
                    "min_size_share_permille": powerpoint_fit.min_size_share_permille,
                    "slack_lines": powerpoint_fit.slack_lines,
                    "even_out": powerpoint_fit.even_out,
                    "title_group_min_share_permille": powerpoint_fit.title_group_min_share_permille,
                    "title_size_spread_tenth_pt": powerpoint_fit.title_size_spread_tenth_pt,
                    "title_position_tenth_pt": powerpoint_fit.title_position_tenth_pt,
                    "slides_compared": powerpoint_fit.slides_compared,
                    "face_factors": powerpoint_fit
                        .face_factors
                        .iter()
                        .map(|(face, factors)| {
                            (
                                face.clone(),
                                serde_json::json!({
                                    "width_permille": factors.width_permille,
                                    "bold_width_permille": factors.bold_width_permille,
                                    "line_height_permille": factors.line_height_permille,
                                }),
                            )
                        })
                        .collect::<serde_json::Map<_, _>>(),
                },
                "powerpoint_layout_roles": {
                    "weights": {
                        "type": role_weights.layout_type,
                        "body": role_weights.body,
                        "agenda_grid": role_weights.agenda_grid,
                        "two_bodies": role_weights.two_bodies,
                        "big_title": role_weights.big_title,
                        "field_under_title": role_weights.field_under_title,
                        "picture": role_weights.picture,
                        "chart_or_table": role_weights.chart_or_table,
                        "free_area": role_weights.free_area,
                        "order": role_weights.order,
                    },
                },
            }),
        );
    }

    env
}

/// Surfaces chats can be created from in this deployment, for the chat list's
/// source filter. `legacy` is always listed: older chats exist regardless of
/// which integrations are enabled now.
fn chat_created_via_sources(config: &AppConfig) -> Vec<ChatCreatedVia> {
    let ms_office = &config.integrations.ms_office;
    let mut sources = vec![ChatCreatedVia::Web];
    // Excel and PowerPoint are left out until a deployment can roll their
    // panes out: the filter would offer sources no user can create chats from.
    if ms_office.addin.enabled {
        sources.extend([
            ChatCreatedVia::Outlook,
            ChatCreatedVia::Word,
            ChatCreatedVia::OfficeAddin,
        ]);
    }
    if ms_office.teams.enabled {
        sources.push(ChatCreatedVia::MsTeamsTab);
    }
    if ms_office.teams.bot.enabled {
        sources.push(ChatCreatedVia::MsTeamsBot);
    }
    sources.push(ChatCreatedVia::Legacy);
    sources
}

#[derive(Debug, Clone)]
pub struct DeploymentVersion(pub Option<String>);

impl DeploymentVersion {
    /// Read the deployment version from the ERATO_DEPLOYMENT_VERSION environment variable.
    /// This bypasses the config.rs mechanism and reads directly from the environment.
    pub fn from_env() -> Self {
        Self(std::env::var("ERATO_DEPLOYMENT_VERSION").ok())
    }
}

fn matches_mount_path(request_path: &str, mount_path: &str) -> bool {
    mount_path == "/"
        || request_path == mount_path
        || request_path
            .strip_prefix(mount_path)
            .is_some_and(|suffix| suffix.starts_with('/'))
}

fn is_component_kit_react_runtime_script_path(path: &str) -> bool {
    path == LEGACY_COMPONENT_KIT_REACT_RUNTIME_SCRIPT_PATH
        || (path.starts_with(COMPONENT_KIT_REACT_RUNTIME_SCRIPT_PATH_PREFIX)
            && path.ends_with(".js"))
}

fn external_icon_url(source: &str) -> bool {
    source.starts_with("https://")
        || source.starts_with("http://")
        || source.starts_with("//")
        || source.starts_with("data:")
}

/// Rewrites HTML to inject a `<script>` tag (which contains global JS variables that act like environment variables)
/// into the `<head>` tag.
pub fn inject_environment_script_tag(
    input: &[u8],
    output: &mut Vec<u8>,
    frontend_env: &FrontedEnvironment,
    component_kits: &[ComponentKit],
    import_map_json: Option<&str>,
) -> io::Result<()> {
    let mut script_tag = String::new();
    script_tag.write_str("<script>\n").unwrap();
    // Writes a line with the content `window.KEY = "VALUE";` for every entry
    for (key, value) in &frontend_env.additional_environment {
        script_tag.write_str("window.").unwrap();
        script_tag.write_str(key).unwrap();
        script_tag.write_str(" = ").unwrap();
        // `<` only occurs inside JSON strings, where `\u003c` reads the same;
        // a value holding `</script>` would otherwise end the tag.
        script_tag
            .write_str(&serde_json::to_string(&value)?.replace('<', "\\u003c"))
            .unwrap();
        script_tag.write_str(";\n").unwrap();
    }
    script_tag.write_str("</script>").unwrap();

    let mut component_kit_styles = String::new();
    let mut component_kit_scripts = String::new();
    for component_kit in component_kits {
        if let Some(stylesheet_path) = &component_kit.stylesheet_path {
            write!(
                component_kit_styles,
                "<link rel=\"stylesheet\" href=\"{}\">",
                stylesheet_path
            )
            .unwrap();
        }
        if let Some(script_path) = &component_kit.script_path {
            write!(
                component_kit_scripts,
                "<script type=\"module\" src=\"{}\"></script>",
                script_path
            )
            .unwrap();
        }
    }
    let inserted_component_kit_scripts = std::cell::Cell::new(false);
    let component_kit_runtime_script_path = std::cell::RefCell::new(None);
    let mut rewriter = HtmlRewriter::new(
        Settings {
            element_content_handlers: vec![
                element!("head", |el| {
                    // The import map must precede every `<script type="module">`
                    // tag in document order, so prepend rather than append.
                    if let Some(import_map_json) = import_map_json {
                        el.prepend(
                            &format!("<script type=\"importmap\">{import_map_json}</script>"),
                            ContentType::Html,
                        );
                    }
                    el.append(&script_tag, ContentType::Html);
                    if !component_kit_styles.is_empty() {
                        el.append(&component_kit_styles, ContentType::Html);
                    }
                    Ok(())
                }),
                element!(
                    "link[rel~=\"icon\"], link[rel=\"apple-touch-icon\"]",
                    |el| {
                        if let Some(svg) = frontend_env
                            .additional_environment
                            .get(FRONTEND_ENV_KEY_FAVICON_PATH)
                            .and_then(Value::as_str)
                        {
                            if external_icon_url(svg) {
                                el.set_attribute("href", svg)?;
                                el.remove_attribute("type");
                                el.remove_attribute("sizes");
                                return Ok(());
                            }
                            let Some(base) = svg.strip_suffix("/favicon.svg") else {
                                return Ok(());
                            };

                            let name =
                                if el.get_attribute("rel").as_deref() == Some("apple-touch-icon") {
                                    "apple-touch-icon.png"
                                } else if el
                                    .get_attribute("href")
                                    .is_some_and(|href| href.ends_with(".ico"))
                                {
                                    "favicon.ico"
                                } else {
                                    "favicon.svg"
                                };
                            if frontend_env.missing_icons.contains(&name) {
                                el.remove();
                                return Ok(());
                            }
                            el.set_attribute("href", &format!("{base}/{name}"))?;
                        }
                        Ok(())
                    }
                ),
                element!("link[rel=\"modulepreload\"][href]", |el| {
                    // Vite emits the runtime entry as a preload because the app imports it too.
                    if let Some(href) = el.get_attribute("href")
                        && is_component_kit_react_runtime_script_path(&href)
                    {
                        component_kit_runtime_script_path.replace(Some(href));
                    }
                    Ok(())
                }),
                element!(
                    "script[type=\"module\"][src][data-erato-component-kit-react-runtime]",
                    |el| {
                        if !component_kit_scripts.is_empty()
                            && !inserted_component_kit_scripts.get()
                        {
                            el.after(&component_kit_scripts, ContentType::Html);
                            inserted_component_kit_scripts.set(true);
                        }
                        Ok(())
                    }
                ),
                element!("script[type=\"module\"][src]", |el| {
                    let is_react_runtime_marker = el
                        .get_attribute("data-erato-component-kit-react-runtime")
                        .is_some();
                    if !component_kit_scripts.is_empty()
                        && !inserted_component_kit_scripts.get()
                        && !is_react_runtime_marker
                    {
                        let runtime_script_path = component_kit_runtime_script_path.borrow();
                        let runtime_script_path = runtime_script_path
                            .as_deref()
                            .unwrap_or(LEGACY_COMPONENT_KIT_REACT_RUNTIME_SCRIPT_PATH);
                        let component_kit_runtime_and_scripts = format!(
                            "<script type=\"module\" src=\"{runtime_script_path}\"></script>{component_kit_scripts}"
                        );
                        el.before(&component_kit_runtime_and_scripts, ContentType::Html);
                        inserted_component_kit_scripts.set(true);
                    }
                    Ok(())
                }),
            ],
            ..Settings::default()
        },
        |c: &[u8]| output.extend_from_slice(c),
    );

    rewriter.write(input).unwrap();
    rewriter.end().unwrap();
    Ok(())
}

pub mod axum {
    use super::*;
    use ::axum::body::{Body, Bytes};

    use crate::frontend_static_files::{
        IMMUTABLE_CACHE_CONTROL, names_build_metadata, prepare_file_request, resolve_bundle_file,
    };
    use crate::http_compression::{
        CompressibleResponse, compression_layer, ensure_vary_accept_encoding,
    };
    use crate::http_validators::matching_entity_tag;
    use ::axum::handler::HandlerWithoutStateExt;
    use ::axum::http::{HeaderMap, HeaderName, HeaderValue, Request, StatusCode, Uri};
    use ::axum::response::Response;
    use ::axum::{BoxError, Extension, http};
    use http_body_util::BodyExt;
    use http_body_util::combinators::UnsyncBoxBody;
    use std::convert::Infallible;
    use std::path::PathBuf;
    use std::sync::Arc;
    use tower_http::compression::CompressionBody;
    use tower_http::services::{ServeDir, ServeFile};

    fn insert_content_security_policy(
        headers: &mut HeaderMap,
        content_security_policy: Option<&HeaderValue>,
    ) {
        if let Some(content_security_policy) = content_security_policy {
            headers.insert(
                HeaderName::from_static("content-security-policy"),
                content_security_policy.clone(),
            );
        }
    }

    fn rewrite_request_path(req: Request<Body>, mount_path: &str) -> Request<Body> {
        if mount_path == "/" {
            return req;
        }

        let (mut parts, body) = req.into_parts();
        let stripped_path = parts
            .uri
            .path()
            .strip_prefix(mount_path)
            .unwrap_or(parts.uri.path());
        let normalized_path = if stripped_path.is_empty() {
            "/"
        } else {
            stripped_path
        };
        let path_and_query = match parts.uri.query() {
            Some(query) => format!("{normalized_path}?{query}"),
            None => normalized_path.to_string(),
        };
        parts.uri = path_and_query
            .parse::<Uri>()
            .expect("rewritten static asset path should be a valid URI");
        Request::from_parts(parts, body)
    }

    pub(super) fn frontend_relative_path(request_path: &str, mount_path: &str) -> String {
        let stripped_path = request_path
            .strip_prefix(mount_path)
            .unwrap_or(request_path);

        if stripped_path.is_empty() {
            "/".to_string()
        } else if stripped_path.starts_with('/') {
            stripped_path.to_string()
        } else {
            format!("/{}", stripped_path)
        }
    }

    fn full_body(bytes: Bytes) -> UnsyncBoxBody<Bytes, BoxError> {
        http_body_util::Full::from(bytes)
            .map_err(|never| -> BoxError { match never {} })
            .boxed_unsync()
    }

    fn not_found_response() -> Response<UnsyncBoxBody<Bytes, BoxError>> {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header(http::header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(full_body(Bytes::from_static(b"Not Found")))
            .unwrap()
    }

    fn internal_server_error_response() -> Response<UnsyncBoxBody<Bytes, BoxError>> {
        Response::builder()
            .status(StatusCode::INTERNAL_SERVER_ERROR)
            .header(http::header::CONTENT_TYPE, "text/plain; charset=utf-8")
            .body(full_body(Bytes::from_static(b"Internal Server Error")))
            .unwrap()
    }

    fn not_modified_response(
        etag_value: String,
        cache_control: &'static str,
        content_security_policy: Option<&HeaderValue>,
    ) -> Response<UnsyncBoxBody<Bytes, BoxError>> {
        let mut response = Response::builder()
            .status(StatusCode::NOT_MODIFIED)
            .header(http::header::ETAG, etag_value)
            .header(http::header::CACHE_CONTROL, cache_control)
            .body(
                http_body_util::Empty::new()
                    .map_err(|never| -> BoxError { match never {} })
                    .boxed_unsync(),
            )
            .unwrap();
        ensure_vary_accept_encoding(response.headers_mut());
        insert_content_security_policy(response.headers_mut(), content_security_policy);
        response
    }

    /// Only names the build declared as content-hashed may be kept without
    /// asking. Every other file is checked on each use: a fixed-name file can
    /// change with a server update or a customer's kit, and a stale copy next
    /// to new code breaks the page (its per-file entity tag makes the check a
    /// 304).
    fn cache_control_for_file(fingerprinted: bool) -> &'static str {
        if fingerprinted {
            IMMUTABLE_CACHE_CONTROL
        } else {
            "no-cache"
        }
    }

    fn apply_file_cache_headers<B>(
        res: &mut Response<B>,
        etag_value: Option<&str>,
        cache_control: &'static str,
    ) {
        let status = res.status();
        let headers = res.headers_mut();
        if status.is_success() || status == StatusCode::NOT_MODIFIED {
            if let Some(etag_value) = etag_value
                && let Ok(etag_value) = HeaderValue::from_str(etag_value)
            {
                headers.insert(http::header::ETAG, etag_value);
            }
            headers.insert(
                http::header::CACHE_CONTROL,
                HeaderValue::from_static(cache_control),
            );
        } else {
            headers.remove(http::header::ETAG);
            headers.insert(
                http::header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache"),
            );
        }
    }

    fn box_file_response<B>(response: Response<B>) -> Response<UnsyncBoxBody<Bytes, BoxError>>
    where
        B: ::axum::body::HttpBody<Data = Bytes> + Send + 'static,
        B::Error: Into<BoxError>,
    {
        response.map(|body| body.map_err(Into::into).boxed_unsync())
    }

    fn snapshot_response(
        asset: crate::frontend_assets::Asset,
        req: &Request<Body>,
        csp: Option<&HeaderValue>,
    ) -> Response<UnsyncBoxBody<Bytes, BoxError>> {
        use http::header::*;
        if let Some(tag) = matching_entity_tag(req.headers().get(IF_NONE_MATCH), &asset.etag) {
            return not_modified_response(tag, "no-cache", csp);
        }
        let mut response = Response::builder()
            .header(ETAG, &asset.etag)
            .header(CACHE_CONTROL, "no-cache")
            .header(CONTENT_TYPE, asset.media_type)
            .header(ACCEPT_RANGES, "bytes");
        let mut bytes = asset.bytes;
        if let Some(range) = req.headers().get(RANGE)
            && req
                .headers()
                .get(IF_RANGE)
                .is_none_or(|tag| tag.as_bytes() == asset.etag.as_bytes())
        {
            let size = bytes.len() as u64;
            let ranges = range
                .to_str()
                .ok()
                .and_then(|s| http_range_header::parse_range_header(s).ok())
                .and_then(|parsed| parsed.validate(size).ok());
            if let Some([r]) = ranges.as_deref()
                && *r.end() < size
            {
                let (start, end) = (*r.start(), *r.end());
                response = response
                    .status(StatusCode::PARTIAL_CONTENT)
                    .header(CONTENT_RANGE, format!("bytes {start}-{end}/{size}"));
                bytes = bytes.slice(start as usize..=end as usize);
            } else {
                response = response
                    .status(StatusCode::RANGE_NOT_SATISFIABLE)
                    .header(CONTENT_RANGE, format!("bytes */{size}"));
                bytes = Bytes::new();
            }
        }
        let mut response = response
            .header(CONTENT_LENGTH, bytes.len())
            .body(full_body(if req.method() == http::Method::HEAD {
                Bytes::new()
            } else {
                bytes
            }))
            .unwrap();
        ensure_vary_accept_encoding(response.headers_mut());
        insert_content_security_policy(response.headers_mut(), csp);
        response
    }

    /// The service the router falls back to: the file handler below, with
    /// on-the-fly compression for responses that have no precompressed copy.
    /// Only frontend files pass through here; `/api/` routes never do.
    pub fn frontend_files_service() -> impl tower::Service<
        Request<Body>,
        Response = Response<CompressionBody<Body>>,
        Error = Infallible,
        Future: Send + 'static,
    > + Clone
    + Send
    + Sync
    + 'static {
        compression_layer(CompressibleResponse).service(serve_files_with_script.into_service())
    }

    /// Static file handler that injects a script tag with environment variables into HTML files.
    /// Also sets cache validators and cache rules for every other file.
    pub async fn serve_files_with_script(
        Extension(frontend_registry): Extension<Arc<FrontendRegistry>>,
        Extension(reloadable): Extension<Arc<crate::distribution::runtime::Reloadable>>,
        req: Request<Body>,
    ) -> Result<Response<UnsyncBoxBody<Bytes, BoxError>>, Infallible> {
        let request_path = req.uri().path().to_string();
        let Some(frontend) = frontend_registry.resolve(&request_path) else {
            return Ok(not_found_response());
        };
        if names_build_metadata(&request_path) {
            return Ok(not_found_response());
        }
        let client_etag = req.headers().get(http::header::IF_NONE_MATCH).cloned();

        let translation_catalogs = if TranslationCatalogs::is_messages_json_path(&request_path) {
            let state = reloadable.read().await;
            state
                .translation_catalogs
                .compiles_on_demand()
                .then(|| state.translation_catalogs.clone())
        } else {
            None
        };
        if let Some(catalogs) = &translation_catalogs
            && request_path.starts_with("/public/common/custom-theme/")
            && let Ok(source) = frontend_registry.branding.resolve_source(
                &request_path.replace("/messages.json", "/messages.po"),
                false,
            )
            && let Some(compiled) = catalogs.compile_messages_json_source(&source)
        {
            let Ok(compiled) = compiled else {
                return Ok(internal_server_error_response());
            };
            if let Some(matched) = matching_entity_tag(client_etag.as_ref(), &compiled.etag) {
                return Ok(not_modified_response(matched, "no-cache", None));
            }
            return Ok(Response::builder()
                .header(http::header::CONTENT_TYPE, "application/json")
                .header(http::header::CACHE_CONTROL, "no-cache")
                .header(http::header::ETAG, compiled.etag)
                .body(full_body(Bytes::from(compiled.body)))
                .unwrap());
        }

        let relative = frontend_relative_path(&request_path, &frontend.mount_path);
        let root = PathBuf::from(&frontend.bundle_path);
        if let Some(catalogs) = &translation_catalogs
            && let Some((po_path, compilation)) =
                catalogs.compile_messages_json_for_request(&root, &relative)
        {
            match compilation {
                Ok(compiled) => {
                    let cache_control = "no-cache";
                    if let Some(matched) = matching_entity_tag(client_etag.as_ref(), &compiled.etag)
                    {
                        return Ok(not_modified_response(
                            matched,
                            cache_control,
                            frontend.content_security_policy.as_ref(),
                        ));
                    }

                    let mut res = Response::builder()
                        .status(StatusCode::OK)
                        .header(http::header::CONTENT_TYPE, "application/json")
                        .body(full_body(Bytes::from(compiled.body)))
                        .unwrap();
                    apply_file_cache_headers(&mut res, Some(&compiled.etag), cache_control);
                    insert_content_security_policy(
                        res.headers_mut(),
                        frontend.content_security_policy.as_ref(),
                    );
                    return Ok(res);
                }
                Err(error) => {
                    tracing::error!(
                        po_path = %po_path.display(),
                        "Failed to compile translation PO catalog just in time: {error}"
                    );
                    return Ok(internal_server_error_response());
                }
            }
        }

        let rewritten_path = frontend
            .fallback_to_404
            .then(|| {
                frontend
                    .rewrites
                    .iter()
                    .find_map(|rule| rule.destination_for(&relative))
            })
            .flatten();
        // Office.js opens its own pages (AgaveErrorUX) in hidden frames; they stay as Microsoft ships them.
        let named_file = resolve_bundle_file(&root, &relative).filter(|(path, name)| {
            rewritten_path.is_none()
                && !(frontend.inject_environment
                    && !name.starts_with(OFFICE_JS_RUNTIME_DIR)
                    && matches!(
                        path.extension().and_then(|ext| ext.to_str()),
                        Some("html" | "htm")
                    ))
        });
        let fingerprinted = named_file
            .as_ref()
            .is_some_and(|(_, name)| frontend.fingerprinted_files.contains(name));
        if !fingerprinted && let Some((path, name)) = named_file.clone() {
            if req.method() != http::Method::GET && req.method() != http::Method::HEAD {
                return Ok(Response::builder()
                    .status(StatusCode::METHOD_NOT_ALLOWED)
                    .header(http::header::ALLOW, "GET,HEAD")
                    .body(full_body(Bytes::new()))
                    .unwrap());
            }
            let registry = frontend_registry.clone();
            let mount = frontend.mount_path.clone();
            let root = root.clone();
            let now = tokio::time::Instant::now();
            let task = tokio::task::spawn_blocking(move || {
                let url = format!("{}/{}", mount.trim_end_matches('/'), name);
                let variant = matches!(
                    mount.as_str(),
                    "/" | OFFICE_ADDIN_MOUNT_PATH | OFFICE_ADDIN_LEGACY_MOUNT_PATH
                )
                .then(|| crate::favicon::Variant::from_filename(&name))
                .flatten();
                registry.assets.load(&url, variant, now, || {
                    if let Some(candidates) = registry.branding.served_candidates(&url) {
                        return Ok((candidates?, true));
                    }
                    Ok((
                        vec![
                            crate::distribution::branding::LocalFile::new(&root, path.clone()),
                            crate::distribution::branding::LocalFile::bundle_link(path),
                        ],
                        false,
                    ))
                })
            })
            .await;
            match task {
                Ok(Ok(Some(asset))) => {
                    return Ok(snapshot_response(
                        asset,
                        &req,
                        frontend.content_security_policy.as_ref(),
                    ));
                }
                Ok(Ok(None)) => {}
                Ok(Err(error)) if is_not_found(&error) => return Ok(not_found_response()),
                Ok(Err(error)) => {
                    tracing::warn!(%error, %request_path, "Could not serve frontend asset");
                    return Ok(internal_server_error_response());
                }
                Err(_) => return Ok(internal_server_error_response()),
            }
        }

        let mut frontend_environment = frontend.environment.clone();
        let component_kits = frontend.component_kits.clone();
        let import_map_json = frontend.import_map_json.clone();
        let content_security_policy = frontend.content_security_policy.clone();
        let should_inject_environment = frontend.inject_environment;
        let bundle_dir_path = root;
        let fallback_path = frontend
            .fallback_to_404
            .then(|| bundle_dir_path.join("404.html"));
        let req = rewrite_request_path(req, &frontend.mount_path);
        let etag_value = match &named_file {
            Some((path, _)) => frontend_registry.file_etags.etag_for(path).await,
            None => None,
        };
        let cache_control = cache_control_for_file(fingerprinted);
        if let Some(etag_value) = &etag_value
            && let Some(matched) = matching_entity_tag(client_etag.as_ref(), etag_value)
        {
            return Ok(not_modified_response(
                matched,
                cache_control,
                content_security_policy.as_ref(),
            ));
        }
        let req = prepare_file_request(req, etag_value.as_deref());

        // Create the static files service with the rewritten path if applicable
        let res = if let Some(rewritten_path) = rewritten_path {
            let rewritten_file_path = crate::latency::sync_span("frontend.canonicalize_rewrite")
                .in_scope(|| {
                    PathBuf::from(frontend.bundle_path.clone())
                        .join(rewritten_path.trim_start_matches('/'))
                        .canonicalize()
                        .unwrap()
                });
            ServeFile::new(rewritten_file_path.clone())
                .try_call(req)
                .await
                .unwrap()
        } else {
            // Copies made at build time are used only where the name changes
            // with the content, so a copy can never be older than its file.
            // That also keeps HTML, which is rewritten below, uncompressed here.
            let serve_dir = ServeDir::new(bundle_dir_path);
            let mut serve_dir = if fingerprinted {
                serve_dir.precompressed_br().precompressed_gzip()
            } else {
                serve_dir
            };
            match fallback_path {
                Some(fallback_path) => serve_dir
                    .not_found_service(ServeFile::new(fallback_path))
                    .try_call(req)
                    .await
                    .unwrap(),
                None => serve_dir.try_call(req).await.unwrap(),
            }
        };

        let headers = res.headers().clone();
        let is_html =
            headers.get(http::header::CONTENT_TYPE) == Some(&HeaderValue::from_static("text/html"));

        if is_html && should_inject_environment {
            let reloadable = reloadable.read().await;
            let start = start_environment(
                &frontend_registry.branding,
                reloadable.distribution_bundle.translation_locales(),
            );
            for (key, value) in voice_switch_environment(
                frontend_registry.configured_voices,
                reloadable.voice_switches,
            )
            .into_iter()
            .chain(start)
            {
                frontend_environment
                    .additional_environment
                    .insert(key.to_string(), value);
            }
            frontend_environment.additional_environment.insert(
                "BROWSER_INBOX_ENABLED".into(),
                Value::Bool(
                    reloadable.release_notes.enabled
                        || frontend_environment
                            .additional_environment
                            .get(FRONTEND_ENV_KEY_SCHEDULED_ENABLED)
                            == Some(&Value::Bool(true)),
                ),
            );
            drop(reloadable);
            // The web app only: the add-in panes keep their host's look and
            // search their own platform folder first, and the desktop app's
            // windows load a package.
            if frontend.mount_path == MAIN_FRONTEND_MOUNT_PATH {
                let registry = frontend_registry.clone();
                let now = tokio::time::Instant::now();
                let theme = tokio::task::spawn_blocking(move || registry.start_theme(now))
                    .await
                    .unwrap_or_default();
                for (key, value) in theme {
                    frontend_environment
                        .additional_environment
                        .insert(key.into(), value);
                }
            }
            if let Some(base) = frontend_environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_FAVICON_PATH)
                .and_then(Value::as_str)
                .filter(|url| !external_icon_url(url))
                .and_then(|url| url.strip_suffix("/favicon.svg"))
            {
                let (registry, base) = (frontend_registry.clone(), base.to_owned());
                let now = tokio::time::Instant::now();
                frontend_environment.missing_icons =
                    tokio::task::spawn_blocking(move || registry.missing_icons(&base, now))
                        .await
                        .unwrap_or_default();
            }
            // HTML files: inject environment variables and prevent caching (for auth)
            let mut res = res.map(move |body| {
                let body_bytes = body.map_err(Into::into).boxed_unsync();
                // Inject variables into HTML files
                body_bytes
                    .map_frame(move |frame| {
                        frame.map_data({
                            let value = frontend_environment.clone();
                            let component_kits = component_kits.clone();
                            let import_map_json = import_map_json.clone();
                            move |bytes| {
                                let mut output = Vec::with_capacity(bytes.len() * 2);
                                inject_environment_script_tag(
                                    bytes.as_ref(),
                                    &mut output,
                                    &value,
                                    &component_kits,
                                    import_map_json.as_deref(),
                                )
                                .unwrap();
                                output.into()
                            }
                        })
                    })
                    .boxed_unsync()
            });
            // Remove content-length, as we are extending the body, and with the smaller original content-length,
            // some clients stop reading before the end of the response.
            res.headers_mut().remove(http::header::CONTENT_LENGTH);
            // Prevent caching, or otherwise Cache might prevent proper auth.
            res.headers_mut().insert(
                http::header::CACHE_CONTROL,
                HeaderValue::from_static("no-cache, no-store, must-revalidate, private"),
            );
            res.headers_mut()
                .insert(http::header::PRAGMA, HeaderValue::from_static("no-cache"));
            res.headers_mut()
                .insert(http::header::EXPIRES, HeaderValue::from_static("0"));
            insert_content_security_policy(res.headers_mut(), content_security_policy.as_ref());

            Ok(res)
        } else {
            let mut res = box_file_response(res);
            apply_file_cache_headers(&mut res, etag_value.as_deref(), cache_control);
            insert_content_security_policy(res.headers_mut(), content_security_policy.as_ref());

            Ok(res)
        }
    }
}

impl erato_memory::HeapSize for FrontedEnvironment {
    fn heap_size(&self, c: &mut erato_memory::Context) {
        c.estimated(
            self.additional_environment.iter().count() * std::mem::size_of::<(String, Value)>(),
        );
        for (key, value) in self.additional_environment.iter() {
            key.heap_size(c);
            value.heap_size(c);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::DisclaimerConfig;
    use std::path::PathBuf;

    #[test]
    fn disclaimers_frontend_html_exposes_only_tab_visibility() {
        let mut config = AppConfig::default();
        for (enabled, populated, expected) in [
            (false, false, false),
            (true, false, false),
            (false, true, false),
            (true, true, true),
        ] {
            config.disclaimers.enable_settings_tab = enabled;
            config.disclaimers.disclaimers.clear();
            if populated {
                config.disclaimers.disclaimers.insert(
                    "fixture-notice-id".into(),
                    DisclaimerConfig {
                        title: "Fixture notice title".into(),
                        content: "Fixture notice body".into(),
                    },
                );
            }
            for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
                let environment = build_frontend_environment(&config, kind);
                let mut html = Vec::new();
                inject_environment_script_tag(
                    b"<html><head></head><body></body></html>",
                    &mut html,
                    &environment,
                    &[],
                    None,
                )
                .unwrap();
                let html = String::from_utf8(html).unwrap();
                assert!(html.contains(&format!("window.DISCLAIMERS_TAB_ENABLED = {expected};")));
                assert!(!html.contains("fixture-notice-id"));
                assert!(!html.contains("Fixture notice title"));
                assert!(!html.contains("Fixture notice body"));
            }
        }
    }

    #[test]
    fn direct_organization_sharing_is_exposed_to_the_frontend() {
        let mut config = AppConfig::default();
        let configured = serde_json::from_value(serde_json::json!({
            "enable_direct_organization_sharing": false
        }))
        .unwrap();
        let default = serde_json::from_value(serde_json::json!({})).unwrap();

        for (assistants, expected) in [
            (config.assistants.clone(), true),
            (default, true),
            (configured, false),
        ] {
            config.assistants = assistants;
            let environment = build_frontend_environment(&config, FrontendKind::Web);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_ASSISTANTS_ENABLE_DIRECT_ORGANIZATION_SHARING),
                Some(&Value::Bool(expected))
            );
        }
    }

    #[test]
    fn scheduled_page_follows_the_delivery_executor() {
        let mut config = AppConfig::default();
        for enabled in [true, false] {
            config.scheduled_deliveries.enabled = enabled;
            let environment = build_frontend_environment(&config, FrontendKind::Web);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_SCHEDULED_ENABLED),
                Some(&Value::Bool(enabled))
            );
        }
    }

    #[test]
    fn end_of_turn_silence_reaches_web_and_office_addin() {
        let mut config = AppConfig::default();
        for (silence_ms, kind) in [
            (1800, FrontendKind::Web),
            (1200, FrontendKind::Web),
            (1200, FrontendKind::OfficeAddin),
        ] {
            config.audio_conversational.end_of_turn_silence_ms = silence_ms;
            config.audio_conversational.card_end_of_turn_silence_ms = silence_ms - 500;
            let environment = build_frontend_environment(&config, kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_END_OF_TURN_SILENCE_MS),
                Some(&Value::Number(silence_ms.into()))
            );
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_CARD_END_OF_TURN_SILENCE_MS),
                Some(&Value::Number((silence_ms - 500).into()))
            );
        }
    }

    #[test]
    fn hesitations_per_language_reach_web_and_office_addin_with_the_shared_list() {
        let mut config = AppConfig::default();
        config.audio_conversational.hesitation_words = vec!["erm".into()];
        config.audio_conversational.hesitation_words_replace_base = true;
        config.audio_conversational.hesitations =
            std::collections::HashMap::from([("fr".to_string(), vec!["euh".to_string()])]);
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&config, kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATIONS),
                Some(&serde_json::json!({"fr": ["erm", "euh"]}))
            );
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATION_WORDS),
                Some(&serde_json::json!(["erm"]))
            );
        }
    }

    #[test]
    fn stop_words_reach_web_and_office_addin_as_the_voice_commands_have_them() {
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&AppConfig::default(), kind);
            let stop_words = environment
                .additional_environment
                .get("AUDIO_CONVERSATIONAL_STOP_WORDS")
                .expect("stop words for the web app");
            assert_stop_words(stop_words);
        }
    }

    fn assert_stop_words(stop_words: &Value) {
        for language in ["de", "en"] {
            let stop = stop_words[language]["stop"]
                .as_array()
                .expect("a stop list");
            for phrase in ["stopp", "hoer auf", "wait"] {
                assert!(
                    stop.contains(&Value::String(phrase.to_string())),
                    "{language} lacks {phrase:?}"
                );
            }
            let fillers = stop_words[language]["fillers"].as_array().expect("fillers");
            assert!(fillers.contains(&Value::String("bitte".to_string())));
        }
    }

    #[test]
    fn listening_words_reach_web_and_office_addin_a_package_list_replacing_the_base() {
        let mut config = AppConfig::default();
        config.audio_conversational.listening_words = std::collections::HashMap::from([
            ("de".to_string(), vec!["genau".to_string()]),
            ("fr".to_string(), vec!["d'accord".to_string()]),
        ]);
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&config, kind);
            let listening = environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_LISTENING_WORDS)
                .expect("listening words");
            assert_eq!(listening["de"], serde_json::json!(["genau"]));
            assert_eq!(listening["fr"], serde_json::json!(["d'accord"]));
            assert!(
                listening["en"]
                    .as_array()
                    .is_some_and(|words| words.contains(&serde_json::json!("yeah")))
            );
        }
    }

    #[test]
    fn minimum_speech_and_voice_start_reach_web_and_office_addin() {
        let mut config = AppConfig::default();
        config.audio_conversational.min_speech_ms = 300;
        config.audio_conversational.card_min_speech_ms = 96;
        config.audio_conversational.voice_start_buffer_ms = 0;
        config.audio_conversational.voice_start_max_wait_ms = 500;
        config.audio_conversational.hesitation_words = vec!["euh".into()];
        config.audio_conversational.hesitation_words_replace_base = true;
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&config, kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_HESITATION_WORDS),
                Some(&serde_json::json!(["euh"]))
            );
            for (key, value) in [
                (FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_MIN_SPEECH_MS, 300),
                (FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_CARD_MIN_SPEECH_MS, 96),
                (
                    FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_VOICE_START_BUFFER_MS,
                    0,
                ),
                (
                    FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_VOICE_START_MAX_WAIT_MS,
                    500,
                ),
            ] {
                assert_eq!(
                    environment.additional_environment.get(key),
                    Some(&Value::Number(value.into())),
                    "{key}"
                );
            }
        }
    }

    #[test]
    fn talk_over_voice_reaches_web_and_office_addin() {
        let mut config = AppConfig::default();
        for (enabled, min_speech_ms, kind) in [
            (false, 500, FrontendKind::Web),
            (true, 700, FrontendKind::Web),
            (true, 700, FrontendKind::OfficeAddin),
        ] {
            config.audio_conversational.talk_over_voice = enabled;
            config.audio_conversational.talk_over_voice_min_speech_ms = min_speech_ms;
            let environment = build_frontend_environment(&config, kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE),
                Some(&Value::Bool(enabled))
            );
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_TALK_OVER_VOICE_MIN_SPEECH_MS),
                Some(&Value::Number(min_speech_ms.into()))
            );
        }
    }

    #[test]
    fn approval_voice_commands_switch_reaches_web_and_office_addin() {
        let mut config = AppConfig::default();
        for (enabled, kind) in [
            (false, FrontendKind::Web),
            (true, FrontendKind::Web),
            (true, FrontendKind::OfficeAddin),
        ] {
            config.approval_voice_commands.enabled = enabled;
            let environment = build_frontend_environment(&config, kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get("APPROVAL_VOICE_COMMANDS_ENABLED"),
                Some(&Value::Bool(enabled))
            );
        }
    }

    #[test]
    fn deciding_by_voice_reaches_the_web_only_with_voice_commands_on() {
        for (enabled, decisions, expected) in [
            (false, true, false),
            (true, false, false),
            (true, true, true),
        ] {
            let mut config = AppConfig::default();
            config.approval_voice_commands.enabled = enabled;
            config.approval_voice_decisions.enabled = decisions;
            let environment = build_frontend_environment(&config, FrontendKind::Web);
            assert_eq!(
                environment
                    .additional_environment
                    .get("APPROVAL_VOICE_DECISIONS_ENABLED"),
                Some(&Value::Bool(expected))
            );
        }
    }

    #[test]
    fn the_page_gets_the_live_voice_switches_not_the_startup_ones() {
        let live = VoiceSwitches {
            conversational: true,
            read_aloud: true,
            voice_commands: true,
            voice_decisions: false,
        };
        let environment: std::collections::HashMap<_, _> =
            voice_switch_environment(ConfiguredVoices::default(), live)
                .into_iter()
                .collect();
        assert_eq!(
            environment[FRONTEND_ENV_KEY_AUDIO_CONVERSATIONAL_ENABLED],
            Value::Bool(true)
        );
        assert_eq!(
            environment["APPROVAL_VOICE_COMMANDS_ENABLED"],
            Value::Bool(true)
        );
        assert_eq!(
            environment["APPROVAL_VOICE_DECISIONS_ENABLED"],
            Value::Bool(false)
        );
        // Without a voice configured, switching speech on speaks nothing.
        assert_eq!(environment["SPEECH_ENABLED"], Value::Bool(false));
        assert_eq!(environment["READ_ALOUD_ENABLED"], Value::Bool(false));
        let voices = ConfiguredVoices {
            conversational: true,
            read_aloud: true,
        };
        let spoken: std::collections::HashMap<_, _> =
            voice_switch_environment(voices, live).into_iter().collect();
        assert_eq!(spoken["SPEECH_ENABLED"], Value::Bool(true));
        assert_eq!(spoken["READ_ALOUD_ENABLED"], Value::Bool(true));
    }

    #[tokio::test]
    async fn a_served_page_carries_the_switches_of_the_last_reload() {
        use ::axum::{Extension, body::Body, http::Request};
        use http_body_util::BodyExt;
        let dir = tempfile::tempdir().unwrap();
        let web = dir.path().join("web");
        std::fs::create_dir_all(&web).unwrap();
        std::fs::write(
            web.join("index.html"),
            "<html><head></head><body></body></html>",
        )
        .unwrap();
        std::fs::write(web.join("404.html"), "Not Found").unwrap();
        let mut config = AppConfig::default();
        config.frontend.web_frontend_bundle_path = web.display().to_string();
        let distribution = Distribution::load(&config);
        let registry = std::sync::Arc::new(build_frontend_registry(
            &config,
            &distribution,
            &Default::default(),
        ));
        let reloadable = std::sync::Arc::new(crate::distribution::runtime::Reloadable::new(
            crate::distribution::runtime::ReloadableAppState::new(
                &config,
                &distribution,
                crate::services::mcp_manager::McpServers::new(&config),
            ),
        ));
        let page = || async {
            let response = serve_files_with_script(
                Extension(registry.clone()),
                Extension(reloadable.clone()),
                Request::builder()
                    .uri("/index.html")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
            String::from_utf8(
                response
                    .into_body()
                    .collect()
                    .await
                    .unwrap()
                    .to_bytes()
                    .to_vec(),
            )
            .unwrap()
        };
        assert!(
            page()
                .await
                .contains("window.APPROVAL_VOICE_COMMANDS_ENABLED = false;")
        );

        let switched = VoiceSwitches {
            voice_commands: true,
            voice_decisions: true,
            ..VoiceSwitches::from_app_config(&config)
        };
        reloadable.write().await.voice_switches = switched;
        let served = page().await;
        assert!(
            served.contains("window.APPROVAL_VOICE_COMMANDS_ENABLED = true;"),
            "{served}"
        );
        assert!(
            served.contains("window.APPROVAL_VOICE_DECISIONS_ENABLED = true;"),
            "{served}"
        );
    }

    #[test]
    fn the_start_environment_lists_the_translation_files_that_exist() {
        use serde_json::json;
        use std::collections::HashMap;
        let dir = tempfile::tempdir().unwrap();
        let theme = dir.path().join("web/custom-theme/acme");
        std::fs::create_dir_all(theme.join("locales/de")).unwrap();
        std::fs::write(theme.join("locales/de/messages.po"), "").unwrap();
        let mut config = AppConfig::default();
        config.frontend.web_frontend_bundle_path = dir.path().join("web").display().to_string();
        config.frontend.theme = Some("acme".into());
        let branding = crate::distribution::branding::BrandingAssets::from_config(&config);

        let start: HashMap<_, _> = start_environment(&branding, vec!["fr"])
            .into_iter()
            .collect();
        assert_eq!(start["THEME_TRANSLATION_LOCALES"], json!(["de"]));
        assert_eq!(start["TRANSLATION_OVERRIDE_LOCALES"], json!(["fr"]));
    }

    #[test]
    fn injected_values_cannot_end_the_script_tag() {
        use serde_json::json;
        let mut env = FrontedEnvironment::default();
        env.additional_environment
            .insert("TEXT".into(), json!("</script><script>alert(1)</script>"));
        let mut output = Vec::new();
        inject_environment_script_tag(b"<html><head></head></html>", &mut output, &env, &[], None)
            .unwrap();
        let html = String::from_utf8(output).unwrap();
        assert!(
            html.contains(r#"window.TEXT = "\u003c/script>\u003cscript>alert(1)\u003c/script>";"#),
            "{html}"
        );
    }

    #[test]
    fn approval_speech_sentences_reach_the_frontend_when_set() {
        let mut config = AppConfig::default();
        let get = |config: &AppConfig| {
            build_frontend_environment(config, FrontendKind::Web)
                .additional_environment
                .get("APPROVAL_SPEECH_SENTENCES")
                .cloned()
        };
        assert_eq!(get(&config), None);
        config.approval_speech.sentences = std::collections::HashMap::from([(
            "de".to_string(),
            std::collections::HashMap::from([(
                "changed".to_string(),
                "{field} geht {from} {to}.".to_string(),
            )]),
        )]);
        assert_eq!(
            get(&config),
            Some(serde_json::json!({"de": {"changed": "{field} geht {from} {to}."}}))
        );
    }

    #[test]
    fn approval_speech_words_reach_web_and_office_addin_merged_when_set() {
        let mut config = AppConfig::default();
        let get = |config: &AppConfig, kind| {
            build_frontend_environment(config, kind)
                .additional_environment
                .get("APPROVAL_SPEECH_WORDS")
                .cloned()
        };
        assert_eq!(get(&config, FrontendKind::Web), None);
        config.approval_speech.words = std::collections::HashMap::from([(
            "fr".to_string(),
            erato_config::approval_speech_words::ApprovalSpeechWords {
                full_card: Some(true),
                numbers: vec!["zéro".into(), "un".into()],
                ..Default::default()
            },
        )]);
        let built_in = serde_json::to_value(
            erato_config::approval_speech_words::language_base().approval_speech_words,
        )
        .unwrap();
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let words = get(&config, kind).expect("spoken card words");
            assert_eq!(words["fr"]["full_card"], Value::Bool(true));
            assert_eq!(words["fr"]["locale"], serde_json::json!("fr"));
            assert_eq!(words["fr"]["numbers"], serde_json::json!(["zéro", "un"]));
            assert_eq!(words["de"], built_in["de"]);
        }
    }

    #[test]
    fn confirmation_phrases_reach_web_and_office_addin_checked_when_set() {
        let mut config = AppConfig::default();
        let get = |config: &AppConfig, kind| {
            build_frontend_environment(config, kind)
                .additional_environment
                .get("APPROVAL_VOICE_PHRASES")
                .cloned()
        };
        assert_eq!(get(&config, FrontendKind::Web), None);
        let phrase = |phrase: &str| erato_config::confirmation_phrases::ConfirmationPhraseConfig {
            phrase: phrase.to_string(),
            ..Default::default()
        };
        config.approval_voice_decisions.phrases = std::collections::HashMap::from([
            ("fr".to_string(), phrase("Je confirme l'action")),
            ("es".to_string(), phrase("Sí")),
        ]);
        let words = |words: &[&str]| words.iter().map(|word| word.to_string()).collect();
        config.approval_voice_commands.words = std::collections::HashMap::from([(
            "fr".to_string(),
            erato_config::voice_command_words::VoiceCommandWordLists {
                yes_particles: words(&["oui"]),
                casual_approvals: words(&["d'accord"]),
                ..Default::default()
            },
        )]);
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            assert_eq!(
                get(&config, kind),
                Some(serde_json::json!({
                    "de": "Ich bestätige",
                    "en": "I confirm",
                    "fr": "Je confirme l'action",
                }))
            );
        }
    }

    #[test]
    fn spoken_number_words_reach_the_frontend_when_set() {
        let mut config = AppConfig::default();
        let get = |config: &AppConfig| {
            build_frontend_environment(config, FrontendKind::Web)
                .additional_environment
                .get("SPOKEN_NUMBER_WORDS")
                .cloned()
        };
        assert_eq!(get(&config), None);
        config.spoken_number_words = std::collections::HashMap::from([(
            "de".to_string(),
            erato_config::config::SpokenNumberWordsConfig {
                numbers: std::collections::HashMap::from([("zwanzig".to_string(), 20)]),
                joiners: vec!["und".to_string()],
                ..Default::default()
            },
        )]);
        let words = get(&config).expect("number words");
        assert_eq!(words["de"]["numbers"], serde_json::json!({"zwanzig": 20}));
        assert_eq!(words["de"]["joiners"], serde_json::json!(["und"]));
    }

    #[test]
    fn teams_app_name_is_exposed_only_with_the_bot() {
        let mut config = AppConfig::default();
        config.integrations.ms_office.teams.manifest.short_name = "Hugo".into();
        let environment = build_frontend_environment(&config, FrontendKind::Web);
        assert_eq!(
            environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_TEAMS_APP_NAME),
            None
        );

        config.integrations.ms_office.teams.bot.enabled = true;
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&config, kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_TEAMS_APP_NAME),
                Some(&Value::String("Hugo".into()))
            );
        }
    }

    #[test]
    fn sharepoint_file_search_toggle_is_exposed_to_frontends() {
        let mut config = AppConfig::default();
        assert!(config.integrations.sharepoint.file_search_enabled);
        for enabled in [true, false] {
            config.integrations.sharepoint.file_search_enabled = enabled;
            let environment = build_frontend_environment(&config, FrontendKind::Web);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_SHAREPOINT_FILE_SEARCH_ENABLED),
                Some(&Value::Bool(enabled))
            );
        }
    }

    #[tokio::test]
    async fn office_branding_is_served_at_stable_urls_with_actual_content_types() {
        use ::axum::{Extension, body::Body, http::Request};
        use http_body_util::BodyExt;
        let dir = tempfile::tempdir().unwrap();
        let theme = dir.path().join("web/custom-theme/acme");
        std::fs::create_dir_all(&theme).unwrap();
        std::fs::create_dir_all(dir.path().join("office")).unwrap();
        image::RgbaImage::new(4, 2)
            .save(theme.join("icon.png"))
            .unwrap();
        std::fs::write(theme.join("theme.json"), br#"{"name":"Acme","theme":{}}"#).unwrap();
        std::fs::create_dir_all(theme.join("locales/en")).unwrap();
        std::fs::write(theme.join("locales/en/messages.po"), "msgid \"\"\nmsgstr \"\"\n\"Language: en\\n\"\n\nmsgid \"branding.assistant_name\"\nmsgstr \"Acme\"\n").unwrap();
        let mut config = AppConfig::default();
        config.frontend.theme = Some("acme".into());
        config.frontend.web_frontend_bundle_path = dir.path().join("web").display().to_string();
        config.frontend.favicon_path = "/public/common/custom-theme/acme/icon.png".into();
        config.frontend.translation_po_compilation_mode =
            crate::config::TranslationPoCompilationMode::JustInTime;
        config.integrations.ms_office.addin.enabled = true;
        config.integrations.ms_office.addin.frontend_bundle_path =
            dir.path().join("office").display().to_string();
        config
            .integrations
            .ms_office
            .addin
            .manifest
            .icon_source_path = Some("./icon.png".into());
        let distribution = Distribution::load(&config);
        let registry = std::sync::Arc::new(build_frontend_registry(
            &config,
            &distribution,
            &Default::default(),
        ));
        let reloadable = std::sync::Arc::new(crate::distribution::runtime::Reloadable::new(
            crate::distribution::runtime::ReloadableAppState::new(
                &config,
                &distribution,
                crate::services::mcp_manager::McpServers::new(&config),
            ),
        ));
        for (asset, content_type, expected) in [
            ("theme.json", "application/json", "Acme"),
            ("locales/en/messages.json", "application/json", "Acme"),
        ] {
            let response = serve_files_with_script(
                Extension(registry.clone()),
                Extension(reloadable.clone()),
                Request::builder()
                    .uri(format!("/public/common/custom-theme/acme/{asset}"))
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
            assert_eq!(response.status(), 200);
            assert_eq!(response.headers()["content-type"], content_type);
            assert!(
                String::from_utf8(
                    response
                        .into_body()
                        .collect()
                        .await
                        .unwrap()
                        .to_bytes()
                        .to_vec()
                )
                .unwrap()
                .contains(expected)
            );
        }
        for mount in [OFFICE_ADDIN_MOUNT_PATH, OFFICE_ADDIN_LEGACY_MOUNT_PATH] {
            for asset in [
                "favicon.svg",
                "favicon.ico",
                "assets/color-icon-192x192.png",
            ] {
                let response = serve_files_with_script(
                    Extension(registry.clone()),
                    Extension(reloadable.clone()),
                    Request::builder()
                        .uri(format!("{mount}/{asset}"))
                        .body(Body::empty())
                        .unwrap(),
                )
                .await
                .unwrap();
                assert_eq!(response.status(), 200);
                let mime = crate::favicon::Variant::from_filename(asset)
                    .map_or("image/png", |v| v.media_type());
                assert_eq!(response.headers()["content-type"], mime);
                assert_eq!(response.headers()["cache-control"], "no-cache");
                let bytes = response.into_body().collect().await.unwrap().to_bytes();
                if asset == "favicon.svg" {
                    assert!(
                        std::str::from_utf8(&bytes)
                            .unwrap()
                            .contains("data:image/png;base64,")
                    );
                } else {
                    image::load_from_memory(&bytes).unwrap();
                }
            }
        }
        let environment = build_frontend_environment(&config, FrontendKind::OfficeAddin);
        let input = br#"<html><head><link rel="icon" href="/old.ico"></head></html>"#;
        let mut output = Vec::new();
        inject_environment_script_tag(input, &mut output, &environment, &[], None).unwrap();
        assert!(
            String::from_utf8(output)
                .unwrap()
                .contains(r#"href="/public/platform-office-addin/favicon.ico""#)
        );
    }

    #[test]
    fn typed_branding_overrides_legacy_values_on_every_frontend() {
        let mut config = AppConfig::default();
        config.frontend.logo_path = Some("/typed.svg".into());
        config.frontend.logo_dark_path = Some("/typed-dark.svg".into());
        config.frontend.assistant_avatar_path = Some("/typed-avatar.svg".into());
        for (key, expected) in [
            ("THEME_LOGO_PATH", "/typed.svg"),
            ("THEME_LOGO_DARK_PATH", "/typed-dark.svg"),
            ("THEME_ASSISTANT_AVATAR_PATH", "/typed-avatar.svg"),
        ] {
            config
                .frontend
                .additional_environment
                .insert(key.into(), Value::String("/legacy.svg".into()));
            for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
                let mut output = Vec::new();
                inject_environment_script_tag(
                    b"<html><head></head></html>",
                    &mut output,
                    &build_frontend_environment(&config, kind),
                    &[],
                    None,
                )
                .unwrap();
                let output = String::from_utf8(output).unwrap();
                assert!(output.contains(&format!("window.{key} = \"{expected}\";")));
                assert!(!output.contains(&format!("window.{key} = \"/legacy.svg\";")));
            }
        }
    }

    #[test]
    fn branding_overview_exposes_manifest_urls_but_not_local_sources() {
        let mut config = AppConfig::default();
        config.integrations.ms_office.addin.enabled = true;
        config.integrations.ms_office.addin.manifest.icon_path =
            "https://example.com/icon.png".into();
        config
            .integrations
            .ms_office
            .addin
            .manifest
            .icon_source_path = Some("private-source.png".into());
        config.integrations.ms_office.teams.manifest.outline_icon =
            "assets/custom-outline.png".into();
        for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let env = build_frontend_environment(&config, kind);
            let overview = env.additional_environment.get("BRANDING_OVERVIEW").unwrap();
            assert_eq!(overview["officeEnabled"], true);
            assert_eq!(overview["office"]["icon"], "https://example.com/icon.png");
            assert_eq!(overview["teams"]["outline"], "assets/custom-outline.png");
            assert!(!overview.to_string().contains("private-source.png"));
        }
    }

    #[test]
    fn local_favicon_sources_publish_the_generated_variant_urls() {
        let mut config = AppConfig::default();
        for path in ["/favicon.svg", "/public/common/custom-theme/acme/icon.png"] {
            config.frontend.favicon_path = path.to_string();
            let environment = build_frontend_environment(&config, FrontendKind::Web);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_FAVICON_PATH),
                Some(&Value::String("/favicon.svg".into()))
            );
            let input = br#"<html><head><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple.png"></head></html>"#;
            let mut output = Vec::new();
            inject_environment_script_tag(input, &mut output, &environment, &[], None).unwrap();
            let output = String::from_utf8(output).unwrap();
            assert!(output.contains(r#"href="/favicon.ico" sizes="any""#));
            assert!(output.contains(r#"href="/favicon.svg" type="image/svg+xml""#));
            assert!(output.contains(r#"rel="apple-touch-icon" href="/apple-touch-icon.png""#));
        }
    }

    #[test]
    fn mcp_visibility_inherits_and_overrides_for_both_frontends() {
        for parent in [false, true] {
            for chat in [None, Some(false), Some(true)] {
                for assistant in [None, Some(false), Some(true)] {
                    let mut config = AppConfig::default();
                    config.mcp_servers_global.show_frontend_tab = parent;
                    config.mcp_servers_global.show_in_chat_input = chat;
                    config.mcp_servers_global.show_in_assistant_editor = assistant;
                    for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
                        let environment = build_frontend_environment(&config, kind);
                        for (key, expected) in [
                            (FRONTEND_ENV_KEY_MCP_SERVERS_TAB_ENABLED, parent),
                            (
                                FRONTEND_ENV_KEY_MCP_SERVERS_IN_CHAT_INPUT_ENABLED,
                                chat.unwrap_or(parent),
                            ),
                            (
                                FRONTEND_ENV_KEY_MCP_SERVERS_IN_ASSISTANT_EDITOR_ENABLED,
                                assistant.unwrap_or(parent),
                            ),
                        ] {
                            assert_eq!(
                                environment.additional_environment.get(key),
                                Some(&Value::Bool(expected))
                            );
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn desktop_sidecar_endpoint_matches_bootstrap_for_both_frontends() {
        let mut config = AppConfig::default();
        config.desktop_sidecar.port = Some(23124);
        config.desktop_sidecar.launch_suffix = Some("-staging".into());
        config.frontend.additional_environment.insert(
            "DESKTOP_SIDECAR_URL".into(),
            Value::String("http://127.0.0.1:23123/erato/sidecar/rpc".into()),
        );
        for tls in [false, true] {
            config.desktop_sidecar.tls.certificate_pem =
                tls.then(|| "configured certificate".into());
            let scheme = if tls { "https" } else { "http" };
            for kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
                let environment = build_frontend_environment(&config, kind);
                assert_eq!(
                    environment
                        .additional_environment
                        .get("DESKTOP_SIDECAR_WINDOWS_LAUNCH_SCHEME"),
                    Some(&Value::String("erato-launch-staging".into()))
                );
                let values: Vec<_> = environment
                    .additional_environment
                    .iter()
                    .filter(|(key, _)| key.as_str() == "DESKTOP_SIDECAR_URL")
                    .map(|(_, value)| value.clone())
                    .collect();
                assert_eq!(
                    values,
                    vec![Value::String(format!(
                        "{scheme}://127.0.0.1:23124/erato/sidecar/rpc"
                    ))]
                );
            }
        }
    }

    #[test]
    fn office_addin_default_settings_are_only_emitted_to_the_office_addin() {
        let mut config = AppConfig::default();
        assert_eq!(
            build_frontend_environment(&config, FrontendKind::OfficeAddin)
                .additional_environment
                .get(FRONTEND_ENV_KEY_MS_OFFICE_ADDIN_DEFAULT_SETTINGS),
            Some(&serde_json::json!({
                "mode": "ask",
                "pictures_per_answer": 6,
                "compose_inherits_from_read": true,
                "word_include_document": true,
                "word_apply": {
                    "pc": {"in_place": true, "whole_document_import": "allowed", "package_read": true},
                    "mac": {"in_place": true, "whole_document_import": "allowed", "package_read": true},
                    "web": {"in_place": true, "whole_document_import": "off", "package_read": true},
                },
                "comment_label": "Erato AI:",
                "comment_author": "user",
                "comment_author_enforced": false,
                "comment_assistant_author": "Erato (AI) for {user}",
                "comment_writes": {
                    "add": null,
                    "respond": null,
                    "modify": null,
                    "assistant_author": null,
                    "max_rows": {"add": null, "respond": null, "modify": null},
                },
                "powerpoint_limits": {
                    "changes_per_call": null,
                    "slides_per_inserted_file": null,
                    "slide_pictures_per_answer": null,
                    "layouts_per_read": null,
                    "kb_per_template_picture": null,
                    "kb_template_pictures_total": null,
                    "kb_per_inserted_file": null,
                    "kb_per_master_file": null,
                    "template_file_timeout_ms": null,
                    "template_copies_per_pane": null,
                    "footer_evidence_slides": null,
                    "footer_majority_percent": null,
                    "characters_per_footer": null,
                },
                "powerpoint_fit": {
                    "min_title_pt": null,
                    "min_text_pt": null,
                    "min_small_text_pt": null,
                    "min_size_share_permille": null,
                    "slack_lines": null,
                    "even_out": null,
                    "title_group_min_share_permille": null,
                    "title_size_spread_tenth_pt": null,
                    "title_position_tenth_pt": null,
                    "slides_compared": null,
                    "face_factors": {},
                },
                "powerpoint_layout_roles": {
                    "weights": {
                        "type": null,
                        "body": null,
                        "agenda_grid": null,
                        "two_bodies": null,
                        "big_title": null,
                        "field_under_title": null,
                        "picture": null,
                        "chart_or_table": null,
                        "free_area": null,
                        "order": null,
                    },
                },
            }))
        );

        let default_settings = &mut config.integrations.ms_office.addin.default_settings;
        default_settings.mode = crate::config::MsOfficeAddinSessionMode::Resume;
        default_settings.compose_inherits_from_read = false;
        default_settings.word_include_document = false;
        default_settings.word_apply.mac.in_place = Some(false);
        default_settings.word_apply.web.whole_document_import =
            Some(crate::config::MsOfficeAddinWordWholeDocumentImport::Off);
        default_settings.word_apply.web.package_read = Some(false);
        default_settings.comment_label = "KI:".to_string();
        default_settings.comment_author = crate::config::MsOfficeAddinCommentAuthor::Assistant;
        default_settings.comment_author_enforced = true;
        default_settings.comment_assistant_author = "Erato (KI) für {user}".to_string();
        default_settings.comment_writes.respond =
            Some(crate::config::MsOfficeAddinCommentWriteMode::Copy);
        default_settings.comment_writes.assistant_author = Some(false);
        default_settings.comment_writes.max_rows.add = Some(10);
        default_settings.powerpoint_limits.changes_per_call = Some(80);
        default_settings.powerpoint_limits.slide_pictures_per_answer = Some(4);
        default_settings.powerpoint_limits.kb_per_inserted_file = Some(8192);
        default_settings.powerpoint_limits.footer_evidence_slides = Some(5);
        default_settings.powerpoint_layout_roles.weights.layout_type = Some(4);
        default_settings.powerpoint_fit.min_title_pt = Some(18);
        default_settings.powerpoint_fit.slack_lines = Some(0);
        default_settings.powerpoint_fit.even_out = Some(false);
        default_settings.powerpoint_fit.face_factors.insert(
            "Fictive Grotesk".to_string(),
            crate::config::MsOfficeAddinPowerPointFace {
                width_permille: Some(1050),
                line_height_permille: Some(1200),
                ..Default::default()
            },
        );
        assert_eq!(
            build_frontend_environment(&config, FrontendKind::OfficeAddin)
                .additional_environment
                .get(FRONTEND_ENV_KEY_MS_OFFICE_ADDIN_DEFAULT_SETTINGS),
            Some(&serde_json::json!({
                "mode": "resume",
                "pictures_per_answer": 6,
                "compose_inherits_from_read": false,
                "word_include_document": false,
                "word_apply": {
                    "pc": {"in_place": true, "whole_document_import": "allowed", "package_read": true},
                    "mac": {"in_place": false, "whole_document_import": "allowed", "package_read": true},
                    "web": {"in_place": true, "whole_document_import": "off", "package_read": false},
                },
                "comment_label": "KI:",
                "comment_author": "assistant",
                "comment_author_enforced": true,
                "comment_assistant_author": "Erato (KI) für {user}",
                "comment_writes": {
                    "add": null,
                    "respond": "copy",
                    "modify": null,
                    "assistant_author": false,
                    "max_rows": {"add": 10, "respond": null, "modify": null},
                },
                "powerpoint_limits": {
                    "changes_per_call": 80,
                    "slides_per_inserted_file": null,
                    "slide_pictures_per_answer": 4,
                    "layouts_per_read": null,
                    "kb_per_template_picture": null,
                    "kb_template_pictures_total": null,
                    "kb_per_inserted_file": 8192,
                    "kb_per_master_file": null,
                    "template_file_timeout_ms": null,
                    "template_copies_per_pane": null,
                    "footer_evidence_slides": 5,
                    "footer_majority_percent": null,
                    "characters_per_footer": null,
                },
                "powerpoint_fit": {
                    "min_title_pt": 18,
                    "min_text_pt": null,
                    "min_small_text_pt": null,
                    "min_size_share_permille": null,
                    "slack_lines": 0,
                    "even_out": false,
                    "title_group_min_share_permille": null,
                    "title_size_spread_tenth_pt": null,
                    "title_position_tenth_pt": null,
                    "slides_compared": null,
                    "face_factors": {
                        "Fictive Grotesk": {
                            "width_permille": 1050,
                            "bold_width_permille": null,
                            "line_height_permille": 1200,
                        },
                    },
                },
                "powerpoint_layout_roles": {
                    "weights": {
                        "type": 4,
                        "body": null,
                        "agenda_grid": null,
                        "two_bodies": null,
                        "big_title": null,
                        "field_under_title": null,
                        "picture": null,
                        "chart_or_table": null,
                        "free_area": null,
                        "order": null,
                    },
                },
            }))
        );
        assert!(
            !build_frontend_environment(&config, FrontendKind::Web)
                .additional_environment
                .contains_key(FRONTEND_ENV_KEY_MS_OFFICE_ADDIN_DEFAULT_SETTINGS)
        );
    }

    fn served_frontend(mount_path: &str, enabled: bool) -> ServedFrontend {
        ServedFrontend {
            bundle_path: "./public".to_string(),
            environment: FrontedEnvironment::default(),
            mount_path: mount_path.to_string(),
            enabled,
            fallback_to_404: true,
            inject_environment: true,
            component_kits: Vec::new(),
            rewrites: Vec::new(),
            content_security_policy: Some(HeaderValue::from_static("frame-ancestors 'self'")),
            import_map_json: None,
            fingerprinted_files: FingerprintedFiles::default(),
        }
    }

    fn content_security_policy_str(config: &AppConfig) -> Option<String> {
        build_content_security_policy(config)
            .and_then(|value| value.to_str().ok().map(ToOwned::to_owned))
    }

    #[test]
    fn content_security_policy_defaults_to_self_frame_ancestor() {
        let config = AppConfig::default();

        assert_eq!(
            content_security_policy_str(&config).as_deref(),
            Some("frame-ancestors 'self'")
        );
    }

    #[test]
    fn content_security_policy_includes_outlook_teams_and_word_when_office_addin_is_enabled() {
        let mut config = AppConfig::default();
        config.integrations.ms_office.addin.enabled = true;

        assert_eq!(
            content_security_policy_str(&config).as_deref(),
            Some(concat!(
                "frame-ancestors 'self'",
                " https://outlook.office.com https://outlook.cloud.microsoft",
                " https://teams.microsoft.com https://*.teams.microsoft.com",
                " https://*.microsoft365.com https://*.office.com https://*.cloud.microsoft",
                " https://outlook.office365.com https://outlook-sdf.office365.com",
                " https://*.officeapps.live.com https://*.sharepoint.com"
            ))
        );
    }

    #[test]
    fn content_security_policy_includes_extra_frame_ancestors() {
        let mut config = AppConfig::default();
        config.frontend.extra_frame_ancestors = vec![
            "https://outlook.cloud.microsoft".to_string(),
            " https://example.com ".to_string(),
            " ".to_string(),
        ];

        assert_eq!(
            content_security_policy_str(&config).as_deref(),
            Some("frame-ancestors 'self' https://outlook.cloud.microsoft https://example.com")
        );
    }

    #[test]
    fn content_security_policy_is_omitted_when_any_frame_ancestor_is_allowed() {
        let mut config = AppConfig::default();
        config.integrations.ms_office.addin.enabled = true;
        config.frontend.extra_frame_ancestors = vec!["https://example.com".to_string()];
        config.frontend.allow_any_frame_ancestor = true;

        assert_eq!(build_content_security_policy(&config), None);
    }

    #[test]
    fn error_report_template_and_environment_are_exposed_to_the_frontend() {
        let mut config = AppConfig {
            environment: "test-environment".to_string(),
            ..Default::default()
        };
        config.frontend.error_report.error_report_template =
            "environment={{environment}} error={{error}}".to_string();

        let env = build_frontend_environment(&config, FrontendKind::Web);

        assert!(env.additional_environment.iter().any(|(key, value)| {
            key == FRONTEND_ENV_KEY_ERROR_REPORT_TEMPLATE
                && value
                    == &Value::String("environment={{environment}} error={{error}}".to_string())
        }));
        assert!(env.additional_environment.iter().any(|(key, value)| {
            key == FRONTEND_ENV_KEY_ERROR_REPORT_ENVIRONMENT
                && value == &Value::String("test-environment".to_string())
        }));
    }

    #[test]
    fn file_count_limits_are_exposed_to_the_frontend() {
        let mut config = AppConfig::default();
        config.frontend.max_files = 7;
        config.assistants.max_files = 9;

        let environment = build_frontend_environment(&config, FrontendKind::Web);

        assert_eq!(
            environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_MAX_FILES_PER_MESSAGE),
            Some(&Value::Number(7.into()))
        );
        assert_eq!(
            environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_ASSISTANTS_MAX_FILES),
            Some(&Value::Number(9.into()))
        );
    }

    #[test]
    fn reduced_ui_controls_are_exposed_to_the_frontend() {
        for enabled in [true, false] {
            let mut config = AppConfig::default();
            config.frontend.enable_message_editing = enabled;
            config.frontend.enable_message_regeneration = enabled;
            config.frontend.enable_chat_history_filters = enabled;
            let environment = build_frontend_environment(&config, FrontendKind::Web);
            for key in [
                FRONTEND_ENV_KEY_MESSAGE_EDITING_ENABLED,
                FRONTEND_ENV_KEY_MESSAGE_REGENERATION_ENABLED,
                FRONTEND_ENV_KEY_CHAT_HISTORY_FILTERS_ENABLED,
            ] {
                assert_eq!(
                    environment.additional_environment.get(key),
                    Some(&Value::Bool(enabled))
                );
            }
        }
    }

    #[test]
    fn chat_input_empty_state_layout_is_exposed_to_the_frontend() {
        let default_environment =
            build_frontend_environment(&AppConfig::default(), FrontendKind::Web);
        assert_eq!(
            default_environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_CHAT_INPUT_EMPTY_STATE_LAYOUT),
            Some(&Value::String("centered".to_string()))
        );

        let mut config = AppConfig::default();
        config.frontend.chat_input_empty_state_layout = "bottom".to_string();
        let environment = build_frontend_environment(&config, FrontendKind::Web);
        assert_eq!(
            environment
                .additional_environment
                .get(FRONTEND_ENV_KEY_CHAT_INPUT_EMPTY_STATE_LAYOUT),
            Some(&Value::String("bottom".to_string()))
        );
    }

    /// The async gate is derived, so it must track `run_modes` rather than
    /// being a flag of its own that a deployment can set inconsistently.
    ///
    /// Both halves matter: a deployment with `async` configured but the whole
    /// task route off must not advertise it, and one with the route on but
    /// only `wait` offered must not either.
    #[test]
    fn delegation_tasks_allow_async_follows_run_modes() {
        let cases = [
            (false, false, false),
            (true, false, false),
            (false, true, false),
            (true, true, true),
        ];
        for (tasks_enabled, offers_async, expected) in cases {
            let mut config = AppConfig::default();
            config.delegation.tasks.enabled = tasks_enabled;
            config.delegation.tasks.run_modes = if offers_async {
                vec![
                    erato_config::config::TaskRunMode::Wait,
                    erato_config::config::TaskRunMode::Async,
                ]
            } else {
                vec![erato_config::config::TaskRunMode::Wait]
            };

            for frontend_kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
                let environment = build_frontend_environment(&config, frontend_kind);
                assert_eq!(
                    environment
                        .additional_environment
                        .get(FRONTEND_ENV_KEY_DELEGATION_TASKS_ALLOW_ASYNC),
                    Some(&Value::Bool(expected)),
                    "enabled={tasks_enabled} offers_async={offers_async} on {frontend_kind:?}"
                );
            }
        }
    }

    #[test]
    fn assistant_description_display_is_injected_for_both_frontends() {
        for mode in ["none", "truncated", "full"] {
            let mut config = AppConfig::default();
            config.assistants.tools_menu_description_display =
                serde_json::from_value(Value::String(mode.to_string())).unwrap();
            for frontend_kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
                let environment = build_frontend_environment(&config, frontend_kind);
                assert_eq!(
                    environment
                        .additional_environment
                        .get("ASSISTANTS_TOOLS_MENU_DESCRIPTION_DISPLAY"),
                    Some(&Value::String(mode.to_string()))
                );
            }
        }
    }

    #[test]
    fn assistants_delegation_enabled_is_injected_for_both_frontends() {
        let mut config = AppConfig::default();
        config.assistants.enabled = true;
        config.delegation.assistants.enabled = true;
        config.delegation.allow_background = true;
        config.delegation.assistants.dedicated_picker = true;

        for frontend_kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&config, frontend_kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_ENABLED),
                Some(&Value::Bool(true))
            );
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_DEDICATED_PICKER),
                Some(&Value::Bool(true))
            );
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_ASSISTANTS_DELEGATION_ALLOW_BACKGROUND),
                Some(&Value::Bool(true))
            );
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_DELEGATION_TASKS_ENABLED),
                Some(&Value::Bool(false))
            );
        }
    }

    #[test]
    fn delegation_tasks_enabled_is_injected_for_both_frontends() {
        let mut config = AppConfig::default();
        config.delegation.tasks.enabled = true;

        for frontend_kind in [FrontendKind::Web, FrontendKind::OfficeAddin] {
            let environment = build_frontend_environment(&config, frontend_kind);
            assert_eq!(
                environment
                    .additional_environment
                    .get(FRONTEND_ENV_KEY_DELEGATION_TASKS_ENABLED),
                Some(&Value::Bool(true))
            );
        }
    }

    #[test]
    fn client_tool_namespaces_list_each_configured_namespace_once() {
        let namespaces = |config: &AppConfig| {
            build_frontend_environment(config, FrontendKind::Web)
                .additional_environment
                .get(FRONTEND_ENV_KEY_CLIENT_TOOL_NAMESPACES)
                .cloned()
        };

        let mut config = AppConfig::default();
        assert_eq!(namespaces(&config), Some(serde_json::json!([])));

        for (id, namespace) in [
            ("show_places", Some("maps")),
            ("show_route", Some("maps")),
            ("fetch_availability", Some("outlook")),
            ("plain", None),
        ] {
            config.client_tools.tools.insert(
                id.to_string(),
                crate::config::ClientToolConfig {
                    name: id.to_string(),
                    namespace: namespace.map(str::to_string),
                    ..Default::default()
                },
            );
        }
        assert_eq!(
            namespaces(&config),
            Some(serde_json::json!(["client", "maps", "outlook"]))
        );
    }

    #[test]
    fn chat_created_via_sources_follow_enabled_integrations() {
        let sources = |config: &AppConfig| {
            build_frontend_environment(config, FrontendKind::Web)
                .additional_environment
                .get(FRONTEND_ENV_KEY_CHAT_CREATED_VIA_SOURCES)
                .cloned()
        };

        let mut config = AppConfig::default();
        assert_eq!(sources(&config), Some(serde_json::json!(["web", "legacy"])));

        config.integrations.ms_office.addin.enabled = true;
        config.integrations.ms_office.teams.enabled = true;
        config.integrations.ms_office.teams.bot.enabled = true;
        assert_eq!(
            sources(&config),
            Some(serde_json::json!([
                "web",
                "outlook",
                "word",
                "office_addin",
                "ms_teams_tab",
                "ms_teams_bot",
                "legacy"
            ]))
        );
    }

    #[test]
    fn desktop_sidecar_settings_tab_uses_the_office_addin_override() {
        let mut config = AppConfig::default();
        config.desktop_sidecar.show_settings_tab = true;

        let web_environment = build_frontend_environment(&config, FrontendKind::Web);
        let office_environment = build_frontend_environment(&config, FrontendKind::OfficeAddin);
        assert!(
            web_environment
                .additional_environment
                .iter()
                .any(|(key, value)| {
                    key == FRONTEND_ENV_KEY_DESKTOP_SIDECAR_SHOW_SETTINGS_TAB
                        && value == &Value::Bool(true)
                })
        );
        assert!(
            office_environment
                .additional_environment
                .iter()
                .any(|(key, value)| {
                    key == FRONTEND_ENV_KEY_DESKTOP_SIDECAR_SHOW_SETTINGS_TAB
                        && value == &Value::Bool(true)
                })
        );

        config.desktop_sidecar.show_settings_tab_office_addin = Some(false);
        let office_environment = build_frontend_environment(&config, FrontendKind::OfficeAddin);
        assert!(
            office_environment
                .additional_environment
                .iter()
                .any(|(key, value)| {
                    key == FRONTEND_ENV_KEY_DESKTOP_SIDECAR_SHOW_SETTINGS_TAB
                        && value == &Value::Bool(false)
                })
        );
    }

    #[test]
    fn specific_mount_path_matches_before_root() {
        let registry = FrontendRegistry {
            configured_voices: ConfiguredVoices::default(),
            frontends: vec![
                served_frontend("/public/platform-office-addin", true),
                served_frontend("/office-addin", true),
                served_frontend("/", true),
            ],
            branding: crate::distribution::branding::BrandingAssets::from_config(
                &AppConfig::default(),
            ),
            assets: Default::default(),
            file_etags: crate::frontend_static_files::FileEtags::default(),
        };

        let frontend = registry
            .resolve("/office-addin/assets/app.js")
            .expect("office add-in route should resolve");
        assert_eq!(frontend.mount_path, "/office-addin");
    }

    #[test]
    fn disabled_specific_mount_path_does_not_fall_back_to_root() {
        let registry = FrontendRegistry {
            configured_voices: ConfiguredVoices::default(),
            frontends: vec![
                served_frontend("/office-addin", false),
                served_frontend("/", true),
            ],
            branding: crate::distribution::branding::BrandingAssets::from_config(
                &AppConfig::default(),
            ),
            assets: Default::default(),
            file_etags: crate::frontend_static_files::FileEtags::default(),
        };

        assert!(registry.resolve("/office-addin").is_none());
    }

    #[test]
    fn frontend_relative_path_keeps_rewrite_paths_slash_prefixed() {
        assert_eq!(axum::frontend_relative_path("/", "/"), "/");
        assert_eq!(
            axum::frontend_relative_path("/assistants", "/"),
            "/assistants"
        );
        assert_eq!(
            axum::frontend_relative_path(
                "/public/platform-office-addin/setup",
                "/public/platform-office-addin"
            ),
            "/setup"
        );
    }

    #[test]
    fn legacy_office_addin_route_uses_canonical_import_map_urls() {
        let bundle_dir = tempfile::tempdir().expect("temporary bundle directory should be created");
        std::fs::write(
            bundle_dir.path().join("import-map.manifest.json"),
            r#"{"imports":{"react":"assets/shared-react-x.mjs","@lingui/core":"assets/shared-lingui-core-x.mjs","@erato/frontend/shared":"assets/shared-erato-x.mjs"}}"#,
        )
        .expect("import map manifest should be written");

        let mut config = AppConfig::default();
        config.integrations.ms_office.addin.enabled = true;
        config.integrations.ms_office.addin.serve_bundle_legacy_path = true;
        config.integrations.ms_office.addin.frontend_bundle_path =
            bundle_dir.path().to_string_lossy().into_owned();

        let distribution = Distribution::load(&config);
        let registry = build_frontend_registry(&config, &distribution, &Default::default());
        let legacy_frontend = registry
            .frontends
            .iter()
            .find(|frontend| frontend.mount_path == "/office-addin")
            .expect("legacy Office add-in route should be registered");
        let import_map = legacy_frontend
            .import_map_json
            .as_deref()
            .expect("legacy Office add-in route should inject an import map");

        assert!(
            import_map
                .contains(r#""react":"/public/platform-office-addin/assets/shared-react-x.mjs""#)
        );
        assert!(import_map.contains(
            r#""@lingui/core":"/public/platform-office-addin/assets/shared-lingui-core-x.mjs""#
        ));
        assert!(import_map.contains(
            r#""@erato/frontend/shared":"/public/platform-office-addin/assets/shared-erato-x.mjs""#
        ));
        assert!(!import_map.contains("/office-addin/assets/"));
    }

    #[test]
    fn injects_import_map_before_module_scripts() {
        let input = br#"<!doctype html><html><head><script type="module" src="/public/common/assets/app-abc.js"></script></head><body></body></html>"#;
        let mut output = Vec::new();
        let import_map = r#"{"imports":{"react":"/public/common/assets/shared-react-x.js"}}"#;

        inject_environment_script_tag(
            input,
            &mut output,
            &FrontedEnvironment::default(),
            &[],
            Some(import_map),
        )
        .expect("html injection should succeed");

        let output = String::from_utf8(output).expect("output should be utf8");
        let map_index = output
            .find(r#"<script type="importmap">{"imports":{"react":"/public/common/assets/shared-react-x.js"}}</script>"#)
            .expect("import map should be injected");
        let module_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/app-abc.js"></script>"#)
            .expect("module script should remain");
        assert!(map_index < module_script_index);
        // Must be the first head child.
        let head_index = output.find("<head>").expect("head should exist");
        assert_eq!(map_index, head_index + "<head>".len());
    }

    #[test]
    fn injects_component_kit_assets_before_main_module_script() {
        let mut env = FrontedEnvironment::default();
        env.additional_environment.insert(
            "API_ROOT_URL".to_string(),
            Value::String("/api/".to_string()),
        );
        let component_kit_assets = vec![ComponentKit {
            name: "example".to_string(),
            root: PathBuf::from("/app/component-kits/example"),
            mount_path: "/public/component-kits/example".to_string(),
            script_path: Some("/public/component-kits/example/index-abc.js".to_string()),
            stylesheet_path: Some("/public/component-kits/example/style.css".to_string()),
        }];
        let input = br#"<!doctype html><html><head></head><body><script type="module" src="/public/common/assets/index.js"></script></body></html>"#;
        let mut output = Vec::new();

        inject_environment_script_tag(input, &mut output, &env, &component_kit_assets, None)
            .expect("html injection should succeed");

        let output = String::from_utf8(output).expect("output should be utf8");
        assert!(output.contains(r#"window.API_ROOT_URL = "/api/";"#));
        assert!(output.contains(
            r#"<link rel="stylesheet" href="/public/component-kits/example/style.css">"#
        ));
        let runtime_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/component-kit-react-runtime.js"></script>"#)
            .expect("runtime script should be injected");
        let kit_script_index = output
            .find(r#"<script type="module" src="/public/component-kits/example/index-abc.js"></script>"#)
            .expect("component kit script should be injected");
        let main_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/index.js"></script>"#)
            .expect("main script should remain");
        assert!(runtime_script_index < kit_script_index);
        assert!(kit_script_index < main_script_index);
    }

    #[test]
    fn injects_component_kit_assets_after_hashed_react_runtime() {
        let component_kit_assets = vec![ComponentKit {
            name: "example".to_string(),
            root: PathBuf::from("/app/component-kits/example"),
            mount_path: "/public/component-kits/example".to_string(),
            script_path: Some("/public/component-kits/example/index-abc.js".to_string()),
            stylesheet_path: None,
        }];
        let input = br#"<!doctype html><html><head><link rel="modulepreload" href="/public/common/assets/component-kit-react-runtime-AbCd1234.js"></head><body><script type="module" src="/public/common/assets/app-abc.js"></script></body></html>"#;
        let mut output = Vec::new();

        inject_environment_script_tag(
            input,
            &mut output,
            &FrontedEnvironment::default(),
            &component_kit_assets,
            None,
        )
        .expect("html injection should succeed");

        let output = String::from_utf8(output).expect("output should be utf8");
        let runtime_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/component-kit-react-runtime-AbCd1234.js"></script>"#)
            .expect("hashed runtime script should be injected");
        let kit_script_index = output
            .find(r#"<script type="module" src="/public/component-kits/example/index-abc.js"></script>"#)
            .expect("component kit script should be injected");
        let main_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/app-abc.js"></script>"#)
            .expect("main script should remain");
        assert!(runtime_script_index < kit_script_index);
        assert!(kit_script_index < main_script_index);
        assert!(!output.contains(LEGACY_COMPONENT_KIT_REACT_RUNTIME_SCRIPT_PATH));
    }

    #[test]
    fn injects_component_kit_scripts_after_react_runtime_when_marker_exists() {
        let component_kit_assets = vec![ComponentKit {
            name: "example".to_string(),
            root: PathBuf::from("/app/component-kits/example"),
            mount_path: "/public/component-kits/example".to_string(),
            script_path: Some("/public/component-kits/example/index-abc.js".to_string()),
            stylesheet_path: None,
        }];
        let input = br#"<!doctype html><html><head></head><body><script type="module" src="/public/common/assets/componentKitReactRuntime.js" data-erato-component-kit-react-runtime></script><script type="module" src="/public/common/assets/index.js"></script></body></html>"#;
        let mut output = Vec::new();

        inject_environment_script_tag(
            input,
            &mut output,
            &FrontedEnvironment::default(),
            &component_kit_assets,
            None,
        )
        .expect("html injection should succeed");

        let output = String::from_utf8(output).expect("output should be utf8");
        let runtime_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/componentKitReactRuntime.js" data-erato-component-kit-react-runtime></script>"#)
            .expect("runtime script should remain");
        let kit_script_index = output
            .find(r#"<script type="module" src="/public/component-kits/example/index-abc.js"></script>"#)
            .expect("component kit script should be injected");
        let main_script_index = output
            .find(r#"<script type="module" src="/public/common/assets/index.js"></script>"#)
            .expect("main script should remain");

        assert!(runtime_script_index < kit_script_index);
        assert!(kit_script_index < main_script_index);
    }

    #[tokio::test]
    async fn jit_messages_json_revalidation_returns_recompiled_catalog_after_po_change() {
        use ::axum::http::{Request, header};
        use ::axum::{Extension, body::Body};
        use http_body_util::BodyExt;
        let dir = tempfile::tempdir().unwrap();
        let web = dir.path().join("web");
        let locale = web.join("public/common/locales/de");
        std::fs::create_dir_all(&locale).unwrap();
        std::fs::write(web.join("404.html"), "Not Found").unwrap();
        let po_path = locale.join("messages.po");
        std::fs::write(
            &po_path,
            "#. js-lingui-explicit-id\nmsgid \"common.cancel\"\nmsgstr \"Abbrechen\"\n",
        )
        .unwrap();
        let mut config = AppConfig::default();
        config.frontend.web_frontend_bundle_path = web.display().to_string();
        config.frontend.translation_po_compilation_mode =
            crate::config::TranslationPoCompilationMode::JustInTime;
        let distribution = Distribution::load(&config);
        let registry = std::sync::Arc::new(build_frontend_registry(
            &config,
            &distribution,
            &Default::default(),
        ));
        let reloadable = std::sync::Arc::new(crate::distribution::runtime::Reloadable::new(
            crate::distribution::runtime::ReloadableAppState::new(
                &config,
                &distribution,
                crate::services::mcp_manager::McpServers::new(&config),
            ),
        ));
        let request = |if_none_match: Option<&str>| {
            let mut request = Request::builder().uri("/public/common/locales/de/messages.json");
            if let Some(etag) = if_none_match {
                request = request.header(header::IF_NONE_MATCH, etag);
            }
            serve_files_with_script(
                Extension(registry.clone()),
                Extension(reloadable.clone()),
                request.body(Body::empty()).unwrap(),
            )
        };

        let response = request(None).await.unwrap();
        assert_eq!(response.status(), 200);
        let etag = response.headers()[header::ETAG]
            .to_str()
            .unwrap()
            .to_string();
        assert_eq!(request(Some(&etag)).await.unwrap().status(), 304);

        std::fs::write(
            &po_path,
            "#. js-lingui-explicit-id\nmsgid \"common.cancel\"\nmsgstr \"Abbrechen\"\n\n\
             #. js-lingui-explicit-id\nmsgid \"common.close\"\nmsgstr \"Schließen\"\n",
        )
        .unwrap();
        let response = request(Some(&etag)).await.unwrap();
        assert_eq!(response.status(), 200);
        assert_ne!(response.headers()[header::ETAG], etag.as_str());
        let body: Value =
            serde_json::from_slice(&response.into_body().collect().await.unwrap().to_bytes())
                .unwrap();
        assert_eq!(
            body["messages"]["common.close"],
            serde_json::json!(["Schließen"])
        );
    }

    /// Serves the requests the way the router does, through the compression
    /// layer, with a web bundle and an add-in bundle laid out as the build
    /// writes them.
    struct FileServingFixture {
        _dir: tempfile::TempDir,
        web: std::path::PathBuf,
        registry: std::sync::Arc<FrontendRegistry>,
        reloadable: std::sync::Arc<crate::distribution::runtime::Reloadable>,
    }

    const FINGERPRINTED_SCRIPT: &str = "public/common/assets/app-Cf4s1aiG.js";
    const OFFICE_JS_PAGE: &str = "office-js/2026.12.10/AgaveErrorUX/index.html";
    const OFFICE_JS_PAGE_BODY: &str = "<html><head><meta http-equiv=\"Content-Security-Policy\" content=\"script-src 'self'\"></head><body><script src=\"AgaveErrorUX.js\"></script></body></html>";
    const ACME_THEME_URL: &str = "/public/common/custom-theme/acme/theme.json";
    const GENERIC_THEME_URL: &str = "/public/common/custom-theme/theme.json";
    const GENERIC_THEME: &str =
        r##"{"name":"Generic","theme":{"dark":{"colors":{"shell":{"page":"#000"}}}}}"##;

    impl FileServingFixture {
        fn new() -> Self {
            Self::with_settings(serde_json::json!({}))
        }

        fn with_settings(settings: Value) -> Self {
            let dir = tempfile::tempdir().unwrap();
            let web = dir.path().join("web");
            let office = dir.path().join("office");
            let kit = dir.path().join("kits/example");
            let script_body = "console.log('erato');\n".repeat(100);
            for (root, files) in [
                (
                    &web,
                    vec![
                        ("index.html", format!("<html><head></head><body>{}</body></html>", "<p>x</p>".repeat(200))),
                        ("404.html", "<html><head></head><body>missing</body></html>".to_string()),
                        (
                            ".vite/manifest.json",
                            serde_json::json!({ "index.html": { "file": FINGERPRINTED_SCRIPT } }).to_string(),
                        ),
                        (FINGERPRINTED_SCRIPT, script_body.clone()),
                        ("public/common/assets/app-Cf4s1aiG.js.br", "br-copy".to_string()),
                        ("public/common/assets/app-Cf4s1aiG.js.gz", "gz-copy".to_string()),
                        ("public/common/assets/unlisted-Zz9Yy8Xx.js", script_body.clone()),
                        (
                            "public/common/assets/unlisted-Zz9Yy8Xx.js.br",
                            "stale-copy".to_string(),
                        ),
                        ("public/common/voice-runtime/manifest.json", format!("{{\"files\":\"{}\"}}", "a".repeat(2000))),
                        ("custom-theme/acme/theme.json", r#"{"name":"Acme","theme":{}}"#.to_string()),
                        // The image nests the add-in build inside the web build.
                        (
                            "platform-office-addin/.vite/manifest.json",
                            serde_json::json!({ "index.html": { "file": "assets/main-AbCdEf12.js" } }).to_string(),
                        ),
                    ],
                ),
                (
                    &kit,
                    vec![
                        ("index-Ab12Cd34.js", script_body.clone()),
                        ("style.css", "a{color:red}".to_string()),
                        ("commands.html", "<html><body>commands</body></html>".to_string()),
                        (".vite/manifest.json", "{}".to_string()),
                    ],
                ),
                (
                    &office,
                    vec![
                        ("index.html", "<html><head></head><body>pane</body></html>".to_string()),
                        ("404.html", "<html><head></head><body>missing</body></html>".to_string()),
                        (
                            ".vite/manifest.json",
                            serde_json::json!({ "index.html": { "file": "assets/main-AbCdEf12.js" } }).to_string(),
                        ),
                        ("assets/main-AbCdEf12.js", script_body.clone()),
                        ("assets/ribbon-icon-16.png", "png".to_string()),
                        (OFFICE_JS_PAGE, OFFICE_JS_PAGE_BODY.to_string()),
                    ],
                ),
            ] {
                for (path, content) in files {
                    let path = root.join(path);
                    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                    std::fs::write(path, content).unwrap();
                }
            }
            // The acme theme unless the settings name one (or `null`).
            let names_theme = settings.get("theme").is_some();
            let mut config = AppConfig {
                frontend: serde_json::from_value(settings).unwrap(),
                ..AppConfig::default()
            };
            if !names_theme {
                config.frontend.theme = Some("acme".into());
            }
            config.frontend.web_frontend_bundle_path = web.display().to_string();
            config.integrations.ms_office.addin.enabled = true;
            config.integrations.ms_office.addin.frontend_bundle_path = office.display().to_string();
            config.frontend.component_kits.directory =
                dir.path().join("kits").display().to_string();
            let distribution = Distribution::load(&config);
            let registry = std::sync::Arc::new(build_frontend_registry(
                &config,
                &distribution,
                &Default::default(),
            ));
            let reloadable = std::sync::Arc::new(crate::distribution::runtime::Reloadable::new(
                crate::distribution::runtime::ReloadableAppState::new(
                    &config,
                    &distribution,
                    crate::services::mcp_manager::McpServers::new(&config),
                ),
            ));
            Self {
                _dir: dir,
                web,
                registry,
                reloadable,
            }
        }

        fn write_generic_theme(&self) {
            std::fs::write(self.web.join("custom-theme/theme.json"), GENERIC_THEME).unwrap();
        }

        async fn get(
            &self,
            path: &str,
            headers: &[(&str, &str)],
        ) -> (::axum::http::Response<()>, Vec<u8>) {
            use http_body_util::BodyExt;
            use tower::ServiceExt;
            let mut request = ::axum::http::Request::builder().uri(path);
            for (name, value) in headers {
                request = request.header(*name, *value);
            }
            let mut request = request.body(::axum::body::Body::empty()).unwrap();
            request.extensions_mut().insert(self.registry.clone());
            request.extensions_mut().insert(self.reloadable.clone());
            let response = frontend_files_service().oneshot(request).await.unwrap();
            let (parts, body) = response.into_parts();
            let body = body.collect().await.unwrap().to_bytes().to_vec();
            (::axum::http::Response::from_parts(parts, ()), body)
        }
    }

    fn header<'a>(response: &'a ::axum::http::Response<()>, name: &str) -> Option<&'a str> {
        response
            .headers()
            .get(name)
            .map(|value| value.to_str().unwrap())
    }

    #[tokio::test(start_paused = true)]
    async fn mounted_avatar_and_favicon_variants_share_refreshes() {
        use base64::{Engine, engine::general_purpose::STANDARD};
        use std::time::Duration;
        const AVATAR: &str = "/public/common/runtime-asset/Hugo_Avatar.png";
        const MODEL_ICON: &str = "/public/common/branding/model.svg";
        const ROUTES: [&str; 6] = [
            AVATAR,
            "/favicon.ico",
            "/favicon.svg",
            "/apple-touch-icon.png",
            "/office-addin/favicon.ico",
            "/public/platform-office-addin/favicon.svg",
        ];
        for seconds in [None, Some(0), Some(30)] {
            let mut settings =
                serde_json::json!({"additional_environment": {"FAVICON_PATH": AVATAR}});
            if let Some(seconds) = seconds {
                settings["asset_revalidation_interval_seconds"] = seconds.into();
            }
            let fixture = FileServingFixture::with_settings(settings);
            let wrapper = fixture.web.join(MODEL_ICON.trim_start_matches('/'));
            std::fs::create_dir_all(wrapper.parent().unwrap()).unwrap();
            std::fs::write(
                &wrapper,
                format!(
                    r#"<svg xmlns="http://www.w3.org/2000/svg"><image href="{AVATAR}"/></svg>"#
                ),
            )
            .unwrap();
            let (response, _) = fixture.get(MODEL_ICON, &[]).await;
            let wrapper_tag = header(&response, "etag").unwrap();
            let path = fixture.web.join(AVATAR.trim_start_matches('/'));
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            let write = |color| {
                image::RgbaImage::from_pixel(8, 4, image::Rgba(color))
                    .save(&path)
                    .unwrap()
            };
            write([255, 0, 0, 128]);

            let first =
                futures::future::join_all(ROUTES.iter().map(|url| fixture.get(url, &[]))).await;
            let tags: Vec<_> = first
                .iter()
                .map(|(r, _)| {
                    assert_eq!(r.status(), 200);
                    header(r, "etag").unwrap().to_owned()
                })
                .collect();
            assert_eq!(fixture.registry.assets.counts(AVATAR), (1, 3));
            assert_eq!(first[0].1, std::fs::read(&path).unwrap());
            assert_eq!(tags[1], tags[4]);
            assert_eq!(tags[2], tags[5]);
            let ico = &first[1].1;
            assert_eq!(&ico[..6], &[0, 0, 1, 0, 3, 0]);
            for (entry, size) in ico[6..54].as_chunks::<16>().0.iter().zip([16, 32, 48]) {
                let length = u32::from_le_bytes(entry[8..12].try_into().unwrap()) as usize;
                let start = u32::from_le_bytes(entry[12..16].try_into().unwrap()) as usize;
                let frame = image::load_from_memory(&ico[start..start + length])
                    .unwrap()
                    .into_rgba8();
                assert_eq!((frame.width(), frame.height()), (size, size));
                assert_eq!(frame.get_pixel(0, 0)[3], 0);
                assert_eq!(frame.get_pixel(size / 2, size / 2)[3], 128);
            }
            let svg = std::str::from_utf8(&first[2].1).unwrap();
            assert!(svg.contains(&STANDARD.encode(&first[0].1)));
            let touch = image::load_from_memory(&first[3].1).unwrap();
            assert_eq!((touch.width(), touch.height()), (192, 192));

            write([0, 255, 0, 128]);
            tokio::time::advance(Duration::from_secs(29)).await;
            for (url, tag) in ROUTES.iter().zip(&tags) {
                assert_eq!(
                    fixture.get(url, &[("if-none-match", tag)]).await.0.status(),
                    304
                );
            }
            std::fs::remove_file(&path).unwrap();
            tokio::time::advance(Duration::from_secs(1)).await;
            let repeated = futures::future::join_all(
                ROUTES
                    .iter()
                    .cycle()
                    .take(24)
                    .map(|url| fixture.get(url, &[])),
            )
            .await;
            for ((r, bytes), (old, old_bytes)) in repeated.iter().zip(first.iter().cycle()) {
                assert_eq!(header(r, "etag"), header(old, "etag"));
                assert_eq!(bytes, old_bytes);
            }
            let (alias, bytes) = fixture.get("/office-addin/apple-touch-icon.png", &[]).await;
            assert_eq!(header(&alias, "etag"), Some(tags[3].as_str()));
            assert_eq!(bytes, first[3].1);
            let refresh = seconds == Some(30);
            assert_eq!(
                fixture.registry.assets.counts(AVATAR),
                (if refresh { 2 } else { 1 }, 3)
            );
            write([0, 255, 0, 128]);
            tokio::time::advance(Duration::from_secs(30)).await;
            for (url, tag) in ROUTES.iter().zip(&tags) {
                let (r, bytes) = fixture.get(url, &[("if-none-match", tag)]).await;
                if refresh {
                    assert_eq!(r.status(), 200);
                    let new_tag = header(&r, "etag").unwrap();
                    assert_ne!(tag, new_tag);
                    use sha2::Digest;
                    assert_eq!(
                        new_tag,
                        crate::http_validators::content_etag(&sha2::Sha256::digest(&bytes))
                    );
                    assert_eq!(
                        fixture
                            .get(url, &[("if-none-match", new_tag)])
                            .await
                            .0
                            .status(),
                        304
                    );
                } else {
                    assert_eq!(r.status(), 304);
                }
            }
            assert_eq!(
                fixture
                    .get(MODEL_ICON, &[("if-none-match", wrapper_tag)])
                    .await
                    .0
                    .status(),
                304
            );
            if refresh {
                assert_eq!(fixture.registry.assets.counts(MODEL_ICON), (2, 0));
                assert_eq!(fixture.registry.assets.counts(AVATAR), (3, 6));
                let (_, good) = fixture.get("/favicon.ico", &[]).await;
                std::fs::write(&path, b"incomplete png").unwrap();
                tokio::time::advance(Duration::from_secs(30)).await;
                for _ in 0..3 {
                    assert_eq!(fixture.get("/favicon.ico", &[]).await.1, good);
                }
                assert_eq!(fixture.registry.assets.counts(AVATAR), (4, 7));
                write([0, 0, 255, 255]);
                tokio::time::advance(Duration::from_secs(30)).await;
                assert_ne!(fixture.get("/favicon.ico", &[]).await.1, good);
            }
        }
    }

    #[tokio::test(start_paused = true)]
    async fn icons_the_converter_cannot_read_fall_back_and_never_fail() {
        const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>"#;
        const PAGE: &str = r#"<html><head><link rel="icon" href="/favicon.ico" sizes="any"><link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="apple-touch-icon" href="/apple.png"></head></html>"#;
        let ico = crate::favicon::ico_with_rgb_png_entries();
        for (with_svg, seconds) in [(true, 0), (false, 0), (false, 30)] {
            let fixture = FileServingFixture::with_settings(
                serde_json::json!({ "asset_revalidation_interval_seconds": seconds }),
            );
            let theme = fixture.web.join("custom-theme/acme");
            std::fs::write(fixture.web.join("index.html"), PAGE).unwrap();
            // The bundled default must not stand in for a themed icon.
            std::fs::write(fixture.web.join("favicon.svg"), SVG.replace("red", "lime")).unwrap();
            std::fs::write(theme.join("favicon.ico"), &ico).unwrap();
            if with_svg {
                std::fs::write(theme.join("favicon.svg"), SVG).unwrap();
            }

            for _ in 0..3 {
                let (response, bytes) = fixture.get("/favicon.ico", &[]).await;
                assert_eq!(response.status(), 200);
                assert_eq!(header(&response, "content-type"), Some("image/x-icon"));
                assert_eq!(bytes, ico);

                let (touch, bytes) = fixture.get("/apple-touch-icon.png", &[]).await;
                let (svg, _) = fixture.get("/favicon.svg", &[]).await;
                let (_, page) = fixture.get("/", &[]).await;
                let page = String::from_utf8(page).unwrap();
                assert!(page.contains(r#"href="/favicon.ico""#));
                if with_svg {
                    assert_eq!(touch.status(), 200);
                    let touch = image::load_from_memory(&bytes).unwrap().into_rgba8();
                    assert_eq!((touch.width(), touch.height()), (192, 192));
                    assert_eq!(touch.get_pixel(96, 96).0, [255, 0, 0, 255]);
                    assert_eq!(svg.status(), 200);
                    assert!(page.contains(r#"href="/apple-touch-icon.png""#));
                    assert!(page.contains(r#"href="/favicon.svg""#));
                } else {
                    assert_eq!(touch.status(), 404);
                    assert_eq!(svg.status(), 404);
                    assert!(!page.contains("apple-touch-icon"));
                    assert!(!page.contains(r#"href="/favicon.svg""#));
                }
                tokio::time::advance(std::time::Duration::from_secs(30)).await;
            }
            // One attempt per format on the ICO, so one warning each.
            assert_eq!(
                fixture.registry.assets.counts("/favicon.ico").1,
                if with_svg { 2 } else { 3 }
            );
        }
    }

    #[tokio::test]
    async fn fingerprinted_files_are_kept_for_a_year_and_sent_precompressed() {
        let fixture = FileServingFixture::new();
        let path = format!("/{FINGERPRINTED_SCRIPT}");

        let (response, body) = fixture.get(&path, &[("accept-encoding", "gzip, br")]).await;
        assert_eq!(response.status(), 200);
        assert_eq!(
            header(&response, "cache-control"),
            Some(crate::frontend_static_files::IMMUTABLE_CACHE_CONTROL)
        );
        assert_eq!(header(&response, "content-encoding"), Some("br"));
        assert_eq!(body, b"br-copy");
        assert!(
            header(&response, "vary")
                .unwrap()
                .contains("accept-encoding")
        );
        assert_eq!(header(&response, "accept-ranges"), None);
        let weak_etag = header(&response, "etag").unwrap().to_string();
        assert!(weak_etag.starts_with("W/\""), "{weak_etag}");

        let (response, body) = fixture.get(&path, &[("accept-encoding", "gzip")]).await;
        assert_eq!(header(&response, "content-encoding"), Some("gzip"));
        assert_eq!(body, b"gz-copy");

        let (response, body) = fixture.get(&path, &[]).await;
        assert_eq!(header(&response, "content-encoding"), None);
        assert_eq!(body.len(), "console.log('erato');\n".len() * 100);
        let strong_etag = header(&response, "etag").unwrap().to_string();
        assert_eq!(format!("W/{strong_etag}"), weak_etag);
        assert!(
            header(&response, "vary")
                .unwrap()
                .contains("accept-encoding")
        );

        let (response, _) = fixture
            .get(
                &path,
                &[("if-none-match", &weak_etag), ("accept-encoding", "br")],
            )
            .await;
        assert_eq!(response.status(), 304);
        assert_eq!(header(&response, "etag"), Some(weak_etag.as_str()));
        assert_eq!(
            header(&response, "cache-control"),
            Some(crate::frontend_static_files::IMMUTABLE_CACHE_CONTROL)
        );
    }

    #[tokio::test]
    async fn fixed_name_ranges_use_the_cached_representation() {
        let fixture = FileServingFixture::new();
        let path = "/public/common/test.css";
        std::fs::write(fixture.web.join(path.trim_start_matches('/')), b"body{}").unwrap();
        let (r, bytes) = fixture.get(path, &[("range", "bytes=0-3")]).await;
        assert_eq!(r.status(), 206);
        assert_eq!(bytes, b"body");
        assert_eq!(header(&r, "content-range"), Some("bytes 0-3/6"));

        std::fs::write(fixture.web.join("empty.css"), []).unwrap();
        let (r, bytes) = fixture.get("/empty.css", &[("range", "bytes=0-")]).await;
        assert_eq!(r.status(), 416);
        assert!(bytes.is_empty());
    }

    #[tokio::test]
    async fn byte_ranges_come_from_the_uncompressed_file() {
        let fixture = FileServingFixture::new();

        let (response, body) = fixture
            .get(
                &format!("/{FINGERPRINTED_SCRIPT}"),
                &[("accept-encoding", "br, gzip"), ("range", "bytes=0-6")],
            )
            .await;

        assert_eq!(response.status(), 206);
        assert_eq!(header(&response, "content-encoding"), None);
        assert_eq!(body, b"console");
        let etag = header(&response, "etag").unwrap().to_string();
        assert!(!etag.starts_with("W/"));

        for (if_range, expected_status) in [
            (etag.clone(), 206),
            (format!("W/{etag}"), 200),
            ("\"older\"".to_string(), 200),
            ("Fri, 01 Jan 2100 00:00:00 GMT".to_string(), 200),
        ] {
            let (response, _) = fixture
                .get(
                    &format!("/{FINGERPRINTED_SCRIPT}"),
                    &[("range", "bytes=0-6"), ("if-range", &if_range)],
                )
                .await;
            assert_eq!(response.status(), expected_status, "If-Range {if_range}");
        }
    }

    #[tokio::test]
    async fn fixed_name_assets_keep_the_first_snapshot_by_default() {
        let fixture = FileServingFixture::new();
        let path = "/public/common/assets/unlisted-Zz9Yy8Xx.js";

        for other in [path, "/public/common/voice-runtime/manifest.json"] {
            let (response, _) = fixture.get(other, &[]).await;
            assert_eq!(response.status(), 200, "{other}");
            assert_eq!(
                header(&response, "cache-control"),
                Some("no-cache"),
                "{other}"
            );
        }
        let (response, _) = fixture.get(path, &[]).await;
        let etag = header(&response, "etag").unwrap().to_string();
        let (_, body) = fixture.get(path, &[("accept-encoding", "br")]).await;
        assert_ne!(
            body, b"stale-copy",
            "build-time copies are used only for fingerprinted files"
        );

        let (response, _) = fixture.get(path, &[("if-none-match", &etag)]).await;
        assert_eq!(
            response.status(),
            304,
            "unchanged file after a server update"
        );

        std::fs::write(
            fixture
                .web
                .join("public/common/assets/unlisted-Zz9Yy8Xx.js"),
            "changed();",
        )
        .unwrap();
        let (response, body) = fixture
            .get(
                path,
                &[
                    ("if-none-match", &etag),
                    ("if-modified-since", "Fri, 01 Jan 2100 00:00:00 GMT"),
                ],
            )
            .await;
        assert_eq!(response.status(), 304);
        assert!(body.is_empty());
    }

    #[tokio::test]
    async fn files_without_a_precompressed_copy_are_compressed_on_the_fly() {
        use std::io::Read;
        let fixture = FileServingFixture::new();
        let path = "/public/common/voice-runtime/manifest.json";

        let (plain_response, plain) = fixture.get(path, &[]).await;
        let (response, body) = fixture.get(path, &[("accept-encoding", "gzip")]).await;

        assert_eq!(header(&response, "content-encoding"), Some("gzip"));
        assert!(
            header(&response, "vary")
                .unwrap()
                .contains("accept-encoding")
        );
        assert_eq!(
            header(&response, "etag").unwrap(),
            format!("W/{}", header(&plain_response, "etag").unwrap())
        );
        let mut decoded = Vec::new();
        flate2::read::GzDecoder::new(body.as_slice())
            .read_to_end(&mut decoded)
            .unwrap();
        assert_eq!(decoded, plain);
    }

    #[tokio::test]
    async fn pages_stay_never_kept_and_are_compressed() {
        let fixture = FileServingFixture::new();

        for path in ["/", "/public/platform-office-addin/"] {
            let (response, _) = fixture.get(path, &[("accept-encoding", "br")]).await;
            assert_eq!(response.status(), 200, "{path}");
            assert_eq!(
                header(&response, "cache-control"),
                Some("no-cache, no-store, must-revalidate, private"),
                "{path}"
            );
            assert_eq!(header(&response, "etag"), None, "{path}");
        }
        let (response, body) = fixture.get("/", &[("accept-encoding", "gzip")]).await;
        assert_eq!(header(&response, "content-encoding"), Some("gzip"));
        let mut page = String::new();
        std::io::Read::read_to_string(
            &mut flate2::read::GzDecoder::new(body.as_slice()),
            &mut page,
        )
        .unwrap();
        assert!(
            page.contains("<script"),
            "environment injected before compression"
        );

        let (response, _) = fixture
            .get(
                "/",
                &[("if-modified-since", "Fri, 01 Jan 2100 00:00:00 GMT")],
            )
            .await;
        assert_eq!(response.status(), 200);
        assert_eq!(
            header(&response, "cache-control"),
            Some("no-cache, no-store, must-revalidate, private")
        );
    }

    /// The value a served page carries under `key`, if any.
    fn injected(page: &[u8], key: &str) -> Option<Value> {
        let page = String::from_utf8(page.to_vec()).unwrap();
        let line = page
            .lines()
            .find_map(|line| line.strip_prefix(&format!("window.{key} = ")))?;
        Some(serde_json::from_str(line.strip_suffix(';').unwrap()).unwrap())
    }

    #[tokio::test]
    async fn the_web_page_carries_the_theme_it_would_ask_for_and_the_panes_do_not() {
        let fixture = FileServingFixture::new();
        let text = "\u{feff}{\"name\":\"Acme\",\"theme\":{\"light\":{\"colors\":{\"shell\":{\"page\":\"#fafafa\"}}}}}";
        std::fs::write(fixture.web.join("custom-theme/acme/theme.json"), text).unwrap();

        let (_, page) = fixture.get("/", &[]).await;
        let theme = injected(&page, "THEME_START_CONFIG").expect("web page carries the theme");
        assert_eq!(theme["path"], ACME_THEME_URL);
        assert_eq!(theme["absent"], serde_json::json!([]));
        let (response, served) = fixture.get(ACME_THEME_URL, &[]).await;
        assert_eq!(response.status(), 200);
        assert_eq!(
            theme["json"].as_str().unwrap().as_bytes(),
            &served[3..],
            "the text the page would have fetched, without the byte order mark"
        );
        assert_eq!(
            injected(&page, "THEME_START_COLORS"),
            Some(serde_json::json!({ "light": "#fafafa" }))
        );

        for pane in ["/public/platform-office-addin/", "/office-addin/"] {
            let (response, page) = fixture.get(pane, &[]).await;
            assert_eq!(response.status(), 200, "{pane}");
            assert_eq!(injected(&page, "THEME_START_CONFIG"), None, "{pane}");
            assert_eq!(injected(&page, "THEME_START_COLORS"), None, "{pane}");
        }
    }

    #[tokio::test]
    async fn the_web_page_carries_the_theme_its_walk_would_find_past_missing_ones() {
        let fixture = FileServingFixture::new();
        std::fs::remove_file(fixture.web.join("custom-theme/acme/theme.json")).unwrap();
        fixture.write_generic_theme();

        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(
            injected(&page, "THEME_START_CONFIG"),
            Some(serde_json::json!({
                "absent": [ACME_THEME_URL],
                "path": GENERIC_THEME_URL,
                "json": GENERIC_THEME,
            }))
        );
        assert_eq!(fixture.get(ACME_THEME_URL, &[]).await.0.status(), 404);
        let (response, served) = fixture.get(GENERIC_THEME_URL, &[]).await;
        assert_eq!(response.status(), 200);
        assert_eq!(served, GENERIC_THEME.as_bytes());
    }

    #[tokio::test]
    async fn the_web_page_says_when_this_server_has_no_theme_for_it() {
        // A generic deployment: no theme selected and none shipped.
        let fixture = FileServingFixture::with_settings(serde_json::json!({ "theme": null }));
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(
            injected(&page, "THEME_START_CONFIG"),
            Some(serde_json::json!({ "absent": [GENERIC_THEME_URL], "path": null }))
        );
        assert_eq!(fixture.get(GENERIC_THEME_URL, &[]).await.0.status(), 404);

        // The selected theme is missing, and so is the generic one.
        let fixture = FileServingFixture::new();
        std::fs::remove_file(fixture.web.join("custom-theme/acme/theme.json")).unwrap();
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(
            injected(&page, "THEME_START_CONFIG"),
            Some(
                serde_json::json!({ "absent": [ACME_THEME_URL, GENERIC_THEME_URL], "path": null })
            )
        );
        assert_eq!(fixture.get(ACME_THEME_URL, &[]).await.0.status(), 404);
    }

    #[tokio::test]
    async fn without_a_selected_theme_the_web_page_carries_the_generic_one() {
        let fixture = FileServingFixture::with_settings(serde_json::json!({ "theme": null }));
        fixture.write_generic_theme();

        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(
            injected(&page, "THEME_START_CONFIG"),
            Some(serde_json::json!({
                "absent": [],
                "path": GENERIC_THEME_URL,
                "json": GENERIC_THEME,
            }))
        );
        assert_eq!(
            injected(&page, "THEME_START_COLORS"),
            Some(serde_json::json!({ "dark": "#000" }))
        );
        let (response, served) = fixture.get(GENERIC_THEME_URL, &[]).await;
        assert_eq!(response.status(), 200);
        assert_eq!(served, GENERIC_THEME.as_bytes());
    }

    #[tokio::test]
    async fn a_theme_path_outside_the_shared_theme_folder_is_left_to_the_page() {
        // No theme selected: THEME_PATH is the first location, and this
        // server does not answer it, even with the generic theme behind it.
        let fixture = FileServingFixture::with_settings(serde_json::json!({
            "theme": null,
            "additional_environment": { "THEME_PATH": "/brand" }
        }));
        fixture.write_generic_theme();
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(injected(&page, "THEME_START_CONFIG"), None);
    }

    #[tokio::test]
    async fn a_theme_the_server_cannot_vouch_for_is_left_to_the_page() {
        // The selected theme is missing, and the next location is one another
        // service may serve: only the page can ask it.
        let fixture = FileServingFixture::with_settings(serde_json::json!({
            "additional_environment": { "THEME_PATH": "/brand" }
        }));
        std::fs::remove_file(fixture.web.join("custom-theme/acme/theme.json")).unwrap();
        fixture.write_generic_theme();
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(injected(&page, "THEME_START_CONFIG"), None);
        assert_eq!(injected(&page, "THEME_START_COLORS"), None);

        let fixture = FileServingFixture::new();
        std::fs::write(
            fixture.web.join("custom-theme/acme/theme.json"),
            "{\"name\":",
        )
        .unwrap();
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(injected(&page, "THEME_START_CONFIG"), None);

        // Too large to carry, but its page colour still counts.
        let fixture = FileServingFixture::new();
        let text = format!(
            "{{\"theme\":{{\"dark\":{{\"colors\":{{\"shell\":{{\"page\":\"#000\"}}}}}}}},\"logo\":\"{}\"}}",
            "a".repeat(70 * 1024)
        );
        std::fs::write(fixture.web.join("custom-theme/acme/theme.json"), text).unwrap();
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(injected(&page, "THEME_START_CONFIG"), None);
        assert_eq!(
            injected(&page, "THEME_START_COLORS"),
            Some(serde_json::json!({ "dark": "#000" }))
        );

        // THEME_CONFIG_PATH may name a file served from anywhere.
        let fixture = FileServingFixture::with_settings(serde_json::json!({
            "additional_environment": { "THEME_CONFIG_PATH": "/brand/theme.json" }
        }));
        let (_, page) = fixture.get("/", &[]).await;
        assert_eq!(injected(&page, "THEME_START_CONFIG"), None);
        assert_eq!(injected(&page, "THEME_START_COLORS"), None);
    }

    #[tokio::test]
    async fn office_js_pages_are_served_as_microsoft_ships_them() {
        let fixture = FileServingFixture::new();

        let (response, body) = fixture
            .get(
                &format!("/public/platform-office-addin/{OFFICE_JS_PAGE}"),
                &[],
            )
            .await;
        assert_eq!(response.status(), 200);
        assert!(
            header(&response, "content-type").is_some_and(|value| value.starts_with("text/html"))
        );
        assert_eq!(String::from_utf8(body).unwrap(), OFFICE_JS_PAGE_BODY);

        let (_, body) = fixture.get("/public/platform-office-addin/", &[]).await;
        assert!(String::from_utf8(body).unwrap().contains("API_ROOT_URL"));
    }

    #[tokio::test]
    async fn build_manifests_are_not_served() {
        let fixture = FileServingFixture::new();

        for path in [
            "/.vite/manifest.json",
            "//.vite/manifest.json",
            "/./.vite/manifest.json",
            "/%2Evite/manifest.json",
            "/public/platform-office-addin/.vite/manifest.json",
            "/public/platform-office-addin//.vite/manifest.json",
            "/platform-office-addin/.vite/manifest.json",
            "/public/component-kits/example/.vite/manifest.json",
        ] {
            let (response, _) = fixture.get(path, &[]).await;
            assert_eq!(response.status(), 404, "{path}");
        }
    }

    #[tokio::test]
    async fn office_addin_files_follow_the_addin_build_manifest() {
        let fixture = FileServingFixture::new();

        let (response, _) = fixture
            .get("/public/platform-office-addin/assets/main-AbCdEf12.js", &[])
            .await;
        assert_eq!(
            header(&response, "cache-control"),
            Some(crate::frontend_static_files::IMMUTABLE_CACHE_CONTROL)
        );

        let (response, _) = fixture
            .get(
                "/public/platform-office-addin/assets/ribbon-icon-16.png",
                &[("accept-encoding", "br")],
            )
            .await;
        // Manifest icons are branding files: always revalidated.
        assert_eq!(header(&response, "cache-control"), Some("no-cache"));
        assert_eq!(header(&response, "content-encoding"), None);
    }

    #[tokio::test]
    async fn component_kit_files_are_checked_on_each_use_by_content() {
        let fixture = FileServingFixture::new();

        for path in [
            "/public/component-kits/example/index-Ab12Cd34.js",
            "/public/component-kits/example/style.css",
            "/public/component-kits/example/commands.html",
        ] {
            let (response, _) = fixture.get(path, &[]).await;
            assert_eq!(response.status(), 200, "{path}");
            assert_eq!(
                header(&response, "cache-control"),
                Some("no-cache"),
                "{path}"
            );
            let etag = header(&response, "etag")
                .unwrap_or_else(|| panic!("{path} has an entity tag"))
                .to_string();
            let (response, _) = fixture.get(path, &[("if-none-match", &etag)]).await;
            assert_eq!(response.status(), 304, "{path}");
        }
    }

    #[tokio::test]
    async fn theme_files_are_always_revalidated_by_content() {
        let fixture = FileServingFixture::new();
        let path = ACME_THEME_URL;

        let (response, _) = fixture.get(path, &[]).await;
        assert_eq!(response.status(), 200);
        assert_eq!(header(&response, "cache-control"), Some("no-cache"));
        let etag = header(&response, "etag").unwrap().to_string();

        let (response, _) = fixture.get(path, &[("if-none-match", &etag)]).await;
        assert_eq!(response.status(), 304);
        assert_eq!(header(&response, "cache-control"), Some("no-cache"));
    }

    #[tokio::test]
    async fn missing_files_are_not_cached() {
        let fixture = FileServingFixture::new();

        let (response, _) = fixture
            .get("/public/common/assets/gone-Aa1Bb2Cc.js", &[])
            .await;
        assert_eq!(response.status(), 404);
        assert_eq!(
            header(&response, "cache-control"),
            Some("no-cache, no-store, must-revalidate, private")
        );
        assert_eq!(header(&response, "etag"), None);
    }
}
