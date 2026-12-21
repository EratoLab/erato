//! Approved MCP calls must materialize files before streaming or replaying results.
use super::*;
use axum::{
    Json,
    body::Bytes,
    extract::State,
    http::{HeaderMap, Method, Uri},
    response::{IntoResponse, Response},
    routing::post,
};
use base64::{Engine as _, engine::general_purpose::STANDARD};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicUsize, Ordering},
};

const PNG: &str =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
const CSV: &str = "eCx5CjEsMgo=";
const MARKER: &str = "MCP-FILE-RESULT";
const DETAILS_TITLE: &str = "SYNTHETIC-DETAILS-TITLE";
const DETAILS_LINK: &str = "https://records.example.test/rows/row-1";
const DETAILS_TEXT: &str = "SYNTHETIC-RESOURCE-TEXT";
const DETAILS_VIEW: &str = "<p>SYNTHETIC-VIEW</p>";
const DETAILS_STRUCTURED: &str = "SYNTHETIC-STRUCTURED-ONLY";
const SERVER_LINK: &str = "https://127.0.0.1/rows/row-1";

/// What a fixture adds to the marked-field cases.
#[derive(Clone, Default)]
struct Extras {
    /// Content blocks the result carries beside its text.
    blocks: Vec<Value>,
    /// The storage refuses the upload with this number, counted from 0, and
    /// every later one.
    failing_put: Option<usize>,
    /// The tool declares no output schema.
    no_output_schema: bool,
}

#[derive(Clone)]
struct Fixture {
    output: Value,
    protocol: erato::config::McpProtocolMode,
    structured: bool,
    /// No file fields; the result adds structured content that differs from
    /// its text, links and resources, of which only the links are kept.
    details: bool,
    extras: Extras,
    is_error: bool,
    storage_failure: bool,
    puts: Arc<AtomicUsize>,
    calls: Arc<AtomicUsize>,
    reads: Arc<AtomicUsize>,
    files: Arc<Mutex<HashMap<String, Vec<u8>>>>,
    mime_types: Arc<Mutex<HashMap<String, String>>>,
    /// The arguments of each call, as the server received them.
    arguments: Arc<Mutex<Vec<Value>>>,
}

async fn mcp(State(fixture): State<Fixture>, Json(request): Json<Value>) -> Response {
    if request.get("id").is_none() {
        return http::StatusCode::ACCEPTED.into_response();
    }
    let modern = fixture.protocol == erato::config::McpProtocolMode::Stateless;
    let mut result = match request["method"].as_str().unwrap() {
        "server/discover" if !modern => return http::StatusCode::BAD_REQUEST.into_response(),
        "server/discover" => {
            json!({"resultType":"complete", "supportedVersions":["2026-07-28"], "capabilities":{"tools":{}}, "ttlMs":30_000, "cacheScope":"private"})
        }
        "initialize" => json!({
            "protocolVersion": request["params"]["protocolVersion"],
            "capabilities": {"tools": {}},
            "serverInfo": {"name": "file-output-test", "version": "1"}
        }),
        "tools/list" if fixture.details || fixture.extras.no_output_schema => json!({"tools": [{
            "name": "generate_files", "inputSchema": {"type": "object"}
        }]}),
        "tools/list" => json!({"tools": [{
            "name": "generate_files", "inputSchema": {"type": "object", "properties": {
                "files": {"type": "array", "items": {"type": "object", "properties": {
                    "data_base64": {"type": "string", "contentEncoding": "base64",
                                    "chat.erato/file_content_field": true}
                }}}
            }},
            "outputSchema": {
                "type": "object", "properties": {
                    "files": {"type": "array", "items": {"$ref": "#/$defs/File"}}
                },
                "$defs": {"File": {"type": "object", "properties": {
                    "content_base64": {"type": "string", "chat.erato/file_content_field": true},
                    "path": {"type": "string", "chat.erato/file_name_field": true},
                    "mime_type": {"type": "string"}
                }}}
            }
        }]}),
        "tools/call" => {
            fixture.calls.fetch_add(1, Ordering::SeqCst);
            fixture
                .arguments
                .lock()
                .unwrap()
                .push(request["params"]["arguments"].clone());
            let mut result = json!({
                "content": [{"type": "text", "text": fixture.output.to_string()}],
                "isError": fixture.is_error
            });
            if fixture.structured {
                // Both copies contain Base64 on the wire; neither may leak to history.
                result["structuredContent"] = fixture.output;
            }
            result["content"]
                .as_array_mut()
                .unwrap()
                .extend(fixture.extras.blocks);
            if fixture.details {
                result["structuredContent"] =
                    json!({"stdout": MARKER, "row": {"id": "row-1", "title": DETAILS_STRUCTURED}});
                result["content"].as_array_mut().unwrap().extend([
                    json!({"type": "resource_link", "uri": DETAILS_LINK, "name": "row-1",
                           "title": DETAILS_TITLE, "mimeType": "text/html"}),
                    json!({"type": "resource_link", "uri": SERVER_LINK, "name": "row-1 here"}),
                    json!({"type": "resource_link", "uri": "http://records.example.test/rows/row-1",
                           "name": "plain"}),
                    json!({"type": "resource", "resource": {"uri": "records://rows/row-1",
                           "mimeType": "text/plain", "text": DETAILS_TEXT}}),
                    json!({"type": "resource", "resource": {"uri": "ui://records/row",
                           "mimeType": "text/html;profile=mcp-app", "text": DETAILS_VIEW}}),
                    json!({"type": "resource", "resource": {"uri": "records://rows/row-1/chart",
                           "mimeType": "image/png", "blob": PNG}}),
                ]);
            }
            result
        }
        other => panic!("Unexpected MCP method: {other}"),
    };
    if modern {
        result["resultType"] = json!("complete");
        if request["method"] == "tools/list" {
            result["ttlMs"] = json!(30_000);
            result["cacheScope"] = json!("private");
        }
    }
    Json(json!({"jsonrpc": "2.0", "id": request["id"], "result": result})).into_response()
}

/// Minimal S3 fixture retains the actual uploaded bytes and serves replay reads.
async fn storage(
    State(fixture): State<Fixture>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if fixture.storage_failure {
        return http::StatusCode::FORBIDDEN.into_response();
    }
    let mut files = fixture.files.lock().unwrap();
    if method == Method::DELETE {
        files.remove(uri.path());
        return http::StatusCode::NO_CONTENT.into_response();
    }
    if method == Method::PUT {
        let put = fixture.puts.fetch_add(1, Ordering::SeqCst);
        if fixture
            .extras
            .failing_put
            .is_some_and(|failing| put >= failing)
        {
            return http::StatusCode::FORBIDDEN.into_response();
        }
        files.insert(uri.path().to_string(), body.to_vec());
        if let Some(mime) = headers.get("content-type") {
            fixture
                .mime_types
                .lock()
                .unwrap()
                .insert(uri.path().to_string(), mime.to_str().unwrap().to_string());
        }
        return ([("etag", "\"fixture\"")], "").into_response();
    }
    let Some(bytes) = files.get(uri.path()) else {
        return http::StatusCode::NOT_FOUND.into_response();
    };
    let mime = fixture
        .mime_types
        .lock()
        .unwrap()
        .get(uri.path())
        .cloned()
        .unwrap_or_else(|| "application/octet-stream".to_string());
    if method == Method::GET {
        fixture.reads.fetch_add(1, Ordering::SeqCst);
    }
    let mut response = if method == Method::HEAD {
        Bytes::new().into_response()
    } else {
        Bytes::copy_from_slice(bytes).into_response()
    };
    response
        .headers_mut()
        .insert("content-type", mime.parse().unwrap());
    response
        .headers_mut()
        .insert("content-length", bytes.len().into());
    response
        .headers_mut()
        .insert("etag", "\"fixture\"".parse().unwrap());
    response
}

fn file_output() -> Value {
    json!({"stdout": MARKER, "files": [
        {"path": "chart.png", "mime_type": "image/png", "content_base64": PNG},
        {"path": "data.csv", "mime_type": "text/csv", "content_base64": CSV}
    ]})
}

/// A drawing as an SVG document, and what marks its source.
const SVG: &str = r#"<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><title>SVG-SOURCE-MARKER</title><rect width="10" height="10"/></svg>"#;
const SVG_MARKER: &str = "SVG-SOURCE-MARKER";
/// Text stored under a `.png` name.
const MISNAMED_TEXT: &str = "MISNAMED-PNG-TEXT";

/// A white pixel as a 24-bit BMP.
fn bmp() -> Vec<u8> {
    let mut bytes = b"BM".to_vec();
    bytes.extend(58u32.to_le_bytes());
    bytes.extend([0; 4]);
    bytes.extend(54u32.to_le_bytes());
    bytes.extend(40u32.to_le_bytes());
    bytes.extend(1i32.to_le_bytes());
    bytes.extend(1i32.to_le_bytes());
    bytes.extend(1u16.to_le_bytes());
    bytes.extend(24u16.to_le_bytes());
    bytes.extend([0; 24]);
    bytes.extend([0xff, 0xff, 0xff, 0]);
    bytes
}

/// One drawing as PNG and as SVG, text under a `.png` name and a BMP: all
/// typed as images, of which only the PNG is one a model takes.
fn image_typed_output() -> Value {
    json!({"stdout": MARKER, "files": [
        {"path": "chart.png", "mime_type": "image/png", "content_base64": PNG},
        {"path": "chart.svg", "mime_type": "image/svg+xml",
         "content_base64": STANDARD.encode(SVG)},
        {"path": "misnamed.png", "mime_type": "image/png",
         "content_base64": STANDARD.encode(MISNAMED_TEXT)},
        {"path": "pixel.bmp", "mime_type": "image/bmp", "content_base64": STANDARD.encode(bmp())}
    ]})
}

/// The image inputs of a model request, as data URLs.
fn image_urls(request: &Value) -> Vec<&str> {
    request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .flat_map(|message| message["content"].as_array().into_iter().flatten())
        .filter(|part| part["type"] == "image_url")
        .map(|part| part["image_url"]["url"].as_str().expect("image URL"))
        .collect()
}

const NOTES: &str = "BLOCK-NOTES-TEXT";

/// An image, a resource with a blob and one with text, each named in `_meta`.
fn file_blocks() -> Vec<Value> {
    vec![
        json!({"type": "image", "data": PNG, "mimeType": "image/png",
               "_meta": {"chat.erato/file_name": "block-chart.png"}}),
        json!({"type": "resource",
               "resource": {"uri": "records://exports/1", "mimeType": "text/csv", "blob": CSV},
               "_meta": {"chat.erato/file_name": "block-data.csv"}}),
        json!({"type": "resource",
               "resource": {"uri": "records://exports/2", "mimeType": "text/plain", "text": NOTES,
                            "_meta": {"chat.erato/file_name": "block-notes.txt"}}}),
    ]
}

const UNNAMED_TEXT: &str = "UNNAMED-RESOURCE-TEXT";

/// Blocks that do not name themselves files, and so are none.
fn unnamed_blocks() -> Vec<Value> {
    vec![
        json!({"type": "image", "data": PNG, "mimeType": "image/png"}),
        json!({"type": "resource",
               "resource": {"uri": "records://exports/unnamed.txt", "mimeType": "text/plain",
                            "text": UNNAMED_TEXT}}),
        json!({"type": "image", "data": "not base64!", "mimeType": "invalid",
               "_meta": {"chat.erato/file_name": ""}}),
    ]
}

/// The name and bytes of each file `blocks` carry: only a block that names
/// its file in `_meta` is one, and an embedded view is none.
fn block_files(blocks: &[Value]) -> HashMap<String, Vec<u8>> {
    blocks
        .iter()
        .filter(|block| {
            !block["resource"]["uri"]
                .as_str()
                .is_some_and(|uri| uri.starts_with("ui:"))
        })
        .filter_map(|block| {
            let resource = &block["resource"];
            let name = block["_meta"]["chat.erato/file_name"]
                .as_str()
                .or(resource["_meta"]["chat.erato/file_name"].as_str())
                .filter(|name| !name.is_empty())?;
            let bytes = match resource["text"].as_str() {
                Some(text) => text.as_bytes().to_vec(),
                None => STANDARD
                    .decode(block["data"].as_str().or(resource["blob"].as_str())?)
                    .ok()?,
            };
            Some((name.to_string(), bytes))
        })
        .collect()
}

#[allow(clippy::too_many_arguments)]
async fn check_output(
    pool: Pool<Postgres>,
    output: Value,
    approval: Option<&str>,
    structured: bool,
    is_error: bool,
    storage_failure: bool,
    expected_status: &str,
    expected_files: usize,
) {
    for protocol in [
        erato::config::McpProtocolMode::Legacy,
        erato::config::McpProtocolMode::Stateless,
    ] {
        check_output_for_protocol(
            pool.clone(),
            output.clone(),
            approval,
            structured,
            is_error,
            storage_failure,
            expected_status,
            expected_files,
            protocol,
            false,
            Extras::default(),
        )
        .await;
    }
}

/// The MIME type each named file of `blocks` is stored and listed with: its
/// own in lower case and without parameters, or the default of a resource
/// that names none.
fn block_mime_types(blocks: &[Value]) -> HashMap<String, String> {
    blocks
        .iter()
        .filter_map(|block| {
            let resource = &block["resource"];
            let name = block["_meta"]["chat.erato/file_name"]
                .as_str()
                .or(resource["_meta"]["chat.erato/file_name"].as_str())?;
            let default = if resource["text"].is_string() {
                "text/plain"
            } else {
                "application/octet-stream"
            };
            let mime_type = block["mimeType"]
                .as_str()
                .or(resource["mimeType"].as_str())
                .unwrap_or(default);
            let essence = mime_type.split(';').next().unwrap().trim();
            Some((name.to_string(), essence.to_ascii_lowercase()))
        })
        .collect()
}

/// A result whose content carries `blocks` beside the text of `output`.
async fn check_blocks(
    pool: Pool<Postgres>,
    output: Value,
    blocks: Vec<Value>,
    approval: Option<&str>,
    expected_status: &str,
    expected_files: usize,
) {
    let extras = Extras {
        blocks,
        ..Extras::default()
    };
    check_extras(
        pool,
        output,
        extras,
        approval,
        false,
        expected_status,
        expected_files,
    )
    .await;
}

async fn check_extras(
    pool: Pool<Postgres>,
    output: Value,
    extras: Extras,
    approval: Option<&str>,
    is_error: bool,
    expected_status: &str,
    expected_files: usize,
) {
    for protocol in [
        erato::config::McpProtocolMode::Legacy,
        erato::config::McpProtocolMode::Stateless,
    ] {
        check_output_for_protocol(
            pool.clone(),
            output.clone(),
            approval,
            true,
            is_error,
            false,
            expected_status,
            expected_files,
            protocol,
            false,
            extras.clone(),
        )
        .await;
    }
}

async fn check_details(pool: Pool<Postgres>, approval: Option<&str>) {
    for protocol in [
        erato::config::McpProtocolMode::Legacy,
        erato::config::McpProtocolMode::Stateless,
    ] {
        check_output_for_protocol(
            pool.clone(),
            json!({"stdout": MARKER}),
            approval,
            false,
            false,
            false,
            "success",
            0,
            protocol,
            true,
            Extras::default(),
        )
        .await;
    }
}

#[allow(clippy::too_many_arguments)]
async fn check_output_for_protocol(
    pool: Pool<Postgres>,
    output: Value,
    approval: Option<&str>,
    structured: bool,
    is_error: bool,
    storage_failure: bool,
    expected_status: &str,
    expected_files: usize,
    protocol: erato::config::McpProtocolMode,
    details: bool,
    extras: Extras,
) {
    let fixture = Fixture {
        output,
        protocol,
        structured,
        details,
        extras,
        puts: Arc::default(),
        is_error,
        storage_failure,
        calls: Arc::default(),
        reads: Arc::default(),
        files: Arc::default(),
        mime_types: Arc::default(),
        arguments: Arc::default(),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/mcp", post(mcp))
        .fallback(storage)
        .with_state(fixture.clone());
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let recorder = RequestBodyRecorder::new();
    let mut mocks = MockSet::new();
    for marker in [MARKER, "The user denied this tool call."] {
        let recorder = recorder.clone();
        mocks.mock(move |when, then| {
            when.post()
                .path("/v1/chat/completions")
                .matcher(BodyContainsMatcher::new(&[marker], &[]))
                .matcher(recorder);
            mock_llm_sse_response(
                then,
                build_openai_text_streaming_response(&["Files handled."]),
            );
        });
    }
    mocks.mock(|when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(
                &[],
                &[MARKER, "The user denied this tool call."],
            ));
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(
                "call_files",
                "generate_files",
                json!({}),
            )]),
        );
    });
    let (mut config, _llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.mcp_servers.clear();
    config.mcp_servers.insert(
        "files".into(),
        mcp_server_config(&url, "/mcp", McpServerAuthenticationConfig::None),
    );
    config.mcp_server_permissions.rules.insert(
        "files".into(),
        erato::config::McpServerPermissionRule::AllowAll {
            mcp_server_ids: vec!["files".into()],
        },
    );
    config.mcp_servers_global.approval = erato::config::McpToolApprovalConfig {
        enabled: approval.is_some(),
        preset: erato::config::McpToolApprovalPreset::Restrictive,
        allow_always: false,
    };
    config.file_storage_providers.insert(
        "seaweedfs".into(),
        serde_json::from_value(json!({
            "provider_kind": "s3", "config": {
                "endpoint": url, "bucket": "files", "region": "us-east-1",
                "access_key_id": "fixture", "secret_access_key": "fixture"
            }
        }))
        .unwrap(),
    );
    let state = test_app_state(config, pool).await;
    // Both protocol variants run against this test's database. Count only the
    // rows added by this variant while still catching unexpected file writes.
    let initial_file_count = file_uploads::Entity::find()
        .all(&state.db)
        .await
        .unwrap()
        .len();
    get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = app_server(state.clone());
    let initial = server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message": "Generate a chart and CSV"}))
        .await;
    initial.assert_status_ok();
    let events = parse_sse_events(&initial);
    let message_id = Uuid::parse_str(&assistant_message_id_from_events(&events)).unwrap();
    let chat_id = extract_chat_id(&events).unwrap();
    let response = if let Some(decision) = approval {
        assert_eq!(
            fixture.calls.load(Ordering::SeqCst),
            0,
            "approval must precede execution"
        );
        assert!(fixture.files.lock().unwrap().is_empty());
        server
            .post("/api/v1beta/me/messages/continuestream")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({"message_id": message_id, "decision": decision}))
            .await
    } else {
        initial
    };
    response.assert_status_ok();
    let row = Messages::find_by_id(message_id)
        .one(&state.db)
        .await
        .unwrap()
        .unwrap();
    let parts = row.raw_message["content"].as_array().unwrap();
    let tool = parts
        .iter()
        .find(|part| part["content_type"] == "tool_use")
        .unwrap();
    assert_eq!(tool["status"], expected_status, "{tool}");
    // A card answer is its own record; only a call that ran unasked says why.
    let expected_allowed_by = if approval.is_some() {
        Value::Null
    } else {
        json!("policy")
    };
    assert_eq!(tool["allowed_by"], expected_allowed_by, "{tool}");
    let pointers: Vec<_> = parts
        .iter()
        .filter(|part| {
            part["content_type"] == "image_file_pointer"
                || part["content_type"] == "text_file_pointer"
        })
        .collect();
    assert_eq!(pointers.len(), expected_files, "{parts:?}");
    let history = server
        .get(&format!("/api/v1beta/chats/{chat_id}/messages"))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    history.assert_status_ok();
    let history: Value = history.json();
    let assistant = history["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|message| message["id"] == message_id.to_string())
        .unwrap();
    let files = assistant["files"].as_array().unwrap();
    assert_eq!(files.len(), expected_files);
    for pointer in &pointers {
        let file = files
            .iter()
            .find(|file| file["id"] == pointer["file_upload_id"])
            .expect("generated pointer must have metadata in message.files");
        assert!(
            file["filename"]
                .as_str()
                .is_some_and(|name| !name.is_empty())
        );
        assert!(
            file["preview_url"]
                .as_str()
                .is_some_and(|url| !url.is_empty())
        );
        assert!(
            file["download_url"]
                .as_str()
                .is_some_and(|url| !url.is_empty())
        );
    }

    assert_eq!(
        file_uploads::Entity::find()
            .all(&state.db)
            .await
            .unwrap()
            .len(),
        initial_file_count + expected_files,
        "failed validation or rejection must not create file rows"
    );
    assert_eq!(fixture.files.lock().unwrap().len(), expected_files);
    if let Some(failing) = fixture.extras.failing_put {
        // The uploads before the refused one were written, and are gone again.
        assert!(fixture.puts.load(Ordering::SeqCst) > failing);
    }

    assert_eq!(
        fixture.calls.load(Ordering::SeqCst),
        usize::from(approval != Some("reject"))
    );
    if expected_status == "error" {
        // A result that failed, was refused or could not be stored hands on
        // the Base64 of none of its files.
        let mut values = vec![
            row.raw_message.to_string(),
            tool["output"].to_string(),
            response.text(),
        ];
        if expected_files == 0 {
            // A stored image goes to the model as image input.
            values.extend(recorder.bodies());
        }
        for value in values {
            assert!(
                !value.contains(PNG) && !value.contains(CSV),
                "raw payload leaked: {value}"
            );
        }
    }
    if fixture.output["type"] == "content_filter" {
        assert!(
            recorder.bodies().is_empty(),
            "filtered result must stop generation"
        );
        assert_eq!(
            row.generation_metadata.as_ref().unwrap()["error"]["error_type"],
            "content_filter"
        );
        assert!(response.text().contains("content_filter"));
    } else {
        assert_eq!(recorder.bodies().len(), 1, "generation must resume");
        let event_output = parse_sse_events(&response)
            .into_iter()
            .filter_map(|event| serde_json::from_str::<Value>(&event.data).ok())
            .find(|event| {
                event["message_type"] == "tool_call_update" && event["status"] == expected_status
            })
            .expect("terminal tool update");
        assert_eq!(event_output["output"], tool["output"]);
        assert_eq!(event_output["result_details"], tool["result_details"]);
        assert_eq!(event_output["allowed_by"], expected_allowed_by);
    }
    if fixture.details {
        assert_eq!(
            tool["result_details"],
            json!({"links": [
                {"uri": DETAILS_LINK, "host": "records.example.test",
                 "matches_server_host": false, "name": "row-1", "title": DETAILS_TITLE},
                // The fixture's MCP server listens on 127.0.0.1.
                {"uri": SERVER_LINK, "host": "127.0.0.1", "matches_server_host": true,
                 "name": "row-1 here"},
            ]}),
            "{tool}"
        );
        assert_eq!(tool["output"], fixture.output);
        let follow_up = server
            .post("/api/v1beta/me/messages/submitstream")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(
                &json!({"existing_chat_id": chat_id, "previous_message_id": message_id,
                          "user_message": "Show that row again"}),
            )
            .await;
        follow_up.assert_status_ok();
        let follow_up_id = Uuid::parse_str(&assistant_message_id_from_events(&parse_sse_events(
            &follow_up,
        )))
        .unwrap();
        let replayed = Messages::find_by_id(follow_up_id)
            .one(&state.db)
            .await
            .unwrap()
            .unwrap()
            .generation_input_messages
            .unwrap()
            .to_string();
        assert!(
            replayed.contains(MARKER),
            "the result must replay: {replayed}"
        );
        let bodies = recorder.bodies();
        assert_eq!(bodies.len(), 2);
        for value in bodies.into_iter().chain([replayed]) {
            for detail in [
                DETAILS_TITLE,
                DETAILS_LINK,
                DETAILS_TEXT,
                DETAILS_STRUCTURED,
                SERVER_LINK,
                DETAILS_VIEW,
                "ui://",
                "records://",
            ] {
                assert!(
                    !value.contains(detail),
                    "{detail} reached the model: {value}"
                );
            }
        }
        for value in [row.raw_message.to_string(), response.text()] {
            assert!(!value.contains(PNG), "raw payload leaked: {value}");
            assert!(!value.contains("structuredContent"));
            for left_out in [
                DETAILS_STRUCTURED,
                DETAILS_TEXT,
                DETAILS_VIEW,
                "mcp-app",
                "ui://",
                "records://",
            ] {
                assert!(!value.contains(left_out), "{left_out} was kept: {value}");
            }
        }
    }
    let mut expected_bytes = block_files(&fixture.extras.blocks);
    // A marked field's file wins over a block carrying the same bytes.
    for file in fixture.output["files"].as_array().into_iter().flatten() {
        if let (Some(path), Some(Ok(bytes))) = (
            file["path"].as_str(),
            file["content_base64"]
                .as_str()
                .map(|data| STANDARD.decode(data)),
        ) {
            expected_bytes.retain(|_, known| *known != bytes);
            expected_bytes.insert(path.to_string(), bytes);
        }
    }
    let mut stored_names = Vec::new();
    for pointer in &pointers {
        let id = Uuid::parse_str(pointer["file_upload_id"].as_str().unwrap()).unwrap();
        let upload = file_uploads::Entity::find_by_id(id)
            .one(&state.db)
            .await
            .unwrap()
            .unwrap();
        let expected = expected_bytes
            .get(&upload.filename)
            .unwrap_or_else(|| panic!("unexpected file {}", upload.filename));
        assert_eq!(
            &state
                .default_file_storage_provider()
                .read_file_to_bytes(&upload.file_storage_path)
                .await
                .unwrap(),
            expected
        );
        assert!(
            tool["output"]
                .to_string()
                .contains(&format!("erato-file://{id}"))
        );
        // The object has a random name; a server's name is the display
        // name only.
        let object_name = upload
            .file_storage_path
            .rsplit('/')
            .next()
            .and_then(|name| name.split('.').next())
            .unwrap();
        assert!(
            Uuid::parse_str(object_name).is_ok(),
            "{}",
            upload.file_storage_path
        );
        // A file from a content block is listed with its reference, name and type.
        if let Some(listed) = tool["output"]["files"]
            .as_array()
            .into_iter()
            .flatten()
            .find(|file| file["filename"] == upload.filename && file.get("fileReference").is_some())
        {
            assert_eq!(listed["fileReference"], format!("erato-file://{id}"));
            assert!(listed["mimeType"].as_str().unwrap().contains('/'));
            if let Some(mime_type) = block_mime_types(&fixture.extras.blocks).get(&upload.filename)
            {
                assert_eq!(listed["mimeType"], *mime_type, "{listed}");
                // The object is stored under the same type.
                let stored_type = fixture
                    .mime_types
                    .lock()
                    .unwrap()
                    .iter()
                    .find(|(path, _)| path.ends_with(&upload.file_storage_path))
                    .map(|(_, mime_type)| mime_type.clone());
                assert_eq!(stored_type.as_deref(), Some(mime_type.as_str()));
            }
            let image = listed["mimeType"].as_str().unwrap().starts_with("image/");
            assert_eq!(pointer["content_type"] == "image_file_pointer", image);
        }
        stored_names.push(upload.filename);
    }
    if fixture.output["files"][1]["path"] == "chart.svg" {
        // Shown as before: each of them is stored and listed as an image.
        for pointer in &pointers {
            assert_eq!(pointer["content_type"], "image_file_pointer", "{parts:?}");
        }
        // The turn ends with the model's answer, not with an error.
        assert!(response.text().contains("Files handled."));
        assert!(
            row.generation_metadata
                .as_ref()
                .is_none_or(|metadata| metadata.get("error").is_none_or(Value::is_null)),
            "{:?}",
            row.generation_metadata
        );
    }
    if expected_files > 0 {
        stored_names.sort();
        let mut expected_names: Vec<_> = expected_bytes.into_keys().collect();
        expected_names.sort();
        assert_eq!(stored_names, expected_names);
    }
    if expected_files > 0 {
        assert_eq!(fixture.files.lock().unwrap().len(), expected_files);
        let reads_before_replay = fixture.reads.load(Ordering::SeqCst);
        // Exercise historical replay as well as the immediate continuation.
        server.post("/api/v1beta/me/messages/submitstream").with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({"existing_chat_id": chat_id, "previous_message_id": message_id, "user_message": "List those files again"}))
            .await.assert_status_ok();
        assert_eq!(recorder.bodies().len(), 2);
        assert_eq!(
            fixture.reads.load(Ordering::SeqCst),
            reads_before_replay,
            "replay must reuse cached bytes and parsed content"
        );
        for value in [
            row.raw_message.to_string(),
            tool["output"].to_string(),
            response.text(),
        ] {
            assert!(
                !value.contains(PNG)
                    && !value.contains(CSV)
                    && !value.contains(NOTES)
                    && !value.contains(UNNAMED_TEXT)
                    && !value.contains(DETAILS_VIEW),
                "raw payload leaked: {value}"
            );
            assert!(!value.contains("structuredContent"));
        }
        for (turn, body) in recorder.bodies().into_iter().enumerate() {
            assert!(
                !body.contains(DETAILS_VIEW) && !body.contains(UNNAMED_TEXT),
                "a block that is no file reached the model: {body}"
            );
            let body: Value = serde_json::from_str(&body).unwrap();
            // Whatever a file's name or type claims, only a PNG, JPEG, GIF or
            // WebP is image input.
            for url in image_urls(&body) {
                assert!(
                    ["png", "jpeg", "gif", "webp"]
                        .iter()
                        .any(|format| url.starts_with(&format!("data:image/{format};base64,"))),
                    "{url}"
                );
            }
            if fixture.output["files"][1]["path"] == "chart.svg" {
                let serialized = body.to_string();
                // A turn that runs on unasked sends the PNG as user content.
                // After an approval and on replay the files are in the
                // assistant's message, whose images the OpenAI adapter drops.
                let expected_images = if turn == 0 && approval.is_none() {
                    vec![format!("data:image/png;base64,{PNG}")]
                } else {
                    Vec::new()
                };
                assert_eq!(image_urls(&body), expected_images, "{body}");
                assert!(!serialized.contains("data:image/svg"), "{body}");
                assert!(!serialized.contains(&STANDARD.encode(SVG)), "{body}");
                // The SVG and the text under a `.png` name are read as text,
                // and the BMP is named without content.
                assert!(serialized.contains(SVG_MARKER), "{body}");
                assert!(serialized.contains(MISNAMED_TEXT), "{body}");
                assert!(serialized.contains("file name: pixel.bmp"), "{body}");
                assert!(
                    serialized.contains("Erato could not extract text from this file."),
                    "{body}"
                );
                assert!(!serialized.contains(&STANDARD.encode(bmp())), "{body}");
            }
            if fixture.output["files"][0]["path"] == "png" {
                let serialized = body.to_string();
                // Immediate continuation sends images as user content. Historical
                // replay uses the assistant role, whose images the OpenAI adapter
                // currently drops independently of filename/MIME detection.
                if turn == 0 {
                    assert!(serialized.contains("data:image/png;base64,"), "{body}");
                }
                assert!(
                    serialized.contains("Unsupported extension text marker"),
                    "{body}"
                );
            }
            let outputs = body["messages"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|message| message["role"] == "tool")
                .map(Value::to_string)
                .collect::<String>();
            assert!(outputs.contains("erato-file://"), "{body}");
            assert!(!outputs.contains(PNG) && !outputs.contains(CSV));
            assert!(!outputs.contains("structuredContent"));
            // The tool result itself names every file of a content block,
            // on the immediate continuation and on replay.
            for listed in tool["output"]["files"].as_array().into_iter().flatten() {
                if let Some(reference) = listed["fileReference"].as_str() {
                    assert!(outputs.contains(reference), "{body}");
                    assert!(
                        outputs.contains(listed["filename"].as_str().unwrap()),
                        "{body}"
                    );
                }
            }
        }
    }
    handle.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_structured_files(pool: Pool<Postgres>) {
    check_output(
        pool,
        file_output(),
        Some("approve"),
        true,
        false,
        false,
        "success",
        2,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_json_text_files(pool: Pool<Postgres>) {
    check_output(
        pool,
        file_output(),
        Some("approve"),
        false,
        false,
        false,
        "success",
        2,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_files(pool: Pool<Postgres>) {
    check_output(pool, file_output(), None, true, false, false, "success", 2).await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn rejected_files(pool: Pool<Postgres>) {
    check_output(
        pool,
        file_output(),
        Some("reject"),
        true,
        false,
        false,
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_invalid_base64(pool: Pool<Postgres>) {
    let mut output = file_output();
    output["files"][1]["content_base64"] = json!("not base64!");
    check_output(
        pool,
        output,
        Some("approve"),
        true,
        false,
        false,
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_invalid_metadata(pool: Pool<Postgres>) {
    let mut output = file_output();
    output["files"][1]["mime_type"] = json!("invalid");
    check_output(
        pool,
        output,
        Some("approve"),
        true,
        false,
        false,
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_storage_failure(pool: Pool<Postgres>) {
    check_output(
        pool,
        file_output(),
        Some("approve"),
        true,
        false,
        true,
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_storage_failure(pool: Pool<Postgres>) {
    check_output(pool, file_output(), None, true, false, true, "error", 0).await;
}
/// The second of two files cannot be stored: the first one's object is
/// removed again and no file row is kept.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_storage_failure_after_the_first_file(pool: Pool<Postgres>) {
    for protocol in [
        erato::config::McpProtocolMode::Legacy,
        erato::config::McpProtocolMode::Stateless,
    ] {
        check_output_for_protocol(
            pool.clone(),
            file_output(),
            None,
            true,
            false,
            false,
            "error",
            0,
            protocol,
            false,
            Extras {
                failing_put: Some(1),
                ..Extras::default()
            },
        )
        .await;
    }
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_empty_files(pool: Pool<Postgres>) {
    check_output(
        pool,
        json!({"stdout": MARKER, "files": []}),
        Some("approve"),
        true,
        false,
        false,
        "success",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_result_details(pool: Pool<Postgres>) {
    check_details(pool, Some("approve")).await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_result_details(pool: Pool<Postgres>) {
    check_details(pool, None).await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_file_blocks(pool: Pool<Postgres>) {
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        file_blocks(),
        Some("approve"),
        "success",
        3,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_file_blocks(pool: Pool<Postgres>) {
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        file_blocks(),
        None,
        "success",
        3,
    )
    .await;
}
/// Marked fields and blocks in one result: the image and the CSV arrive both
/// ways and are stored once, under the marked fields' names.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_marked_fields_and_file_blocks(pool: Pool<Postgres>) {
    check_blocks(pool, file_output(), file_blocks(), None, "success", 3).await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_marked_fields_and_file_blocks(pool: Pool<Postgres>) {
    check_blocks(
        pool,
        file_output(),
        file_blocks(),
        Some("approve"),
        "success",
        3,
    )
    .await;
}
/// Blocks that do not name themselves files beside ones that do: only the
/// named ones are stored, and nothing of the others reaches the model.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_unnamed_blocks_are_no_files(pool: Pool<Postgres>) {
    let mut blocks = unnamed_blocks();
    blocks.extend(file_blocks());
    check_blocks(pool, json!({"stdout": MARKER}), blocks, None, "success", 3).await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_unnamed_blocks_alone_change_nothing(pool: Pool<Postgres>) {
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        unnamed_blocks(),
        Some("approve"),
        "success",
        0,
    )
    .await;
}
/// A tool without an output schema returns named blocks.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_file_blocks_without_output_schema(pool: Pool<Postgres>) {
    let extras = Extras {
        blocks: file_blocks(),
        no_output_schema: true,
        ..Extras::default()
    };
    check_extras(
        pool,
        json!({"stdout": MARKER}),
        extras,
        None,
        false,
        "success",
        3,
    )
    .await;
}
/// A result the server flags with `isError` keeps the files of its named
/// blocks, as it keeps those of its marked fields.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_error_result_keeps_its_file_blocks(pool: Pool<Postgres>) {
    let extras = Extras {
        blocks: file_blocks(),
        ..Extras::default()
    };
    check_extras(
        pool,
        json!({"stdout": MARKER}),
        extras,
        None,
        true,
        "error",
        3,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_error_result_keeps_its_marked_files(pool: Pool<Postgres>) {
    check_output(pool, file_output(), None, true, true, false, "error", 2).await;
}
/// A MIME type is stored and listed in lower case and without parameters.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_file_block_mime_type_is_normalised(pool: Pool<Postgres>) {
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        vec![
            json!({"type": "image", "data": PNG, "mimeType": "IMAGE/PNG",
                   "_meta": {"chat.erato/file_name": "upper-chart"}}),
            json!({"type": "resource",
                   "resource": {"uri": "records://exports/1", "blob": CSV,
                                "mimeType": "Text/CSV; charset=utf-8"},
                   "_meta": {"chat.erato/file_name": "upper-data"}}),
        ],
        None,
        "success",
        2,
    )
    .await;
}
/// Two blocks with the same bytes under two names are two files.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_equal_file_blocks(pool: Pool<Postgres>) {
    let copy = |name: &str| {
        json!({"type": "resource",
               "resource": {"uri": "records://exports/1", "mimeType": "text/csv", "blob": CSV},
               "_meta": {"chat.erato/file_name": name}})
    };
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        vec![copy("first.csv"), copy("second.csv")],
        None,
        "success",
        2,
    )
    .await;
}
/// One malformed block after valid ones: nothing is stored, and the model
/// gets an error it can act on.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_invalid_file_block(pool: Pool<Postgres>) {
    let mut blocks = file_blocks();
    blocks.push(
        json!({"type": "image", "data": "not base64!", "mimeType": "image/png",
                       "_meta": {"chat.erato/file_name": "broken.png"}}),
    );
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        blocks,
        Some("approve"),
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_invalid_file_block(pool: Pool<Postgres>) {
    let mut blocks = file_blocks();
    blocks.push(json!({"type": "resource",
        "resource": {"uri": "records://exports/3", "mimeType": "invalid", "blob": CSV},
        "_meta": {"chat.erato/file_name": "broken.csv"}}));
    check_blocks(pool, json!({"stdout": MARKER}), blocks, None, "error", 0).await;
}
/// `mimeType` is optional on a resource: one without it is stored under a
/// default type, and an embedded view beside it is no file.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_file_blocks_without_mime_type(pool: Pool<Postgres>) {
    check_blocks(
        pool,
        json!({"stdout": MARKER}),
        vec![
            json!({"type": "resource",
                   "resource": {"uri": "records://exports/1", "text": NOTES},
                   "_meta": {"chat.erato/file_name": "untyped-notes.txt"}}),
            json!({"type": "resource",
                   "resource": {"uri": "records://exports/2", "blob": CSV},
                   "_meta": {"chat.erato/file_name": "untyped-data"}}),
            json!({"type": "resource",
                   "resource": {"uri": "ui://records/row",
                                "mimeType": "text/html;profile=mcp-app", "text": DETAILS_VIEW}}),
        ],
        None,
        "success",
        2,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_ordinary_result(pool: Pool<Postgres>) {
    check_output(
        pool,
        json!({"stdout": MARKER}),
        Some("approve"),
        false,
        false,
        false,
        "success",
        0,
    )
    .await;
}
/// A result the server flags with `isError` settles as a failed call; its payload
/// still reaches the model, which resumes the generation.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_mcp_error(pool: Pool<Postgres>) {
    check_output(
        pool,
        json!({"stdout": MARKER, "files": [], "error": "worker failed"}),
        Some("approve"),
        true,
        true,
        false,
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_mcp_error(pool: Pool<Postgres>) {
    check_output(
        pool,
        json!({"stdout": MARKER, "files": [], "error": "worker failed"}),
        None,
        true,
        true,
        false,
        "error",
        0,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_content_filter(pool: Pool<Postgres>) {
    check_output(
        pool,
        json!({"type": "content_filter", "message": "Blocked"}),
        Some("approve"),
        true,
        true,
        false,
        "error",
        0,
    )
    .await;
}

/// Integrated retrieval uses the existing extraction/cache path and stores only
/// its durable reference marker, including after a subsequent user turn.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn integrated_file_retrieval_full_text_and_replay(pool: Pool<Postgres>) {
    let file_id = Uuid::new_v4();
    let reference = format!("erato-file://{file_id}");
    let contents = format!(
        "column\n{}\nRETRIEVED-DOCUMENT-END\n",
        "document data\n".repeat(1500)
    );
    let fixture = Fixture {
        output: json!({}),
        protocol: erato::config::McpProtocolMode::Legacy,
        structured: false,
        details: false,
        extras: Extras::default(),
        puts: Arc::default(),
        is_error: false,
        storage_failure: false,
        calls: Arc::default(),
        reads: Arc::default(),
        arguments: Arc::default(),
        mime_types: Arc::new(Mutex::new(HashMap::from([(
            "/files/document.csv".into(),
            "text/csv".into(),
        )]))),
        files: Arc::new(Mutex::new(HashMap::from([(
            "/files/document.csv".into(),
            contents.as_bytes().to_vec(),
        )]))),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new().fallback(storage).with_state(fixture);
    let storage_task = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let recorder = RequestBodyRecorder::new();
    let mut mocks = MockSet::new();
    let empty_recorder = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&["No attachment"], &[]))
            .matcher(empty_recorder);
        mock_llm_sse_response(then, build_openai_text_streaming_response(&["Ready."]));
    });
    let first_recorder = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(
                &[],
                &["requested_in_full", "No attachment"],
            ))
            .matcher(first_recorder);
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(
                "read-document",
                "retrieve_file_contents",
                json!({"file_reference": reference}),
            )]),
        );
    });
    let next_recorder = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&["requested_in_full"], &[]))
            .matcher(next_recorder);
        mock_llm_sse_response(
            then,
            build_openai_text_streaming_response(&["Document read."]),
        );
    });
    let (mut config, _llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.mcp_servers.clear();
    config.file_context.retrieve_file_contents_enabled = true;
    config.file_context.max_inline_tokens_per_file = 1;
    config.file_context.max_preview_tokens_per_file = 200;
    config.file_context.max_total_attachment_tokens = 200;
    config.file_context.preview.csv_max_sample_rows = 1;
    config.mcp_servers_global.approval.enabled = true;
    config.file_storage_providers.insert("seaweedfs".into(), serde_json::from_value(json!({
        "provider_kind":"s3", "config": {"endpoint":endpoint, "bucket":"files", "region":"us-east-1",
            "access_key_id":"fixture", "secret_access_key":"fixture"}
    })).unwrap());
    let state = test_app_state(config, pool).await;
    let user = get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    file_uploads::ActiveModel {
        id: ActiveValue::Set(file_id),
        owner_user_id: ActiveValue::Set(user.id.to_string()),
        filename: ActiveValue::Set("document.csv".into()),
        file_storage_provider_id: ActiveValue::Set("seaweedfs".into()),
        file_storage_path: ActiveValue::Set("document.csv".into()),
        audio_transcription: ActiveValue::Set(None),
        external_id_ews_id: ActiveValue::Set(None),
        outlook_provenance: ActiveValue::Set(None),
        audio_synthesis: ActiveValue::Set(None),
        extraction_attempts: ActiveValue::Set(None),
        created_at: ActiveValue::Set(Utc::now().into()),
        updated_at: ActiveValue::Set(Utc::now().into()),
    }
    .insert(&state.db)
    .await
    .unwrap();
    let server = app_server(state.clone());
    server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message":"No attachment"}))
        .await
        .assert_status_ok();
    let empty_request: Value = serde_json::from_str(&recorder.bodies()[0]).unwrap();
    assert!(
        !empty_request["tools"]
            .as_array()
            .into_iter()
            .flatten()
            .any(|tool| tool["function"]["name"] == "retrieve_file_contents")
    );
    let response = server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message":"Read the complete document", "input_files_ids":[file_id]}))
        .await;
    response.assert_status_ok();
    let events = parse_sse_events(&response);
    let message_id = Uuid::parse_str(&assistant_message_id_from_events(&events)).unwrap();
    let chat_id = extract_chat_id(&events).unwrap();
    let row = Messages::find_by_id(message_id)
        .one(&state.db)
        .await
        .unwrap()
        .unwrap();
    let tool = row.raw_message["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["content_type"] == "tool_use")
        .unwrap();
    assert_eq!(tool["status"], "success", "{}", response.text());
    assert_eq!(tool["output"]["file_context_status"], "requested_in_full");
    assert_eq!(tool["output"]["extraction_status"], "complete");
    assert!(
        !row.raw_message
            .to_string()
            .contains("RETRIEVED-DOCUMENT-END")
    );
    assert!(
        !row.generation_input_messages
            .unwrap()
            .to_string()
            .contains("RETRIEVED-DOCUMENT-END")
    );
    // Mock matchers can record the same request while trying multiple routes.
    // Select the actual model phases by their message content.
    let requests: Vec<Value> = recorder
        .bodies()
        .iter()
        .map(|body| serde_json::from_str(body).unwrap())
        .collect();
    let first = requests
        .iter()
        .find(|request| {
            request.to_string().contains("Read the complete document")
                && request["tools"]
                    .as_array()
                    .into_iter()
                    .flatten()
                    .any(|tool| tool["function"]["name"] == "retrieve_file_contents")
                && !request["messages"]
                    .as_array()
                    .unwrap()
                    .iter()
                    .any(|m| m["role"] == "tool")
        })
        .expect("initial document request");
    assert!(
        first
            .to_string()
            .contains("available via retrieve_file_contents"),
        "{first:#}"
    );
    assert!(!first.to_string().contains("RETRIEVED-DOCUMENT-END"));
    let second = requests
        .iter()
        .find(|request| {
            request["messages"]
                .as_array()
                .unwrap()
                .iter()
                .any(|m| m["role"] == "tool")
        })
        .expect("model continuation after retrieval");
    let messages = second["messages"].as_array().unwrap();
    let tool_position = messages.iter().position(|m| m["role"] == "tool").unwrap();
    assert!(
        !messages[tool_position]
            .to_string()
            .contains("RETRIEVED-DOCUMENT-END")
    );
    assert!(
        messages[tool_position + 1..]
            .iter()
            .any(|m| m["role"] == "user" && m.to_string().contains("RETRIEVED-DOCUMENT-END"))
    );
    server.post("/api/v1beta/me/messages/submitstream").with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"existing_chat_id":chat_id, "previous_message_id":message_id, "user_message":"Read that last line again"})).await.assert_status_ok();
    assert!(
        recorder
            .bodies()
            .iter()
            .any(|body| body.contains("Read that last line again")
                && body.contains("RETRIEVED-DOCUMENT-END"))
    );
    storage_task.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn extensionless_image_and_unsupported_text_reach_model(pool: Pool<Postgres>) {
    check_output(
        pool,
        json!({"stdout": MARKER, "files": [
            {"path": "png", "mime_type": "image/png", "content_base64": PNG},
            {"path": "data.ldt", "mime_type": "application/octet-stream",
             "content_base64": STANDARD.encode(b"Unsupported extension text marker")}
        ]}),
        None,
        true,
        false,
        false,
        "success",
        2,
    )
    .await;
}

/// Files typed as images that are none a model takes do not become image
/// input, on the turn that makes them and on a later one, and the turn ends
/// with an answer.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn uninterrupted_only_native_image_formats_are_image_input(pool: Pool<Postgres>) {
    check_output(
        pool,
        image_typed_output(),
        None,
        true,
        false,
        false,
        "success",
        4,
    )
    .await;
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_only_native_image_formats_are_image_input(pool: Pool<Postgres>) {
    check_output(
        pool,
        image_typed_output(),
        Some("approve"),
        true,
        false,
        false,
        "success",
        4,
    )
    .await;
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn invalid_mcp_file_argument_reaches_model_and_chat_history(pool: Pool<Postgres>) {
    const ERROR: &str = "Invalid MCP file argument at '/files/0/data_base64'";
    const CALL_ID: &str = "call_invalid_file";
    const REPLY: &str = "Please select an uploaded file.";
    let fixture = Fixture {
        output: file_output(),
        protocol: erato::config::McpProtocolMode::Legacy,
        structured: false,
        details: false,
        extras: Extras::default(),
        puts: Arc::default(),
        is_error: false,
        storage_failure: false,
        calls: Arc::default(),
        reads: Arc::default(),
        files: Arc::default(),
        mime_types: Arc::default(),
        arguments: Arc::default(),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/mcp", post(mcp))
        .with_state(fixture.clone());
    let mcp_task = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let recorder = RequestBodyRecorder::new();
    let mut mocks = MockSet::new();
    let continuation = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[ERROR], &[]))
            .matcher(continuation);
        mock_llm_sse_response(then, build_openai_text_streaming_response(&[REPLY]));
    });
    mocks.mock(|when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[], &[ERROR]));
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(
                CALL_ID,
                "generate_files",
                json!({"files": [{"data_base64": "invalid file argument"}]}),
            )]),
        );
    });
    let (mut config, _llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.mcp_servers.clear();
    config.mcp_servers.insert(
        "files".into(),
        mcp_server_config(&url, "/mcp", McpServerAuthenticationConfig::None),
    );
    config.mcp_server_permissions.rules.insert(
        "files".into(),
        erato::config::McpServerPermissionRule::AllowAll {
            mcp_server_ids: vec!["files".into()],
        },
    );
    config.mcp_servers_global.approval.enabled = false;
    let state = test_app_state(config, pool).await;
    get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = app_server(state);
    let response = server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message": "Process this file"}))
        .await;
    response.assert_status_ok();
    assert_eq!(fixture.calls.load(Ordering::SeqCst), 0);

    let requests = recorder.bodies();
    assert_eq!(requests.len(), 1, "the model must receive a continuation");
    let request: Value = serde_json::from_str(&requests[0]).unwrap();
    let tool_message = request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|message| message["role"] == "tool" && message["tool_call_id"] == CALL_ID)
        .expect("continuation must include a tool response for the failed call");
    let content = tool_message["content"].to_string();
    assert!(content.contains(ERROR), "{tool_message}");
    assert!(content.contains("erato-file://<UUID>"), "{tool_message}");

    let events = parse_sse_events(&response);
    let chat_id = extract_chat_id(&events).unwrap();
    let message_id = assistant_message_id_from_events(&events);
    let history = server
        .get(&format!("/api/v1beta/chats/{chat_id}/messages"))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    history.assert_status_ok();
    let history: Value = history.json();
    let assistant = history["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|message| message["id"] == message_id)
        .unwrap();
    let tool = assistant["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|part| {
            part["content_type"] == "tool_use"
                && part["tool_call_id"]
                    .as_str()
                    .is_some_and(|id| id.ends_with(&format!(":{CALL_ID}")))
        })
        .expect("failed tool call must be saved in chat history");
    assert_eq!(tool["status"], "error", "{tool}");
    assert!(tool["output"]["error"].as_str().unwrap().contains(ERROR));
    assert!(assistant["content"].to_string().contains(REPLY));
    mcp_task.abort();
}

/// A file from a content block goes into a later call: the reference the
/// first result lists is resolved to the file's Base64 for a marked input.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn file_block_reference_reaches_a_marked_input_of_a_later_call(pool: Pool<Postgres>) {
    const REQUEST: &str = "ROUNDTRIP-REQUEST";
    const CALL_ID: &str = "call_roundtrip";
    let fixture = Fixture {
        output: json!({"stdout": MARKER}),
        protocol: erato::config::McpProtocolMode::Legacy,
        structured: false,
        details: false,
        extras: Extras {
            blocks: vec![file_blocks().remove(0)],
            ..Extras::default()
        },
        puts: Arc::default(),
        is_error: false,
        storage_failure: false,
        calls: Arc::default(),
        reads: Arc::default(),
        files: Arc::default(),
        mime_types: Arc::default(),
        arguments: Arc::default(),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/mcp", post(mcp))
        .fallback(storage)
        .with_state(fixture.clone());
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let mut mocks = MockSet::new();
    mocks.mock(|when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[MARKER], &[]));
        mock_llm_sse_response(
            then,
            build_openai_text_streaming_response(&["Files handled."]),
        );
    });
    mocks.mock(|when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[], &[MARKER]));
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(
                "call_files",
                "generate_files",
                json!({}),
            )]),
        );
    });
    let (mut config, mut llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.mcp_servers.clear();
    config.mcp_servers.insert(
        "files".into(),
        mcp_server_config(&url, "/mcp", McpServerAuthenticationConfig::None),
    );
    config.mcp_server_permissions.rules.insert(
        "files".into(),
        erato::config::McpServerPermissionRule::AllowAll {
            mcp_server_ids: vec!["files".into()],
        },
    );
    config.mcp_servers_global.approval.enabled = false;
    config.file_storage_providers.insert(
        "seaweedfs".into(),
        serde_json::from_value(json!({
            "provider_kind": "s3", "config": {
                "endpoint": url, "bucket": "files", "region": "us-east-1",
                "access_key_id": "fixture", "secret_access_key": "fixture"
            }
        }))
        .unwrap(),
    );
    let state = test_app_state(config, pool).await;
    get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = app_server(state.clone());

    let first = server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message": "Generate a chart"}))
        .await;
    first.assert_status_ok();
    let events = parse_sse_events(&first);
    let message_id = Uuid::parse_str(&assistant_message_id_from_events(&events)).unwrap();
    let chat_id = extract_chat_id(&events).unwrap();
    let row = Messages::find_by_id(message_id)
        .one(&state.db)
        .await
        .unwrap()
        .unwrap();
    let tool = row.raw_message["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|part| part["content_type"] == "tool_use")
        .unwrap();
    let reference = tool["output"]["files"][0]["fileReference"]
        .as_str()
        .expect("the result lists the block's file")
        .to_string();
    assert!(reference.starts_with("erato-file://"), "{tool}");
    assert_eq!(fixture.arguments.lock().unwrap()[0], json!({}));

    // The model passes the listed reference on, once.
    let argument = reference.clone();
    llm.mock_with_options(1, None, move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[REQUEST], &[CALL_ID]));
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(
                CALL_ID,
                "generate_files",
                json!({"files": [{"data_base64": argument}]}),
            )]),
        );
    });
    server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(
            &json!({"existing_chat_id": chat_id, "previous_message_id": message_id,
                      "user_message": REQUEST}),
        )
        .await
        .assert_status_ok();

    // The server got the file's Base64 where the model wrote the reference.
    let arguments = fixture.arguments.lock().unwrap();
    assert_eq!(arguments.len(), 2, "{arguments:?}");
    assert_eq!(arguments[1], json!({"files": [{"data_base64": PNG}]}));
    handle.abort();
}

/// Where the upload an `erato-file://` argument names lives, seen from the
/// chat the call runs in.
#[derive(Clone, Copy)]
enum UploadPlace {
    ThisChat,
    OtherChatOfTheUser,
    OtherUsersChat,
    SharedAssistant,
    Nowhere,
}

async fn create_chat(server: &TestServer, token: &str) -> String {
    let response = server
        .post("/api/v1beta/me/chats")
        .with_bearer_token(token)
        .json(&json!({}))
        .await;
    response.assert_status_ok();
    response.json::<Value>()["chat_id"]
        .as_str()
        .unwrap()
        .to_string()
}

/// Uploaded into a chat without being attached to a message, as the
/// PowerPoint pane's template file is.
async fn upload_template(server: &TestServer, token: &str, chat_id: Option<&str>) -> String {
    let form = axum_test::multipart::MultipartForm::new().add_part(
        "file",
        axum_test::multipart::Part::bytes(read_integration_test_file_bytes(
            "Acme_Inc_Company_Overview.pptx",
        ))
        .file_name("presentation-template.pptx")
        .mime_type("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
    );
    let path = match chat_id {
        Some(chat_id) => format!("/api/v1beta/me/files?chat_id={chat_id}"),
        None => "/api/v1beta/me/files".to_string(),
    };
    let response = server
        .post(&path)
        .with_bearer_token(token)
        .multipart(form)
        .await;
    response.assert_status_ok();
    response.json::<Value>()["files"][0]["id"]
        .as_str()
        .unwrap()
        .to_string()
}

/// The model names an upload in a marked input of a call that runs at once
/// or after the user approves it. Returns the arguments the server received,
/// the tool row, the tool response the model got and the named id.
async fn upload_in_mcp_argument(
    pool: Pool<Postgres>,
    place: UploadPlace,
    approved: bool,
) -> (Vec<Value>, Value, String, String) {
    const REQUEST: &str = "BUILD-FROM-TEMPLATE";
    const CALL_ID: &str = "call_template";
    let fixture = Fixture {
        output: json!({"stdout": MARKER}),
        protocol: erato::config::McpProtocolMode::Legacy,
        structured: false,
        details: false,
        extras: Extras::default(),
        puts: Arc::default(),
        is_error: false,
        storage_failure: false,
        calls: Arc::default(),
        reads: Arc::default(),
        files: Arc::default(),
        mime_types: Arc::default(),
        arguments: Arc::default(),
    };
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let app = Router::new()
        .route("/mcp", post(mcp))
        .fallback(storage)
        .with_state(fixture.clone());
    let handle = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let recorder = RequestBodyRecorder::new();
    let mut mocks = MockSet::new();
    let continuation = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[CALL_ID], &[]))
            .matcher(continuation);
        mock_llm_sse_response(then, build_openai_text_streaming_response(&["Done."]));
    });
    let (mut config, mut llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.mcp_servers.clear();
    config.mcp_servers.insert(
        "files".into(),
        mcp_server_config(&url, "/mcp", McpServerAuthenticationConfig::None),
    );
    config.mcp_server_permissions.rules.insert(
        "files".into(),
        erato::config::McpServerPermissionRule::AllowAll {
            mcp_server_ids: vec!["files".into()],
        },
    );
    config.mcp_servers_global.approval = erato::config::McpToolApprovalConfig {
        enabled: approved,
        preset: erato::config::McpToolApprovalPreset::Restrictive,
        allow_always: false,
    };
    config.file_storage_providers.insert(
        "seaweedfs".into(),
        serde_json::from_value(json!({
            "provider_kind": "s3", "config": {
                "endpoint": url, "bucket": "files", "region": "us-east-1",
                "access_key_id": "fixture", "secret_access_key": "fixture"
            }
        }))
        .unwrap(),
    );
    config.assistants.enabled = true;
    let state = test_app_state(config, pool).await;
    let user = get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    get_or_create_user(&state.db, TEST_USER_ISSUER, "template-other-user", None)
        .await
        .unwrap();
    let other_user = JwtTokenBuilder::new()
        .issuer(TEST_USER_ISSUER)
        .subject("template-other-user")
        .build();
    let server = app_server(state.clone());

    let chat_id = create_chat(&server, TEST_JWT_TOKEN).await;
    let file_id = match place {
        UploadPlace::ThisChat => upload_template(&server, TEST_JWT_TOKEN, Some(&chat_id)).await,
        UploadPlace::OtherChatOfTheUser => {
            let other_chat = create_chat(&server, TEST_JWT_TOKEN).await;
            upload_template(&server, TEST_JWT_TOKEN, Some(&other_chat)).await
        }
        UploadPlace::OtherUsersChat => {
            let other_chat = create_chat(&server, &other_user).await;
            upload_template(&server, &other_user, Some(&other_chat)).await
        }
        UploadPlace::SharedAssistant => {
            let file_id = upload_template(&server, &other_user, None).await;
            let response = server
                .post("/api/v1beta/assistants")
                .with_bearer_token(&other_user)
                .json(&json!({"name": "Decks", "prompt": "Build decks.", "file_ids": [file_id]}))
                .await;
            response.assert_status(http::StatusCode::CREATED);
            let assistant_id = response.json::<Value>()["id"].as_str().unwrap().to_string();
            server
                .post("/api/v1beta/share-grants")
                .with_bearer_token(&other_user)
                .json(&json!({
                    "resource_type": "assistant", "resource_id": assistant_id,
                    "subject_type": "user", "subject_id_type": "id",
                    "subject_id": user.id, "role": "viewer"
                }))
                .await
                .assert_status(http::StatusCode::CREATED);
            file_id
        }
        UploadPlace::Nowhere => Uuid::new_v4().to_string(),
    };
    let reference = format!("erato-file://{file_id}");
    llm.mock_with_options(1, None, move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[REQUEST], &[CALL_ID]));
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(
                CALL_ID,
                "generate_files",
                json!({"files": [{"data_base64": reference}]}),
            )]),
        );
    });

    let initial = server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"existing_chat_id": chat_id, "user_message": REQUEST}))
        .await;
    initial.assert_status_ok();
    let message_id = Uuid::parse_str(&assistant_message_id_from_events(&parse_sse_events(
        &initial,
    )))
    .unwrap();
    if approved {
        assert_eq!(fixture.calls.load(Ordering::SeqCst), 0);
        server
            .post("/api/v1beta/me/messages/continuestream")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({"message_id": message_id, "decision": "approve"}))
            .await
            .assert_status_ok();
    }

    let row = Messages::find_by_id(message_id)
        .one(&state.db)
        .await
        .unwrap()
        .unwrap();
    let tool = row.raw_message["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|part| part["content_type"] == "tool_use")
        .unwrap()
        .clone();
    let requests = recorder.bodies();
    assert_eq!(requests.len(), 1, "the model must get the call's result");
    let request: Value = serde_json::from_str(&requests[0]).unwrap();
    let response = request["messages"]
        .as_array()
        .unwrap()
        .iter()
        .find(|message| message["role"] == "tool")
        .expect("the continuation carries the tool response")["content"]
        .to_string();
    let arguments = fixture.arguments.lock().unwrap().clone();
    handle.abort();
    (arguments, tool, response, file_id)
}

fn template_base64() -> String {
    STANDARD.encode(read_integration_test_file_bytes(
        "Acme_Inc_Company_Overview.pptx",
    ))
}

fn assert_resolved((arguments, tool, response, _): (Vec<Value>, Value, String, String)) {
    assert_eq!(
        arguments,
        vec![json!({"files": [{"data_base64": template_base64()}]})]
    );
    assert_eq!(tool["status"], "success", "{tool}");
    assert!(response.contains(MARKER), "{response}");
}

fn assert_refused((arguments, tool, response, file_id): (Vec<Value>, Value, String, String)) {
    let refusal = format!(
        "Failed to call MCP tool: Refused MCP file argument at '/files/0/data_base64': erato-file://{file_id} is not a file the user can read. Use a file reference from this chat: an uploaded file or one a tool result listed."
    );
    assert!(arguments.is_empty(), "the server must not be called");
    assert_eq!(tool["status"], "error", "{tool}");
    assert_eq!(tool["output"]["error"], refusal.as_str(), "{tool}");
    assert!(response.contains(&refusal), "{response}");
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn mcp_file_argument_resolves_an_upload_of_this_chat(pool: Pool<Postgres>) {
    assert_resolved(upload_in_mcp_argument(pool, UploadPlace::ThisChat, false).await);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_mcp_file_argument_resolves_an_upload_of_this_chat(pool: Pool<Postgres>) {
    assert_resolved(upload_in_mcp_argument(pool, UploadPlace::ThisChat, true).await);
}

/// The same rule as attaching a file to a message: the user's own upload
/// may be used in any of their chats.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn mcp_file_argument_resolves_the_users_upload_of_another_chat(pool: Pool<Postgres>) {
    assert_resolved(upload_in_mcp_argument(pool, UploadPlace::OtherChatOfTheUser, false).await);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn mcp_file_argument_resolves_a_shared_assistants_file(pool: Pool<Postgres>) {
    assert_resolved(upload_in_mcp_argument(pool, UploadPlace::SharedAssistant, false).await);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn mcp_file_argument_refuses_another_users_upload(pool: Pool<Postgres>) {
    assert_refused(upload_in_mcp_argument(pool, UploadPlace::OtherUsersChat, false).await);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn approved_mcp_file_argument_refuses_another_users_upload(pool: Pool<Postgres>) {
    assert_refused(upload_in_mcp_argument(pool, UploadPlace::OtherUsersChat, true).await);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn mcp_file_argument_refuses_an_unknown_upload_alike(pool: Pool<Postgres>) {
    assert_refused(upload_in_mcp_argument(pool, UploadPlace::Nowhere, false).await);
}
