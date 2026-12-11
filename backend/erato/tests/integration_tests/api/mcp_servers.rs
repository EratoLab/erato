//! MCP server enumeration API tests.

use axum::{Json, Router, http, routing::post};
use erato::config::{
    McpServerAuthenticationConfig, McpServerConfig, McpServerOauth2AuthenticationConfig,
    McpServerPermissionRule, McpToolApprovalConfig, McpToolApprovalPreset,
};
use erato::models::user::get_or_create_user;
use erato::models::user_tool_approval_setting::{UserToolDecision, upsert_active};
use erato::services::mcp_manager::McpRequestAuthContext;
use serde_json::{Value, json};
use sqlx::Pool;
use sqlx::postgres::Postgres;
use std::env;
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};
use std::time::Duration;
use tokio::sync::Semaphore;

use crate::test_app_state;
use crate::test_utils::{
    JwtTokenBuilder, TEST_JWT_TOKEN, TEST_USER_ISSUER, TEST_USER_SUBJECT, TestRequestAuthExt,
    create_test_server, setup_mock_llm_server,
};

fn mock_mcp_base_url() -> String {
    env::var("TEST_MOCK_MCP_SERVER_BASE_URL")
        .unwrap_or_else(|_| "http://127.0.0.1:44321".to_string())
}

fn mcp_server_config(
    base_url: &str,
    path: &str,
    authentication: McpServerAuthenticationConfig,
) -> McpServerConfig {
    McpServerConfig {
        glossary: Default::default(),
        surface_hints: false,
        mcp_apps: Default::default(),
        elicitation: Default::default(),
        display_name: None,
        approval_argument: None,
        protocol_mode: Default::default(),
        transport_type: "streamable_http".to_string(),
        url: format!("{base_url}{path}"),
        http_headers: None,
        allow_tools: None,
        exclude_tools: vec![],
        wait_tools: vec![],
        authentication,
        max_session_idle_seconds: None,
        default_tool_annotations: Default::default(),
        override_tool_annotations: Default::default(),
        tools: Default::default(),
    }
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_mcp_oauth_start_applies_configured_authorization_params(pool: Pool<Postgres>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    let router = mock_mcp_server::oauth::router(mock_mcp_server::oauth::OAuthConfig::entra(
        base_url.clone(),
    ));
    let oauth_server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
    let mut app_config = crate::test_utils::hermetic_app_config(None, None);
    app_config.server.encryption_key = Some("MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=".into());
    app_config.mcp_servers.insert(
        "tickets".into(),
        mcp_server_config(
            &base_url,
            mock_mcp_server::oauth::MCP_PATH,
            McpServerAuthenticationConfig::Oauth2 {
                oauth2: McpServerOauth2AuthenticationConfig {
                    resource: None,
                    client_id: None,
                    client_secret: None,
                    scopes: vec![mock_mcp_server::oauth::SCOPE.into()],
                    client_name: Some("Erato test".into()),
                    authorization_params: std::collections::BTreeMap::from([
                        ("audience".into(), "api.example.com".into()),
                        ("prompt".into(), "consent".into()),
                        ("State".into(), "must-be-ignored".into()),
                        ("scope".into(), "must-be-ignored".into()),
                        ("resource".into(), "must-be-ignored".into()),
                    ]),
                },
            },
        ),
    );
    let app_state = test_app_state(app_config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = create_test_server(app_state);
    let response = server
        .post("/api/v1beta/me/mcp_servers/tickets/oauth/start")
        .add_header(http::header::HOST, "erato.example.com")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();
    let url = reqwest::Url::parse(body["authorization_url"].as_str().unwrap()).unwrap();
    let params = url
        .query_pairs()
        .into_owned()
        .collect::<std::collections::HashMap<_, _>>();
    assert_eq!(params["audience"], "api.example.com");
    assert_eq!(params["prompt"], "consent");
    assert_eq!(params["scope"], mock_mcp_server::oauth::SCOPE);
    assert_eq!(params["resource"], mock_mcp_server::oauth::RESOURCE);
    assert_eq!(params["redirect_uri"], "http://erato.example.com");
    assert_eq!(params["code_challenge_method"], "S256");
    assert!(!params["state"].is_empty());
    assert!(!params.contains_key("State"));
    oauth_server.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_server_tools_projects_effective_values(pool: Pool<Postgres>) {
    let mock_mcp_base_url = mock_mcp_base_url();
    let (mut app_config, _llm_server) = setup_mock_llm_server(None).await;

    let mut research = mcp_server_config(
        &mock_mcp_base_url,
        "/mcp/deep-research",
        McpServerAuthenticationConfig::None,
    );
    research.wait_tools = vec!["deep_research_poll".to_string()];
    app_config
        .mcp_servers
        .insert("research".to_string(), research);
    app_config.mcp_servers_global.approval = McpToolApprovalConfig {
        enabled: true,
        preset: McpToolApprovalPreset::Restrictive,
        allow_always: true,
    };

    let app_state = test_app_state(app_config, pool).await;
    let user = get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    upsert_active(
        &app_state.db,
        user.id,
        "research",
        "deep_research_poll",
        UserToolDecision::AlwaysAllow,
    )
    .await
    .expect("Failed to store always-allow setting");
    upsert_active(
        &app_state.db,
        user.id,
        "research",
        "deep_research_dispatch",
        UserToolDecision::Denied,
    )
    .await
    .expect("Failed to store denied setting");
    let server = create_test_server(app_state);

    let response = server
        .get("/api/v1beta/me/mcp_servers/research/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();

    assert_eq!(body["server_id"], "research");
    assert_eq!(body["status"], "SUCCESS");
    assert_eq!(body["allow_always"], true);
    assert_eq!(body["ask_available"], true);
    let tools = body["tools"].as_array().expect("tools array");
    let names: Vec<&str> = tools
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["deep_research_dispatch", "deep_research_poll"]);

    let dispatch = &tools[0];
    assert_eq!(dispatch["title"], "deep_research_dispatch");
    assert!(
        dispatch["description"]
            .as_str()
            .unwrap()
            .contains("Dispatch")
    );
    assert_eq!(
        dispatch["annotations"],
        json!({
            "read_only_hint": false,
            "destructive_hint": false,
            "idempotent_hint": false,
            "open_world_hint": true,
            "annotated": true,
            "sources": {
                "read_only_hint": "server_supplied",
                "destructive_hint": "server_supplied",
                "idempotent_hint": "server_supplied",
                "open_world_hint": "server_supplied"
            }
        })
    );
    assert_eq!(dispatch["policy"], "ask");
    assert_eq!(dispatch["user_decision"], "denied");
    assert_eq!(dispatch["effective"], "denied");
    assert_eq!(dispatch["is_wait_tool"], false);

    let poll = &tools[1];
    assert_eq!(poll["annotations"]["read_only_hint"], true);
    assert_eq!(poll["annotations"]["annotated"], true);
    assert_eq!(poll["policy"], "auto");
    assert_eq!(poll["user_decision"], "always_allow");
    assert_eq!(poll["effective"], "allow");
    assert_eq!(poll["is_wait_tool"], true);

    let missing = server
        .get("/api/v1beta/me/mcp_servers/not-configured/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    missing.assert_status(http::StatusCode::NOT_FOUND);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_tool_listing_resolves_operator_hints_and_per_hint_sources(pool: Pool<Postgres>) {
    let mock = Router::new().route("/mcp", post(|Json(request): Json<Value>| async move {
        let result = match request["method"].as_str() {
            Some("server/discover") => {
                return (http::StatusCode::BAD_REQUEST, Json(Value::Null));
            }
            Some("initialize") => json!({
                "protocolVersion": request["params"]["protocolVersion"], "capabilities": {"tools": {}},
                "serverInfo": {"name": "annotations", "version": "1"}
            }),
            Some("tools/list") => json!({"tools": [
                {"name": "read_file", "title": "Read file", "inputSchema": {"type": "object"},
                 "annotations": {"readOnlyHint": false, "idempotentHint": true}},
                {"name": "unconfigured", "inputSchema": {"type": "object"}}
            ]}),
            _ => return (http::StatusCode::ACCEPTED, Json(Value::Null)),
        };
        (http::StatusCode::OK, Json(json!({"jsonrpc": "2.0", "id": request["id"], "result": result})))
    }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let mock = tokio::spawn(async move { axum::serve(listener, mock).await.unwrap() });
    let (mut config, _llm) = setup_mock_llm_server(None).await;
    let mut files = mcp_server_config(&url, "/mcp", McpServerAuthenticationConfig::None);
    files.default_tool_annotations.read_only_hint = Some(true);
    files.default_tool_annotations.open_world_hint = Some(false);
    files.tools.insert(
        "read_file".into(),
        erato::config::McpToolConfig {
            override_tool_annotations: erato::config::McpToolAnnotationsConfig {
                read_only_hint: Some(true),
                ..Default::default()
            },
            ..Default::default()
        },
    );
    config.mcp_servers.insert("files".into(), files);
    config
        .mcp_servers_global
        .override_tool_annotations
        .destructive_hint = Some(false);
    config
        .mcp_servers_global
        .default_tool_annotations
        .open_world_hint = Some(true);
    config.mcp_servers_global.approval.enabled = true;
    config.mcp_servers_global.approval.preset = McpToolApprovalPreset::Restrictive;
    let app_state = test_app_state(config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = create_test_server(app_state);
    let response = server
        .get("/api/v1beta/me/mcp_servers/files/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();
    assert_eq!(body["status"], "SUCCESS");
    let read = &body["tools"][0];
    assert_eq!(read["name"], "read_file");
    assert_eq!(read["title"], "Read file");
    assert_eq!(read["policy"], "auto");
    assert_eq!(
        read["annotations"],
        json!({
            "read_only_hint": true, "destructive_hint": false, "idempotent_hint": true,
            "open_world_hint": false, "annotated": true,
            "sources": {
                "read_only_hint": "tool_override", "destructive_hint": "global_override",
                "idempotent_hint": "server_supplied", "open_world_hint": "server_default"
            }
        })
    );
    assert_eq!(
        body["tools"][1]["annotations"]["sources"]["idempotent_hint"],
        "protocol_default"
    );
    mock.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_server_tools_is_gated_by_policy(pool: Pool<Postgres>) {
    let mock_mcp_base_url = mock_mcp_base_url();
    let (mut app_config, _llm_server) = setup_mock_llm_server(None).await;

    app_config.mcp_servers.insert(
        "files".to_string(),
        mcp_server_config(
            &mock_mcp_base_url,
            "/mcp/file",
            McpServerAuthenticationConfig::None,
        ),
    );
    app_config.mcp_server_permissions.rules.insert(
        "allow-premium".to_string(),
        McpServerPermissionRule::AllowForGroupMembers {
            mcp_server_ids: vec!["files".to_string()],
            groups: vec!["premium".to_string()],
        },
    );

    let app_state = test_app_state(app_config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    let server = create_test_server(app_state);

    let forbidden = server
        .get("/api/v1beta/me/mcp_servers/files/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    forbidden.assert_status(http::StatusCode::FORBIDDEN);

    let premium_token = JwtTokenBuilder::new()
        .groups(vec!["premium".to_string()])
        .build();
    let allowed = server
        .get("/api/v1beta/me/mcp_servers/files/tools")
        .with_bearer_token(&premium_token)
        .await;
    allowed.assert_status_ok();
    let body: Value = allowed.json();
    assert_eq!(body["status"], "SUCCESS");
    let names: Vec<&str> = body["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|tool| tool["name"].as_str().unwrap())
        .collect();
    assert_eq!(names, vec!["list_files", "read_file"]);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_server_tools_reports_unconnected_oauth_server(pool: Pool<Postgres>) {
    let (mut app_config, _llm_server) = setup_mock_llm_server(None).await;

    // An unavailable OAuth server must receive no discovery or MCP requests
    // when the user has not granted access.
    let requests = Arc::new(AtomicUsize::new(0));
    let app = Router::new().fallback({
        let requests = requests.clone();
        move || {
            requests.fetch_add(1, Ordering::SeqCst);
            async { http::StatusCode::SERVICE_UNAVAILABLE }
        }
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let oauth_server_base_url = format!("http://{}", listener.local_addr().unwrap());
    let oauth_server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

    app_config.mcp_servers.insert(
        "oauth-pending".to_string(),
        mcp_server_config(
            &oauth_server_base_url,
            "/oauth",
            McpServerAuthenticationConfig::Oauth2 {
                oauth2: McpServerOauth2AuthenticationConfig {
                    resource: None,
                    client_id: Some("test-oauth-client".to_string()),
                    client_secret: None,
                    scopes: vec![],
                    client_name: None,
                    authorization_params: Default::default(),
                },
            },
        ),
    );

    let app_state = test_app_state(app_config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    let server = create_test_server(app_state);

    let response = server
        .get("/api/v1beta/me/mcp_servers/oauth-pending/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();
    assert_eq!(body["status"], "NEEDS_AUTHENTICATION");
    // The default policy honors no persistent grants and cannot ask.
    assert_eq!(body["allow_always"], false);
    assert_eq!(body["ask_available"], false);
    assert_eq!(body["tools"], json!([]));

    let response = server
        .get("/api/v1beta/me/mcp_servers")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();
    assert_eq!(
        body["servers"][0]["connection_status"],
        "NEEDS_AUTHENTICATION"
    );
    assert_eq!(requests.load(Ordering::SeqCst), 0);
    oauth_server.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_servers_bounds_parallel_probes_and_preserves_order(pool: Pool<Postgres>) {
    let (mut config, _llm_server) = setup_mock_llm_server(None).await;
    let entered = Arc::new(Semaphore::new(0));
    let release = Arc::new(Semaphore::new(0));
    let active = Arc::new(AtomicUsize::new(0));
    let peak = Arc::new(AtomicUsize::new(0));
    let app = Router::new()
        .route(
            "/mcp",
            post({
                let (entered, release, active, peak) = (
                    entered.clone(),
                    release.clone(),
                    active.clone(),
                    peak.clone(),
                );
                move |Json(request): Json<Value>| {
                    let (entered, release, active, peak) = (
                        entered.clone(),
                        release.clone(),
                        active.clone(),
                        peak.clone(),
                    );
                    async move {
                        let result = match request["method"].as_str() {
                            Some("server/discover") => {
                                return (http::StatusCode::BAD_REQUEST, Json(Value::Null));
                            }
                            Some("initialize") => json!({
                                "protocolVersion": request["params"]["protocolVersion"],
                                "capabilities": {"tools": {}},
                                "serverInfo": {"name": "probe-test", "version": "1"},
                            }),
                            Some("tools/list") => {
                                peak.fetch_max(
                                    active.fetch_add(1, Ordering::SeqCst) + 1,
                                    Ordering::SeqCst,
                                );
                                entered.add_permits(1);
                                release.acquire().await.unwrap().forget();
                                active.fetch_sub(1, Ordering::SeqCst);
                                json!({"tools": []})
                            }
                            _ => return (http::StatusCode::ACCEPTED, Json(Value::Null)),
                        };
                        (
                            http::StatusCode::OK,
                            Json(json!({"jsonrpc": "2.0", "id": request["id"], "result": result})),
                        )
                    }
                }
            }),
        )
        .route(
            "/failed",
            post(|| async { http::StatusCode::SERVICE_UNAVAILABLE }),
        );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base_url = format!("http://{}", listener.local_addr().unwrap());
    let mock = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    for id in ["f", "e", "d", "c", "b", "a"] {
        config.mcp_servers.insert(
            id.into(),
            mcp_server_config(&base_url, "/mcp", McpServerAuthenticationConfig::None),
        );
    }
    config.mcp_servers.insert(
        "failed".into(),
        McpServerConfig {
            glossary: Default::default(),
            surface_hints: false,
            mcp_apps: Default::default(),
            elicitation: Default::default(),
            display_name: Some("Failing Probe".into()),
            ..mcp_server_config(&base_url, "/failed", McpServerAuthenticationConfig::None)
        },
    );
    let app_state = test_app_state(config, pool).await;
    let mcp = app_state.mcp_state().await;
    let server = create_test_server(app_state);
    let listing = async {
        server
            .get("/api/v1beta/me/mcp_servers")
            .with_bearer_token(TEST_JWT_TOKEN)
            .await
    };
    tokio::pin!(listing);
    tokio::select! {
        _ = &mut listing => panic!("listing must wait for the held probes"),
        entered = tokio::time::timeout(Duration::from_secs(5), entered.acquire_many(4)) => {
            entered.expect("four probes must start without waiting for another to finish")
                .unwrap().forget();
        }
    }
    release.add_permits(6);
    let response = tokio::time::timeout(Duration::from_secs(5), listing)
        .await
        .unwrap();
    response.assert_status_ok();
    let body: Value = response.json();
    let rows = body["servers"].as_array().unwrap();
    assert_eq!(
        rows.iter()
            .map(|row| row["id"].as_str().unwrap())
            .collect::<Vec<_>>(),
        vec!["a", "b", "c", "d", "e", "f", "failed"]
    );
    assert!(
        rows[..6]
            .iter()
            .all(|row| row["connection_status"] == "SUCCESS")
    );
    assert_eq!(rows[6]["connection_status"], "FAILURE");
    assert_eq!(rows[0]["display_name"], "A");
    assert_eq!(rows[6]["display_name"], "Failing Probe");
    assert_eq!(peak.load(Ordering::SeqCst), 4);
    for id in ["a", "b", "c", "d", "e", "f", "failed"] {
        assert_eq!(mcp.servers.active_session_count(id).await, 0);
    }
    mock.abort();
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_server_tools_reuses_the_enumeration_session(pool: Pool<Postgres>) {
    let mock_mcp_base_url = mock_mcp_base_url();
    let (mut app_config, _llm_server) = setup_mock_llm_server(None).await;

    app_config.mcp_servers.insert(
        "files".to_string(),
        mcp_server_config(
            &mock_mcp_base_url,
            "/mcp/file",
            McpServerAuthenticationConfig::None,
        ),
    );

    let app_state = test_app_state(app_config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    let mcp = app_state.mcp_state().await;
    let server = create_test_server(app_state);

    assert_eq!(mcp.servers.active_session_count("files").await, 0);

    let first = server
        .get("/api/v1beta/me/mcp_servers/files/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    first.assert_status_ok();
    assert_eq!(mcp.servers.active_session_count("files").await, 1);

    // The list probe owns an uncached connection; enumeration must survive it.
    mcp.servers
        .probe_connection("files", &McpRequestAuthContext::default())
        .await;
    assert_eq!(mcp.servers.active_session_count("files").await, 1);

    let second = server
        .get("/api/v1beta/me/mcp_servers/files/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    second.assert_status_ok();
    assert_eq!(mcp.servers.active_session_count("files").await, 1);
    let first_body: Value = first.json();
    let second_body: Value = second.json();
    assert_eq!(first_body["tools"], second_body["tools"]);
}

/// The enumeration carries the policy verdict, the stored decision and the
/// effective state as three separate facts, so a client never re-derives
/// one from the others: a stored decision the policy does not honor is still
/// reported as stored, while `effective` says what will actually happen.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_server_tools_separates_policy_decision_and_effect(pool: Pool<Postgres>) {
    let mock_mcp_base_url = mock_mcp_base_url();
    let approval_server = || {
        mcp_server_config(
            &mock_mcp_base_url,
            "/mcp/approval-policy",
            McpServerAuthenticationConfig::None,
        )
    };
    let app_state_with = |approval: McpToolApprovalConfig, pool: Pool<Postgres>| async move {
        let (mut app_config, llm_server) = setup_mock_llm_server(None).await;
        app_config
            .mcp_servers
            .insert("approval".to_string(), approval_server());
        app_config.mcp_servers_global.approval = approval;
        (test_app_state(app_config, pool).await, llm_server)
    };
    let projection = |body: &Value, name: &str| -> (String, String, String) {
        let tool = body["tools"]
            .as_array()
            .unwrap()
            .iter()
            .find(|tool| tool["name"] == name)
            .unwrap_or_else(|| panic!("{name} listed"));
        (
            tool["policy"].as_str().unwrap().to_string(),
            tool["user_decision"].as_str().unwrap().to_string(),
            tool["effective"].as_str().unwrap().to_string(),
        )
    };
    let row = |policy: &str, decision: &str, effective: &str| {
        (
            policy.to_string(),
            decision.to_string(),
            effective.to_string(),
        )
    };

    // The fixture is read-only and closed-world (auto under both presets);
    // the probe is open-world (asks under the restrictive preset).
    let (app_state, _llm_server) = app_state_with(
        McpToolApprovalConfig {
            enabled: true,
            preset: McpToolApprovalPreset::Restrictive,
            allow_always: true,
        },
        pool.clone(),
    )
    .await;
    let user = get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    let db = app_state.db.clone();
    let server = create_test_server(app_state);

    let body: Value = server
        .get("/api/v1beta/me/mcp_servers/approval/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .json();
    assert_eq!(body["allow_always"], true);
    assert_eq!(body["ask_available"], true);
    assert_eq!(
        projection(&body, "read_approval_fixture"),
        row("auto", "none", "allow")
    );
    assert_eq!(
        projection(&body, "publish_approval_probe"),
        row("ask", "none", "ask")
    );

    upsert_active(
        &db,
        user.id,
        "approval",
        "read_approval_fixture",
        UserToolDecision::Ask,
    )
    .await
    .unwrap();
    upsert_active(
        &db,
        user.id,
        "approval",
        "publish_approval_probe",
        UserToolDecision::AlwaysAllow,
    )
    .await
    .unwrap();
    let body: Value = server
        .get("/api/v1beta/me/mcp_servers/approval/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .json();
    assert_eq!(
        projection(&body, "read_approval_fixture"),
        row("auto", "ask", "ask")
    );
    assert_eq!(
        projection(&body, "publish_approval_probe"),
        row("ask", "always_allow", "allow")
    );

    // Grants are inert without `allow_always`, but still reported as stored.
    let (app_state, _llm_server) = app_state_with(
        McpToolApprovalConfig {
            enabled: true,
            preset: McpToolApprovalPreset::Restrictive,
            allow_always: false,
        },
        pool.clone(),
    )
    .await;
    let no_grants = create_test_server(app_state);
    let body: Value = no_grants
        .get("/api/v1beta/me/mcp_servers/approval/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .json();
    assert_eq!(body["allow_always"], false);
    assert_eq!(body["ask_available"], true);
    assert_eq!(
        projection(&body, "read_approval_fixture"),
        row("auto", "ask", "ask")
    );
    assert_eq!(
        projection(&body, "publish_approval_probe"),
        row("ask", "always_allow", "ask")
    );

    // With the gate off nothing asks and an ask is inert; a denial holds.
    upsert_active(
        &db,
        user.id,
        "approval",
        "publish_approval_probe",
        UserToolDecision::Denied,
    )
    .await
    .unwrap();
    let (app_state, _llm_server) = app_state_with(
        McpToolApprovalConfig {
            enabled: false,
            preset: McpToolApprovalPreset::Restrictive,
            allow_always: false,
        },
        pool,
    )
    .await;
    let disabled = create_test_server(app_state);
    let body: Value = disabled
        .get("/api/v1beta/me/mcp_servers/approval/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .json();
    assert_eq!(body["allow_always"], false);
    assert_eq!(body["ask_available"], false);
    assert_eq!(
        projection(&body, "read_approval_fixture"),
        row("auto", "ask", "allow")
    );
    assert_eq!(
        projection(&body, "publish_approval_probe"),
        row("auto", "denied", "denied")
    );

    // Back on the gated server the denial holds as well.
    let body: Value = server
        .get("/api/v1beta/me/mcp_servers/approval/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .json();
    assert_eq!(
        projection(&body, "publish_approval_probe"),
        row("ask", "denied", "denied")
    );
}

/// Vendor text reaches the client as inert, bounded plain text: markup stays
/// literal, bidi, invisible and control characters are gone, and an oversized
/// description is cut at the cap and flagged.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_mcp_server_tools_sanitizes_vendor_text(pool: Pool<Postgres>) {
    // The in-process mock keeps the fixture next to the assertion instead of
    // depending on the shared mock server's build.
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind mock MCP listener");
    let mock_mcp_base_url = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(axum::serve(listener, mock_mcp_server::app()).into_future());

    let (mut app_config, _llm_server) = setup_mock_llm_server(None).await;
    app_config.mcp_servers.insert(
        "untrusted".to_string(),
        mcp_server_config(
            &mock_mcp_base_url,
            "/mcp/untrusted-text",
            McpServerAuthenticationConfig::None,
        ),
    );
    let app_state = test_app_state(app_config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    let server = create_test_server(app_state);

    let response = server
        .get("/api/v1beta/me/mcp_servers/untrusted/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();
    assert_eq!(body["status"], "SUCCESS");
    let tools = body["tools"].as_array().expect("tools array");
    assert_eq!(tools.len(), 3);
    let untrusted = tools
        .iter()
        .find(|tool| tool["name"] == mock_mcp_server::UNTRUSTED_TEXT_TOOL_NAME)
        .expect("untrusted tool listed");
    let plain = tools
        .iter()
        .find(|tool| tool["name"] == mock_mcp_server::PLAIN_TEXT_TOOL_NAME)
        .expect("plain tool listed");

    let title = untrusted["title"].as_str().unwrap();
    assert_eq!(
        title,
        format!("{} eltit", mock_mcp_server::UNTRUSTED_TEXT_MARKUP)
    );

    let description = untrusted["description"].as_str().unwrap();
    assert!(
        description.starts_with(&format!(
            "{} reversed\n\nbody follows\n",
            mock_mcp_server::UNTRUSTED_TEXT_MARKUP
        )),
        "{description:?}"
    );
    assert!(!description.contains([
        '\u{202E}', '\u{202C}', '\u{7}', '\u{200D}', '\u{FEFF}', '\u{061C}'
    ]));
    assert_eq!(description.chars().count(), 4_000);
    assert!(description.ends_with('ä'));
    assert_eq!(untrusted["description_truncated"], true);

    assert_eq!(plain["description"], "Reads a plainly described fixture");
    assert_eq!(plain["description_truncated"], false);

    // The name is the key a client posts back, so it leaves verbatim even
    // where cleaning would change it; only the title is the cleaned form.
    let hostile = tools
        .iter()
        .find(|tool| tool["name"] == mock_mcp_server::HOSTILE_NAME_TOOL_NAME)
        .expect("tool with a hostile name listed under its declared name");
    assert_eq!(hostile["title"], "readfile");
    assert_eq!(hostile["user_decision"], "none");

    let decision = server
        .post("/api/v1beta/me/mcp-tool-approval-settings")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({
            "mcp_server_id": "untrusted",
            "tool_name": mock_mcp_server::HOSTILE_NAME_TOOL_NAME,
            "decision": "denied",
        }))
        .await;
    decision.assert_status_ok();

    let response = server
        .get("/api/v1beta/me/mcp_servers/untrusted/tools")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    response.assert_status_ok();
    let body: Value = response.json();
    let hostile = body["tools"]
        .as_array()
        .expect("tools array")
        .iter()
        .find(|tool| tool["name"] == mock_mcp_server::HOSTILE_NAME_TOOL_NAME)
        .expect("tool with a hostile name still listed")
        .clone();
    assert_eq!(hostile["user_decision"], "denied");
    assert_eq!(hostile["effective"], "denied");
}

/// A group decision is the batch endpoint applied to every tool of one
/// annotation class taken from the roster itself. The roster then reports
/// the new effective state per tool while the policy verdict stays put, and
/// clearing the group returns only that group to the policy default.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_group_decisions_round_trip_through_the_roster(pool: Pool<Postgres>) {
    let mock_mcp_base_url = mock_mcp_base_url();
    let (mut app_config, _llm_server) = setup_mock_llm_server(None).await;
    app_config.mcp_servers.insert(
        "approval".to_string(),
        mcp_server_config(
            &mock_mcp_base_url,
            "/mcp/approval-policy",
            McpServerAuthenticationConfig::None,
        ),
    );
    app_config.mcp_servers_global.approval = McpToolApprovalConfig {
        enabled: true,
        preset: McpToolApprovalPreset::Restrictive,
        allow_always: true,
    };

    let app_state = test_app_state(app_config, pool).await;
    get_or_create_user(&app_state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .expect("Failed to create user");
    let server = create_test_server(app_state);
    let server = &server;

    let roster = || async {
        let body: Value = server
            .get("/api/v1beta/me/mcp_servers/approval/tools")
            .with_bearer_token(TEST_JWT_TOKEN)
            .await
            .json();
        body["tools"].as_array().unwrap().clone()
    };
    let group = |tools: &[Value], read_only: bool| -> Vec<String> {
        tools
            .iter()
            .filter(|tool| tool["annotations"]["read_only_hint"] == read_only)
            .map(|tool| tool["name"].as_str().unwrap().to_string())
            .collect()
    };
    let projection = |tools: &[Value], name: &str| -> (String, String, String) {
        let tool = tools
            .iter()
            .find(|tool| tool["name"] == name)
            .unwrap_or_else(|| panic!("{name} listed"));
        (
            tool["policy"].as_str().unwrap().to_string(),
            tool["user_decision"].as_str().unwrap().to_string(),
            tool["effective"].as_str().unwrap().to_string(),
        )
    };
    let row = |policy: &str, decision: &str, effective: &str| {
        (
            policy.to_string(),
            decision.to_string(),
            effective.to_string(),
        )
    };
    let apply_group = |names: Vec<String>, decision: Value| async move {
        let decisions: Vec<Value> = names
            .iter()
            .map(|name| json!({ "tool_name": name, "decision": decision }))
            .collect();
        server
            .put("/api/v1beta/me/mcp-tool-approval-settings/batch")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({ "mcp_server_id": "approval", "decisions": decisions }))
            .await
    };

    let tools = roster().await;
    let read_only = group(&tools, true);
    let writing = group(&tools, false);
    assert_eq!(read_only, vec!["read_approval_fixture"]);
    assert_eq!(writing, vec!["publish_approval_probe"]);
    assert_eq!(
        projection(&tools, "read_approval_fixture"),
        row("auto", "none", "allow")
    );
    assert_eq!(
        projection(&tools, "publish_approval_probe"),
        row("ask", "none", "ask")
    );

    // Never for the write group, Ask for the read-only group: each group's
    // rows change, the policy verdicts do not.
    let applied = apply_group(writing.clone(), json!("denied")).await;
    applied.assert_status_ok();
    let applied = apply_group(read_only.clone(), json!("ask")).await;
    applied.assert_status_ok();
    let applied: Value = applied.json();
    let stored: Vec<(&str, &str)> = applied["settings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|setting| {
            (
                setting["tool_name"].as_str().unwrap(),
                setting["decision"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        stored,
        vec![
            ("publish_approval_probe", "denied"),
            ("read_approval_fixture", "ask"),
        ]
    );
    let tools = roster().await;
    assert_eq!(
        projection(&tools, "read_approval_fixture"),
        row("auto", "ask", "ask")
    );
    assert_eq!(
        projection(&tools, "publish_approval_probe"),
        row("ask", "denied", "denied")
    );

    // Always allow for the write group overrides the policy's ask.
    let applied = apply_group(writing.clone(), json!("always_allow")).await;
    applied.assert_status_ok();
    let tools = roster().await;
    assert_eq!(
        projection(&tools, "publish_approval_probe"),
        row("ask", "always_allow", "allow")
    );

    // The policy default for the read-only group clears its rows and leaves
    // the other group's decisions alone.
    let cleared = apply_group(read_only.clone(), Value::Null).await;
    cleared.assert_status_ok();
    let cleared: Value = cleared.json();
    assert_eq!(cleared["settings"].as_array().unwrap().len(), 1);
    assert_eq!(
        cleared["settings"][0]["tool_name"],
        "publish_approval_probe"
    );
    let tools = roster().await;
    assert_eq!(
        projection(&tools, "read_approval_fixture"),
        row("auto", "none", "allow")
    );
    assert_eq!(
        projection(&tools, "publish_approval_probe"),
        row("ask", "always_allow", "allow")
    );
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_both_protocols_preserve_effective_tool_settings(pool: Pool<Postgres>) {
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let mock =
        tokio::spawn(async move { axum::serve(listener, mock_mcp_server::app()).await.unwrap() });
    let (mut config, _llm) = setup_mock_llm_server(None).await;
    for era in ["legacy", "stateless"] {
        config.mcp_servers.insert(
            era.into(),
            mcp_server_config(
                &base,
                &format!("/mcp/{era}/file"),
                McpServerAuthenticationConfig::None,
            ),
        );
    }
    let state = test_app_state(config, pool).await;
    let user = get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    for era in ["legacy", "stateless"] {
        upsert_active(
            &state.db,
            user.id,
            era,
            "read_file",
            UserToolDecision::Denied,
        )
        .await
        .unwrap();
    }
    let mcp = state.mcp_state().await;
    let api = create_test_server(state);
    for _ in 0..2 {
        for era in ["legacy", "stateless"] {
            let response = api
                .get(&format!("/api/v1beta/me/mcp_servers/{era}/tools"))
                .with_bearer_token(TEST_JWT_TOKEN)
                .await;
            response.assert_status_ok();
            let body: Value = response.json();
            assert_eq!(body["status"], "SUCCESS");
            let tool = body["tools"]
                .as_array()
                .unwrap()
                .iter()
                .find(|t| t["name"] == "read_file")
                .unwrap();
            assert_eq!(tool["effective"], "denied");
            assert_eq!(tool["annotations"]["read_only_hint"], true);
        }
    }
    assert_eq!(mcp.servers.active_session_count("legacy").await, 1);
    assert_eq!(mcp.servers.active_session_count("stateless").await, 0);
    mock.abort();
}
