//! Erato glue: the only file of the Teams bot that touches Erato internals.
//!
//! Everything the handler needs from Erato goes through [`Host`] and comes
//! back as bot-level types ([`GenerationUpdate`], [`Completion`]), so the
//! protocol side stays independent and could move into its own crate.

mod progress;
mod requests;
mod sign_in;

pub use requests::{ActionKind, RequestState, TeamsRequest};

use super::activity::{ClientLocale, ConversationKind};
use super::cards::{
    ApprovalChoice, ApprovalKind, PendingApprovalItem, PendingApprovalSet, ToolDisplay,
};
use super::citations::{self, FileSource};
use super::graph::{GraphIdentity, SharedItem};
use super::texts::{Lang, Msg};
use crate::config::{ClientToolHostContext, FacetsConfig};
use crate::db::entity::prelude::{
    Chats, Messages, MsTeamsConversations, MsTeamsPendingSignIns, MsTeamsRequests,
    MsTeamsTokenExchanges,
};
use crate::db::entity::{ms_teams_conversations, ms_teams_token_exchanges, users};
use crate::models::message::{
    ContentPart, GenerationRequestContext, MessageSchema, ToolApprovalKind,
};
use crate::normalize_profile::IdTokenProfile;
use crate::policy::engine::PolicyEngine;
use crate::server::api::v1beta::me_profile_middleware::{
    MeProfile, UserProfile, complete_user_profile,
};
use crate::server::api::v1beta::message_streaming::{
    ARCHIVED_CHAT_MESSAGE, ContinueStreamRequest, DELEGATED_RUN_RUNNING_MESSAGE,
    MessageSubmitRequest, PAGE_OUT_OF_DATE_MESSAGE, STALE_REVISION_MESSAGE, StreamRouteError,
    ToolApprovalDecision, detached_generation_event_sink, start_continuation, start_message_submit,
};
use crate::services::background_tasks::{ClientStreamGuard, StreamingEvent, ToolCallStatus};
use crate::services::text_language;
use crate::state::AppState;
use eyre::{Report, WrapErr, eyre};
use sea_orm::prelude::*;
use sea_orm::sea_query::OnConflict;
use sea_orm::{ActiveValue, QueryFilter, QuerySelect, TransactionTrait};
use serde_json::{Value, json};
use tokio::sync::{broadcast, mpsc};

/// Progress of one generation, as the handler renders it.
#[derive(Debug, Clone)]
pub enum GenerationUpdate {
    UserMessageSaved(Uuid),
    /// A tool was proposed; retries must not replay potentially completed work.
    ToolStarted,
    Started {
        chat_id: Uuid,
        message_id: Uuid,
    },
    /// The answer text so far (complete, not a delta).
    Text(String),
    /// User-facing phase or tool progress, without arguments or raw reasoning.
    Status(String),
    Completed(Box<Completion>),
    Failed(String),
}

#[derive(Debug, Clone)]
pub struct Completion {
    pub chat_id: Uuid,
    pub message_id: Uuid,
    pub text: String,
    /// Text before the last tool step, kept separately from the answer.
    pub earlier_text: String,
    pub output_ids: Vec<Uuid>,
    /// Documents a call kept: it told the model a file reaches the user only
    /// when the answer links it, so one is sent only then.
    pub kept_ids: Vec<Uuid>,
    /// The open tool approvals the turn stopped on, answered together.
    pub approvals: Option<PendingApprovalSet>,
    /// The turn stopped on a client tool, which only the web app can run.
    pub needs_client: bool,
    /// What the turn did with reminders that still needs its card.
    pub reminders: super::reminders::TurnReminders,
    /// The turn's tasks that needed a client tool, which a turn sent from
    /// Teams never has.
    pub client_tasks: Vec<ClientTask>,
    /// The turn's tool calls as they ended, for the decided cards' results.
    pub tool_uses: Vec<crate::models::message::ToolUse>,
}

#[derive(Default)]
pub struct CompletionFiles {
    pub sources: Vec<FileSource>,
    pub outputs: Vec<crate::db::entity::file_uploads::Model>,
}

impl Completion {
    pub(super) fn requested_ids(&self) -> std::collections::HashSet<Uuid> {
        citations::referenced_file_ids(&format!("{}\n\n{}", self.text, self.earlier_text))
            .into_iter()
            .filter_map(|id| id.parse().ok())
            .chain(
                self.output_ids
                    .iter()
                    .copied()
                    .filter(|id| !self.kept_ids.contains(id)),
            )
            .collect()
    }
}

/// A task that got no client tools because its turn was sent from Teams.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClientTask {
    pub brief: String,
    /// `None` once the task's facet is no longer configured.
    pub client: Option<TaskClient>,
}

/// Where a task that needs a client tool gets one.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TaskClient {
    /// The open document in Word, with the Erato add-in.
    Word,
    /// Outlook, with the Erato add-in.
    Outlook,
    /// The chat in Erato, with the Erato desktop app on the device.
    Chat,
}

#[derive(Debug)]
pub enum StartError {
    /// The chat is already generating.
    Busy,
    /// Erato refused the request (validation, archived chat, foreign chat, …),
    /// in Erato's words.
    Rejected(String),
    /// The bot refused it, in its own words.
    Refused(Msg),
    /// The decisions do not cover exactly the approvals that are open now.
    DecisionsMismatch,
    /// Every approval of the message was already decided.
    AlreadyDecided,
    /// Erato could not start it for a transient reason; the details are logged.
    Internal,
}

impl StartError {
    pub(crate) fn internal(context: &'static str, error: impl std::fmt::Display) -> Self {
        tracing::warn!(%error, context, "Teams request could not start");
        StartError::Internal
    }
}

impl From<StreamRouteError> for StartError {
    fn from(error: StreamRouteError) -> Self {
        match error {
            StreamRouteError::GenerationRunning(_) => StartError::Busy,
            StreamRouteError::Budget(crate::services::budget::BudgetCheckError::LimitReached) => {
                StartError::Refused(Msg::PersonalBudgetReached)
            }
            StreamRouteError::Budget(crate::services::budget::BudgetCheckError::Unavailable) => {
                StartError::Refused(Msg::PersonalBudgetUnavailable)
            }
            StreamRouteError::PlainText(status, message) if status.is_server_error() => {
                StartError::internal("start the generation", message)
            }
            StreamRouteError::PlainText(_, message) => match message.as_str() {
                STALE_REVISION_MESSAGE => StartError::Refused(Msg::NotLatestQuestion),
                ARCHIVED_CHAT_MESSAGE => StartError::Refused(Msg::ChatArchived),
                DELEGATED_RUN_RUNNING_MESSAGE => StartError::Refused(Msg::TaskStillRunning),
                // A card posted before it named a task's question: the card
                // that asks the current one is posted afresh.
                PAGE_OUT_OF_DATE_MESSAGE => StartError::DecisionsMismatch,
                _ => StartError::Rejected(message),
            },
            // Teams sends no voice receipts; a refused one is a decision
            // that no longer fits the card.
            StreamRouteError::DecisionsMismatch(_)
            | StreamRouteError::CardChanged(_)
            | StreamRouteError::VoiceReceiptRefused(_) => StartError::DecisionsMismatch,
            StreamRouteError::AlreadyContinued(_) => StartError::AlreadyDecided,
            StreamRouteError::CoveredByParent(_) => StartError::Refused(Msg::ApprovalInParentChat),
            StreamRouteError::ChildrenWaiting(_) => StartError::Refused(Msg::ContinuesOnItsOwn),
            StreamRouteError::NothingToReact(_) => StartError::Refused(Msg::RequestNotProcessed),
        }
    }
}

/// A user acting through Teams, with the same profile and policy view a web
/// request would have.
pub struct Session {
    me: MeProfile,
    policy: PolicyEngine,
    user_id: Uuid,
    /// What the bot writes in while working for this user.
    lang: Lang,
}

impl Session {
    pub(super) fn access_token(&self) -> Option<&str> {
        self.me.access_token.as_deref()
    }
    pub fn user_id(&self) -> Uuid {
        self.user_id
    }

    /// The same session, with the bot writing in `lang` (English otherwise).
    pub fn in_language(self, lang: Lang) -> Self {
        Self { lang, ..self }
    }
}

#[derive(Clone)]
pub struct Host {
    pub(super) app_state: AppState,
}

impl Host {
    pub fn new(app_state: AppState) -> Self {
        Self { app_state }
    }

    pub async fn completion_files(
        &self,
        session: &Session,
        completion: &Completion,
    ) -> Result<CompletionFiles, Report> {
        use crate::db::entity::{chat_file_uploads, messages};
        use crate::models::file_upload::get_file_upload_by_id;
        use crate::policy::prelude::{Action, Resource, authorize};
        let requested = completion.requested_ids();
        let mut resolved = CompletionFiles::default();
        if requested.is_empty()
            || !self
                .usable_chat(session, completion.chat_id, &self.app_state.db)
                .await?
        {
            return Ok(resolved);
        }
        let db = &self.app_state.db;
        let subject = session.me.to_subject();
        authorize!(
            session.policy,
            &subject,
            &Resource::Chat(completion.chat_id.to_string()),
            Action::Read
        )?;
        let ids = chat_file_uploads::Entity::find()
            .select_only()
            .column(chat_file_uploads::Column::FileUploadId)
            .filter(chat_file_uploads::Column::ChatId.eq(completion.chat_id))
            .filter(chat_file_uploads::Column::FileUploadId.is_in(requested))
            .into_tuple::<Uuid>()
            .all(db)
            .await?;
        if ids.is_empty() {
            return Ok(resolved);
        }
        let inputs: std::collections::HashSet<_> = Messages::find()
            .select_only()
            .column(messages::Column::InputFileUploads)
            .filter(messages::Column::ChatId.eq(completion.chat_id))
            .into_tuple::<Option<Vec<Uuid>>>()
            .all(db)
            .await?
            .into_iter()
            .flatten()
            .flatten()
            .collect();
        for id in ids {
            let Ok(file) = get_file_upload_by_id(db, &session.policy, &subject, &id).await else {
                continue;
            };
            let input = inputs.contains(&id);
            // MCP can return Markdown alone pointing at a previously generated object.
            // Unsubmitted uploads can also belong to the chat, so association alone
            // does not make them bot outputs.
            let generated = !input
                && (completion.output_ids.contains(&id)
                    || file.file_storage_path.starts_with("generated_files/")
                    || file.file_storage_path.starts_with("generated_images/"));
            if !generated && !input {
                continue;
            }
            resolved.sources.push(FileSource {
                id: file.id.to_string(),
                name: file.filename.clone(),
                generated,
            });
            if generated {
                resolved.outputs.push(file);
            }
        }
        Ok(resolved)
    }

    /// Stop only the generation which produced this Teams stream. A later
    /// generation in the same chat must not be affected by a late Stop result.
    pub async fn stop_generation(&self, chat_id: Uuid, message_id: Uuid) {
        let tasks = &self.app_state.background_tasks;
        if let Some(generation) = tasks.active_generation(&chat_id).await
            && generation.message_id() == Some(message_id)
            && let Err(error) = tasks.abort_generation(&generation).await
        {
            tracing::warn!(%error, "Could not stop the Teams generation");
        }
    }

    pub fn sharepoint_enabled(&self) -> bool {
        self.app_state.config.integrations.sharepoint.enabled
    }

    /// The bot's name, from the same setting as `TeamsBotSettings::app_name`.
    fn app_name(&self) -> String {
        self.app_state
            .config
            .integrations
            .ms_office
            .teams
            .manifest
            .short_name
            .clone()
    }

    pub fn max_upload_bytes(&self) -> usize {
        self.app_state
            .config
            .max_upload_size_bytes()
            .map(|value| value as usize)
            .unwrap_or(50 * 1024 * 1024)
    }

    pub async fn find_user(&self, entra_object_id: &str) -> Result<Option<users::Model>, Report> {
        crate::models::user::find_user_by_entra_object_id(&self.app_state.db, entra_object_id).await
    }

    /// Keep the zone and language the user's Teams client reported, so
    /// reminders and other later messages use them. Writes only on change.
    pub async fn record_client_locale(
        &self,
        user_id: Uuid,
        locale: &ClientLocale,
    ) -> Result<bool, Report> {
        crate::models::user_preference::record_client_locale(
            &self.app_state.db,
            &user_id,
            locale.time_zone.as_deref(),
            locale.locale.as_deref(),
        )
        .await
    }

    /// The language to answer in: the user's stored language, else the one
    /// their client reports, else the deployment's default. A failed read
    /// answers anyway, without the stored language.
    pub async fn reply_language(&self, user_id: Option<Uuid>, client: Option<&str>) -> Lang {
        let default = self.app_state.default_language().await;
        let Some(user_id) = user_id else {
            return Lang::resolve(None, client, &default);
        };
        text_language::of_user(&self.app_state.db, user_id, client, &default)
            .await
            .unwrap_or_else(|error| {
                tracing::warn!(%error, "Could not read the stored language of a Teams user");
                Lang::resolve(None, client, &default)
            })
    }

    /// The language for a message nobody asked for, such as a task result.
    pub async fn stored_language(&self, user_id: Uuid) -> Lang {
        self.reply_language(Some(user_id), None).await
    }

    /// Whether any Teams message got through to Erato on any replica: it left
    /// a conversation, a pending sign-in or a request behind.
    pub async fn teams_activity_recorded(&self) -> Result<bool, Report> {
        let db = &self.app_state.db;
        Ok(MsTeamsConversations::find().one(db).await?.is_some()
            || MsTeamsPendingSignIns::find().one(db).await?.is_some()
            || MsTeamsRequests::find().one(db).await?.is_some())
    }

    /// Build the profile a web login would produce, from Graph instead of an
    /// ID token. The Graph token takes the place of oauth2-proxy's forwarded
    /// access token, so SharePoint and other Graph features work unchanged.
    pub async fn session(
        &self,
        user: &users::Model,
        identity: &GraphIdentity,
        groups: Vec<String>,
        graph_token: String,
        locale: Option<&str>,
        tenant_id: &str,
    ) -> Result<Session, Report> {
        let email = identity
            .email()
            .map(ToOwned::to_owned)
            .or_else(|| user.email.clone());
        let profile = IdTokenProfile {
            iss: user.issuer.clone(),
            sub: user.subject.clone(),
            email: email.clone(),
            name: identity.display_name.clone(),
            picture: None,
            preferred_language: identity.preferred_language.clone(),
            id_token_xms_pl: None,
            id_token_xms_tpl: None,
            groups: groups.clone(),
            organization_user_id: Some(identity.id.clone()),
            organization_group_ids: groups.clone(),
        };
        let user_profile = UserProfile::from_id_token_profile(profile, user.id.to_string());
        let user_profile = complete_user_profile(
            &self.app_state,
            user_profile,
            &user.id,
            locale.or(identity.preferred_language.as_deref()),
            None,
            None,
        )
        .await
        .map_err(|status| eyre!("failed to complete the user profile: {status}"))?;
        let id_token_claims = json!({
            "iss": user.issuer,
            "sub": user.subject,
            "oid": identity.id,
            "tid": tenant_id,
            "email": email,
            "name": identity.display_name,
            "groups": groups,
        });
        let me = MeProfile {
            profile: user_profile,
            // There is no OIDC token on this path; MCP servers configured to
            // forward the ID token get none for Teams requests.
            oidc_token: String::new(),
            id_token_claims,
            access_token: Some(graph_token),
        };
        let effective_config = self.app_state.effective_config().await;
        let policy = self
            .app_state
            .global_policy_engine
            .request_engine(&self.app_state.db, &effective_config)
            .await?;
        Ok(Session {
            me,
            policy,
            user_id: user.id,
            lang: Lang::En,
        })
    }

    pub async fn upsert_conversation(
        &self,
        conversation_id: &str,
        kind: ConversationKind,
        user_id: Uuid,
        service_url: &str,
        ms_teams_user_id: &str,
    ) -> Result<ms_teams_conversations::Model, Report> {
        let row = ms_teams_conversations::ActiveModel {
            conversation_id: ActiveValue::Set(conversation_id.to_string()),
            conversation_type: ActiveValue::Set(kind.as_str().to_string()),
            user_id: ActiveValue::Set(user_id),
            service_url: ActiveValue::Set(service_url.to_string()),
            ms_teams_user_id: ActiveValue::Set(ms_teams_user_id.to_string()),
            ..Default::default()
        };
        Ok(MsTeamsConversations::insert(row)
            .on_conflict(
                OnConflict::columns([
                    ms_teams_conversations::Column::ConversationId,
                    ms_teams_conversations::Column::UserId,
                ])
                .update_columns([
                    ms_teams_conversations::Column::ServiceUrl,
                    ms_teams_conversations::Column::MsTeamsUserId,
                    ms_teams_conversations::Column::ConversationType,
                ])
                .to_owned(),
            )
            .exec_with_returning(&self.app_state.db)
            .await?)
    }

    pub async fn set_current_chat(
        &self,
        row: &ms_teams_conversations::Model,
        chat_id: Option<Uuid>,
    ) -> Result<(), Report> {
        let update = ms_teams_conversations::ActiveModel {
            id: ActiveValue::Unchanged(row.id),
            current_chat_id: ActiveValue::Set(chat_id),
            ..Default::default()
        };
        MsTeamsConversations::update(update)
            .exec(&self.app_state.db)
            .await?;
        Ok(())
    }

    /// The conversation's current chat, or a new one when there is none or it
    /// was archived or deleted in the meantime.
    pub async fn ensure_chat(
        &self,
        session: &Session,
        row: &ms_teams_conversations::Model,
        assistant_id: Option<Uuid>,
    ) -> Result<(Uuid, bool), Report> {
        // Fast path without a lock: the mapping already points at a usable chat.
        if let Some(chat_id) = row.current_chat_id
            && self
                .usable_chat(session, chat_id, &self.app_state.db)
                .await?
        {
            return Ok((chat_id, false));
        }

        // Activities of one conversation are handled concurrently. Serialise
        // chat creation on the mapping row so two first messages (or two
        // messages right after `/new`) end up in one chat: the second waits
        // here, then re-reads the winner's chat instead of creating its own.
        let txn = self.app_state.db.begin().await?;
        let locked = MsTeamsConversations::find_by_id(row.id)
            .lock_exclusive()
            .one(&txn)
            .await?
            .ok_or_else(|| eyre!("Teams conversation mapping disappeared"))?;
        if let Some(chat_id) = locked.current_chat_id
            && self.usable_chat(session, chat_id, &txn).await?
        {
            txn.commit().await?;
            return Ok((chat_id, false));
        }
        let assistant_id = match assistant_id {
            Some(assistant_id) => crate::models::assistant::get_assistant_by_id(
                &self.app_state.db,
                &session.policy,
                &session.me.to_subject(),
                assistant_id,
            )
            .await
            .map(|_| assistant_id)
            .inspect_err(|error| {
                tracing::warn!(%error, "Configured Teams assistant is not available to the user");
            })
            .ok(),
            None => None,
        };
        let (chat, _) = crate::models::chat::get_or_create_chat(
            &self.app_state.db,
            &session.policy,
            &session.me.to_subject(),
            None,
            &session.me.id,
            assistant_id.as_ref(),
            None,
            None,
            None,
            None,
            crate::models::chat::ChatCreatedVia::MsTeamsBot,
        )
        .await?;
        // The chat service commits on its own connection; the mapping update
        // joins the locking transaction, which releases the row on commit.
        MsTeamsConversations::update(ms_teams_conversations::ActiveModel {
            id: ActiveValue::Unchanged(locked.id),
            current_chat_id: ActiveValue::Set(Some(chat.id)),
            ..Default::default()
        })
        .exec(&txn)
        .await?;
        txn.commit().await?;
        Ok((chat.id, true))
    }

    /// Whether a mapped chat can keep receiving Teams messages.
    async fn usable_chat<C: sea_orm::ConnectionTrait>(
        &self,
        session: &Session,
        chat_id: Uuid,
        conn: &C,
    ) -> Result<bool, Report> {
        Ok(Chats::find_by_id(chat_id)
            .one(conn)
            .await?
            .is_some_and(|chat| chat.archived_at.is_none() && chat.owner_user_id == session.me.id))
    }

    /// Store bytes as a regular upload on the chat.
    pub async fn store_file(
        &self,
        session: &Session,
        chat_id: Uuid,
        filename: &str,
        content_type: Option<&str>,
        bytes: Vec<u8>,
    ) -> Result<Uuid, Report> {
        let content_type =
            crate::server::api::v1beta::effective_upload_content_type(filename, content_type);
        let file_path = Uuid::new_v4().to_string();
        let storage = self.app_state.default_file_storage_provider();
        let mut writer = storage
            .upload_file_writer(&file_path, content_type.as_deref())
            .await?;
        writer
            .write(bytes)
            .await
            .wrap_err("failed to write file data")?;
        writer.close().await.wrap_err("failed to write file data")?;
        let upload = crate::models::file_upload::create_file_upload(
            &self.app_state.db,
            &session.policy,
            &session.me.to_subject(),
            &chat_id,
            filename.to_string(),
            self.app_state.default_file_storage_provider_id(),
            file_path,
            None,
            None,
        )
        .await?;
        Ok(upload.id)
    }

    /// Link a SharePoint item to the chat, like the web file picker does.
    pub async fn link_sharepoint_file(
        &self,
        session: &Session,
        chat_id: Uuid,
        item: SharedItem,
    ) -> Result<Uuid, Report> {
        let upload = crate::models::file_upload::create_sharepoint_file_upload(
            &self.app_state.db,
            &session.policy,
            &session.me.to_subject(),
            Some(&chat_id),
            item.name,
            item.drive_id,
            item.item_id,
        )
        .await?;
        Ok(upload.id)
    }

    pub async fn submit(
        &self,
        session: &Session,
        chat_id: Uuid,
        text: String,
        file_ids: Vec<Uuid>,
    ) -> Result<mpsc::Receiver<GenerationUpdate>, StartError> {
        // Erato refuses the same in English; this says it in the user's language.
        if file_ids.len() > self.app_state.config.frontend.max_files {
            return Err(StartError::Refused(Msg::TooManyAttachments));
        }
        let previous_message_id =
            crate::models::message::get_active_thread_tip(&self.app_state.db, &chat_id)
                .await
                .map_err(|error| StartError::internal("find the latest message", error))?
                .map(|message| message.id);
        let request =
            MessageSubmitRequest::for_integration(chat_id, previous_message_id, text, file_ids);
        let started = start_message_submit(
            &self.app_state,
            &session.policy,
            &session.me,
            teams_request_context(),
            request,
        )
        .await?;
        Ok(translate(
            started.chat_id,
            started.events,
            Some(started.client_stream_guard),
            session.lang,
            self.app_name(),
            self.app_state.config.facets.clone(),
        ))
    }

    pub async fn continue_approval(
        &self,
        session: &Session,
        message_id: Uuid,
        decisions: Vec<(String, ApprovalChoice)>,
        question_ids: &[String],
    ) -> Result<mpsc::Receiver<GenerationUpdate>, StartError> {
        let decisions = decisions
            .into_iter()
            .map(|(approval_id, choice)| {
                let decision = match choice {
                    ApprovalChoice::Approve => ToolApprovalDecision::Approve,
                    ApprovalChoice::Reject => ToolApprovalDecision::Reject,
                    ApprovalChoice::Withdraw => ToolApprovalDecision::Withdraw,
                };
                (approval_id, decision)
            })
            .collect();
        // Passed through as submitted: Erato checks that the set is exact.
        let request = ContinueStreamRequest::with_decisions(message_id, decisions)
            .with_task_questions(question_ids);
        let started = start_continuation(
            &self.app_state,
            &session.policy,
            &session.me,
            request,
            detached_generation_event_sink(),
        )
        .await?;
        Ok(translate(
            started.chat_id,
            started.events,
            None,
            session.lang,
            self.app_name(),
            self.app_state.config.facets.clone(),
        ))
    }

    pub async fn conversations_for_chat(
        &self,
        chat_id: Uuid,
    ) -> Result<Vec<ms_teams_conversations::Model>, Report> {
        Ok(MsTeamsConversations::find()
            .filter(ms_teams_conversations::Column::CurrentChatId.eq(chat_id))
            .all(&self.app_state.db)
            .await?)
    }

    /// The stored answer of a finished assistant message.
    pub async fn completion_for_message(
        &self,
        chat_id: Uuid,
        message_id: Uuid,
    ) -> Result<Option<Completion>, Report> {
        let Some(message) = Messages::find_by_id(message_id)
            .one(&self.app_state.db)
            .await?
            .filter(|message| message.chat_id == chat_id)
        else {
            return Ok(None);
        };
        let parsed = MessageSchema::validate(&message.raw_message)?;
        Ok(Some(completion_from_content(
            &self.app_state.config.facets,
            chat_id,
            message_id,
            &parsed.content,
        )))
    }

    /// The approvals a message of the session user's own chat is waiting on.
    pub async fn pending_approvals(
        &self,
        session: &Session,
        message_id: Uuid,
    ) -> Result<Option<PendingApprovalSet>, Report> {
        let Some(message) = Messages::find_by_id(message_id)
            .one(&self.app_state.db)
            .await?
        else {
            return Ok(None);
        };
        if !self
            .usable_chat(session, message.chat_id, &self.app_state.db)
            .await?
        {
            return Ok(None);
        }
        let parsed = MessageSchema::validate(&message.raw_message)?;
        Ok(completion_from_content(
            &self.app_state.config.facets,
            message.chat_id,
            message_id,
            &parsed.content,
        )
        .approvals)
    }

    /// Claim an SSO token exchange; `false` when another replica or client
    /// already processed the same exchange.
    pub async fn claim_token_exchange(&self, exchange_id: &str) -> Result<bool, Report> {
        let cutoff = chrono::Utc::now() - chrono::Duration::hours(1);
        MsTeamsTokenExchanges::delete_many()
            .filter(ms_teams_token_exchanges::Column::CreatedAt.lt(cutoff))
            .exec(&self.app_state.db)
            .await?;
        let row = ms_teams_token_exchanges::ActiveModel {
            exchange_id: ActiveValue::Set(exchange_id.to_string()),
            ..Default::default()
        };
        let inserted = MsTeamsTokenExchanges::insert(row)
            .on_conflict(
                OnConflict::column(ms_teams_token_exchanges::Column::ExchangeId)
                    .do_nothing()
                    .to_owned(),
            )
            .exec_without_returning(&self.app_state.db)
            .await?;
        Ok(inserted > 0)
    }
}

fn teams_request_context() -> GenerationRequestContext {
    GenerationRequestContext {
        platform: Some(super::TEAMS_BOT_PLATFORM.to_string()),
        ..Default::default()
    }
}

/// Follow a generation's broadcast and forward it as [`GenerationUpdate`]s
/// until the stream ends. Holding `guard` tells the generation a client is
/// attached, exactly as an open SSE response does.
fn translate(
    chat_id: Uuid,
    mut events: broadcast::Receiver<StreamingEvent>,
    guard: Option<ClientStreamGuard>,
    lang: Lang,
    app_name: String,
    facets: FacetsConfig,
) -> mpsc::Receiver<GenerationUpdate> {
    let (tx, rx) = mpsc::channel(64);
    tokio::spawn(async move {
        let _guard = guard;
        let mut text = String::new();
        let mut text_index: Option<usize> = None;
        let mut tool_index: Option<usize> = None;
        let mut progress = progress::Progress::new(lang);
        let mut announced_message = None;
        let mut last_status = None;
        let mut tool_announced = false;
        loop {
            let event = events.recv().await;
            if matches!(
                &event,
                Ok(StreamingEvent::ToolCallProposed { .. }
                    | StreamingEvent::ToolCallUpdate { .. }
                    | StreamingEvent::ClientToolCall { .. })
            ) && !tool_announced
            {
                tool_announced = true;
                if tx.send(GenerationUpdate::ToolStarted).await.is_err() {
                    break;
                }
            }
            // Continuations can begin with deltas instead of a Started event.
            // Remember their exact message too, for the native Stop button.
            let message_id = match &event {
                Ok(
                    StreamingEvent::AssistantMessageStarted { message_id }
                    | StreamingEvent::TextDelta { message_id, .. }
                    | StreamingEvent::ReasoningDelta { message_id, .. }
                    | StreamingEvent::ToolCallProposed { message_id, .. }
                    | StreamingEvent::ToolCallUpdate { message_id, .. }
                    | StreamingEvent::ClientToolCall { message_id, .. },
                ) => Some(*message_id),
                _ => None,
            };
            if let Some(message_id) = message_id
                && announced_message != Some(message_id)
            {
                text.clear();
                text_index = None;
                tool_index = None;
                announced_message = Some(message_id);
                if tx
                    .send(GenerationUpdate::Started {
                        chat_id,
                        message_id,
                    })
                    .await
                    .is_err()
                {
                    break;
                }
            }
            // A tool boundary separates earlier narration from the answer
            // that follows it. Late updates from an older parallel tool must
            // not erase newer answer text.
            if let Ok(
                StreamingEvent::ToolCallProposed { content_index, .. }
                | StreamingEvent::ToolCallUpdate { content_index, .. }
                | StreamingEvent::ClientToolCall { content_index, .. },
            ) = &event
                && tool_index.is_none_or(|index| *content_index > index)
            {
                tool_index = Some(*content_index);
                if text_index.is_some_and(|index| index < *content_index) {
                    text.clear();
                    text_index = None;
                    if tx
                        .send(GenerationUpdate::Text(String::new()))
                        .await
                        .is_err()
                    {
                        break;
                    }
                }
            }
            let update = match event {
                Ok(StreamingEvent::UserMessageSaved { message_id, .. }) => {
                    GenerationUpdate::UserMessageSaved(message_id)
                }
                Ok(StreamingEvent::AssistantMessageStarted { .. }) => {
                    GenerationUpdate::Status(Msg::Working.text(lang).into())
                }
                Ok(StreamingEvent::ReasoningDelta { .. }) => GenerationUpdate::Status(
                    progress
                        .current()
                        .unwrap_or_else(|| Msg::Thinking.text(lang).into()),
                ),
                Ok(StreamingEvent::TextDelta {
                    content_index,
                    new_text,
                    ..
                }) => {
                    if tool_index.is_some_and(|index| content_index <= index) {
                        continue;
                    }
                    if text_index.is_some_and(|index| index != content_index) && !text.is_empty() {
                        text.push_str("\n\n");
                    }
                    text_index = Some(content_index);
                    text.push_str(&new_text);
                    GenerationUpdate::Text(text.clone())
                }
                Ok(StreamingEvent::ToolCallProposed {
                    tool_call_id,
                    tool_name,
                    ..
                }) => GenerationUpdate::Status(progress.tool(
                    tool_call_id,
                    &tool_name,
                    ToolCallStatus::Preparing,
                    None,
                    None,
                    None,
                )),
                Ok(StreamingEvent::ToolCallUpdate {
                    tool_call_id,
                    tool_name,
                    display,
                    status,
                    progress_message,
                    progress: completed,
                    total,
                    ..
                }) => GenerationUpdate::Status(
                    progress.tool(
                        tool_call_id,
                        // The tool's own name where the model called it by a
                        // name qualified with its server.
                        display
                            .as_ref()
                            .and_then(|display| display.tool_name.as_deref())
                            .unwrap_or(&tool_name),
                        status,
                        progress_message.as_deref(),
                        completed,
                        total,
                    ),
                ),
                Ok(StreamingEvent::ClientToolCall { .. }) => GenerationUpdate::Status(
                    Msg::NeedsAppProgress.fill(lang, &[("app", &app_name)]),
                ),
                Ok(StreamingEvent::AssistantMessageCompleted {
                    message_id,
                    content,
                    ..
                }) => GenerationUpdate::Completed(Box::new(completion_from_content(
                    &facets, chat_id, message_id, &content,
                ))),
                Ok(StreamingEvent::Error { error }) => {
                    GenerationUpdate::Failed(error_message(error.as_ref(), lang))
                }
                Ok(StreamingEvent::StreamEnd) => break,
                Ok(_) => continue,
                Err(broadcast::error::RecvError::Lagged(skipped)) => {
                    tracing::debug!(skipped, "Teams bot lagged behind generation events");
                    continue;
                }
                Err(broadcast::error::RecvError::Closed) => break,
            };
            let active_tools = matches!(update, GenerationUpdate::Text(_))
                .then(|| progress.current())
                .flatten();
            if let GenerationUpdate::Status(status) = &update {
                if last_status.as_ref() == Some(status) {
                    continue;
                }
                last_status = Some(status.clone());
            } else {
                last_status = None;
            }
            if tx.send(update).await.is_err() {
                break;
            }
            if let Some(status) = active_tools
                && tx.send(GenerationUpdate::Status(status)).await.is_err()
            {
                break;
            }
        }
    });
    rx
}

fn approval_display(display: crate::models::message::ToolDisplayMetadata) -> ToolDisplay {
    ToolDisplay {
        title: display.title,
        description: display.description.map(|text| {
            if display.description_truncated {
                format!("{text}…")
            } else {
                text
            }
        }),
    }
}

/// The server name saved with the request; rows saved before it existed show the id.
fn approval_source(
    display: Option<&crate::models::message::ToolDisplayMetadata>,
    server_id: &str,
) -> Option<String> {
    display
        .and_then(|display| display.server_name.clone())
        .or_else(|| Some(server_id.to_string()).filter(|id| !id.is_empty()))
}

fn completion_from_content(
    facets: &FacetsConfig,
    chat_id: Uuid,
    message_id: Uuid,
    content: &[ContentPart],
) -> Completion {
    let (text, earlier_text) = answer_text(content);
    // A client tool runs on the user's device, never in Teams, so its approval
    // is left to the Erato app instead of a card whose approval could not run it.
    let client_tool_approval = matches!(
        content.last(),
        Some(ContentPart::ToolApprovalRequest(request))
            if request.kind == ToolApprovalKind::ClientTool
    );
    let approvals = match content.last() {
        Some(ContentPart::ToolApprovalRequest(request)) if !client_tool_approval => {
            Some(PendingApprovalSet {
                message_id: message_id.to_string(),
                kind: match request.kind {
                    ToolApprovalKind::McpTool | ToolApprovalKind::ClientTool => {
                        ApprovalKind::McpTool
                    }
                    ToolApprovalKind::BuiltinTool => ApprovalKind::BuiltinTool,
                    ToolApprovalKind::DelegatedTask => ApprovalKind::DelegatedTask,
                    ToolApprovalKind::TaskPlan => ApprovalKind::TaskPlan,
                    ToolApprovalKind::ToolCallLimit => ApprovalKind::ToolCallLimit,
                },
                // A child waiting for a client is not a decision; it resumes
                // on its own once a client ran its call.
                items: request
                    .approval_items()
                    .into_iter()
                    .filter(|item| {
                        item.child
                            .as_ref()
                            .is_none_or(|child| child.waiting_for.is_none())
                    })
                    .map(|item| match item.child {
                        // A delegated task's item names the parent's delegation
                        // call; the decision is about the child's gated tool.
                        Some(child) => PendingApprovalItem {
                            approval_id: item.approval_id,
                            tool_name: child.tool_name,
                            source: approval_source(child.display.as_ref(), &child.mcp_server_id),
                            metadata: child.display.clone(),
                            display: child.display.map(approval_display),
                            input: child.input,
                            server_id: child.mcp_server_id,
                            // The call runs in the task's own chat.
                            tool_call_id: None,
                            question_id: Some(child.child_tool_call_id),
                            ..Default::default()
                        },
                        None => PendingApprovalItem {
                            approval_id: item.approval_id,
                            tool_name: item.tool_name,
                            source: approval_source(item.display.as_ref(), &request.mcp_server_id),
                            metadata: item.display.clone(),
                            display: item.display.map(approval_display),
                            input: item.input,
                            own_tool: request.kind == ToolApprovalKind::BuiltinTool,
                            budget: request.kind == ToolApprovalKind::ToolCallLimit,
                            server_id: request.mcp_server_id.clone(),
                            tool_call_id: (request.kind == ToolApprovalKind::McpTool)
                                .then_some(item.tool_call_id),
                            question_id: None,
                            card: None,
                        },
                    })
                    .collect(),
            })
            .filter(|set: &PendingApprovalSet| !set.items.is_empty())
        }
        _ => None,
    };
    Completion {
        chat_id,
        message_id,
        text,
        earlier_text,
        output_ids: since_earlier_stop(content)
            .iter()
            .filter_map(|part| match part {
                ContentPart::TextFilePointer(p) => Some(p.file_upload_id),
                ContentPart::ImageFilePointer(p) => Some(p.file_upload_id),
                ContentPart::AudioFilePointer(p) => Some(p.file_upload_id),
                _ => None,
            })
            .collect(),
        kept_ids: kept_documents(since_earlier_stop(content), content),
        approvals,
        needs_client: client_tool_approval
            || matches!(content.last(), Some(ContentPart::ClientToolPending(_))),
        reminders: super::reminders::turn_reminders(content),
        client_tasks: tasks_without_client(facets, content),
        tool_uses: content
            .iter()
            .filter_map(|part| match part {
                ContentPart::ToolUse(tool_use) => Some(tool_use.clone()),
                _ => None,
            })
            .collect(),
    }
}

fn kept_documents(parts: &[ContentPart], content: &[ContentPart]) -> Vec<Uuid> {
    fn names(value: &serde_json::Value, ids: &mut std::collections::HashSet<Uuid>) {
        match value {
            serde_json::Value::String(text) => {
                let id = text.strip_prefix("erato-file://").unwrap_or(text);
                if let Ok(id) = id.parse() {
                    ids.insert(id);
                }
            }
            serde_json::Value::Array(items) => items.iter().for_each(|item| names(item, ids)),
            serde_json::Value::Object(fields) => fields.values().for_each(|item| names(item, ids)),
            _ => {}
        }
    }
    let mut named = std::collections::HashSet::new();
    for part in content {
        if let ContentPart::ToolUse(tool_use) = part
            && let Some(output) = &tool_use.output
            && output.get("filesNotice").is_some()
        {
            names(output, &mut named);
        }
    }
    parts
        .iter()
        .filter_map(|part| match part {
            ContentPart::TextFilePointer(pointer) if named.contains(&pointer.file_upload_id) => {
                Some(pointer.file_upload_id)
            }
            _ => None,
        })
        .collect()
}

/// The parts a reply has not shown yet: those before an approval stop that
/// is not the last part were shown when the turn stopped there.
pub(super) fn since_earlier_stop(content: &[ContentPart]) -> &[ContentPart] {
    let last = content.len().saturating_sub(1);
    let start = content
        .iter()
        .enumerate()
        .rev()
        .find(|(index, part)| *index != last && matches!(part, ContentPart::ToolApprovalRequest(_)))
        .map_or(0, |(index, _)| index + 1);
    &content[start..]
}

/// The tasks that got no client tools because the turn did not come from the
/// client they need. Only that reason: while client tools are off for tasks,
/// the client could not run them either.
fn tasks_without_client(facets: &FacetsConfig, content: &[ContentPart]) -> Vec<ClientTask> {
    let start = content.len() - since_earlier_stop(content).len();
    // A task the earlier stop waited on had not finished when that reply was
    // shown; it finishes in its slot before the stop.
    let waited_on: std::collections::HashSet<String> =
        match start.checked_sub(1).map(|index| &content[index]) {
            Some(ContentPart::ToolApprovalRequest(request)) => request
                .approval_items()
                .into_iter()
                .map(|item| item.tool_call_id)
                .collect(),
            _ => Default::default(),
        };
    content
        .iter()
        .enumerate()
        .filter_map(|(index, part)| {
            let ContentPart::ToolUse(tool) = part else {
                return None;
            };
            if index < start && !waited_on.contains(&tool.tool_call_id) {
                return None;
            }
            let unavailable = tool
                .output
                .as_ref()?
                .pointer("/client_tools/unavailable")?
                .as_str()?;
            if tool.tool_name != erato_config::config::DELEGATE_TASK_TOOL_NAME
                || unavailable != crate::services::delegated_client_tools::NOT_FROM_HOST
            {
                return None;
            }
            let input = tool.input.as_ref()?;
            let facet_ids: Vec<String> = input
                .get("facet_ids")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect();
            let client = crate::services::delegated_client_tools::client_task_host(
                facets, &facet_ids,
            )
            .map(|host| match host {
                ClientToolHostContext::WordDocument => TaskClient::Word,
                ClientToolHostContext::OutlookMailbox => TaskClient::Outlook,
                ClientToolHostContext::DesktopSidecar => TaskClient::Chat,
            });
            Some(ClientTask {
                brief: input.get("task")?.as_str()?.to_string(),
                client,
            })
        })
        .collect()
}

/// Keep all assistant text, but present text after the last tool step as the
/// answer. Earlier text is disclosed separately, without guessing from its
/// wording whether it is merely narration or contains useful information.
fn answer_text(content: &[ContentPart]) -> (String, String) {
    let boundary = content.iter().rposition(|part| {
        matches!(
            part,
            ContentPart::ToolUse(_)
                | ContentPart::ToolApprovalRequest(_)
                | ContentPart::ToolApproval(_)
                | ContentPart::ToolRejection(_)
                | ContentPart::ClientToolPending(_)
        )
    });
    let join = |parts: &[ContentPart]| {
        parts
            .iter()
            .filter_map(|part| match part {
                ContentPart::Text(text) if !text.text.trim().is_empty() => Some(text.text.trim()),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n\n")
    };
    if let Some(index) = boundary {
        let answer = join(&content[index + 1..]);
        if !answer.is_empty() {
            return (answer, join(&content[..index]));
        }
    }
    // An approval pause or a tool-only completion may have no trailing answer.
    // Keep the existing text visible instead of hiding the only explanation.
    (join(content), String::new())
}

/// Why the answer failed: the bot's words for the kinds the web app words
/// too, else Erato's details, which are English only.
fn error_message(error: Option<&Value>, lang: Lang) -> String {
    let kind = match error
        .and_then(|error| error.get("error_type"))
        .and_then(Value::as_str)
    {
        Some("content_filter") => Some(Msg::ContentFiltered),
        Some("rate_limit") => Some(Msg::RateLimited),
        Some("hallucination_loop") => Some(Msg::RepetitionLoop),
        Some("budget_limit_reached") => Some(Msg::PersonalBudgetReached),
        _ => None,
    };
    let details = error.and_then(|error| {
        ["error_description", "message", "error"]
            .iter()
            .find_map(|key| error.get(*key).and_then(Value::as_str))
    });
    match (kind, details) {
        (Some(kind), _) => kind.text(lang),
        (None, Some(details)) if lang == Lang::En => details,
        (None, _) => Msg::AnswerNotGenerated.text(lang),
    }
    .to_string()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::message::{ContentPartToolApprovalRequest, ToolApprovalAnnotations};

    #[test]
    fn server_failures_become_retryable_without_their_details() {
        assert!(matches!(
            StartError::from(StreamRouteError::PlainText(
                axum::http::StatusCode::INTERNAL_SERVER_ERROR,
                "Failed to load chat for regeneration: connection reset".into(),
            )),
            StartError::Internal
        ));
        assert!(matches!(
            StartError::from(StreamRouteError::PlainText(
                axum::http::StatusCode::CONFLICT,
                STALE_REVISION_MESSAGE.into(),
            )),
            StartError::Refused(Msg::NotLatestQuestion)
        ));
        // A card posted before it named a task's question is posted afresh.
        assert!(matches!(
            StartError::from(StreamRouteError::PlainText(
                axum::http::StatusCode::CONFLICT,
                PAGE_OUT_OF_DATE_MESSAGE.into(),
            )),
            StartError::DecisionsMismatch
        ));
        assert!(matches!(
            StartError::from(StreamRouteError::PlainText(
                axum::http::StatusCode::BAD_REQUEST,
                "Chat is archived".into(),
            )),
            StartError::Rejected(reason) if reason == "Chat is archived"
        ));
    }

    #[test]
    fn erato_refusals_the_bot_knows_are_worded_by_the_bot() {
        for (message, expected) in [
            (ARCHIVED_CHAT_MESSAGE, Msg::ChatArchived),
            (DELEGATED_RUN_RUNNING_MESSAGE, Msg::TaskStillRunning),
        ] {
            let error = StartError::from(StreamRouteError::PlainText(
                axum::http::StatusCode::CONFLICT,
                message.into(),
            ));
            assert!(
                matches!(error, StartError::Refused(msg) if msg == expected),
                "{message}"
            );
        }
    }

    #[test]
    fn a_failed_answer_is_explained_without_english_details_in_german() {
        let rate_limit = json!({
            "error_type": "rate_limit",
            "error_description": "Requests to the ChatCompletions_Create Operation have exceeded the limit.",
        });
        assert_eq!(
            error_message(Some(&rate_limit), Lang::De),
            Msg::RateLimited.text(Lang::De)
        );
        assert_eq!(
            error_message(Some(&rate_limit), Lang::En),
            Msg::RateLimited.text(Lang::En)
        );
        let provider = json!({
            "error_type": "provider_error",
            "error_description": "upstream connect error",
        });
        assert_eq!(
            error_message(Some(&provider), Lang::En),
            "upstream connect error"
        );
        assert_eq!(
            error_message(Some(&provider), Lang::De),
            "Die Antwort konnte nicht erstellt werden."
        );
        assert_eq!(
            error_message(None, Lang::En),
            "The answer could not be generated."
        );
    }

    #[tokio::test]
    async fn translates_thinking_and_tool_progress_including_continuations() {
        let chat_id = Uuid::new_v4();
        let message_id = Uuid::new_v4();
        let (sender, receiver) = broadcast::channel(16);
        let mut updates = translate(
            chat_id,
            receiver,
            None,
            Lang::En,
            "Erato".into(),
            FacetsConfig::default(),
        );
        // A continuation need not repeat AssistantMessageStarted.
        sender
            .send(StreamingEvent::ReasoningDelta {
                message_id,
                content_index: 0,
                new_text: "private reasoning text".into(),
            })
            .unwrap();
        sender
            .send(StreamingEvent::ToolCallUpdate {
                message_id,
                content_index: 1,
                tool_call_id: "call".into(),
                tool_name: "read_file".into(),
                display: None,
                input: None,
                status: ToolCallStatus::InProgress,
                progress_message: Some("Reading page".into()),
                progress: Some(2.0),
                total: Some(3.0),
                output: None,
                result_details: None,
                allowed_by: None,
            })
            .unwrap();
        sender
            .send(StreamingEvent::ToolCallUpdate {
                message_id,
                content_index: 1,
                tool_call_id: "call".into(),
                tool_name: "read_file".into(),
                display: None,
                input: None,
                status: ToolCallStatus::Success,
                progress_message: None,
                progress: None,
                total: None,
                output: None,
                result_details: None,
                allowed_by: None,
            })
            .unwrap();
        sender
            .send(StreamingEvent::TextDelta {
                message_id,
                content_index: 2,
                new_text: "Answer".into(),
            })
            .unwrap();
        sender.send(StreamingEvent::StreamEnd).unwrap();
        assert!(
            matches!(updates.recv().await, Some(GenerationUpdate::Started { chat_id: c, message_id: m }) if c == chat_id && m == message_id)
        );
        assert!(
            matches!(updates.recv().await, Some(GenerationUpdate::Status(s)) if s == "Thinking…")
        );
        assert!(matches!(
            updates.recv().await,
            Some(GenerationUpdate::ToolStarted)
        ));
        assert!(
            matches!(updates.recv().await, Some(GenerationUpdate::Status(s)) if s.contains("Reading page (2/3)"))
        );
        assert!(
            matches!(updates.recv().await, Some(GenerationUpdate::Status(s)) if s.contains("Finished read_file"))
        );
        assert!(matches!(updates.recv().await, Some(GenerationUpdate::Text(s)) if s == "Answer"));
        assert!(updates.recv().await.is_none());
    }

    fn approval(kind: ToolApprovalKind) -> ContentPart {
        ContentPart::ToolApprovalRequest(ContentPartToolApprovalRequest {
            tool_call_id: "call-1".to_string(),
            tool_name: "search_sidecar_index".to_string(),
            display: None,
            mcp_server_id: "desktop".to_string(),
            input: json!({}),
            annotations: ToolApprovalAnnotations {
                read_only_hint: false,
                destructive_hint: true,
                idempotent_hint: false,
                open_world_hint: true,
            },
            preset: String::new(),
            allow_always: true,
            requested_at: String::new(),
            kind,
            approvals: Vec::new(),
            pending_tool_calls: Vec::new(),
            approval_scope: None,
        })
    }

    fn task_facets() -> FacetsConfig {
        let mut facets = FacetsConfig::default();
        for (id, host) in [
            ("doc_reader", ClientToolHostContext::WordDocument),
            ("mail_reader", ClientToolHostContext::OutlookMailbox),
            ("file_reader", ClientToolHostContext::DesktopSidecar),
        ] {
            facets.facets.insert(
                id.into(),
                crate::config::FacetConfig {
                    child_host_context: Some(host),
                    ..Default::default()
                },
            );
        }
        facets
    }

    /// A finished task named `call_id`, which got no client tools for
    /// `unavailable`.
    fn task(
        tool_name: &str,
        call_id: &str,
        brief: &str,
        facet: &str,
        unavailable: Option<&str>,
    ) -> ContentPart {
        let mut output = json!({"status": "completed", "result": "done"});
        if let Some(reason) = unavailable {
            output["client_tools"] = json!({"unavailable": reason});
        }
        ContentPart::ToolUse(crate::models::message::ToolUse {
            tool_call_id: call_id.into(),
            tool_name: tool_name.into(),
            input: Some(json!({"task": brief, "facet_ids": [facet]})),
            output: Some(output),
            ..Default::default()
        })
    }

    fn client_tasks(content: &[ContentPart]) -> Vec<(String, Option<TaskClient>)> {
        completion_from_content(&task_facets(), Uuid::nil(), Uuid::nil(), content)
            .client_tasks
            .into_iter()
            .map(|task| (task.brief, task.client))
            .collect()
    }

    fn named(brief: &str, client: Option<TaskClient>) -> (String, Option<TaskClient>) {
        (brief.to_string(), client)
    }

    #[test]
    fn a_task_without_its_client_is_named_only_when_the_turn_had_none() {
        use crate::services::delegated_client_tools::{NOT_ENABLED, NOT_FROM_HOST};
        let delegate = erato_config::config::DELEGATE_TASK_TOOL_NAME;
        let content = [
            task(
                delegate,
                "a",
                "Read my calendar\nfor next week",
                "mail_reader",
                Some(NOT_FROM_HOST),
            ),
            task(delegate, "b", "Look up the background", "research", None),
            // While client tools are off for tasks, the client could not run
            // them either.
            task(
                delegate,
                "c",
                "Read the document",
                "doc_reader",
                Some(NOT_ENABLED),
            ),
            task(
                "other_tool",
                "d",
                "Not a task",
                "doc_reader",
                Some(NOT_FROM_HOST),
            ),
            task(
                delegate,
                "e",
                "Search my files",
                "file_reader",
                Some(NOT_FROM_HOST),
            ),
            task(
                delegate,
                "f",
                "Summarize the draft",
                "doc_reader",
                Some(NOT_FROM_HOST),
            ),
            task(
                delegate,
                "g",
                "Facet since removed",
                "gone",
                Some(NOT_FROM_HOST),
            ),
        ];
        assert_eq!(
            client_tasks(&content),
            [
                named("Read my calendar\nfor next week", Some(TaskClient::Outlook)),
                named("Search my files", Some(TaskClient::Chat)),
                named("Summarize the draft", Some(TaskClient::Word)),
                named("Facet since removed", None),
            ]
        );
        let completion =
            completion_from_content(&task_facets(), Uuid::nil(), Uuid::nil(), &content);
        assert!(!completion.needs_client);
        assert!(completion.approvals.is_none());
    }

    #[test]
    fn a_task_shown_before_an_approval_stop_is_not_named_again() {
        use crate::services::delegated_client_tools::NOT_FROM_HOST;
        let delegate = erato_config::config::DELEGATE_TASK_TOOL_NAME;
        let first = task(
            delegate,
            "a",
            "Read my calendar",
            "mail_reader",
            Some(NOT_FROM_HOST),
        );
        assert_eq!(
            client_tasks(&[first.clone(), approval(ToolApprovalKind::McpTool)]),
            [named("Read my calendar", Some(TaskClient::Outlook))]
        );
        assert_eq!(
            client_tasks(&[
                first,
                approval(ToolApprovalKind::McpTool),
                task(
                    delegate,
                    "b",
                    "Search my files",
                    "file_reader",
                    Some(NOT_FROM_HOST)
                ),
            ]),
            [named("Search my files", Some(TaskClient::Chat))]
        );
    }

    #[test]
    fn a_task_that_waited_at_the_earlier_stop_is_named_once_it_finished() {
        use crate::models::message::ContentPartText;
        use crate::services::delegated_client_tools::NOT_FROM_HOST;
        let delegate = erato_config::config::DELEGATE_TASK_TOOL_NAME;
        // The stop carries the task's item "task-a"; the task's slot sits
        // before it and holds the task's result once it was approved.
        let parked = ContentPart::ToolUse(crate::models::message::ToolUse {
            tool_call_id: "task-a".into(),
            tool_name: delegate.into(),
            input: Some(json!({"task": "Read my calendar", "facet_ids": ["mail_reader"]})),
            output: Some(json!({"status": "input_required"})),
            ..Default::default()
        });
        let finished = task(
            delegate,
            "task-a",
            "Read my calendar",
            "mail_reader",
            Some(NOT_FROM_HOST),
        );
        let text = |text: &str| ContentPart::Text(ContentPartText { text: text.into() });
        assert!(client_tasks(&[parked, mixed_approval(ToolApprovalKind::McpTool)]).is_empty());
        assert_eq!(
            client_tasks(&[
                finished.clone(),
                mixed_approval(ToolApprovalKind::McpTool),
                text("Done"),
            ]),
            [named("Read my calendar", Some(TaskClient::Outlook))]
        );
        assert!(
            client_tasks(&[
                finished,
                mixed_approval(ToolApprovalKind::McpTool),
                text("Next"),
                approval(ToolApprovalKind::McpTool),
                text("Done"),
            ])
            .is_empty()
        );
    }

    #[test]
    fn a_document_a_call_kept_is_sent_only_when_the_answer_links_it() {
        let [kept, linked, old] = [Uuid::new_v4(), Uuid::new_v4(), Uuid::new_v4()];
        let call = |id: &str, output: serde_json::Value| {
            ContentPart::ToolUse(crate::models::message::ToolUse {
                tool_call_id: id.into(),
                tool_name: "render".into(),
                output: Some(output),
                ..Default::default()
            })
        };
        let pointer = |file_upload_id| {
            ContentPart::TextFilePointer(crate::models::message::ContentPartTextFilePointer {
                file_upload_id,
            })
        };
        let content = [
            call(
                "a",
                json!({"files": [{"fileId": kept}, {"fileReference": format!("erato-file://{linked}")}],
                       "filesNotice": "These files stay with this tool call."}),
            ),
            pointer(kept),
            pointer(linked),
            call("b", json!({"files": [{"fileId": old}]})),
            pointer(old),
            ContentPart::Text(format!("Here is [the deck](erato-file://{linked}).").into()),
        ];
        let completion =
            completion_from_content(&FacetsConfig::default(), Uuid::nil(), Uuid::nil(), &content);

        assert_eq!(
            completion.requested_ids(),
            std::collections::HashSet::from([linked, old])
        );
    }

    #[test]
    fn a_client_tool_approval_is_left_to_the_erato_app() {
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[approval(ToolApprovalKind::ClientTool)],
        );
        assert!(completion.approvals.is_none());
        assert!(completion.needs_client);
    }

    #[test]
    fn approval_card_uses_the_saved_descriptor_and_source() {
        let ContentPart::ToolApprovalRequest(mut request) = approval(ToolApprovalKind::McpTool)
        else {
            unreachable!()
        };
        request.display = Some(crate::models::message::ToolDisplayMetadata {
            title: "Search desktop".into(),
            title_translation_id: None,
            description: Some("Description".into()),
            description_truncated: true,
            server_name: None,
            client_namespace: None,
            tool_name: None,
            label: None,
            read_only: false,
            closed_world: false,
            plain_read: false,
        });
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[ContentPart::ToolApprovalRequest(request.clone())],
        );
        let approvals = completion.approvals.unwrap();
        let item = &approvals.items[0];
        assert_eq!(item.approval_id, "call-1");
        assert_eq!(item.tool_name, "search_sidecar_index");
        assert_eq!(item.source.as_deref(), Some("desktop"));
        let display = item.display.as_ref().unwrap();
        assert_eq!(display.title, "Search desktop");
        assert_eq!(display.description.as_deref(), Some("Description…"));

        if let Some(display) = request.display.as_mut() {
            display.server_name = Some("Desktop Search".into());
        }
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[ContentPart::ToolApprovalRequest(request)],
        );
        let approvals = completion.approvals.unwrap();
        assert_eq!(approvals.items[0].source.as_deref(), Some("Desktop Search"));

        let ContentPart::ToolApprovalRequest(mut mixed) = mixed_approval(ToolApprovalKind::McpTool)
        else {
            unreachable!()
        };
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[ContentPart::ToolApprovalRequest(mixed.clone())],
        );
        assert_eq!(
            completion.approvals.unwrap().items[1].source.as_deref(),
            Some("wiki")
        );
        mixed.approvals[1].child.as_mut().unwrap().display =
            Some(crate::models::message::ToolDisplayMetadata {
                title: "Publish page".into(),
                title_translation_id: None,
                description: None,
                description_truncated: false,
                server_name: Some("Team Wiki".into()),
                client_namespace: None,
                tool_name: None,
                label: None,
                read_only: false,
                closed_world: false,
                plain_read: false,
            });
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[ContentPart::ToolApprovalRequest(mixed)],
        );
        let approvals = completion.approvals.unwrap();
        assert_eq!(approvals.items[1].tool_name, "publish_page");
        assert_eq!(approvals.items[1].source.as_deref(), Some("Team Wiki"));
    }

    #[test]
    fn an_mcp_tool_approval_still_gets_a_card() {
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[approval(ToolApprovalKind::McpTool)],
        );
        let approvals = completion.approvals.expect("an approval card");
        assert_eq!(approvals.kind, ApprovalKind::McpTool);
        assert_eq!(approvals.items.len(), 1);
        assert!(!completion.needs_client);
    }

    /// A built-in tool's approval is answered in Teams, not left to the app,
    /// and only the turn's own call asks about the call in the user's words.
    #[test]
    fn a_builtin_tool_approval_gets_a_card_in_teams() {
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[mixed_approval(ToolApprovalKind::BuiltinTool)],
        );
        assert!(!completion.needs_client);
        let approvals = completion.approvals.expect("an approval card");
        assert_eq!(approvals.kind, ApprovalKind::BuiltinTool);
        let own: Vec<bool> = approvals.items.iter().map(|item| item.own_tool).collect();
        assert_eq!(own, [true, false]);
    }

    /// On the tool-call limit's card the limit's own item is the budget choice
    /// and a task's question stays an item of its own.
    #[test]
    fn a_tool_call_limit_card_keeps_its_tasks_question() {
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[mixed_approval(ToolApprovalKind::ToolCallLimit)],
        );
        let approvals = completion.approvals.expect("an approval card");
        assert_eq!(approvals.kind, ApprovalKind::ToolCallLimit);
        let budget: Vec<bool> = approvals.items.iter().map(|item| item.budget).collect();
        assert_eq!(budget, [true, false]);
        assert_eq!(approvals.items[1].tool_name, "publish_page");
    }

    /// The turn's own gated call with one parked child folded onto its part.
    fn mixed_approval(kind: ToolApprovalKind) -> ContentPart {
        let ContentPart::ToolApprovalRequest(mut request) = approval(kind) else {
            unreachable!()
        };
        request.approvals = request.approval_items();
        request
            .approvals
            .push(crate::models::message::ApprovalItem {
                approval_id: "task-a".to_string(),
                tool_call_id: "task-a".to_string(),
                tool_name: "delegate_task".to_string(),
                called_as: None,
                display: None,
                input: json!({"task": "Publish the page"}),
                child: Some(crate::models::message::ChildApprovalRef {
                    child_chat_id: Uuid::new_v4(),
                    child_message_id: Uuid::new_v4(),
                    child_tool_call_id: "child-call".to_string(),
                    tool_name: "publish_page".to_string(),
                    display: None,
                    mcp_server_id: "wiki".to_string(),
                    input: json!({"page": 1}),
                    annotations: ToolApprovalAnnotations {
                        read_only_hint: false,
                        destructive_hint: true,
                        idempotent_hint: false,
                        open_world_hint: true,
                    },
                    preset: "restrictive".to_string(),
                    requested_at: String::new(),
                    allow_always: Some(false),
                    kind: Some(ToolApprovalKind::McpTool),
                    waiting_for: None,
                    approval_scope: None,
                }),
                replaces_approval_id: None,
                follows: None,
            });
        ContentPart::ToolApprovalRequest(request)
    }

    #[test]
    fn waiting_items_get_no_card() {
        let ContentPart::ToolApprovalRequest(mut mixed) = mixed_approval(ToolApprovalKind::McpTool)
        else {
            unreachable!()
        };
        let mut waiting = mixed.approvals[1].clone();
        waiting.approval_id = "task-w".to_string();
        waiting.tool_call_id = "task-w".to_string();
        let child = waiting.child.as_mut().unwrap();
        child.kind = Some(ToolApprovalKind::ClientTool);
        child.waiting_for = Some(crate::models::message::ChildWaitingFor {
            host_context: "outlook_mailbox".to_string(),
            attempt_id: Uuid::new_v4(),
        });
        mixed.approvals.push(waiting.clone());
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[ContentPart::ToolApprovalRequest(mixed.clone())],
        );
        let ids: Vec<String> = completion
            .approvals
            .expect("the decidable items keep their card")
            .items
            .into_iter()
            .map(|item| item.approval_id)
            .collect();
        assert_eq!(ids, ["call-1", "task-a"]);

        mixed.kind = ToolApprovalKind::DelegatedTask;
        mixed.approvals = vec![waiting];
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[ContentPart::ToolApprovalRequest(mixed)],
        );
        assert!(completion.approvals.is_none());
        assert!(!completion.needs_client);
    }

    #[test]
    fn a_mixed_approval_lists_the_turns_call_and_each_child() {
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[mixed_approval(ToolApprovalKind::McpTool)],
        );
        let approvals = completion.approvals.expect("an approval card");
        assert_eq!(approvals.kind, ApprovalKind::McpTool);
        let items: Vec<(&str, &str, Option<&str>)> = approvals
            .items
            .iter()
            .map(|item| {
                (
                    item.approval_id.as_str(),
                    item.tool_name.as_str(),
                    item.source.as_deref(),
                )
            })
            .collect();
        assert_eq!(
            items,
            [
                ("call-1", "search_sidecar_index", Some("desktop")),
                ("task-a", "publish_page", Some("wiki")),
            ],
            "the child's item names the child's call, not the delegation"
        );
        assert_eq!(approvals.items[1].input, json!({"page": 1}));
        assert!(!completion.needs_client);
    }

    #[test]
    fn a_mixed_client_tool_approval_is_left_to_the_erato_app() {
        let completion = completion_from_content(
            &FacetsConfig::default(),
            Uuid::nil(),
            Uuid::nil(),
            &[mixed_approval(ToolApprovalKind::ClientTool)],
        );
        assert!(
            completion.approvals.is_none(),
            "Teams cannot run the turn's own call, so it decides none of the stop"
        );
        assert!(completion.needs_client);
    }

    #[test]
    fn answer_separates_earlier_text_without_discarding_it() {
        use crate::models::message::{ContentPartText, ToolUse};
        let text = |text: &str| ContentPart::Text(ContentPartText { text: text.into() });
        let tool = ContentPart::ToolUse(ToolUse::default());
        assert_eq!(
            answer_text(&[text("Plain answer")]),
            ("Plain answer".into(), "".into())
        );
        assert_eq!(
            answer_text(&[
                text("I will check."),
                tool.clone(),
                text("Useful intermediate finding"),
                tool.clone(),
                text("Final answer"),
                text("More answer")
            ]),
            (
                "Final answer\n\nMore answer".into(),
                "I will check.\n\nUseful intermediate finding".into()
            )
        );
        assert_eq!(
            answer_text(&[text("Explanation before a tool-only ending"), tool]),
            ("Explanation before a tool-only ending".into(), "".into())
        );
        assert_eq!(
            answer_text(&[
                text("Please approve this action"),
                approval(ToolApprovalKind::McpTool)
            ]),
            ("Please approve this action".into(), "".into())
        );
    }

    #[tokio::test]
    async fn tool_boundary_replaces_narration_and_late_progress_keeps_the_answer() {
        let message_id = Uuid::new_v4();
        let (sender, receiver) = broadcast::channel(16);
        let mut updates = translate(
            Uuid::new_v4(),
            receiver,
            None,
            Lang::En,
            "Erato".into(),
            FacetsConfig::default(),
        );
        let text = |index, text: &str| StreamingEvent::TextDelta {
            message_id,
            content_index: index,
            new_text: text.into(),
        };
        sender.send(text(0, "I am checking.")).unwrap();
        sender
            .send(StreamingEvent::ToolCallProposed {
                message_id,
                content_index: 1,
                tool_call_id: "read".into(),
                tool_name: "read_file".into(),
                input: None,
            })
            .unwrap();
        sender.send(text(2, "The result")).unwrap();
        sender
            .send(StreamingEvent::ToolCallUpdate {
                message_id,
                content_index: 1,
                tool_call_id: "read".into(),
                tool_name: "read_file".into(),
                display: None,
                status: ToolCallStatus::Success,
                input: None,
                output: None,
                result_details: None,
                allowed_by: None,
                progress_message: None,
                progress: None,
                total: None,
            })
            .unwrap();
        sender.send(text(2, " is ready.")).unwrap();
        sender.send(StreamingEvent::StreamEnd).unwrap();
        let mut texts = Vec::new();
        while let Some(update) = updates.recv().await {
            if let GenerationUpdate::Text(text) = update {
                texts.push(text);
            }
        }
        assert_eq!(
            texts,
            ["I am checking.", "", "The result", "The result is ready."]
        );
    }

    /// A call the model made by a name qualified with its server shows the
    /// tool's own name, which its display carries, in the progress line.
    #[tokio::test]
    async fn progress_names_a_qualified_call_by_the_tools_own_name() {
        let (sender, receiver) = broadcast::channel(16);
        let mut updates = translate(
            Uuid::new_v4(),
            receiver,
            None,
            Lang::En,
            "Erato".into(),
            FacetsConfig::default(),
        );
        sender
            .send(StreamingEvent::ToolCallUpdate {
                message_id: Uuid::new_v4(),
                content_index: 0,
                tool_call_id: "call".into(),
                tool_name: "crm_eu__search".into(),
                display: Some(crate::models::message::ToolDisplayMetadata {
                    title: "Search".into(),
                    title_translation_id: None,
                    description: None,
                    description_truncated: false,
                    server_name: Some("CRM EU".into()),
                    client_namespace: None,
                    tool_name: Some("search".into()),
                    label: None,
                    read_only: false,
                    closed_world: false,
                    plain_read: false,
                }),
                status: ToolCallStatus::InProgress,
                input: None,
                output: None,
                result_details: None,
                allowed_by: None,
                progress_message: None,
                progress: None,
                total: None,
            })
            .unwrap();
        sender.send(StreamingEvent::StreamEnd).unwrap();
        let mut statuses = Vec::new();
        while let Some(update) = updates.recv().await {
            if let GenerationUpdate::Status(status) = update {
                statuses.push(status);
            }
        }
        assert_eq!(statuses, ["Using search…"]);
    }
}
