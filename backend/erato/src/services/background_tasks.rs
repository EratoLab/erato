//! Background task manager for long-running streaming operations.
//!
//! This module provides infrastructure for managing long-running message generation
//! tasks that can continue in the background even if the client disconnects.
//! Clients can resume streaming from any point by reconnecting.

use crate::config::GenerationStatusConfig;
use crate::metrics_constants::{
    POSTGRES_QUERY_DELEGATION_TIMEOUT_BACKSTOP, POSTGRES_QUERY_GENERATION_CLEANUP,
    POSTGRES_QUERY_GENERATION_DISPLACED, POSTGRES_QUERY_GENERATION_FINISH,
    POSTGRES_QUERY_GENERATION_HEARTBEAT, POSTGRES_QUERY_GENERATION_LEASE_HOLDER,
    POSTGRES_QUERY_GENERATION_REAP, POSTGRES_QUERY_GENERATION_SHARED_CLEANUP,
    POSTGRES_QUERY_GENERATION_SHARED_COMMAND, POSTGRES_QUERY_GENERATION_SHARED_COMMAND_CONSUME,
    POSTGRES_QUERY_GENERATION_SHARED_COMMANDS, POSTGRES_QUERY_GENERATION_SHARED_EVENTS,
    POSTGRES_QUERY_GENERATION_SHARED_FINISH, POSTGRES_QUERY_GENERATION_SHARED_START,
    POSTGRES_QUERY_GENERATION_START, POSTGRES_QUERY_GENERATION_TRY_START,
};
use crate::models::message::ContentPart;
use crate::query_metrics::named_statement_from_sql_and_values;
use crate::server::api::v1beta::ChatMessage;
use sea_orm::{ConnectionTrait, DatabaseConnection, JsonValue, TransactionTrait};
use serde::{Deserialize, Serialize};
use sqlx::types::Uuid;
use std::collections::HashMap;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::time::Duration;
use tokio::sync::{Notify, RwLock, broadcast, oneshot};
use tokio::task::JoinHandle;

use crate::services::client_tools::{ClientToolDelivery, ClientToolOutcome};

/// Maximum number of events to store in history per task
const MAX_EVENT_HISTORY: usize = 10_000;
const SHARED_COMMAND_POLL_INTERVAL: Duration = Duration::from_millis(100);
const DRAIN_POLL_INTERVAL: Duration = Duration::from_millis(200);
const CLIENT_TRANSPORT_POLL_INTERVAL: Duration = Duration::from_secs(1);
const LIVE_SUBMISSION_RECONNECT_GRACE: Duration = Duration::from_secs(15);
/// Shared command: a client asks the generation to park one of its calls.
const CLIENT_TOOL_PARK_COMMAND: &str = "client_tool_park";
/// The person's answer to a URL elicitation shown by a call that runs on
/// another replica than the one the answer reached.
const MCP_ELICITATION_ANSWER_COMMAND: &str = "mcp_elicitation_answer";

pub(crate) fn owner_pod() -> String {
    std::env::var("POD_NAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "local".to_string())
}

/// Terminal outcome of a generation, persisted as the chat's generation state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TaskOutcome {
    Completed,
    Errored,
    /// The generation finished by stopping on an MCP tool approval awaiting
    /// the user's decision. Unlike the terminal outcomes this state has no
    /// retention window: the reaper and cleanup only touch 'running',
    /// 'completed' and 'errored', so a parked chat stays marked until a later
    /// generation (usually the approval's continuation) takes over the lease.
    AwaitingApproval,
}

impl TaskOutcome {
    fn as_db_str(self) -> &'static str {
        match self {
            TaskOutcome::Completed => "completed",
            TaskOutcome::Errored => "errored",
            TaskOutcome::AwaitingApproval => "awaiting_approval",
        }
    }

    /// State written to `temp_chat_generations`, which tracks the live stream
    /// lifecycle rather than the chat. A parked generation's stream did
    /// complete, and mapping it to 'completed' keeps the shared rows eligible
    /// for retention cleanup.
    fn as_stream_db_str(self) -> &'static str {
        match self {
            TaskOutcome::AwaitingApproval => "completed",
            other => other.as_db_str(),
        }
    }
}

/// Whether a lease acquisition may take over a chat parked on an MCP tool
/// approval.
///
/// `awaiting_approval` is not a finished generation: a continuation is
/// expected to resume it. A user write is allowed to abandon that and start a
/// fresh turn, but a system-initiated delivery is not — appending underneath a
/// mounted approval card would strand it.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Takeover {
    /// A user-initiated write: may take a parked lease.
    TakeParked,
    /// A system-initiated turn: leaves a parked lease alone.
    RefuseParked,
    /// Resumes the parked turn itself once nothing it waits for is open. Only
    /// the generation that parked is taken: any newer turn has written a new
    /// `active_generation_id`, and superseding it would cancel its operations.
    /// `None` takes only a chat whose ended generation the heartbeat cleanup
    /// has cleared, with no state and no generation; a newer turn would have
    /// written one, or a message below this one.
    ResumeParked { expected_generation: Option<Uuid> },
}

/// Why a lease acquisition was refused, with enough about the holder for the
/// caller to build a typed 409.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct LeaseHeld {
    /// The generation currently holding the chat, when the row records one.
    pub active_generation_id: Option<Uuid>,
    /// When the holding generation started, as an RFC 3339 string.
    pub started_at: Option<String>,
}

/// Manager for background streaming tasks
#[derive(Clone, Debug)]
pub struct BackgroundTaskManager {
    /// Map of chat_id to streaming task
    /// Public for testing purposes
    pub tasks: Arc<RwLock<HashMap<Uuid, Arc<StreamingTask>>>>,
    /// Persists per-chat generation state when present; `None` keeps the
    /// manager purely in-memory (no DB writes, no heartbeat/reaper).
    db: Option<DatabaseConnection>,
    /// Handle to the heartbeat/reaper task, kept alive with the manager.
    _maintenance_task: Option<Arc<JoinHandle<()>>>,
    /// Whether the heartbeat may only refresh a lease this process still
    /// holds. Off keeps the historical behaviour, where the heartbeat
    /// re-asserts `active_generation_id` from the in-memory map and so repairs
    /// a lost start race. On makes the DB row the arbiter, which is what
    /// `try_start_task` needs to mean anything — see `run_maintenance_task`.
    /// Shared with the already-spawned maintenance loop, which reads it each
    /// tick, so it can be set after construction.
    lease_identity_guard: Arc<AtomicBool>,
    /// Whether the maintenance loop removes stale executor stream rows.
    executor_stream_cleanup: Arc<AtomicBool>,
}

impl BackgroundTaskManager {
    /// Create a new background task manager.
    ///
    /// `delegation_run_timeout_secs` arms the maintenance loop's timeout
    /// backstop for delegated runs; `None` (delegation not configured) leaves
    /// it off.
    pub fn new(
        db: Option<DatabaseConnection>,
        config: GenerationStatusConfig,
        delegation_run_timeout_secs: Option<u64>,
    ) -> Self {
        let tasks: Arc<RwLock<HashMap<Uuid, Arc<StreamingTask>>>> =
            Arc::new(RwLock::new(HashMap::new()));
        let lease_identity_guard = Arc::new(AtomicBool::new(false));
        let executor_stream_cleanup = Arc::new(AtomicBool::new(false));

        let maintenance_task = db.clone().map(|db| {
            let tasks = Arc::clone(&tasks);
            let lease_identity_guard = Arc::clone(&lease_identity_guard);
            let executor_stream_cleanup = Arc::clone(&executor_stream_cleanup);
            Arc::new(tokio::spawn(async move {
                Self::run_maintenance_task(
                    db,
                    tasks,
                    config,
                    delegation_run_timeout_secs,
                    lease_identity_guard,
                    executor_stream_cleanup,
                )
                .await;
            }))
        });

        Self {
            tasks,
            db,
            _maintenance_task: maintenance_task,
            lease_identity_guard,
            executor_stream_cleanup,
        }
    }

    /// Make the DB lease row the arbiter of which generation owns a chat.
    ///
    /// Enabled together with `delegation.tasks.enabled`, because that is what
    /// turns the lease from best-effort status reporting into admission
    /// control. With it off, nothing about the historical behaviour changes.
    pub fn with_lease_identity_guard(self, enabled: bool) -> Self {
        self.lease_identity_guard.store(enabled, Ordering::Relaxed);
        self
    }

    /// Remove stale executor stream presence and queue rows on each tick.
    pub fn with_executor_stream_cleanup(self, enabled: bool) -> Self {
        self.executor_stream_cleanup
            .store(enabled, Ordering::Relaxed);
        self
    }

    /// Start a new background task for the given chat
    ///
    /// If a task already exists for this chat, it will be replaced.
    /// Returns a receiver for live events and the task handle.
    pub async fn start_task(
        &self,
        chat_id: Uuid,
        message_id: Uuid,
    ) -> (broadcast::Receiver<StreamingEvent>, Arc<StreamingTask>) {
        // Create a new streaming task
        let generation_id = Uuid::new_v4();
        let task = Arc::new(
            StreamingTask::new(message_id, generation_id)
                .with_shared_state(self.db.clone(), chat_id),
        );
        let receiver = task.subscribe();

        // Insert into the map, replacing any existing task
        {
            let mut tasks =
                crate::latency::stage("generation.registry_lock_wait", self.tasks.write()).await;
            let _hold_timer = crate::latency::StageTimer::new("generation.registry_lock_hold");
            tasks.insert(chat_id, Arc::clone(&task));
        }

        // Best-effort lease claim: a failed status write must never fail a
        // healthy generation.
        if let Some(db) = &self.db {
            let delete_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_SHARED_START,
                "DELETE FROM temp_chat_generations WHERE chat_id = $1",
                [chat_id.into()],
            );
            if let Err(err) = db.execute_raw(delete_statement).await {
                tracing::warn!(chat_id = %chat_id, error = %err, "Failed to clear previous shared generation");
            }

            let shared_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_SHARED_START,
                r#"
                INSERT INTO temp_chat_generations
                    (generation_id, chat_id, message_id, owner_pod)
                VALUES ($1, $2, $3, $4)
                "#,
                [
                    task.generation_id.into(),
                    chat_id.into(),
                    message_id.into(),
                    owner_pod().into(),
                ],
            );
            if let Err(err) = db.execute_raw(shared_statement).await {
                tracing::warn!(chat_id = %chat_id, error = %err, "Failed to persist shared generation start");
            }

            let statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_START,
                r#"
                UPDATE chats
                SET active_generation_id = $1,
                    generation_state = 'running',
                    generation_started_at = now(),
                    generation_heartbeat_at = now(),
                    generation_ended_at = NULL
                WHERE id = $2
                "#,
                [task.generation_id.into(), chat_id.into()],
            );
            if let Err(err) = db.execute_raw(statement).await {
                tracing::warn!(
                    chat_id = %chat_id,
                    error = %err,
                    "Failed to persist generation start"
                );
            }

            let task_for_commands = Arc::clone(&task);
            let db_for_commands = db.clone();
            tokio::spawn(async move {
                Self::run_command_listener(db_for_commands, task_for_commands).await;
            });
        }

        (receiver, task)
    }

    /// Claim the chat's generation lease, or refuse.
    ///
    /// Unlike [`Self::start_task`], which replaces whatever is there, this
    /// only starts a generation when nothing else currently owns the chat.
    /// "Owns" is decided by the `chats` row, not by this process's map, so the
    /// answer holds across replicas.
    ///
    /// A lease is claimable when it was never started, ended, or went stale —
    /// its heartbeat is older than `stale_after_secs`, which means the process
    /// that held it is gone. `Takeover::TakeParked` additionally claims a chat
    /// parked on a tool approval.
    ///
    /// The three statements run in one transaction behind a per-chat advisory
    /// lock. Without it a loser can still delete the winner's
    /// `temp_chat_generations` row on its way out, cutting the winner off from
    /// its abort channel.
    pub async fn try_start_task(
        &self,
        chat_id: Uuid,
        message_id: Uuid,
        takeover: Takeover,
        stale_after_secs: u64,
    ) -> Result<(broadcast::Receiver<StreamingEvent>, Arc<StreamingTask>), LeaseHeld> {
        // A live task in this process's own map is decisive and cheaper than a
        // round trip: it is this replica's half of the same answer.
        //
        // A task whose abort was requested is deliberately NOT treated as a
        // live holder. Abort is cooperative, and not every await inside a turn
        // observes it — MCP session discovery, guardrails and file parsing all
        // run inside the lease with no timeout and no abort arm. Without this,
        // a turn stuck in one of those holds the chat against every later
        // write, from every replica, until the process restarts: the user
        // presses Stop, gets a 200, and the chat answers 409 forever. Falling
        // through to the CAS bounds that at `stale_after_secs`, because the
        // heartbeat below stops refreshing the row at the same moment.
        if let Some(existing) = self.get_task(&chat_id).await
            && !existing.is_completed()
            && !existing.is_abort_requested()
        {
            return Err(LeaseHeld {
                active_generation_id: Some(existing.generation_id),
                started_at: None,
            });
        }

        let Some(db) = &self.db else {
            // No persistence configured: there is no shared lease to contend
            // for, so fall back to the in-memory path.
            return Ok(self.start_task(chat_id, message_id).await);
        };

        let generation_id = Uuid::new_v4();

        let txn = match db.begin().await {
            Ok(txn) => txn,
            Err(err) => {
                tracing::warn!(chat_id = %chat_id, error = %err, "Failed to open lease transaction");
                return Err(LeaseHeld {
                    active_generation_id: None,
                    started_at: None,
                });
            }
        };

        let claimed = Self::claim_lease_in_txn(
            &txn,
            chat_id,
            message_id,
            generation_id,
            takeover,
            stale_after_secs,
        )
        .await;

        match claimed {
            Ok(true) => {
                if let Err(err) = txn.commit().await {
                    tracing::warn!(chat_id = %chat_id, error = %err, "Failed to commit lease claim");
                    return Err(LeaseHeld {
                        active_generation_id: None,
                        started_at: None,
                    });
                }
            }
            Ok(false) => {
                let holder = Self::read_lease_holder(&txn, chat_id).await;
                let _ = txn.rollback().await;
                return Err(holder);
            }
            Err(err) => {
                tracing::warn!(chat_id = %chat_id, error = %err, "Failed to claim generation lease");
                let _ = txn.rollback().await;
                return Err(LeaseHeld {
                    active_generation_id: None,
                    started_at: None,
                });
            }
        }

        // The row is ours. Publish the task only now, so a refused caller
        // never leaves a map entry behind.
        let task = Arc::new(
            StreamingTask::new(message_id, generation_id)
                .with_shared_state(self.db.clone(), chat_id),
        );
        let receiver = task.subscribe();

        let displaced = {
            let mut tasks =
                crate::latency::stage("generation.registry_lock_wait", self.tasks.write()).await;
            let _hold_timer = crate::latency::StageTimer::new("generation.registry_lock_hold");
            tasks.insert(chat_id, Arc::clone(&task))
        };

        // Anything the insert displaced no longer owns the chat and will never
        // be told so by the heartbeat, because it is no longer in the map to
        // be checked. Tell it here.
        if let Some(displaced) = displaced
            && !displaced.is_completed()
        {
            tracing::info!(
                chat_id = %chat_id,
                displaced_generation_id = %displaced.generation_id,
                generation_id = %generation_id,
                "Aborting a generation displaced by a new lease holder"
            );
            displaced.request_abort();
        }

        let task_for_commands = Arc::clone(&task);
        let db_for_commands = db.clone();
        tokio::spawn(async move {
            Self::run_command_listener(db_for_commands, task_for_commands).await;
        });

        Ok((receiver, task))
    }

    /// The CAS itself. Returns whether the lease was claimed.
    async fn claim_lease_in_txn<C: ConnectionTrait>(
        txn: &C,
        chat_id: Uuid,
        message_id: Uuid,
        generation_id: Uuid,
        takeover: Takeover,
        stale_after_secs: u64,
    ) -> Result<bool, sea_orm::DbErr> {
        // Serialize same-chat contenders. Transaction-scoped, so it is
        // released by the commit or rollback below whatever happens.
        let lock_statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_TRY_START,
            "SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))",
            [chat_id.to_string().into()],
        );
        txn.query_one_raw(lock_statement).await?;

        if let Takeover::ResumeParked {
            expected_generation,
        } = takeover
        {
            let resume_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_TRY_START,
                r#"
                UPDATE chats
                SET active_generation_id = $1,
                    generation_state = 'running',
                    generation_started_at = now(),
                    generation_heartbeat_at = now(),
                    generation_ended_at = NULL
                WHERE id = $2
                  AND (
                    (active_generation_id = $3
                        AND generation_state IN ('awaiting_approval', 'errored'))
                    OR ($3::uuid IS NULL
                        AND active_generation_id IS NULL
                        AND generation_state IS NULL)
                  )
                RETURNING id
                "#,
                [
                    generation_id.into(),
                    chat_id.into(),
                    expected_generation.into(),
                ],
            );
            if txn.query_one_raw(resume_statement).await?.is_none() {
                return Ok(false);
            }
            // A turn written below the parked message is the user's: the
            // parked one is no longer the chat's to resume.
            let tip = crate::models::message::get_active_thread_tip(txn, &chat_id)
                .await
                .map_err(|error| sea_orm::DbErr::Custom(error.to_string()))?;
            if tip.is_none_or(|tip| tip.id != message_id) {
                return Ok(false);
            }
            return Self::finish_lease_claim(txn, chat_id, message_id, generation_id)
                .await
                .map(|()| true);
        }
        let take_parked = matches!(takeover, Takeover::TakeParked);

        // `generation_heartbeat_at` is nullable, and NULL compares to NULL
        // rather than to false, so a row left 'running' without one would
        // never look stale and would wedge the chat forever.
        let claim_statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_TRY_START,
            r#"
            UPDATE chats
            SET active_generation_id = $1,
                generation_state = 'running',
                generation_started_at = now(),
                generation_heartbeat_at = now(),
                generation_ended_at = NULL
            WHERE id = $2
              AND (
                generation_state IS NULL
                OR generation_state IN ('completed', 'errored')
                OR (
                    generation_state = 'running'
                    AND COALESCE(generation_heartbeat_at, generation_started_at, 'epoch'::timestamptz)
                        < now() - make_interval(secs => $3::double precision)
                )
                OR ($4::bool AND generation_state = 'awaiting_approval')
              )
            RETURNING id
            "#,
            [
                generation_id.into(),
                chat_id.into(),
                (stale_after_secs as f64).into(),
                take_parked.into(),
            ],
        );

        if txn.query_one_raw(claim_statement).await?.is_none() {
            return Ok(false);
        }

        Self::finish_lease_claim(txn, chat_id, message_id, generation_id).await?;
        Ok(true)
    }

    /// What every claimed lease does inside the CAS transaction.
    async fn finish_lease_claim<C: ConnectionTrait>(
        txn: &C,
        chat_id: Uuid,
        message_id: Uuid,
        generation_id: Uuid,
    ) -> Result<(), sea_orm::DbErr> {
        crate::services::client_operations::store::supersede_other_attempts(
            txn, chat_id, message_id,
        )
        .await
        .map_err(|error| sea_orm::DbErr::Custom(error.to_string()))?;

        // Only now is the shared row ours to replace: doing this before the
        // CAS would cut a live holder off from its abort channel.
        let delete_statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_TRY_START,
            "DELETE FROM temp_chat_generations WHERE chat_id = $1",
            [chat_id.into()],
        );
        txn.execute_raw(delete_statement).await?;

        let shared_statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_TRY_START,
            r#"
            INSERT INTO temp_chat_generations
                (generation_id, chat_id, message_id, owner_pod)
            VALUES ($1, $2, $3, $4)
            "#,
            [
                generation_id.into(),
                chat_id.into(),
                message_id.into(),
                owner_pod().into(),
            ],
        );
        txn.execute_raw(shared_statement).await?;

        Ok(())
    }

    /// Read who holds the lease, for the refusal body. Best-effort: a missing
    /// row or a failed read still refuses, just with less detail.
    async fn read_lease_holder<C: ConnectionTrait>(txn: &C, chat_id: Uuid) -> LeaseHeld {
        let statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_LEASE_HOLDER,
            r#"
            SELECT active_generation_id,
                   to_char(generation_started_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
                       AS started_at
            FROM chats
            WHERE id = $1
            "#,
            [chat_id.into()],
        );

        match txn.query_one_raw(statement).await {
            Ok(Some(row)) => LeaseHeld {
                active_generation_id: row.try_get("", "active_generation_id").ok(),
                started_at: row.try_get("", "started_at").ok(),
            },
            Ok(None) | Err(_) => LeaseHeld {
                active_generation_id: None,
                started_at: None,
            },
        }
    }

    /// Get an existing task for the given chat
    ///
    /// Returns None if no task exists for this chat.
    pub async fn get_task(&self, chat_id: &Uuid) -> Option<Arc<StreamingTask>> {
        let tasks = self.tasks.read().await;
        tasks.get(chat_id).map(Arc::clone)
    }

    /// Remove a completed task from the manager and persist its terminal
    /// outcome. Gated on `generation_id` so a stale wrapper finishing late
    /// cannot remove (or mark terminal) a replacement generation.
    pub async fn remove_task(&self, chat_id: &Uuid, generation_id: Uuid, outcome: TaskOutcome) {
        if let Some(db) = &self.db {
            let shared_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_SHARED_FINISH,
                r#"
                UPDATE temp_chat_generations
                SET state = $1, ended_at = now(), heartbeat_at = now()
                WHERE generation_id = $2 AND state = 'running'
                "#,
                [outcome.as_stream_db_str().into(), generation_id.into()],
            );
            if let Err(err) = db.execute_raw(shared_statement).await {
                tracing::warn!(chat_id = %chat_id, error = %err, "Failed to persist shared generation outcome");
            }

            let statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_FINISH,
                r#"
                UPDATE chats
                SET generation_state = $1, generation_ended_at = now()
                WHERE id = $2
                  AND active_generation_id = $3
                  AND generation_state = 'running'
                "#,
                [
                    outcome.as_db_str().into(),
                    (*chat_id).into(),
                    generation_id.into(),
                ],
            );
            if let Err(err) = db.execute_raw(statement).await {
                tracing::warn!(
                    chat_id = %chat_id,
                    error = %err,
                    "Failed to persist generation outcome"
                );
            }
        }

        // Left in the map until the row says the generation ended: a decision
        // that finds it there waits for that write instead of being refused by
        // a row still reading 'running' (`claim_decision_lease`).
        {
            let mut tasks =
                crate::latency::stage("generation.registry_lock_wait", self.tasks.write()).await;
            let _hold_timer = crate::latency::StageTimer::new("generation.registry_lock_hold");
            if tasks
                .get(chat_id)
                .is_some_and(|task| task.generation_id == generation_id)
            {
                tasks.remove(chat_id);
            }
        }
    }

    /// Request a cooperative abort on every in-flight generation. Each task's
    /// run observes the request at its next abort checkpoint (stream chunk or
    /// tool boundary) and winds down through its normal cleanup tail, which
    /// persists the outcome and removes the map entry.
    pub async fn request_abort_all(&self) {
        let tasks: Vec<Arc<StreamingTask>> = {
            let tasks = self.tasks.read().await;
            tasks.values().map(Arc::clone).collect()
        };
        for task in tasks {
            task.request_abort();
        }
    }

    /// Wait until every in-flight generation has cleaned itself up (the task
    /// map is empty) or the window elapses, whichever comes first. Every poll
    /// re-issues the abort sweep: an already-aborted parent can still finish
    /// an in-flight tool call and register a background child after the
    /// entry sweeps ran, and without a fresh abort that late arrival would
    /// burn the whole window and die unrecorded. Returns whether the map
    /// fully drained; on giving up, the chats still in flight are logged.
    pub async fn drain(&self, window: Duration) -> bool {
        let deadline = tokio::time::Instant::now() + window;
        loop {
            self.request_abort_all().await;
            let remaining: Vec<Uuid> = {
                let tasks = self.tasks.read().await;
                tasks.keys().copied().collect()
            };
            if remaining.is_empty() {
                return true;
            }
            let now = tokio::time::Instant::now();
            if now >= deadline {
                tracing::warn!(
                    chat_ids = ?remaining,
                    "Drain window elapsed with generations still in flight"
                );
                return false;
            }
            tokio::time::sleep(DRAIN_POLL_INTERVAL.min(deadline - now)).await;
        }
    }

    async fn run_command_listener(db: DatabaseConnection, task: Arc<StreamingTask>) {
        loop {
            if task.is_completed() {
                return;
            }

            let statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_SHARED_COMMANDS,
                r#"
                SELECT command_id, command_type, tool_call_id, payload
                FROM temp_chat_generation_commands
                WHERE generation_id = $1 AND consumed_at IS NULL
                ORDER BY command_id
                "#,
                [task.generation_id.into()],
            );

            match db.query_all_raw(statement).await {
                Ok(commands) => {
                    for command in commands {
                        let command_id = match command.try_get::<i64>("", "command_id") {
                            Ok(value) => value,
                            Err(err) => {
                                tracing::warn!(error = %err, "Invalid shared generation command id");
                                continue;
                            }
                        };
                        let command_type = match command.try_get::<String>("", "command_type") {
                            Ok(value) => value,
                            Err(err) => {
                                tracing::warn!(error = %err, "Invalid shared generation command type");
                                continue;
                            }
                        };

                        if command_type == "abort" {
                            task.request_abort();
                        } else if command_type == MCP_ELICITATION_ANSWER_COMMAND {
                            let elicitation_id = command
                                .try_get::<Option<String>>("", "tool_call_id")
                                .ok()
                                .flatten()
                                .and_then(|value| Uuid::parse_str(&value).ok());
                            let payload = command
                                .try_get::<Option<JsonValue>>("", "payload")
                                .ok()
                                .flatten()
                                .unwrap_or(JsonValue::Null);
                            let owner = payload["owner"].as_str();
                            let answer = serde_json::from_value::<
                                crate::services::mcp_elicitation::ElicitationAnswer,
                            >(payload["answer"].clone());
                            if let (Some(elicitation_id), Some(owner), Ok(answer)) =
                                (elicitation_id, owner, answer)
                            {
                                let _ = crate::services::mcp_elicitation::registry().answer(
                                    elicitation_id,
                                    owner,
                                    Some(task.chat_id),
                                    answer,
                                );
                            }
                        } else if command_type == "client_tool_result" {
                            let tool_call_id =
                                match command.try_get::<Option<String>>("", "tool_call_id") {
                                    Ok(Some(value)) => value,
                                    _ => continue,
                                };
                            let payload = command
                                .try_get::<Option<JsonValue>>("", "payload")
                                .ok()
                                .flatten()
                                .unwrap_or(JsonValue::Null);
                            let executor = serde_json::from_value::<
                                crate::services::client_operations::ExecutorBinding,
                            >(
                                payload["operation_executor"].clone()
                            );
                            // A task's granted operation settles only through a claim.
                            let bound = match task.client_operation(&tool_call_id).await {
                                Some(operation) => executor
                                    .as_ref()
                                    .is_ok_and(|binding| *binding == operation.binding)
                                    && operation.consent
                                        == crate::services::client_operations::ConsentPolicy::None
                                    && operation.lineage.is_none(),
                                None => true,
                            } && task.executor_call(&tool_call_id).await.is_none_or(
                                |handed_over| {
                                    executor
                                        .as_ref()
                                        .is_ok_and(|binding| *binding == handed_over)
                                },
                            );
                            if bound {
                                let outcome = ClientToolOutcome::from_payload(&payload);
                                let _ = task
                                    .deliver_client_tool_result(&tool_call_id, outcome)
                                    .await;
                            } else {
                                tracing::warn!(
                                    %tool_call_id, generation_id = %task.generation_id,
                                    "Discarding shared client result with a mismatched executor or consent policy"
                                );
                            }
                        } else if command_type == CLIENT_TOOL_PARK_COMMAND {
                            let tool_call_id =
                                match command.try_get::<Option<String>>("", "tool_call_id") {
                                    Ok(Some(value)) => value,
                                    _ => continue,
                                };
                            let executor = command
                                .try_get::<Option<JsonValue>>("", "payload")
                                .ok()
                                .flatten()
                                .and_then(|payload| {
                                    serde_json::from_value::<
                                        crate::services::client_operations::ExecutorBinding,
                                    >(
                                        payload["operation_executor"].clone()
                                    )
                                    .ok()
                                });
                            match task
                                .request_client_tool_park(&tool_call_id, executor.as_ref())
                                .await
                            {
                                ClientToolPark::Requested => {}
                                // The requesting replica answered as taken; the
                                // call stays live, so leave a trace.
                                ClientToolPark::NotParkable => {
                                    tracing::warn!(
                                        %tool_call_id, generation_id = %task.generation_id,
                                        "Discarding a shared park request for a call that cannot park; it stays live"
                                    );
                                }
                                ClientToolPark::BindingMismatch => {
                                    tracing::warn!(
                                        %tool_call_id, generation_id = %task.generation_id,
                                        "Discarding a shared park request with a mismatched executor"
                                    );
                                }
                            }
                        }

                        let consume_statement = named_statement_from_sql_and_values(
                            sea_orm::DatabaseBackend::Postgres,
                            POSTGRES_QUERY_GENERATION_SHARED_COMMAND_CONSUME,
                            "UPDATE temp_chat_generation_commands SET consumed_at = now() WHERE command_id = $1 AND consumed_at IS NULL",
                            [command_id.into()],
                        );
                        if let Err(err) = db.execute_raw(consume_statement).await {
                            tracing::warn!(error = %err, "Failed to consume shared generation command");
                        }
                    }
                }
                Err(err) => {
                    tracing::warn!(error = %err, "Failed to poll shared generation commands")
                }
            }

            tokio::time::sleep(SHARED_COMMAND_POLL_INTERVAL).await;
        }
    }

    /// Return the active shared generation for a chat, if one is registered.
    pub async fn get_shared_generation(&self, chat_id: &Uuid) -> Option<(Uuid, Option<Uuid>)> {
        self.try_get_shared_generation(chat_id).await.ok().flatten()
    }

    /// [`Self::get_shared_generation`] for a caller that must not read a
    /// failed query as "nothing runs".
    pub async fn try_get_shared_generation(
        &self,
        chat_id: &Uuid,
    ) -> Result<Option<(Uuid, Option<Uuid>)>, sea_orm::DbErr> {
        let Some(db) = self.db.as_ref() else {
            return Ok(None);
        };
        let statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_SHARED_START,
            "SELECT generation_id, message_id FROM temp_chat_generations WHERE chat_id = $1 AND state = 'running'",
            [(*chat_id).into()],
        );
        let Some(row) = db.query_one_raw(statement).await? else {
            return Ok(None);
        };
        Ok(Some((
            row.try_get("", "generation_id")?,
            row.try_get("", "message_id")?,
        )))
    }

    /// This replica's task for the chat, else a generation leased elsewhere.
    pub async fn active_generation(&self, chat_id: &Uuid) -> Option<ActiveGeneration> {
        self.try_active_generation(chat_id).await.ok().flatten()
    }

    /// [`Self::active_generation`], with a failed read of the shared lease as
    /// an error.
    pub async fn try_active_generation(
        &self,
        chat_id: &Uuid,
    ) -> Result<Option<ActiveGeneration>, sea_orm::DbErr> {
        if let Some(task) = self.get_task(chat_id).await {
            return Ok(Some(ActiveGeneration::Local(task)));
        }
        Ok(self
            .try_get_shared_generation(chat_id)
            .await?
            .map(|(generation_id, message_id)| ActiveGeneration::Shared {
                generation_id,
                message_id,
            }))
    }

    pub async fn abort_generation(&self, generation: &ActiveGeneration) -> Result<(), String> {
        match generation {
            ActiveGeneration::Local(task) => {
                task.request_abort();
                Ok(())
            }
            ActiveGeneration::Shared { generation_id, .. } => {
                self.enqueue_abort(*generation_id).await
            }
        }
    }

    /// Read persisted events after the given global event id.
    pub async fn get_shared_events(
        &self,
        generation_id: Uuid,
        after_event_id: i64,
    ) -> Result<Vec<(i64, StreamingEvent)>, String> {
        let db = self
            .db
            .as_ref()
            .ok_or_else(|| "database unavailable".to_string())?;
        let statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_SHARED_EVENTS,
            "SELECT event_id, event FROM temp_chat_generation_events WHERE generation_id = $1 AND event_id > $2 ORDER BY event_id",
            [generation_id.into(), after_event_id.into()],
        );
        let rows = db
            .query_all_raw(statement)
            .await
            .map_err(|err| err.to_string())?;
        rows.into_iter()
            .map(|row| {
                let event_id = row.try_get("", "event_id").map_err(|err| err.to_string())?;
                let payload: JsonValue = row.try_get("", "event").map_err(|err| err.to_string())?;
                let event = serde_json::from_value(payload).map_err(|err| err.to_string())?;
                Ok((event_id, event))
            })
            .collect()
    }

    pub async fn enqueue_abort(&self, generation_id: Uuid) -> Result<(), String> {
        self.enqueue_command(generation_id, "abort", None, None)
            .await
    }

    pub async fn enqueue_client_tool_result(
        &self,
        generation_id: Uuid,
        tool_call_id: &str,
        payload: JsonValue,
    ) -> Result<(), String> {
        self.enqueue_command(
            generation_id,
            "client_tool_result",
            Some(tool_call_id),
            Some(payload),
        )
        .await
    }

    /// Asks the replica that runs `generation_id` to park `tool_call_id`; see
    /// [`StreamingTask::request_client_tool_park`]. A replica that does not
    /// know the command consumes it and keeps waiting for the call.
    pub async fn enqueue_client_tool_park(
        &self,
        generation_id: Uuid,
        tool_call_id: &str,
        executor: Option<&crate::services::client_operations::ExecutorBinding>,
    ) -> Result<(), String> {
        self.enqueue_command(
            generation_id,
            CLIENT_TOOL_PARK_COMMAND,
            Some(tool_call_id),
            Some(serde_json::json!({ "operation_executor": executor })),
        )
        .await
    }

    /// Passes the person's answer to URL elicitation `elicitation_id` to the
    /// replica that runs `generation_id`, which checks `owner` and the chat.
    pub async fn enqueue_mcp_elicitation_answer(
        &self,
        generation_id: Uuid,
        elicitation_id: Uuid,
        owner: &str,
        answer: crate::services::mcp_elicitation::ElicitationAnswer,
    ) -> Result<(), String> {
        self.enqueue_command(
            generation_id,
            MCP_ELICITATION_ANSWER_COMMAND,
            Some(&elicitation_id.to_string()),
            Some(serde_json::json!({ "owner": owner, "answer": answer })),
        )
        .await
    }

    async fn enqueue_command(
        &self,
        generation_id: Uuid,
        command_type: &str,
        tool_call_id: Option<&str>,
        payload: Option<JsonValue>,
    ) -> Result<(), String> {
        let db = self
            .db
            .as_ref()
            .ok_or_else(|| "database unavailable".to_string())?;
        let statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_SHARED_COMMAND,
            "INSERT INTO temp_chat_generation_commands (generation_id, command_type, tool_call_id, payload) VALUES ($1, $2, $3, $4)",
            [
                generation_id.into(),
                command_type.into(),
                tool_call_id.map(|value| value.to_string()).into(),
                payload.into(),
            ],
        );
        db.execute_raw(statement)
            .await
            .map_err(|err| err.to_string())?;
        Ok(())
    }

    /// Which of this process's generations should have their lease refreshed.
    ///
    /// A generation that has been asked to stop is excluded. Normally it winds
    /// down in well under `stale_after_secs` and releases the lease itself, so
    /// this changes nothing. It matters when the run is wedged in an await
    /// that never observes the abort — MCP session discovery, guardrails and
    /// file parsing all run inside the lease with no timeout and no abort arm.
    /// Refreshing such a row forever would leave the chat refusing every write
    /// from every replica until the process restarted, with Stop reporting
    /// success and changing nothing. Letting it age is what bounds that at
    /// `stale_after_secs`.
    ///
    /// Split out of the maintenance loop so the rule can be tested without
    /// waiting on a timer.
    fn heartbeat_targets(tasks: &HashMap<Uuid, Arc<StreamingTask>>) -> (Vec<Uuid>, Vec<Uuid>) {
        tasks
            .iter()
            .filter(|(_, task)| !task.is_abort_requested())
            .map(|(chat_id, task)| (*chat_id, task.generation_id))
            .unzip()
    }

    /// Abort local generations the DB says someone else now owns.
    ///
    /// Only positive evidence counts: the chat is still `running` and its
    /// `active_generation_id` names a generation other than ours. Treating "my
    /// heartbeat did not land" as displacement would kill healthy generations
    /// whose best-effort start write was swallowed, which is exactly the race
    /// the un-guarded heartbeat exists to repair.
    ///
    /// The abort is cooperative, so the displaced run ends at its next check
    /// rather than instantly; a wedged provider call is bounded by
    /// `generation_status.provider_idle_timeout_secs`, not by this tick.
    async fn abort_displaced_generations(
        db: &DatabaseConnection,
        tasks: &Arc<RwLock<HashMap<Uuid, Arc<StreamingTask>>>>,
        chat_ids: Vec<Uuid>,
        generation_ids: Vec<Uuid>,
    ) {
        let statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_GENERATION_DISPLACED,
            r#"
            SELECT active.chat_id AS chat_id, active.generation_id AS generation_id
            FROM (
                SELECT unnest($1::uuid[]) AS chat_id,
                       unnest($2::uuid[]) AS generation_id
            ) active
            JOIN chats ON chats.id = active.chat_id
            WHERE chats.generation_state = 'running'
              AND chats.active_generation_id IS DISTINCT FROM active.generation_id
            "#,
            [chat_ids.into(), generation_ids.into()],
        );

        let rows = match db.query_all_raw(statement).await {
            Ok(rows) => rows,
            Err(err) => {
                tracing::warn!(error = %err, "Failed to look for displaced generations");
                return;
            }
        };

        for row in rows {
            let (Ok(chat_id), Ok(generation_id)) = (
                row.try_get::<Uuid>("", "chat_id"),
                row.try_get::<Uuid>("", "generation_id"),
            ) else {
                continue;
            };

            let task = {
                let tasks = tasks.read().await;
                tasks
                    .get(&chat_id)
                    .filter(|task| task.generation_id == generation_id)
                    .map(Arc::clone)
            };

            if let Some(task) = task
                && !task.is_completed()
            {
                tracing::info!(
                    chat_id = %chat_id,
                    generation_id = %generation_id,
                    "Aborting a generation whose lease was taken over"
                );
                task.request_abort();
            }
        }
    }

    /// Periodically heartbeat all in-flight generations and reap rows whose
    /// heartbeat went stale (e.g. after a process died mid-generation).
    async fn run_maintenance_task(
        db: DatabaseConnection,
        tasks: Arc<RwLock<HashMap<Uuid, Arc<StreamingTask>>>>,
        config: GenerationStatusConfig,
        delegation_run_timeout_secs: Option<u64>,
        lease_identity_guard: Arc<AtomicBool>,
        executor_stream_cleanup: Arc<AtomicBool>,
    ) {
        let mut interval =
            tokio::time::interval(Duration::from_secs(config.heartbeat_interval_secs.max(1)));

        loop {
            // The first tick completes immediately, so rows left 'running' by a
            // previous process are reaped right at startup.
            interval.tick().await;

            let (chat_ids, generation_ids): (Vec<Uuid>, Vec<Uuid>) =
                Self::heartbeat_targets(&*tasks.read().await);

            let identity_guarded = lease_identity_guard.load(Ordering::Relaxed);

            if !chat_ids.is_empty() {
                // Two shapes, chosen by `lease_identity_guard`:
                //
                // Guard OFF (historical): the heartbeat also re-asserts the
                // lease, because two same-chat starts can race their start
                // UPDATEs and the map is this process's source of truth.
                //
                // Guard ON: the row decides who owns the chat, so refreshing
                // a lease we no longer hold would silently undo a legitimate
                // stale-lease takeover — the taker's own `remove_task` is
                // identity-gated and would then never land, wedging the chat
                // as 'running' until the reaper.
                let statement = if identity_guarded {
                    named_statement_from_sql_and_values(
                        sea_orm::DatabaseBackend::Postgres,
                        POSTGRES_QUERY_GENERATION_HEARTBEAT,
                        r#"
                        UPDATE chats
                        SET generation_heartbeat_at = now()
                        FROM (
                            SELECT unnest($1::uuid[]) AS chat_id,
                                   unnest($2::uuid[]) AS generation_id
                        ) active
                        WHERE chats.id = active.chat_id
                          AND chats.generation_state = 'running'
                          AND chats.active_generation_id = active.generation_id
                        "#,
                        [chat_ids.clone().into(), generation_ids.clone().into()],
                    )
                } else {
                    named_statement_from_sql_and_values(
                        sea_orm::DatabaseBackend::Postgres,
                        POSTGRES_QUERY_GENERATION_HEARTBEAT,
                        r#"
                        UPDATE chats
                        SET generation_heartbeat_at = now(),
                            active_generation_id = active.generation_id
                        FROM (
                            SELECT unnest($1::uuid[]) AS chat_id,
                                   unnest($2::uuid[]) AS generation_id
                        ) active
                        WHERE chats.id = active.chat_id
                          AND chats.generation_state = 'running'
                        "#,
                        [chat_ids.clone().into(), generation_ids.clone().into()],
                    )
                };
                if let Err(err) = db.execute_raw(statement).await {
                    tracing::warn!(error = %err, "Failed to heartbeat running generations");
                }

                if identity_guarded {
                    Self::abort_displaced_generations(
                        &db,
                        &tasks,
                        chat_ids.clone(),
                        generation_ids.clone(),
                    )
                    .await;
                }

                let shared_statement = named_statement_from_sql_and_values(
                    sea_orm::DatabaseBackend::Postgres,
                    POSTGRES_QUERY_GENERATION_HEARTBEAT,
                    r#"
                    UPDATE temp_chat_generations
                    SET heartbeat_at = now()
                    WHERE generation_id = ANY($1::uuid[]) AND state = 'running'
                    "#,
                    [generation_ids.clone().into()],
                );
                if let Err(err) = db.execute_raw(shared_statement).await {
                    tracing::warn!(error = %err, "Failed to heartbeat shared generations");
                }
            }

            let statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_REAP,
                r#"
                UPDATE chats
                SET generation_state = CASE WHEN EXISTS (
                    SELECT 1 FROM client_operation_attempts a
                    WHERE a.chat_id = chats.id AND a.generation_id = chats.active_generation_id AND a.state <> 'completed'
                ) THEN 'awaiting_approval' ELSE 'errored' END, generation_ended_at = now()
                WHERE generation_state = 'running'
                  AND generation_heartbeat_at < now() - make_interval(secs => $1::double precision)
                "#,
                [(config.stale_after_secs as f64).into()],
            );
            if let Err(err) = db.execute_raw(statement).await {
                tracing::warn!(error = %err, "Failed to reap stale generations");
            }

            let shared_reap_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_REAP,
                r#"
                UPDATE temp_chat_generations
                SET state = 'errored', ended_at = now()
                WHERE state = 'running'
                  AND heartbeat_at < now() - make_interval(secs => $1::double precision)
                "#,
                [(config.stale_after_secs as f64).into()],
            );
            if let Err(err) = db.execute_raw(shared_reap_statement).await {
                tracing::warn!(error = %err, "Failed to reap stale shared generations");
            }

            // Clear terminal rows once past the retention window, so the
            // partial index only ever covers currently relevant rows.
            let statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_CLEANUP,
                r#"
                UPDATE chats
                SET active_generation_id = NULL,
                    generation_state = NULL,
                    generation_started_at = NULL,
                    generation_heartbeat_at = NULL,
                    generation_ended_at = NULL
                WHERE generation_state IN ('completed', 'errored')
                  AND generation_ended_at < now() - make_interval(secs => $1::double precision)
                "#,
                [(config.terminal_retention_secs as f64).into()],
            );
            if let Err(err) = db.execute_raw(statement).await {
                tracing::warn!(error = %err, "Failed to clean up expired generation rows");
            }

            let shared_cleanup_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                POSTGRES_QUERY_GENERATION_SHARED_CLEANUP,
                r#"
                DELETE FROM temp_chat_generations
                WHERE state IN ('completed', 'errored')
                  AND ended_at < now() - make_interval(secs => $1::double precision)
                "#,
                [(config.terminal_retention_secs as f64).into()],
            );
            if let Err(err) = db.execute_raw(shared_cleanup_statement).await {
                tracing::warn!(error = %err, "Failed to clean up shared generation rows");
            }

            if executor_stream_cleanup.load(Ordering::Relaxed)
                && let Err(error) =
                    crate::services::client_operations::executor_stream::cleanup(&db).await
            {
                tracing::warn!(%error, "Failed to clean up executor stream rows");
            }

            if let Some(run_timeout_secs) = delegation_run_timeout_secs {
                // Two heartbeat intervals of grace keep the in-task timer
                // winning normally; the backstop only fires when it
                // demonstrably did not.
                let overdue_after_secs =
                    (run_timeout_secs + 2 * config.heartbeat_interval_secs) as f64;
                match Self::enqueue_overdue_delegated_run_aborts(&db, overdue_after_secs).await {
                    Ok(0) => {}
                    Ok(enqueued) => {
                        tracing::warn!(enqueued, "Aborted delegated runs past their deadline")
                    }
                    Err(err) => {
                        tracing::warn!(error = %err, "Failed to abort overdue delegated runs")
                    }
                }
            }
        }
    }

    /// Enqueue an abort for every delegated run whose generation is still live
    /// past its deadline — the backstop for a replica that is wedged rather
    /// than dead (a dead one stops heartbeating and is reaped above). The abort
    /// command is cooperative and idempotent, so runs owned by this process are
    /// not filtered out, and a pending unconsumed abort is simply not stacked
    /// onto. Returns the number of aborts enqueued.
    pub async fn enqueue_overdue_delegated_run_aborts(
        db: &DatabaseConnection,
        overdue_after_secs: f64,
    ) -> Result<u64, String> {
        let statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            POSTGRES_QUERY_DELEGATION_TIMEOUT_BACKSTOP,
            r#"
            -- An adopted run is no longer the dispatch's artifact: the
            -- owner's own turns in it get no deadline, same as any
            -- interactive chat.
            INSERT INTO temp_chat_generation_commands (generation_id, command_type)
            SELECT g.generation_id, 'abort'
            FROM temp_chat_generations g
            JOIN chats c ON c.id = g.chat_id
            WHERE g.state = 'running'
              AND (c.assistant_configuration #>> '{provenance,kind}') = 'delegation'
              AND (c.assistant_configuration #>> '{provenance,adopted_at}') IS NULL
              AND g.started_at < now() - make_interval(secs => $1::double precision)
              AND NOT EXISTS (
                  SELECT 1
                  FROM temp_chat_generation_commands pending
                  WHERE pending.generation_id = g.generation_id
                    AND pending.command_type = 'abort'
                    AND pending.consumed_at IS NULL
              )
            "#,
            [overdue_after_secs.into()],
        );
        let result = db
            .execute_raw(statement)
            .await
            .map_err(|err| err.to_string())?;
        Ok(result.rows_affected())
    }
}

pub enum ActiveGeneration {
    Local(Arc<StreamingTask>),
    Shared {
        generation_id: Uuid,
        message_id: Option<Uuid>,
    },
}

impl ActiveGeneration {
    pub fn message_id(&self) -> Option<Uuid> {
        match self {
            Self::Local(task) => Some(task.message_id()),
            Self::Shared { message_id, .. } => *message_id,
        }
    }
}

impl Default for BackgroundTaskManager {
    fn default() -> Self {
        Self::new(None, GenerationStatusConfig::default(), None)
    }
}

/// Removes a generation's task with an `Errored` outcome if its wrapper is
/// dropped without reaching the normal cleanup (i.e. it panicked), so the
/// maintenance loop cannot heartbeat the orphaned row forever.
pub struct TaskCleanupGuard {
    manager: BackgroundTaskManager,
    chat_id: Uuid,
    generation_id: Uuid,
    armed: bool,
}

impl TaskCleanupGuard {
    pub fn new(manager: BackgroundTaskManager, chat_id: Uuid, generation_id: Uuid) -> Self {
        Self {
            manager,
            chat_id,
            generation_id,
            armed: true,
        }
    }

    /// Call once the wrapper has handed cleanup to `remove_task` itself.
    pub fn disarm(&mut self) {
        self.armed = false;
    }
}

impl Drop for TaskCleanupGuard {
    fn drop(&mut self) {
        if !self.armed {
            return;
        }
        tracing::error!(
            chat_id = %self.chat_id,
            generation_id = %self.generation_id,
            "Generation wrapper dropped without cleanup (panic?); removing task as errored"
        );
        let manager = self.manager.clone();
        let chat_id = self.chat_id;
        let generation_id = self.generation_id;
        if let Ok(handle) = tokio::runtime::Handle::try_current() {
            handle.spawn(async move {
                manager
                    .remove_task(&chat_id, generation_id, TaskOutcome::Errored)
                    .await;
            });
        }
    }
}

/// What became of a client's request to park its call durably.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ClientToolPark {
    /// The loop that waits for the call parks it.
    Requested,
    /// Nothing waits for the call as an operation that can park; it stays as
    /// it is.
    NotParkable,
    /// The call's operation belongs to another executor binding.
    BindingMismatch,
}

/// A streaming task that manages event broadcasting and history
pub struct StreamingTask {
    /// Identity of this generation attempt, distinguishing it from other
    /// generations of the same chat in the map and the chats-row lease.
    pub generation_id: Uuid,
    pub speech_enabled: AtomicBool,
    /// The language spoken replies are prepared for, set together with `speech_enabled`.
    pub speech_language: std::sync::OnceLock<crate::services::speech::spoken::SpeechLanguage>,
    chat_id: Uuid,
    db: Option<DatabaseConnection>,
    /// The id of the assistant message being generated. Set to a placeholder at
    /// construction (the real id is only known once the generation task creates
    /// the message) and updated via `set_message_id`. Behind a lock so it can be
    /// corrected after the task is shared. Read via `message_id()`.
    message_id: std::sync::RwLock<Uuid>,
    /// Broadcast sender for live events
    event_tx: broadcast::Sender<StreamingEvent>,
    /// Storage for all events (for replay)
    event_history: Arc<RwLock<Vec<StreamingEvent>>>,
    /// Whether any `Error` event was sent; tracked separately because
    /// `event_history` stops recording at `MAX_EVENT_HISTORY`.
    saw_error: Arc<AtomicBool>,
    /// Whether the generation finalized with a pending tool approval as its
    /// last content part; set by the completion paths, consumed by
    /// `derive_outcome`.
    awaiting_approval: Arc<AtomicBool>,
    /// Whether this run refused one of its own tool calls because a per-task
    /// budget ran out. Set by the agentic loop, read when a delegated run's
    /// result envelope is built: a run that stopped at its budget finished
    /// with a partial but usable answer, which is a different thing from one
    /// that failed, and the refusal part itself is indistinguishable from any
    /// other refusal.
    tool_budget_exhausted: Arc<AtomicBool>,
    /// Whether the generation is complete
    completed: Arc<AtomicBool>,
    completed_notify: Notify,
    /// Whether cancellation was requested by the user
    abort_requested: Arc<AtomicBool>,
    /// Notifies waiters when an abort is requested
    abort_notify: Arc<Notify>,
    /// Senders for in-flight client-executed tool calls, keyed by tool_call_id.
    /// The agentic loop registers an entry and awaits its receiver while the
    /// client executes the tool; the result endpoint delivers into it. Lives in
    /// memory only — a backend restart drops parked turns (returning client
    /// tools must be read/idempotent).
    pending_client_tools: Arc<RwLock<HashMap<String, oneshot::Sender<ClientToolOutcome>>>>,
    client_operations:
        RwLock<HashMap<String, crate::services::client_operations::OperationRequest>>,
    /// Calls whose client asked to park them as their durable operation now
    /// instead of being waited for inline, and the loop's wake-up for them.
    client_tool_parks: RwLock<std::collections::HashSet<String>>,
    client_tool_park_notify: Notify,
    original_transport_id: Uuid,
    original_transport_connected: AtomicBool,
    shared_transport: AtomicBool,
    shared_transport_ready: Arc<Notify>,
    /// Calls handed to an executor stream, with the binding they were sent to.
    executor_calls: RwLock<HashMap<String, crate::services::client_operations::ExecutorBinding>>,
    /// Resumed streams of this chat on this replica.
    local_streams: Arc<AtomicUsize>,
}

impl std::fmt::Debug for StreamingTask {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("StreamingTask")
            .field("message_id", &self.message_id())
            .field("subscriber_count", &self.event_tx.receiver_count())
            .field("completed", &self.completed.load(Ordering::SeqCst))
            .field(
                "abort_requested",
                &self.abort_requested.load(Ordering::SeqCst),
            )
            .finish()
    }
}

impl StreamingTask {
    /// Create a new streaming task
    fn new(message_id: Uuid, generation_id: Uuid) -> Self {
        // Create a broadcast channel with capacity for 1000 events
        let (event_tx, _) = broadcast::channel(1000);

        Self {
            generation_id,
            speech_enabled: AtomicBool::new(false),
            speech_language: std::sync::OnceLock::new(),
            chat_id: Uuid::nil(),
            db: None,
            message_id: std::sync::RwLock::new(message_id),
            event_tx,
            event_history: Arc::new(RwLock::new(Vec::new())),
            saw_error: Arc::new(AtomicBool::new(false)),
            awaiting_approval: Arc::new(AtomicBool::new(false)),
            tool_budget_exhausted: Arc::new(AtomicBool::new(false)),
            completed: Arc::new(AtomicBool::new(false)),
            completed_notify: Notify::new(),
            abort_requested: Arc::new(AtomicBool::new(false)),
            abort_notify: Arc::new(Notify::new()),
            pending_client_tools: Arc::new(RwLock::new(HashMap::new())),
            client_operations: RwLock::new(HashMap::new()),
            client_tool_parks: RwLock::new(std::collections::HashSet::new()),
            client_tool_park_notify: Notify::new(),
            original_transport_id: Uuid::new_v4(),
            original_transport_connected: AtomicBool::new(false),
            shared_transport: AtomicBool::new(false),
            shared_transport_ready: Arc::new(Notify::new()),
            executor_calls: RwLock::new(HashMap::new()),
            local_streams: Arc::new(AtomicUsize::new(0)),
        }
    }

    fn with_shared_state(mut self, db: Option<DatabaseConnection>, chat_id: Uuid) -> Self {
        self.db = db;
        self.chat_id = chat_id;
        self
    }

    /// The id of the assistant message this task is generating.
    pub fn message_id(&self) -> Uuid {
        *self.message_id.read().expect("message_id lock poisoned")
    }

    /// Record the real assistant message id once the generation task has created
    /// it. Client-tool results are routed to a task by this id, so it must match
    /// the id the client received in the `client_tool_call` event.
    pub fn set_message_id(&self, message_id: Uuid) {
        *self.message_id.write().expect("message_id lock poisoned") = message_id;
    }

    /// Subscribe to live events from this task
    pub fn subscribe(&self) -> broadcast::Receiver<StreamingEvent> {
        self.event_tx.subscribe()
    }

    /// Send an event to all subscribers and store it in history
    pub async fn send_event(&self, event: StreamingEvent) -> Result<(), String> {
        tracing::debug!("sending event to StreamingTask");
        if matches!(event, StreamingEvent::Error { .. }) {
            self.saw_error.store(true, Ordering::SeqCst);
        }
        // First, add to history
        let mut history =
            crate::latency::stage("generation.history_lock_wait", self.event_history.write()).await;
        let hold_timer = crate::latency::StageTimer::new("generation.history_lock_hold");

        // Check if we've exceeded the maximum event history
        if history.len() >= MAX_EVENT_HISTORY {
            tracing::warn!(
                "Event history for message {} has reached maximum size of {}",
                self.message_id(),
                MAX_EVENT_HISTORY
            );
            // Don't add more events to history, but still broadcast
        } else {
            history.push(event.clone());
        }
        drop(history); // Release lock before broadcasting
        drop(hold_timer);

        // Then broadcast to live subscribers
        // If there are no subscribers, this will just drop the event
        let _ = self.event_tx.send(event.clone());

        crate::latency::stage(
            "generation.shared_event_persistence",
            self.persist_shared_event(&event),
        )
        .await;

        Ok(())
    }

    async fn persist_shared_event(&self, event: &StreamingEvent) {
        let Some(db) = &self.db else {
            return;
        };
        let payload = match serde_json::to_value(event) {
            Ok(payload) => payload,
            Err(err) => {
                tracing::warn!(generation_id = %self.generation_id, error = %err, "Failed to serialize shared generation event");
                return;
            }
        };
        let event_statement = named_statement_from_sql_and_values(
            sea_orm::DatabaseBackend::Postgres,
            crate::metrics_constants::POSTGRES_QUERY_GENERATION_SHARED_EVENT,
            "INSERT INTO temp_chat_generation_events (generation_id, event) VALUES ($1, $2)",
            [self.generation_id.into(), payload.into()],
        );
        if let Err(err) = db.execute_raw(event_statement).await {
            tracing::warn!(generation_id = %self.generation_id, error = %err, "Failed to persist shared generation event");
        }

        if let StreamingEvent::AssistantMessageStarted { message_id } = event {
            let message_statement = named_statement_from_sql_and_values(
                sea_orm::DatabaseBackend::Postgres,
                crate::metrics_constants::POSTGRES_QUERY_GENERATION_SHARED_EVENT,
                "UPDATE temp_chat_generations SET message_id = $1 WHERE generation_id = $2",
                [(*message_id).into(), self.generation_id.into()],
            );
            if let Err(err) = db.execute_raw(message_statement).await {
                tracing::warn!(chat_id = %self.chat_id, error = %err, "Failed to persist shared generation message id");
            }
        }
    }

    /// Get a copy of all events sent so far
    pub async fn get_event_history(&self) -> Vec<StreamingEvent> {
        let history = self.event_history.read().await;
        history.clone()
    }

    /// Record that the generation finalized on a pending tool approval, so
    /// its outcome parks the chat instead of completing it.
    /// Record that this run refused a tool call on a per-task budget.
    pub fn mark_tool_budget_exhausted(&self) {
        self.tool_budget_exhausted.store(true, Ordering::SeqCst);
    }

    /// Whether this run ever refused a tool call on a per-task budget.
    pub fn tool_budget_exhausted(&self) -> bool {
        self.tool_budget_exhausted.load(Ordering::SeqCst)
    }

    pub fn mark_awaiting_approval(&self) {
        self.awaiting_approval.store(true, Ordering::SeqCst);
    }

    /// Whether this run already has its outcome short of completing: it
    /// stopped on an approval card or reported an error, and is only finishing.
    pub fn parked_or_failed(&self) -> bool {
        self.awaiting_approval.load(Ordering::SeqCst) || self.saw_error.load(Ordering::SeqCst)
    }

    /// Derive the terminal outcome of this task. An abort is a user-initiated
    /// stop and deliberately counts as `Completed`; an error outranks a
    /// pending approval.
    pub fn derive_outcome(&self, generation_failed: bool) -> TaskOutcome {
        if generation_failed || self.saw_error.load(Ordering::SeqCst) {
            TaskOutcome::Errored
        } else if self.awaiting_approval.load(Ordering::SeqCst) {
            TaskOutcome::AwaitingApproval
        } else {
            TaskOutcome::Completed
        }
    }

    /// Mark the task as completed
    pub fn mark_completed(&self) {
        self.completed.store(true, Ordering::SeqCst);
        self.completed_notify.notify_waiters();
    }

    /// Wait until the task is marked completed, which every path does only
    /// after the final content is stored.
    pub async fn wait_for_completion(&self) {
        // Registered before the check, as in `wait_for_abort`.
        let notified = self.completed_notify.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        if self.is_completed() {
            return;
        }
        notified.await;
    }

    /// Check if the task is completed
    pub fn is_completed(&self) -> bool {
        self.completed.load(Ordering::SeqCst)
    }

    /// Request cancellation of the active generation.
    pub fn request_abort(&self) {
        self.abort_requested.store(true, Ordering::SeqCst);
        self.abort_notify.notify_waiters();
    }

    /// Check whether cancellation was requested.
    pub fn is_abort_requested(&self) -> bool {
        self.abort_requested.load(Ordering::SeqCst)
    }

    /// Wait until cancellation has been requested.
    pub async fn wait_for_abort(&self) {
        // Register as a waiter BEFORE re-checking the flag. `request_abort` uses
        // `notify_waiters()`, which stores no permit, so an abort requested in
        // the gap between the check and the await would otherwise be lost.
        // `Notified::enable()` registers interest immediately, closing that
        // window — load-bearing for a long client-tool park, which (unlike the
        // streaming loop) does not re-poll `wait_for_abort` frequently.
        let notified = self.abort_notify.notified();
        tokio::pin!(notified);
        notified.as_mut().enable();
        if self.is_abort_requested() {
            return;
        }
        notified.await;
    }

    /// Register interest in a client-executed tool's result, returning a
    /// receiver the agentic loop awaits while the client runs the tool. The
    /// matching sender is stored in `pending_client_tools` keyed by
    /// `tool_call_id` and consumed once by `deliver_client_tool_result`.
    pub async fn register_client_tool_call(
        &self,
        tool_call_id: String,
    ) -> oneshot::Receiver<ClientToolOutcome> {
        let (tx, rx) = oneshot::channel();
        self.pending_client_tools
            .write()
            .await
            .insert(tool_call_id, tx);
        rx
    }

    /// Deliver a client tool's result to the waiting loop. The pending entry is
    /// removed first (deliver-once), so duplicate or late POSTs are benign
    /// no-ops. The guard is dropped BEFORE the (synchronous) send so the result
    /// endpoint never holds the lock across delivery.
    pub async fn deliver_client_tool_result(
        &self,
        tool_call_id: &str,
        outcome: ClientToolOutcome,
    ) -> ClientToolDelivery {
        let sender = self.pending_client_tools.write().await.remove(tool_call_id);
        match sender {
            // Receiver dropped => the loop already gave up (timeout/abort); the
            // late result is harmless to discard.
            Some(sender) => match sender.send(outcome) {
                Ok(()) => ClientToolDelivery::Delivered,
                Err(_) => ClientToolDelivery::Unknown,
            },
            None => ClientToolDelivery::Unknown,
        }
    }

    /// Whether this task's loop still waits for this call's result.
    pub async fn awaits_client_tool_result(&self, tool_call_id: &str) -> bool {
        self.pending_client_tools
            .read()
            .await
            .contains_key(tool_call_id)
    }

    /// Drop any pending entry for a client tool call (on timeout/abort) so a
    /// late client result cannot be delivered to a finished or replaced turn.
    pub async fn remove_pending_client_tool(&self, tool_call_id: &str) {
        self.pending_client_tools.write().await.remove(tool_call_id);
    }

    pub fn client_stream_guard(self: &Arc<Self>) -> ClientStreamGuard {
        self.original_transport_connected
            .store(true, Ordering::Release);
        ClientStreamGuard::new(
            self.db.clone(),
            self.generation_id,
            self.original_transport_id,
            Some(Arc::downgrade(self)),
        )
    }

    pub async fn client_transport_connected(&self) -> bool {
        if self.shared_transport.load(Ordering::Acquire)
            && let Some(db) = &self.db
        {
            return match crate::services::client_operations::transport::owner(
                db,
                self.generation_id,
            )
            .await
            {
                Ok(owner) => matches!(owner, Some(Some(_))),
                Err(error) => {
                    tracing::warn!(%error, "Cannot determine client transport connectivity");
                    true
                }
            };
        }
        self.original_transport_connected.load(Ordering::Acquire)
    }

    pub async fn wait_for_client_disconnect(&self) {
        while self.client_transport_connected().await {
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
    }

    pub async fn wait_for_client_transport_loss(&self) {
        let mut disconnected_since = None;
        loop {
            if self.client_transport_connected().await {
                disconnected_since = None;
            } else if disconnected_since
                .get_or_insert_with(tokio::time::Instant::now)
                .elapsed()
                >= LIVE_SUBMISSION_RECONNECT_GRACE
            {
                return;
            }
            // A running submission can still POST its result while SSE reconnects.
            tokio::time::sleep(CLIENT_TRANSPORT_POLL_INTERVAL).await;
        }
    }

    pub fn uses_shared_client_transport(&self) -> bool {
        self.shared_transport.load(Ordering::Acquire)
    }

    pub async fn original_transport_can_execute(&self) -> bool {
        if !self.shared_transport.load(Ordering::Acquire) {
            return true;
        }
        match &self.db {
            Some(db) => matches!(
                crate::services::client_operations::transport::owner(db, self.generation_id).await,
                Ok(Some(Some(owner))) if owner == self.original_transport_id
            ),
            None => self.original_transport_connected.load(Ordering::Acquire),
        }
    }

    pub async fn initialize_client_transport(
        &self,
        binding: &crate::services::client_operations::ExecutorBinding,
        operation_id: &str,
    ) -> Result<(), eyre::Report> {
        if self.shared_transport.load(Ordering::Acquire) {
            return Ok(());
        }
        if let Some(db) = &self.db {
            crate::services::client_operations::transport::initialize(
                db,
                self.chat_id,
                self.generation_id,
                binding,
                operation_id,
                self.original_transport_connected
                    .load(Ordering::Acquire)
                    .then_some(self.original_transport_id),
            )
            .await?;
        }
        self.shared_transport.store(true, Ordering::Release);
        self.shared_transport_ready.notify_one();
        // A disconnect can race initialization before there was a row to release.
        if !self.original_transport_connected.load(Ordering::Acquire)
            && let Some(db) = &self.db
        {
            crate::services::client_operations::transport::release(
                db,
                self.generation_id,
                self.original_transport_id,
            )
            .await?;
        }
        Ok(())
    }

    pub async fn register_client_operation(
        &self,
        request: crate::services::client_operations::OperationRequest,
    ) -> Result<(), eyre::Report> {
        if request.consent == crate::services::client_operations::ConsentPolicy::None {
            self.initialize_client_transport(&request.binding, &request.operation_id)
                .await?;
        }
        self.client_operations
            .write()
            .await
            .insert(request.tool_call_id.clone(), request);
        Ok(())
    }

    pub async fn client_operation(
        &self,
        call_id: &str,
    ) -> Option<crate::services::client_operations::OperationRequest> {
        self.client_operations.read().await.get(call_id).cloned()
    }

    /// Asks the loop that waits for `call_id` to park the call as its durable
    /// operation now, as when its execution window ends. Only a call of the
    /// user's own turn with a `consent: none` operation parks this way, and
    /// only at the request of the binding the operation was registered for.
    pub async fn request_client_tool_park(
        &self,
        call_id: &str,
        executor: Option<&crate::services::client_operations::ExecutorBinding>,
    ) -> ClientToolPark {
        let Some(operation) = self.client_operation(call_id).await else {
            return ClientToolPark::NotParkable;
        };
        if operation.lineage.is_some()
            || operation.consent != crate::services::client_operations::ConsentPolicy::None
        {
            return ClientToolPark::NotParkable;
        }
        if executor != Some(&operation.binding) {
            return ClientToolPark::BindingMismatch;
        }
        if !self.pending_client_tools.read().await.contains_key(call_id) {
            return ClientToolPark::NotParkable;
        }
        self.client_tool_parks
            .write()
            .await
            .insert(call_id.to_string());
        self.client_tool_park_notify.notify_waiters();
        ClientToolPark::Requested
    }

    /// Returns once the client asked to park `call_id`.
    pub async fn wait_for_client_tool_park(&self, call_id: &str) {
        loop {
            // Registered before the check, as in `wait_for_abort`:
            // `notify_waiters` stores no permit.
            let notified = self.client_tool_park_notify.notified();
            tokio::pin!(notified);
            notified.as_mut().enable();
            if self.client_tool_parks.read().await.contains(call_id) {
                return;
            }
            notified.await;
        }
    }

    pub async fn register_executor_call(
        &self,
        call_id: String,
        binding: crate::services::client_operations::ExecutorBinding,
    ) {
        self.executor_calls.write().await.insert(call_id, binding);
    }

    pub async fn executor_call(
        &self,
        call_id: &str,
    ) -> Option<crate::services::client_operations::ExecutorBinding> {
        self.executor_calls.read().await.get(call_id).cloned()
    }

    pub async fn remove_executor_call(&self, call_id: &str) {
        self.executor_calls.write().await.remove(call_id);
    }

    /// Counts a resumed stream of this chat on this replica while held.
    pub fn local_stream_guard(&self) -> LocalStreamGuard {
        self.local_streams.fetch_add(1, Ordering::AcqRel);
        LocalStreamGuard(Arc::clone(&self.local_streams))
    }

    /// Whether a stream of this chat can take a live call. A resumed stream on
    /// another replica is visible only through a shared transport row.
    pub async fn client_stream_attached(&self) -> bool {
        self.local_streams.load(Ordering::Acquire) > 0 || self.client_transport_connected().await
    }

    /// Get the number of active subscribers
    pub fn subscriber_count(&self) -> usize {
        self.event_tx.receiver_count()
    }
}

fn is_false(value: &bool) -> bool {
    !value
}

/// Events that can be streamed during message generation
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(tag = "message_type", rename_all = "snake_case")]
#[allow(clippy::large_enum_variant)]
pub enum StreamingEvent {
    AudioDelta {
        message_id: Uuid,
        sequence: u64,
        audio: String,
        sample_rate: u32,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        text: Option<String>,
    },
    AudioError {
        message_id: Uuid,
    },
    /// New text of a reply's spoken part, for the voice.
    #[serde(rename = "spoken_delta")]
    SpokenDelta {
        message_id: Uuid,
        content_index: usize,
        new_text: String,
    },
    /// A spoken part is complete; the written answer may still be streaming.
    #[serde(rename = "spoken_end")]
    SpokenEnd {
        message_id: Uuid,
    },
    /// A new chat was created
    #[serde(rename = "chat_created")]
    ChatCreated {
        chat_id: Uuid,
    },
    /// User message was saved
    #[serde(rename = "user_message_saved")]
    UserMessageSaved {
        message_id: Uuid,
        message: ChatMessage,
    },
    /// Assistant message generation started
    #[serde(rename = "assistant_message_started")]
    AssistantMessageStarted {
        message_id: Uuid,
    },
    /// A text delta was generated
    #[serde(rename = "text_delta")]
    TextDelta {
        message_id: Uuid,
        content_index: usize,
        new_text: String,
    },
    /// A reasoning delta was generated
    #[serde(rename = "reasoning_delta")]
    ReasoningDelta {
        message_id: Uuid,
        content_index: usize,
        new_text: String,
    },
    /// A tool call was proposed by the LLM
    #[serde(rename = "tool_call_proposed")]
    ToolCallProposed {
        message_id: Uuid,
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        input: Option<JsonValue>,
    },
    /// A tool call status update
    #[serde(rename = "tool_call_update")]
    ToolCallUpdate {
        message_id: Uuid,
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        display: Option<crate::models::message::ToolDisplayMetadata>,
        #[serde(skip_serializing_if = "Option::is_none")]
        input: Option<JsonValue>,
        status: ToolCallStatus,
        #[serde(skip_serializing_if = "Option::is_none")]
        progress_message: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        progress: Option<f64>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        total: Option<f64>,
        #[serde(skip_serializing_if = "Option::is_none")]
        output: Option<JsonValue>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::models::message::readable_or_none"
        )]
        result_details: Option<crate::models::message::ToolResultDetails>,
        #[serde(
            default,
            skip_serializing_if = "Option::is_none",
            deserialize_with = "crate::models::message::readable_or_none"
        )]
        allowed_by: Option<crate::models::message::ToolAllowedBy>,
    },
    /// The model called a facet `client_tool`: the loop is now SUSPENDED
    /// awaiting the client to execute it and POST the result back. Distinct
    /// from `tool_call_proposed` (which fires for every proposed tool call):
    /// this signals the client to execute and that the turn is parked.
    #[serde(rename = "client_tool_call")]
    ClientToolCall {
        message_id: Uuid,
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        #[serde(skip_serializing_if = "Option::is_none")]
        input: Option<JsonValue>,
        // Kept in the shared log so a superseded stream cannot mistake an old
        // owned call for a legacy call after its ownership row is replaced.
        #[serde(default, skip_serializing_if = "is_false")]
        requires_transport: bool,
    },
    /// An MCP server asked the person to open a page while one of its tools
    /// runs (URL elicitation). For the person only; never the model's.
    #[serde(rename = "mcp_elicitation")]
    McpElicitation(crate::services::mcp_elicitation::MessageSubmitStreamingResponseMcpElicitation),
    /// Assistant message was completed
    #[serde(rename = "assistant_message_completed")]
    AssistantMessageCompleted {
        message_id: Uuid,
        content: Vec<ContentPart>,
        message: ChatMessage,
    },
    /// An error occurred during message generation
    #[serde(rename = "error")]
    Error {
        #[serde(skip_serializing_if = "Option::is_none")]
        error: Option<JsonValue>,
    },
    /// Stream has ended
    #[serde(rename = "stream_end")]
    StreamEnd,
}

/// Status of a tool call
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ToolCallStatus {
    Preparing,
    InProgress,
    Success,
    Error,
}

pub struct LocalStreamGuard(Arc<AtomicUsize>);

impl Drop for LocalStreamGuard {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

/// The lease belongs to a response body, never to the worker or its event log.
pub struct ClientStreamGuard {
    db: Option<DatabaseConnection>,
    generation_id: Uuid,
    transport_id: Uuid,
    original: Option<std::sync::Weak<StreamingTask>>,
    owned: Arc<AtomicBool>,
    heartbeat: Option<JoinHandle<()>>,
    local_stream: Option<LocalStreamGuard>,
}

struct ClientTransportClaim {
    chat_id: Uuid,
    /// The client's bindings, its `X-Erato-Executor` first. The transport row
    /// names one of them, whichever served the turn's first durable tool.
    bindings: Vec<crate::services::client_operations::ExecutorBinding>,
    registered: Vec<String>,
}

impl ClientTransportClaim {
    async fn acquire(
        &self,
        db: &DatabaseConnection,
        generation_id: Uuid,
        transport_id: Uuid,
    ) -> Result<bool, eyre::Report> {
        let mut failure = None;
        for binding in &self.bindings {
            match crate::services::client_operations::transport::acquire(
                db,
                self.chat_id,
                generation_id,
                binding,
                &self.registered,
                transport_id,
            )
            .await
            {
                Ok(true) => return Ok(true),
                Ok(false) => {}
                Err(error) => failure = Some(error),
            }
        }
        failure.map_or(Ok(false), Err)
    }
}

impl ClientStreamGuard {
    pub fn new(
        db: Option<DatabaseConnection>,
        generation_id: Uuid,
        transport_id: Uuid,
        original: Option<std::sync::Weak<StreamingTask>>,
    ) -> Self {
        let mut guard = Self {
            db,
            generation_id,
            transport_id,
            original,
            owned: Arc::new(AtomicBool::new(false)),
            heartbeat: None,
            local_stream: None,
        };
        guard.start_heartbeat(None);
        guard
    }

    pub fn with_local_stream(mut self, task: &StreamingTask) -> Self {
        self.local_stream = Some(task.local_stream_guard());
        self
    }

    pub async fn resume(
        db: Option<DatabaseConnection>,
        chat_id: Uuid,
        generation_id: Uuid,
        bindings: Vec<crate::services::client_operations::ExecutorBinding>,
        registered: Vec<String>,
    ) -> Self {
        let bindings: Vec<_> = bindings
            .into_iter()
            .filter(|binding| binding.validate())
            .collect();
        let claim =
            (!bindings.is_empty() && !registered.is_empty()).then_some(ClientTransportClaim {
                chat_id,
                bindings,
                registered,
            });
        let mut guard = Self::new(
            db.filter(|_| claim.is_some()),
            generation_id,
            Uuid::new_v4(),
            None,
        );
        if let (Some(db), Some(claim)) = (&guard.db, &claim) {
            match claim.acquire(db, generation_id, guard.transport_id).await {
                Ok(owned) => guard.owned.store(owned, Ordering::Release),
                Err(error) => {
                    tracing::warn!(%error, "Client transport acquisition failed; will retry")
                }
            }
        }
        guard.start_heartbeat(claim);
        guard
    }

    fn start_heartbeat(&mut self, claim: Option<ClientTransportClaim>) {
        let Some(db) = self.db.clone() else {
            return;
        };
        if self.original.is_none() && claim.is_none() {
            return;
        }
        let original = self.original.clone();
        let owned = self.owned.clone();
        let generation_id = self.generation_id;
        let transport_id = self.transport_id;
        self.heartbeat = Some(tokio::spawn(async move {
            let readiness = original
                .as_ref()
                .and_then(|task| task.upgrade())
                .map(|task| {
                    (
                        task.shared_transport.load(Ordering::Acquire),
                        task.shared_transport_ready.clone(),
                    )
                });
            if let Some((ready, notification)) = readiness {
                // Ordinary chats never arm a lease timer.
                if !ready {
                    notification.notified().await;
                }
                owned.store(true, Ordering::Release);
            }
            loop {
                let interval = if owned.load(Ordering::Acquire) {
                    crate::services::client_operations::transport::HEARTBEAT
                } else {
                    CLIENT_TRANSPORT_POLL_INTERVAL
                };
                tokio::time::sleep(interval).await;
                if original
                    .as_ref()
                    .is_some_and(|task| task.upgrade().is_none_or(|task| task.is_completed()))
                {
                    break;
                }
                if owned.load(Ordering::Acquire) {
                    match crate::services::client_operations::transport::renew(
                        &db,
                        generation_id,
                        transport_id,
                    )
                    .await
                    {
                        Ok(renewed) => owned.store(renewed, Ordering::Release),
                        Err(error) => tracing::warn!(%error, "Client transport heartbeat failed"),
                    }
                }
                if !owned.load(Ordering::Acquire)
                    && let Some(claim) = &claim
                {
                    match claim.acquire(&db, generation_id, transport_id).await {
                        Ok(acquired) => owned.store(acquired, Ordering::Release),
                        Err(error) => {
                            tracing::warn!(%error, "Client transport acquisition failed; will retry")
                        }
                    }
                }
            }
        }));
    }

    pub async fn allows_client_call(&self, requires_transport: bool) -> bool {
        if !requires_transport {
            return true;
        }
        match &self.db {
            Some(db) => matches!(
                crate::services::client_operations::transport::owner(db, self.generation_id).await,
                Ok(Some(Some(owner))) if owner == self.transport_id
            ),
            None => false,
        }
    }
}

impl Drop for ClientStreamGuard {
    fn drop(&mut self) {
        if let Some(heartbeat) = &self.heartbeat {
            heartbeat.abort();
        }
        if let Some(task) = self.original.as_ref().and_then(|task| task.upgrade()) {
            task.original_transport_connected
                .store(false, Ordering::Release);
            if !task.shared_transport.load(Ordering::Acquire) {
                return;
            }
        } else if !self.owned.load(Ordering::Acquire) {
            return;
        }
        if let Some(db) = self.db.clone() {
            let generation_id = self.generation_id;
            let transport_id = self.transport_id;
            tokio::spawn(async move {
                if let Err(error) = crate::services::client_operations::transport::release(
                    &db,
                    generation_id,
                    transport_id,
                )
                .await
                {
                    tracing::warn!(%error, "Client transport release failed");
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Shared events are read back by every node; one with result details this
    /// version cannot read must still replay.
    #[test]
    fn a_shared_tool_update_with_unreadable_result_details_still_reads() {
        let event = |details: JsonValue| {
            serde_json::from_value::<StreamingEvent>(serde_json::json!({
                "message_type": "tool_call_update", "message_id": Uuid::nil(),
                "content_index": 0, "tool_call_id": "call-1", "tool_name": "create_row",
                "status": "success", "output": "Created.", "result_details": details,
            }))
            .expect("the event stays readable")
        };
        for details in [
            serde_json::json!(5),
            serde_json::json!({"links": [{"uri": "https://records.example.test/"}]}),
        ] {
            let StreamingEvent::ToolCallUpdate {
                result_details,
                output,
                ..
            } = event(details)
            else {
                panic!("expected a tool update");
            };
            assert_eq!(
                (result_details, output),
                (None, Some(serde_json::json!("Created.")))
            );
        }
    }

    #[test]
    fn a_shared_tool_update_with_an_unreadable_decision_note_still_reads() {
        let allowed_by = |note: JsonValue| {
            let event = serde_json::from_value::<StreamingEvent>(serde_json::json!({
                "message_type": "tool_call_update", "message_id": Uuid::nil(),
                "content_index": 0, "tool_call_id": "call-1", "tool_name": "create_row",
                "status": "in_progress", "progress_message": "Writing", "allowed_by": note,
                "display": {"title": "Create row", "description_truncated": false,
                            "read_only": note},
            }))
            .expect("the event stays readable");
            let StreamingEvent::ToolCallUpdate {
                allowed_by,
                display,
                progress_message,
                ..
            } = event
            else {
                panic!("expected a tool update");
            };
            assert_eq!(progress_message.as_deref(), Some("Writing"));
            assert!(!display.unwrap().read_only);
            allowed_by
        };
        for note in [
            serde_json::json!(1),
            serde_json::json!({"policy": true}),
            serde_json::json!(null),
        ] {
            assert_eq!(allowed_by(note.clone()), None, "{note}");
        }
        assert_eq!(
            allowed_by(serde_json::json!("granted_by_a_later_release")),
            Some(crate::models::message::ToolAllowedBy::Other)
        );
        assert_eq!(
            allowed_by(serde_json::json!("policy")),
            Some(crate::models::message::ToolAllowedBy::Policy)
        );
    }

    #[tokio::test]
    async fn transport_lookup_error_does_not_signal_disconnect() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4())
            .with_shared_state(Some(DatabaseConnection::default()), Uuid::new_v4());
        task.shared_transport.store(true, Ordering::Release);
        assert!(
            tokio::time::timeout(
                Duration::from_millis(200),
                task.wait_for_client_disconnect(),
            )
            .await
            .is_err()
        );
        task.shared_transport.store(false, Ordering::Release);
        tokio::time::timeout(
            Duration::from_millis(200),
            task.wait_for_client_disconnect(),
        )
        .await
        .unwrap();
    }

    #[tokio::test]
    async fn test_task_creation_and_subscription() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let message_id = Uuid::new_v4();

        let (_receiver, task) = manager.start_task(chat_id, message_id).await;

        assert_eq!(task.message_id(), message_id);
        assert!(!task.is_completed());
        assert_eq!(task.subscriber_count(), 1); // One receiver created
        assert!(!task.is_abort_requested());
    }

    #[tokio::test]
    async fn test_event_storage_and_replay() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let message_id = Uuid::new_v4();

        let (_receiver, task) = manager.start_task(chat_id, message_id).await;

        // Send some events
        task.send_event(StreamingEvent::AssistantMessageStarted { message_id })
            .await
            .unwrap();
        task.send_event(StreamingEvent::TextDelta {
            message_id,
            content_index: 0,
            new_text: "Hello".to_string(),
        })
        .await
        .unwrap();

        // Check history
        let history = task.get_event_history().await;
        assert_eq!(history.len(), 2);
    }

    #[tokio::test]
    async fn test_task_completion() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let message_id = Uuid::new_v4();

        let (_receiver, task) = manager.start_task(chat_id, message_id).await;

        assert!(!task.is_completed());
        task.mark_completed();
        assert!(task.is_completed());
    }

    #[tokio::test]
    async fn test_task_replacement() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let message_id_1 = Uuid::new_v4();
        let message_id_2 = Uuid::new_v4();

        let (_receiver1, task1) = manager.start_task(chat_id, message_id_1).await;
        let (_receiver2, task2) = manager.start_task(chat_id, message_id_2).await;

        // Task 2 should have replaced task 1
        assert_ne!(task1.message_id(), task2.message_id());

        // Getting the task should return task 2
        let retrieved = manager.get_task(&chat_id).await.unwrap();
        assert_eq!(retrieved.message_id(), message_id_2);
    }

    #[tokio::test]
    async fn test_automatic_cleanup() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let message_id = Uuid::new_v4();

        let generation_id = {
            let (_receiver, task) = manager.start_task(chat_id, message_id).await;
            // Task exists here
            assert!(manager.get_task(&chat_id).await.is_some());
            task.generation_id
        };

        // After dropping receiver and task, the Arc should still be in the manager
        assert!(manager.get_task(&chat_id).await.is_some());

        // Remove the task manually
        manager
            .remove_task(&chat_id, generation_id, TaskOutcome::Completed)
            .await;
        assert!(manager.get_task(&chat_id).await.is_none());
    }

    #[tokio::test]
    async fn remove_task_is_gated_on_generation_identity() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();

        let (_receiver1, task1) = manager.start_task(chat_id, Uuid::new_v4()).await;
        let (_receiver2, task2) = manager.start_task(chat_id, Uuid::new_v4()).await;

        // A stale wrapper removing with the replaced generation's id must not
        // evict the replacement task.
        manager
            .remove_task(&chat_id, task1.generation_id, TaskOutcome::Errored)
            .await;
        let retrieved = manager
            .get_task(&chat_id)
            .await
            .expect("replacement task should survive a stale removal");
        assert_eq!(retrieved.generation_id, task2.generation_id);

        // Removing with the current generation's id evicts it.
        manager
            .remove_task(&chat_id, task2.generation_id, TaskOutcome::Completed)
            .await;
        assert!(manager.get_task(&chat_id).await.is_none());
    }

    #[tokio::test]
    async fn derive_outcome_maps_wrapper_error_to_errored() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        assert_eq!(task.derive_outcome(true), TaskOutcome::Errored);
    }

    #[tokio::test]
    async fn derive_outcome_maps_error_event_to_errored() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        task.send_event(StreamingEvent::Error { error: None })
            .await
            .unwrap();
        assert_eq!(task.derive_outcome(false), TaskOutcome::Errored);
    }

    #[tokio::test]
    async fn derive_outcome_maps_clean_finish_to_completed() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        task.send_event(StreamingEvent::TextDelta {
            message_id: Uuid::new_v4(),
            content_index: 0,
            new_text: "Hello".to_string(),
        })
        .await
        .unwrap();
        assert_eq!(task.derive_outcome(false), TaskOutcome::Completed);
    }

    #[tokio::test]
    async fn derive_outcome_maps_abort_to_completed() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        task.request_abort();
        assert_eq!(task.derive_outcome(false), TaskOutcome::Completed);
    }

    #[tokio::test]
    async fn test_task_abort_request() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let message_id = Uuid::new_v4();

        let (_receiver, task) = manager.start_task(chat_id, message_id).await;
        assert!(!task.is_abort_requested());

        task.request_abort();

        assert!(task.is_abort_requested());
    }

    #[tokio::test]
    async fn request_abort_all_reaches_every_registered_task() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let (_receiver1, task1) = manager.start_task(Uuid::new_v4(), Uuid::new_v4()).await;
        let (_receiver2, task2) = manager.start_task(Uuid::new_v4(), Uuid::new_v4()).await;

        let waiter1 = tokio::spawn({
            let task = Arc::clone(&task1);
            async move { task.wait_for_abort().await }
        });
        let waiter2 = tokio::spawn({
            let task = Arc::clone(&task2);
            async move { task.wait_for_abort().await }
        });

        manager.request_abort_all().await;

        tokio::time::timeout(Duration::from_secs(1), waiter1)
            .await
            .expect("first waiter should observe the abort")
            .unwrap();
        tokio::time::timeout(Duration::from_secs(1), waiter2)
            .await
            .expect("second waiter should observe the abort")
            .unwrap();
        assert!(task1.is_abort_requested());
        assert!(task2.is_abort_requested());
    }

    #[tokio::test]
    async fn drain_completes_once_tasks_clean_up_on_abort() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        assert!(manager.drain(Duration::ZERO).await);

        let chat_id = Uuid::new_v4();
        let (_receiver, task) = manager.start_task(chat_id, Uuid::new_v4()).await;
        let worker = tokio::spawn({
            let manager = manager.clone();
            let task = Arc::clone(&task);
            async move {
                task.wait_for_abort().await;
                manager
                    .remove_task(&chat_id, task.generation_id, TaskOutcome::Completed)
                    .await;
            }
        });

        manager.request_abort_all().await;
        assert!(manager.drain(Duration::from_secs(5)).await);
        worker.await.unwrap();
        assert!(manager.get_task(&chat_id).await.is_none());
    }

    /// A task that shows up after the entry sweeps — a background child
    /// dispatched by a parent finishing its tool call mid-shutdown — must be
    /// aborted by the drain itself rather than burn the whole window.
    #[tokio::test]
    async fn drain_aborts_tasks_registered_after_the_sweep() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        manager.request_abort_all().await;
        let chat_id = Uuid::new_v4();
        let (_receiver, task) = manager.start_task(chat_id, Uuid::new_v4()).await;
        let worker = tokio::spawn({
            let manager = manager.clone();
            let task = Arc::clone(&task);
            async move {
                task.wait_for_abort().await;
                manager
                    .remove_task(&chat_id, task.generation_id, TaskOutcome::Completed)
                    .await;
            }
        });

        assert!(manager.drain(Duration::from_secs(5)).await);
        worker.await.unwrap();
        assert!(manager.get_task(&chat_id).await.is_none());
    }

    #[tokio::test]
    async fn drain_gives_up_when_a_task_never_finishes() {
        let manager = BackgroundTaskManager::new(None, GenerationStatusConfig::default(), None);
        let chat_id = Uuid::new_v4();
        let (_receiver, _task) = manager.start_task(chat_id, Uuid::new_v4()).await;

        manager.request_abort_all().await;
        assert!(!manager.drain(Duration::from_millis(50)).await);
        assert!(manager.get_task(&chat_id).await.is_some());
    }

    #[tokio::test]
    async fn set_message_id_updates_the_routing_id() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        let real_id = Uuid::new_v4();
        task.set_message_id(real_id);
        assert_eq!(task.message_id(), real_id);
    }

    #[tokio::test]
    async fn client_tool_result_delivery_round_trip() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        let mut rx = task.register_client_tool_call("call-1".to_string()).await;

        let delivery = task
            .deliver_client_tool_result(
                "call-1",
                ClientToolOutcome::Result(serde_json::json!({ "ok": true }), vec![]),
            )
            .await;
        assert_eq!(delivery, ClientToolDelivery::Delivered);
        match rx.try_recv() {
            Ok(ClientToolOutcome::Result(value, _)) => {
                assert_eq!(value, serde_json::json!({ "ok": true }))
            }
            other => panic!("expected the delivered result, got {other:?}"),
        }

        // Deliver-once: a second delivery for the same id is a benign no-op.
        let again = task
            .deliver_client_tool_result("call-1", ClientToolOutcome::Error("late".to_string()))
            .await;
        assert_eq!(again, ClientToolDelivery::Unknown);
    }

    #[tokio::test]
    async fn deliver_unknown_tool_call_id_is_noop() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        let delivery = task
            .deliver_client_tool_result(
                "never-registered",
                ClientToolOutcome::Error("x".to_string()),
            )
            .await;
        assert_eq!(delivery, ClientToolDelivery::Unknown);
    }

    #[tokio::test]
    async fn remove_pending_client_tool_drops_the_waiter() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        let mut rx = task.register_client_tool_call("call-1".to_string()).await;
        task.remove_pending_client_tool("call-1").await;
        // The sender was dropped, so the receiver observes a closed channel and a
        // later delivery finds nothing to deliver to.
        assert!(rx.try_recv().is_err());
        let delivery = task
            .deliver_client_tool_result("call-1", ClientToolOutcome::Error("x".to_string()))
            .await;
        assert_eq!(delivery, ClientToolDelivery::Unknown);
    }

    fn sidecar_operation(call_id: &str) -> crate::services::client_operations::OperationRequest {
        use crate::services::client_operations::*;
        OperationRequest {
            attempt_id: Uuid::new_v4(),
            operation_id: "desktop/search_sidecar_index".into(),
            kind: client_tool::CLIENT_TOOL_KIND.into(),
            realm: ExecutionRealm::DesktopSidecar,
            chat_id: Uuid::new_v4(),
            message_id: Uuid::new_v4(),
            tool_call_id: call_id.into(),
            account_id: Uuid::new_v4(),
            binding: ExecutorBinding {
                device_id: "installation".into(),
                realm: ExecutionRealm::DesktopSidecar,
                host_context: Some(HostContext {
                    kind: "desktop_sidecar".into(),
                    identity: "local".into(),
                }),
            },
            base_revision: None,
            consent: ConsentPolicy::None,
            expires_at: chrono::Utc::now(),
            input: serde_json::json!({}),
            lineage: None,
        }
    }

    #[tokio::test]
    async fn a_park_request_wakes_only_a_waiting_call_of_its_own_binding() {
        let task = Arc::new(StreamingTask::new(Uuid::new_v4(), Uuid::new_v4()));
        let operation = sidecar_operation("call-1");
        let binding = operation.binding.clone();
        // A call without an operation stays live.
        assert_eq!(
            task.request_client_tool_park("call-1", Some(&binding))
                .await,
            ClientToolPark::NotParkable
        );
        task.register_client_operation(operation).await.unwrap();
        // Nothing waits for it yet.
        assert_eq!(
            task.request_client_tool_park("call-1", Some(&binding))
                .await,
            ClientToolPark::NotParkable
        );
        let _rx = task.register_client_tool_call("call-1".to_string()).await;
        let mut other = binding.clone();
        other.device_id = "another-installation".into();
        for executor in [Some(&other), None] {
            assert_eq!(
                task.request_client_tool_park("call-1", executor).await,
                ClientToolPark::BindingMismatch
            );
        }
        let waiting = tokio::spawn({
            let task = task.clone();
            async move { task.wait_for_client_tool_park("call-1").await }
        });
        tokio::task::yield_now().await;
        assert!(!waiting.is_finished());
        assert_eq!(
            task.request_client_tool_park("call-1", Some(&binding))
                .await,
            ClientToolPark::Requested
        );
        tokio::time::timeout(Duration::from_secs(1), waiting)
            .await
            .expect("the waiting call wakes")
            .unwrap();
        // A request that came first is not lost on a later wait.
        tokio::time::timeout(
            Duration::from_secs(1),
            task.wait_for_client_tool_park("call-1"),
        )
        .await
        .expect("the request is kept");
    }

    #[tokio::test]
    async fn a_task_call_or_an_ask_operation_never_parks_on_request() {
        let task = StreamingTask::new(Uuid::new_v4(), Uuid::new_v4());
        let mut granted = sidecar_operation("granted");
        granted.lineage = Some(
            crate::services::client_operations::executor_stream::CallLineage {
                owner_chat_id: Uuid::new_v4(),
                owner_message_id: Uuid::new_v4(),
                requesting_chat_id: Uuid::new_v4(),
                requesting_message_id: Uuid::new_v4(),
                context_ref: None,
                approval_scope: None,
            },
        );
        let mut asking = sidecar_operation("asking");
        asking.consent = crate::services::client_operations::ConsentPolicy::Ask;
        for operation in [granted, asking] {
            let call_id = operation.tool_call_id.clone();
            let binding = operation.binding.clone();
            task.register_client_operation(operation).await.unwrap();
            let _rx = task.register_client_tool_call(call_id.clone()).await;
            assert_eq!(
                task.request_client_tool_park(&call_id, Some(&binding))
                    .await,
                ClientToolPark::NotParkable,
                "{call_id}"
            );
        }
    }

    /// A generation told to stop must not keep its own lease alive.
    ///
    /// Abort is cooperative and several awaits inside a turn never observe it,
    /// so a wedged run would otherwise refresh its row forever and the chat
    /// would refuse every write, from every replica, until the process
    /// restarted — with Stop reporting success and doing nothing.
    ///
    /// Tested on the rule rather than on the timer: a sleeping test here would
    /// be masked by `--retries`, which is exactly how a timing regression
    /// slips through.
    #[tokio::test]
    async fn a_stopped_generation_is_not_heartbeated() {
        let live_chat = Uuid::new_v4();
        let stopped_chat = Uuid::new_v4();
        let live = Arc::new(StreamingTask::new(Uuid::new_v4(), Uuid::new_v4()));
        let stopped = Arc::new(StreamingTask::new(Uuid::new_v4(), Uuid::new_v4()));
        stopped.request_abort();

        let mut tasks = HashMap::new();
        tasks.insert(live_chat, Arc::clone(&live));
        tasks.insert(stopped_chat, Arc::clone(&stopped));

        let (chat_ids, generation_ids) = BackgroundTaskManager::heartbeat_targets(&tasks);

        assert_eq!(
            chat_ids,
            vec![live_chat],
            "only the live run keeps its lease"
        );
        assert_eq!(generation_ids, vec![live.generation_id]);
        assert!(
            !chat_ids.contains(&stopped_chat),
            "a stopped run must be left to age out"
        );
    }
}
