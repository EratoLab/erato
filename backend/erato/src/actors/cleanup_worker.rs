use super::coordination::Job;
use crate::db::entity::{chat_file_uploads, chats, messages};
use crate::models::share_link;
use crate::services::{file_cleanup, file_storage::FileStorage};
use chrono::{Duration, Utc};
use ractor::{Actor, ActorProcessingErr, ActorRef};
use sea_orm::{
    ColumnTrait, DatabaseConnection, EntityTrait, IsolationLevel, QueryFilter, QueryOrder,
    QuerySelect, TransactionTrait,
};
use std::collections::HashMap;
use std::sync::Arc;

const CHAT_BATCH_SIZE: u64 = 100;

#[derive(Debug, Clone)]
pub enum CleanupWorkerMessage {
    Tick,
}

#[derive(Clone)]
pub struct CleanupWorkerArgs {
    pub db: DatabaseConnection,
    pub file_storage_providers: Arc<HashMap<String, FileStorage>>,
    /// Whether the operator opted into the data-retention half of the tick.
    /// Carried on the args rather than re-read from config because the tick has
    /// halves with different gating: deleting data is opt-in, and the parts that
    /// delete nothing must not inherit that opt-in.
    pub cleanup_enabled: bool,
    pub cleanup_archived_max_age_days: u32,
    pub delegated_run_auto_archive_after_days: u32,
    pub generation_stale_after_secs: u64,
    /// The bound the delivery backstop truncates a delivered result to. Read
    /// here so the sweep reuses the awaited path's one truncation rule rather
    /// than growing a second.
    pub result_max_chars: usize,
    /// Whether task children can wait for a client, so parked parents may
    /// need their waiting items synced.
    pub durable_operations_enabled: bool,
    /// The configuration a synced task result is reported under.
    pub app_config: std::sync::Arc<crate::config::AppConfig>,
    /// Where the next tick's waiting-parents sweep starts.
    pub waiting_parents_cursor: crate::services::delegated_client_tools::WaitingParentsCursor,
}

pub struct CleanupWorker(pub super::coordination::Coordinator);

pub async fn cleanup_archived_chats(
    db: &DatabaseConnection,
    max_age_days: u32,
    providers: &HashMap<String, FileStorage>,
) -> Result<(), ActorProcessingErr> {
    // Drain retries even when there are no new chats or a purge fails.
    let purge = purge_archived_chats(db, max_age_days, providers).await;
    let storage = file_cleanup::drain_storage_deletions(db, providers).await;
    purge?;
    storage?;
    Ok(())
}

async fn purge_archived_chats(
    db: &DatabaseConnection,
    max_age_days: u32,
    providers: &HashMap<String, FileStorage>,
) -> Result<(), ActorProcessingErr> {
    let cutoff_date = Utc::now() - Duration::days(max_age_days as i64);
    let txn = db
        .begin_with_config(Some(IsolationLevel::ReadCommitted), None)
        .await?;
    let chats_to_delete = chats::Entity::find()
        .select_only()
        .column(chats::Column::Id)
        .filter(chats::Column::ArchivedAt.lt(cutoff_date))
        .order_by_asc(chats::Column::ArchivedAt)
        .order_by_asc(chats::Column::Id)
        .limit(CHAT_BATCH_SIZE)
        .lock_exclusive()
        .into_tuple::<sea_orm::prelude::Uuid>()
        .all(&txn)
        .await?;

    if chats_to_delete.is_empty() {
        txn.commit().await?;
        return Ok(());
    }

    let upload_ids = file_cleanup::capture_uploads(&txn, &chats_to_delete).await?;
    chat_file_uploads::Entity::delete_many()
        .filter(chat_file_uploads::Column::ChatId.is_in(chats_to_delete.iter().copied()))
        .exec(&txn)
        .await?;

    messages::Entity::delete_many()
        .filter(messages::Column::ChatId.is_in(chats_to_delete.iter().copied()))
        .exec(&txn)
        .await?;

    share_link::delete_share_links_for_resources(&txn, "chat", &chats_to_delete)
        .await
        .map_err(|error| ActorProcessingErr::from(error.to_string()))?;

    chats::Entity::delete_many()
        .filter(chats::Column::Id.is_in(chats_to_delete.iter().copied()))
        .exec(&txn)
        .await?;

    file_cleanup::retire_uploads(&txn, upload_ids, providers).await?;
    txn.commit().await?;
    tracing::info!(chats = chats_to_delete.len(), "Purged archived chats");
    Ok(())
}

/// One cleanup tick, callable without an actor system.
///
/// The body lives here rather than inside `Actor::handle` so that tests can
/// drive a tick directly: a tick that can only be reached by waiting five
/// minutes for a cron actor is a tick nobody can assert on — and the delivery
/// backstop it now carries is crash recovery, which has to be testable.
pub async fn run_cleanup_tick(args: &CleanupWorkerArgs) -> Result<(), ActorProcessingErr> {
    // FIRST, and unconditional. This is the crash-recovery half: it delivers
    // any `async` task result whose live delivery a dying replica dropped, and
    // it deletes nothing, so it must not sit behind the retention opt-in below.
    // It returns no `Result` precisely so that the pre-existing `?`s further
    // down can never skip it, and so that one unreachable child cannot take the
    // retention pass with it.
    let swept = crate::services::task_delivery::sweep_task_result_deliveries(
        &args.db,
        args.result_max_chars,
        args.generation_stale_after_secs,
    )
    .await;
    if swept.touched() {
        tracing::info!(?swept, "Backstop swept task result deliveries");
    }

    // Also crash recovery, and above the opt-in line for the same reason: it
    // deletes nothing, and a row whose tool call will never be answered is
    // not something an operator should have to opt into repairing.
    let settled = crate::services::interrupted_parts::sweep_interrupted_tool_parts(
        &args.db,
        args.generation_stale_after_secs,
    )
    .await;
    if settled.touched() {
        tracing::info!(?settled, "Backstop settled interrupted tool parts");
    }

    // Crash recovery too: a waiting task child that finished but whose tail
    // never ran leaves its parent's item open until something reads it again.
    if args.durable_operations_enabled {
        let synced = crate::services::delegated_client_tools::sweep_waiting_parents(
            &args.db,
            &args.app_config,
            &args.waiting_parents_cursor,
        )
        .await;
        if synced > 0 {
            tracing::info!(synced, "Backstop synced parents waiting for their tasks");
        }
    }

    // The retention half is the operator's opt-in to deleting data. Anything in
    // this tick that deletes nothing belongs above this line.
    if !args.cleanup_enabled {
        return Ok(());
    }

    let archived = crate::models::chat::auto_archive_stale_delegated_runs(
        &args.db,
        args.delegated_run_auto_archive_after_days,
        args.generation_stale_after_secs,
    )
    .await
    .map_err(|e| {
        tracing::error!("Failed to auto-archive stale delegated runs: {}", e);
        ActorProcessingErr::from(e.to_string())
    })?;
    if archived > 0 {
        tracing::info!("Auto-archived {} stale delegated runs.", archived);
    }

    cleanup_archived_chats(
        &args.db,
        args.cleanup_archived_max_age_days,
        &args.file_storage_providers,
    )
    .await?;

    Ok(())
}

impl Actor for CleanupWorker {
    type Msg = CleanupWorkerMessage;
    type State = CleanupWorkerArgs;
    type Arguments = CleanupWorkerArgs;

    async fn pre_start(
        &self,
        _myself: ActorRef<Self::Msg>,
        args: Self::Arguments,
    ) -> Result<Self::State, ActorProcessingErr> {
        Ok(args)
    }

    async fn handle(
        &self,
        _myself: ActorRef<Self::Msg>,
        message: Self::Msg,
        state: &mut Self::State,
    ) -> Result<(), ActorProcessingErr> {
        let db = match self.0.job_session(&state.db, Job::Cleanup).await {
            Ok(Some(db)) => db,
            Ok(None) => return Ok(()),
            Err(error) => {
                tracing::warn!(%error, "Unable to verify cleanup worker leadership");
                return Ok(());
            }
        };
        match message {
            CleanupWorkerMessage::Tick => {
                run_cleanup_tick(&CleanupWorkerArgs {
                    db,
                    ..state.clone()
                })
                .await?
            }
        }
        Ok(())
    }
}
