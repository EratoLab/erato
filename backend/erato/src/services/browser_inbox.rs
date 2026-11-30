//! Browser delivery is complete when the delivered row commits. Release-note
//! receipts keep only identity and read state so edits take effect on every read.
use super::scheduled_deliveries::{DeliveryChannel, DeliveryContent, DeliveryOutcome};
use crate::config::ReleaseNote;
use crate::db::entity::{scheduled_deliveries, users};
use eyre::Report;
use sea_orm::{
    ConnectionTrait, DatabaseConnection, DbBackend, Statement, TransactionTrait, prelude::Uuid,
};
use serde::Serialize;
use serde_json::{Value, json};
use std::collections::HashMap;
use utoipa::ToSchema;

pub struct BrowserChannel;

impl BrowserChannel {
    fn details(content: Option<&DeliveryContent>) -> Value {
        match content {
            Some(content) => json!({"title": content.title, "body":content.text}),
            None => json!({}),
        }
    }
}

#[async_trait::async_trait]
impl DeliveryChannel for BrowserChannel {
    fn name(&self) -> &str {
        "browser"
    }
    async fn deliver(
        &self,
        _db: &DatabaseConnection,
        _user: &users::Model,
        _row: &scheduled_deliveries::Model,
        content: &DeliveryContent,
    ) -> DeliveryOutcome {
        DeliveryOutcome::Delivered {
            details: Self::details(Some(content)),
        }
    }
}

#[derive(Debug, Serialize, ToSchema)]
pub struct InboxItem {
    pub id: Uuid,
    pub kind: String,
    pub title: String,
    pub body: String,
    pub actions: Vec<InboxAction>,
}
#[derive(Debug, Serialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum InboxAction {
    Dismiss,
}

pub async fn reconcile(
    db: &DatabaseConnection,
    user: Uuid,
    notes: &[ReleaseNote],
) -> Result<Vec<InboxItem>, Report> {
    let order: HashMap<_, _> = notes
        .iter()
        .enumerate()
        .map(|(i, n)| (n.id.as_str(), (i, n)))
        .collect();
    let ids = json!(notes.iter().map(|n| &n.id).collect::<Vec<_>>());
    let txn = db.begin().await?;
    if !notes.is_empty() {
        // Consistent insert order avoids deadlocks across concurrent first reads.
        txn.execute_raw(Statement::from_sql_and_values(DbBackend::Postgres,
            "INSERT INTO scheduled_deliveries(user_id,kind,due_at,created_by,state,delivered_at,outcome,dedupe_key)
             SELECT $1,'release_note',now(),'system','delivered',now(),$3,id FROM jsonb_array_elements_text($2) AS ids(id) ORDER BY id
             ON CONFLICT(user_id,dedupe_key) WHERE kind='release_note' DO NOTHING",
             [user.into(),ids.clone().into(),json!({"channel":"browser","delivered":BrowserChannel::details(None)}).into()])).await?;
    }
    let rows=txn.query_all_raw(Statement::from_sql_and_values(DbBackend::Postgres,
        "SELECT id,kind,dedupe_key,outcome->'delivered' AS details FROM scheduled_deliveries
         WHERE user_id=$1 AND state='delivered' AND outcome->>'channel'='browser' AND NOT outcome ? 'acknowledged_at'
         AND (kind <> 'release_note' OR dedupe_key IN (SELECT jsonb_array_elements_text($2))) ORDER BY delivered_at,id",
        [user.into(),ids.into()])).await?;
    txn.commit().await?;
    let mut items = Vec::new();
    for row in rows {
        let kind: String = row.try_get("", "kind")?;
        let (position, title, body) = if kind == "release_note" {
            let key: String = row.try_get("", "dedupe_key")?;
            let Some((i, n)) = order.get(key.as_str()) else {
                continue;
            };
            (*i, n.title.clone(), n.body.clone())
        } else {
            let details: Value = row.try_get("", "details")?;
            (
                usize::MAX,
                details["title"].as_str().unwrap_or_default().to_owned(),
                details["body"].as_str().unwrap_or_default().to_owned(),
            )
        };
        items.push((
            position,
            InboxItem {
                id: row.try_get("", "id")?,
                kind,
                title,
                body,
                actions: vec![InboxAction::Dismiss],
            },
        ));
    }
    items.sort_by_key(|(position, _)| *position);
    Ok(items.into_iter().map(|(_, item)| item).collect())
}

pub async fn dismiss(
    db: &DatabaseConnection,
    user: Uuid,
    id: Uuid,
    release_notes: bool,
) -> Result<bool, Report> {
    Ok(db.execute_raw(Statement::from_sql_and_values(DbBackend::Postgres,
        "UPDATE scheduled_deliveries SET outcome=CASE WHEN outcome ? 'acknowledged_at' THEN outcome
         ELSE outcome || jsonb_build_object('acknowledged_at',now()) END
         WHERE id=$1 AND user_id=$2 AND state='delivered' AND outcome->>'channel'='browser'
         AND (kind <> 'release_note' OR $3)",[id.into(),user.into(),release_notes.into()])).await?.rows_affected()==1)
}
