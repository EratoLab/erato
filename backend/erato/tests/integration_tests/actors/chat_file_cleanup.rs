use super::{insert_assistant, insert_chat, sweep_args};
use crate::MIGRATOR;
use axum::{
    Router,
    body::Bytes,
    extract::{Path, State},
    http::{Method, StatusCode},
    response::{IntoResponse, Response},
    routing::any,
};
use chrono::{Duration, Utc};
use erato::actors::cleanup_worker::{cleanup_archived_chats, run_cleanup_tick};
use erato::config::{FileStorageProviderConfig, StorageProviderSpecificConfigMerged};
use erato::services::file_storage::{FileStorage, SHAREPOINT_PROVIDER_ID};
use sea_orm::{DatabaseConnection, SqlxPostgresConnector};
use serde_json::json;
use sqlx::{Pool, Postgres};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use uuid::Uuid;

#[derive(Default)]
struct StorageFixture {
    objects: HashMap<String, Bytes>,
    reject_deletes: bool,
}

async fn storage_request(
    State(storage): State<Arc<Mutex<StorageFixture>>>,
    Path(path): Path<String>,
    method: Method,
) -> Response {
    let mut storage = storage.lock().unwrap();
    match method {
        Method::GET => match storage.objects.get(&path) {
            Some(bytes) => bytes.clone().into_response(),
            None => StatusCode::NOT_FOUND.into_response(),
        },
        Method::DELETE if storage.reject_deletes => (
            StatusCode::FORBIDDEN,
            "<Error><Code>AccessDenied</Code><Message>test denial</Message></Error>",
        )
            .into_response(),
        Method::DELETE => {
            storage.objects.remove(&path);
            StatusCode::NO_CONTENT.into_response()
        }
        _ => StatusCode::METHOD_NOT_ALLOWED.into_response(),
    }
}

async fn storage_fixture() -> (FileStorage, Arc<Mutex<StorageFixture>>) {
    let state = Arc::new(Mutex::new(StorageFixture::default()));
    let router = Router::new()
        .route("/erato-storage/{*path}", any(storage_request))
        .with_state(state.clone());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let storage = FileStorage::from_config(&FileStorageProviderConfig {
        display_name: None,
        provider_kind: "s3".into(),
        max_upload_size_kb: None,
        config: StorageProviderSpecificConfigMerged {
            endpoint: Some(format!("http://{address}")),
            bucket: Some("erato-storage".into()),
            region: Some("us-east-1".into()),
            access_key_id: Some("test".into()),
            secret_access_key: Some("test".into()),
            ..Default::default()
        },
    })
    .unwrap();
    (storage, state)
}

async fn add_upload(
    pool: &Pool<Postgres>,
    owner: Uuid,
    chat: Option<Uuid>,
    provider: &str,
    path: &str,
) -> Uuid {
    let id = sqlx::query_scalar(
        "INSERT INTO file_uploads (id, owner_user_id, filename, file_storage_provider_id, file_storage_path)
         VALUES ($1, $2, 'test.png', $3, $4) RETURNING id",
    )
    .bind(Uuid::new_v4())
    .bind(owner.to_string())
    .bind(provider)
    .bind(path)
    .fetch_one(pool)
    .await
    .unwrap();
    if let Some(chat) = chat {
        link_upload(pool, chat, id).await;
    }
    id
}

async fn link_upload(pool: &Pool<Postgres>, chat: Uuid, upload: Uuid) {
    sqlx::query("INSERT INTO chat_file_uploads (chat_id, file_upload_id) VALUES ($1, $2)")
        .bind(chat)
        .bind(upload)
        .execute(pool)
        .await
        .unwrap();
}

async fn archive(pool: &Pool<Postgres>, chat: Uuid) {
    sqlx::query("UPDATE chats SET archived_at = now() - interval '8 days' WHERE id = $1")
        .bind(chat)
        .execute(pool)
        .await
        .unwrap();
}

async fn upload_exists(pool: &Pool<Postgres>, upload: Uuid) -> bool {
    sqlx::query_scalar("SELECT EXISTS (SELECT FROM file_uploads WHERE id = $1)")
        .bind(upload)
        .fetch_one(pool)
        .await
        .unwrap()
}

async fn fixture_chat(db: &DatabaseConnection, owner: Uuid) -> Uuid {
    insert_chat(
        db,
        &owner.to_string(),
        None,
        (Utc::now() - Duration::days(9)).into(),
    )
    .await
}

async fn fixture_owner(db: &DatabaseConnection) -> Uuid {
    erato::models::user::get_or_create_user(db, "test-issuer", "cleanup-user", None)
        .await
        .unwrap()
        .id
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn chat_file_cleanup_respects_surviving_references(pool: Pool<Postgres>) {
    let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
    let owner = fixture_owner(&db).await;
    let old_chat = fixture_chat(&db, owner).await;
    let remaining_chat = fixture_chat(&db, owner).await;
    let assistant = insert_assistant(&db, owner).await;
    let (storage, fixture) = storage_fixture().await;
    let providers = HashMap::from([("s3".to_string(), storage)]);

    let mut uploaded = Vec::new();
    for _ in 0..6 {
        let path = Uuid::new_v4().to_string();
        fixture
            .lock()
            .unwrap()
            .objects
            .insert(path.clone(), Bytes::from_static(b"image"));
        uploaded.push((
            add_upload(&pool, owner, Some(old_chat), "s3", &path).await,
            path,
        ));
    }
    let [
        (exclusive, exclusive_path),
        (shared, shared_path),
        (pointer, pointer_path),
        (assistant_file, assistant_path),
        (alias, alias_path),
        (welcome_file, welcome_path),
    ] = uploaded.as_slice()
    else {
        unreachable!()
    };

    link_upload(&pool, remaining_chat, *shared).await;
    // A different provider and relative path can name the same physical object.
    // Assume the alias provider's root is one level above our provider's root.
    let alias_record = add_upload(
        &pool,
        owner,
        None,
        "alias",
        &format!("other-root/{alias_path}"),
    )
    .await;
    let linked_sharepoint = add_upload(
        &pool,
        owner,
        Some(old_chat),
        SHAREPOINT_PROVIDER_ID,
        "drive | item",
    )
    .await;

    sqlx::query(
        "INSERT INTO assistant_file_uploads (assistant_id, file_upload_id) VALUES ($1, $2)",
    )
    .bind(assistant)
    .bind(assistant_file)
    .execute(&pool)
    .await
    .unwrap();
    sqlx::query("UPDATE assistants SET archived_at = now(), welcome_message = $2 WHERE id = $1")
        .bind(assistant)
        .bind(format!(
            "![Preview](/api/v1beta/files/{welcome_file}/preview)"
        ))
        .execute(&pool)
        .await
        .unwrap();

    let source_message = Uuid::new_v4();
    sqlx::query("INSERT INTO messages (id, chat_id, raw_message, generation_input_messages) VALUES ($1, $2, $3, $4)")
        .bind(source_message)
        .bind(old_chat)
        .bind(json!({"role":"assistant", "content":[{"content_type":"image_file_pointer","file_upload_id":pointer}]}))
        .bind(json!({"messages":[{"role":"user","content":{"content_type":"audio_file_pointer","file_upload_id":pointer}}]}))
        .execute(&pool)
        .await
        .unwrap();
    erato::models::chat::seed_chat_lineage(&db, &remaining_chat, &source_message)
        .await
        .unwrap();

    archive(&pool, old_chat).await;
    cleanup_archived_chats(&db, 7, &providers).await.unwrap();
    assert!(!upload_exists(&pool, *exclusive).await);
    assert!(!upload_exists(&pool, linked_sharepoint).await);
    assert!(!upload_exists(&pool, *alias).await);
    assert!(upload_exists(&pool, alias_record).await);
    assert!(
        providers["s3"]
            .read_file_to_bytes(exclusive_path)
            .await
            .is_err()
    );
    for (id, path) in [
        (shared, shared_path),
        (pointer, pointer_path),
        (assistant_file, assistant_path),
        (welcome_file, welcome_path),
    ] {
        assert!(upload_exists(&pool, *id).await);
        assert_eq!(
            providers["s3"].read_file_to_bytes(path).await.unwrap(),
            b"image"
        );
    }
    assert_eq!(
        providers["s3"]
            .read_file_to_bytes(alias_path)
            .await
            .unwrap(),
        b"image"
    );
    let pending: Vec<String> =
        sqlx::query_scalar("SELECT storage_path FROM file_storage_deletions")
            .fetch_all(&pool)
            .await
            .unwrap();
    assert_eq!(pending, vec![alias_path.clone()]);

    archive(&pool, remaining_chat).await;
    cleanup_archived_chats(&db, 7, &providers).await.unwrap();
    for (id, path) in [(shared, shared_path), (pointer, pointer_path)] {
        assert!(!upload_exists(&pool, *id).await);
        assert!(providers["s3"].read_file_to_bytes(path).await.is_err());
    }
    assert!(upload_exists(&pool, *assistant_file).await);
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn chat_file_cleanup_retries_storage_after_commit(pool: Pool<Postgres>) {
    let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
    let owner = fixture_owner(&db).await;
    let chat = fixture_chat(&db, owner).await;
    let (storage, fixture) = storage_fixture().await;
    let path = Uuid::new_v4().to_string();
    fixture
        .lock()
        .unwrap()
        .objects
        .insert(path.clone(), Bytes::from_static(b"image"));
    fixture.lock().unwrap().reject_deletes = true;
    let upload = add_upload(&pool, owner, Some(chat), "s3", &path).await;

    archive(&pool, chat).await;
    let providers = HashMap::from([("s3".to_string(), storage)]);
    cleanup_archived_chats(&db, 7, &providers).await.unwrap();
    assert!(!upload_exists(&pool, upload).await);
    assert!(fixture.lock().unwrap().objects.contains_key(&path));
    assert_eq!(
        sqlx::query_scalar::<_, i32>("SELECT attempts FROM file_storage_deletions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        1
    );

    // An alias registered after the worker's reservation must be rejected.
    let late_registration = sqlx::query(
        "INSERT INTO file_uploads (id, owner_user_id, filename, file_storage_provider_id, file_storage_path)
         VALUES ($1, $2, 'too late', 'alias', $3)",
    ).bind(Uuid::new_v4()).bind(owner.to_string())
        .bind(format!("another-root/{path}")).execute(&pool).await;
    assert_eq!(
        late_registration
            .unwrap_err()
            .as_database_error()
            .unwrap()
            .code()
            .as_deref(),
        Some("23503")
    );

    fixture.lock().unwrap().reject_deletes = false;
    sqlx::query("UPDATE file_storage_deletions SET due_at = now()")
        .execute(&pool)
        .await
        .unwrap();
    let mut tick = sweep_args(&db);
    tick.file_storage_providers = Arc::new(providers);
    run_cleanup_tick(&tick).await.unwrap();
    assert!(fixture.lock().unwrap().objects.contains_key(&path));
    tick.cleanup_enabled = true;
    run_cleanup_tick(&tick).await.unwrap();
    assert!(!fixture.lock().unwrap().objects.contains_key(&path));
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_storage_deletions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
}

async fn wait_for_blocked_sql(pool: &Pool<Postgres>, pattern: &str) {
    tokio::time::timeout(std::time::Duration::from_secs(5), async {
        loop {
            let waiting: bool = sqlx::query_scalar(
                "SELECT EXISTS (SELECT FROM pg_stat_activity
                 WHERE datname = current_database() AND wait_event_type = 'Lock' AND query ILIKE $1)",
            )
            .bind(pattern)
            .fetch_one(pool)
            .await
            .unwrap();
            if waiting {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        }
    })
    .await
    .expect("purge should wait for the concurrent writer");
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn chat_file_cleanup_serializes_with_attachment_and_unarchive(pool: Pool<Postgres>) {
    let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
    let owner = fixture_owner(&db).await;
    let assistant = insert_assistant(&db, owner).await;
    let chat = fixture_chat(&db, owner).await;
    let upload = add_upload(
        &pool,
        owner,
        Some(chat),
        "unconfigured",
        &Uuid::new_v4().to_string(),
    )
    .await;
    archive(&pool, chat).await;

    let mut writer = pool.begin().await.unwrap();
    sqlx::query(
        "INSERT INTO assistant_file_uploads (assistant_id, file_upload_id) VALUES ($1, $2)",
    )
    .bind(assistant)
    .bind(upload)
    .execute(&mut *writer)
    .await
    .unwrap();
    let worker_db = db.clone();
    let worker = tokio::spawn(async move {
        cleanup_archived_chats(&worker_db, 7, &HashMap::new())
            .await
            .unwrap();
    });
    wait_for_blocked_sql(&pool, "%FROM file_uploads WHERE id = ANY%").await;
    writer.commit().await.unwrap();
    worker.await.unwrap();
    assert!(upload_exists(&pool, upload).await);

    let chat = fixture_chat(&db, owner).await;
    let upload = add_upload(
        &pool,
        owner,
        Some(chat),
        "unconfigured",
        &Uuid::new_v4().to_string(),
    )
    .await;
    archive(&pool, chat).await;
    let mut writer = pool.begin().await.unwrap();
    sqlx::query("UPDATE chats SET archived_at = NULL WHERE id = $1")
        .bind(chat)
        .execute(&mut *writer)
        .await
        .unwrap();
    let worker_db = db.clone();
    let worker = tokio::spawn(async move {
        cleanup_archived_chats(&worker_db, 7, &HashMap::new())
            .await
            .unwrap();
    });
    wait_for_blocked_sql(&pool, "%archived_at%FOR UPDATE%").await;
    writer.commit().await.unwrap();
    worker.await.unwrap();
    assert!(upload_exists(&pool, upload).await);
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM file_storage_deletions")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
}

#[sqlx::test(migrator = "MIGRATOR")]
async fn chat_file_cleanup_rolls_back_when_candidate_retirement_fails(pool: Pool<Postgres>) {
    let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
    let owner = fixture_owner(&db).await;
    let chat = fixture_chat(&db, owner).await;
    let upload = add_upload(
        &pool,
        owner,
        Some(chat),
        "unconfigured",
        &Uuid::new_v4().to_string(),
    )
    .await;
    archive(&pool, chat).await;

    sqlx::raw_sql(
        "CREATE FUNCTION fail_file_cleanup() RETURNS trigger LANGUAGE plpgsql AS
         $$ BEGIN RAISE EXCEPTION 'simulated queue failure'; END $$;
         CREATE TRIGGER fail_file_cleanup BEFORE INSERT ON file_storage_deletions
         FOR EACH ROW EXECUTE FUNCTION fail_file_cleanup();",
    )
    .execute(&pool)
    .await
    .unwrap();
    assert!(
        cleanup_archived_chats(&db, 7, &HashMap::new())
            .await
            .is_err()
    );
    assert!(upload_exists(&pool, upload).await);
    assert!(
        sqlx::query_scalar::<_, bool>(
            "SELECT EXISTS (SELECT FROM chat_file_uploads WHERE chat_id = $1 AND file_upload_id = $2)",
        )
        .bind(chat)
        .bind(upload)
        .fetch_one(&pool)
        .await
        .unwrap()
    );
    assert_eq!(
        sqlx::query_scalar::<_, i64>("SELECT count(*) FROM retired_file_upload_ids")
            .fetch_one(&pool)
            .await
            .unwrap(),
        0
    );
}
