use std::collections::HashMap;
use std::time::Duration;

use sea_orm::prelude::Uuid;
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbBackend, DbErr, IsolationLevel,
    Statement, TransactionTrait, Value,
};

use super::file_storage::{FileStorage, SHAREPOINT_PROVIDER_ID};

const STORAGE_BATCH_SIZE: i64 = 16;
const STORAGE_DELETE_TIMEOUT: Duration = Duration::from_secs(10);

fn query(sql: &str, values: impl IntoIterator<Item = Value>) -> Statement {
    Statement::from_sql_and_values(DbBackend::Postgres, sql, values)
}

/// Capture candidates while the chat locks still keep new attachments out.
/// A legacy message pointer can finish retiring a file enrolled by an earlier
/// purge. A pasted link alone does not enroll an unrelated standalone upload.
pub(crate) async fn capture_uploads(
    txn: &DatabaseTransaction,
    chat_ids: &[Uuid],
) -> Result<Vec<Uuid>, DbErr> {
    let ids = chat_ids.to_vec();
    // Updates to an existing message or operation need not lock its chat FK.
    // Freeze these sources before capturing their references.
    txn.execute_raw(query(
        "SELECT attempt_id FROM client_operation_attempts WHERE chat_id = ANY($1)
         ORDER BY attempt_id FOR UPDATE",
        [ids.clone().into()],
    ))
    .await?;
    txn.execute_raw(query(
        "SELECT id FROM messages WHERE chat_id = ANY($1) ORDER BY id FOR UPDATE",
        [ids.clone().into()],
    ))
    .await?;
    txn.execute_raw(query(
        "INSERT INTO chat_file_cleanup_candidates (file_upload_id)
         SELECT DISTINCT file_upload_id FROM chat_file_uploads WHERE chat_id = ANY($1)
         ORDER BY file_upload_id
         ON CONFLICT DO NOTHING",
        [ids.clone().into()],
    ))
    .await?;
    txn.query_all_raw(query(
        "SELECT file_upload_id FROM chat_file_uploads WHERE chat_id = ANY($1)
         UNION
         SELECT refs.file_upload_id FROM file_upload_references AS refs
         JOIN chat_file_cleanup_candidates USING (file_upload_id)
         WHERE refs.chat_id = ANY($1)
         ORDER BY file_upload_id",
        [ids.into()],
    ))
    .await?
    .iter()
    .map(|row| row.try_get("", "file_upload_id"))
    .collect()
}

/// Called after unlinking the purged chats, inside their transaction. Lock the
/// upload rows, then check references with a fresh READ COMMITTED snapshot.
pub(crate) async fn retire_uploads(
    txn: &DatabaseTransaction,
    ids: Vec<Uuid>,
    providers: &HashMap<String, FileStorage>,
) -> Result<(), DbErr> {
    if ids.is_empty() {
        return Ok(());
    }

    txn.query_all_raw(query(
        "SELECT id FROM file_uploads WHERE id = ANY($1) ORDER BY id FOR UPDATE",
        [ids.clone().into()],
    ))
    .await?;
    let retired = txn
        .query_all_raw(query(
            "WITH removed AS (
                DELETE FROM file_uploads AS f
                WHERE f.id = ANY($1)
                  AND NOT EXISTS (SELECT FROM chat_file_uploads WHERE file_upload_id = f.id)
                  AND NOT EXISTS (SELECT FROM assistant_file_uploads WHERE file_upload_id = f.id)
                  AND NOT EXISTS (SELECT FROM file_upload_references WHERE file_upload_id = f.id)
                RETURNING id, file_storage_provider_id, file_storage_path
             ), tombstones AS (
                INSERT INTO retired_file_upload_ids (id) SELECT id FROM removed
             )
             SELECT file_storage_provider_id, file_storage_path FROM removed",
            [ids.clone().into()],
        ))
        .await?;

    let mut queued = 0;
    for row in &retired {
        let provider_id: String = row.try_get("", "file_storage_provider_id")?;
        if provider_id == SHAREPOINT_PROVIDER_ID {
            continue;
        }
        let path: String = row.try_get("", "file_storage_path")?;
        let namespace = providers
            .get(&provider_id)
            .and_then(FileStorage::cleanup_namespace);
        queued += txn
            .execute_raw(query(
                "INSERT INTO file_storage_deletions (provider_id, storage_path, storage_namespace)
                 VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
                [provider_id.into(), path.into(), namespace.into()],
            ))
            .await?
            .rows_affected();
    }
    tracing::info!(
        retired = retired.len(),
        retained = ids.len().saturating_sub(retired.len()),
        queued,
        "Processed uploads from purged chats"
    );
    Ok(())
}

/// New uploads use UUID object names. Restrict destruction to the OpenDAL
/// paths that Erato's upload, MCP output and speech writers actually produce.
fn is_managed_path(path: &str) -> bool {
    fn uuid(value: &str) -> bool {
        Uuid::parse_str(value).is_ok_and(|id| id.get_version_num() == 4 && id.to_string() == value)
    }

    let parts: Vec<_> = path.split('/').collect();
    match parts.as_slice() {
        [object] => uuid(object),
        ["generated_images" | "generated_files", object] => {
            object.split_once('.').is_some_and(|(id, extension)| {
                uuid(id)
                    && !extension.is_empty()
                    && extension.bytes().all(|byte| byte.is_ascii_alphanumeric())
            })
        }
        ["speech", chat, object] => {
            Uuid::parse_str(chat).is_ok_and(|id| id.to_string() == *chat)
                && object.strip_suffix(".wav").is_some_and(|stem| {
                    stem.split_at_checked(36).is_some_and(|(message, tail)| {
                        Uuid::parse_str(message).is_ok() && tail.strip_prefix('-').is_some_and(uuid)
                    })
                })
        }
        _ => false,
    }
}

/// Take the same per-key lock as upload registration. Reserve the key after
/// checking all live metadata across provider aliases, then release the DB
/// transaction before contacting storage. The reservation survives failover.
async fn reserve_storage_key(db: &DatabaseConnection, path: &str) -> Result<bool, DbErr> {
    let txn = db
        .begin_with_config(Some(IsolationLevel::ReadCommitted), None)
        .await?;
    txn.execute_raw(query(
        "INSERT INTO file_storage_keys AS keys (leaf) VALUES (file_storage_leaf($1))
         ON CONFLICT (leaf) DO UPDATE SET retired = keys.retired",
        [path.into()],
    ))
    .await?;
    let live = txn
        .query_one_raw(query(
            "SELECT 1 FROM file_uploads
             WHERE file_storage_provider_id <> 'integrations_sharepoint'
               AND file_storage_leaf(file_storage_path) = file_storage_leaf($1)
             LIMIT 1",
            [path.into()],
        ))
        .await?
        .is_some();
    if !live {
        txn.execute_raw(query(
            "UPDATE file_storage_keys SET retired = true
             WHERE leaf = file_storage_leaf($1) AND NOT retired",
            [path.into()],
        ))
        .await?;
    }
    txn.commit().await?;
    Ok(!live)
}

pub(crate) async fn drain_storage_deletions(
    db: &DatabaseConnection,
    providers: &HashMap<String, FileStorage>,
) -> Result<(), DbErr> {
    let jobs = db
        .query_all_raw(query(
            "SELECT provider_id, storage_path, storage_namespace
             FROM file_storage_deletions WHERE due_at <= now()
             ORDER BY due_at, provider_id, storage_path LIMIT $1",
            [STORAGE_BATCH_SIZE.into()],
        ))
        .await?;
    if jobs.is_empty() {
        return Ok(());
    }

    let mut deleted = 0;
    let mut deferred = 0;
    for job in jobs {
        let provider_id: String = job.try_get("", "provider_id")?;
        let path: String = job.try_get("", "storage_path")?;
        let namespace: Option<String> = job.try_get("", "storage_namespace")?;
        let error = match providers.get(&provider_id) {
            None => Some("Storage provider is unavailable"),
            Some(_) if !is_managed_path(&path) => Some("Storage path ownership is unverified"),
            Some(storage)
                if namespace.is_some() && storage.cleanup_namespace() == namespace.as_deref() =>
            {
                if reserve_storage_key(db, &path).await? {
                    match tokio::time::timeout(
                        STORAGE_DELETE_TIMEOUT,
                        storage.delete_managed_file(&path),
                    )
                    .await
                    {
                        Ok(Ok(())) => None,
                        Ok(Err(error)) => {
                            tracing::warn!(%error, %provider_id, "File storage deletion failed");
                            Some("Storage provider rejected the deletion")
                        }
                        Err(_) => Some("Storage provider deletion timed out"),
                    }
                } else {
                    Some("An upload still names this object or a possible alias")
                }
            }
            Some(_) => Some("Storage provider target is unverified or has changed"),
        };

        if let Some(error) = error {
            db.execute_raw(query(
                "UPDATE file_storage_deletions
                 SET due_at = now() + interval '5 minutes' * (1 << least(attempts, 8)),
                     attempts = least(attempts + 1, 1000), last_error = $3
                 WHERE provider_id = $1 AND storage_path = $2",
                [provider_id.into(), path.into(), error.into()],
            ))
            .await?;
            deferred += 1;
        } else {
            db.execute_raw(query(
                "DELETE FROM file_storage_deletions WHERE provider_id = $1 AND storage_path = $2",
                [provider_id.into(), path.into()],
            ))
            .await?;
            deleted += 1;
        }
    }
    tracing::info!(deleted, deferred, "Processed file storage deletions");
    Ok(())
}
