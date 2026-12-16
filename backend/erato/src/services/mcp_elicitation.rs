//! URL-mode elicitation (MCP 2025-11-25, SEP-1036).
//!
//! A server whose `mcp_servers.<id>.elicitation.url` is set is told in
//! `initialize` that Erato handles `elicitation/create` with `mode: "url"`.
//! When such a request arrives while one of the server's tools runs, the
//! connection's handler ([`ConnectionElicitations`]) hands it to the chat
//! loop that made the call, which shows it to the person as an
//! `mcp_elicitation` event and registers it in [`registry`]. The person's
//! answer comes back through the registry and goes to the server as
//! `accept`, `decline` or `cancel`. `notifications/elicitation/complete`
//! marks the registry's entry completed, so the web app can close the page
//! it opened.
//!
//! Nothing here reaches the model: the request is never part of a tool
//! result or of any history the model is sent, and the URL is not stored with
//! the message (only its origin is, see [`ToolElicitationRecord`]).

use crate::models::message::{ElicitationOutcome, ToolElicitationRecord};
use crate::services::display_text::sanitize_display_text;
use rmcp::model::{ElicitResult, ElicitationAction, RequestId};
use rmcp::service::InboundStreamOrigin;
use serde::{Deserialize, Serialize};
use sqlx::types::Uuid;
use std::collections::HashMap;
use std::sync::{Arc, LazyLock, Mutex};
use std::time::Duration;
use tokio::sync::mpsc::UnboundedSender;
use tokio::sync::{oneshot, watch};
use tokio::time::Instant;
use tokio_util::sync::CancellationToken;
use utoipa::ToSchema;

/// The notification a server sends when the page it asked the person to open
/// is done.
pub const COMPLETE_NOTIFICATION: &str = "notifications/elicitation/complete";
/// The server's message is shown as its words, cleaned like other server
/// text and cut to this length, short enough that it cannot pass for the
/// card's own lines.
pub const MAX_MESSAGE_CHARS: usize = 500;
/// A longer URL is refused: no sign-in page needs one, and the person must be
/// able to read all of it before opening it.
pub const MAX_URL_BYTES: usize = 4 * 1024;
/// Elicitation ids are the server's; a longer one is refused.
const MAX_ELICITATION_ID_BYTES: usize = 256;
/// Accepted elicitations one connection waits to see completed; the oldest
/// is forgotten beyond this.
const MAX_OPEN_PER_CONNECTION: usize = 32;
/// How long an accepted elicitation may wait for its completion.
const OPEN_TTL: Duration = Duration::from_secs(60 * 60);
/// How long the registry keeps an entry, so a reloaded chat still finds it.
const TICKET_TTL: Duration = Duration::from_secs(60 * 60);
/// The connection gives up waiting this long after the registry's own
/// timeout, should the chat side be gone without saying so.
const ANSWER_GRACE: Duration = Duration::from_secs(30);
/// Requests the registry lets wait at once (for an answer, or accepted and
/// waiting for their completion), over all users. Past it, new requests are
/// answered `cancel`; no request is ever evicted for another. Finished
/// requests do not count.
const MAX_TICKETS: usize = 10_000;
/// Finished requests kept for their status (a reloaded card), the most
/// recent ones; older finished ones are forgotten first.
const MAX_FINISHED_KEPT: usize = 1_000;
/// New requests one server may show one user within `RATE_WINDOW`; more are
/// answered `cancel`. A server that ends its own requests at once cannot
/// flood the registry, and only its own user's requests are refused.
pub const MAX_NEW_PER_USER_AND_SERVER: usize = 10;
const RATE_WINDOW: Duration = Duration::from_secs(60);
/// Requests one user may have waiting for an answer at once, over all chats
/// and servers. Past it, new requests are declined.
pub const MAX_PENDING_PER_USER: usize = 4;

/// What a server asked for, as Erato will show it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UrlElicitationRequest {
    /// The server's id for this elicitation, used in its completion.
    pub elicitation_id: String,
    /// The server's words, display-cleaned.
    pub message: String,
    /// The page to open, an `http` or `https` URL without user info.
    pub url: url::Url,
}

impl UrlElicitationRequest {
    /// The request a server sent, or why it is refused.
    pub fn parse(elicitation_id: &str, message: &str, url: &str) -> Result<Self, &'static str> {
        if elicitation_id.is_empty() || elicitation_id.len() > MAX_ELICITATION_ID_BYTES {
            return Err("elicitationId must be 1 to 256 bytes");
        }
        if url.len() > MAX_URL_BYTES {
            return Err("url is too long");
        }
        let parsed = url::Url::parse(url).map_err(|_| "url must be a valid URL")?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err("url must be an http or https URL");
        }
        if !parsed.username().is_empty() || parsed.password().is_some() {
            return Err("url must not carry user info");
        }
        if parsed.host_str().is_none_or(str::is_empty) {
            return Err("url must name a host");
        }
        Ok(Self {
            elicitation_id: elicitation_id.to_owned(),
            message: sanitize_display_text(message, MAX_MESSAGE_CHARS).text,
            url: parsed,
        })
    }

    /// The page's origin, as the browser writes it.
    pub fn origin(&self) -> String {
        self.url.origin().ascii_serialization()
    }
}

/// The `_meta` key under which a server may say how the page ended, in
/// `notifications/elicitation/complete` (binary-runner-mcp's sign-in view).
pub const COMPLETION_OUTCOME_META: &str = "io.binary-runner/outcome";

/// How the page ended, as the server reported it with its completion.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum CompletionOutcome {
    /// The person finished on the page.
    Done,
    /// The page's link was opened elsewhere, and the server stopped.
    TakenOver,
    /// The server or the person stopped it.
    Cancelled,
    /// The page waited too long.
    TimedOut,
    /// The page failed.
    Failed,
    /// The server said nothing Erato knows: neither success nor failure.
    Unreported,
}

impl CompletionOutcome {
    /// The outcome in a completion's params: `_meta` under
    /// [`COMPLETION_OUTCOME_META`], else [`CompletionOutcome::Unreported`].
    pub fn of_params(params: Option<&serde_json::Value>) -> Self {
        Self::of_meta(params.and_then(|params| params.get("_meta")))
    }

    /// The outcome of a completion as the SDK hands it over: its `_meta`,
    /// which the SDK takes out of the params, else the params' own.
    pub fn of_notification(
        params: Option<&serde_json::Value>,
        meta: &serde_json::Map<String, serde_json::Value>,
    ) -> Self {
        if meta.contains_key(COMPLETION_OUTCOME_META) {
            Self::of_meta(Some(&serde_json::Value::Object(meta.clone())))
        } else {
            Self::of_params(params)
        }
    }

    fn of_meta(meta: Option<&serde_json::Value>) -> Self {
        match meta
            .and_then(|meta| meta.get(COMPLETION_OUTCOME_META))
            .and_then(serde_json::Value::as_str)
        {
            Some("done") => Self::Done,
            Some("taken_over") => Self::TakenOver,
            Some("cancelled") => Self::Cancelled,
            Some("timed_out") => Self::TimedOut,
            Some("failed") => Self::Failed,
            _ => Self::Unreported,
        }
    }
}

/// A request on its way from the connection to the chat loop that made the
/// call. Dropping it unanswered answers `cancel`.
#[derive(Debug)]
pub struct ElicitationPrompt {
    pub request: UrlElicitationRequest,
    pub answer: oneshot::Sender<ElicitationAction>,
    /// Becomes the outcome when the server reports the page ended.
    pub completed: watch::Receiver<Option<CompletionOutcome>>,
}

pub type ElicitationRoute = UnboundedSender<ElicitationPrompt>;

/// What a connection was configured with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ElicitationSettings {
    pub answer_timeout: Duration,
}

/// The elicitation side of one MCP connection: whether URL mode was
/// declared, which tool calls are running (and so can show a request), and
/// which accepted requests may still be completed.
#[derive(Debug, Default)]
pub struct ConnectionElicitations {
    settings: Option<ElicitationSettings>,
    routes: Mutex<HashMap<RequestId, ElicitationRoute>>,
    open: Mutex<HashMap<String, OpenElicitation>>,
}

#[derive(Debug)]
struct OpenElicitation {
    completed: watch::Sender<Option<CompletionOutcome>>,
    since: Instant,
}

/// Keeps a call's route while the call runs.
#[derive(Debug)]
pub struct ElicitationRegistration {
    connection: Arc<ConnectionElicitations>,
    request_id: RequestId,
}

impl Drop for ElicitationRegistration {
    fn drop(&mut self) {
        self.connection
            .routes
            .lock()
            .unwrap()
            .remove(&self.request_id);
    }
}

impl ConnectionElicitations {
    pub fn new(settings: Option<ElicitationSettings>) -> Self {
        Self {
            settings,
            ..Default::default()
        }
    }

    /// Whether URL mode is declared to the server.
    pub fn url_declared(&self) -> bool {
        self.settings.is_some()
    }

    /// Lets the call `request_id` show the requests the server makes while
    /// it runs, until the registration is dropped.
    pub fn register(
        self: &Arc<Self>,
        request_id: RequestId,
        route: ElicitationRoute,
    ) -> ElicitationRegistration {
        self.routes
            .lock()
            .unwrap()
            .insert(request_id.clone(), route);
        ElicitationRegistration {
            connection: self.clone(),
            request_id,
        }
    }

    /// The route of the call a request belongs to: the call whose response
    /// stream it arrived on, or, where the transport cannot tell (SSE, the
    /// standalone stream), the one call running if there is exactly one.
    fn route_for(&self, origin: Option<&InboundStreamOrigin>) -> Option<ElicitationRoute> {
        let routes = self.routes.lock().unwrap();
        match origin {
            Some(InboundStreamOrigin::OutboundRequest(id)) if routes.contains_key(id) => {
                routes.get(id).cloned()
            }
            Some(InboundStreamOrigin::OutboundRequest(_)) => None,
            _ if routes.len() == 1 => routes.values().next().cloned(),
            _ => None,
        }
    }

    /// Answers one `elicitation/create` with `mode: "url"`: asks the person
    /// through the call it belongs to and waits for their answer. Without a
    /// call to show it in, nobody can be asked, and the answer is `cancel`.
    pub async fn handle_url(
        &self,
        request: UrlElicitationRequest,
        origin: Option<&InboundStreamOrigin>,
        cancelled: CancellationToken,
    ) -> Result<ElicitResult, rmcp::ErrorData> {
        let Some(settings) = self.settings else {
            return Err(rmcp::ErrorData::invalid_params(
                "URL-mode elicitation was not declared to this server",
                None,
            ));
        };
        let Some(route) = self.route_for(origin) else {
            tracing::info!("URL elicitation outside a running tool call answered with cancel");
            return Ok(ElicitResult::new(ElicitationAction::Cancel));
        };
        let elicitation_id = request.elicitation_id.clone();
        let (completed_tx, completed_rx) = watch::channel(None);
        {
            let mut open = self.open.lock().unwrap();
            open.retain(|_, entry| entry.since.elapsed() < OPEN_TTL);
            if open.contains_key(&elicitation_id) {
                return Err(rmcp::ErrorData::invalid_params(
                    "elicitationId is already in use",
                    None,
                ));
            }
            if open.len() >= MAX_OPEN_PER_CONNECTION
                && let Some(oldest) = open
                    .iter()
                    .min_by_key(|(_, entry)| entry.since)
                    .map(|(id, _)| id.clone())
            {
                open.remove(&oldest);
            }
            open.insert(
                elicitation_id.clone(),
                OpenElicitation {
                    completed: completed_tx,
                    since: Instant::now(),
                },
            );
        }
        let (answer_tx, answer_rx) = oneshot::channel();
        let sent = route.send(ElicitationPrompt {
            request,
            answer: answer_tx,
            completed: completed_rx,
        });
        let action = if sent.is_err() {
            ElicitationAction::Cancel
        } else {
            tokio::select! {
                answer = answer_rx => answer.unwrap_or(ElicitationAction::Cancel),
                _ = cancelled.cancelled() => ElicitationAction::Cancel,
                _ = tokio::time::sleep(settings.answer_timeout + ANSWER_GRACE) => ElicitationAction::Cancel,
            }
        };
        if action != ElicitationAction::Accept {
            self.open.lock().unwrap().remove(&elicitation_id);
        }
        Ok(ElicitResult::new(action))
    }

    /// Handles `notifications/elicitation/complete`. Ids this connection does
    /// not wait for (unknown, declined or already completed) are ignored, as
    /// the specification requires.
    pub fn complete(&self, elicitation_id: &str, outcome: CompletionOutcome) -> bool {
        match self.open.lock().unwrap().remove(elicitation_id) {
            Some(open) => {
                let _ = open.completed.send(Some(outcome));
                true
            }
            None => false,
        }
    }

    /// Ends every route and pending completion, when the connection closes.
    pub fn clear(&self) {
        self.routes.lock().unwrap().clear();
        self.open.lock().unwrap().clear();
    }
}

/// Where a request stands, as the web app shows it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ElicitationStatus {
    /// Waiting for the person.
    Pending,
    /// The person opened the page; the server has not reported it done.
    Accepted,
    /// The person declined.
    Declined,
    /// Erato answered `cancel`: the response was stopped, the call ended or
    /// the server ended the request before the person answered.
    Cancelled,
    /// Nobody answered in time; Erato answered `cancel`.
    TimedOut,
    /// The server reported the page done.
    Completed,
}

impl ElicitationStatus {
    /// Whether the person may still answer.
    pub fn is_pending(self) -> bool {
        self == Self::Pending
    }

    /// Whether nothing more will change.
    pub fn is_final(self) -> bool {
        !matches!(self, Self::Pending | Self::Accepted)
    }

    fn outcome(self) -> ElicitationOutcome {
        match self {
            Self::Pending | Self::Cancelled => ElicitationOutcome::Cancelled,
            Self::Accepted | Self::Completed => ElicitationOutcome::Accepted,
            Self::Declined => ElicitationOutcome::Declined,
            Self::TimedOut => ElicitationOutcome::TimedOut,
        }
    }
}

/// The person's answer to a request.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub enum ElicitationAnswer {
    /// They opened the page.
    Accept,
    /// They declined.
    Decline,
    /// They dismissed the request without choosing.
    Cancel,
}

impl ElicitationAnswer {
    fn action(self) -> ElicitationAction {
        match self {
            Self::Accept => ElicitationAction::Accept,
            Self::Decline => ElicitationAction::Decline,
            Self::Cancel => ElicitationAction::Cancel,
        }
    }

    fn status(self) -> ElicitationStatus {
        match self {
            Self::Accept => ElicitationStatus::Accepted,
            Self::Decline => ElicitationStatus::Declined,
            Self::Cancel => ElicitationStatus::Cancelled,
        }
    }
}

/// Who a request was shown to, and where.
#[derive(Debug, Clone)]
pub struct ElicitationAudience {
    /// The user the chat belongs to; only they may answer or read it.
    pub owner: String,
    pub chat_id: Uuid,
    pub server_id: String,
    /// The origins whose pages may open inside the chat.
    pub inline_origins: Vec<String>,
    pub answer_timeout: Duration,
}

/// One request shown to a person, until it ends and a while after.
#[derive(Debug)]
pub struct ElicitationTicket {
    pub id: Uuid,
    pub owner: String,
    pub chat_id: Uuid,
    pub server_id: String,
    pub request: UrlElicitationRequest,
    status: watch::Sender<ElicitationStatus>,
    answer: Mutex<Option<oneshot::Sender<ElicitationAction>>>,
    /// How the page ended, once the server reported it.
    completion: Mutex<Option<CompletionOutcome>>,
    created: Instant,
    /// When the request ended, for the bounded history of finished ones.
    finished: Mutex<Option<Instant>>,
}

impl ElicitationTicket {
    pub fn status(&self) -> ElicitationStatus {
        *self.status.borrow()
    }

    /// How the page ended, once the server reported it.
    pub fn completion(&self) -> Option<CompletionOutcome> {
        *self.completion.lock().unwrap()
    }

    fn set_status(&self, status: ElicitationStatus) {
        if status.is_final() {
            self.finished
                .lock()
                .unwrap()
                .get_or_insert_with(Instant::now);
        }
        self.status.send_replace(status);
    }

    pub fn watch(&self) -> watch::Receiver<ElicitationStatus> {
        self.status.subscribe()
    }

    /// Answers the server, if nobody has yet, and records the answer.
    fn resolve(&self, action: ElicitationAction, status: ElicitationStatus) -> bool {
        let Some(answer) = self.answer.lock().unwrap().take() else {
            return false;
        };
        let _ = answer.send(action);
        self.set_status(status);
        true
    }

    /// The server reported the page ended. Before the person answered, the
    /// server has moved on, and it is answered `cancel`.
    fn complete(&self, outcome: CompletionOutcome) {
        if self.status().is_pending() {
            self.resolve(ElicitationAction::Cancel, ElicitationStatus::Cancelled);
        } else if self.status() == ElicitationStatus::Accepted {
            *self.completion.lock().unwrap() = Some(outcome);
            self.set_status(ElicitationStatus::Completed);
        }
    }

    /// The record kept with the call: no URL, only its origin.
    pub fn record(&self) -> ToolElicitationRecord {
        ToolElicitationRecord {
            elicitation_id: self.id,
            server_id: self.server_id.clone(),
            message: self.request.message.clone(),
            origin: self.request.origin(),
            outcome: self.status().outcome(),
        }
    }
}

/// What the card may show of the page before the person opens it: never the
/// URL itself, whose path or query may hold a one-time token that lets
/// whoever opens it first take over the page (a sign-in). The URL is handed
/// to its owner only when they open it, by the answer endpoint.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub struct ElicitationPage {
    /// `http` or `https`.
    pub scheme: String,
    /// The host as the URL parser reads it: lowercase, punycode (`xn--`) for
    /// a non-ASCII name, IPv6 addresses in brackets.
    pub host: String,
    /// The port, when not the scheme's default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schema(nullable = false)]
    pub port: Option<u16>,
    /// The page's origin, as the browser writes it.
    pub origin: String,
    /// The whole URL as the card shows it: query values decoded, and every
    /// path segment, query value or fragment that looks like a token (20
    /// or more base64url or hex characters with a digit or mixed case)
    /// replaced with `••••`. A query value that is itself a URL stays
    /// readable, its own tokens masked.
    pub display_url: String,
    /// Whether anything was masked.
    pub masked: bool,
    /// The origins of URLs in the query (a redirect such as
    /// `google.com/url?q=https://evil.example/`): where the link forwards.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub forwards_to: Vec<String>,
}

/// Shown in place of a token.
pub const TOKEN_MASK: &str = "••••";
const MIN_TOKEN_CHARS: usize = 20;
const MAX_FORWARDS: usize = 3;

/// Whether `text` looks like a token: long, of base64url, base64 or hex
/// characters only, with a digit or with both cases.
fn looks_like_token(text: &str) -> bool {
    text.chars().count() >= MIN_TOKEN_CHARS
        && text.chars().all(|c| {
            c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | '~' | '+' | '/' | '=')
        })
        && (text.chars().any(|c| c.is_ascii_digit())
            || (text.chars().any(|c| c.is_ascii_uppercase())
                && text.chars().any(|c| c.is_ascii_lowercase())))
}

/// What a query or fragment reads as: `key=value` pairs, decoded, tokens
/// masked, URLs in values kept (masked themselves) and recorded.
fn display_pairs(pairs: &str, masked: &mut bool, forwards: &mut Vec<String>, depth: u8) -> String {
    url::form_urlencoded::parse(pairs.as_bytes())
        .map(|(key, value)| {
            let key = if looks_like_token(&key) {
                *masked = true;
                TOKEN_MASK.to_string()
            } else {
                key.into_owned()
            };
            let value = match url::Url::parse(&value) {
                Ok(inner) if matches!(inner.scheme(), "http" | "https") && inner.has_host() => {
                    let origin = inner.origin().ascii_serialization();
                    if !forwards.contains(&origin) && forwards.len() < MAX_FORWARDS {
                        forwards.push(origin);
                    }
                    if depth == 0 {
                        display_url(&inner, masked, forwards, depth + 1)
                    } else {
                        *masked = true;
                        TOKEN_MASK.to_string()
                    }
                }
                _ if looks_like_token(&value) => {
                    *masked = true;
                    TOKEN_MASK.to_string()
                }
                _ => value.into_owned(),
            };
            if value.is_empty() {
                key
            } else {
                format!("{key}={value}")
            }
        })
        .collect::<Vec<_>>()
        .join("&")
}

fn display_url(url: &url::Url, masked: &mut bool, forwards: &mut Vec<String>, depth: u8) -> String {
    let mut shown = format!("{}://{}", url.scheme(), url.host_str().unwrap_or_default());
    if let Some(port) = url.port() {
        shown.push_str(&format!(":{port}"));
    }
    let path = url
        .path()
        .split('/')
        .map(|segment| {
            let decoded = url::form_urlencoded::parse(format!("s={segment}").as_bytes())
                .next()
                .map(|(_, value)| value.into_owned())
                .unwrap_or_default();
            if looks_like_token(segment) || looks_like_token(&decoded) {
                *masked = true;
                TOKEN_MASK.to_string()
            } else {
                segment.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join("/");
    shown.push_str(&path);
    if let Some(query) = url.query() {
        shown.push('?');
        shown.push_str(&display_pairs(query, masked, forwards, depth));
    }
    if let Some(fragment) = url.fragment() {
        shown.push('#');
        if fragment.contains('=') {
            shown.push_str(&display_pairs(fragment, masked, forwards, depth));
        } else if looks_like_token(fragment) {
            *masked = true;
            shown.push_str(TOKEN_MASK);
        } else {
            shown.push_str(fragment);
        }
    }
    shown
}

impl ElicitationPage {
    pub fn of(url: &url::Url) -> Self {
        let mut masked = false;
        let mut forwards_to = Vec::new();
        let display_url = display_url(url, &mut masked, &mut forwards_to, 0);
        Self {
            scheme: url.scheme().to_owned(),
            host: url.host_str().unwrap_or_default().to_owned(),
            port: url.port(),
            origin: url.origin().ascii_serialization(),
            display_url,
            masked,
            forwards_to,
        }
    }
}

/// Sent when an MCP server asks the person to open a page while one of its
/// tools runs (URL elicitation, MCP 2025-11-25). The web app shows it on a
/// card it draws itself, outside any frame; nothing opens until the person
/// clicks. The event never carries the URL: the answer
/// `POST /me/mcp-elicitations/{elicitation_id}/answer` with `accept` returns
/// it to the request's owner. The request's state is read from
/// `GET /me/mcp-elicitations/{elicitation_id}`. The model never sees it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ToSchema)]
#[serde(rename_all = "snake_case")]
pub struct MessageSubmitStreamingResponseMcpElicitation {
    pub message_id: Uuid,
    /// The call that is waiting for the answer.
    pub tool_call_id: String,
    /// Erato's id for the request.
    pub elicitation_id: Uuid,
    pub server_id: String,
    /// The server's name as the chat shows it.
    pub server_name: String,
    /// The server's words, display-cleaned. Show them as the server's.
    pub message: String,
    /// Where the page is, without its path or query.
    pub page: ElicitationPage,
    /// Whether the page's origin is one of the server's `inline_origins`, so
    /// that it may open inside the chat. Otherwise only in a new tab.
    pub inline_allowed: bool,
    /// How long the request waits for an answer, in milliseconds from when it
    /// was sent.
    pub answer_timeout_ms: u64,
}

impl MessageSubmitStreamingResponseMcpElicitation {
    /// The event that shows `ticket` in message `message_id`.
    pub fn new(
        ticket: &ElicitationTicket,
        audience: &ElicitationAudience,
        server_name: &str,
        message_id: Uuid,
        tool_call_id: &str,
    ) -> Self {
        let page = ElicitationPage::of(&ticket.request.url);
        Self {
            message_id,
            tool_call_id: tool_call_id.to_owned(),
            elicitation_id: ticket.id,
            server_id: ticket.server_id.clone(),
            server_name: server_name.to_owned(),
            message: ticket.request.message.clone(),
            inline_allowed: audience.inline_origins.contains(&page.origin),
            page,
            answer_timeout_ms: u64::try_from(audience.answer_timeout.as_millis())
                .unwrap_or(u64::MAX),
        }
    }
}

/// Why an answer was not taken.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AnswerRefused {
    /// No such request here (it may live on another replica, or be gone), or
    /// not the caller's.
    Unknown,
    /// It was answered or ended already.
    Settled(ElicitationStatus),
}

/// A taken answer.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answered {
    pub status: ElicitationStatus,
    /// The page to open, for an `accept` only: handed to the request's owner
    /// here and nowhere else.
    pub url: Option<String>,
}

/// Every request shown on this replica. Requests live in memory only: they
/// belong to a tool call that runs here.
#[derive(Debug, Default)]
pub struct ElicitationRegistry {
    tickets: Mutex<HashMap<Uuid, Arc<ElicitationTicket>>>,
    /// When each user and server's recent requests arrived, for the rate
    /// limit.
    recent: Mutex<HashMap<(String, String), std::collections::VecDeque<Instant>>>,
}

static REGISTRY: LazyLock<ElicitationRegistry> = LazyLock::new(ElicitationRegistry::default);

/// This replica's requests.
pub fn registry() -> &'static ElicitationRegistry {
    &REGISTRY
}

impl ElicitationRegistry {
    /// Registers a request shown to `audience.owner` and starts its timeout
    /// and its completion watch. A request past the owner's or the replica's
    /// limit is given back, for the caller to decline: no request is ever
    /// evicted for another.
    pub fn open(
        &self,
        audience: &ElicitationAudience,
        prompt: ElicitationPrompt,
    ) -> Result<Arc<ElicitationTicket>, Box<ElicitationPrompt>> {
        let ticket = {
            let mut tickets = self.tickets.lock().unwrap();
            tickets.retain(|_, ticket| ticket.created.elapsed() < TICKET_TTL);
            // Finished requests are kept only as a bounded history.
            let mut finished: Vec<(Instant, Uuid)> = tickets
                .values()
                .filter_map(|ticket| {
                    let finished = *ticket.finished.lock().unwrap();
                    finished.map(|at| (at, ticket.id))
                })
                .collect();
            if finished.len() > MAX_FINISHED_KEPT {
                finished.sort();
                for (_, id) in &finished[..finished.len() - MAX_FINISHED_KEPT] {
                    tickets.remove(id);
                }
            }
            let waiting = tickets
                .values()
                .filter(|ticket| !ticket.status().is_final())
                .count();
            let pending_for_owner = tickets
                .values()
                .filter(|ticket| ticket.owner == audience.owner && ticket.status().is_pending())
                .count();
            if waiting >= MAX_TICKETS
                || pending_for_owner >= MAX_PENDING_PER_USER
                || !self.within_rate(audience)
            {
                return Err(Box::new(prompt));
            }
            let ElicitationPrompt {
                request,
                answer,
                completed,
            } = prompt;
            let ticket = Arc::new(ElicitationTicket {
                id: Uuid::new_v4(),
                owner: audience.owner.clone(),
                chat_id: audience.chat_id,
                server_id: audience.server_id.clone(),
                request,
                status: watch::channel(ElicitationStatus::Pending).0,
                answer: Mutex::new(Some(answer)),
                completion: Mutex::new(None),
                created: Instant::now(),
                finished: Mutex::new(None),
            });
            tickets.insert(ticket.id, ticket.clone());
            (ticket, completed)
        };
        let (ticket, mut completed) = ticket;
        let watched = Arc::downgrade(&ticket);
        let timeout = audience.answer_timeout;
        tokio::spawn(async move {
            let deadline = tokio::time::sleep(timeout);
            let expiry = tokio::time::sleep(TICKET_TTL);
            tokio::pin!(deadline, expiry);
            let mut timed = false;
            loop {
                tokio::select! {
                    _ = &mut deadline, if !timed => {
                        timed = true;
                        if let Some(ticket) = watched.upgrade() {
                            ticket.resolve(ElicitationAction::Cancel, ElicitationStatus::TimedOut);
                        }
                    }
                    changed = completed.changed() => {
                        if changed.is_err() {
                            break;
                        }
                        let outcome = *completed.borrow_and_update();
                        if let Some(outcome) = outcome {
                            if let Some(ticket) = watched.upgrade() {
                                ticket.complete(outcome);
                            }
                            break;
                        }
                    }
                    _ = &mut expiry => break,
                }
                if watched
                    .upgrade()
                    .is_none_or(|ticket| ticket.status().is_final())
                {
                    break;
                }
            }
        });
        Ok(ticket)
    }

    /// Counts a new request of `audience`'s user and server, if it is within
    /// [`MAX_NEW_PER_USER_AND_SERVER`] per [`RATE_WINDOW`].
    fn within_rate(&self, audience: &ElicitationAudience) -> bool {
        let mut recent = self.recent.lock().unwrap();
        let now = Instant::now();
        recent.retain(|_, times| {
            times.retain(|at| now.duration_since(*at) < RATE_WINDOW);
            !times.is_empty()
        });
        let times = recent
            .entry((audience.owner.clone(), audience.server_id.clone()))
            .or_default();
        if times.len() >= MAX_NEW_PER_USER_AND_SERVER {
            return false;
        }
        times.push_back(now);
        true
    }

    /// The caller's request `id`.
    pub fn get(&self, id: Uuid, owner: &str) -> Option<Arc<ElicitationTicket>> {
        self.tickets
            .lock()
            .unwrap()
            .get(&id)
            .filter(|ticket| ticket.owner == owner)
            .cloned()
    }

    /// Takes the person's answer to request `id` of chat `chat_id`. For an
    /// `accept`, the answer carries the page's URL: only its owner gets it,
    /// and only by opening it.
    pub fn answer(
        &self,
        id: Uuid,
        owner: &str,
        chat_id: Uuid,
        answer: ElicitationAnswer,
    ) -> Result<Answered, AnswerRefused> {
        let ticket = self
            .get(id, owner)
            .filter(|ticket| ticket.chat_id == chat_id)
            .ok_or(AnswerRefused::Unknown)?;
        if ticket.resolve(answer.action(), answer.status()) {
            Ok(Answered {
                status: ticket.status(),
                url: (answer == ElicitationAnswer::Accept).then(|| ticket.request.url.to_string()),
            })
        } else {
            Err(AnswerRefused::Settled(ticket.status()))
        }
    }
}

/// The requests one tool call showed. When it is dropped (the call ended,
/// failed or was stopped), any still waiting for the person are answered
/// `cancel`.
#[derive(Debug, Default)]
pub struct CallElicitations {
    tickets: Vec<Arc<ElicitationTicket>>,
}

impl CallElicitations {
    /// Shows a request of this call, if it may be shown: one call has at most
    /// one request waiting for the person, and the user, the server and the
    /// replica have their limits ([`ElicitationRegistry::open`]). Any other
    /// request is answered `cancel` at once: nobody was asked.
    pub fn admit(
        &mut self,
        registry: &ElicitationRegistry,
        audience: &ElicitationAudience,
        prompt: ElicitationPrompt,
    ) -> Option<Arc<ElicitationTicket>> {
        let refused = if self.has_pending() {
            prompt
        } else {
            match registry.open(audience, prompt) {
                Ok(ticket) => {
                    self.tickets.push(ticket.clone());
                    return Some(ticket);
                }
                Err(prompt) => *prompt,
            }
        };
        tracing::info!(
            server_id = %audience.server_id,
            "Cancelled a URL elicitation past a limit; the person was not asked"
        );
        // Nobody was asked: `cancel`, never a `decline` the person did not give.
        let _ = refused.answer.send(ElicitationAction::Cancel);
        None
    }

    pub fn is_empty(&self) -> bool {
        self.tickets.is_empty()
    }

    /// Whether a request of this call still waits for the person.
    pub fn has_pending(&self) -> bool {
        self.tickets
            .iter()
            .any(|ticket| ticket.status().is_pending())
    }

    /// What the call keeps of its requests.
    pub fn records(&self) -> Vec<ToolElicitationRecord> {
        self.tickets.iter().map(|ticket| ticket.record()).collect()
    }

    /// Answers `cancel` to every request still waiting for the person.
    pub fn cancel_pending(&self) {
        for ticket in &self.tickets {
            ticket.resolve(ElicitationAction::Cancel, ElicitationStatus::Cancelled);
        }
    }
}

impl Drop for CallElicitations {
    fn drop(&mut self) {
        self.cancel_pending();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn request(url: &str) -> UrlElicitationRequest {
        UrlElicitationRequest::parse("e-1", "Sign in", url).unwrap()
    }

    fn audience(timeout: Duration) -> ElicitationAudience {
        ElicitationAudience {
            owner: "user-a".into(),
            chat_id: Uuid::new_v4(),
            server_id: "browser".into(),
            inline_origins: vec![],
            answer_timeout: timeout,
        }
    }

    fn make_prompt(
        url: &str,
    ) -> (
        ElicitationPrompt,
        oneshot::Receiver<ElicitationAction>,
        watch::Sender<Option<CompletionOutcome>>,
    ) {
        let (answer, answered) = oneshot::channel();
        let (completed_tx, completed) = watch::channel(None);
        (
            ElicitationPrompt {
                request: request(url),
                answer,
                completed,
            },
            answered,
            completed_tx,
        )
    }

    #[test]
    fn only_plain_http_urls_are_taken() {
        for valid in [
            "http://127.0.0.1:8765/view/abc",
            "https://login.example.net/view?t=1",
        ] {
            assert!(
                UrlElicitationRequest::parse("e", "m", valid).is_ok(),
                "{valid}"
            );
        }
        for invalid in [
            "javascript:alert(1)",
            "data:text/html,x",
            "file:///etc/passwd",
            "ftp://example.net/",
            "https://user:pw@example.net/",
            "https://user@example.net/",
            "not a url",
            "/relative",
        ] {
            assert!(
                UrlElicitationRequest::parse("e", "m", invalid).is_err(),
                "{invalid}"
            );
        }
        let long = format!("https://example.net/{}", "a".repeat(MAX_URL_BYTES));
        assert!(UrlElicitationRequest::parse("e", "m", &long).is_err());
        assert!(UrlElicitationRequest::parse("", "m", "https://example.net").is_err());
        // The server's words are cleaned like other server text.
        let parsed =
            UrlElicitationRequest::parse("e", "Sign\u{202E} in\u{200B}", "https://a.example")
                .unwrap();
        assert_eq!(parsed.message, "Sign in");
        assert_eq!(parsed.origin(), "https://a.example");
    }

    #[tokio::test]
    async fn the_answer_reaches_the_server_once_and_only_from_the_owner() {
        let (prompt, answered, _completed) = make_prompt("https://login.example.net/v/1");
        let registry = ElicitationRegistry::default();
        let ticket = registry
            .open(&audience(Duration::from_secs(60)), prompt)
            .unwrap();
        assert_eq!(
            registry.answer(
                ticket.id,
                "user-b",
                ticket.chat_id,
                ElicitationAnswer::Accept
            ),
            Err(AnswerRefused::Unknown)
        );
        assert_eq!(
            registry.answer(
                ticket.id,
                "user-a",
                Uuid::new_v4(),
                ElicitationAnswer::Accept
            ),
            Err(AnswerRefused::Unknown)
        );
        // Declining hands out no URL.
        assert_eq!(
            registry.answer(
                ticket.id,
                "user-a",
                ticket.chat_id,
                ElicitationAnswer::Decline
            ),
            Ok(Answered {
                status: ElicitationStatus::Declined,
                url: None
            })
        );
        assert_eq!(answered.await.unwrap(), ElicitationAction::Decline);
        assert_eq!(
            registry.answer(
                ticket.id,
                "user-a",
                ticket.chat_id,
                ElicitationAnswer::Accept
            ),
            Err(AnswerRefused::Settled(ElicitationStatus::Declined))
        );
        assert_eq!(ticket.record().outcome, ElicitationOutcome::Declined);
        assert_eq!(ticket.record().origin, "https://login.example.net");
    }

    #[tokio::test]
    async fn only_the_owner_s_accept_hands_out_the_url() {
        let (prompt, answered, _completed) =
            make_prompt("https://login.example.net/view/k3J9xQ2mZ8vR4tY7wP1nB6cH?next=1");
        let registry = ElicitationRegistry::default();
        let audience = audience(Duration::from_secs(60));
        let ticket = registry.open(&audience, prompt).unwrap();
        // The card's event carries where the page is, never the URL.
        let event = MessageSubmitStreamingResponseMcpElicitation::new(
            &ticket,
            &audience,
            "Browser",
            Uuid::new_v4(),
            "call-1",
        );
        let shown = serde_json::to_string(&event).unwrap();
        assert!(!shown.contains("k3J9xQ2mZ8vR4tY7wP1nB6cH"), "{shown}");
        assert_eq!(
            event.page,
            ElicitationPage {
                scheme: "https".into(),
                host: "login.example.net".into(),
                port: None,
                origin: "https://login.example.net".into(),
                display_url: "https://login.example.net/view/••••?next=1".into(),
                masked: true,
                forwards_to: vec![],
            }
        );
        assert_eq!(
            registry.answer(
                ticket.id,
                "user-a",
                ticket.chat_id,
                ElicitationAnswer::Accept
            ),
            Ok(Answered {
                status: ElicitationStatus::Accepted,
                url: Some("https://login.example.net/view/k3J9xQ2mZ8vR4tY7wP1nB6cH?next=1".into()),
            })
        );
        assert_eq!(answered.await.unwrap(), ElicitationAction::Accept);
        // Once only: a second accept gets nothing.
        assert_eq!(
            registry.answer(
                ticket.id,
                "user-a",
                ticket.chat_id,
                ElicitationAnswer::Accept
            ),
            Err(AnswerRefused::Settled(ElicitationStatus::Accepted))
        );
        let record = serde_json::to_string(&ticket.record()).unwrap();
        assert!(!record.contains("k3J9xQ2mZ8vR4tY7wP1nB6cH"), "{record}");
    }

    fn shown(url: &str) -> ElicitationPage {
        ElicitationPage::of(&url::Url::parse(url).unwrap())
    }

    #[test]
    fn the_card_shows_the_whole_url_with_tokens_masked() {
        // binary-runner-mcp's view: the one-time token is masked.
        let view = shown("http://127.0.0.1:8765/view/k3J9xQ2mZ8vR4tY7wP1nB6cH5dF0gL2s");
        assert_eq!(view.display_url, "http://127.0.0.1:8765/view/••••");
        assert!(view.masked);
        assert!(view.forwards_to.is_empty());
        // A redirect stays readable, and says where it forwards.
        let redirect = shown(
            "https://www.google.com/url?q=https://evil.example/login&sa=D&usg=AOvVaw3x9Kq2mZ8vR4tY7wP1nB6c",
        );
        assert_eq!(
            redirect.display_url,
            "https://www.google.com/url?q=https://evil.example/login&sa=D&usg=••••"
        );
        assert_eq!(redirect.forwards_to, ["https://evil.example"]);
        // An encoded redirect too, with its own tokens masked.
        let oauth = shown(
            "https://login.example.net/oauth/authorize?client_id=chat-app&redirect_uri=https%3A%2F%2Fapp.example.com%2Fcb%3Fs%3D8fK2mQ9xZ3vR7tY1wP4nB6cH&state=Zm9vYmFyYmF6cXV4MTIzNDU2Nzg5",
        );
        assert_eq!(
            oauth.display_url,
            "https://login.example.net/oauth/authorize?client_id=chat-app&redirect_uri=https://app.example.com/cb?s=••••&state=••••"
        );
        assert_eq!(oauth.forwards_to, ["https://app.example.com"]);
        // Ordinary addresses are shown as they are.
        for (url, display) in [
            (
                "https://www.linkedin.com/login",
                "https://www.linkedin.com/login",
            ),
            (
                "https://login.example.net/account/settings-and-privacy?lang=de",
                "https://login.example.net/account/settings-and-privacy?lang=de",
            ),
            ("https://example.com/", "https://example.com/"),
        ] {
            let page = shown(url);
            assert_eq!(page.display_url, display);
            assert!(!page.masked, "{url}");
        }
        // A token in the fragment, alone or as a parameter.
        assert_eq!(
            shown("https://a.example/cb#access_token=eyJhbGciOiJIUzI1NiJ9.e30.abc123&x=1")
                .display_url,
            "https://a.example/cb#access_token=••••&x=1"
        );
    }

    #[test]
    fn the_completion_outcome_comes_from_meta_and_is_never_assumed() {
        let outcome = |params: serde_json::Value| CompletionOutcome::of_params(Some(&params));
        for (value, expected) in [
            ("done", CompletionOutcome::Done),
            ("taken_over", CompletionOutcome::TakenOver),
            ("cancelled", CompletionOutcome::Cancelled),
            ("timed_out", CompletionOutcome::TimedOut),
            ("failed", CompletionOutcome::Failed),
            ("something_new", CompletionOutcome::Unreported),
        ] {
            assert_eq!(
                outcome(
                    serde_json::json!({"elicitationId": "e", "_meta": {COMPLETION_OUTCOME_META: value}})
                ),
                expected,
                "{value}"
            );
        }
        assert_eq!(
            outcome(serde_json::json!({"elicitationId": "e"})),
            CompletionOutcome::Unreported
        );
        assert_eq!(
            CompletionOutcome::of_params(None),
            CompletionOutcome::Unreported
        );
    }

    #[tokio::test(start_paused = true)]
    async fn a_server_cannot_flood_one_user_and_never_the_others() {
        let registry = ElicitationRegistry::default();
        let audience = audience(Duration::from_secs(60));
        // A server that ends each request at once, the next right after.
        for index in 0..MAX_NEW_PER_USER_AND_SERVER {
            let (prompt, _answered, _c) = make_prompt(&format!("https://a.example/{index}"));
            let ticket = registry.open(&audience, prompt).unwrap();
            ticket.complete(CompletionOutcome::Done);
        }
        let (prompt, _answered, _c) = make_prompt("https://a.example/over");
        assert!(registry.open(&audience, prompt).is_err());
        // The same user with another server, and another user with this one.
        let mut other_server = audience.clone();
        other_server.server_id = "calendar".into();
        let (prompt, _answered, _c) = make_prompt("https://a.example/s");
        assert!(registry.open(&other_server, prompt).is_ok());
        let mut other_user = audience.clone();
        other_user.owner = "user-b".into();
        let (prompt, _answered, _c) = make_prompt("https://a.example/u");
        assert!(registry.open(&other_user, prompt).is_ok());
        // A minute later, the server may ask again.
        tokio::time::advance(RATE_WINDOW).await;
        let (prompt, _answered, _c) = make_prompt("https://a.example/later");
        assert!(registry.open(&audience, prompt).is_ok());
    }

    #[tokio::test]
    async fn finished_requests_neither_fill_the_registry_nor_lock_anyone_out() {
        let registry = ElicitationRegistry::default();
        // More finished requests than the whole registry may hold waiting,
        // from many users: they must neither count nor lock anyone out.
        for index in 0..MAX_TICKETS + 10 {
            let mut audience = audience(Duration::from_secs(60));
            audience.owner = format!("user-{index}");
            let (prompt, _answered, _c) = make_prompt("https://a.example/v");
            let ticket = registry.open(&audience, prompt).unwrap();
            ticket.resolve(ElicitationAction::Cancel, ElicitationStatus::Cancelled);
        }
        let (prompt, _answered, _c) = make_prompt("https://a.example/next");
        let next = registry
            .open(&audience(Duration::from_secs(60)), prompt)
            .unwrap();
        let kept = registry.tickets.lock().unwrap().len();
        assert!(kept <= MAX_FINISHED_KEPT + 1, "{kept}");
        // The newest request is never the one forgotten.
        assert!(registry.get(next.id, "user-a").is_some());
    }

    #[tokio::test]
    async fn only_listed_origins_may_open_inline() {
        let registry = ElicitationRegistry::default();
        let mut audience = audience(Duration::from_secs(60));
        audience.inline_origins = vec!["http://127.0.0.1:8765".into()];
        for (url, inline) in [
            ("http://127.0.0.1:8765/view/a", true),
            ("http://127.0.0.1:8766/view/a", false),
            ("https://127.0.0.1:8765/view/a", false),
            ("http://localhost:8765/view/a", false),
            ("https://login.example.net/", false),
        ] {
            let (prompt, _answered, _completed) = make_prompt(url);
            let ticket = registry.open(&audience, prompt).unwrap();
            let event = MessageSubmitStreamingResponseMcpElicitation::new(
                &ticket,
                &audience,
                "Browser",
                Uuid::new_v4(),
                "call-1",
            );
            assert_eq!(event.inline_allowed, inline, "{url}");
            ticket.resolve(ElicitationAction::Cancel, ElicitationStatus::Cancelled);
        }
    }

    #[tokio::test(start_paused = true)]
    async fn an_unanswered_request_times_out_as_cancel() {
        let (prompt, answered, _completed) = make_prompt("https://login.example.net/v/1");
        let registry = ElicitationRegistry::default();
        let ticket = registry
            .open(&audience(Duration::from_secs(30)), prompt)
            .unwrap();
        tokio::time::sleep(Duration::from_secs(31)).await;
        assert_eq!(answered.await.unwrap(), ElicitationAction::Cancel);
        assert_eq!(ticket.status(), ElicitationStatus::TimedOut);
        assert_eq!(ticket.record().outcome, ElicitationOutcome::TimedOut);
    }

    #[tokio::test]
    async fn completion_moves_an_accepted_request_to_completed() {
        let (prompt, answered, completed) = make_prompt("https://login.example.net/v/1");
        let registry = ElicitationRegistry::default();
        let ticket = registry
            .open(&audience(Duration::from_secs(60)), prompt)
            .unwrap();
        let mut status = ticket.watch();
        registry
            .answer(
                ticket.id,
                "user-a",
                ticket.chat_id,
                ElicitationAnswer::Accept,
            )
            .unwrap();
        assert_eq!(answered.await.unwrap(), ElicitationAction::Accept);
        completed.send(Some(CompletionOutcome::TakenOver)).unwrap();
        tokio::time::timeout(
            Duration::from_secs(5),
            status.wait_for(|status| *status == ElicitationStatus::Completed),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(ticket.completion(), Some(CompletionOutcome::TakenOver));
        // A completion before any answer means the server moved on.
        let (prompt, answered, completed) = make_prompt("https://login.example.net/v/2");
        let ticket = registry
            .open(&audience(Duration::from_secs(60)), prompt)
            .unwrap();
        completed.send(Some(CompletionOutcome::TakenOver)).unwrap();
        assert_eq!(answered.await.unwrap(), ElicitationAction::Cancel);
        assert_eq!(ticket.status(), ElicitationStatus::Cancelled);
    }

    #[tokio::test]
    async fn a_finished_call_cancels_what_still_waits() {
        let registry = ElicitationRegistry::default();
        let audience = audience(Duration::from_secs(60));
        let (first, first_answered, _a) = make_prompt("https://login.example.net/v/1");
        let (second, second_answered, _b) = make_prompt("https://login.example.net/v/2");
        let mut call = CallElicitations::default();
        let answered_ticket = call.admit(&registry, &audience, first).unwrap();
        registry
            .answer(
                answered_ticket.id,
                "user-a",
                audience.chat_id,
                ElicitationAnswer::Accept,
            )
            .unwrap();
        let waiting = call.admit(&registry, &audience, second).unwrap();
        drop(call);
        assert_eq!(first_answered.await.unwrap(), ElicitationAction::Accept);
        assert_eq!(second_answered.await.unwrap(), ElicitationAction::Cancel);
        assert_eq!(answered_ticket.status(), ElicitationStatus::Accepted);
        assert_eq!(waiting.status(), ElicitationStatus::Cancelled);
    }

    #[tokio::test]
    async fn one_waiting_request_per_call_and_a_few_per_user() {
        let registry = ElicitationRegistry::default();
        let audience = audience(Duration::from_secs(60));
        let mut call = CallElicitations::default();
        let (first, _first_answered, _a) = make_prompt("https://login.example.net/v/1");
        let first = call.admit(&registry, &audience, first).unwrap();
        // A second request while the first waits: declined, never shown.
        let (second, second_answered, _b) = make_prompt("https://login.example.net/v/2");
        assert!(call.admit(&registry, &audience, second).is_none());
        // Nobody was asked: cancel, never a decline the person did not give.
        assert_eq!(second_answered.await.unwrap(), ElicitationAction::Cancel);
        assert_eq!(first.status(), ElicitationStatus::Pending);

        // Other calls of the same user: up to the per-user limit.
        let mut calls = Vec::new();
        for index in 1..MAX_PENDING_PER_USER {
            let mut other = CallElicitations::default();
            let (prompt, _answered, _c) = make_prompt(&format!("https://a.example/{index}"));
            assert!(other.admit(&registry, &audience, prompt).is_some());
            calls.push(other);
        }
        let mut over = CallElicitations::default();
        let (prompt, over_answered, _d) = make_prompt("https://a.example/over");
        assert!(over.admit(&registry, &audience, prompt).is_none());
        assert_eq!(over_answered.await.unwrap(), ElicitationAction::Cancel);
        // Another user is not affected, and nobody's request was evicted.
        let mut someone_else = audience.clone();
        someone_else.owner = "user-b".into();
        let (prompt, _answered, _e) = make_prompt("https://a.example/b");
        assert!(
            CallElicitations::default()
                .admit(&registry, &someone_else, prompt)
                .is_some()
        );
        assert_eq!(first.status(), ElicitationStatus::Pending);
        assert!(calls.iter().all(CallElicitations::has_pending));
    }

    #[tokio::test]
    async fn requests_go_to_the_call_they_belong_to() {
        let connection = Arc::new(ConnectionElicitations::new(Some(ElicitationSettings {
            answer_timeout: Duration::from_secs(60),
        })));
        let (one_tx, mut one) = tokio::sync::mpsc::unbounded_channel();
        let (two_tx, mut two) = tokio::sync::mpsc::unbounded_channel();
        let _one = connection.register(RequestId::Number(1), one_tx);
        let two_registration = connection.register(RequestId::Number(2), two_tx);
        // Associated with a running call: that call shows it.
        let handled = {
            let connection = connection.clone();
            tokio::spawn(async move {
                connection
                    .handle_url(
                        request("https://a.example/v"),
                        Some(&InboundStreamOrigin::OutboundRequest(RequestId::Number(2))),
                        CancellationToken::new(),
                    )
                    .await
            })
        };
        let prompt = two.recv().await.unwrap();
        assert!(one.try_recv().is_err());
        prompt.answer.send(ElicitationAction::Accept).unwrap();
        assert_eq!(
            handled.await.unwrap().unwrap().action,
            ElicitationAction::Accept
        );
        // Associated with a request that is no call: nobody to ask.
        let result = tokio::time::timeout(
            Duration::from_secs(2),
            connection.handle_url(
                UrlElicitationRequest::parse("e-2", "m", "https://a.example").unwrap(),
                Some(&InboundStreamOrigin::OutboundRequest(RequestId::Number(9))),
                CancellationToken::new(),
            ),
        )
        .await
        .expect("a request of no call must not wait for anyone")
        .unwrap();
        assert_eq!(result.action, ElicitationAction::Cancel);
        // Unassociated with two calls running: ambiguous, so cancel at once,
        // shown in neither.
        let result = tokio::time::timeout(
            Duration::from_secs(2),
            connection.handle_url(
                UrlElicitationRequest::parse("e-3", "m", "https://a.example").unwrap(),
                Some(&InboundStreamOrigin::Unassociated),
                CancellationToken::new(),
            ),
        )
        .await
        .expect("an ambiguous request must not wait for anyone")
        .unwrap();
        assert_eq!(result.action, ElicitationAction::Cancel);
        assert!(one.try_recv().is_err());
        assert!(two.try_recv().is_err());
        // With one call left, the standalone stream's request is its.
        drop(two_registration);
        let handled = {
            let connection = connection.clone();
            tokio::spawn(async move {
                connection
                    .handle_url(
                        UrlElicitationRequest::parse("e-4", "m", "https://a.example").unwrap(),
                        None,
                        CancellationToken::new(),
                    )
                    .await
            })
        };
        let prompt = one.recv().await.unwrap();
        drop(prompt);
        assert_eq!(
            handled.await.unwrap().unwrap().action,
            ElicitationAction::Cancel
        );
    }

    #[tokio::test]
    async fn only_accepted_requests_wait_for_completion() {
        let connection = Arc::new(ConnectionElicitations::new(Some(ElicitationSettings {
            answer_timeout: Duration::from_secs(60),
        })));
        let (route, mut prompts) = tokio::sync::mpsc::unbounded_channel();
        let _registration = connection.register(RequestId::Number(1), route);
        for (id, action) in [
            ("accepted", ElicitationAction::Accept),
            ("declined", ElicitationAction::Decline),
        ] {
            let handled = {
                let connection = connection.clone();
                let request = UrlElicitationRequest::parse(id, "m", "https://a.example").unwrap();
                tokio::spawn(async move {
                    connection
                        .handle_url(request, None, CancellationToken::new())
                        .await
                })
            };
            prompts.recv().await.unwrap().answer.send(action).unwrap();
            handled.await.unwrap().unwrap();
        }
        assert!(!connection.complete("declined", CompletionOutcome::Done));
        assert!(!connection.complete("unknown", CompletionOutcome::Done));
        assert!(connection.complete("accepted", CompletionOutcome::Done));
        // Completed once; a repeat is ignored.
        assert!(!connection.complete("accepted", CompletionOutcome::Done));
    }

    #[tokio::test]
    async fn an_undeclared_connection_refuses_url_requests() {
        let connection = ConnectionElicitations::default();
        assert!(!connection.url_declared());
        let error = connection
            .handle_url(request("https://a.example"), None, CancellationToken::new())
            .await
            .unwrap_err();
        assert_eq!(error.code, rmcp::model::ErrorCode::INVALID_PARAMS);
    }
}
