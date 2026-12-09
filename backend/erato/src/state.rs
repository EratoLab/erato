use crate::actors::manager::ActorManager;
use crate::config::{AppConfig, ChatProviderConfig, PromptSourceSpecification, SummaryConfig};
use crate::distribution::Distribution;
use crate::distribution::runtime::{McpAppState, Reloadable, ReloadableAppState};
use crate::policy::engine::PolicyEngine;
use crate::policy::types::Subject;
use crate::query_metrics::install_postgres_query_metrics;
use crate::services::background_tasks::BackgroundTaskManager;
use crate::services::file_storage::{FileStorage, SHAREPOINT_PROVIDER_ID};
use crate::services::file_type_detection::FileTypeDetector;
use crate::services::genai::GenAIClient;
use crate::services::langfuse::{LangfuseClient, LangfusePrompt};
use crate::services::mcp_manager::McpServers;
use crate::services::prompt_guardrails::CompiledPromptGuardrails;
use crate::services::template_rendering::consumers::{
    chat_provider_headers::ChatProviderHeadersRenderer, system_prompt::SystemPromptRenderer,
};
use crate::services::template_rendering::contexts::{
    chat_provider_headers::ChatProviderHeadersContext, system_prompt::SystemPromptContext,
};
use aes_gcm_siv::aead::{Aead, KeyInit, OsRng, rand_core::RngCore};
use aes_gcm_siv::{Aes256GcmSiv, Nonce};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use eyre::{OptionExt, Report};
use genai::adapter::AdapterKind;
use genai::resolver::{AuthData, Endpoint, ServiceTargetResolver};
use genai::{Client as GenaiClient, ModelIden, ServiceTarget};
use moka::future::Cache;
use reqwest;
use reqwest::header::{HeaderMap, HeaderName, HeaderValue};
use sea_orm::prelude::Uuid;
use sea_orm::{ConnectOptions, Database, DatabaseConnection};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::hash::Hash;
use std::str::FromStr;
use std::sync::Arc;
use std::time::Duration;
use tokio::sync::Semaphore;
use tracing::instrument;
use url::Url;

const ENCRYPTED_VALUE_PREFIX: &str = "enc-v1";
const DEFAULT_SUMMARY_SYSTEM_PROMPT: &str = "Generate a summary for the topic of the following chat, based on the first message to the chat. The summary should be a short single sentence description like e.g. `Regex Search-and-Replace with Ripgrep` or `Explain a customer support handoff`. Only return that sentence and nothing else.";

/// Shared prepared templates and notification-invalidated authorization fact cache
/// This is used for the global policy engine instance in AppState
#[derive(Debug, Clone)]
pub struct GlobalPolicyEngine {
    engine: PolicyEngine,
}

impl Default for GlobalPolicyEngine {
    fn default() -> Self {
        Self::new()
    }
}

impl GlobalPolicyEngine {
    pub fn new() -> Self {
        Self {
            engine: PolicyEngine::new(),
        }
    }

    /// A request engine for the effective configuration
    /// ([`AppState::effective_config`]). The engine remembers the template of
    /// the one configuration it saw last, so pass only that configuration
    /// here; a caller with any other one uses [`Self::request_engine_for`],
    /// or the two would keep displacing each other's template.
    pub async fn request_engine(
        &self,
        db: &DatabaseConnection,
        config: &Arc<AppConfig>,
    ) -> Result<PolicyEngine, Report> {
        self.engine.for_request_shared(db, config).await
    }

    /// A request engine for any configuration, looked up by its content.
    pub async fn request_engine_for(
        &self,
        db: &DatabaseConnection,
        config: &AppConfig,
    ) -> Result<PolicyEngine, Report> {
        self.engine.for_request(db, config).await
    }

    /// Create a request context without resource database queries
    /// Returns a request-scoped PolicyEngine clone for use in the request handler
    #[instrument(skip_all)]
    pub async fn get_engine_with_rebuild_check(
        &self,
        db: &DatabaseConnection,
        config: &AppConfig,
        _time_threshold: Duration,
    ) -> Result<PolicyEngine, Report> {
        self.request_engine_for(db, config).await
    }

    /// Initialize configuration for non-request callers.
    pub async fn rebuild_data_if_needed(
        &self,
        db: &DatabaseConnection,
        config: &AppConfig,
    ) -> Result<(), Report> {
        self.engine.rebuild_data_if_needed(db, config).await
    }

    /// Compatibility: committed change notifications handle targeted invalidation.
    pub async fn invalidate_data(&self) {
        self.engine.invalidate_data().await;
    }
}

/// The startup configuration, shared by every clone of [`AppState`].
///
/// Axum clones the state for each middleware and extractor of a request; a
/// deep copy of the configuration each time was most of a small request's
/// CPU time. Reading goes through `Deref`. Writing (tests adjust a state's
/// configuration) copies it first if another holder shares it, so each
/// `AppState` still has a configuration of its own, as before.
#[derive(Clone, Debug)]
pub struct SharedConfig(Arc<AppConfig>);

impl SharedConfig {
    /// The shared allocation, for callers that keep the configuration.
    #[must_use]
    pub fn arc(&self) -> &Arc<AppConfig> {
        &self.0
    }
}

impl From<AppConfig> for SharedConfig {
    fn from(config: AppConfig) -> Self {
        Self(Arc::new(config))
    }
}

impl std::ops::Deref for SharedConfig {
    type Target = AppConfig;

    fn deref(&self) -> &AppConfig {
        &self.0
    }
}

impl std::ops::DerefMut for SharedConfig {
    fn deref_mut(&mut self) -> &mut AppConfig {
        Arc::make_mut(&mut self.0)
    }
}

impl erato_memory::HeapSize for SharedConfig {
    fn heap_size(&self, c: &mut erato_memory::Context) {
        self.0.heap_size(c);
    }
}

pub struct AppState {
    #[doc(hidden)]
    pub memory_reservation: Option<crate::metrics::owned::Reservation>,
    pub db: DatabaseConnection,
    /// Teams bot runtime; `None` unless `integrations.ms_office.teams.bot.enabled`.
    pub ms_teams_bot: Option<Arc<crate::ms_teams_bot::TeamsBot>>,
    /// Shared Graph resolver and cache; absent when overage resolution is disabled.
    pub entra_group_overage:
        Option<Arc<crate::services::entra_group_overage::EntraGroupOverageResolver>>,
    pub default_file_storage_provider: Option<String>,
    pub file_storage_providers: HashMap<String, FileStorage>,
    pub config: SharedConfig,
    pub client_operations: crate::services::client_operations::OperationRegistry,
    /// Executor streams held by this replica (ERMAIN-1000).
    pub executor_streams: crate::services::client_operations::executor_stream::ExecutorStreamHub,
    /// Startup-compiled guardrails; each scan clones its selected regexes.
    pub prompt_guardrails: Arc<CompiledPromptGuardrails>,
    /// Producers and channels of scheduled deliveries (reminders, nudges).
    pub scheduled_deliveries: Arc<crate::services::scheduled_deliveries::DeliveryRegistry>,
    pub actor_manager: ActorManager,
    pub langfuse_client: LangfuseClient,
    pub global_policy_engine: GlobalPolicyEngine,
    pub background_tasks: BackgroundTaskManager,
    pub system_prompt_renderer: SystemPromptRenderer,
    /// Concrete, startup-discovered artifacts made available by this process.
    pub distribution: Arc<Distribution>,
    pub reloadable: Arc<Reloadable>,
    /// Optional inference client used instead of provider-specific clients built from config.
    /// This allows tests to inject deterministic responses and provider failures.
    pub genai_client_override: Option<Arc<dyn GenAIClient>>,
    /// Cache mapping file identity -> raw file bytes (for both text and images)
    pub file_bytes_cache: Cache<FileCacheKey, crate::metrics::owned::Cached<Vec<u8>>>,
    /// Cache mapping file identity -> parsed file contents (text files only)
    pub file_contents_cache: Cache<FileCacheKey, crate::metrics::owned::Cached<String>>,
    /// Cache mapping file_contents -> token count
    pub token_count_cache: Cache<String, crate::metrics::owned::Cached<usize>>,
    /// The voice-command words per card language, built once from the config.
    pub voice_command_words: Arc<crate::services::approval_voice_commands::CommandWordsByLanguage>,
    /// The readings the voice uses per language, built once from the config.
    pub speech_readings: Arc<crate::services::speech::readings::ReadingsByLanguage>,
    /// Model label mappings per user, tool and argument shape.
    pub tool_label_cache: crate::services::tool_display::label::cache::ToolLabelCache,
    /// How long one labeller request may take; tests shorten it.
    pub tool_label_timeout: std::time::Duration,
    /// Labeller requests in flight on this replica; a call past the cap is
    /// not labelled by a model.
    pub tool_label_permits: Arc<Semaphore>,
    /// Global limiter for file processing work on cache misses.
    pub file_processing_semaphore: Arc<Semaphore>,
    /// Global limiter for end-to-end per-file processing concurrency.
    pub file_processing_pipeline_semaphore: Arc<Semaphore>,
    /// File processor for extracting text from files
    pub file_processor: Arc<dyn crate::services::file_processor::FileProcessor>,
    /// Optional Magika detector. `None` preserves the configured naive behavior.
    pub file_type_detector: Option<Arc<dyn FileTypeDetector>>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AvailableModel {
    pub reasoning_effort_options: Vec<crate::config::ModelReasoningEffort>,
    pub reasoning_effort_default: Option<crate::config::ModelReasoningEffort>,
    pub chat_provider_id: String,
    pub model_display_name: String,
    pub model_description: Option<String>,
    pub model_icon: Option<String>,
}

#[derive(Clone, Debug, Eq, PartialEq, Hash)]
pub struct FileCacheKey {
    pub file_id: Uuid,
    pub etag: Option<String>,
}

impl std::fmt::Debug for AppState {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("AppState")
            .field("db", &"<DatabaseConnection>")
            .field(
                "default_file_storage_provider",
                &self.default_file_storage_provider,
            )
            .field(
                "file_storage_providers",
                &self.file_storage_providers.keys(),
            )
            .field("config", &self.config)
            .field("actor_manager", &self.actor_manager)
            .field("langfuse_client", &self.langfuse_client)
            .field("global_policy_engine", &self.global_policy_engine)
            .field("background_tasks", &self.background_tasks)
            .field("system_prompt_renderer", &self.system_prompt_renderer)
            .field("distribution", &self.distribution)
            .field("reloadable", &self.reloadable)
            .field(
                "genai_client_override",
                &self.genai_client_override.as_ref().map(|_| "<GenAIClient>"),
            )
            .field("file_bytes_cache", &"<Cache>")
            .field("file_contents_cache", &"<Cache>")
            .field("token_count_cache", &"<Cache>")
            .field("tool_label_cache", &"<Cache>")
            .field("file_processing_semaphore", &"<Semaphore>")
            .field("file_processing_pipeline_semaphore", &"<Semaphore>")
            .field("file_processor", &"<FileProcessor>")
            .field(
                "file_type_detector",
                &self
                    .file_type_detector
                    .as_ref()
                    .map(|_| "<FileTypeDetector>"),
            )
            .finish()
    }
}

impl AppState {
    pub async fn default_language(&self) -> String {
        self.reloadable
            .read()
            .await
            .i18n
            .language
            .default_language
            .clone()
    }

    pub async fn new(mut config: AppConfig) -> Result<Self, Report> {
        let prompt_guardrails = Arc::new(CompiledPromptGuardrails::new(&config.guardrails)?);
        let distribution = Arc::new(Distribution::load(&config));
        crate::server::router::ensure_office_addin_manifests_support_launch_events(
            &config.integrations.ms_office.addin,
            &distribution.frontend_bundles.office_addin,
        )?;
        let mcp_servers = McpServers::new(&config);
        let reloadable = Arc::new(Reloadable::new(ReloadableAppState::new(
            &config,
            &distribution,
            mcp_servers.clone(),
        )));

        let mut db_connect_options = ConnectOptions::new(config.database_url.expose_secret());
        if crate::latency::enabled() {
            db_connect_options.map_sqlx_postgres_pool_opts(|options| {
                options
                    .acquire_time_level(tracing::log::LevelFilter::Debug)
                    .acquire_slow_threshold(Duration::from_millis(100))
            });
        }
        // TODO: Change level to Debug, but that also seems to deactivate some other logging (e.g. Errors during request?)
        // db_connect_options.sqlx_logging_level(LevelFilter::Debug);
        let mut db = Database::connect(db_connect_options).await?;
        if config.integrations.prometheus.enabled {
            install_postgres_query_metrics(&mut db);
        }
        let file_storage_providers = Self::build_file_storage_providers(&config)?;
        // Perform connectivity checks for MCP servers
        // Failures are logged but not fatal
        mcp_servers.check_connectivity().await;

        let ms_teams_bot =
            crate::ms_teams_bot::TeamsBot::from_config(&config.integrations.ms_office.teams)?;
        let mut scheduled_deliveries =
            crate::services::scheduled_deliveries::DeliveryRegistry::new();
        scheduled_deliveries
            .register_channel(Arc::new(crate::services::browser_inbox::BrowserChannel));
        if let Some(bot) = &ms_teams_bot {
            crate::ms_teams_bot::nudge::register(
                &mut scheduled_deliveries,
                bot,
                reloadable.clone(),
            );
        }
        scheduled_deliveries.register_producer(Arc::new(
            crate::services::scheduled_items::ReminderProducer::reloadable(
                ms_teams_bot
                    .as_ref()
                    .and_then(|bot| bot.settings.public_base_url.clone()),
                reloadable.clone(),
            ),
        ));
        let scheduled_deliveries = Arc::new(scheduled_deliveries);
        let actor_manager = ActorManager::new(
            db.clone(),
            config.clone(),
            scheduled_deliveries.clone(),
            Arc::new(file_storage_providers.clone()),
        )
        .await;
        let langfuse_client = LangfuseClient::from_config(
            &config.integrations.langfuse,
            Some(config.environment.clone()),
        )?;

        // Initialize the global policy engine
        let global_policy_engine = GlobalPolicyEngine::new();

        // Initialize the background task manager
        let background_tasks = BackgroundTaskManager::new(
            Some(db.clone()),
            config.generation_status.clone(),
            config
                .delegation
                .any_route_enabled()
                .then_some(config.delegation.run_timeout_seconds),
        )
        // The lease only has to arbitrate once a write can be refused because
        // of it, which is what the task route turns on.
        .with_lease_identity_guard(
            config.delegation.tasks.enabled
                || config.client_tools.durable_operations_enabled
                || config.chat_history_compaction.enabled,
        )
        .with_executor_stream_cleanup(config.client_tools.executor_stream_enabled);

        // Initialize the system prompt renderer
        let system_prompt_renderer = SystemPromptRenderer::new();

        // Initialize file bytes cache with MB-based weigher
        let file_bytes_cache = Cache::builder()
            .weigher(
                |_key: &FileCacheKey, value: &crate::metrics::owned::Cached<Vec<u8>>| -> u32 {
                    // Weight by byte vector length
                    value.len().try_into().unwrap_or(u32::MAX)
                },
            )
            .max_capacity(config.caches.file_bytes_cache_mb * 1024 * 1024)
            .time_to_idle(Duration::from_hours(12))
            .build();

        // Initialize file contents cache with MB-based weigher
        let file_contents_cache = Cache::builder()
            .weigher(
                |_key: &FileCacheKey, value: &crate::metrics::owned::Cached<String>| -> u32 {
                    // Weight by string byte length
                    value.len().try_into().unwrap_or(u32::MAX)
                },
            )
            .max_capacity(config.caches.file_contents_cache_mb * 1024 * 1024)
            .time_to_idle(Duration::from_hours(12))
            .build();

        // Initialize token count cache with MB-based weigher
        let token_count_cache = Cache::builder()
            .weigher(
                |key: &String, _value: &crate::metrics::owned::Cached<usize>| -> u32 {
                    // Weight by key (content) size since that's the bulk of the data
                    key.len().try_into().unwrap_or(u32::MAX)
                },
            )
            .max_capacity(config.caches.token_count_cache_mb * 1024 * 1024)
            .time_to_idle(Duration::from_hours(12))
            .build();

        let file_processing_parallelism = config.caches.file_processing_parallelism.max(1);
        let file_processing_semaphore = Arc::new(Semaphore::new(file_processing_parallelism));
        let file_processing_pipeline_semaphore =
            Arc::new(Semaphore::new(file_processing_parallelism));

        // Initialize file processor based on configuration
        let file_processor = crate::services::file_processor::create_file_processor(
            &config.file_processor.processor,
        )?;
        let file_type_detector = crate::services::file_type_detection::create_file_type_detector(
            &config.file_type_detection,
        )?;

        let entra_group_overage =
            crate::services::entra_group_overage::EntraGroupOverageResolver::from_config(
                &config.integrations.entra_id.group_overage,
            )?;

        let rechecked = std::time::Instant::now();
        for dropped in crate::services::approval_voice_commands::recheck::recheck_configured(
            &mut config.approval_voice_commands.words,
            &mut config.approval_voice_decisions.phrases,
        ) {
            tracing::warn!("Voice-command startup check: {dropped}.");
        }
        tracing::info!(
            elapsed_ms = rechecked.elapsed().as_millis(),
            "Voice-command words rechecked against the sentence and attack sets"
        );
        let voice_command_words = Arc::new(
            crate::services::approval_voice_commands::CommandWordsByLanguage::from_config(
                &config.approval_voice_commands.words,
                &config.approval_voice_decisions.phrases,
            ),
        );
        let (warnings, notes) =
            voice_command_words.check_turn_hesitations(&mut config.audio_conversational);
        for warning in warnings {
            tracing::warn!("{warning}");
        }
        for note in notes {
            tracing::info!("Hesitation words: {note}.");
        }
        for warning in voice_command_words.check_listening_words(&mut config.audio_conversational) {
            tracing::warn!("{warning}");
        }
        for dropped in
            voice_command_words.check_wait_lines(&mut config.audio_conversational.wait_lines)
        {
            tracing::warn!("Wait line dropped: {dropped}.");
        }
        let speech_readings = Arc::new(
            crate::services::speech::readings::ReadingsByLanguage::from_config(
                &config.spoken_readings,
            ),
        );
        report_spoken_card_words(&config.approval_speech.words);
        let mut state = Self {
            memory_reservation: None,
            db,
            client_operations: crate::services::client_operations::registry(&config)?,
            executor_streams: Default::default(),
            ms_teams_bot,
            entra_group_overage,
            default_file_storage_provider: config.default_file_storage_provider.clone(),
            file_storage_providers,
            config: config.into(),
            prompt_guardrails,
            scheduled_deliveries,
            actor_manager,
            langfuse_client,
            global_policy_engine,
            background_tasks,
            system_prompt_renderer,
            distribution,
            reloadable,
            genai_client_override: None,
            file_bytes_cache,
            file_contents_cache,
            token_count_cache,
            voice_command_words,
            speech_readings,
            tool_label_cache: Default::default(),
            tool_label_timeout: crate::services::tool_labeller::LABEL_TIMEOUT,
            tool_label_permits: Arc::new(Semaphore::new(
                crate::services::tool_labeller::MAX_CONCURRENT_LABELS,
            )),
            file_processing_semaphore,
            file_processing_pipeline_semaphore,
            file_processor,
            file_type_detector,
        };
        state.track_owned_memory();
        Ok(state)
    }

    /// Return a consistent snapshot of the currently evaluated MCP state.
    pub async fn mcp_state(&self) -> McpAppState {
        self.reloadable.read().await.mcp.clone()
    }

    /// The voice features' switches as last reloaded. Read them on every
    /// use, never from `config`: the admin panel switches them live.
    pub async fn voice_switches(&self) -> crate::config::VoiceSwitches {
        self.reloadable.read().await.voice_switches
    }

    /// The startup config with the active runtime settings applied. Built
    /// once per change of either and shared, not copied per request.
    pub async fn effective_config(&self) -> Arc<AppConfig> {
        self.reloadable
            .effective_config(self.config.arc(), |reloadable| {
                apply_runtime_settings((*self.config).clone(), reloadable)
            })
            .await
    }

    pub fn encrypt(&self, value: &str) -> Result<String, Report> {
        let cipher = self.encryption_cipher()?;
        let mut nonce_bytes = [0u8; 12];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);
        let ciphertext = cipher
            .encrypt(nonce, value.as_bytes())
            .map_err(|error| eyre::eyre!("Failed to encrypt value: {}", error))?;

        Ok(format!(
            "{}:{}:{}",
            ENCRYPTED_VALUE_PREFIX,
            STANDARD.encode(nonce_bytes),
            STANDARD.encode(ciphertext)
        ))
    }

    pub fn decrypt(&self, value: &str) -> Result<String, Report> {
        let cipher = self.encryption_cipher()?;
        let mut parts = value.splitn(3, ':');
        let prefix = parts
            .next()
            .ok_or_eyre("Encrypted value is missing prefix")?;
        let nonce_b64 = parts
            .next()
            .ok_or_eyre("Encrypted value is missing nonce")?;
        let ciphertext_b64 = parts
            .next()
            .ok_or_eyre("Encrypted value is missing ciphertext")?;

        if prefix != ENCRYPTED_VALUE_PREFIX {
            return Err(eyre::eyre!(
                "Unsupported encrypted value format '{}'",
                prefix
            ));
        }

        let nonce_bytes = STANDARD
            .decode(nonce_b64)
            .map_err(|error| eyre::eyre!("Failed to decode encryption nonce: {}", error))?;
        if nonce_bytes.len() != 12 {
            return Err(eyre::eyre!(
                "Encryption nonce must decode to 12 bytes, got {} bytes",
                nonce_bytes.len()
            ));
        }

        let ciphertext = STANDARD
            .decode(ciphertext_b64)
            .map_err(|error| eyre::eyre!("Failed to decode encrypted payload: {}", error))?;
        let plaintext = cipher
            .decrypt(Nonce::from_slice(&nonce_bytes), ciphertext.as_ref())
            .map_err(|error| eyre::eyre!("Failed to decrypt value: {}", error))?;

        String::from_utf8(plaintext)
            .map_err(|error| eyre::eyre!("Decrypted value is not valid UTF-8: {}", error))
    }

    fn encryption_cipher(&self) -> Result<Aes256GcmSiv, Report> {
        let encryption_key = self
            .config
            .server
            .encryption_key
            .as_ref()
            .ok_or_eyre("server.encryption_key is not configured")?;
        let key_bytes = STANDARD
            .decode(encryption_key.expose_secret())
            .map_err(|error| eyre::eyre!("Failed to decode server.encryption_key: {}", error))?;

        Aes256GcmSiv::new_from_slice(&key_bytes)
            .map_err(|error| eyre::eyre!("Invalid server.encryption_key: {}", error))
    }

    pub fn chat_provider_for_summary(&self) -> Result<ChatProviderConfigWithId, Report> {
        // Check if a specific summary chat provider is configured
        let chat_provider_id = if let Some(ref chat_providers) = self.config.chat_providers {
            if let Some(ref summary_provider_id) = chat_providers.summary.summary_chat_provider_id {
                // Validate that the configured provider exists
                self.config.resolve_chat_provider_id(summary_provider_id)?
            } else {
                // Fall back to highest priority provider
                self.config.determine_chat_provider(None, None)?
            }
        } else {
            // Fall back to highest priority provider
            self.config.determine_chat_provider(None, None)?
        };

        Ok(ChatProviderConfigWithId {
            chat_provider_id: chat_provider_id.to_string(),
            chat_provider_config: self.config.get_chat_provider(chat_provider_id).clone(),
        })
    }

    pub fn max_tokens_for_summary(&self) -> u32 {
        self.config
            .chat_providers
            .as_ref()
            .and_then(|cp| cp.summary.max_tokens)
            .unwrap_or(300) // Default to current hardcoded value
    }

    pub fn genai_for_summary(&self) -> Result<Arc<dyn GenAIClient>, Report> {
        self.genai_for_chat_provider_config_with_headers_context(
            self.chat_provider_for_summary()?.chat_provider_config,
            None,
        )
    }

    pub fn chat_provider_for_prompt_optimizer(&self) -> Result<ChatProviderConfigWithId, Report> {
        let prompt_optimizer = &self.config.prompt_optimizer;
        let chat_provider_id = prompt_optimizer
            .chat_provider_id
            .as_deref()
            .ok_or_eyre("Prompt optimizer chat provider is not configured")?;

        let chat_provider_id = self.config.resolve_chat_provider_id(chat_provider_id)?;

        Ok(ChatProviderConfigWithId {
            chat_provider_id: chat_provider_id.to_string(),
            chat_provider_config: self.config.get_chat_provider(chat_provider_id).clone(),
        })
    }

    pub fn chat_provider_for_message_explain(&self) -> Result<ChatProviderConfigWithId, Report> {
        let chat_provider_id = self
            .config
            .message_text_actions
            .explain
            .chat_provider_id
            .as_deref()
            .ok_or_eyre("Explain chat provider is not configured")?;
        let chat_provider_id = self.config.resolve_chat_provider_id(chat_provider_id)?;

        Ok(ChatProviderConfigWithId {
            chat_provider_id: chat_provider_id.to_string(),
            chat_provider_config: self.config.get_chat_provider(chat_provider_id).clone(),
        })
    }

    pub fn chat_provider_for_compaction(&self) -> Result<ChatProviderConfigWithId, Report> {
        self.config.validate_chat_history_compaction()?;
        let id = self
            .config
            .chat_history_compaction
            .chat_provider_id
            .as_deref()
            .ok_or_eyre("Compaction chat provider is not configured")?;
        let id = self.config.resolve_chat_provider_id(id)?;
        Ok(ChatProviderConfigWithId {
            chat_provider_id: id.to_string(),
            chat_provider_config: self.config.get_chat_provider(id).clone(),
        })
    }

    /// The model mappings MCP calls are labelled from: none while tool labels
    /// are off, since only the labeller keeps any.
    pub fn tool_label_mappings(
        &self,
    ) -> Option<&crate::services::tool_display::label::cache::ToolLabelCache> {
        self.config
            .tool_labels
            .enabled
            .then_some(&self.tool_label_cache)
    }

    /// The provider for voice commands the rules do not match; `None` when
    /// none is configured.
    pub fn chat_provider_for_approval_voice_commands(
        &self,
    ) -> Option<Result<ChatProviderConfigWithId, Report>> {
        let id = self
            .config
            .approval_voice_commands
            .chat_provider_id
            .as_deref()
            .filter(|id| !id.trim().is_empty())?;
        Some(
            self.config
                .resolve_chat_provider_id(id)
                .map(|id| ChatProviderConfigWithId {
                    chat_provider_id: id.to_string(),
                    chat_provider_config: self.config.get_chat_provider(id).clone(),
                }),
        )
    }

    pub fn chat_provider_for_tool_labels(&self) -> Result<ChatProviderConfigWithId, Report> {
        self.config.validate_tool_labels()?;
        let id = self
            .config
            .tool_labels
            .chat_provider_id
            .as_deref()
            .ok_or_eyre("Tool labels chat provider is not configured")?;
        let id = self.config.resolve_chat_provider_id(id)?;
        Ok(ChatProviderConfigWithId {
            chat_provider_id: id.to_string(),
            chat_provider_config: self.config.get_chat_provider(id).clone(),
        })
    }

    pub fn genai_for_prompt_optimizer(&self) -> Result<Arc<dyn GenAIClient>, Report> {
        self.genai_for_chat_provider_config_with_headers_context(
            self.chat_provider_for_prompt_optimizer()?
                .chat_provider_config,
            None,
        )
    }

    pub fn genai_for_chat_provider_id(
        &self,
        chat_provider_id: Option<&str>,
    ) -> Result<Arc<dyn GenAIClient>, Report> {
        self.genai_for_chat_provider_id_with_headers_context(chat_provider_id, None)
    }

    pub fn genai_for_chat_provider_id_with_headers_context<'a>(
        &self,
        chat_provider_id: Option<&str>,
        chat_provider_headers_context: Option<&ChatProviderHeadersContext<'a>>,
    ) -> Result<Arc<dyn GenAIClient>, Report> {
        let chat_provider_id = chat_provider_id.unwrap_or_else(|| {
            self.config
                .determine_chat_provider(None, None)
                .expect("Unable to choose default chat provider")
        });
        let chat_provider_id = self.config.resolve_chat_provider_id(chat_provider_id)?;
        self.genai_for_chat_provider_config_with_headers_context(
            self.config.get_chat_provider(chat_provider_id).clone(),
            chat_provider_headers_context,
        )
    }

    pub fn genai_for_chat_provider_config_with_headers_context<'a>(
        &self,
        chat_provider_config: ChatProviderConfig,
        chat_provider_headers_context: Option<&ChatProviderHeadersContext<'a>>,
    ) -> Result<Arc<dyn GenAIClient>, Report> {
        if let Some(client) = &self.genai_client_override {
            return Ok(client.clone());
        }

        Ok(Arc::new(Self::build_genai_client_with_headers_context(
            chat_provider_config,
            chat_provider_headers_context,
        )?))
    }

    pub async fn chat_provider_for_chatcompletion(
        &self,
        policy: &PolicyEngine,
        subject: &Subject,
        user_groups: &[String],
        requested_chat_provider: Option<&str>,
    ) -> Result<ChatProviderConfigWithId, Report> {
        let chat_provider_allowlist = self
            .determine_chat_provider_allowlist_for_user(policy, subject, user_groups)
            .await?;
        let allowlist_refs: Option<Vec<&str>> = chat_provider_allowlist
            .as_ref()
            .map(|list| list.iter().map(|s| s.as_str()).collect());

        let chat_provider_id = self
            .config
            .determine_chat_provider(allowlist_refs.as_deref(), requested_chat_provider)?;

        Ok(ChatProviderConfigWithId {
            chat_provider_id: chat_provider_id.to_string(),
            chat_provider_config: self.config.get_chat_provider(chat_provider_id).clone(),
        })
    }

    pub async fn chat_provider_for_saved_selection(
        &self,
        policy: &PolicyEngine,
        subject: &Subject,
        user_groups: &[String],
        saved_id: &str,
    ) -> Result<ChatProviderConfigWithId, Report> {
        match self
            .chat_provider_for_chatcompletion(policy, subject, user_groups, Some(saved_id))
            .await
        {
            Ok(provider) => Ok(provider),
            Err(_) => {
                self.chat_provider_for_chatcompletion(policy, subject, user_groups, None)
                    .await
            }
        }
    }

    /// Determines chat provider allowlist for a user based on their group memberships.
    /// Uses the model_permissions configuration to filter available chat providers.
    #[instrument(skip_all)]
    pub async fn determine_chat_provider_allowlist_for_user(
        &self,
        policy: &PolicyEngine,
        subject: &Subject,
        user_groups: &[String],
    ) -> Result<Option<Vec<String>>, Report> {
        // Get all available chat provider IDs
        let all_provider_ids: Vec<String> =
            if let Some(chat_providers) = &self.config.chat_providers {
                chat_providers.providers.keys().cloned().collect()
            } else if self.config.chat_provider.is_some() {
                // Fallback to single provider - use "default" as the provider ID for backward compatibility
                vec!["default".to_string()]
            } else {
                vec![]
            };

        let allowed_providers = policy
            .filter_authorized_chat_provider_ids(subject, user_groups, &all_provider_ids)
            .await?;

        // If the filtered list is the same as the original list, return None (no restrictions)
        if allowed_providers.len() == all_provider_ids.len() {
            tracing::debug!("Model permissions allow all available chat providers");
            Ok(None)
        } else {
            tracing::debug!(
                ?allowed_providers,
                "Model permissions filtered chat providers"
            );
            Ok(Some(allowed_providers))
        }
    }

    /// Get available chat models for the user, taking into account any allowlist restrictions.
    pub async fn available_models(
        &self,
        policy: &PolicyEngine,
        subject: &Subject,
        user_groups: &[String],
    ) -> Result<Vec<AvailableModel>, Report> {
        self.available_models_with_headers_context(policy, subject, user_groups, None)
            .await
    }

    /// Project a persisted selection onto the models a user can currently select.
    pub fn effective_saved_model_id(
        &self,
        saved: Option<&str>,
        available: &[AvailableModel],
    ) -> Option<String> {
        let saved = saved?;
        let resolved = self.config.resolve_chat_provider_id(saved).ok();
        available
            .iter()
            .find(|model| Some(model.chat_provider_id.as_str()) == resolved)
            .or_else(|| available.first())
            .map(|model| model.chat_provider_id.clone())
    }

    /// Get available chat models for a user, using the same per-user header
    /// context as generation when validating provider availability.
    pub async fn available_models_with_headers_context<'a>(
        &self,
        policy: &PolicyEngine,
        subject: &Subject,
        user_groups: &[String],
        chat_provider_headers_context: Option<&ChatProviderHeadersContext<'a>>,
    ) -> Result<Vec<AvailableModel>, Report> {
        let chat_provider_allowlist = self
            .determine_chat_provider_allowlist_for_user(policy, subject, user_groups)
            .await?;
        let allowlist_refs: Option<Vec<&str>> = chat_provider_allowlist
            .as_ref()
            .map(|list| list.iter().map(|s| s.as_str()).collect());

        let available_provider_ids = self
            .config
            .available_chat_providers(allowlist_refs.as_deref());

        let mut available_models = Vec::with_capacity(available_provider_ids.len());
        for provider_id in available_provider_ids {
            let config = self.config.get_chat_provider(provider_id);
            if config.validate_availability {
                match self
                    .chat_provider_model_is_available(config, chat_provider_headers_context)
                    .await
                {
                    Ok(true) => {}
                    Ok(false) => {
                        tracing::info!(
                            chat_provider_id = provider_id,
                            model_name = %config.model_name,
                            "Skipping unavailable chat model"
                        );
                        continue;
                    }
                    Err(error) => {
                        tracing::warn!(
                            chat_provider_id = provider_id,
                            model_name = %config.model_name,
                            %error,
                            "Failed to validate chat model availability; skipping model"
                        );
                        continue;
                    }
                }
            }

            let options = config.effort_options(&self.config.frontend);
            available_models.push(AvailableModel {
                reasoning_effort_default: config
                    .model_settings
                    .reasoning_effort
                    .filter(|_| !options.is_empty()),
                reasoning_effort_options: options.to_vec(),
                chat_provider_id: provider_id.to_string(),
                model_display_name: config.model_display_name().to_string(),
                model_description: config.model_description.clone(),
                model_icon: config.model_icon.clone(),
            });
        }

        Ok(available_models)
    }

    async fn chat_provider_model_is_available<'a>(
        &self,
        config: &ChatProviderConfig,
        chat_provider_headers_context: Option<&ChatProviderHeadersContext<'a>>,
    ) -> Result<bool, Report> {
        let mut url = Url::parse(
            config
                .base_url
                .as_deref()
                .unwrap_or_else(|| default_model_list_base_url(&config.provider_kind)),
        )?;

        let list_path = if config.provider_kind == "ollama" && config.base_url.is_none() {
            "api/tags"
        } else {
            "models"
        };
        append_url_path(&mut url, list_path)?;
        for (key, value) in config.additional_request_parameters_map() {
            url.query_pairs_mut().append_pair(&key, &value);
        }

        let mut headers = Self::build_request_headers(config, chat_provider_headers_context)?;
        if let Some(api_key) = &config.api_key {
            let (header_name, header_value) = match config.provider_kind.as_str() {
                "gemini" => ("x-goog-api-key", api_key.expose_secret().to_string()),
                "ollama" => ("", String::new()),
                _ => (
                    "authorization",
                    format!("Bearer {}", api_key.expose_secret()),
                ),
            };
            if !header_name.is_empty() {
                headers.insert(
                    HeaderName::from_static(header_name),
                    HeaderValue::from_str(&header_value)?,
                );
            }
        }

        let response = reqwest::Client::builder()
            .default_headers(headers)
            .build()?
            .get(url.clone())
            .send()
            .await?
            .error_for_status()?;
        let body: JsonValue = response.json().await?;
        let model_names = model_names_from_listing_response(body)?;

        Ok(model_names
            .iter()
            .any(|model_name| model_name == &config.model_name))
    }

    pub fn default_file_storage_provider(&self) -> &FileStorage {
        if let Some(provider_id) = &self.default_file_storage_provider {
            self.file_storage_providers.get(provider_id).unwrap()
        } else {
            // Filter out the SharePoint provider as it's an integration-based provider
            // that shouldn't be considered for default file storage
            let non_integration_providers: Vec<_> = self
                .file_storage_providers
                .iter()
                .filter(|(id, _)| id.as_str() != SHAREPOINT_PROVIDER_ID)
                .collect();

            if non_integration_providers.len() == 1 {
                non_integration_providers[0].1
            } else {
                // Should already be verified during construction/config validation
                unreachable!("No default file storage provider configured");
            }
        }
    }

    pub fn default_file_storage_provider_id(&self) -> String {
        if let Some(provider_id) = &self.default_file_storage_provider {
            provider_id.clone()
        } else {
            // Filter out the SharePoint provider as it's an integration-based provider
            // that shouldn't be considered for default file storage
            let non_integration_providers: Vec<_> = self
                .file_storage_providers
                .keys()
                .filter(|id| id.as_str() != SHAREPOINT_PROVIDER_ID)
                .collect();

            if non_integration_providers.len() == 1 {
                non_integration_providers[0].clone()
            } else {
                // Should already be verified during construction/config validation
                unreachable!("No default file storage provider configured");
            }
        }
    }

    pub fn build_genai_client(config: ChatProviderConfig) -> Result<GenaiClient, Report> {
        Self::build_genai_client_with_headers_context(config, None)
    }

    pub fn build_genai_client_with_headers_context<'a>(
        config: ChatProviderConfig,
        chat_provider_headers_context: Option<&ChatProviderHeadersContext<'a>>,
    ) -> Result<GenaiClient, Report> {
        if config.archived {
            return Err(eyre::eyre!(
                "Cannot create a client for an archived provider"
            ));
        }
        let base_url = config.base_url.clone();
        let request_params = config.additional_request_parameters_map();
        let header_map = Self::build_request_headers(&config, chat_provider_headers_context)?;

        let custom_client = reqwest::ClientBuilder::new()
            .default_headers(header_map)
            .connection_verbose(true)
            .tcp_nodelay(true)
            .gzip(true)
            .pool_max_idle_per_host(4)
            .http2_keep_alive_interval(Some(Duration::from_secs(20)))
            .http2_keep_alive_timeout(Duration::from_secs(10))
            .http2_keep_alive_while_idle(true)
            .http2_adaptive_window(true)
            .build()?;

        let genai_client = genai::ClientBuilder::default()
            .with_reqwest(custom_client)
            .with_service_target_resolver(ServiceTargetResolver::from_resolver_fn(move |_service_target: ServiceTarget| -> Result<ServiceTarget, genai::resolver::Error> {
                let adapter_kind = match config.provider_kind.as_str() {
                    "ollama" => Ok(AdapterKind::Ollama),
                    "openai" => Ok(AdapterKind::OpenAI),
                    "openai_responses" => Ok(AdapterKind::OpenAIResp),
                    "azure_openai_responses" => Ok(AdapterKind::OpenAIResp),
                    "gemini" => Ok(AdapterKind::Gemini),
                    "vertex_ai" => Ok(AdapterKind::Gemini),
                    _ => Err(genai::resolver::Error::Custom("Unknown provider kind".to_string()))
                }?;

                let mut endpoint = default_endpoint(adapter_kind);

                if let Some(base_url) = base_url.clone() {
                    tracing::debug!("Building genai client endpoint from base_url: {}", base_url);
                    let mut url_str = base_url;
                    // Add additional request parameters if specified
                    if !request_params.is_empty() {
                        let mut first_param = true;
                        for (key, value) in &request_params {
                            if first_param {
                                // First parameter needs ? or & depending on whether the URL already has parameters
                                if url_str.contains('?') {
                                    url_str.push('&');
                                } else {
                                    url_str.push('?');
                                }
                                first_param = false;
                            } else {
                                // Subsequent parameters always use &
                                url_str.push('&');
                            }
                            url_str.push_str(&format!("{}={}", key, value));
                        }
                    }
                    tracing::debug!("Constructed endpoint URL string: {}", url_str);
                    endpoint = Endpoint::from_owned(url_str);
                } else {
                    tracing::debug!("Using default endpoint for adapter_kind: {:?}", adapter_kind);
                }

                // TODO: Allow specifying auth in config
                let mut auth = AuthData::from_single("PLACEHOLDER");
                if let Some(api_key) = config.api_key.clone() {
                    auth = AuthData::from_single(api_key.expose_secret().to_string());
                }

                let model = ModelIden::new(adapter_kind, config.model_name.clone());
                Ok(ServiceTarget { endpoint, auth, model })
            },
        )).build()?;
        Ok(genai_client)
    }

    pub(crate) fn build_request_headers<'a>(
        config: &ChatProviderConfig,
        chat_provider_headers_context: Option<&ChatProviderHeadersContext<'a>>,
    ) -> Result<HeaderMap, Report> {
        let header_renderer = ChatProviderHeadersRenderer::new();
        let mut headers = HeaderMap::new();
        for (key, value) in config.additional_request_headers_map() {
            if chat_provider_headers_context.is_none_or(|ctx| ctx.chat_id.is_none())
                && ChatProviderHeadersRenderer::requires_chat(&value)
            {
                continue;
            }
            let rendered_value = chat_provider_headers_context.map_or_else(
                || value.to_string(),
                |ctx| header_renderer.render(&value, ctx),
            );
            headers.insert(
                HeaderName::from_str(&key)?,
                HeaderValue::from_str(&rendered_value)?,
            );
        }
        Ok(headers)
    }

    fn build_file_storage_providers(
        config: &AppConfig,
    ) -> Result<HashMap<String, FileStorage>, Report> {
        let mut file_storage_providers = HashMap::new();
        for (provider_config_id, provider_config) in &config.file_storage_providers {
            let provider = FileStorage::from_config(provider_config)?;
            file_storage_providers.insert(provider_config_id.clone(), provider);
        }

        // Register Sharepoint file storage if the integration is enabled
        if config.integrations.sharepoint.enabled
            && config.integrations.sharepoint.file_upload_enabled
        {
            file_storage_providers.insert(
                SHAREPOINT_PROVIDER_ID.to_string(),
                FileStorage::sharepoint(),
            );
        }

        Ok(file_storage_providers)
    }

    /// Get the system prompt for a given chat provider configuration.
    /// This resolves either a static system prompt or retrieves one from Langfuse,
    /// and renders any placeholders (e.g., {{erato_inject_preferred_language_code}}).
    pub async fn get_system_prompt(
        &self,
        config: &ChatProviderConfig,
        ctx: &SystemPromptContext<'_>,
    ) -> Result<Option<String>, Report> {
        // If a system prompt is configured, resolve, render, and return it
        if let Some(system_prompt) = &config.system_prompt {
            let resolved_prompt = self.resolve_prompt_source(system_prompt).await?;
            let rendered_prompt = self.system_prompt_renderer.render(&resolved_prompt, ctx);
            tracing::debug!(
                original_length = resolved_prompt.len(),
                rendered_length = rendered_prompt.len(),
                "Using system prompt (rendered)"
            );
            return Ok(Some(rendered_prompt));
        }

        // If Langfuse system prompt is configured, retrieve and render it
        if let Some(langfuse_config) = &config.system_prompt_langfuse {
            tracing::warn!(
                "Config key `system_prompt_langfuse` is deprecated. Please use `system_prompt` with a prompt source specification instead."
            );
            tracing::debug!(
                prompt_name = %langfuse_config.prompt_name,
                "Retrieving system prompt from Langfuse"
            );

            let system_prompt = self
                .resolve_prompt_source(&PromptSourceSpecification::Langfuse {
                    prompt_name: langfuse_config.prompt_name.clone(),
                    label: None,
                    fallback: None,
                })
                .await?;
            let rendered_prompt = self.system_prompt_renderer.render(&system_prompt, ctx);

            return Ok(Some(rendered_prompt));
        }

        // No system prompt configured
        tracing::debug!("No system prompt configured");
        Ok(None)
    }

    /// Get the system prompt for summary generation.
    /// This resolves either a configured summary prompt or falls back to
    /// the built-in summary instruction.
    pub async fn get_summary_system_prompt(
        &self,
        config: Option<&SummaryConfig>,
        ctx: &SystemPromptContext<'_>,
    ) -> Result<String, Report> {
        let Some(config) = config else {
            return Ok(DEFAULT_SUMMARY_SYSTEM_PROMPT.to_string());
        };

        let Some(summary_prompt) = &config.system_prompt else {
            return Ok(DEFAULT_SUMMARY_SYSTEM_PROMPT.to_string());
        };

        let resolved_prompt = self.resolve_prompt_source(summary_prompt).await?;
        let rendered_prompt = self.system_prompt_renderer.render(&resolved_prompt, ctx);
        tracing::debug!(
            original_length = resolved_prompt.len(),
            rendered_length = rendered_prompt.len(),
            "Using summary system prompt (rendered)"
        );

        Ok(rendered_prompt)
    }

    /// Resolve a prompt source specification into a concrete prompt string.
    pub async fn resolve_prompt_source(
        &self,
        spec: &PromptSourceSpecification,
    ) -> Result<String, Report> {
        resolve_prompt_source(&self.langfuse_client, spec).await
    }
}

/// Safe diagnostic from prompt resolution, suitable for persisting on a message.
#[derive(Debug)]
pub(crate) struct PromptResolutionError(pub String);

impl std::fmt::Display for PromptResolutionError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl std::error::Error for PromptResolutionError {}

pub(crate) async fn resolve_prompt_source(
    client: &LangfuseClient,
    spec: &PromptSourceSpecification,
) -> Result<String, Report> {
    let result: Result<String, Report> = async {
        match spec {
            PromptSourceSpecification::Static { content } => Ok(content.clone()),
            PromptSourceSpecification::Langfuse {
                prompt_name,
                label,
                fallback,
            } => {
                let resolved_prompt = if let Some(label) = label {
                    if let Some(prompt) = client
                        .get_prompt_with_label(prompt_name, Some(label))
                        .await?
                    {
                        Some(prompt)
                    } else {
                        client
                            .get_prompt_with_label(prompt_name, Some("production"))
                            .await?
                    }
                } else {
                    client.get_prompt_with_label(prompt_name, None).await?
                };

                if let Some(prompt) = resolved_prompt {
                    return extract_system_prompt_from_langfuse_prompt(&prompt);
                }

                if let Some(fallback) = fallback {
                    return Ok(fallback.clone());
                }

                Err(eyre::eyre!(
                    "Failed to retrieve Langfuse prompt '{}' and no fallback was provided",
                    prompt_name
                ))
            }
        }
    }
    .await;
    result.map_err(|error| {
        let context = match spec {
            PromptSourceSpecification::Langfuse { prompt_name, label, .. } =>
                format!("Langfuse prompt '{prompt_name}' (label: {})", label.as_deref().unwrap_or("default")),
            PromptSourceSpecification::Static { .. } => "static prompt".to_string(),
        };
        Report::new(PromptResolutionError(format!(
            "Prompt resolution failed for {context}: {error}. Check the prompt configuration and provider availability."
        )))
    })
}

/// Extract the system prompt content from a Langfuse prompt response.
/// This handles different prompt formats that Langfuse might return.
fn extract_system_prompt_from_langfuse_prompt(prompt: &LangfusePrompt) -> Result<String, Report> {
    tracing::debug!(
        prompt_type = %prompt.prompt_type,
        "Extracting system prompt from Langfuse prompt"
    );

    match prompt.prompt_type.as_str() {
        "text" => {
            // For text prompts, the content should be directly in the prompt field
            if let Some(content) = prompt.prompt.as_str() {
                Ok(content.to_string())
            } else {
                Err(eyre::eyre!(
                    "Expected string content for text prompt '{}'",
                    prompt.name
                ))
            }
        }
        "chat" => {
            // For chat prompts, look for system message in the messages array
            if let Some(messages) = prompt.prompt.as_array() {
                for message in messages {
                    if let Some(message_obj) = message.as_object()
                        && let Some(role) = message_obj.get("role").and_then(|r| r.as_str())
                        && role == "system"
                        && let Some(content) = message_obj.get("content").and_then(|c| c.as_str())
                    {
                        return Ok(content.to_string());
                    }
                }
                Err(eyre::eyre!(
                    "No system message found in chat prompt '{}'",
                    prompt.name
                ))
            } else {
                Err(eyre::eyre!(
                    "Expected array of messages for chat prompt '{}'",
                    prompt.name
                ))
            }
        }
        _ => Err(eyre::eyre!(
            "Unsupported prompt type '{}' for prompt '{}'. Supported types are 'text' and 'chat'.",
            prompt.prompt_type,
            prompt.name
        )),
    }
}

fn default_model_list_base_url(provider_kind: &str) -> &str {
    match provider_kind {
        "ollama" => "http://localhost:11434/",
        "gemini" | "vertex_ai" => "https://generativelanguage.googleapis.com/v1beta/",
        _ => "https://api.openai.com/v1/",
    }
}

fn append_url_path(url: &mut Url, path: &str) -> Result<(), Report> {
    let base_path = url.path().trim_end_matches('/');
    url.set_path(&format!("{base_path}/{path}"));
    Ok(())
}

fn model_names_from_listing_response(body: JsonValue) -> Result<Vec<String>, Report> {
    let models = body
        .get("data")
        .or_else(|| body.get("models"))
        .and_then(JsonValue::as_array)
        .ok_or_else(|| eyre::eyre!("Model listing response did not contain a model array"))?;

    Ok(models
        .iter()
        .filter_map(|model| {
            model
                .get("id")
                .or_else(|| model.get("name"))
                .and_then(JsonValue::as_str)
                .map(|name| name.strip_prefix("models/").unwrap_or(name).to_string())
        })
        .collect())
}

pub struct ChatProviderConfigWithId {
    pub chat_provider_id: String,
    pub chat_provider_config: ChatProviderConfig,
}

pub fn default_endpoint(kind: AdapterKind) -> Endpoint {
    match kind {
        AdapterKind::OpenAI | AdapterKind::OpenAIResp => {
            Endpoint::from_static("https://api.openai.com/v1/")
        }
        AdapterKind::Ollama => Endpoint::from_static("http://localhost:11434/v1/"),
        AdapterKind::Gemini => {
            Endpoint::from_static("https://generativelanguage.googleapis.com/v1beta/openai/")
        }
        _ => unimplemented!("Default endpoint not implemented for this adapter kind"),
    }
}

impl erato_memory::HeapSize for FileCacheKey {
    fn heap_size(&self, c: &mut erato_memory::Context) {
        c.measure(&self.etag);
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

impl Clone for AppState {
    fn clone(&self) -> Self {
        let mut state = Self {
            memory_reservation: None,
            db: self.db.clone(),
            ms_teams_bot: self.ms_teams_bot.clone(),
            entra_group_overage: self.entra_group_overage.clone(),
            default_file_storage_provider: self.default_file_storage_provider.clone(),
            file_storage_providers: self.file_storage_providers.clone(),
            config: self.config.clone(),
            client_operations: self.client_operations.clone(),
            executor_streams: self.executor_streams.clone(),
            prompt_guardrails: self.prompt_guardrails.clone(),
            scheduled_deliveries: self.scheduled_deliveries.clone(),
            actor_manager: self.actor_manager.clone(),
            langfuse_client: self.langfuse_client.clone(),
            global_policy_engine: self.global_policy_engine.clone(),
            background_tasks: self.background_tasks.clone(),
            system_prompt_renderer: self.system_prompt_renderer.clone(),
            distribution: self.distribution.clone(),
            reloadable: self.reloadable.clone(),
            genai_client_override: self.genai_client_override.clone(),
            file_bytes_cache: self.file_bytes_cache.clone(),
            file_contents_cache: self.file_contents_cache.clone(),
            token_count_cache: self.token_count_cache.clone(),
            voice_command_words: self.voice_command_words.clone(),
            speech_readings: self.speech_readings.clone(),
            tool_label_cache: self.tool_label_cache.clone(),
            tool_label_timeout: self.tool_label_timeout,
            tool_label_permits: self.tool_label_permits.clone(),
            file_processing_semaphore: self.file_processing_semaphore.clone(),
            file_processing_pipeline_semaphore: self.file_processing_pipeline_semaphore.clone(),
            file_processor: self.file_processor.clone(),
            file_type_detector: self.file_type_detector.clone(),
        };
        state.track_owned_memory();
        state
    }
}

impl AppState {
    #[doc(hidden)]
    pub fn track_owned_memory(&mut self) {
        if !crate::metrics::owned::enabled() {
            return;
        }
        let mut c = erato_memory::Context::for_owned();
        c.measure(&self.config);
        c.measure(&self.default_file_storage_provider);
        c.measure(&self.file_storage_providers);
        self.memory_reservation = Some(crate::metrics::owned::Reservation::new(
            "app_state.instances",
            c.finish(),
        ));
    }
}

impl AppState {
    pub(crate) fn owned_memory_snapshot(
        &self,
        c: &mut erato_memory::Context,
    ) -> crate::metrics::owned::Snapshot {
        let mut report = crate::metrics::owned::Snapshot::default();
        report.record(c, "shared.distribution", &self.distribution);
        if let Ok(reloadable) = self.reloadable.try_read() {
            report.record(c, "shared.reloadable.i18n", &reloadable.i18n);
            report.record(
                c,
                "shared.reloadable.translation_catalogs",
                &reloadable.translation_catalogs,
            );
            report.record(
                c,
                "shared.reloadable.distribution",
                &reloadable.distribution_bundle,
            );
            report.record(c, "shared.reloadable.mcp", &reloadable.mcp);
            if let Some(policy) = &reloadable.experience_policy {
                report.opaque(c, "shared.reloadable.experience_policy", policy);
            }
            report.record(c, "shared.reloadable.teams_nudge", &reloadable.teams_nudge);
        } else {
            for owner in [
                "shared.reloadable.i18n",
                "shared.reloadable.translation_catalogs",
                "shared.reloadable.distribution",
                "shared.reloadable.mcp",
                "shared.reloadable.experience_policy",
                "shared.reloadable.teams_nudge",
            ] {
                c.locked("reloadable state lock");
                report.owners.insert(owner.to_owned(), c.take_usage());
            }
        }
        report.opaque(c, "shared.database", &self.db);
        self.global_policy_engine.engine.owned_memory(c);
        report.owners.insert("shared.policy".into(), c.take_usage());
        report.opaque(c, "shared.actors", &self.actor_manager);
        report.opaque(c, "shared.background_tasks", &self.background_tasks);
        report.opaque(c, "shared.prompt_renderer", &self.system_prompt_renderer);
        report.record(c, "shared.prompt_guardrails", &self.prompt_guardrails);
        report.opaque(c, "shared.client_operations", &self.client_operations);
        report.opaque(c, "shared.executor_streams", &self.executor_streams);
        report.opaque(c, "shared.langfuse", &self.langfuse_client);
        report.opaque(
            c,
            "shared.file_bytes_cache.bookkeeping",
            &self.file_bytes_cache,
        );
        report.opaque(
            c,
            "shared.file_contents_cache.bookkeeping",
            &self.file_contents_cache,
        );
        report.opaque(
            c,
            "shared.token_count_cache.bookkeeping",
            &self.token_count_cache,
        );
        report.opaque(
            c,
            "shared.tool_label_cache.bookkeeping",
            self.tool_label_cache.entries(),
        );
        report.opaque(c, "shared.file_processor", &self.file_processor);
        if let Some(detector) = &self.file_type_detector {
            report.opaque(c, "shared.file_type_detector", detector);
        }
        if let Some(bot) = &self.ms_teams_bot {
            report.opaque(c, "shared.teams_bot", bot);
        }
        if let Some(resolver) = &self.entra_group_overage {
            report.opaque(c, "shared.entra_groups", resolver);
        }
        if let Some(client) = &self.genai_client_override {
            report.opaque(c, "shared.genai_override", client);
        }
        report
    }
}

/// One startup line per language whose spoken-card words are configured.
fn report_spoken_card_words(
    configured: &erato_config::approval_speech_words::ApprovalSpeechWordsByLanguage,
) {
    let mut languages: Vec<_> = configured.iter().collect();
    languages.sort_by(|a, b| a.0.cmp(b.0));
    for (language, words) in languages {
        crate::server::api::v1beta::me_profile_middleware::warn_unreachable_voice_language(
            "Spoken-card words",
            language,
        );
        if let Some(summary) = erato_config::approval_speech_words::summary(words) {
            tracing::info!("Spoken-card words for `{language}`: {summary}.");
        }
    }
}

#[cfg(test)]
mod model_listing_tests {
    use super::{append_url_path, model_names_from_listing_response};
    use serde_json::json;
    use url::Url;

    #[test]
    fn parses_openai_model_listing() {
        let models = model_names_from_listing_response(json!({
            "data": [{"id": "gpt-5"}, {"id": "other-model"}]
        }))
        .unwrap();

        assert_eq!(models, ["gpt-5", "other-model"]);
    }

    #[test]
    fn parses_gemini_model_listing_and_removes_prefix() {
        let models = model_names_from_listing_response(json!({
            "models": [{"name": "models/gemini-2.5-flash"}]
        }))
        .unwrap();

        assert_eq!(models, ["gemini-2.5-flash"]);
    }

    #[test]
    fn appends_model_path_without_discarding_existing_path_or_query() {
        let mut url = Url::parse("https://gateway.example/v1/?tenant=acme").unwrap();
        append_url_path(&mut url, "models").unwrap();

        assert_eq!(
            url.as_str(),
            "https://gateway.example/v1/models?tenant=acme"
        );
    }
}

#[cfg(test)]
mod request_header_tests {
    use super::*;
    use sea_orm::prelude::Uuid;
    use serde_json::json;

    #[tokio::test]
    async fn conversation_request_headers_keep_identity_across_requests() {
        let app = axum::Router::new().route(
            "/v1/chat/completions",
            axum::routing::post(|headers: HeaderMap| async move {
                assert_eq!(headers["x-user"], "user-123");
                assert_eq!(headers["x-tenant"], "a&b=c");
                headers["x-bf-session-id"].to_str().unwrap().to_owned()
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!(
            "http://{}/v1/chat/completions",
            listener.local_addr().unwrap()
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        let config = ChatProviderConfig {
            additional_request_headers: Some(vec![
                "x-bf-session-id={{chat.id}}".into(),
                "x-user={{erato_user.id}}".into(),
                "x-tenant={{id_token.claims.tenant}}".into(),
            ]),
            ..Default::default()
        };
        let claims = json!({"tenant": "a&b=c"});
        let user_context = ChatProviderHeadersContext::new("user-123", &claims);
        let first_chat = Uuid::new_v4();
        let second_chat = Uuid::new_v4();
        // Rebuilding the client for turns, retries and tool iterations must retain the ID.
        for chat_id in [first_chat, first_chat, second_chat, first_chat] {
            let context = user_context.with_chat_id(chat_id);
            let headers = AppState::build_request_headers(&config, Some(&context)).unwrap();
            let request = reqwest::Client::new()
                .post(&url)
                .headers(headers)
                .build()
                .unwrap();
            assert_eq!(request.headers()["x-bf-session-id"], chat_id.to_string());
            assert_eq!(request.headers()["x-user"], "user-123");
            assert_eq!(request.headers()["x-tenant"], "a&b=c");
            let response = reqwest::Client::new().execute(request).await.unwrap();
            assert_eq!(response.text().await.unwrap(), chat_id.to_string());
        }
        server.abort();
    }

    #[test]
    fn requests_without_chat_omit_chat_dependent_headers() {
        let config = ChatProviderConfig {
            additional_request_headers: Some(vec![
                "x-bf-session-id={{chat.id}}".into(),
                "x-composite=user-{{erato_user.id}}-chat-{{ chat.id }}".into(),
                "x-static=fixed".into(),
                "x-user={{erato_user.id}}".into(),
            ]),
            ..Default::default()
        };
        let claims = json!({});
        let context = ChatProviderHeadersContext::new("user-123", &claims);
        for context in [Some(&context), None] {
            let headers = AppState::build_request_headers(&config, context).unwrap();
            assert!(!headers.contains_key("x-bf-session-id"));
            assert!(!headers.contains_key("x-composite"));
            assert_eq!(headers["x-static"], "fixed");
            assert_eq!(
                headers["x-user"],
                if context.is_some() {
                    "user-123"
                } else {
                    "{{erato_user.id}}"
                }
            );
        }
    }
}

#[cfg(test)]
mod effective_config_tests {
    use super::*;
    use crate::services::mcp_manager::McpServers;

    fn reloadable(config: &AppConfig) -> Reloadable {
        let distribution = Distribution::load(config);
        Reloadable::new(ReloadableAppState::new(
            config,
            &distribution,
            McpServers::new(config),
        ))
    }

    async fn effective(reloadable: &Reloadable, config: &SharedConfig) -> Arc<AppConfig> {
        reloadable
            .effective_config(config.arc(), |state| {
                apply_runtime_settings((**config).clone(), state)
            })
            .await
    }

    #[tokio::test]
    async fn the_effective_config_is_shared_until_something_changes() {
        let config = SharedConfig::from(AppConfig::default());
        let reloadable = reloadable(&config);
        let first = effective(&reloadable, &config).await;
        assert!(Arc::ptr_eq(&first, &effective(&reloadable, &config).await));
        // A clone of the state shares the configuration, and the cache.
        let clone = config.clone();
        assert!(Arc::ptr_eq(&first, &effective(&reloadable, &clone).await));
    }

    #[tokio::test]
    async fn a_field_written_in_place_reaches_the_next_reader() {
        let config = SharedConfig::from(AppConfig::default());
        let reloadable = reloadable(&config);
        let before = effective(&reloadable, &config).await;
        assert!(
            !before
                .integrations
                .ms_office
                .teams
                .bot
                .inactivity_nudge
                .enabled
        );

        reloadable.write().await.teams_nudge.enabled = true;
        let after = effective(&reloadable, &config).await;
        assert!(
            after
                .integrations
                .ms_office
                .teams
                .bot
                .inactivity_nudge
                .enabled
        );

        let switches = reloadable.read().await.voice_switches;
        reloadable.write().await.voice_switches = crate::config::VoiceSwitches {
            read_aloud: !switches.read_aloud,
            ..switches
        };
        let flipped = effective(&reloadable, &config).await;
        assert_eq!(
            flipped.audio_read_aloud.enabled,
            !after.audio_read_aloud.enabled
        );
    }

    #[tokio::test]
    async fn a_replaced_state_reaches_the_next_reader() {
        let config = SharedConfig::from(AppConfig::default());
        let reloadable = reloadable(&config);
        let before = effective(&reloadable, &config).await;
        let mut next = reloadable.read().await.clone();
        next.release_notes.enabled = !before.release_notes.enabled;
        *reloadable.write().await = next;
        assert_eq!(
            effective(&reloadable, &config).await.release_notes.enabled,
            !before.release_notes.enabled
        );
    }

    #[tokio::test]
    async fn a_changed_startup_config_is_not_answered_from_the_cache() {
        let mut config = SharedConfig::from(AppConfig::default());
        let reloadable = reloadable(&config);
        let original = config.clone();
        let before = effective(&reloadable, &config).await;
        // Writing through a shared configuration copies it first.
        config.chat_sharing.enabled = !before.chat_sharing.enabled;
        assert_eq!(original.chat_sharing.enabled, before.chat_sharing.enabled);
        assert_eq!(
            effective(&reloadable, &config).await.chat_sharing.enabled,
            !before.chat_sharing.enabled
        );
        assert_eq!(
            effective(&reloadable, &original).await.chat_sharing.enabled,
            before.chat_sharing.enabled
        );
    }
}
