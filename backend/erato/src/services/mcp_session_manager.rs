use super::mcp_call_error::{McpCallError, McpCallFailure};
use super::mcp_stateless::{HttpRequest, HttpServer, RequestError, transport_failure};
use crate::config::{
    AppConfig, McpRuntimeConfig, McpServerAuthenticationConfig, McpServerConfig,
    McpServerForwardedCredential, McpSurfaceConfig, McpToolAnnotationsConfig,
};
use crate::metrics::report_mcp_active_sessions_for_server;
use crate::models::message::ToolResultView;
use crate::services::mcp_apps::{
    MAX_REMEMBERED_VIEW_FAILURES, McpAppView, VIEW_CACHE_BYTES, VIEW_FAILURE_RETRY_AFTER,
    VIEW_READ_TIMEOUT, view_uri,
};
use crate::services::mcp_elicitation::ElicitationRoute;
use crate::services::mcp_manager::{McpRequestAuthContext, ToolDiscoveryResult};
use crate::services::mcp_oauth::resolve_oauth_access_token;
use crate::services::mcp_surface::SurfaceHint;
use crate::services::mcp_tool_annotations::{ResolvedMcpTool, resolve_tool_annotations};
use crate::services::mcp_transports::{ProgressClientHandler, create_mcp_service};
use eyre::{Report, eyre};
use futures::future::join_all;
use moka::{Expiry, future::Cache};
use rmcp::model::{CallToolRequestParams, CallToolResult, ReadResourceRequestParams, Tool};
use rmcp::service::{Peer, RoleClient, RunningService};
use sea_orm::prelude::Uuid;
use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use std::time::{Duration, SystemTime};
use tokio::sync::RwLock;
use tokio::task::JoinHandle;
use tracing::{debug, info, warn};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum McpServerConnectionStatus {
    Success,
    Failure,
    NeedsAuthentication,
}

/// Represents a single MCP session for a specific chat and server
#[derive(Debug, erato_memory::HeapSize)]
struct McpSession {
    /// The rmcp running service (must be kept alive to maintain the connection)
    _service: Arc<McpConnection>,
    /// The rmcp peer instance for making requests
    #[heap_size(opaque)]
    peer: Peer<RoleClient>,
    /// Server ID this session is for
    #[allow(dead_code)]
    server_id: String,
    /// Cached list of available tools
    tools: Arc<tokio::sync::Mutex<LegacyTools>>,
    /// Timestamp of last activity (tool call or tool list request)
    last_activity: SystemTime,
    /// Maximum idle time before this session is evicted
    max_idle_duration: Duration,
    /// Do not keep an authenticated transport beyond the exchange refresh deadline.
    exchange_deadline: Option<std::time::Instant>,
}

#[derive(Debug, erato_memory::HeapSize)]
struct McpConnection(#[heap_size(opaque)] RunningService<RoleClient, ProgressClientHandler>);

impl std::ops::Deref for McpConnection {
    type Target = RunningService<RoleClient, ProgressClientHandler>;
    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

impl Drop for McpConnection {
    fn drop(&mut self) {
        self.0.service().clear();
    }
}

impl McpSession {
    /// Create a new session by connecting to the MCP server
    async fn new(
        server_id: String,
        config: &McpSessionConfig,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<Self, Report> {
        crate::metrics::components::scope(
            crate::metrics::components::Component::McpSession,
            Self::new_memory_inner(server_id, config, auth_context),
        )
        .await
    }

    #[allow(clippy::too_many_arguments)]
    async fn new_memory_inner(
        server_id: String,
        config: &McpSessionConfig,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<Self, Report> {
        debug!(
            server_id = %server_id,
            transport_type = %config.server.transport_type,
            "Creating MCP service connection"
        );

        let exchange_deadline = if let McpServerAuthenticationConfig::Forwarded { forwarded } =
            &config.server.authentication
        {
            if super::mcp_token_exchange::enabled(forwarded) {
                Some(
                    super::mcp_token_exchange::resolve(
                        &server_id,
                        &config.server,
                        forwarded,
                        auth_context,
                    )
                    .await?
                    .usable_until,
                )
            } else {
                None
            }
        } else {
            None
        };
        let service = create_mcp_service(&server_id, &config.server, auth_context)
            .await
            .map_err(|e| eyre!("Failed to create MCP service: {}", e))?;

        debug!(
            server_id = %server_id,
            "MCP service created, fetching tool list"
        );

        // Get a peer reference from the running service
        let peer = service.peer().clone();

        // Erato owns freshness; disable the SDK's independent stale-on-error cache.
        peer.set_response_cache_config(rmcp::service::ClientCacheConfig::disabled())
            .await;
        let tools = LegacyTools::fetch(&server_id, &peer, config).await?;
        Ok(Self {
            _service: Arc::new(McpConnection(service)),
            peer,
            server_id,
            tools: Arc::new(tokio::sync::Mutex::new(tools)),
            last_activity: SystemTime::now(),
            max_idle_duration: Duration::from_secs(config.max_idle_seconds),
            exchange_deadline,
        })
    }

    /// Update the last activity timestamp
    fn touch(&mut self) {
        self.last_activity = SystemTime::now();
    }

    /// Check if this session has been inactive for longer than the given duration
    fn is_inactive(&self) -> bool {
        if self._service.service().has_active_calls() {
            return false;
        }
        if self
            .exchange_deadline
            .is_some_and(|deadline| deadline <= std::time::Instant::now())
        {
            return true;
        }
        if let Ok(elapsed) = self.last_activity.elapsed() {
            elapsed > self.max_idle_duration
        } else {
            false
        }
    }
}

#[derive(Debug, erato_memory::HeapSize)]
struct LegacyTools {
    tools: Vec<ResolvedMcpTool>,
    // Older servers omit TTLs: preserve session-lifetime reuse in that case.
    expires: Option<tokio::time::Instant>,
    #[heap_size(skip)]
    _tool_payload: crate::metrics::memory::PayloadReservation,
}

impl LegacyTools {
    async fn fetch(
        server_id: &str,
        peer: &Peer<RoleClient>,
        config: &McpSessionConfig,
    ) -> Result<Self, Report> {
        let mut tools = Vec::new();
        let mut cursor = None;
        let mut seen = HashSet::new();
        let mut expires = None;
        for _ in 0..1000 {
            let request = cursor.clone().map(|cursor| {
                let mut request = rmcp::model::PaginatedRequestParams::default();
                request.cursor = Some(cursor);
                request
            });
            let page = peer.list_tools(request).await?;
            if let Some(ttl) = page.ttl_ms {
                let deadline = tokio::time::Instant::now()
                    + Duration::from_millis(ttl).min(Duration::from_secs(86400));
                expires = Some(expires.map_or(deadline, |previous: tokio::time::Instant| {
                    previous.min(deadline)
                }));
            }
            tools.extend(page.tools);
            if tools.len() > 10_000 {
                return Err(eyre!("MCP tool catalog too large"));
            }
            cursor = page.next_cursor;
            if cursor.is_none() {
                tools.sort_by(|a, b| a.name.cmp(&b.name));
                let tools = filter_tools_by_server_config(tools, &config.server);
                let tool_payload = crate::metrics::memory::mcp_tools(server_id, &tools);
                return Ok(Self {
                    tools: config.resolve_tools(tools),
                    expires,
                    _tool_payload: tool_payload,
                });
            }
            if !seen.insert(cursor.clone()) {
                return Err(eyre!("Repeated MCP tool pagination cursor"));
            }
        }
        Err(eyre!("MCP tool list exceeded pagination limit"))
    }
}

fn filter_tools_by_server_config(tools: Vec<Tool>, config: &McpServerConfig) -> Vec<Tool> {
    tools
        .into_iter()
        .filter(|tool| is_tool_allowed_by_server_config(&tool.name, config))
        .collect()
}

/// A legacy session's failed call, by what became of it: the server's
/// JSON-RPC error or a status that refuses the call is its answer, an answer
/// of another kind one Erato cannot read, and a closed, cancelled or
/// timed-out call, or one a server or gateway failed, may have run.
fn call_error(error: rmcp::service::ServiceError) -> Report {
    use rmcp::service::ServiceError;
    let failure = match &error {
        ServiceError::McpError(data) => McpCallFailure::Returned(Some(data.message.to_string())),
        ServiceError::UnexpectedResponse => McpCallFailure::Unreadable,
        ServiceError::TransportSend(transport) => transport_failure(transport.error.as_ref()),
        _ => McpCallFailure::NoAnswer,
    };
    McpCallError::report(failure, format!("Failed to call tool: {error}"))
}

fn is_tool_allowed_by_server_config(tool_name: &str, config: &McpServerConfig) -> bool {
    let allowed = config.allow_tools.as_ref().is_none_or(|patterns| {
        patterns
            .iter()
            .any(|pattern| wildcard_matches(pattern, tool_name))
    });

    allowed
        && !config
            .exclude_tools
            .iter()
            .any(|pattern| wildcard_matches(pattern, tool_name))
}

pub fn is_tool_allowed_to_wait(tool_name: &str, config: &McpServerConfig) -> bool {
    config
        .wait_tools
        .iter()
        .any(|pattern| wildcard_matches(pattern, tool_name))
}

fn wildcard_matches(pattern: &str, value: &str) -> bool {
    let pattern = pattern.as_bytes();
    let value = value.as_bytes();
    let mut pattern_index = 0;
    let mut value_index = 0;
    let mut last_star_index = None;
    let mut star_match_value_index = 0;

    while value_index < value.len() {
        if pattern_index < pattern.len() && pattern[pattern_index] == value[value_index] {
            pattern_index += 1;
            value_index += 1;
        } else if pattern_index < pattern.len() && pattern[pattern_index] == b'*' {
            last_star_index = Some(pattern_index);
            pattern_index += 1;
            star_match_value_index = value_index;
        } else if let Some(star_index) = last_star_index {
            pattern_index = star_index + 1;
            star_match_value_index += 1;
            value_index = star_match_value_index;
        } else {
            return false;
        }
    }

    while pattern_index < pattern.len() && pattern[pattern_index] == b'*' {
        pattern_index += 1;
    }

    pattern_index == pattern.len()
}

type SessionAuthKey = Option<String>;
type SessionKey = (Uuid, String, SessionAuthKey);

/// Chat id under which user-facing tool enumeration keeps its sessions. It is
/// separate from chat sessions; connection probes never enter this cache.
/// Idle eviction reclaims it.
pub const ENUMERATION_CHAT_ID: Uuid = Uuid::from_u128(0x0e5e_ba4f_7a0b_4c0e_9c0e_5e0e_5e0e_5e0e);

const CONNECTION_PROBE_TIMEOUT: Duration = Duration::from_secs(10);

/// The outcome of listing one server's tools on behalf of a user.
#[derive(Debug, Clone)]
pub struct McpServerToolEnumeration {
    pub status: McpServerConnectionStatus,
    /// Already filtered by the server's `allow_tools` / `exclude_tools`, so
    /// these rows are exactly what a generation can see. Empty unless
    /// `status` is `Success`.
    pub tools: Vec<ResolvedMcpTool>,
}

/// Manages MCP sessions on a per-chat basis
#[derive(Debug)]
pub struct McpSessionManager {
    /// Map of (chat_id, server_id) to active sessions
    sessions: Arc<RwLock<HashMap<SessionKey, McpSession>>>,
    /// Server configurations from the app config
    configuration: Arc<RwLock<McpSessionManagerConfig>>,
    /// HTTP pools and metadata; never protocol sessions. Replaced on config/auth invalidation.
    http_servers: tokio::sync::Mutex<HashMap<String, Arc<HttpServer>>>,
    creation_gates:
        tokio::sync::Mutex<HashMap<SessionKey, std::sync::Weak<tokio::sync::Mutex<()>>>>,
    generation: std::sync::Mutex<HashMap<String, u64>>,
    /// Accepted MCP Apps views by server and URI, for every user when the
    /// server marked the read public and otherwise per credentials, each kept
    /// until the tool list it was read under goes stale or the read's own
    /// `ttlMs` ends, whichever comes first, within `VIEW_CACHE_BYTES` in all.
    app_views: Cache<AppViewKey, CachedAppView>,
    /// Why a view was refused or could not be read, kept for
    /// `VIEW_FAILURE_RETRY_AFTER`. Kept per credentials, unlike accepted
    /// views: one user's failed read must not hide the view from the others.
    app_view_failures: Cache<AppViewFailureKey, String>,
    /// Handle to the background cleanup task
    _cleanup_task: JoinHandle<()>,
}

/// Server, view URI and, for a view kept for one user's credentials only, a
/// digest of the session auth key. A view kept for every user, and every
/// view of a server read without credentials, has none.
type AppViewKey = (String, String, Option<u64>);
/// Server, view URI and a digest of the session auth key.
type AppViewFailureKey = (String, String, Option<u64>);

#[derive(Debug, Clone)]
struct CachedAppView {
    view: Arc<McpAppView>,
    /// When the view goes stale: when the tool list it was read under does,
    /// or sooner when the read's `ttlMs` says so.
    expires: tokio::time::Instant,
    /// Whether the server marked the read `cacheScope: "public"`, so that
    /// every user may get it.
    public: bool,
}

struct AppViewExpiry;

impl Expiry<AppViewKey, CachedAppView> for AppViewExpiry {
    fn expire_after_create(
        &self,
        _key: &AppViewKey,
        cached: &CachedAppView,
        _created_at: std::time::Instant,
    ) -> Option<Duration> {
        Some(
            cached
                .expires
                .saturating_duration_since(tokio::time::Instant::now()),
        )
    }
}

fn app_view_cache() -> Cache<AppViewKey, CachedAppView> {
    Cache::builder()
        .max_capacity(VIEW_CACHE_BYTES)
        .weigher(|(server_id, uri, _): &AppViewKey, cached: &CachedAppView| {
            let ui = cached.view.ui.as_ref().map_or(0, |ui| ui.to_string().len());
            (server_id.len() + uri.len() + cached.view.html.len() + ui)
                .try_into()
                .unwrap_or(u32::MAX)
        })
        .expire_after(AppViewExpiry)
        .build()
}

fn app_view_failure_cache() -> Cache<AppViewFailureKey, String> {
    Cache::builder()
        .max_capacity(MAX_REMEMBERED_VIEW_FAILURES)
        .time_to_live(VIEW_FAILURE_RETRY_AFTER)
        .build()
}

impl Drop for McpSessionManager {
    fn drop(&mut self) {
        self._cleanup_task.abort();
    }
}

#[derive(Debug, erato_memory::HeapSize)]
struct McpSessionManagerConfig {
    server_configs: HashMap<String, McpServerConfig>,
    default_max_idle_seconds: u64,
    default_tool_annotations: McpToolAnnotationsConfig,
    override_tool_annotations: McpToolAnnotationsConfig,
    /// What each surface accepts, as configured. Read per call, so a change
    /// keeps every cached session.
    surfaces: HashMap<String, McpSurfaceConfig>,
}

/// Everything that can affect a cached connection and its resolved tools.
#[derive(Debug, Clone, PartialEq, Eq, erato_memory::HeapSize)]
struct McpSessionConfig {
    server: McpServerConfig,
    max_idle_seconds: u64,
    default_tool_annotations: McpToolAnnotationsConfig,
    override_tool_annotations: McpToolAnnotationsConfig,
}

impl McpSessionConfig {
    fn resolve_tools(&self, tools: Vec<Tool>) -> Vec<ResolvedMcpTool> {
        filter_tools_by_server_config(tools, &self.server)
            .into_iter()
            .map(|tool| {
                resolve_tool_annotations(
                    tool,
                    &self.server,
                    &self.default_tool_annotations,
                    &self.override_tool_annotations,
                )
            })
            .collect()
    }
}

impl McpSessionManagerConfig {
    fn session_config(&self, server_id: &str) -> Result<McpSessionConfig, Report> {
        let server = self
            .server_configs
            .get(server_id)
            .ok_or_else(|| eyre!("MCP server '{}' not found in configuration", server_id))?;
        Ok(McpSessionConfig {
            server: server.clone(),
            max_idle_seconds: server
                .max_session_idle_seconds
                .unwrap_or(self.default_max_idle_seconds),
            default_tool_annotations: self.default_tool_annotations,
            override_tool_annotations: self.override_tool_annotations,
        })
    }
}

impl McpSessionManager {
    async fn configured_server_ids(&self) -> Vec<String> {
        self.configuration
            .read()
            .await
            .server_configs
            .keys()
            .cloned()
            .collect()
    }

    async fn server_config(&self, server_id: &str) -> Result<McpServerConfig, Report> {
        self.configuration
            .read()
            .await
            .server_configs
            .get(server_id)
            .cloned()
            .ok_or_else(|| eyre!("MCP server '{}' not found in configuration", server_id))
    }

    async fn session_auth_key(
        server_id: &str,
        config: &McpServerConfig,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<SessionAuthKey, Report> {
        if let McpServerAuthenticationConfig::Forwarded { forwarded } = &config.authentication
            && super::mcp_token_exchange::enabled(forwarded)
        {
            let exchanged =
                super::mcp_token_exchange::resolve(server_id, config, forwarded, auth_context)
                    .await?;
            return Ok(Some(format!("exchange:{}", exchanged.generation)));
        }
        match &config.authentication {
            McpServerAuthenticationConfig::None | McpServerAuthenticationConfig::Fixed { .. } => {
                Ok(None)
            }
            McpServerAuthenticationConfig::Forwarded { forwarded } => match forwarded.credential {
                McpServerForwardedCredential::AccessToken => auth_context
                    .access_token
                    .map(|token| Some(format!("access_token:{token}")))
                    .ok_or_else(|| eyre!("Missing forwarded access token for MCP server")),
                McpServerForwardedCredential::OidcIdToken => auth_context
                    .oidc_token
                    .map(|token| Some(format!("oidc_id_token:{token}")))
                    .ok_or_else(|| eyre!("Missing forwarded OIDC token for MCP server")),
            },
            McpServerAuthenticationConfig::Oauth2 { oauth2 } => {
                let app_state = auth_context.app_state.ok_or_else(|| {
                    eyre!("Missing application state for MCP OAuth2 authentication")
                })?;
                let user_id = auth_context
                    .user_id
                    .ok_or_else(|| eyre!("Missing user ID for MCP OAuth2 authentication"))?;
                let token =
                    resolve_oauth_access_token(app_state, user_id, server_id, config, oauth2)
                        .await
                        .map_err(|error| eyre!(error.to_string()))?;
                Ok(Some(format!("oauth2:{token}")))
            }
        }
    }

    /// Create a new session manager with the given configuration
    pub fn new(config: &AppConfig) -> Self {
        let server_configs = config.mcp_servers.clone();
        let default_max_idle_seconds = config
            .mcp_servers_global
            .max_session_idle_seconds
            .unwrap_or(60 * 60);
        let sessions = Arc::new(RwLock::new(HashMap::new()));
        let configuration = Arc::new(RwLock::new(McpSessionManagerConfig {
            server_configs,
            default_max_idle_seconds,
            default_tool_annotations: config.mcp_servers_global.default_tool_annotations,
            override_tool_annotations: config.mcp_servers_global.override_tool_annotations,
            surfaces: config.mcp_servers_global.surfaces.clone(),
        }));

        // Spawn background cleanup task
        let cleanup_task = {
            let sessions = Arc::clone(&sessions);
            let configuration = Arc::clone(&configuration);
            tokio::spawn(async move {
                Self::run_cleanup_task(sessions, configuration).await;
            })
        };

        Self {
            sessions,
            configuration,
            _cleanup_task: cleanup_task,
            http_servers: Default::default(),
            creation_gates: Default::default(),
            generation: Default::default(),
            app_views: app_view_cache(),
            app_view_failures: app_view_failure_cache(),
        }
    }

    /// Replace the evaluated MCP configuration while preserving sessions for
    /// servers whose effective configuration did not change.
    pub async fn reconfigure(&self, config: &McpRuntimeConfig) -> Vec<String> {
        let next_default_max_idle_seconds = config
            .mcp_servers_global
            .max_session_idle_seconds
            .unwrap_or(60 * 60);
        let mut configuration = self.configuration.write().await;
        let global_annotations_changed = configuration.default_tool_annotations
            != config.mcp_servers_global.default_tool_annotations
            || configuration.override_tool_annotations
                != config.mcp_servers_global.override_tool_annotations;
        let mut changed_server_ids: HashSet<String> = configuration
            .server_configs
            .keys()
            .chain(config.mcp_servers.keys())
            .filter(|server_id| {
                let previous = configuration.server_configs.get(*server_id);
                let next = config.mcp_servers.get(*server_id);
                previous != next
                    || global_annotations_changed
                    || previous.is_some_and(|server| {
                        server
                            .max_session_idle_seconds
                            .unwrap_or(configuration.default_max_idle_seconds)
                            != next
                                .and_then(|server| server.max_session_idle_seconds)
                                .unwrap_or(next_default_max_idle_seconds)
                    })
            })
            .cloned()
            .collect();

        if !changed_server_ids.is_empty() {
            let mut generations = self.generation.lock().unwrap();
            for id in &changed_server_ids {
                *generations.entry(id.clone()).or_default() += 1;
            }
        }
        configuration.server_configs.clone_from(&config.mcp_servers);
        configuration.default_max_idle_seconds = next_default_max_idle_seconds;
        configuration.default_tool_annotations = config.mcp_servers_global.default_tool_annotations;
        configuration.override_tool_annotations =
            config.mcp_servers_global.override_tool_annotations;
        configuration
            .surfaces
            .clone_from(&config.mcp_servers_global.surfaces);

        self.http_servers
            .lock()
            .await
            .retain(|id, _| !changed_server_ids.contains(id));
        self.forget_app_views(|id| changed_server_ids.contains(id))
            .await;
        let mut sessions = self.sessions.write().await;
        sessions.retain(|(_, server_id, _), _| !changed_server_ids.contains(server_id));
        Self::update_active_session_metrics(
            &sessions,
            configuration.server_configs.keys().cloned(),
        );

        let mut changed_server_ids = changed_server_ids.drain().collect::<Vec<_>>();
        changed_server_ids.sort();
        changed_server_ids
    }

    fn update_active_session_metrics(
        sessions: &HashMap<SessionKey, McpSession>,
        configured_server_ids: impl Iterator<Item = String>,
    ) {
        let mut active_sessions_per_server = HashMap::new();

        for (_, server_id, _) in sessions.keys() {
            *active_sessions_per_server
                .entry(server_id.as_str())
                .or_insert(0usize) += 1;
        }

        for server_id in configured_server_ids {
            let active_session_count = active_sessions_per_server
                .get(server_id.as_str())
                .copied()
                .unwrap_or(0);
            report_mcp_active_sessions_for_server(&server_id, active_session_count);
        }
    }

    /// Background task that periodically cleans up inactive sessions
    async fn run_cleanup_task(
        sessions: Arc<RwLock<HashMap<SessionKey, McpSession>>>,
        configuration: Arc<RwLock<McpSessionManagerConfig>>,
    ) {
        let mut interval = tokio::time::interval(Duration::from_secs(60)); // Run every 60 seconds

        loop {
            interval.tick().await;

            let configured_server_ids = configuration
                .read()
                .await
                .server_configs
                .keys()
                .cloned()
                .collect::<Vec<_>>();

            let mut sessions_guard = sessions.write().await;
            let initial_count = sessions_guard.len();

            // Remove inactive sessions
            sessions_guard.retain(|(chat_id, server_id, _), session| {
                let should_keep = !session.is_inactive();
                if !should_keep {
                    info!(
                        chat_id = %chat_id,
                        server_id = %server_id,
                        "Expiring inactive MCP session"
                    );
                }
                should_keep
            });

            let removed_count = initial_count - sessions_guard.len();
            if removed_count > 0 {
                Self::update_active_session_metrics(
                    &sessions_guard,
                    configured_server_ids.into_iter(),
                );
                info!(
                    "Cleaned up {} inactive MCP sessions, {} remaining",
                    removed_count,
                    sessions_guard.len()
                );
            }
        }
    }

    /// Get or create a session for the given chat and server
    async fn get_or_create_session(
        &self,
        chat_id: Uuid,
        server_id: &str,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<SessionKey, Report> {
        loop {
            // Copy the snapshot before network awaits. Configuration guards must
            // never span authentication or connection setup.
            let (config, generation) = {
                let configuration = self.configuration.read().await;
                (
                    configuration.session_config(server_id)?,
                    *self.generation.lock().unwrap().get(server_id).unwrap_or(&0),
                )
            };
            let key = (
                chat_id,
                server_id.to_string(),
                Self::session_auth_key(server_id, &config.server, auth_context).await?,
            );

            let gate = {
                let mut gates = self.creation_gates.lock().await;
                gates.retain(|_, value| value.strong_count() > 0);
                let entry = gates.entry(key.clone()).or_default();
                match entry.upgrade() {
                    Some(gate) => gate,
                    None => {
                        let gate = Arc::new(tokio::sync::Mutex::new(()));
                        *entry = Arc::downgrade(&gate);
                        gate
                    }
                }
            };
            let _creation = gate.lock().await;
            {
                let configuration = self.configuration.read().await;
                if configuration.session_config(server_id)? != config {
                    continue;
                }
                let mut sessions = self.sessions.write().await;
                if let Some(session) = sessions.get(&key) {
                    if session
                        .exchange_deadline
                        .is_none_or(|deadline| deadline > std::time::Instant::now())
                    {
                        return Ok(key);
                    }
                    sessions.remove(&key);
                }
            }

            debug!(chat_id = %chat_id, server_id = %server_id, "Creating new MCP session");
            let session = McpSession::new(server_id.to_string(), &config, auth_context).await;

            // An exchange may have refreshed while the connection was opening.
            // Never store a transport under a different credential generation.
            if Self::session_auth_key(server_id, &config.server, auth_context).await? != key.2 {
                continue;
            }
            // Keep this guard through insertion: reconfigure takes the same
            // configuration-then-sessions lock order. A reload during connection
            // setup cannot put a stale tool list back into the cache.
            let configuration = self.configuration.read().await;
            if configuration.session_config(server_id)? != config {
                continue;
            }
            let session = session?;
            let mut sessions = self.sessions.write().await;
            if *self.generation.lock().unwrap().get(server_id).unwrap_or(&0) != generation {
                return Err(eyre!("MCP credentials changed during connection"));
            }
            sessions.entry(key.clone()).or_insert(session);
            Self::update_active_session_metrics(
                &sessions,
                configuration.server_configs.keys().cloned(),
            );
            info!(chat_id = %chat_id, server_id = %server_id, "Created new MCP session");
            return Ok(key);
        }
    }

    pub async fn invalidate_oauth_sessions_for_token(&self, server_id: &str, access_token: &str) {
        *self
            .generation
            .lock()
            .unwrap()
            .entry(server_id.to_owned())
            .or_default() += 1;
        // Detached runtimes cannot republish into the replacement caches.
        self.http_servers.lock().await.remove(server_id);
        self.forget_app_views(|id| id == server_id).await;
        let session_auth_key = format!("oauth2:{access_token}");
        let configured_server_ids = self.configured_server_ids().await;
        let mut sessions_guard = self.sessions.write().await;
        let initial_count = sessions_guard.len();

        sessions_guard.retain(|(_, existing_server_id, existing_auth_key), _| {
            !(existing_server_id == server_id
                && existing_auth_key.as_deref() == Some(session_auth_key.as_str()))
        });

        if sessions_guard.len() != initial_count {
            Self::update_active_session_metrics(&sessions_guard, configured_server_ids.into_iter());
            info!(
                server_id = %server_id,
                "Invalidated cached OAuth-backed MCP sessions for disconnected user"
            );
        }
    }

    async fn stateless_request(
        &self,
        server_id: &str,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<Option<HttpRequest>, Report> {
        let runtime = {
            // Coordinate publication with reconfigure, without holding either
            // lock across authentication or network I/O.
            let configuration = self.configuration.read().await;
            let config = configuration
                .server_configs
                .get(server_id)
                .ok_or_else(|| eyre!("MCP server '{}' not found in configuration", server_id))?;
            // URL elicitation is declared in `initialize`, which only the
            // session protocol has.
            if config.transport_type != "streamable_http"
                || config.protocol_mode == crate::config::McpProtocolMode::Legacy
                || config.elicitation.url
            {
                return Ok(None);
            }
            let mut servers = self.http_servers.lock().await;
            if !servers.contains_key(server_id) {
                servers.insert(
                    server_id.to_owned(),
                    Arc::new(HttpServer::new(config.clone())?),
                );
            }
            servers[server_id].clone()
        };
        let request = runtime.request_context(server_id, auth_context).await?;
        if request.is_stateless().await? {
            Ok(Some(request))
        } else {
            Ok(None)
        }
    }

    async fn tools_for_server(
        &self,
        chat_id: Uuid,
        server_id: &str,
        auth: &McpRequestAuthContext<'_>,
    ) -> Result<Vec<ResolvedMcpTool>, Report> {
        Ok(self.tool_list(chat_id, server_id, auth).await?.0)
    }

    /// The server's tools and when that list goes stale. A legacy list the
    /// server gave no TTL lives as long as an idle session.
    async fn tool_list(
        &self,
        chat_id: Uuid,
        server_id: &str,
        auth: &McpRequestAuthContext<'_>,
    ) -> Result<(Vec<ResolvedMcpTool>, tokio::time::Instant), Report> {
        if let Some(request) = self.stateless_request(server_id, auth).await? {
            let (tools, expires) = request.tool_list(false).await?;
            let config = self.configuration.read().await.session_config(server_id)?;
            return Ok((config.resolve_tools(tools), expires));
        }
        let key = self.get_or_create_session(chat_id, server_id, auth).await?;
        let mut sessions = self.sessions.write().await;
        let session = sessions
            .get_mut(&key)
            .ok_or_else(|| eyre!("MCP session invalidated during discovery"))?;
        session.touch();
        let connection = session._service.clone();
        let catalog = session.tools.clone();
        let max_idle = session.max_idle_duration;
        drop(sessions);
        let mut catalog = catalog.lock().await;
        if catalog
            .expires
            .is_some_and(|expires| expires <= tokio::time::Instant::now())
        {
            let config = self.configuration.read().await.session_config(server_id)?;
            *catalog = LegacyTools::fetch(server_id, connection.peer(), &config).await?;
        }
        let expires = catalog
            .expires
            .unwrap_or_else(|| tokio::time::Instant::now() + max_idle);
        Ok((catalog.tools.clone(), expires))
    }

    /// The view at `uri` that a tool of `server_id` declares, for a server
    /// that enables MCP Apps. Read with `resources/read` in either protocol
    /// era, within `VIEW_READ_TIMEOUT`, and kept per server and URI until the
    /// tool list it was read under goes stale, or sooner when the read's
    /// `ttlMs` ends first. The cache hints of the read decide who gets it: a
    /// read the server marks `cacheScope: "public"` is kept for every user,
    /// any other for the credentials it was read with only. A view that is
    /// refused or cannot be read is not read again for
    /// `VIEW_FAILURE_RETRY_AFTER`.
    pub async fn read_app_view(
        &self,
        chat_id: Uuid,
        server_id: &str,
        uri: &str,
        auth: &McpRequestAuthContext<'_>,
    ) -> Result<Arc<McpAppView>, Report> {
        let config = self.server_config(server_id).await?;
        if !config.mcp_apps.enabled {
            return Err(eyre!("MCP Apps are off for this server"));
        }
        let (tools, tools_expire) = self.tool_list(chat_id, server_id, auth).await?;
        if !tools.iter().any(|tool| view_uri(&tool.tool) == Some(uri)) {
            return Err(eyre!("No tool of this server declares this view"));
        }
        let public_key: AppViewKey = (server_id.to_owned(), uri.to_owned(), None);
        if let Some(cached) = self.app_views.get(&public_key).await {
            return Ok(cached.view);
        }
        // The view kept for these credentials, and why it was refused.
        let key = {
            let auth_key = Self::session_auth_key(server_id, &config, auth).await?;
            let digest = auth_key.map(|auth_key| {
                let mut hasher = std::collections::hash_map::DefaultHasher::new();
                std::hash::Hash::hash(&auth_key, &mut hasher);
                std::hash::Hasher::finish(&hasher)
            });
            (server_id.to_owned(), uri.to_owned(), digest)
        };
        if let Some(cached) = self.app_views.get(&key).await {
            return Ok(cached.view);
        }
        if let Some(reason) = self.app_view_failures.get(&key).await {
            return Err(eyre!(
                "{reason} (from an earlier read, not repeated for {VIEW_FAILURE_RETRY_AFTER:?})"
            ));
        }
        let generation = *self.generation.lock().unwrap().get(server_id).unwrap_or(&0);
        let read = async {
            match self.stateless_request(server_id, auth).await? {
                Some(request) => request.read_resource(uri).await,
                None => {
                    let key = self.get_or_create_session(chat_id, server_id, auth).await?;
                    let peer = {
                        let mut sessions = self.sessions.write().await;
                        let session = sessions
                            .get_mut(&key)
                            .ok_or_else(|| eyre!("MCP session invalidated during resource read"))?;
                        session.touch();
                        session.peer.clone()
                    };
                    Ok(peer
                        .read_resource(ReadResourceRequestParams::new(uri))
                        .await?)
                }
            }
        };
        // Calls with the same credentials that ask for the view at once share
        // one read.
        let outcome = self
            .app_views
            .try_get_with(key.clone(), async {
                let result = tokio::time::timeout(VIEW_READ_TIMEOUT, read)
                    .await
                    .map_err(|_| eyre!("the view was not read within {VIEW_READ_TIMEOUT:?}"))??;
                let now = tokio::time::Instant::now();
                let fresh_for = tools_expire.saturating_duration_since(now);
                let fresh_for = result
                    .ttl_ms
                    .map_or(fresh_for, |ttl| fresh_for.min(Duration::from_millis(ttl)));
                Ok::<_, Report>(CachedAppView {
                    public: result.cache_scope == Some(rmcp::model::CacheScope::Public),
                    view: Arc::new(McpAppView::from_read_result(uri, result)?),
                    expires: now + fresh_for,
                })
            })
            .await;
        // Nothing read across a reload or a credential change is kept.
        let still_current =
            *self.generation.lock().unwrap().get(server_id).unwrap_or(&0) == generation;
        match outcome {
            Ok(cached) => {
                if !still_current {
                    self.app_views.invalidate(&key).await;
                } else if cached.public && key != public_key {
                    // Kept for every user from now on, until it goes stale.
                    self.app_views.invalidate(&key).await;
                    self.app_views.insert(public_key, cached.clone()).await;
                }
                Ok(cached.view)
            }
            Err(error) => {
                let reason = format!("{error:#}");
                if still_current {
                    self.app_view_failures.insert(key, reason.clone()).await;
                }
                Err(eyre!(reason))
            }
        }
    }

    /// Drops the kept views and remembered failures of the servers
    /// `is_affected` names.
    async fn forget_app_views(&self, is_affected: impl Fn(&String) -> bool) {
        let views: Vec<_> = self.app_views.iter().map(|(key, _)| key).collect();
        for key in views.iter().filter(|key| is_affected(&key.0)) {
            self.app_views.invalidate(key.as_ref()).await;
        }
        let failures: Vec<_> = self.app_view_failures.iter().map(|(key, _)| key).collect();
        for key in failures.iter().filter(|key| is_affected(&key.0)) {
            self.app_view_failures.invalidate(key.as_ref()).await;
        }
    }

    /// Whether `server_id` enables MCP Apps views.
    pub async fn mcp_apps_enabled(&self, server_id: &str) -> bool {
        self.server_config(server_id)
            .await
            .is_ok_and(|server| server.mcp_apps.enabled)
    }

    /// The view a call of a tool declaring `uri` on `server_id` is shown
    /// with: none unless the server enables MCP Apps. A view that cannot be
    /// read or is refused is logged, and the call goes on without one.
    pub async fn app_view_for_call(
        &self,
        chat_id: Uuid,
        server_id: &str,
        uri: &str,
        auth: &McpRequestAuthContext<'_>,
    ) -> Option<ToolResultView> {
        if !self.mcp_apps_enabled(server_id).await {
            return None;
        }
        match self.read_app_view(chat_id, server_id, uri, auth).await {
            Ok(_) => Some(ToolResultView {
                server_id: server_id.to_owned(),
                uri: uri.to_owned(),
                structured_content: None,
                meta: None,
            }),
            Err(error) => {
                warn!(
                    server_id,
                    uri,
                    error = %error,
                    "MCP Apps view refused; the tool call is shown without it"
                );
                None
            }
        }
    }

    /// List all available tools for a chat across all configured MCP servers
    pub async fn list_tools(
        &self,
        chat_id: Uuid,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<Vec<ManagedTool>, Report> {
        self.list_tools_for_server_ids(chat_id, None, auth_context)
            .await
    }

    /// List all available tools for a chat, optionally restricted to a set of server IDs.
    pub async fn list_tools_for_server_ids(
        &self,
        chat_id: Uuid,
        server_id_filter: Option<&HashSet<String>>,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<Vec<ManagedTool>, Report> {
        let discovery = self
            .discover_tools_for_server_ids(chat_id, server_id_filter, auth_context)
            .await;

        if discovery.unavailable_server_ids.is_empty() {
            Ok(discovery.tools)
        } else {
            Err(eyre!(
                "Failed to discover MCP tools: {}",
                discovery.unavailable_server_ids.join(", ")
            ))
        }
    }

    pub async fn discover_tools_for_server_ids(
        &self,
        chat_id: Uuid,
        server_id_filter: Option<&HashSet<String>>,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> ToolDiscoveryResult {
        let mut all_tools = Vec::new();
        let mut unavailable_server_ids = Vec::new();
        let mut needing_auth_server_ids = Vec::new();
        let mut missing_credential_server_ids = Vec::new();
        let mut server_ids: Vec<String> = self
            .configuration
            .read()
            .await
            .server_configs
            .keys()
            .filter(|server_id| {
                server_id_filter
                    .map(|filter| filter.contains(*server_id))
                    .unwrap_or(true)
            })
            .cloned()
            .collect();
        // The configuration is a map: sorted, the tools reach the model in
        // the same order in every process.
        server_ids.sort();

        let creation_results = join_all(server_ids.iter().map(|server_id| async move {
            (
                server_id.clone(),
                self.tools_for_server(chat_id, server_id, auth_context)
                    .await,
            )
        }))
        .await;

        for (server_id, creation_result) in creation_results {
            let tools = match creation_result {
                Ok(tools) => tools,
                Err(e) => {
                    if Self::is_missing_forwarded_credential_error(&e) {
                        debug!(
                            chat_id = %chat_id,
                            server_id = %server_id,
                            error = %e,
                            "Skipping MCP server because the required forwarded credential is unavailable"
                        );
                        missing_credential_server_ids.push(server_id);
                        continue;
                    }
                    if Self::is_oauth_authorization_required_error(&e) {
                        debug!(
                            chat_id = %chat_id,
                            server_id = %server_id,
                            error = %e,
                            "Skipping MCP server during tool discovery because OAuth authorization is required"
                        );
                        // Deliberately non-fatal and NOT `unavailable`: the
                        // server is fine, this user just has not connected it
                        // yet. Recording the id (instead of swallowing the
                        // skip) is what lets a shared assistant tell the user
                        // why its tools differ for them.
                        needing_auth_server_ids.push(server_id);
                        continue;
                    }
                    if Self::is_auth_denied_error(&e) {
                        warn!(
                            chat_id = %chat_id,
                            server_id = %server_id,
                            error = %e,
                            "Skipping MCP server during tool discovery because authentication failed"
                        );
                        missing_credential_server_ids.push(server_id);
                        continue;
                    }
                    warn!(
                        chat_id = %chat_id,
                        server_id = %server_id,
                        error = %e,
                        "Failed to create session for listing tools"
                    );
                    unavailable_server_ids.push(server_id);
                    continue;
                }
            };
            for tool in tools {
                all_tools.push(ManagedTool {
                    server_id: server_id.clone(),
                    tool: tool.tool,
                    approval_argument: tool.approval_argument,
                    destructive_hint_source: tool.sources.destructive_hint,
                    offered_as: None,
                });
            }
        }

        debug!(
            chat_id = %chat_id,
            num_tools = all_tools.len(),
            "Listed tools for chat"
        );

        unavailable_server_ids.sort();
        needing_auth_server_ids.sort();
        missing_credential_server_ids.sort();

        ToolDiscoveryResult {
            tools: all_tools,
            unavailable_server_ids,
            needing_auth_server_ids,
            missing_credential_server_ids,
        }
    }

    fn is_missing_forwarded_credential_error(error: &Report) -> bool {
        let error_msg = error.to_string();
        error_msg.contains("Missing forwarded access token for MCP server")
            || error_msg.contains("Missing forwarded OIDC token for MCP server")
    }

    fn is_auth_denied_error(error: &Report) -> bool {
        if error
            .downcast_ref::<RequestError>()
            .is_some_and(|e| matches!(e.status, Some(401 | 403)))
        {
            return true;
        }
        let error_msg = error.to_string();
        error_msg.contains("401 Unauthorized") || error_msg.contains("403 Forbidden")
    }

    fn is_oauth_authorization_required_error(error: &Report) -> bool {
        let error_msg = error.to_string();
        error_msg.contains("OAuth authorization required")
            || error_msg.contains("OAuth token refresh failed")
    }

    /// Check if an error indicates the session is invalid and should be recreated
    fn is_session_invalid_error(error: &Report) -> bool {
        let error_msg = error.to_string().to_lowercase();

        // Common error patterns that indicate the session is no longer valid
        error_msg.contains("session")
            || error_msg.contains("404")
            || error_msg.contains("not found")
            || error_msg.contains("transport closed")
            || error_msg.contains("connection")
    }

    /// Call a tool on the appropriate MCP server for the given chat, without
    /// naming a surface. Automatically retries once with a new session if
    /// the session has become invalid.
    pub async fn call_tool(
        &self,
        chat_id: Uuid,
        server_id: &str,
        params: CallToolRequestParams,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> Result<CallToolResult, Report> {
        self.call_tool_with_progress(chat_id, server_id, params, auth_context, None, None, None)
            .await
    }

    /// The surface hint a call of `server_id` from `platform` carries: none
    /// unless the server opted in and the surface is one Erato knows. For a
    /// server with MCP Apps on, a surface that shows views takes the view
    /// first.
    async fn surface_hint(&self, server_id: &str, platform: Option<&str>) -> Option<SurfaceHint> {
        let platform = platform?;
        let configuration = self.configuration.read().await;
        let server = configuration
            .server_configs
            .get(server_id)
            .filter(|server| server.surface_hints)?;
        let hint = SurfaceHint::resolve(platform, &configuration.surfaces)?;
        Some(if server.mcp_apps.enabled {
            hint.with_views()
        } else {
            hint
        })
    }

    /// Call a tool for a request from `platform`, its `X-Erato-Platform`
    /// value, which an opted-in server is told along with what that surface
    /// accepts. URL elicitations the server sends while the call runs go to
    /// `elicitation`; without one they are answered `cancel`.
    #[allow(clippy::too_many_arguments)]
    pub async fn call_tool_with_progress(
        &self,
        chat_id: Uuid,
        server_id: &str,
        mut params: CallToolRequestParams,
        auth_context: &McpRequestAuthContext<'_>,
        platform: Option<&str>,
        progress: Option<
            tokio::sync::mpsc::UnboundedSender<rmcp::model::ProgressNotificationParam>,
        >,
        elicitation: Option<ElicitationRoute>,
    ) -> Result<CallToolResult, Report> {
        if let Some(surface) = self.surface_hint(server_id, platform).await {
            surface.add_to_call(&mut params);
        }
        if let Some(request) = self.stateless_request(server_id, auth_context).await? {
            let config = self.server_config(server_id).await?;
            if !is_tool_allowed_by_server_config(&params.name, &config) {
                return Err(McpCallError::report(
                    McpCallFailure::NotSent,
                    "MCP tool is excluded by server configuration",
                ));
            }
            return request.call_tool(params, progress).await;
        }
        // Try calling the tool with the current legacy session
        match self
            .call_tool_internal(
                chat_id,
                server_id,
                params.clone(),
                auth_context,
                progress.clone(),
                elicitation.clone(),
            )
            .await
        {
            Ok(result) => Ok(result),
            Err(e) if Self::is_session_invalid_error(&e) => {
                warn!(
                    chat_id = %chat_id,
                    server_id = %server_id,
                    error = %e,
                    "MCP session appears to be invalid, recreating and retrying"
                );

                // Retry with a new session
                self.call_tool_internal(
                    chat_id,
                    server_id,
                    params,
                    auth_context,
                    progress,
                    elicitation,
                )
                .await
            }
            Err(e) => Err(e),
        }
    }

    /// Internal implementation of call_tool without retry logic
    #[allow(clippy::too_many_arguments)]
    async fn call_tool_internal(
        &self,
        chat_id: Uuid,
        server_id: &str,
        params: CallToolRequestParams,
        auth_context: &McpRequestAuthContext<'_>,
        progress: Option<
            tokio::sync::mpsc::UnboundedSender<rmcp::model::ProgressNotificationParam>,
        >,
        elicitation: Option<ElicitationRoute>,
    ) -> Result<CallToolResult, Report> {
        // Ensure session exists
        let key = self
            .get_or_create_session(chat_id, server_id, auth_context)
            .await?;

        // Call the tool
        let mut sessions_guard = self.sessions.write().await;

        let session = sessions_guard
            .get_mut(&key)
            .ok_or_else(|| eyre!("Session not found after creation"))?;

        session.touch();
        let connection = session._service.clone();
        let peer = session.peer.clone();
        let handler = session._service.service().clone();
        // The SDK allocates the token when sending. Gate notifications until
        // that token is registered, including servers that respond immediately.
        let gate = handler.registration_gate.lock().await;
        drop(sessions_guard);
        let result = async {
            let request = peer
                .send_request_with_option(
                    rmcp::model::ClientRequest::CallToolRequest(rmcp::model::CallToolRequest::new(
                        params,
                    )),
                    rmcp::service::PeerRequestOptions::default(),
                )
                .await
                .map_err(call_error)?;
            let registration = handler.register(request.progress_token.clone(), progress);
            // The call's URL elicitations reach its chat only while it runs.
            let elicitation_registration = elicitation
                .filter(|_| handler.elicitation.url_declared())
                .map(|route| handler.elicitation.register(request.id.clone(), route));
            drop(gate);
            let result = request.await_response().await.map_err(call_error)?;
            drop(registration);
            drop(elicitation_registration);
            Ok::<_, Report>(result)
        }
        .await;
        let configured_server_ids = self.configured_server_ids().await;
        let mut sessions = self.sessions.write().await;
        if let Some(session) = sessions.get_mut(&key)
            && session._service.service().same_connection(&handler)
        {
            if result
                .as_ref()
                .err()
                .is_some_and(Self::is_session_invalid_error)
            {
                // A failing older call must not evict a replacement connection.
                sessions.remove(&key);
                Self::update_active_session_metrics(&sessions, configured_server_ids.into_iter());
            } else {
                session.touch();
            }
        }
        drop(connection);
        match result? {
            rmcp::model::ServerResult::CallToolResult(result) => Ok(result),
            other => Err(McpCallError::report(
                McpCallFailure::Unreadable,
                format!("Unexpected MCP tool response: {other:?}"),
            )),
        }
    }

    /// Perform connectivity checks for all configured MCP servers
    /// This is called during startup to verify server availability
    /// Failures are logged but not fatal
    pub async fn check_connectivity(&self) {
        let server_configs = self.configuration.read().await.server_configs.clone();
        if server_configs.is_empty() {
            info!("No MCP servers configured");
            return;
        }

        info!(
            "Checking connectivity to {} MCP server(s)...",
            server_configs.len()
        );

        for (server_id, config) in &server_configs {
            if matches!(
                config.authentication,
                McpServerAuthenticationConfig::Forwarded { .. }
                    | McpServerAuthenticationConfig::Oauth2 { .. }
            ) {
                info!(
                    server_id = %server_id,
                    "Skipping MCP connectivity check because this server requires request-scoped or user-scoped authentication"
                );
                continue;
            }
            info!(
                server_id = %server_id,
                transport_type = %config.transport_type,
                url = %config.url,
                "Checking MCP server connectivity"
            );

            let status = self
                .probe_connection(server_id, &McpRequestAuthContext::default())
                .await;
            info!(
                server_id,
                ?status,
                "MCP startup connectivity check complete"
            );
        }

        info!("MCP server connectivity checks complete");
    }

    pub async fn probe_connection(
        &self,
        server_id: &str,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> McpServerConnectionStatus {
        let probe = async {
            if let Some(request) = self.stateless_request(server_id, auth_context).await? {
                return request.list_tools(true).await.map(|_| ());
            }
            let config = self.server_config(server_id).await?;
            // Own the connection instead of sharing a cached probe session. Auth
            // is resolved only by the transport, and dropping this future also
            // drops the service's cancellation guard.
            let service = create_mcp_service(server_id, &config, auth_context).await?;
            // Dropping the service cancels it without delaying the result for
            // the transport's best-effort remote session deletion.
            service
                .peer()
                .list_tools(Default::default())
                .await
                .map(|_| ())
                .map_err(Report::new)
        };
        match tokio::time::timeout(CONNECTION_PROBE_TIMEOUT, probe).await {
            Ok(result) => Self::connection_status_from_session_result(result),
            Err(_) => {
                warn!(server_id, "MCP connection probe timed out");
                McpServerConnectionStatus::Failure
            }
        }
    }

    /// List one server's tools for a user, keeping the session cached under
    /// `ENUMERATION_CHAT_ID` so a repeat listing inside the idle window is
    /// served without reconnecting.
    pub async fn enumerate_tools(
        &self,
        server_id: &str,
        auth_context: &McpRequestAuthContext<'_>,
    ) -> McpServerToolEnumeration {
        let result = self
            .tools_for_server(ENUMERATION_CHAT_ID, server_id, auth_context)
            .await;
        let tools = result.as_ref().cloned().unwrap_or_default();
        McpServerToolEnumeration {
            status: Self::connection_status_from_session_result(result),
            tools,
        }
    }

    /// Number of cached sessions for a server across all chats and identities.
    pub async fn active_session_count(&self, server_id: &str) -> usize {
        self.sessions
            .read()
            .await
            .keys()
            .filter(|(_, existing_server_id, _)| existing_server_id == server_id)
            .count()
    }

    fn connection_status_from_session_result<T>(
        result: Result<T, Report>,
    ) -> McpServerConnectionStatus {
        match result {
            Ok(_) => McpServerConnectionStatus::Success,
            Err(error) if Self::is_missing_forwarded_credential_error(&error) => {
                McpServerConnectionStatus::NeedsAuthentication
            }
            Err(error) if Self::is_auth_denied_error(&error) => {
                McpServerConnectionStatus::NeedsAuthentication
            }
            Err(error) if Self::is_oauth_authorization_required_error(&error) => {
                McpServerConnectionStatus::NeedsAuthentication
            }
            Err(_) => McpServerConnectionStatus::Failure,
        }
    }
}

/// A tool with its associated server ID
#[derive(Debug, Clone)]
pub struct ManagedTool {
    pub server_id: String,
    pub tool: Tool,
    /// The server's consent argument when this tool declares it; hidden from
    /// the model and written by Erato at dispatch.
    pub approval_argument: Option<String>,
    /// Who set the tool's destructive hint, which a card names.
    pub destructive_hint_source: crate::services::mcp_tool_annotations::McpToolAnnotationSource,
    /// The name the model is offered the tool under, set only where it is not
    /// `tool.name`: when another server or one of Erato's own tools uses the
    /// same bare name, it is a name qualified with the server (see
    /// `mcp_tool_names`). The server is always called with `tool.name`.
    pub offered_as: Option<String>,
}

impl ManagedTool {
    /// The name the tool is offered to the model under and dispatched by.
    pub fn model_name(&self) -> &str {
        self.offered_as.as_deref().unwrap_or(&self.tool.name)
    }
}

#[cfg(test)]
mod tests {
    use super::{
        ENUMERATION_CHAT_ID, McpSessionManager, filter_tools_by_server_config,
        is_tool_allowed_by_server_config, is_tool_allowed_to_wait, wildcard_matches,
    };
    use crate::config::{
        AppConfig, McpRuntimeConfig, McpServerAuthenticationConfig, McpServerConfig,
        McpSurfaceConfig,
    };
    use rmcp::model::Tool;

    pub(super) fn server_config(
        allow_tools: Option<Vec<&str>>,
        exclude_tools: Vec<&str>,
    ) -> McpServerConfig {
        McpServerConfig {
            display_name: None,
            approval_argument: None,
            glossary: Default::default(),
            surface_hints: false,
            mcp_apps: Default::default(),
            elicitation: Default::default(),
            protocol_mode: Default::default(),
            transport_type: "streamable_http".to_string(),
            url: "http://localhost/mcp".to_string(),
            http_headers: None,
            allow_tools: allow_tools
                .map(|patterns| patterns.into_iter().map(str::to_string).collect()),
            exclude_tools: exclude_tools.into_iter().map(str::to_string).collect(),
            wait_tools: vec![],
            authentication: McpServerAuthenticationConfig::None,
            max_session_idle_seconds: None,
            default_tool_annotations: Default::default(),
            override_tool_annotations: Default::default(),
            tools: Default::default(),
        }
    }

    #[test]
    fn enumeration_sessions_never_share_the_probe_key() {
        assert_ne!(ENUMERATION_CHAT_ID, sea_orm::prelude::Uuid::nil());
    }

    #[test]
    fn wildcard_patterns_match_tool_names() {
        assert!(wildcard_matches("*", "get_page"));
        assert!(wildcard_matches("get_*", "get_page"));
        assert!(wildcard_matches("*_page", "get_page"));
        assert!(wildcard_matches("get*page", "get_cached_page"));
        assert!(!wildcard_matches("get_*", "list_pages"));
        assert!(!wildcard_matches("get_page", "get_pages"));
    }

    #[test]
    fn omitted_allowlist_is_equivalent_to_wildcard() {
        let omitted_allowlist = server_config(None, vec![]);
        let wildcard_allowlist = server_config(Some(vec!["*"]), vec![]);

        for tool_name in ["get_page", "delete_page"] {
            assert!(is_tool_allowed_by_server_config(
                tool_name,
                &omitted_allowlist
            ));
            assert!(is_tool_allowed_by_server_config(
                tool_name,
                &wildcard_allowlist
            ));
        }
    }

    #[test]
    fn explicitly_empty_allowlist_allows_no_tools() {
        let config = server_config(Some(vec![]), vec![]);

        assert!(!is_tool_allowed_by_server_config("get_page", &config));
    }

    #[test]
    fn allowlist_is_applied_before_excludelist() {
        let config = server_config(
            Some(vec!["get_*", "list_pages"]),
            vec!["*_secret", "get_raw*"],
        );

        assert!(is_tool_allowed_by_server_config("get_page", &config));
        assert!(is_tool_allowed_by_server_config("list_pages", &config));
        assert!(!is_tool_allowed_by_server_config("delete_page", &config));
        assert!(!is_tool_allowed_by_server_config("get_secret", &config));
        assert!(!is_tool_allowed_by_server_config("get_raw_page", &config));
    }

    #[test]
    fn wait_tool_patterns_are_matched_independently() {
        let mut config = server_config(None, vec![]);
        config.wait_tools = vec!["dispatch_*".to_string(), "poll_status".to_string()];

        assert!(is_tool_allowed_to_wait("dispatch_research", &config));
        assert!(is_tool_allowed_to_wait("poll_status", &config));
        assert!(!is_tool_allowed_to_wait("get_result", &config));
    }

    #[test]
    fn server_tool_list_is_filtered_in_original_order() {
        let config = server_config(Some(vec!["get_*", "list_pages"]), vec!["get_secret"]);
        let tools = ["delete_page", "get_page", "get_secret", "list_pages"]
            .into_iter()
            .map(|name| {
                let mut tool = Tool::default();
                tool.name = name.to_string().into();
                tool
            })
            .collect();

        let filtered_names = filter_tools_by_server_config(tools, &config)
            .into_iter()
            .map(|tool| tool.name.into_owned())
            .collect::<Vec<_>>();

        assert_eq!(filtered_names, vec!["get_page", "list_pages"]);
    }

    #[tokio::test]
    async fn reconfigure_reports_only_servers_with_effective_session_changes() {
        let mut app_config = AppConfig::default();
        let mut unchanged = server_config(None, vec![]);
        unchanged.max_session_idle_seconds = Some(30);
        app_config
            .mcp_servers
            .insert("unchanged".to_string(), unchanged.clone());
        app_config
            .mcp_servers
            .insert("changed".to_string(), server_config(None, vec![]));
        let manager = McpSessionManager::new(&app_config);

        let mut next = McpRuntimeConfig::from_app_config(&app_config);
        next.mcp_servers_global.max_session_idle_seconds = Some(120);
        next.mcp_servers.get_mut("changed").unwrap().url = "http://localhost/changed".to_string();

        assert_eq!(manager.reconfigure(&next).await, vec!["changed"]);
        assert!(manager.reconfigure(&next).await.is_empty());

        next.mcp_servers.remove("changed");
        next.mcp_servers
            .insert("added".to_string(), server_config(None, vec![]));
        assert_eq!(manager.reconfigure(&next).await, vec!["added", "changed"]);
    }

    #[tokio::test]
    async fn surface_lists_reload_without_dropping_sessions() {
        let mut app_config = AppConfig::default();
        app_config
            .mcp_servers
            .insert("files".to_string(), server_config(None, vec![]));
        let manager = McpSessionManager::new(&app_config);
        assert_eq!(manager.surface_hint("files", Some("web")).await, None);

        let mut next = McpRuntimeConfig::from_app_config(&app_config);
        next.mcp_servers_global.surfaces.insert(
            "teams-bot".to_string(),
            McpSurfaceConfig {
                accept: vec!["image/jpeg".to_string()],
            },
        );
        assert!(manager.reconfigure(&next).await.is_empty());
        assert_eq!(manager.surface_hint("files", Some("teams-bot")).await, None);

        next.mcp_servers.get_mut("files").unwrap().surface_hints = true;
        assert_eq!(manager.reconfigure(&next).await, vec!["files"]);
        assert_eq!(
            manager
                .surface_hint("files", Some("teams-bot"))
                .await
                .unwrap()
                .to_value(),
            serde_json::json!({"surface": "teams-bot", "accept": ["image/jpeg"]})
        );
        assert_eq!(manager.surface_hint("files", None).await, None);
        assert_eq!(manager.surface_hint("other", Some("web")).await, None);

        // With MCP Apps on, the web app takes the view first; the Teams bot
        // shows no views and keeps its list.
        next.mcp_servers.get_mut("files").unwrap().mcp_apps = crate::config::McpAppsConfig {
            enabled: true,
            sandbox_origin: Some("https://mcp-apps.example.net".to_string()),
        };
        manager.reconfigure(&next).await;
        assert_eq!(
            manager
                .surface_hint("files", Some("web"))
                .await
                .unwrap()
                .to_value(),
            serde_json::json!({"surface": "web",
                "accept": ["text/html;profile=mcp-app", "image/svg+xml", "image/png"]})
        );
        assert_eq!(
            manager
                .surface_hint("files", Some("teams-bot"))
                .await
                .unwrap()
                .to_value(),
            serde_json::json!({"surface": "teams-bot", "accept": ["image/jpeg"]})
        );
    }
}

#[cfg(test)]
#[path = "mcp_progress_tests.rs"]
mod progress_tests;

#[cfg(test)]
#[path = "mcp_apps_tests.rs"]
mod apps_tests;

#[cfg(test)]
#[path = "mcp_elicitation_tests.rs"]
mod elicitation_tests;

impl erato_memory::HeapSize for McpSessionManager {
    fn heap_size(&self, c: &mut erato_memory::Context) {
        c.measure(&self.sessions);
        c.measure(&self.configuration);
        c.measure(&self.http_servers);
        c.measure(&self.creation_gates);
        c.measure(&self.generation);
        for (key, cached) in self.app_views.iter() {
            c.measure(&*key);
            c.measure(&cached.view);
        }
        for (key, reason) in self.app_view_failures.iter() {
            c.measure(&*key);
            c.measure(&reason);
        }
        c.opaque(&self._cleanup_task);
    }
}
