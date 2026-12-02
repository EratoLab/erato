//! Integration tests for `ReloadableAppState::load` covering the experience
//! policy source type beside runtime translations.

use crate::test_utils::hermetic_app_config;
use crate::{MIGRATOR, test_app_state};
use erato::db::entity::prelude::RuntimeConfiguration;
use erato::db::entity::runtime_configuration;
use erato::distribution::experience_policy::{
    AudienceSubject, ExperienceAudience, ExperiencePolicyDocument, STARTING_ASSISTANT_SETTING,
    resolution_order_for,
};
use erato::distribution::runtime::{ADMIN_PANEL_SOURCE_SERVICE, ReloadableAppState};
use erato::models::runtime_configuration::{
    ERATO_TOML_SOURCE_TYPE, EXPERIENCE_POLICY_SOURCE_TYPE, TRANSLATION_PO_SOURCE_TYPE,
};
use sea_orm::{ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter};
use sqlx::types::Uuid;
use sqlx::{Pool, Postgres};
use std::collections::HashMap;

const TEST_ENCRYPTION_KEY: &str = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=";

const VALID_POLICY_JSON: &str = r#"{
    "audiences": {
        "engineering": {
            "subjects": [
                {"subject_type": "organization_group", "group_id": "8f7cb1f3-5c92-4e0f-9c39-89f65a852101"},
                {"subject_type": "user", "organization_user_id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a"}
            ],
            "pinned_assistant_hub_assistant_id": "6a3d2c76-2f6e-4e6f-8ad0-1f8f8f4f2a01"
        }
    },
    "priority_order": ["engineering"]
}"#;

/// [`VALID_POLICY_JSON`] carrying a stable audience id and the per-setting
/// resolution order keyed on it, beside the name-keyed `priority_order`.
const DUAL_POLICY_JSON: &str = r#"{
    "audiences": {
        "engineering": {
            "id": "aud-engineering",
            "subjects": [
                {"subject_type": "organization_group", "group_id": "8f7cb1f3-5c92-4e0f-9c39-89f65a852101"},
                {"subject_type": "user", "organization_user_id": "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a"}
            ],
            "pinned_assistant_hub_assistant_id": "6a3d2c76-2f6e-4e6f-8ad0-1f8f8f4f2a01"
        }
    },
    "priority_order": ["engineering"],
    "setting_orders": {"starting_assistant": ["aud-engineering"]}
}"#;

async fn app_state_with_encryption(pool: Pool<Postgres>) -> erato::state::AppState {
    let mut app_config = hermetic_app_config(None, None);
    app_config.server.encryption_key = Some(TEST_ENCRYPTION_KEY.into());
    test_app_state(app_config, pool).await
}

fn expected_policy_document() -> ExperiencePolicyDocument {
    ExperiencePolicyDocument {
        audiences: HashMap::from([(
            "engineering".to_string(),
            ExperienceAudience {
                id: None,
                subjects: vec![
                    AudienceSubject::OrganizationGroup {
                        group_id: "8f7cb1f3-5c92-4e0f-9c39-89f65a852101".to_string(),
                    },
                    AudienceSubject::User {
                        organization_user_id: "9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a".to_string(),
                    },
                ],
                pinned_assistant_hub_assistant_id: Some(
                    "6a3d2c76-2f6e-4e6f-8ad0-1f8f8f4f2a01"
                        .parse::<Uuid>()
                        .unwrap(),
                ),
                expires_at: None,
                provenance: None,
                approval_speech: None,
                wait_lines: None,
                reply_speech: None,
                spoken_language: None,
            },
        )]),
        priority_order: vec!["engineering".to_string()],
        setting_orders: HashMap::new(),
    }
}

fn expected_dual_policy_document() -> ExperiencePolicyDocument {
    let mut document = expected_policy_document();
    document
        .audiences
        .get_mut("engineering")
        .expect("the engineering audience is the fixture's only audience")
        .id = Some("aud-engineering".to_string());
    document.setting_orders = HashMap::from([(
        STARTING_ASSISTANT_SETTING.to_string(),
        vec!["aud-engineering".to_string()],
    )]);
    document
}

fn admin_panel_row(
    source_type: &str,
    source_filename: Option<&str>,
    config: String,
) -> runtime_configuration::ActiveModel {
    runtime_configuration::ActiveModel {
        source_service: Set(ADMIN_PANEL_SOURCE_SERVICE.to_string()),
        source_type: Set(source_type.to_string()),
        source_filename: Set(source_filename.map(str::to_string)),
        config: Set(config),
        ..Default::default()
    }
}

async fn insert_rows(
    app_state: &erato::state::AppState,
    rows: impl IntoIterator<Item = runtime_configuration::ActiveModel>,
) {
    RuntimeConfiguration::insert_many(rows)
        .exec(&app_state.db)
        .await
        .unwrap();
}

async fn delete_policy_rows(app_state: &erato::state::AppState) {
    RuntimeConfiguration::delete_many()
        .filter(runtime_configuration::Column::SourceType.eq(EXPERIENCE_POLICY_SOURCE_TYPE))
        .exec(&app_state.db)
        .await
        .unwrap();
}

async fn replace_translation_row(app_state: &erato::state::AppState, contents: &str) {
    RuntimeConfiguration::delete_many()
        .filter(runtime_configuration::Column::SourceType.eq(TRANSLATION_PO_SOURCE_TYPE))
        .filter(runtime_configuration::Column::SourceService.eq(ADMIN_PANEL_SOURCE_SERVICE))
        .exec(&app_state.db)
        .await
        .unwrap();
    insert_rows(
        app_state,
        [admin_panel_row(
            TRANSLATION_PO_SOURCE_TYPE,
            Some("overrides/de.po"),
            app_state.encrypt(contents).unwrap(),
        )],
    )
    .await;
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn load_includes_experience_policy_beside_translations(pool: Pool<Postgres>) {
    let app_state = app_state_with_encryption(pool).await;
    insert_rows(
        &app_state,
        [admin_panel_row(
            EXPERIENCE_POLICY_SOURCE_TYPE,
            Some("experience/policy.json"),
            app_state.encrypt(VALID_POLICY_JSON).unwrap(),
        )],
    )
    .await;
    replace_translation_row(&app_state, "msgid \"Hello\"\nmsgstr \"Hallo\"\n").await;

    let loaded = ReloadableAppState::load(&app_state).await.unwrap();
    assert_eq!(loaded.experience_policy, Some(expected_policy_document()));
    let translation = loaded
        .distribution_bundle
        .file("overrides/de.po")
        .expect("translation file should load beside the policy");
    assert_eq!(translation.contents, "msgid \"Hello\"\nmsgstr \"Hallo\"\n");

    // Deleting the row is the admin panel's unpin operation: absence must
    // clear the policy, not survive as a ghost via keep-previous.
    delete_policy_rows(&app_state).await;
    *app_state.reloadable.write().await = loaded;
    let reloaded = ReloadableAppState::load(&app_state).await.unwrap();
    assert_eq!(reloaded.experience_policy, None);
    assert!(
        reloaded
            .distribution_bundle
            .file("overrides/de.po")
            .is_some()
    );
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn load_carries_audience_ids_and_setting_orders(pool: Pool<Postgres>) {
    let app_state = app_state_with_encryption(pool).await;
    insert_rows(
        &app_state,
        [admin_panel_row(
            EXPERIENCE_POLICY_SOURCE_TYPE,
            Some("experience/policy.json"),
            app_state.encrypt(DUAL_POLICY_JSON).unwrap(),
        )],
    )
    .await;

    let loaded = ReloadableAppState::load(&app_state).await.unwrap();
    let expected = expected_dual_policy_document();
    assert_eq!(loaded.experience_policy, Some(expected.clone()));

    let policy = loaded
        .experience_policy
        .as_ref()
        .expect("the dual document should load");
    let order: Vec<_> = resolution_order_for(policy, STARTING_ASSISTANT_SETTING).collect();
    assert_eq!(
        order,
        vec![("engineering", &expected.audiences["engineering"])]
    );
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn malformed_experience_policy_keeps_previous_policy_and_reloads_translations(
    pool: Pool<Postgres>,
) {
    let app_state = app_state_with_encryption(pool).await;
    insert_rows(
        &app_state,
        [admin_panel_row(
            EXPERIENCE_POLICY_SOURCE_TYPE,
            Some("experience/policy.json"),
            app_state.encrypt(VALID_POLICY_JSON).unwrap(),
        )],
    )
    .await;
    replace_translation_row(&app_state, "msgid \"Hello\"\nmsgstr \"Hallo\"\n").await;

    let good_state = ReloadableAppState::load(&app_state).await.unwrap();
    assert_eq!(
        good_state.experience_policy,
        Some(expected_policy_document())
    );
    *app_state.reloadable.write().await = good_state;

    let unknown_audience_json = r#"{
        "audiences": {},
        "priority_order": ["missing"]
    }"#;
    let malformed_configs = [
        // Non-JSON garbage that still decrypts.
        app_state.encrypt("this is not json").unwrap(),
        // Valid JSON that fails structural validation.
        app_state.encrypt(unknown_audience_json).unwrap(),
        // Well-formed enc-v1 envelope whose ciphertext cannot decrypt.
        "enc-v1:AAAAAAAAAAAAAAAA:AAAA".to_string(),
    ];

    for (index, malformed_config) in malformed_configs.into_iter().enumerate() {
        delete_policy_rows(&app_state).await;
        insert_rows(
            &app_state,
            [admin_panel_row(
                EXPERIENCE_POLICY_SOURCE_TYPE,
                Some("experience/policy.json"),
                malformed_config,
            )],
        )
        .await;
        let translation_contents = format!("msgid \"Hello\"\nmsgstr \"Hallo {index}\"\n");
        replace_translation_row(&app_state, &translation_contents).await;

        let loaded = ReloadableAppState::load(&app_state).await.unwrap();
        // The changed translation proves the load actually ran end to end.
        assert_eq!(
            loaded
                .distribution_bundle
                .file("overrides/de.po")
                .unwrap()
                .contents,
            translation_contents
        );
        assert_eq!(
            loaded.experience_policy,
            Some(expected_policy_document()),
            "variant {index} must keep the previous policy"
        );
    }
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn malformed_policy_at_cold_start_loads_translations_without_policy(pool: Pool<Postgres>) {
    let app_state = app_state_with_encryption(pool).await;
    insert_rows(
        &app_state,
        [admin_panel_row(
            EXPERIENCE_POLICY_SOURCE_TYPE,
            Some("experience/policy.json"),
            app_state.encrypt("this is not json").unwrap(),
        )],
    )
    .await;
    replace_translation_row(&app_state, "msgid \"Hello\"\nmsgstr \"Hallo\"\n").await;

    // The harness seeds `reloadable` as Default, so the previous policy is
    // None — the malformed row degrades to "no policy", never to a failed load
    // that would take the translation bundle down.
    let loaded = ReloadableAppState::load(&app_state).await.unwrap();
    assert_eq!(loaded.experience_policy, None);
    assert!(loaded.distribution_bundle.file("overrides/de.po").is_some());
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn foreign_filenames_never_silently_unpin(pool: Pool<Postgres>) {
    let app_state = app_state_with_encryption(pool).await;
    insert_rows(
        &app_state,
        [
            admin_panel_row(
                EXPERIENCE_POLICY_SOURCE_TYPE,
                Some("experience/draft.json"),
                app_state.encrypt(VALID_POLICY_JSON).unwrap(),
            ),
            admin_panel_row(
                EXPERIENCE_POLICY_SOURCE_TYPE,
                None,
                app_state.encrypt(VALID_POLICY_JSON).unwrap(),
            ),
            admin_panel_row(
                EXPERIENCE_POLICY_SOURCE_TYPE,
                Some("experience/policy.toml"),
                app_state.encrypt(VALID_POLICY_JSON).unwrap(),
            ),
        ],
    )
    .await;

    app_state.reloadable.write().await.experience_policy = Some(expected_policy_document());

    // Rows exist but none carries the live filename: a defective or
    // newer-admin-panel write must keep the previous policy, never silently
    // unpin the whole org.
    let loaded = ReloadableAppState::load(&app_state).await.unwrap();
    assert_eq!(loaded.experience_policy, Some(expected_policy_document()));
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn translation_reload_replaces_cached_json_and_removes_deleted_locales(pool: Pool<Postgres>) {
    let app_state = app_state_with_encryption(pool).await;
    replace_translation_row(&app_state, "msgid \"Hello\"\nmsgstr \"Hallo\"\n").await;
    let first = ReloadableAppState::load(&app_state).await.unwrap();
    let old_body = first
        .distribution_bundle
        .compiled_translation("overrides/de.po")
        .unwrap()
        .unwrap();
    *app_state.reloadable.write().await = first;

    replace_translation_row(&app_state, "msgid \"Hello\"\nmsgstr \"Guten Tag\"\n").await;
    let next = ReloadableAppState::load(&app_state).await.unwrap();
    let new_body = next
        .distribution_bundle
        .compiled_translation("overrides/de.po")
        .unwrap()
        .unwrap();
    assert_ne!(old_body, new_body);
    assert!(
        std::str::from_utf8(&new_body)
            .unwrap()
            .contains("Guten Tag")
    );
    *app_state.reloadable.write().await = next;

    RuntimeConfiguration::delete_many()
        .filter(runtime_configuration::Column::SourceType.eq(TRANSLATION_PO_SOURCE_TYPE))
        .exec(&app_state.db)
        .await
        .unwrap();
    let deleted = ReloadableAppState::load(&app_state).await.unwrap();
    assert!(
        deleted
            .distribution_bundle
            .compiled_translation("overrides/de.po")
            .is_none()
    );
    assert!(deleted.distribution_bundle.translation_locales().is_empty());
}

/// The admin panel's `erato.toml` row switches voice features on reload;
/// deciding by voice only off, and a switch that cannot work keeps the
/// previous switches, except those the same save switches off.
#[sqlx::test(migrator = "MIGRATOR")]
async fn voice_switches_follow_the_admin_panel_override(pool: Pool<Postgres>) {
    let app_state = app_state_with_encryption(pool).await;
    let set_override = |toml: &'static str| {
        let app_state = app_state.clone();
        async move {
            RuntimeConfiguration::delete_many()
                .filter(runtime_configuration::Column::SourceType.eq(ERATO_TOML_SOURCE_TYPE))
                .exec(&app_state.db)
                .await
                .unwrap();
            insert_rows(
                &app_state,
                [admin_panel_row(
                    ERATO_TOML_SOURCE_TYPE,
                    Some("erato.toml"),
                    app_state.encrypt(toml).unwrap(),
                )],
            )
            .await;
            let loaded = ReloadableAppState::load(&app_state).await.unwrap();
            let switches = loaded.voice_switches;
            *app_state.reloadable.write().await = loaded;
            switches
        }
    };
    assert!(!app_state.voice_switches().await.voice_commands);

    let on = set_override(
        "[approval_voice_commands]\nenabled = true\n[approval_voice_decisions]\nenabled = true\n",
    )
    .await;
    assert!(on.voice_commands);
    assert!(!on.voice_decisions, "never switched on by an override");
    assert!(app_state.voice_switches().await.voice_commands);

    let kept = set_override(
        "[approval_voice_commands]\nenabled = true\n[audio_read_aloud]\nenabled = true\n",
    )
    .await;
    assert_eq!(
        kept, on,
        "read aloud without a voice keeps the previous switches"
    );

    let off = set_override(
        "[approval_voice_commands]\nenabled = false\n[audio_read_aloud]\nenabled = true\n",
    )
    .await;
    assert!(
        !off.voice_commands && !off.read_aloud,
        "a refused switch-on does not hold back a switch-off in the same save"
    );
}
