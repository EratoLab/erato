//! PostgreSQL instance registry and per-job execution sessions.
use sea_orm::{DatabaseConnection, SqlxPostgresConnector};
use sqlx::{PgPool, postgres::PgPoolOptions};
use std::{
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tokio::sync::oneshot;
use uuid::Uuid;

const LEADER: &str = "SELECT incarnation FROM public.worker_instances
    WHERE heartbeat > clock_timestamp() - interval '10 minutes'
    ORDER BY name COLLATE \"C\", incarnation LIMIT 1";

#[derive(Clone)]
pub struct Coordinator {
    id: Uuid,
    name: String,
    query_metrics: bool,
}

#[derive(Clone, Copy, Debug)]
#[repr(i32)]
pub enum Job {
    Cleanup = 1,
    ScheduledDelivery = 2,
}

pub struct Registration {
    pub instance: Coordinator,
    stop: oneshot::Sender<()>,
    task: tokio::task::JoinHandle<()>,
}

impl Registration {
    pub async fn shutdown(self) {
        let _ = self.stop.send(());
        if let Err(error) = self.task.await {
            tracing::warn!(%error, "Worker registration task failed");
        }
    }
}

impl Coordinator {
    pub async fn start(db: DatabaseConnection, query_metrics: bool) -> Registration {
        let id = Uuid::new_v4();
        let name = [crate::deployment_identity::POD_NAME_ENV, "HOSTNAME"]
            .into_iter()
            .find_map(|key| std::env::var(key).ok().filter(|v| !v.trim().is_empty()))
            .unwrap_or_else(|| format!("instance-{id}"));
        let instance = Self {
            id,
            name,
            query_metrics,
        };
        tracing::info!(name=%instance.name, %id, "Starting worker registration");
        let mut previous = match instance.renew(db.get_postgres_connection_pool()).await {
            Ok(leader) => {
                tracing::info!(%id, ?leader, "Initial worker election");
                leader
            }
            Err(error) => {
                tracing::warn!(%id, %error, "Initial worker registration failed");
                None
            }
        };
        let worker = instance.clone();
        let (stop, mut stopped) = oneshot::channel();
        let heartbeat_period = Duration::from_secs(60);
        let mut timer = tokio::time::interval_at(
            tokio::time::Instant::now() + heartbeat_period,
            heartbeat_period,
        );
        timer.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        let task = tokio::spawn(async move {
            let pool = db.get_postgres_connection_pool();
            loop {
                tokio::select! {
                    _ = &mut stopped => break,
                    _ = timer.tick() => match worker.renew(pool).await {
                        Ok(leader) if leader != previous => {
                            tracing::info!(%id, ?leader, "Worker leadership changed");
                            previous = leader;
                        }
                        Ok(_) => (),
                        Err(error) => tracing::warn!(%id, %error, "Worker heartbeat failed"),
                    }
                }
            }
            if let Err(error) =
                sqlx::query("DELETE FROM public.worker_instances WHERE incarnation=$1")
                    .bind(id)
                    .execute(pool)
                    .await
            {
                tracing::warn!(%id, %error, "Unable to unregister worker instance");
            }
        });
        Registration {
            instance,
            stop,
            task,
        }
    }

    async fn renew(&self, pool: &PgPool) -> Result<Option<Uuid>, sqlx::Error> {
        sqlx::query(
            "INSERT INTO public.worker_instances (incarnation,name,heartbeat)
            VALUES ($1,$2,clock_timestamp()) ON CONFLICT (incarnation)
            DO UPDATE SET heartbeat=clock_timestamp()",
        )
        .bind(self.id)
        .bind(&self.name)
        .execute(pool)
        .await?;
        let removed: Vec<Uuid> = sqlx::query_scalar(
            "DELETE FROM public.worker_instances
            WHERE heartbeat <= clock_timestamp() - interval '10 minutes' RETURNING incarnation",
        )
        .fetch_all(pool)
        .await?;
        for id in removed {
            tracing::info!(%id, "Removed expired worker instance");
        }
        sqlx::query_scalar(LEADER).fetch_optional(pool).await
    }

    /// The returned single-session pool owns the lock and executes the work. It
    /// cannot reconnect a paused worker onto a session that lacks the lock.
    pub async fn job_session(
        &self,
        db: &DatabaseConnection,
        job: Job,
    ) -> Result<Option<DatabaseConnection>, sqlx::Error> {
        let source = db.get_postgres_connection_pool();
        if sqlx::query_scalar::<_, Uuid>(LEADER)
            .fetch_optional(source)
            .await?
            != Some(self.id)
        {
            tracing::debug!(id=%self.id, ?job, "Follower skipped worker tick");
            return Ok(None);
        }
        let connected = AtomicBool::new(false);
        let pool = PgPoolOptions::new()
            .max_connections(1)
            .max_lifetime(None)
            .idle_timeout(None)
            .after_connect(move |connection, _| {
                let replacement = connected.swap(true, Ordering::SeqCst);
                Box::pin(async move {
                    if replacement {
                        return Err(sqlx::Error::Protocol("worker session lost".into()));
                    }
                    sqlx::query("SELECT set_config('idle_session_timeout','10min',false), set_config('idle_in_transaction_session_timeout','10min',false)")
                        .execute(connection)
                        .await?;
                    Ok(())
                })
            })
            .connect_with(source.connect_options().as_ref().clone())
            .await?;
        let locked: bool = sqlx::query_scalar("SELECT pg_try_advisory_lock(1163018580,$1)")
            .bind(job as i32)
            .fetch_one(&pool)
            .await?;
        if !locked
            || sqlx::query_scalar::<_, Uuid>(LEADER)
                .fetch_optional(&pool)
                .await?
                != Some(self.id)
        {
            tracing::debug!(id=%self.id, ?job, "Worker tick skipped during handoff");
            return Ok(None);
        }
        tracing::info!(id=%self.id, name=%self.name, ?job, "Executing coordinated worker tick");
        let mut connection = SqlxPostgresConnector::from_sqlx_postgres_pool(pool);
        if self.query_metrics {
            crate::query_metrics::install_postgres_query_metrics(&mut connection);
        }
        Ok(Some(connection))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    static MIGRATOR: sqlx::migrate::Migrator = sqlx::migrate!("../sqitch/deploy");

    /// # Test Categories
    /// - `uses-db`
    #[sqlx::test(migrator = "MIGRATOR")]
    async fn handoff_and_expiry(pool: PgPool) {
        let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
        let a = Coordinator {
            name: "a".into(),
            query_metrics: false,
            id: Uuid::from_u128(1),
        };
        let b = Coordinator {
            name: "b".into(),
            query_metrics: false,
            id: Uuid::from_u128(2),
        };
        let restart = Coordinator {
            name: "a".into(),
            query_metrics: false,
            id: Uuid::from_u128(3),
        };
        b.renew(&pool).await.unwrap();
        let running = b.job_session(&db, Job::Cleanup).await.unwrap().unwrap();
        let (first, second) = tokio::join!(a.renew(&pool), restart.renew(&pool));
        first.unwrap();
        second.unwrap();
        assert!(a.job_session(&db, Job::Cleanup).await.unwrap().is_none());
        running.close().await.unwrap();
        let (leader, follower) = tokio::join!(
            a.job_session(&db, Job::Cleanup),
            b.job_session(&db, Job::Cleanup)
        );
        leader.unwrap().unwrap().close().await.unwrap();
        assert!(follower.unwrap().is_none());
        sqlx::query("UPDATE public.worker_instances SET heartbeat=now()-interval '10 minutes' WHERE incarnation=$1")
            .bind(a.id).execute(&pool).await.unwrap();
        assert!(a.job_session(&db, Job::Cleanup).await.unwrap().is_none());
        assert_eq!(b.renew(&pool).await.unwrap(), Some(restart.id));
        let count: i64 = sqlx::query_scalar("SELECT count(*) FROM public.worker_instances")
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(count, 2);
        assert_eq!(a.renew(&pool).await.unwrap(), Some(a.id));
    }

    /// # Test Categories
    /// - `uses-db`
    #[sqlx::test(migrator = "MIGRATOR")]
    async fn lost_session_fences_old_worker(pool: PgPool) {
        let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
        let registration = Coordinator::start(db.clone(), false).await;
        let instance = &registration.instance;
        let session = instance
            .job_session(&db, Job::Cleanup)
            .await
            .unwrap()
            .unwrap();
        let old_pool = session.get_postgres_connection_pool();
        let pid: i32 = sqlx::query_scalar("SELECT pg_backend_pid()")
            .fetch_one(old_pool)
            .await
            .unwrap();
        sqlx::query("SELECT pg_terminate_backend($1, 5000)")
            .bind(pid)
            .execute(&pool)
            .await
            .unwrap();
        let next = instance
            .job_session(&db, Job::Cleanup)
            .await
            .unwrap()
            .unwrap();
        // A stale task cannot use the general pool to resume on another backend.
        assert!(!matches!(
            tokio::time::timeout(
                Duration::from_secs(1),
                sqlx::query("SELECT 1").execute(old_pool)
            )
            .await,
            Ok(Ok(_))
        ));
        next.close().await.unwrap();
        registration.shutdown().await;
        assert!(
            sqlx::query_scalar::<_, Uuid>(LEADER)
                .fetch_optional(&pool)
                .await
                .unwrap()
                .is_none()
        );
    }

    /// # Test Categories
    /// - `uses-db`
    #[sqlx::test(migrator = "MIGRATOR")]
    async fn concurrent_renewal_survives_expiry_cleanup(pool: PgPool) {
        let returning = Coordinator {
            name: "a".into(),
            query_metrics: false,
            id: Uuid::new_v4(),
        };
        let survivor = Coordinator {
            name: "b".into(),
            query_metrics: false,
            id: Uuid::new_v4(),
        };
        returning.renew(&pool).await.unwrap();
        sqlx::query("UPDATE public.worker_instances SET heartbeat = now() - interval '11 minutes'")
            .execute(&pool)
            .await
            .unwrap();
        let (renewed, cleaned) = tokio::join!(returning.renew(&pool), survivor.renew(&pool));
        renewed.unwrap();
        cleaned.unwrap();
        assert_eq!(
            sqlx::query_scalar::<_, Uuid>(LEADER)
                .fetch_one(&pool)
                .await
                .unwrap(),
            returning.id
        );
    }

    /// # Test Categories
    /// - `uses-db`
    #[sqlx::test(migrator = "MIGRATOR")]
    async fn all_replicas_retry_and_renew_on_the_minute(pool: PgPool) {
        let db = SqlxPostgresConnector::from_sqlx_postgres_pool(pool.clone());
        let first = Coordinator::start(db.clone(), false).await;
        sqlx::query("ALTER TABLE public.worker_instances RENAME TO unavailable")
            .execute(&pool)
            .await
            .unwrap();
        let second = Coordinator::start(db.clone(), false).await;
        assert!(first.instance.job_session(&db, Job::Cleanup).await.is_err());
        sqlx::query("ALTER TABLE public.unavailable RENAME TO worker_instances")
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("UPDATE public.worker_instances SET heartbeat=now()-interval '2 minutes'")
            .execute(&pool)
            .await
            .unwrap();
        tokio::time::pause();
        tokio::time::advance(Duration::from_secs(60)).await;
        tokio::time::resume();
        tokio::time::timeout(Duration::from_secs(5), async {
            loop {
                let fresh: i64 = sqlx::query_scalar("SELECT count(*) FROM public.worker_instances WHERE heartbeat > now()-interval '1 minute'")
                    .fetch_one(&pool).await.unwrap();
                if fresh == 2 { break; }
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        }).await.unwrap();
        let elected = sqlx::query_scalar::<_, Uuid>(LEADER)
            .fetch_one(&pool)
            .await
            .unwrap();
        let (follower, leader) = if first.instance.id == elected {
            (second, first)
        } else {
            (first, second)
        };
        follower.shutdown().await;
        assert!(
            sqlx::query_scalar::<_, Uuid>(LEADER)
                .fetch_optional(&pool)
                .await
                .unwrap()
                .is_some()
        );
        leader.shutdown().await;
    }
}
