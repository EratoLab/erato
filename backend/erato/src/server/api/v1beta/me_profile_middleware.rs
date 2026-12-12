use crate::config::{I18nLanguageConfig, LanguageDetectionPriority};
use crate::models::user::{get_or_create_user, record_entra_object_id};
use crate::models::user_preference::get_user_preferences;
use crate::normalize_profile::{IdTokenProfile, has_groups_overage, normalize_profile};
use crate::policy::prelude::Subject;
use crate::state::AppState;
use axum::extract::{Request, State};
use axum::http;
use axum::http::StatusCode;
use axum::middleware::Next;
use axum::response::Response;
use headers::authorization::{Bearer, Credentials};
use jsonwebtoken::dangerous::insecure_decode;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tracing::instrument;
use utoipa::ToSchema;

#[derive(Debug, Clone, Serialize, Deserialize, ToSchema)]
pub struct UserProfile {
    /// Effective decision, including the configured default when no user override exists.
    #[serde(default)]
    pub client_tool_file_approval: crate::config::ClientToolFileApproval,
    /// Per-tool decisions keyed by qualified `namespace/name`; absent tools keep their default.
    #[serde(default)]
    pub client_tool_decisions:
        std::collections::BTreeMap<String, crate::models::user_preference::ClientToolDecision>,
    pub id: String,
    /// The user's email address. Shouldn't be used as a unique identifier, as it may change.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub email: Option<String>,
    /// The user's display name.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub name: Option<String>,
    /// The user's profile picture URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub picture: Option<String>,
    /// The user's preferred language.
    ///
    /// The final determined language is intersected with our supported languages, to determine the final language.
    ///
    /// Will be a BCP 47 language tag (e.g. "en" or "en-US").
    ///
    /// This is derived in the following order (highest priority first):
    /// - `i18n.language.language_detection_priority`
    /// - Default language from `i18n.language.default_language`
    /// - "en"
    pub preferred_language: String,
    /// List of groups the user belongs to.
    ///
    /// Derived from the ID token's `groups` claim, or Microsoft Graph for Entra overage.
    pub groups: Vec<String>,
    /// Organization user ID from the `oid` claim (Entra ID specific).
    ///
    /// This can be used as the subject_id when creating share grants
    /// with subject_id_type "organization_user_id".
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub organization_user_id: Option<String>,
    /// Organization membership IDs from the token or Entra overage resolution.
    ///
    /// These can be used as subject_id when creating share grants
    /// with subject_id_type "organization_group_id".
    pub organization_group_ids: Vec<String>,
    /// Preferred name to address the user with.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_nickname: Option<String>,
    /// User's job title.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_job_title: Option<String>,
    /// Additional behaviour/style/tone preferences for the assistant.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_assistant_custom_instructions: Option<String>,
    /// Additional contextual information about the user for the assistant.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_assistant_additional_information: Option<String>,
    /// The user's preferred default chat provider/model ID.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_default_chat_provider: Option<String>,
    /// The user's own start-screen pick when it is a hub assistant, stored as
    /// an `assistant_hub_assistants.id` — stable across hub republishes, unlike
    /// the clone's `assistants.id`. The LIVE assistant id it points at is
    /// resolved per request by `GET /me/starting-assistant`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_starting_hub_assistant_id: Option<String>,
    /// The user's own start-screen pick when it is an assistant that was never
    /// published to the hub, stored as an `assistants.id`. At most one of the
    /// two pick fields is ever set.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_starting_assistant_id: Option<String>,
    /// True when the user explicitly cleared their start screen. This is
    /// deliberately distinct from "never set": a clear must keep suppressing
    /// an admin's audience pin, while "never set" inherits it.
    #[serde(default)]
    pub preference_starting_assistant_cleared: bool,
    /// The IANA time zone the user's client last reported (web app or
    /// Teams). Local times the user enters, such as a reminder's date and
    /// time, are resolved in it.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_time_zone: Option<String>,
    /// The language (BCP 47) the user's client last reported, used for
    /// messages Erato sends later, such as reminders.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_language: Option<String>,
    /// How much approval cards say aloud, as the user chose; absent follows
    /// the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_approval_speech_amount: Option<crate::config::ApprovalSpeechAmount>,
    /// How approval cards are worded aloud, as the user chose; absent
    /// follows the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_approval_speech_wording: Option<crate::config::ApprovalSpeechWording>,
    /// What the voice says while the user waits, as the user chose; absent
    /// follows the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_wait_lines_amount: Option<erato_config::wait_lines::WaitLinesAmount>,
    /// How replies are spoken in conversation, as the user chose; absent
    /// follows the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_reply_speech_wording: Option<erato_config::reply_speech::ReplySpeechWording>,
    /// Whether the chat shows what the voice said, as the user chose; absent
    /// follows the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_reply_speech_show_in_chat: Option<bool>,
    /// Whether replies are spoken in conversation, as the user chose; absent
    /// follows the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_reply_speech_spoken: Option<bool>,
    /// Whether approval cards are read aloud in conversation, as the user
    /// chose; absent follows the organisation.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_approval_speech_spoken: Option<bool>,
    /// The languages the user speaks, first = main, as ISO 639-1 codes;
    /// absent follows the app language.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub preference_spoken_languages: Option<Vec<String>>,
}

impl UserProfile {
    pub fn from_id_token_profile(profile: IdTokenProfile, user_id: String) -> Self {
        let preferred_language = profile.preferred_language.unwrap_or_default();
        Self {
            id: user_id,
            client_tool_file_approval: Default::default(),
            client_tool_decisions: Default::default(),
            email: profile.email,
            name: profile.name,
            picture: profile.picture,
            preferred_language,
            groups: profile.groups,
            organization_user_id: profile.organization_user_id,
            organization_group_ids: profile.organization_group_ids,
            preference_nickname: None,
            preference_job_title: None,
            preference_assistant_custom_instructions: None,
            preference_assistant_additional_information: None,
            preference_default_chat_provider: None,
            preference_starting_hub_assistant_id: None,
            preference_starting_assistant_id: None,
            preference_starting_assistant_cleared: false,
            preference_time_zone: None,
            preference_language: None,
            preference_approval_speech_amount: None,
            preference_approval_speech_wording: None,
            preference_wait_lines_amount: None,
            preference_reply_speech_wording: None,
            preference_reply_speech_show_in_chat: None,
            preference_reply_speech_spoken: None,
            preference_approval_speech_spoken: None,
            preference_spoken_languages: None,
        }
    }

    pub fn determine_final_language(&mut self, accept_language_header: Option<&str>) {
        let fallback_preferred_language = self.preferred_language.clone();
        self.determine_final_language_with_config(
            accept_language_header,
            &I18nLanguageConfig::default(),
            None,
            Some(fallback_preferred_language.as_str()),
        );
    }

    pub fn determine_final_language_with_config(
        &mut self,
        accept_language_header: Option<&str>,
        language_config: &I18nLanguageConfig,
        id_token_xms_pl: Option<&str>,
        id_token_xms_tpl: Option<&str>,
    ) {
        let resolved_language = language_config
            .language_detection_priority
            .iter()
            .find_map(|source| match source {
                LanguageDetectionPriority::IdTokenAny => {
                    normalize_supported_language(id_token_xms_pl)
                        .or_else(|| normalize_supported_language(id_token_xms_tpl))
                }
                LanguageDetectionPriority::IdTokenXmsPl => {
                    normalize_supported_language(id_token_xms_pl)
                }
                LanguageDetectionPriority::IdTokenXmsTpl => {
                    normalize_supported_language(id_token_xms_tpl)
                }
                LanguageDetectionPriority::BrowserAcceptLanguage => {
                    normalize_supported_language(accept_language_header)
                }
            })
            .or_else(|| normalize_supported_language(Some(&language_config.default_language)))
            .unwrap_or("en");
        self.preferred_language = resolved_language.to_string();
    }

    pub fn apply_user_preferences(
        &mut self,
        prefs: Option<crate::db::entity::user_preferences::Model>,
    ) {
        if let Some(prefs) = prefs {
            if let Some(value) = prefs.client_tool_file_approval {
                self.client_tool_file_approval =
                    serde_json::from_value(serde_json::Value::String(value))
                        .unwrap_or(crate::config::ClientToolFileApproval::NeverAllow);
            }
            self.preference_nickname = prefs.nickname;
            self.preference_job_title = prefs.job_title;
            self.preference_assistant_custom_instructions = prefs.assistant_custom_instructions;
            self.preference_assistant_additional_information =
                prefs.assistant_additional_information;
            self.preference_default_chat_provider = prefs.default_chat_provider;
            self.preference_starting_hub_assistant_id =
                prefs.starting_hub_assistant_id.map(|id| id.to_string());
            self.preference_starting_assistant_id =
                prefs.starting_assistant_id.map(|id| id.to_string());
            self.preference_starting_assistant_cleared = prefs.starting_assistant_cleared;
            self.preference_time_zone = prefs.time_zone;
            self.preference_language = prefs.language;
            self.preference_approval_speech_amount = prefs
                .approval_speech_amount
                .as_deref()
                .and_then(crate::models::user_preference::parse_style_name);
            self.preference_approval_speech_wording = prefs
                .approval_speech_wording
                .as_deref()
                .and_then(crate::models::user_preference::parse_style_name);
            self.preference_wait_lines_amount = prefs
                .wait_lines_amount
                .as_deref()
                .and_then(crate::models::user_preference::parse_style_name);
            self.preference_reply_speech_wording = prefs
                .reply_speech_wording
                .as_deref()
                .and_then(crate::models::user_preference::parse_style_name);
            self.preference_reply_speech_show_in_chat = prefs.reply_speech_show_in_chat;
            self.preference_reply_speech_spoken = prefs.reply_speech_spoken;
            self.preference_approval_speech_spoken = prefs.approval_speech_spoken;
            self.preference_spoken_languages =
                crate::models::user_preference::stored_spoken_languages(prefs.spoken_languages);
            self.client_tool_decisions =
                crate::models::user_preference::client_tool_decisions_from_json(
                    &prefs.client_tool_decisions,
                );
        }
    }
}

/// Header name for the forwarded access token (typically set by oauth2-proxy).
/// This token can be used for delegated access to external APIs like MS Graph.
pub const X_FORWARDED_ACCESS_TOKEN: &str = "X-Forwarded-Access-Token";

#[derive(Debug, Clone)]
pub struct MeProfile {
    /// The user profile extracted from the JWT token.
    pub profile: UserProfile,
    /// The raw OIDC token received via the Authorization header.
    pub oidc_token: String,
    /// The raw ID token claims for consumer-specific rendering.
    pub id_token_claims: Value,
    /// The raw access token for external APIs like MS Graph.
    /// This is extracted from the X-Forwarded-Access-Token header,
    /// which is typically set by oauth2-proxy when configured to forward
    /// the original IdP access token.
    pub access_token: Option<String>,
}

// Implement Deref for backwards compatibility with code that uses MeProfile.0
impl std::ops::Deref for MeProfile {
    type Target = UserProfile;
    fn deref(&self) -> &Self::Target {
        &self.profile
    }
}

impl MeProfile {
    pub fn to_subject(&self) -> Subject {
        // Use UserWithGroups if we have organization-specific information
        // (either organization_user_id or organization_group_ids)
        if self.profile.organization_user_id.is_some()
            || !self.profile.organization_group_ids.is_empty()
        {
            Subject::UserWithOrganizationInfo {
                id: self.profile.id.clone(),
                organization_user_id: self.profile.organization_user_id.clone(),
                organization_group_ids: self.profile.organization_group_ids.clone(),
            }
        } else {
            Subject::User(self.profile.id.clone())
        }
    }
}

#[instrument(skip_all)]
pub async fn user_profile_from_token(
    app_state: &AppState,
    token: &str,
    accept_language_header: Option<&str>,
    forwarded_access_token: Option<&str>,
) -> Result<(UserProfile, Value), StatusCode> {
    // Decode the token
    // We don't validate anything, as we always run behind oauth2-proxy which handles verification
    let token_data = match insecure_decode::<Value>(token) {
        Ok(data) => data,
        Err(_) => return Err(StatusCode::UNAUTHORIZED),
    };
    let id_token_claims = token_data.claims;

    let normalized_profile = normalize_profile(id_token_claims.clone());
    let mut normalized_profile =
        normalized_profile.map_err(|_e| StatusCode::INTERNAL_SERVER_ERROR)?;
    if app_state.config.integrations.entra_id.group_overage.enabled
        && has_groups_overage(&id_token_claims)
        && let Some(resolver) = &app_state.entra_group_overage
    {
        let groups = resolver
            .resolve_groups(&id_token_claims, forwarded_access_token)
            .await;
        normalized_profile.organization_group_ids = groups.clone();
        normalized_profile.groups = groups;
    }

    let user = get_or_create_user(
        &app_state.db,
        &normalized_profile.iss,
        &normalized_profile.sub,
        normalized_profile.email.as_deref(),
    )
    .await
    .map_err(|_e| StatusCode::INTERNAL_SERVER_ERROR)?;
    if let Some(entra_object_id) = normalized_profile.organization_user_id.as_deref()
        && let Err(error) = record_entra_object_id(&app_state.db, &user, entra_object_id).await
    {
        // Best effort: only the Teams bot depends on it, and the next login retries.
        tracing::warn!(%error, user_id = %user.id, "Failed to record the Entra object ID");
    }

    let user_id = user.id;
    let id_token_xms_pl = normalized_profile.id_token_xms_pl.clone();
    let id_token_xms_tpl = normalized_profile.id_token_xms_tpl.clone();
    let user_profile = UserProfile::from_id_token_profile(normalized_profile, user_id.to_string());
    let user_profile = complete_user_profile(
        app_state,
        user_profile,
        &user_id,
        accept_language_header,
        id_token_xms_pl.as_deref(),
        id_token_xms_tpl.as_deref(),
    )
    .await?;

    Ok((user_profile, id_token_claims))
}

/// Resolve the final language and apply stored preferences. Shared by the
/// token-based login and the Teams bot, which builds its profile from Graph.
pub(crate) async fn complete_user_profile(
    app_state: &AppState,
    mut user_profile: UserProfile,
    user_id: &sea_orm::prelude::Uuid,
    accept_language_header: Option<&str>,
    id_token_xms_pl: Option<&str>,
    id_token_xms_tpl: Option<&str>,
) -> Result<UserProfile, StatusCode> {
    user_profile.determine_final_language_with_config(
        accept_language_header,
        &app_state.reloadable.read().await.i18n.language,
        id_token_xms_pl,
        id_token_xms_tpl,
    );
    let prefs = get_user_preferences(&app_state.db, user_id)
        .await
        .map_err(|_e| StatusCode::INTERNAL_SERVER_ERROR)?;
    user_profile.client_tool_file_approval = app_state.config.desktop_sidecar.file_upload_approval;
    user_profile.apply_user_preferences(prefs);
    Ok(user_profile)
}

/// Middleware that extracts and validates user profile from JWT token
///
/// This middleware decodes the JWT token from the Authorization header,
/// normalizes the profile data, creates or retrieves the user from the database,
/// and adds the user profile to the request extensions for use by downstream handlers.
///
/// If the `X-Forwarded-Access-Token` header is present (typically set by oauth2-proxy),
/// it will be stored in the `MeProfile` for use with external APIs like MS Graph.
pub(crate) async fn user_profile_middleware(
    State(app_state): State<std::sync::Arc<AppState>>,
    mut req: Request,
    next: Next,
) -> Result<Response, StatusCode> {
    let auth_header = req
        .headers()
        .get(http::header::AUTHORIZATION)
        .and_then(Bearer::decode)
        .ok_or(StatusCode::UNAUTHORIZED)?;

    // Extract the forwarded access token if present (for external API access like MS Graph)
    let forwarded_access_token = req
        .headers()
        .get(X_FORWARDED_ACCESS_TOKEN)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.to_string());
    let accept_language_header = req
        .headers()
        .get(http::header::ACCEPT_LANGUAGE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);

    if let Ok((current_user, id_token_claims)) = crate::latency::stage(
        "request.authentication",
        user_profile_from_token(
            &app_state,
            auth_header.token(),
            accept_language_header.as_deref(),
            forwarded_access_token.as_deref(),
        ),
    )
    .await
    {
        req.extensions_mut().insert(MeProfile {
            profile: current_user,
            oidc_token: auth_header.token().to_string(),
            id_token_claims,
            access_token: forwarded_access_token,
        });
        Ok(next.run(req).await)
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}

const SUPPORTED_LANGUAGES: [&str; 6] = ["en", "de", "fr", "pl", "es", "zh"];

/// Warns at startup for language data no card or voice can reach today:
/// their language always passes [`normalize_supported_language`].
pub(crate) fn warn_unreachable_voice_language(what: &str, language: &str) {
    if !SUPPORTED_LANGUAGES.contains(&language) {
        tracing::warn!(
            "{what} for `{language}` are kept but unused until that language is supported; the voice uses only {}.",
            SUPPORTED_LANGUAGES.join(", ")
        );
    }
}

pub(super) fn normalize_supported_language(raw_language: Option<&str>) -> Option<&str> {
    let raw_language = raw_language?;

    for candidate in parse_language_candidates(raw_language) {
        if let Some(language) = SUPPORTED_LANGUAGES.iter().copied().find(|supported| {
            candidate == *supported
                || candidate
                    .strip_prefix(*supported)
                    .is_some_and(|suffix| suffix.starts_with('-'))
        }) {
            return Some(language);
        }
    }

    None
}

fn parse_language_candidates(raw_language: &str) -> Vec<String> {
    raw_language
        .split(',')
        .filter_map(|entry| entry.split(';').next())
        .map(str::trim)
        .filter(|entry| !entry.is_empty())
        .map(|entry| entry.replace('_', "-").to_ascii_lowercase())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::UserProfile;
    use super::{normalize_supported_language, parse_language_candidates};
    use crate::config::{I18nLanguageConfig, LanguageDetectionPriority};
    use crate::normalize_profile::IdTokenProfile;

    #[test]
    fn parses_accept_language_candidates_in_priority_order() {
        assert_eq!(
            parse_language_candidates("de-DE,de;q=0.9,en;q=0.8"),
            vec!["de-de".to_string(), "de".to_string(), "en".to_string()]
        );
    }

    #[test]
    fn normalizes_supported_language_from_exact_locale() {
        assert_eq!(normalize_supported_language(Some("fr-FR")), Some("fr"));
    }

    #[test]
    fn resolves_chinese_script_and_region_variants_to_zh() {
        for tag in ["zh", "zh-CN", "zh-Hans", "zh-TW", "zh-Hant"] {
            assert_eq!(normalize_supported_language(Some(tag)), Some("zh"));
        }
    }

    #[test]
    fn normalizes_supported_language_from_accept_language_header() {
        assert_eq!(
            normalize_supported_language(Some("it-IT,it;q=0.9,de-DE;q=0.8")),
            Some("de")
        );
    }

    #[test]
    fn returns_none_for_unsupported_language() {
        assert_eq!(normalize_supported_language(Some("it-IT,it;q=0.9")), None);
    }

    #[test]
    fn resolves_language_from_configured_id_token_priority() {
        let mut user_profile = UserProfile::from_id_token_profile(
            IdTokenProfile {
                iss: "iss".to_string(),
                sub: "sub".to_string(),
                email: None,
                name: None,
                picture: None,
                preferred_language: Some("de".to_string()),
                id_token_xms_pl: Some("de".to_string()),
                id_token_xms_tpl: Some("fr".to_string()),
                groups: Vec::new(),
                organization_user_id: None,
                organization_group_ids: Vec::new(),
            },
            "user-id".to_string(),
        );

        let language_config = I18nLanguageConfig {
            language_detection_priority: vec![LanguageDetectionPriority::IdTokenXmsTpl],
            default_language: "en".to_string(),
        };

        user_profile.determine_final_language_with_config(
            None,
            &language_config,
            Some("de"),
            Some("fr"),
        );
        assert_eq!(user_profile.preferred_language, "fr");
    }

    #[test]
    fn resolves_language_from_id_token_any_then_accept_header_then_default() {
        let mut user_profile = UserProfile::from_id_token_profile(
            IdTokenProfile {
                iss: "iss".to_string(),
                sub: "sub".to_string(),
                email: None,
                name: None,
                picture: None,
                preferred_language: None,
                id_token_xms_pl: Some("zz".to_string()),
                id_token_xms_tpl: Some("fr".to_string()),
                groups: Vec::new(),
                organization_user_id: None,
                organization_group_ids: Vec::new(),
            },
            "user-id".to_string(),
        );

        let language_config = I18nLanguageConfig {
            language_detection_priority: vec![
                LanguageDetectionPriority::IdTokenAny,
                LanguageDetectionPriority::BrowserAcceptLanguage,
            ],
            default_language: "en".to_string(),
        };

        user_profile.determine_final_language_with_config(
            Some("de-DE"),
            &language_config,
            Some("zz"),
            Some("fr"),
        );
        assert_eq!(user_profile.preferred_language, "fr");
    }

    #[test]
    fn resolves_configured_default_language_when_no_sources_match() {
        let mut user_profile = UserProfile::from_id_token_profile(
            IdTokenProfile {
                iss: "iss".to_string(),
                sub: "sub".to_string(),
                email: None,
                name: None,
                picture: None,
                preferred_language: None,
                id_token_xms_pl: None,
                id_token_xms_tpl: None,
                groups: Vec::new(),
                organization_user_id: None,
                organization_group_ids: Vec::new(),
            },
            "user-id".to_string(),
        );

        let language_config = I18nLanguageConfig {
            language_detection_priority: vec![LanguageDetectionPriority::BrowserAcceptLanguage],
            default_language: "es".to_string(),
        };

        user_profile.determine_final_language_with_config(
            Some("it-IT"),
            &language_config,
            None,
            None,
        );
        assert_eq!(user_profile.preferred_language, "es");
    }
}
