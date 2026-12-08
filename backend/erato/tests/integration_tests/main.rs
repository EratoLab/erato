//! Integration tests for the Erato backend.
//!
//! This module contains the main test setup and shared utilities used across
//! all integration tests. Individual test modules are organized by feature area.

#![allow(clippy::manual_strip)]

use ctor::ctor;
use erato::config::{AppConfig, LangfuseConfig};
use erato::distribution::runtime::ReloadableAppState;
use erato::services::background_tasks::BackgroundTaskManager;
use erato::services::file_storage::{FileStorage, SHAREPOINT_PROVIDER_ID};
use erato::services::langfuse::LangfuseClient;
use erato::services::mcp_manager::McpServers;
use erato::state::{AppState, FileCacheKey, GlobalPolicyEngine};
use sqlx::Pool;
use sqlx::postgres::Postgres;
use std::collections::HashMap;
use std::default::Default;
use std::sync::Arc;
use test_log::test;
use tokio::sync::Semaphore;

mod actors;
mod api;
mod config;
mod db;
mod llm;
mod ms_teams_bot;
mod scheduled_deliveries;
mod scheduled_items;
mod test_utils;

// Using a (possibly brittle?) life-before-main method to set the DATABASE_URL before any tests run.
#[ctor]
fn set_test_db_url() {
    // Allow an isolated caller-owned PostgreSQL instance for local qualification.
    if std::env::var_os("DATABASE_URL").is_some() {
        return;
    }
    unsafe {
        std::env::set_var(
            "DATABASE_URL",
            "postgres://eratouser:eratopw@127.0.0.1:5432/erato",
        )
    }
}

// TODO: More proper way would be via SqitchMigration but we can't build them in a static way yet.
// pub static MIGRATOR: sqlx::migrate::Migrator = Migrator::new(SqitchMigrationSource::new(PathBuf::from("./sqitch/sqitch_summary.json")));
pub static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("../sqitch/deploy");

// pub fn test_app_config() -> AppConfig {
//     let mut builder = AppConfig::config_schema_builder(None, true).unwrap();
//     builder = builder
//         .set_override("chat_provider.provider_kind", "ollama")
//         .unwrap();
//     builder = builder
//         .set_override("chat_provider.model_name", "smollm2:135m")
//         .unwrap();
//     builder = builder
//         .set_override("chat_provider.base_url", "http://localhost:12434/v1/")
//         .unwrap();
//
//     let config_schema = builder.build().unwrap();
//     config_schema.try_deserialize().unwrap()
// }

pub async fn test_app_state(app_config: AppConfig, pool: Pool<Postgres>) -> AppState {
    test_app_state_internal(app_config, pool, false).await
}

/// Create a test app state with Sharepoint integration enabled.
pub async fn test_app_state_with_sharepoint(
    mut app_config: AppConfig,
    pool: Pool<Postgres>,
) -> AppState {
    // Enable Sharepoint integration
    app_config.integrations.sharepoint.enabled = true;
    app_config.integrations.sharepoint.file_upload_enabled = true;
    app_config.integrations.sharepoint.auth_via_access_token = true;

    test_app_state_internal(app_config, pool, true).await
}

async fn test_app_state_internal(
    app_config: AppConfig,
    pool: Pool<Postgres>,
    sharepoint_enabled: bool,
) -> AppState {
    let db = sea_orm::SqlxPostgresConnector::from_sqlx_postgres_pool(pool);
    let mut file_storage_providers = HashMap::new();

    let provider = FileStorage::from_config(
        app_config
            .file_storage_providers
            .get("seaweedfs")
            .expect("Unable to get `seaweedfs` filestorage from app_config"),
    )
    .expect("Unable to instantiate FileStorage");
    file_storage_providers.insert("seaweedfs".to_owned(), provider);

    // Register Sharepoint file storage if enabled
    if sharepoint_enabled {
        file_storage_providers.insert(
            SHAREPOINT_PROVIDER_ID.to_string(),
            FileStorage::sharepoint(),
        );
    }

    let scheduled_deliveries =
        Arc::new(erato::services::scheduled_deliveries::DeliveryRegistry::new());
    let actor_manager = erato::actors::manager::ActorManager::new_with_name(
        db.clone(),
        app_config.clone(),
        scheduled_deliveries.clone(),
        Arc::new(file_storage_providers.clone()),
        None,
    )
    .await;

    // Create a disabled Langfuse client for testing
    let langfuse_config = LangfuseConfig {
        enabled: false,
        ..Default::default()
    };
    let langfuse_client =
        LangfuseClient::from_config(&langfuse_config, Some("test".to_string())).unwrap();

    let global_policy_engine = GlobalPolicyEngine::new();

    // Initialize file contents cache with MB-based weigher
    let file_contents_cache = moka::future::Cache::builder()
        .weigher(
            |_key: &FileCacheKey, value: &erato::metrics::owned::Cached<String>| -> u32 {
                // Weight by string byte length
                value.len().try_into().unwrap_or(u32::MAX)
            },
        )
        .max_capacity(app_config.caches.file_contents_cache_mb * 1024 * 1024)
        .build();

    // Initialize file bytes cache with MB-based weigher
    let file_bytes_cache = moka::future::Cache::builder()
        .weigher(
            |_key: &FileCacheKey, value: &erato::metrics::owned::Cached<Vec<u8>>| -> u32 {
                // Weight by byte vector length
                value.len().try_into().unwrap_or(u32::MAX)
            },
        )
        .max_capacity(app_config.caches.file_bytes_cache_mb * 1024 * 1024)
        .build();

    // Initialize token count cache with MB-based weigher
    let token_count_cache = moka::future::Cache::builder()
        .weigher(
            |key: &String, _value: &erato::metrics::owned::Cached<usize>| -> u32 {
                // Weight by key (content) size since that's the bulk of the data
                key.len().try_into().unwrap_or(u32::MAX)
            },
        )
        .max_capacity(app_config.caches.token_count_cache_mb * 1024 * 1024)
        .build();

    let file_processing_semaphore = Arc::new(Semaphore::new(
        app_config.caches.file_processing_parallelism.max(1),
    ));
    let file_processing_pipeline_semaphore = Arc::new(Semaphore::new(
        app_config.caches.file_processing_parallelism.max(1),
    ));

    // Initialize file processor
    let file_processor = erato::services::file_processor::create_file_processor(
        &app_config.file_processor.processor,
    )
    .unwrap();
    let file_type_detector = erato::services::file_type_detection::create_file_type_detector(
        &app_config.file_type_detection,
    )
    .unwrap();

    let background_tasks = BackgroundTaskManager::new(
        Some(db.clone()),
        app_config.generation_status.clone(),
        app_config
            .delegation
            .assistants
            .enabled
            .then_some(app_config.delegation.run_timeout_seconds),
    );
    let background_tasks = background_tasks
        .with_lease_identity_guard(
            app_config.delegation.tasks.enabled
                || app_config.client_tools.durable_operations_enabled
                || app_config.chat_history_compaction.enabled,
        )
        .with_executor_stream_cleanup(app_config.client_tools.executor_stream_enabled);
    let distribution = Arc::new(erato::distribution::Distribution::load(&app_config));
    let mcp_servers = McpServers::new(&app_config);
    let reloadable = ReloadableAppState::new(&app_config, &distribution, mcp_servers);

    let voice_command_words = std::sync::Arc::new(
        erato::services::approval_voice_commands::CommandWordsByLanguage::from_config(
            &app_config.approval_voice_commands.words,
            &app_config.approval_voice_decisions.phrases,
        ),
    );
    let speech_readings = std::sync::Arc::new(
        erato::services::speech::readings::ReadingsByLanguage::from_config(
            &app_config.spoken_readings,
        ),
    );
    let app_state = AppState {
        memory_reservation: None,
        client_operations: erato::services::client_operations::registry(&app_config).unwrap(),
        executor_streams: Default::default(),
        ms_teams_bot: None,
        entra_group_overage:
            erato::services::entra_group_overage::EntraGroupOverageResolver::from_config(
                &app_config.integrations.entra_id.group_overage,
            )
            .unwrap(),
        db: db.clone(),
        default_file_storage_provider: None,
        file_storage_providers,
        prompt_guardrails: Arc::new(
            erato::services::prompt_guardrails::CompiledPromptGuardrails::new(
                &app_config.guardrails,
            )
            .unwrap(),
        ),
        config: app_config.into(),
        scheduled_deliveries,
        actor_manager,
        langfuse_client,
        global_policy_engine,
        background_tasks,
        system_prompt_renderer:
            erato::services::template_rendering::consumers::system_prompt::SystemPromptRenderer::new(
            ),
        distribution,
        reloadable: Arc::new(erato::distribution::runtime::Reloadable::new(reloadable)),
        genai_client_override: None,
        file_bytes_cache,
        file_contents_cache,
        token_count_cache,
        voice_command_words,
        speech_readings,
        tool_label_cache: Default::default(),
        tool_label_timeout: erato::services::tool_labeller::LABEL_TIMEOUT,
        tool_label_permits: std::sync::Arc::new(tokio::sync::Semaphore::new(
            erato::services::tool_labeller::MAX_CONCURRENT_LABELS,
        )),
        file_processing_semaphore,
        file_processing_pipeline_semaphore,
        file_processor,
        file_type_detector,
    };

    // For tests: Initialize policy engine and work around the middleware rebuild issue
    // The problem is that policy invalidation during API calls doesn't trigger proper rebuilds
    // in the test environment, causing subsequent API calls to fail with "Policy data is stale"

    // Do initial rebuild to populate policy data
    let policy_engine = app_state
        .global_policy_engine
        .get_engine_with_rebuild_check(&db, &app_state.config, std::time::Duration::ZERO)
        .await
        .unwrap();

    // Ensure any invalidated state is rebuilt immediately
    // This handles the case where the policy engine might be in an invalidated state
    policy_engine
        .rebuild_data_if_needed(&db, &app_state.config)
        .await
        .unwrap();

    app_state
}

// This is the main entry point for integration tests
// Add more test modules here as needed
#[test]
fn dummy() {
    // This test exists to make sure the test binary is built
    // Individual tests should go in their respective modules
    // assert!(true);
}
