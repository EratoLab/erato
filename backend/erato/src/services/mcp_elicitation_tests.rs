//! URL elicitation over the real Streamable HTTP client: a wire fixture
//! plays an MCP server (2025-11-25) that asks the person to open a page while
//! its tool runs, the way binary-runner-mcp's browser sign-in does.
use super::*;
use crate::services::mcp_elicitation::{
    ElicitationAnswer, ElicitationAudience, ElicitationPrompt, ElicitationStatus,
    registry as elicitation_registry,
};
use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderValue, StatusCode},
    response::{IntoResponse, Response, Sse, sse::Event},
    routing::post,
};
use rmcp::model::ElicitationAction;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicU64, Ordering};
use tokio::sync::mpsc::{UnboundedSender, unbounded_channel};
use tokio_stream::wrappers::UnboundedReceiverStream;

type Events = UnboundedSender<Result<Event, std::convert::Infallible>>;

#[derive(Clone, Default)]
struct Fixture {
    /// What each server path's `initialize` declared in `capabilities`.
    capabilities: Arc<std::sync::Mutex<HashMap<String, Value>>>,
    /// Methods each server path received, in order.
    methods: Arc<std::sync::Mutex<Vec<(String, String)>>>,
    /// The standalone GET stream, for notifications after a call.
    standalone: Arc<tokio::sync::Mutex<Option<Events>>>,
    /// The client's answers to the fixture's own requests, by request id.
    answers: Arc<std::sync::Mutex<HashMap<String, tokio::sync::oneshot::Sender<Value>>>>,
    next_id: Arc<AtomicU64>,
}

fn event(message: Value) -> Result<Event, std::convert::Infallible> {
    Ok(Event::default().event("message").data(message.to_string()))
}

async fn post_message(
    State(state): State<Fixture>,
    Path(server): Path<String>,
    Json(message): Json<Value>,
) -> Response {
    // The client answering one of the fixture's requests.
    if message.get("method").is_none() {
        if let Some(answer) = state
            .answers
            .lock()
            .unwrap()
            .remove(&message["id"].to_string())
        {
            let _ = answer.send(message);
        }
        return StatusCode::ACCEPTED.into_response();
    }
    let method = message["method"].as_str().unwrap_or_default().to_owned();
    state
        .methods
        .lock()
        .unwrap()
        .push((server.clone(), method.clone()));
    if message.get("id").is_none() {
        return StatusCode::ACCEPTED.into_response();
    }
    let (tx, rx) = unbounded_channel();
    if method == "initialize" {
        state
            .capabilities
            .lock()
            .unwrap()
            .insert(server, message["params"]["capabilities"].clone());
        let _ = tx.send(event(
            json!({"jsonrpc": "2.0", "id": message["id"], "result": {
                "protocolVersion": message["params"]["protocolVersion"],
                "capabilities": {"tools": {}},
                "serverInfo": {"name": "elicitation-test", "version": "1"}
            }}),
        ));
        drop(tx);
        let mut response = Sse::new(UnboundedReceiverStream::new(rx)).into_response();
        response.headers_mut().insert(
            "mcp-session-id",
            HeaderValue::from_str(&format!("session-{}", Uuid::new_v4())).unwrap(),
        );
        return response;
    }
    tokio::spawn(respond(message, tx, state));
    Sse::new(UnboundedReceiverStream::new(rx)).into_response()
}

async fn standalone_stream(State(state): State<Fixture>) -> Response {
    let (tx, rx) = unbounded_channel();
    *state.standalone.lock().await = Some(tx);
    Sse::new(UnboundedReceiverStream::new(rx)).into_response()
}

/// `tools/call` with argument `marker` asks for a page (or, for the markers
/// `form` and `bad_url`, for something Erato refuses), waits for the
/// client's answer and returns it as the tool's text.
async fn respond(message: Value, tx: Events, state: Fixture) {
    let result = match message["method"].as_str().unwrap_or_default() {
        "tools/list" => {
            json!({"tools": [{"name": "request_sign_in", "inputSchema": {"type": "object"}}]})
        }
        "tools/call" => {
            let marker = message["params"]["arguments"]["marker"]
                .as_str()
                .unwrap_or_default()
                .to_owned();
            let params = match marker.as_str() {
                "form" => json!({"mode": "form", "message": "Your name?",
                    "requestedSchema": {"type": "object", "properties": {"name": {"type": "string"}}}}),
                "modeless" => json!({"message": "Your name?",
                    "requestedSchema": {"type": "object", "properties": {"name": {"type": "string"}}}}),
                "bad_url" => json!({"mode": "url", "elicitationId": marker,
                    "message": "m", "url": "javascript:alert(1)"}),
                _ => json!({"mode": "url", "elicitationId": marker,
                    "message": "Sign in to example.com. Your password goes only to example.com.",
                    "url": format!("http://127.0.0.1:8765/view/{marker}-ONE-TIME-TOKEN")}),
            };
            let id = format!("srv-{}", state.next_id.fetch_add(1, Ordering::SeqCst));
            let (answer_tx, answer_rx) = tokio::sync::oneshot::channel();
            state
                .answers
                .lock()
                .unwrap()
                .insert(json!(id).to_string(), answer_tx);
            if tx
                .send(event(json!({"jsonrpc": "2.0", "id": id,
                    "method": "elicitation/create", "params": params})))
                .is_err()
            {
                return;
            }
            let answer = answer_rx.await.unwrap_or(Value::Null);
            let text = match answer.get("error") {
                Some(error) => format!("error {}", error["code"]),
                None => format!(
                    "action {}",
                    answer["result"]["action"].as_str().unwrap_or("?")
                ),
            };
            if marker == "complete_during" && text == "action accept" {
                let _ = tx.send(event(json!({"jsonrpc": "2.0",
                    "method": "notifications/elicitation/complete",
                    "params": {"elicitationId": marker}})));
            }
            json!({"content": [{"type": "text", "text": text}]})
        }
        _ => return,
    };
    let _ = tx.send(event(
        json!({"jsonrpc": "2.0", "id": message["id"], "result": result}),
    ));
}

impl Fixture {
    /// Sends `notifications/elicitation/complete` on the standalone stream,
    /// with binary-runner-mcp's outcome in `_meta` when given.
    async fn complete(&self, elicitation_id: &str, outcome: Option<&str>) {
        let mut params = json!({"elicitationId": elicitation_id});
        if let Some(outcome) = outcome {
            params["_meta"] = json!({"io.binary-runner/outcome": outcome});
        }
        let stream = self.standalone.lock().await.clone().unwrap();
        stream
            .send(event(json!({"jsonrpc": "2.0",
                "method": "notifications/elicitation/complete",
                "params": params})))
            .unwrap();
    }

    async fn wait_for_standalone_stream(&self) {
        for _ in 0..100 {
            if self.standalone.lock().await.is_some() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        panic!("the client never opened the standalone stream");
    }
}

async fn serve(fixture: Fixture) -> (std::net::SocketAddr, tokio::task::JoinHandle<()>) {
    let app = Router::new()
        .route(
            "/{server}/mcp",
            post(post_message)
                .get(standalone_stream)
                .delete(|| async { StatusCode::ACCEPTED }),
        )
        .with_state(fixture);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let handle = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (address, handle)
}

/// Servers `on` (URL elicitation declared, protocol left at `auto`) and `off`
/// (nothing declared) on the fixture.
fn manager(address: std::net::SocketAddr) -> McpSessionManager {
    let mut config = AppConfig::default();
    for (id, declared) in [("on", true), ("off", false)] {
        let mut entry = super::tests::server_config(None, vec![]);
        entry.transport_type = "streamable_http".into();
        entry.url = format!("http://{address}/{id}/mcp");
        if declared {
            entry.elicitation.url = true;
            entry.elicitation.inline_origins = vec!["http://127.0.0.1:8765".into()];
        } else {
            entry.protocol_mode = crate::config::McpProtocolMode::Legacy;
        }
        config.mcp_servers.insert(id.to_owned(), entry);
    }
    McpSessionManager::new(&config)
}

fn params(marker: &str) -> CallToolRequestParams {
    let mut params = CallToolRequestParams::default();
    params.name = "request_sign_in".into();
    params.arguments = json!({"marker": marker}).as_object().cloned();
    params
}

/// Calls the tool with `marker` on `server`, letting `person` answer the
/// page requests the call shows, and returns the tool's text.
async fn call(
    manager: &McpSessionManager,
    chat: Uuid,
    server: &str,
    marker: &str,
    with_route: bool,
    person: impl FnOnce(ElicitationPrompt) + Send + 'static,
) -> String {
    let (route, mut prompts) = unbounded_channel();
    let person = tokio::spawn(async move {
        if let Some(prompt) = prompts.recv().await {
            person(prompt);
        }
    });
    let result = tokio::time::timeout(
        Duration::from_secs(10),
        manager.call_tool_with_progress(
            chat,
            server,
            params(marker),
            &McpRequestAuthContext::default(),
            None,
            None,
            with_route.then_some(route),
        ),
    )
    .await
    .expect("call timed out")
    .expect("call failed");
    person.abort();
    result.content[0].as_text().unwrap().text.clone()
}

#[tokio::test]
async fn url_elicitation_is_declared_only_to_servers_that_opt_in() {
    let fixture = Fixture::default();
    let (address, server) = serve(fixture.clone()).await;
    let manager = manager(address);
    let chat = Uuid::new_v4();
    // A server that never opted in is told nothing, and what it asks
    // regardless is refused as a mode the client did not declare.
    assert_eq!(
        call(&manager, chat, "off", "page", true, |_| panic!("not shown")).await,
        "error -32602"
    );
    call(&manager, chat, "on", "page", true, |prompt| {
        let _ = prompt.answer.send(ElicitationAction::Decline);
    })
    .await;
    let capabilities = fixture.capabilities.lock().unwrap().clone();
    assert_eq!(capabilities["on"]["elicitation"], json!({"url": {}}));
    assert!(
        capabilities["off"].get("elicitation").is_none(),
        "{capabilities:?}"
    );
    // `auto` does not probe the stateless protocol for an opted-in server:
    // only sessions have `initialize`, where the capability is declared.
    let methods = fixture.methods.lock().unwrap().clone();
    assert!(
        !methods
            .iter()
            .any(|(server, method)| server == "on" && method == "server/discover"),
        "{methods:?}"
    );
    server.abort();
}

#[tokio::test]
async fn the_person_s_answer_goes_back_to_the_server() {
    let fixture = Fixture::default();
    let (address, server) = serve(fixture).await;
    let manager = manager(address);
    let chat = Uuid::new_v4();
    for (marker, action, expected) in [
        ("accept", ElicitationAction::Accept, "action accept"),
        ("decline", ElicitationAction::Decline, "action decline"),
        ("cancel", ElicitationAction::Cancel, "action cancel"),
    ] {
        let text = call(&manager, chat, "on", marker, true, move |prompt| {
            assert_eq!(prompt.request.elicitation_id, marker);
            assert_eq!(
                prompt.request.url.as_str(),
                format!("http://127.0.0.1:8765/view/{marker}-ONE-TIME-TOKEN")
            );
            assert!(
                prompt
                    .request
                    .message
                    .starts_with("Sign in to example.com.")
            );
            prompt.answer.send(action).unwrap();
        })
        .await;
        assert_eq!(text, expected);
    }
    server.abort();
}

#[tokio::test]
async fn nobody_to_ask_means_cancel_and_bad_requests_are_refused() {
    let fixture = Fixture::default();
    let (address, server) = serve(fixture).await;
    let manager = manager(address);
    let chat = Uuid::new_v4();
    // A call without a chat to show it in (a delegated run, for example).
    assert_eq!(
        call(&manager, chat, "on", "unrouted", false, |_| panic!(
            "not shown"
        ))
        .await,
        "action cancel"
    );
    // The chat side dropped the request without answering.
    assert_eq!(
        call(&manager, chat, "on", "dropped", true, drop).await,
        "action cancel"
    );
    // Form mode is never declared; a request without a mode counts as one.
    for marker in ["form", "modeless", "bad_url"] {
        assert_eq!(
            call(&manager, chat, "on", marker, true, |_| panic!("not shown")).await,
            "error -32602",
            "{marker}"
        );
    }
    server.abort();
}

#[tokio::test]
async fn an_unanswered_request_times_out_as_cancel() {
    let fixture = Fixture::default();
    let (address, server) = serve(fixture).await;
    let manager = manager(address);
    let chat = Uuid::new_v4();
    let (ticket_tx, ticket_rx) = tokio::sync::oneshot::channel();
    let text = call(&manager, chat, "on", "slow", true, move |prompt| {
        let audience = ElicitationAudience {
            owner: "user-a".into(),
            chat_id: chat,
            server_id: "on".into(),
            inline_origins: vec![],
            answer_timeout: Duration::from_millis(200),
        };
        let _ = ticket_tx.send(elicitation_registry().open(&audience, prompt).unwrap());
    })
    .await;
    assert_eq!(text, "action cancel");
    assert_eq!(
        ticket_rx.await.unwrap().status(),
        ElicitationStatus::TimedOut
    );
    server.abort();
}

#[tokio::test]
async fn completion_is_relayed_during_and_after_the_call() {
    let fixture = Fixture::default();
    let (address, server) = serve(fixture.clone()).await;
    let manager = manager(address);
    let chat = Uuid::new_v4();
    let audience = ElicitationAudience {
        owner: "user-a".into(),
        chat_id: chat,
        server_id: "on".into(),
        inline_origins: vec!["http://127.0.0.1:8765".into()],
        answer_timeout: Duration::from_secs(60),
    };

    // Completed on the call's own stream, before its result.
    let (ticket_tx, ticket_rx) = tokio::sync::oneshot::channel();
    let shown = audience.clone();
    let text = call(
        &manager,
        chat,
        "on",
        "complete_during",
        true,
        move |prompt| {
            let ticket = elicitation_registry().open(&shown, prompt).unwrap();
            elicitation_registry()
                .answer(ticket.id, "user-a", chat, ElicitationAnswer::Accept)
                .unwrap();
            let _ = ticket_tx.send(ticket);
        },
    )
    .await;
    assert_eq!(text, "action accept");
    let ticket = ticket_rx.await.unwrap();
    tokio::time::timeout(
        Duration::from_secs(5),
        ticket
            .watch()
            .wait_for(|status| *status == ElicitationStatus::Completed),
    )
    .await
    .unwrap()
    .unwrap();
    // The server said nothing of how it ended: neither success nor failure.
    assert_eq!(
        ticket.completion(),
        Some(crate::services::mcp_elicitation::CompletionOutcome::Unreported)
    );

    // Completed later, on the standalone stream, after the call returned:
    // the person signs in after the agent has been told to wait.
    let (ticket_tx, ticket_rx) = tokio::sync::oneshot::channel();
    let shown = audience.clone();
    let text = call(&manager, chat, "on", "later", true, move |prompt| {
        let ticket = elicitation_registry().open(&shown, prompt).unwrap();
        elicitation_registry()
            .answer(ticket.id, "user-a", chat, ElicitationAnswer::Accept)
            .unwrap();
        let _ = ticket_tx.send(ticket);
    })
    .await;
    assert_eq!(text, "action accept");
    let ticket = ticket_rx.await.unwrap();
    assert_eq!(ticket.status(), ElicitationStatus::Accepted);
    fixture.wait_for_standalone_stream().await;
    // Ids the connection does not wait for are ignored.
    fixture.complete("unknown", Some("done")).await;
    fixture.complete("accept", Some("done")).await;
    // Someone else opened the link: the server stopped, and says so.
    fixture.complete("later", Some("taken_over")).await;
    tokio::time::timeout(
        Duration::from_secs(5),
        ticket
            .watch()
            .wait_for(|status| *status == ElicitationStatus::Completed),
    )
    .await
    .unwrap()
    .unwrap();
    assert_eq!(
        ticket.completion(),
        Some(crate::services::mcp_elicitation::CompletionOutcome::TakenOver)
    );
    server.abort();
}

#[tokio::test]
async fn two_calls_at_once_each_show_their_own_request() {
    let fixture = Fixture::default();
    let (address, server) = serve(fixture).await;
    let manager = manager(address);
    let chat = Uuid::new_v4();
    let person = |marker: &'static str| {
        move |prompt: ElicitationPrompt| {
            // A request shown in the wrong call goes unanswered: cancel.
            if prompt.request.elicitation_id == marker {
                let _ = prompt.answer.send(ElicitationAction::Accept);
            }
        }
    };
    let (first, second) = tokio::time::timeout(Duration::from_secs(10), async {
        tokio::join!(
            call(&manager, chat, "on", "first", true, person("first")),
            call(&manager, chat, "on", "second", true, person("second")),
        )
    })
    .await
    .expect("a request went to the wrong call");
    assert_eq!(first, "action accept");
    assert_eq!(second, "action accept");
    server.abort();
}

#[derive(Clone, Default)]
struct CapturedLog(Arc<std::sync::Mutex<Vec<u8>>>);

impl std::io::Write for CapturedLog {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0.lock().unwrap().extend_from_slice(bytes);
        Ok(bytes.len())
    }
    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

impl CapturedLog {
    fn text(&self) -> String {
        String::from_utf8(self.0.lock().unwrap().clone()).unwrap()
    }

    fn subscriber(&self, filter: &str) -> impl tracing::Subscriber + Send + Sync + use<> {
        let writer = self.clone();
        tracing_subscriber::fmt()
            .with_env_filter(tracing_subscriber::EnvFilter::new(filter))
            .with_ansi(false)
            .with_writer(move || writer.clone())
            .finish()
    }
}

#[test]
fn the_sdk_s_request_log_is_filtered_out_by_default() {
    // What rmcp logs at debug for every request it receives (`rmcp::service`,
    // "received request" with the request's parameters).
    let emit = || {
        tracing::debug!(target: "rmcp::service", "received request url=http://x/view/ONE-TIME-TOKEN");
        tracing::debug!(target: "erato::services::mcp_elicitation", "erato line");
    };
    let unfiltered = CapturedLog::default();
    tracing::subscriber::with_default(unfiltered.subscriber("debug"), emit);
    assert!(unfiltered.text().contains("ONE-TIME-TOKEN"), "control");
    for level in ["info", "debug"] {
        let filter = crate::telemetry::quiet_mcp_request_logs(level.into());
        let captured = CapturedLog::default();
        tracing::subscriber::with_default(captured.subscriber(&filter), emit);
        let text = captured.text();
        assert!(!text.contains("ONE-TIME-TOKEN"), "{filter}: {text}");
        assert_eq!(
            text.contains("erato line"),
            level == "debug",
            "{filter}: {text}"
        );
    }
}

#[tokio::test]
async fn erato_s_own_code_never_logs_the_url() {
    // Erato's code at every level, the SDK at Erato's default, through a
    // whole request: shown, answered, the call returned.
    let captured = CapturedLog::default();
    let filter = crate::telemetry::quiet_mcp_request_logs("info,erato=trace".into());
    let _guard = tracing::subscriber::set_default(captured.subscriber(&filter));
    let fixture = Fixture::default();
    let (address, server) = serve(fixture).await;
    let manager = manager(address);
    let text = call(&manager, Uuid::new_v4(), "on", "logged", true, |prompt| {
        let _ = prompt.answer.send(ElicitationAction::Decline);
    })
    .await;
    assert_eq!(text, "action decline");
    server.abort();
    drop(manager);
    let logs = captured.text();
    assert!(!logs.contains("ONE-TIME-TOKEN"), "{logs}");
}

/// The real sign-in view of binary-runner-mcp (`login_view = "elicitation"`),
/// through Erato's own client: the request on the call's stream, the
/// person's accept, the page loading once (a second load is refused), and the
/// completion on the session's standalone stream once the login ends.
///
/// Set `BROWSER_MCP_URL` (its `/mcp`), `BROWSER_MCP_TOKEN_FILE` and
/// `BROWSER_MCP_FRAME_ANCESTOR` (an origin in its
/// `login_view_frame_ancestors`), then run it with `--ignored`.
#[tokio::test]
#[ignore = "requires binary-runner-mcp with login_view = \"elicitation\"; see the doc comment"]
async fn binary_runner_sign_in_view_round_trip() {
    let url = std::env::var("BROWSER_MCP_URL").expect("BROWSER_MCP_URL");
    let token = std::fs::read_to_string(
        std::env::var("BROWSER_MCP_TOKEN_FILE").expect("BROWSER_MCP_TOKEN_FILE"),
    )
    .unwrap();
    let ancestor = std::env::var("BROWSER_MCP_FRAME_ANCESTOR").expect("BROWSER_MCP_FRAME_ANCESTOR");
    let origin = url::Url::parse(&url)
        .unwrap()
        .origin()
        .ascii_serialization();
    let mut server = super::tests::server_config(None, vec![]);
    server.transport_type = "streamable_http".into();
    server.url = url;
    server.authentication = crate::config::McpServerAuthenticationConfig::Fixed {
        fixed: crate::config::McpServerFixedAuthenticationConfig {
            api_key: token.trim().into(),
            header_name: "Authorization".into(),
            prefix: "Bearer ".into(),
        },
    };
    server.elicitation.url = true;
    server.elicitation.inline_origins = vec![origin.clone()];
    let mut config = AppConfig::default();
    config.mcp_servers.insert("browser".into(), server);
    let manager = McpSessionManager::new(&config);
    let chat = Uuid::new_v4();
    let auth = McpRequestAuthContext::default();
    let audience = ElicitationAudience {
        owner: "user-a".into(),
        chat_id: chat,
        server_id: "browser".into(),
        inline_origins: vec![origin.clone()],
        answer_timeout: Duration::from_secs(120),
    };

    let (route, mut prompts) = unbounded_channel();
    let mut login = CallToolRequestParams::default();
    login.name = "browser_request_login".into();
    login.arguments = json!({"url": "https://example.com/"}).as_object().cloned();
    let call =
        manager.call_tool_with_progress(chat, "browser", login, &auth, None, None, Some(route));
    tokio::pin!(call);
    let prompt = tokio::select! {
        prompt = prompts.recv() => prompt.expect("no elicitation"),
        result = &mut call => panic!("the call ended without asking: {result:?}"),
    };
    let page = prompt.request.url.clone();
    assert_eq!(page.origin().ascii_serialization(), origin);
    assert!(page.path().starts_with("/view/"), "{page}");
    assert!(
        prompt.request.message.contains("example.com"),
        "{}",
        prompt.request.message
    );
    let ticket = elicitation_registry().open(&audience, prompt).unwrap();
    elicitation_registry()
        .answer(ticket.id, "user-a", chat, ElicitationAnswer::Accept)
        .unwrap();
    let result = tokio::time::timeout(Duration::from_secs(60), call)
        .await
        .unwrap()
        .unwrap();
    let text = result.content[0].as_text().unwrap().text.clone();
    assert!(
        text.starts_with("The person agreed to open the sign-in view"),
        "{text}"
    );

    // The panel's frame loads the page once; a second load is refused.
    let client = reqwest::Client::new();
    let load = || {
        client
            .get(page.clone())
            .header("Sec-Fetch-Dest", "iframe")
            .header("Sec-Fetch-Site", "cross-site")
            .send()
    };
    let first = load().await.unwrap();
    assert_eq!(first.status(), 200);
    let policy = first
        .headers()
        .get("content-security-policy")
        .unwrap()
        .to_str()
        .unwrap()
        .to_owned();
    assert!(
        policy.contains(&format!("frame-ancestors {ancestor}")),
        "{policy}"
    );
    assert_eq!(load().await.unwrap().status(), 410);

    // Ending the login ends the view; the completion comes on the standalone
    // stream, after the call that asked has long returned.
    let mut cancel = CallToolRequestParams::default();
    cancel.name = "browser_cancel_login".into();
    cancel.arguments = Some(Default::default());
    manager
        .call_tool_with_progress(chat, "browser", cancel, &auth, None, None, None)
        .await
        .unwrap();
    tokio::time::timeout(
        Duration::from_secs(30),
        ticket
            .watch()
            .wait_for(|status| *status == ElicitationStatus::Completed),
    )
    .await
    .expect("no completion")
    .unwrap();
}
