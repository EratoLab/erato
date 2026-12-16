//! Wire-level fixtures exercise the actual SSE and Streamable HTTP clients.
use super::*;
use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    response::{IntoResponse, Response, Sse, sse::Event},
    routing::{get, post},
};
use serde_json::{Value, json};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio_stream::wrappers::UnboundedReceiverStream;

type Events = UnboundedSender<Result<Event, std::convert::Infallible>>;

/// A deterministic server-side pause. The handler parks until the test lets
/// it go, so a concurrency assertion can be about ORDER — did B finish while
/// A was still in flight — instead of about elapsed time. `just test` runs
/// nextest with `--retries 2`, which would quietly mask a timing flake.
#[derive(Debug)]
struct Gate {
    entered: tokio::sync::Semaphore,
    release: tokio::sync::Semaphore,
}

impl Default for Gate {
    fn default() -> Self {
        Self {
            entered: tokio::sync::Semaphore::new(0),
            release: tokio::sync::Semaphore::new(0),
        }
    }
}

impl Gate {
    /// Server side: announce arrival, then park until the test releases us.
    async fn park(&self) {
        self.entered.add_permits(1);
        self.release.acquire().await.unwrap().forget();
    }

    /// Test side: return once a handler is parked inside the gate.
    async fn wait_entered(&self) {
        self.entered.acquire().await.unwrap().forget();
    }

    /// Test side: let one parked handler go.
    fn release(&self) {
        self.release.add_permits(1);
    }
}

#[derive(Clone, Default)]
struct WireServer {
    events: Arc<tokio::sync::Mutex<Option<Events>>>,
    attempts: Arc<std::sync::atomic::AtomicUsize>,
    /// Parks a `tools/call` whose marker is `gate`.
    call_gate: Arc<Gate>,
    /// Parks the `tools/list` that a new session issues while connecting.
    list_gate: Arc<Gate>,
    list_disconnected: Arc<tokio::sync::Notify>,
    /// `_meta` of each `tools/list` and `tools/call`, in arrival order.
    list_meta: Arc<std::sync::Mutex<Vec<Value>>>,
    call_meta: Arc<std::sync::Mutex<Vec<Value>>>,
}

async fn sse_connect(State(state): State<WireServer>) -> Response {
    let (tx, rx) = unbounded_channel();
    tx.send(Ok(Event::default().event("endpoint").data("/messages")))
        .unwrap();
    *state.events.lock().await = Some(tx);
    Sse::new(UnboundedReceiverStream::new(rx)).into_response()
}

async fn emit(request: Value, tx: Events, state: WireServer) {
    let result = match request["method"].as_str().unwrap_or_default() {
        "initialize" => {
            json!({"protocolVersion": request["params"]["protocolVersion"], "capabilities": {"tools": {}}, "serverInfo": {"name": "progress-test", "version": "1"}})
        }
        "tools/list" => {
            state
                .list_meta
                .lock()
                .unwrap()
                .push(request["params"]["_meta"].clone());
            json!({"tools": [{"name": "read_file", "inputSchema": {"type": "object"}}]})
        }
        "tools/call" => {
            state
                .call_meta
                .lock()
                .unwrap()
                .push(request["params"]["_meta"].clone());
            let marker = request["params"]["arguments"]["marker"].as_str().unwrap();
            let token = request["params"]["_meta"]["progressToken"].clone();
            assert!(!token.is_null(), "SDK must request progress");
            if marker == "gate" {
                state.call_gate.park().await;
            }
            if marker == "error"
                || (marker == "retry"
                    && state
                        .attempts
                        .fetch_add(1, std::sync::atomic::Ordering::SeqCst)
                        == 0)
            {
                let message = if marker == "retry" {
                    "session invalid"
                } else {
                    "tool failed"
                };
                let _ = tx.send(Ok(Event::default().event("message").data(json!({"jsonrpc":"2.0", "id":request["id"], "error":{"code":-32603,"message":message}}).to_string())));
                return;
            }
            if marker != "silent" && marker != "gate" {
                for step in 1..=3 {
                    let mut params = json!({"progressToken": token, "progress": step});
                    if step != 2 {
                        params["total"] = json!(3);
                        params["message"] = json!(format!("{marker} step {step}"));
                    }
                    if tx.send(Ok(Event::default().event("message").data(json!({"jsonrpc":"2.0", "method":"notifications/progress", "params":params}).to_string()))).is_err() { return; }
                    if marker != "burst" {
                        tokio::time::sleep(Duration::from_millis(30)).await;
                    }
                }
            }
            json!({"content": [{"type":"text", "text":"done"}]})
        }
        _ => return,
    };
    let _ = tx.send(Ok(Event::default().event("message").data(
        json!({"jsonrpc":"2.0", "id":request["id"], "result":result}).to_string(),
    )));
}

async fn sse_post(State(state): State<WireServer>, Json(request): Json<Value>) -> StatusCode {
    let tx = state.events.lock().await.clone().unwrap();
    tokio::spawn(emit(request, tx, state));
    StatusCode::ACCEPTED
}

async fn http_post(State(state): State<WireServer>, Json(request): Json<Value>) -> Response {
    if request.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }
    let (tx, rx) = unbounded_channel();
    tokio::spawn(emit(request, tx, state));
    Sse::new(UnboundedReceiverStream::new(rx)).into_response()
}

/// Same as `http_post`, but parks the `tools/list` a connecting session
/// issues. `tools/list` carries no arguments, so the marker trick the call
/// gate uses cannot reach it — the route is the discriminator instead.
async fn http_post_gated_list(
    State(state): State<WireServer>,
    Json(request): Json<Value>,
) -> Response {
    if request.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }
    let (tx, rx) = unbounded_channel();
    let parks = request["method"].as_str() == Some("tools/list");
    let list_gate = state.list_gate.clone();
    tokio::spawn(async move {
        if parks {
            tokio::select! {
                _ = list_gate.park() => {},
                _ = tx.closed() => {
                    state.list_disconnected.notify_one();
                    return;
                }
            }
        }
        emit(request, tx, state).await;
    });
    Sse::new(UnboundedReceiverStream::new(rx)).into_response()
}

async fn exercise(manager: &McpSessionManager, chat: Uuid, server: &str) {
    let (tx, mut rx) = unbounded_channel();
    let mut params = CallToolRequestParams::default();
    params.name = "read_file".into();
    let marker = Uuid::new_v4().to_string();
    params.arguments = json!({"marker": marker}).as_object().cloned();
    let auth = McpRequestAuthContext::default();
    let call = manager.call_tool_with_progress(chat, server, params, &auth, None, Some(tx), None);
    tokio::pin!(call);
    for step in 1..=3 {
        let update = tokio::select! {
            update = rx.recv() => update.unwrap(),
            result = &mut call => panic!("tool completed before progress {step}: {result:?}"),
        };
        assert_eq!(update.progress, f64::from(step));
        assert_eq!(update.total, if step == 2 { None } else { Some(3.0) });
        assert_eq!(
            update.message,
            if step == 2 {
                None
            } else {
                Some(format!("{marker} step {step}"))
            }
        );
    }
    assert!(call.await.is_ok());
    assert!(rx.recv().await.is_none());
}

#[tokio::test]
async fn progress_arrives_before_results_over_both_transports() {
    let app = Router::new()
        .route("/sse", get(sse_connect))
        .route("/messages", post(sse_post))
        .route("/mcp", post(http_post))
        .with_state(WireServer::default());
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    let mut config = AppConfig::default();
    for (id, transport, path) in [
        ("sse", "sse", "sse"),
        ("http-a", "streamable_http", "mcp"),
        ("http-b", "streamable_http", "mcp"),
    ] {
        let mut entry = super::tests::server_config(None, vec![]);
        entry.protocol_mode = crate::config::McpProtocolMode::Legacy;
        entry.transport_type = transport.to_owned();
        entry.url = format!("http://{address}/{path}");
        config.mcp_servers.insert(id.to_owned(), entry);
    }
    let manager = McpSessionManager::new(&config);
    let chat_a = Uuid::new_v4();
    let chat_b = Uuid::new_v4();
    tokio::time::timeout(Duration::from_secs(10), async {
        // Same chat across servers, different chats on one server, and two
        // simultaneous calls in a shared session all have independent routes.
        tokio::join!(
            exercise(&manager, chat_a, "sse"),
            exercise(&manager, chat_a, "http-a"),
            exercise(&manager, chat_a, "http-a"),
            exercise(&manager, chat_b, "http-a"),
            exercise(&manager, chat_a, "http-b"),
        );
    })
    .await
    .unwrap();
    for marker in ["error", "silent", "retry", "burst"] {
        let (tx, mut rx) = unbounded_channel();
        let mut params = CallToolRequestParams::default();
        params.name = "read_file".into();
        params.arguments = json!({"marker": marker}).as_object().cloned();
        let result = tokio::time::timeout(
            Duration::from_secs(5),
            manager.call_tool_with_progress(
                chat_a,
                "http-b",
                params,
                &McpRequestAuthContext::default(),
                None,
                Some(tx),
                None,
            ),
        )
        .await
        .unwrap();
        assert_eq!(result.is_err(), marker == "error");
        let mut updates = Vec::new();
        while let Some(update) = rx.recv().await {
            updates.push(update);
        }
        assert_eq!(
            updates.len(),
            if matches!(marker, "retry" | "burst") {
                3
            } else {
                0
            }
        );
    }
    for session in manager.sessions.read().await.values() {
        assert!(!session._service.service().has_active_calls());
    }
    server.abort();
}

#[tokio::test]
#[ignore = "requires mock-mcp-server; set MCP_PROGRESS_TEST_URL to its /mcp/progress endpoint"]
async fn existing_progress_mock_delivers_three_updates_before_result() {
    let mut config = AppConfig::default();
    let mut server = super::tests::server_config(None, vec![]);
    server.url = std::env::var("MCP_PROGRESS_TEST_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:44321/mcp/progress".into());
    config.mcp_servers.insert("progress".into(), server);
    let manager = McpSessionManager::new(&config);
    let (tx, mut rx) = unbounded_channel();
    let mut params = CallToolRequestParams::default();
    params.name = "read_file".into();
    params.arguments = json!({"path":"docs/readme.txt"}).as_object().cloned();
    let auth = McpRequestAuthContext::default();
    let call = manager.call_tool_with_progress(
        Uuid::new_v4(),
        "progress",
        params,
        &auth,
        None,
        Some(tx),
        None,
    );
    tokio::pin!(call);
    tokio::time::timeout(Duration::from_secs(30), async {
        for step in 1..=3 {
            let update = tokio::select! {
                update = rx.recv() => update.unwrap(),
                result = &mut call => panic!("mock completed before progress {step}: {result:?}"),
            };
            assert_eq!(update.progress, f64::from(step));
            assert_eq!(update.total, Some(3.0));
            assert_eq!(update.message, Some(format!("Reading file step {step}/3")));
        }
        let result = call.await.unwrap();
        assert!(
            serde_json::to_string(&result)
                .unwrap()
                .contains("This is a mock README file.")
        );
    })
    .await
    .unwrap();
    assert!(rx.recv().await.is_none());
}

/// Bind the wire fixture on an ephemeral port and return its address.
async fn serve(app: Router) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (address, handle)
}

fn streamable(address: std::net::SocketAddr, path: &str) -> McpServerConfig {
    let mut entry = super::tests::server_config(None, vec![]);
    entry.protocol_mode = crate::config::McpProtocolMode::Legacy;
    entry.transport_type = "streamable_http".to_owned();
    entry.url = format!("http://{address}/{path}");
    entry
}

async fn call(
    manager: &McpSessionManager,
    chat: Uuid,
    server: &str,
    marker: &str,
) -> Result<CallToolResult, Report> {
    let mut params = CallToolRequestParams::default();
    params.name = "read_file".into();
    params.arguments = json!({ "marker": marker }).as_object().cloned();
    manager
        .call_tool_with_progress(
            chat,
            server,
            params,
            &McpRequestAuthContext::default(),
            None,
            None,
            None,
        )
        .await
}

/// A legacy server that opted in finds the surface in each call's `_meta`,
/// beside the SDK's progress token, and the arguments are left alone. One
/// cached session serves calls from different surfaces, tool listing carries
/// no hint, and a server that did not opt in is told nothing.
#[tokio::test]
async fn an_opted_in_legacy_server_finds_the_surface_in_each_calls_meta() {
    use crate::services::mcp_surface::SURFACE_HINT_KEY;
    let state = WireServer::default();
    let (address, server) = serve(
        Router::new()
            .route("/mcp", post(http_post))
            .with_state(state.clone()),
    )
    .await;
    let mut config = AppConfig::default();
    let mut opted_in = streamable(address, "mcp");
    opted_in.surface_hints = true;
    config.mcp_servers.insert("opted-in".into(), opted_in);
    config
        .mcp_servers
        .insert("plain".into(), streamable(address, "mcp"));
    let manager = McpSessionManager::new(&config);
    let chat = Uuid::new_v4();
    for (server_id, platform) in [
        ("opted-in", Some("teams-bot")),
        ("opted-in", Some("teams")),
        ("opted-in", Some("onenote")),
        ("opted-in", None),
        ("plain", Some("teams")),
    ] {
        let mut params = CallToolRequestParams::default();
        params.name = "read_file".into();
        params.arguments = json!({"marker": "silent"}).as_object().cloned();
        tokio::time::timeout(
            Duration::from_secs(5),
            manager.call_tool_with_progress(
                chat,
                server_id,
                params,
                &McpRequestAuthContext::default(),
                platform,
                None,
                None,
            ),
        )
        .await
        .unwrap()
        .unwrap();
    }

    let calls = state.call_meta.lock().unwrap().clone();
    let hints = calls
        .iter()
        .map(|meta| meta.get(SURFACE_HINT_KEY).cloned())
        .collect::<Vec<_>>();
    assert_eq!(
        hints,
        [
            Some(json!({"surface": "teams-bot", "accept": ["image/png"]})),
            Some(json!({"surface": "teams", "accept": ["image/svg+xml", "image/png"]})),
            None,
            None,
            None,
        ]
    );
    assert!(
        calls.iter().all(|meta| meta.get("progressToken").is_some()),
        "{calls:?}"
    );
    let lists = state.list_meta.lock().unwrap().clone();
    assert_eq!(lists.len(), 2, "one tool list per cached session");
    assert!(
        lists
            .iter()
            .all(|meta| meta.get(SURFACE_HINT_KEY).is_none()),
        "{lists:?}"
    );
    assert_eq!(manager.active_session_count("opted-in").await, 1);
    server.abort();
}

/// The regression net for bounded fan-out: N children calling MCP tools at
/// once must not queue behind each other on the session map.
#[tokio::test]
async fn a_tool_call_in_flight_does_not_hold_the_session_map() {
    let state = WireServer::default();
    let (address, server) = serve(
        Router::new()
            .route("/mcp", post(http_post))
            .with_state(state.clone()),
    )
    .await;

    let mut config = AppConfig::default();
    for id in ["parked", "prompt"] {
        config
            .mcp_servers
            .insert(id.to_owned(), streamable(address, "mcp"));
    }
    let manager = Arc::new(McpSessionManager::new(&config));
    let chat = Uuid::new_v4();

    let parked = tokio::spawn({
        let manager = Arc::clone(&manager);
        async move { call(&manager, chat, "parked", "gate").await }
    });
    state.call_gate.wait_entered().await;

    // The second server has no session yet, so this takes the session map for
    // read and then for write. A guard held across the first call's response
    // wait would deadlock here rather than merely slow it down.
    tokio::time::timeout(
        Duration::from_secs(10),
        call(&manager, chat, "prompt", "silent"),
    )
    .await
    .expect("a call on another session must not wait for one in flight")
    .expect("the second call must succeed");

    assert!(
        !parked.is_finished(),
        "the gated call must still be waiting for its response"
    );
    state.call_gate.release();
    parked.await.unwrap().unwrap();
    server.abort();
}

/// Creating a session dials the server and lists its tools. Holding the
/// configuration lock across that made every later reader wait behind a
/// queued reload, because tokio's `RwLock` is write-preferring.
#[tokio::test]
async fn a_connect_in_flight_does_not_hold_the_configuration_lock() {
    let state = WireServer::default();
    let (address, server) = serve(
        Router::new()
            .route("/mcp", post(http_post))
            .route("/mcp-gated", post(http_post_gated_list))
            .with_state(state.clone()),
    )
    .await;

    let mut config = AppConfig::default();
    config
        .mcp_servers
        .insert("connecting".to_owned(), streamable(address, "mcp-gated"));
    let manager = Arc::new(McpSessionManager::new(&config));
    let chat = Uuid::new_v4();

    let connecting = tokio::spawn({
        let manager = Arc::clone(&manager);
        async move { call(&manager, chat, "connecting", "silent").await }
    });
    state.list_gate.wait_entered().await;

    // A reload wants the configuration for write. The server being dialled is
    // left untouched, so nothing invalidates the session under construction.
    let mut next = McpRuntimeConfig::from_app_config(&config);
    next.mcp_servers
        .insert("added".to_owned(), streamable(address, "mcp"));
    let changed = tokio::time::timeout(Duration::from_secs(10), manager.reconfigure(&next))
        .await
        .expect("a reload must not wait for an in-flight connect");
    assert_eq!(changed, vec!["added"]);

    assert!(
        !connecting.is_finished(),
        "the connect must still be waiting on its tool listing"
    );
    state.list_gate.release();
    connecting.await.unwrap().unwrap();
    server.abort();
}

#[tokio::test]
async fn annotation_reload_during_connection_cannot_cache_stale_hints() {
    use crate::services::mcp_tool_annotations::McpToolAnnotationSource;

    let state = WireServer::default();
    let (address, server) = serve(
        Router::new()
            .route("/mcp", post(http_post_gated_list))
            .with_state(state.clone()),
    )
    .await;
    let mut config = AppConfig::default();
    config
        .mcp_servers
        .insert("files".into(), streamable(address, "mcp"));
    config
        .mcp_servers_global
        .default_tool_annotations
        .read_only_hint = Some(false);
    let manager = Arc::new(McpSessionManager::new(&config));
    let listing = tokio::spawn({
        let manager = manager.clone();
        async move {
            manager
                .enumerate_tools("files", &McpRequestAuthContext::default())
                .await
        }
    });
    state.list_gate.wait_entered().await;
    let mut next = McpRuntimeConfig::from_app_config(&config);
    next.mcp_servers_global
        .default_tool_annotations
        .read_only_hint = Some(true);
    assert_eq!(manager.reconfigure(&next).await, vec!["files"]);
    state.list_gate.release();
    // The old connection is discarded and a fresh listing uses the new config.
    tokio::time::timeout(Duration::from_secs(5), state.list_gate.wait_entered())
        .await
        .unwrap();
    state.list_gate.release();
    let enumeration = tokio::time::timeout(Duration::from_secs(5), listing)
        .await
        .unwrap()
        .unwrap();
    assert_eq!(enumeration.status, McpServerConnectionStatus::Success);
    assert_eq!(
        enumeration.tools[0]
            .tool
            .annotations
            .as_ref()
            .unwrap()
            .read_only_hint,
        Some(true)
    );
    assert_eq!(
        enumeration.tools[0].sources.read_only_hint,
        McpToolAnnotationSource::GlobalDefault
    );
    assert_eq!(manager.active_session_count("files").await, 1);
    server.abort();
}

#[tokio::test]
async fn discovery_and_enumeration_share_effective_hints_and_reload_removes_them() {
    use crate::config::{McpToolAnnotationsConfig, McpToolConfig};
    use crate::services::mcp_tool_annotations::McpToolAnnotationSource;

    let (address, server) = serve(
        Router::new()
            .route("/mcp", post(http_post))
            .with_state(WireServer::default()),
    )
    .await;
    let mut config = AppConfig::default();
    config
        .mcp_servers
        .insert("files".into(), streamable(address, "mcp"));
    config
        .mcp_servers
        .insert("other".into(), streamable(address, "mcp"));
    config
        .mcp_servers_global
        .default_tool_annotations
        .read_only_hint = Some(false);
    let files = config.mcp_servers.get_mut("files").unwrap();
    files.default_tool_annotations.destructive_hint = Some(false);
    files.tools.insert(
        "read_file".into(),
        McpToolConfig {
            override_tool_annotations: McpToolAnnotationsConfig {
                read_only_hint: Some(true),
                ..Default::default()
            },
            ..Default::default()
        },
    );
    let manager = McpSessionManager::new(&config);
    let auth = McpRequestAuthContext::default();
    let discovery = manager
        .discover_tools_for_server_ids(Uuid::new_v4(), None, &auth)
        .await;
    let enumeration = manager.enumerate_tools("files", &auth).await;
    assert_eq!(enumeration.status, McpServerConnectionStatus::Success);
    let listed = &enumeration.tools[0];
    assert_eq!(
        discovery
            .tools
            .iter()
            .find(|tool| tool.server_id == "files")
            .unwrap()
            .tool,
        listed.tool
    );
    assert_eq!(
        listed.sources.read_only_hint,
        McpToolAnnotationSource::ToolOverride
    );
    assert_eq!(
        listed.sources.destructive_hint,
        McpToolAnnotationSource::ServerDefault
    );
    assert_eq!(
        listed.sources.open_world_hint,
        McpToolAnnotationSource::ProtocolDefault
    );
    let other = discovery
        .tools
        .iter()
        .find(|tool| tool.server_id == "other")
        .unwrap();
    assert_eq!(
        other.tool.annotations.as_ref().unwrap().read_only_hint,
        Some(false)
    );
    assert_eq!(manager.active_session_count("files").await, 2);

    let mut next = McpRuntimeConfig::from_app_config(&config);
    next.mcp_servers.get_mut("files").unwrap().tools.clear();
    next.mcp_servers
        .get_mut("files")
        .unwrap()
        .default_tool_annotations = Default::default();
    assert_eq!(manager.reconfigure(&next).await, vec!["files"]);
    assert_eq!(manager.active_session_count("files").await, 0);
    assert_eq!(manager.active_session_count("other").await, 1);
    assert_eq!(
        manager.enumerate_tools("files", &auth).await.tools[0]
            .sources
            .read_only_hint,
        McpToolAnnotationSource::GlobalDefault
    );

    next.mcp_servers_global.default_tool_annotations = Default::default();
    assert_eq!(manager.reconfigure(&next).await, vec!["files", "other"]);
    assert_eq!(manager.active_session_count("files").await, 0);
    assert_eq!(manager.active_session_count("other").await, 0);
    assert!(
        manager.enumerate_tools("files", &auth).await.tools[0]
            .tool
            .annotations
            .is_none()
    );
    assert!(manager.reconfigure(&next).await.is_empty());
    next.mcp_servers_global.show_frontend_tab = true;
    next.mcp_servers_global.approval.enabled = true;
    assert!(manager.reconfigure(&next).await.is_empty());
    assert_eq!(manager.active_session_count("files").await, 1);
    server.abort();
}

#[tokio::test]
async fn connection_probe_timeout_and_cancellation_close_the_uncached_connection() {
    for cancel in [false, true] {
        let state = WireServer::default();
        let (address, server) = serve(
            Router::new()
                .route("/mcp", post(http_post_gated_list))
                .with_state(state.clone()),
        )
        .await;
        let mut config = AppConfig::default();
        config
            .mcp_servers
            .insert("probe".into(), streamable(address, "mcp"));
        let manager = Arc::new(McpSessionManager::new(&config));
        let probe = tokio::spawn({
            let manager = manager.clone();
            async move {
                manager
                    .probe_connection("probe", &McpRequestAuthContext::default())
                    .await
            }
        });
        tokio::time::timeout(Duration::from_secs(5), state.list_gate.wait_entered())
            .await
            .unwrap();
        assert_eq!(manager.active_session_count("probe").await, 0);
        if cancel {
            probe.abort();
            assert!(probe.await.unwrap_err().is_cancelled());
        } else {
            let result =
                tokio::time::timeout(CONNECTION_PROBE_TIMEOUT + Duration::from_secs(2), probe)
                    .await
                    .unwrap()
                    .unwrap();
            assert_eq!(result, McpServerConnectionStatus::Failure);
        }
        tokio::time::timeout(Duration::from_secs(5), state.list_disconnected.notified())
            .await
            .expect("probe must close its outstanding tools/list stream");
        assert_eq!(manager.active_session_count("probe").await, 0);
        server.abort();
    }
}

#[tokio::test]
async fn connection_probe_deadline_includes_initialization() {
    let (address, server) = serve(Router::new().route(
        "/mcp",
        post(|| async { std::future::pending::<StatusCode>().await }),
    ))
    .await;
    let mut config = AppConfig::default();
    config
        .mcp_servers
        .insert("probe".into(), streamable(address, "mcp"));
    let manager = McpSessionManager::new(&config);
    let auth = McpRequestAuthContext::default();
    let result = tokio::time::timeout(
        CONNECTION_PROBE_TIMEOUT + Duration::from_secs(2),
        manager.probe_connection("probe", &auth),
    )
    .await
    .expect("initialization must share the probe deadline");
    assert_eq!(result, McpServerConnectionStatus::Failure);
    assert_eq!(manager.active_session_count("probe").await, 0);
    server.abort();
}

#[tokio::test]
async fn successful_probe_does_not_wait_for_remote_session_deletion() {
    let deletion = Arc::new(Gate::default());
    let app = Router::new()
        .route(
            "/mcp",
            post(|state: State<WireServer>, request: Json<Value>| async {
                let mut response = http_post(state, request).await;
                response
                    .headers_mut()
                    .insert("mcp-session-id", "probe-session".parse().unwrap());
                response
            })
            .delete({
                let deletion = deletion.clone();
                move || {
                    let deletion = deletion.clone();
                    async move {
                        deletion.park().await;
                        StatusCode::OK
                    }
                }
            }),
        )
        .with_state(WireServer::default());
    let (address, server) = serve(app).await;
    let mut config = AppConfig::default();
    config
        .mcp_servers
        .insert("probe".into(), streamable(address, "mcp"));
    let manager = McpSessionManager::new(&config);
    let auth = McpRequestAuthContext::default();
    let result = tokio::time::timeout(
        Duration::from_secs(2),
        manager.probe_connection("probe", &auth),
    )
    .await
    .expect("successful readiness must not wait for remote cleanup");
    assert_eq!(result, McpServerConnectionStatus::Success);
    tokio::time::timeout(Duration::from_secs(2), deletion.wait_entered())
        .await
        .expect("dropping the probe must initiate session cleanup");
    assert_eq!(manager.active_session_count("probe").await, 0);
    deletion.release();
    server.abort();
}

#[tokio::test]
async fn reload_switches_transport_and_applies_idle_limits_to_new_sessions() {
    let (address, server) = serve(
        Router::new()
            .route("/sse", get(sse_connect))
            .route("/messages", post(sse_post))
            .route("/mcp", post(http_post))
            .with_state(WireServer::default()),
    )
    .await;
    let mut app = AppConfig::default();
    app.mcp_servers
        .insert("files".into(), streamable(address, "mcp"));
    let manager = McpSessionManager::new(&app);
    let mut next = McpRuntimeConfig::from_app_config(&app);
    for (transport, path, global, local) in [
        ("streamable_http", "mcp", 30, None),
        ("streamable_http", "mcp", 60, None),
        ("streamable_http", "mcp", 60, Some(15)),
        ("sse", "sse", 60, Some(15)),
    ] {
        next.mcp_servers_global.max_session_idle_seconds = Some(global);
        let files = next.mcp_servers.get_mut("files").unwrap();
        files.max_session_idle_seconds = local;
        files.transport_type = transport.into();
        files.url = format!("http://{address}/{path}");
        manager.reconfigure(&next).await;
        let result = manager.enumerate_tools("files", &Default::default()).await;
        assert_eq!(result.status, McpServerConnectionStatus::Success);
        let sessions = manager.sessions.read().await;
        assert_eq!(sessions.len(), 1);
        assert_eq!(
            sessions.values().next().unwrap().max_idle_duration,
            Duration::from_secs(local.unwrap_or(global))
        );
    }
    server.abort();
}
