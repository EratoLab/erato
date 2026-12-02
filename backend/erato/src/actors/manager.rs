use crate::actors::supervisor::{WorkerNames, WorkerSupervisor, WorkerSupervisorArgs};
use crate::config::AppConfig;
use crate::services::file_storage::FileStorage;
use crate::services::scheduled_deliveries::DeliveryRegistry;
use ractor::Actor;
use sea_orm::DatabaseConnection;
use std::collections::HashMap;
use std::sync::Arc;

#[derive(Clone, Debug, Default)]
pub struct ActorManager {
    supervisor: Option<ractor::ActorRef<()>>,
}

impl ActorManager {
    pub async fn shutdown(&self) {
        if let Some(supervisor) = &self.supervisor
            && let Err(error) = supervisor.stop_and_wait(None, None).await
        {
            tracing::warn!(%error, "Worker supervisor shutdown failed");
        }
    }

    pub async fn new(
        db: DatabaseConnection,
        config: AppConfig,
        deliveries: Arc<DeliveryRegistry>,
        file_storage_providers: Arc<HashMap<String, FileStorage>>,
    ) -> Self {
        Self::new_with_name(
            db,
            config,
            deliveries,
            file_storage_providers,
            Some("worker_supervisor".to_string()),
        )
        .await
    }

    pub async fn new_with_name(
        db: DatabaseConnection,
        config: AppConfig,
        deliveries: Arc<DeliveryRegistry>,
        file_storage_providers: Arc<HashMap<String, FileStorage>>,
        supervisor_name: Option<String>,
    ) -> Self {
        // The supervisor's own name is the derivation root for its children's
        // registry names. An unnamed supervisor gets no names, and therefore
        // starts no timed children: the registry is process-global and never
        // unregisters, so many managers in one process (tests) must not
        // register anything at all.
        let args = WorkerSupervisorArgs {
            workers: supervisor_name.as_deref().map(WorkerNames::derived_from),
            db,
            config,
            deliveries,
            file_storage_providers,
        };
        // Spawn the top-level supervisor
        let (supervisor, supervisor_handle) = Actor::spawn(supervisor_name, WorkerSupervisor, args)
            .await
            .expect("Failed to spawn WorkerSupervisor");

        // We'll spawn the supervisor handle in a background task to ensure it's not dropped
        // and the actor system keeps running.
        tokio::spawn(async move {
            supervisor_handle.await.unwrap();
        });

        Self {
            supervisor: Some(supervisor),
        }
    }
}
