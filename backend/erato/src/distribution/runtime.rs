//! Runtime distribution artifacts loaded from the database.

use crate::config::{
    AppConfig, ConfigSourceFile, I18nRuntimeConfig, McpRuntimeConfig, TeamsInactivityNudgeConfig,
    VoiceSwitches,
};
use crate::db::entity::prelude::RuntimeConfiguration;
use crate::db::entity::runtime_configuration;
use crate::distribution::desktop_ui::{self, DesktopUiPackage};
use crate::distribution::translations::TranslationCatalogs;
use crate::distribution::{Distribution, experience_policy};
use crate::models::runtime_configuration::{
    ERATO_BACKEND_SOURCE_SERVICE, ERATO_TOML_SOURCE_TYPE, EXPERIENCE_POLICY_SOURCE_TYPE,
};
use crate::services::mcp_manager::McpServers;
use crate::state::AppState;
use crate::translation_po::TranslationPoCache;
use axum::body::Bytes;
use eyre::{Report, WrapErr, eyre};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

pub const ADMIN_PANEL_SOURCE_SERVICE: &str = "erato_admin_panel";
const TRANSLATION_PO_SOURCE_TYPE: &str = "translation_po";

/// A file that is made available by a runtime distribution producer.
#[derive(Clone, Debug, PartialEq, Eq, erato_memory::HeapSize)]
pub struct DistributionFile {
    pub filename: String,
    pub contents: String,
}

/// Files loaded from the runtime configuration table.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct DistributionBundle {
    files: Vec<DistributionFile>,
    compiled_translations: HashMap<String, Result<Bytes, String>>,
}

/// Evaluated MCP configuration and the session manager that serves it.
#[derive(Clone, Debug, erato_memory::HeapSize)]
pub struct McpAppState {
    pub config: McpRuntimeConfig,
    pub servers: McpServers,
}

impl DistributionBundle {
    /// Logical payloads in the published bundle, without cloning shared Bytes.
    /// Excludes filenames, container overhead and responses retaining old bundles.
    pub(crate) fn payload_bytes(&self) -> (usize, usize) {
        (
            self.files.iter().map(|file| file.contents.len()).sum(),
            self.compiled_translations
                .values()
                .map(|value| match value {
                    Ok(bytes) => bytes.len(),
                    Err(error) => error.len(),
                })
                .sum(),
        )
    }

    // Compile once per replacement bundle, before publishing it. Cache failures
    // too, preserving per-catalog HTTP errors without retrying on every request.
    pub(crate) fn from_files(files: Vec<DistributionFile>) -> Self {
        let compiler = TranslationPoCache::default();
        let mut compiled_translations = HashMap::new();
        for file in &files {
            if translation_locale(&file.filename).is_none() {
                continue;
            }
            // Match file()'s first-row behavior if the database has duplicates.
            compiled_translations
                .entry(file.filename.clone())
                .or_insert_with(|| {
                    compiler
                        .compile_messages_json_from_contents(&file.contents)
                        .map(Bytes::from)
                        .map_err(|error| error.to_string())
                });
        }
        Self {
            files,
            compiled_translations,
        }
    }

    /// Cheaply clone immutable response bytes while holding the state read lock.
    #[must_use]
    pub fn compiled_translation(&self, filename: &str) -> Option<Result<Bytes, String>> {
        self.compiled_translations.get(filename).cloned()
    }

    #[must_use]
    pub fn file(&self, filename: &str) -> Option<&DistributionFile> {
        self.files.iter().find(|file| file.filename == filename)
    }

    #[must_use]
    pub fn translation_locales(&self) -> Vec<&str> {
        self.files
            .iter()
            .filter_map(|file| translation_locale(&file.filename))
            .collect()
    }
}

/// [`ReloadableAppState`] behind its lock, as the application shares it.
///
/// Every `write()` counts as a change, whether it replaces the whole state
/// (a reload) or one field (an admin switch, a test). Values derived from
/// the state, such as the effective configuration, are cached against that
/// count, so a change of any kind is seen by the next reader.
#[derive(Debug)]
pub struct Reloadable {
    state: tokio::sync::RwLock<ReloadableAppState>,
    generation: AtomicU64,
    effective_config: std::sync::Mutex<Option<CachedEffectiveConfig>>,
}

#[derive(Debug)]
struct CachedEffectiveConfig {
    generation: u64,
    /// Held so its address cannot be reused by a different configuration.
    startup: Arc<AppConfig>,
    effective: Arc<AppConfig>,
}

impl Reloadable {
    #[must_use]
    pub fn new(state: ReloadableAppState) -> Self {
        Self {
            state: tokio::sync::RwLock::new(state),
            generation: AtomicU64::new(0),
            effective_config: std::sync::Mutex::new(None),
        }
    }

    pub async fn read(&self) -> tokio::sync::RwLockReadGuard<'_, ReloadableAppState> {
        self.state.read().await
    }

    pub fn try_read(
        &self,
    ) -> Result<tokio::sync::RwLockReadGuard<'_, ReloadableAppState>, tokio::sync::TryLockError>
    {
        self.state.try_read()
    }

    /// Lock for writing. The change count moves while the lock is held, so a
    /// reader that sees the new count also sees the written state.
    pub async fn write(&self) -> tokio::sync::RwLockWriteGuard<'_, ReloadableAppState> {
        let guard = self.state.write().await;
        self.generation.fetch_add(1, Ordering::Relaxed);
        guard
    }

    /// `startup` with the current runtime settings applied, built once per
    /// change of either and shared until the next.
    pub(crate) async fn effective_config(&self, startup: &Arc<AppConfig>) -> Arc<AppConfig> {
        let state = self.state.read().await;
        let generation = self.generation.load(Ordering::Relaxed);
        let mut cached = self
            .effective_config
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        if let Some(entry) = cached.as_ref()
            && entry.generation == generation
            && Arc::ptr_eq(&entry.startup, startup)
        {
            return entry.effective.clone();
        }
        let effective = Arc::new(apply_runtime_settings((**startup).clone(), &state));
        *cached = Some(CachedEffectiveConfig {
            generation,
            startup: startup.clone(),
            effective: effective.clone(),
        });
        effective
    }
}

/// Layer the runtime settings that may change without a restart over the
/// startup config.
fn apply_runtime_settings(mut config: AppConfig, reloadable: &ReloadableAppState) -> AppConfig {
    reloadable.mcp.config.apply_to(&mut config);
    reloadable.voice_switches.apply_to(&mut config);
    config.release_notes.clone_from(&reloadable.release_notes);
    config.i18n.language.clone_from(&reloadable.i18n.language);
    config.frontend.translation_po_compilation_mode =
        reloadable.i18n.translation_po_compilation_mode;
    config
        .integrations
        .ms_office
        .teams
        .bot
        .inactivity_nudge
        .clone_from(&reloadable.teams_nudge);
    config
}

/// The part of application state that may be replaced while the process is
/// running. The replacement is performed as one `RwLock` write, so readers
/// always observe a complete bundle.
#[derive(Clone, Debug)]
pub struct ReloadableAppState {
    pub distribution_bundle: DistributionBundle,
    pub i18n: I18nRuntimeConfig,
    pub translation_catalogs: TranslationCatalogs,
    /// `None` means no policy row exists — a valid complete state, distinct
    /// from a failed load, which keeps the previous policy. Kept out of the
    /// bundle above, whose files are served unauthenticated.
    pub experience_policy: Option<experience_policy::ExperiencePolicyDocument>,
    pub mcp: McpAppState,
    /// The desktop UI package served to sidecars; `None` without a `ui`
    /// artifact or when assembly failed. Rebuilt with the bundle, whose
    /// translation overrides it carries.
    pub desktop_ui_package: Option<Arc<DesktopUiPackage>>,
    /// The ordered release catalogue, visible only after audience resolution.
    pub release_notes: crate::config::ReleaseNotesConfig,
    /// The Teams inactivity nudge's settings, layered from the same sources
    /// as `mcp` so an admin-panel override applies without a restart. The
    /// nudge producer reads them on every use (`ms_teams_bot::nudge`). A
    /// section that fails validation keeps the previous settings, as a
    /// malformed policy does, so it cannot hold up the rest of a reload.
    pub teams_nudge: TeamsInactivityNudgeConfig,
    /// The voice features' on/off switches, layered from the same sources so
    /// the admin panel switches them without a restart. Handlers and the
    /// page read them per request; a section that fails its checks keeps
    /// the previous switches, as the nudge does.
    pub voice_switches: VoiceSwitches,
}

impl ReloadableAppState {
    #[must_use]
    pub fn new(config: &AppConfig, distribution: &Distribution, mcp_servers: McpServers) -> Self {
        let distribution_bundle = DistributionBundle::default();
        let i18n = I18nRuntimeConfig::from_app_config(config);
        let translation_catalogs = TranslationCatalogs::new(&i18n);
        Self {
            desktop_ui_package: desktop_ui::assemble_for_state(
                config,
                distribution,
                &translation_catalogs,
                &distribution_bundle,
            ),
            distribution_bundle,
            i18n,
            translation_catalogs,
            experience_policy: None,
            mcp: McpAppState {
                config: McpRuntimeConfig::from_app_config(config),
                servers: mcp_servers,
            },
            release_notes: config.release_notes.clone(),
            teams_nudge: config
                .integrations
                .ms_office
                .teams
                .bot
                .inactivity_nudge
                .clone(),
            voice_switches: VoiceSwitches::from_app_config(config),
        }
    }
}

impl ReloadableAppState {
    pub async fn load(app_state: &AppState) -> Result<Self, Report> {
        crate::metrics::components::scope(
            crate::metrics::components::Component::RuntimeDistribution,
            Self::load_memory_inner(app_state),
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn load_memory_inner(app_state: &AppState) -> Result<Self, Report> {
        // Scoped so the read guard drops here: callers assign the result into
        // a `write()` on the same lock.
        let (
            previous_policy,
            previous_mcp,
            previous_nudge,
            previous_i18n,
            previous_catalogs,
            previous_voice,
        ) = {
            let previous = app_state.reloadable.read().await;
            (
                previous.experience_policy.clone(),
                previous.mcp.clone(),
                previous.teams_nudge.clone(),
                previous.i18n.clone(),
                previous.translation_catalogs.clone(),
                previous.voice_switches,
            )
        };

        let mut config_sources = load_toml_sources(app_state, ERATO_BACKEND_SOURCE_SERVICE).await?;
        config_sources.extend(load_toml_sources(app_state, ADMIN_PANEL_SOURCE_SERVICE).await?);
        let mcp_config = McpRuntimeConfig::from_toml_sources(&config_sources)?;
        let i18n = match I18nRuntimeConfig::from_toml_sources(&config_sources) {
            Ok(i18n) => i18n,
            Err(error) => {
                tracing::error!(%error, "Failed to load internationalization settings; keeping the previous settings");
                previous_i18n.clone()
            }
        };
        let translation_catalogs = if i18n.translation_po_compilation_mode
            == previous_i18n.translation_po_compilation_mode
            && i18n.language.default_language == previous_i18n.language.default_language
        {
            previous_catalogs
        } else {
            TranslationCatalogs::new(&i18n)
        };

        let translation_rows = RuntimeConfiguration::find()
            .filter(runtime_configuration::Column::SourceService.eq(ADMIN_PANEL_SOURCE_SERVICE))
            .filter(runtime_configuration::Column::SourceType.eq(TRANSLATION_PO_SOURCE_TYPE))
            .order_by_asc(runtime_configuration::Column::SourceFilename)
            .all(&app_state.db)
            .await?;

        let mut files = Vec::with_capacity(translation_rows.len());
        for row in translation_rows {
            let Some(filename) = row.source_filename else {
                tracing::warn!("Ignoring runtime translation without a filename");
                continue;
            };
            if translation_locale(&filename).is_none() {
                tracing::warn!(source_filename = %filename, "Ignoring runtime translation with an invalid filename");
                continue;
            }

            files.push(DistributionFile {
                filename,
                contents: app_state.decrypt(&row.config)?,
            });
        }

        let (distribution_bundle, desktop_ui_package) = {
            let config = app_state.config.clone();
            let distribution = app_state.distribution.clone();
            let translation_catalogs = translation_catalogs.clone();
            tokio::task::spawn_blocking(move || {
                let bundle = DistributionBundle::from_files(files);
                let package = desktop_ui::assemble_for_state(
                    &config,
                    &distribution,
                    &translation_catalogs,
                    &bundle,
                );
                (bundle, package)
            })
            .await
            .wrap_err("Runtime translation compilation task failed")?
        };

        // A malformed policy must not take the translation bundle down: carry
        // the previous policy forward so the swap stays one complete write. On
        // a cold start that previous policy is `None`.
        let experience_policy = match load_experience_policy(app_state).await {
            Ok(policy) => policy,
            Err(error) => {
                tracing::error!(%error, "Failed to load experience policy; keeping the previous policy");
                previous_policy
            }
        };

        let changed_server_ids = if previous_mcp.config == mcp_config {
            Vec::new()
        } else {
            previous_mcp.servers.reconfigure(&mcp_config).await
        };
        if !changed_server_ids.is_empty() {
            tracing::info!(
                ?changed_server_ids,
                "Invalidated sessions for reconfigured MCP servers"
            );
        }

        let release_notes =
            match crate::config::ReleaseNotesConfig::from_toml_sources(&config_sources) {
                Ok(notes) => notes,
                Err(error) => {
                    // Fail closed for news without blocking policy or translation reloads.
                    tracing::error!(%error, "Invalid release notes catalogue");
                    Default::default()
                }
            };
        let teams_nudge = load_teams_nudge(app_state, &config_sources, previous_nudge);
        let voice_switches = load_voice_switches(app_state, &config_sources, previous_voice);

        Ok(Self {
            distribution_bundle,
            i18n,
            translation_catalogs,
            experience_policy,
            mcp: McpAppState {
                config: mcp_config,
                servers: previous_mcp.servers,
            },
            desktop_ui_package,
            release_notes,
            teams_nudge,
            voice_switches,
        })
    }
}

/// The Teams inactivity nudge's section from the layered sources, or the
/// previous settings when it fails validation. Whether the bot is enabled
/// and whether scheduled deliveries run are startup settings: the section is
/// validated against the first, and switching the nudge on without the
/// second is accepted but logged, because nothing would be sent.
fn load_teams_nudge(
    app_state: &AppState,
    config_sources: &[ConfigSourceFile],
    previous: TeamsInactivityNudgeConfig,
) -> TeamsInactivityNudgeConfig {
    let bot_enabled = app_state.config.integrations.ms_office.teams.bot.enabled;
    let next = match TeamsInactivityNudgeConfig::from_toml_sources(config_sources, bot_enabled) {
        Ok(next) => next,
        Err(error) => {
            tracing::error!(
                %error,
                "Failed to load the Teams inactivity nudge settings; keeping the previous settings"
            );
            return previous;
        }
    };
    if next != previous {
        if next.enabled && !app_state.config.scheduled_deliveries.enabled {
            tracing::warn!(
                "The Teams inactivity nudge is enabled, but `scheduled_deliveries.enabled` is off; \
                 no tips are sent until it is on, which takes a restart"
            );
        }
        tracing::info!(
            enabled = next.enabled,
            "Reloaded the Teams inactivity nudge settings"
        );
    }
    next
}

/// The voice switches from the layered sources. When they fail the checks a
/// feature switched on must pass, the previous ones, with what the sources
/// switch off switched off all the same.
fn load_voice_switches(
    app_state: &AppState,
    config_sources: &[ConfigSourceFile],
    previous: VoiceSwitches,
) -> VoiceSwitches {
    let next = match VoiceSwitches::from_toml_sources(config_sources, &app_state.config) {
        Ok(next) => next,
        Err(refused) => {
            tracing::error!(
                error = %refused.error,
                "Failed to load the voice switches; keeping the previous switches, except those the sources switch off"
            );
            refused.keep(previous)
        }
    };
    if next != previous {
        tracing::info!(
            conversational = next.conversational,
            read_aloud = next.read_aloud,
            voice_commands = next.voice_commands,
            voice_decisions = next.voice_decisions,
            "Reloaded the voice switches"
        );
    }
    next
}

/// Load the org-wide experience policy from the runtime configuration table.
///
/// Zero rows is `Ok(None)`: the admin panel unpins by deleting the row, so
/// absence must clear the policy rather than trigger keep-previous. Rows that
/// exist but none named for the live slug is an `Err`, so a defective write
/// keeps the previous policy instead of silently unpinning the whole org.
async fn load_experience_policy(
    app_state: &AppState,
) -> Result<Option<experience_policy::ExperiencePolicyDocument>, Report> {
    let rows = RuntimeConfiguration::find()
        .filter(runtime_configuration::Column::SourceService.eq(ADMIN_PANEL_SOURCE_SERVICE))
        .filter(runtime_configuration::Column::SourceType.eq(EXPERIENCE_POLICY_SOURCE_TYPE))
        .order_by_asc(runtime_configuration::Column::SourceFilename)
        .all(&app_state.db)
        .await?;

    if rows.is_empty() {
        return Ok(None);
    }

    let live_filename =
        experience_policy::experience_policy_filename(experience_policy::EXPERIENCE_POLICY_SLUG)?;
    let mut matching = rows
        .iter()
        .filter(|row| row.source_filename.as_deref() == Some(live_filename.as_str()));
    let Some(row) = matching.next() else {
        let seen = rows
            .iter()
            .map(|row| row.source_filename.as_deref().unwrap_or("<none>"))
            .collect::<Vec<_>>()
            .join(", ");
        return Err(eyre!(
            "experience policy rows exist but none is named {live_filename}; saw: {seen}"
        ));
    };
    // The table has no uniqueness on (source_service, source_type,
    // source_filename), so first-match keeps the load deterministic — but a
    // duplicate points at a buggy writer.
    if matching.next().is_some() {
        tracing::warn!(
            source_filename = %live_filename,
            "Multiple experience policy rows share the live filename; using the first"
        );
    }

    let contents = app_state.decrypt(&row.config)?;
    let document = experience_policy::parse_experience_policy(&contents)?;
    Ok(Some(document))
}

async fn load_toml_sources(
    app_state: &AppState,
    source_service: &str,
) -> Result<Vec<ConfigSourceFile>, Report> {
    RuntimeConfiguration::find()
        .filter(runtime_configuration::Column::SourceService.eq(source_service))
        .filter(runtime_configuration::Column::SourceType.eq(ERATO_TOML_SOURCE_TYPE))
        .order_by_asc(runtime_configuration::Column::SourceFilename)
        .all(&app_state.db)
        .await?
        .into_iter()
        .enumerate()
        .map(|(index, row)| {
            Ok(ConfigSourceFile {
                source_filename: row
                    .source_filename
                    .unwrap_or_else(|| format!("{source_service}-{index}.toml")),
                contents: app_state.decrypt(&row.config)?,
            })
        })
        .collect()
}

/// Return the locale encoded by an admin-panel translation filename.
///
/// Runtime translation files intentionally have a narrow name contract:
/// `overrides/<locale>.po`. Rejecting all other paths keeps the public serving
/// route independent of filesystem path handling.
#[must_use]
pub fn translation_locale(filename: &str) -> Option<&str> {
    let locale = filename.strip_prefix("overrides/")?.strip_suffix(".po")?;
    if locale.is_empty()
        || locale.contains('/')
        || !locale
            .chars()
            .all(|character| character.is_ascii_alphanumeric() || matches!(character, '-' | '_'))
    {
        return None;
    }
    Some(locale)
}

pub fn translation_filename(locale: &str) -> Result<String, Report> {
    if translation_locale(&format!("overrides/{locale}.po")) != Some(locale) {
        return Err(eyre!("invalid translation locale"));
    }
    Ok(format!("overrides/{locale}.po"))
}

impl erato_memory::HeapSize for DistributionBundle {
    fn heap_size(&self, c: &mut erato_memory::Context) {
        c.measure(&self.files);
        c.estimated(
            self.compiled_translations.capacity()
                * (std::mem::size_of::<(String, Result<Bytes, String>)>() + 1),
        );
        for (name, value) in &self.compiled_translations {
            c.measure(name);
            match value {
                Ok(bytes) => {
                    c.estimated(bytes.len());
                    c.unmeasured("Bytes shared backing", 1);
                }
                Err(error) => c.measure(error),
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn translation(contents: &str) -> DistributionFile {
        DistributionFile {
            filename: "overrides/de.po".into(),
            contents: contents.into(),
        }
    }

    #[test]
    fn compiled_translations_share_bytes_and_replacement_drops_stale_catalogs() {
        let old = DistributionBundle::from_files(vec![translation(
            "msgid \"Hello\"\nmsgstr \"Hallo\"\n",
        )]);
        let first = old
            .compiled_translation("overrides/de.po")
            .unwrap()
            .unwrap();
        assert_eq!(
            old.payload_bytes(),
            (old.files[0].contents.len(), first.len())
        );
        assert_eq!(DistributionBundle::default().payload_bytes(), (0, 0));
        let again = old
            .compiled_translation("overrides/de.po")
            .unwrap()
            .unwrap();
        assert_eq!(first.as_ptr(), again.as_ptr());
        let replacement = DistributionBundle::from_files(vec![translation(
            "msgid \"Hello\"\nmsgstr \"Guten Tag\"\n",
        )]);
        assert_ne!(
            first,
            replacement
                .compiled_translation("overrides/de.po")
                .unwrap()
                .unwrap()
        );
        assert!(
            DistributionBundle::default()
                .compiled_translation("overrides/de.po")
                .is_none()
        );
        // Responses already in flight keep their immutable bytes after a reload.
        drop(old);
        assert_eq!(first, again);
    }

    #[test]
    fn invalid_catalog_is_cached_without_hiding_other_locales() {
        let bundle = DistributionBundle::from_files(vec![
            translation("msgid unquoted"),
            DistributionFile {
                filename: "overrides/en.po".into(),
                contents: "msgid \"Hello\"\nmsgstr \"Hello\"\n".into(),
            },
        ]);
        assert!(
            bundle
                .compiled_translation("overrides/de.po")
                .unwrap()
                .is_err()
        );
        assert!(
            bundle
                .compiled_translation("overrides/en.po")
                .unwrap()
                .is_ok()
        );
        assert_eq!(bundle.translation_locales(), vec!["de", "en"]);
    }

    #[test]
    fn accepts_only_runtime_translation_filenames() {
        assert_eq!(translation_locale("overrides/de.po"), Some("de"));
        assert_eq!(translation_locale("overrides/en-US.po"), Some("en-US"));
        assert_eq!(translation_locale("overrides/de.json"), None);
        assert_eq!(translation_locale("overrides/nested/de.po"), None);
        assert_eq!(translation_locale("../overrides/de.po"), None);
        assert_eq!(translation_locale("overrides/.po"), None);
    }
}
