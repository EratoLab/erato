use super::*;
use axum::{Extension, middleware, routing::post};
use axum_test::{TestServerConfig, Transport};
use std::sync::{
    Arc,
    atomic::{AtomicUsize, Ordering},
};

fn http_server(router: Router) -> TestServer {
    TestServer::new_with_config(
        router,
        TestServerConfig {
            transport: Some(Transport::HttpRandomPort),
            ..Default::default()
        },
    )
    .unwrap()
}

async fn signed_approval(pool: Pool<Postgres>, decision: &str, legacy: bool) {
    let calls = Arc::new(AtomicUsize::new(0));
    let counted = calls.clone();
    let mcp = http_server(mock_mcp_server::app().layer(middleware::from_fn(
        move |request: axum::extract::Request, next: middleware::Next| {
            let counted = counted.clone();
            async move {
                let (parts, body) = request.into_parts();
                let bytes = axum::body::to_bytes(body, 1024 * 1024).await.unwrap();
                if let Ok(value) = serde_json::from_slice::<Value>(&bytes)
                    && value["method"] == "tools/call"
                    && value["params"]["name"] == "publish_approval_probe"
                {
                    counted.fetch_add(1, Ordering::SeqCst);
                }
                next.run(axum::extract::Request::from_parts(parts, bytes.into()))
                    .await
            }
        },
    )));
    let requests = Arc::new(AtomicUsize::new(0));
    let model_count = requests.clone();
    let model = http_server(
        Router::new()
            .route(
                "/{*path}",
                post(mock_llm_server::endpoints::vertex::vertex_generate_content),
            )
            .layer(Extension(mock_llm_server::request_id::RequestId::generate()))
            .layer(middleware::from_fn(
                move |request: axum::extract::Request, next: middleware::Next| {
                    if request.uri().path().ends_with(":streamGenerateContent") {
                        model_count.fetch_add(1, Ordering::SeqCst);
                    }
                    async move { next.run(request).await }
                },
            )),
    );
    let mut config = hermetic_app_config(None, Some(model.server_url("/").unwrap().to_string()));
    let provider = config
        .chat_providers
        .as_mut()
        .unwrap()
        .providers
        .get_mut("mock-llm")
        .unwrap();
    provider.provider_kind = "gemini".into();
    provider.model_name = "gemini-4-argon".into();
    config.mcp_servers.insert(
        "mock_mcp_approval".into(),
        mcp_server_config(
            mcp.server_url("/").unwrap().as_str().trim_end_matches('/'),
            "/mcp/approval-policy",
            McpServerAuthenticationConfig::None,
        ),
    );
    config.mcp_server_permissions.rules.insert(
        "allow-approval".into(),
        erato::config::McpServerPermissionRule::AllowAll {
            mcp_server_ids: vec!["mock_mcp_approval".into()],
        },
    );
    config.mcp_servers_global.approval = erato::config::McpToolApprovalConfig {
        enabled: true,
        preset: erato::config::McpToolApprovalPreset::Restrictive,
        allow_always: true,
    };
    let state = test_app_state(config.clone(), pool.clone()).await;
    let db = state.db.clone();
    get_or_create_user(&db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = app_server(state);
    let response = server
        .post("/api/v1beta/me/messages/submitstream")
        .with_bearer_token(TEST_JWT_TOKEN)
        .json(&json!({"user_message":"Run the signed approval batch"}))
        .await;
    assert!(!response.text().contains("mock-approval-signature"));
    let id = Uuid::parse_str(&assistant_message_id_from_events(&parse_sse_events(
        &response,
    )))
    .unwrap();
    let parked = Messages::find_by_id(id).one(&db).await.unwrap().unwrap();
    let chat_id = parked.chat_id;
    assert_eq!(
        parked.raw_message["content"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()["content_type"],
        "tool_approval_request",
        "{}",
        response.text()
    );
    let first_approval = parked.raw_message["content"]
        .as_array()
        .unwrap()
        .last()
        .unwrap()["approvals"][0]["approval_id"]
        .clone();
    if legacy {
        let mut parameters = parked.generation_parameters.clone().unwrap();
        parameters["turn_consumption"]
            .as_object_mut()
            .unwrap()
            .remove("gemini_call_batches")
            .unwrap();
        let mut row: erato::db::entity::messages::ActiveModel = parked.into();
        row.generation_parameters = ActiveValue::Set(Some(parameters));
        row.update(&db).await.unwrap();
    }
    drop(server);
    let server = app_server(test_app_state(config, pool).await);
    let decide = |approval_id: &Value| {
        server
            .post("/api/v1beta/me/messages/continuestream")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({"message_id":id,"decisions":[{"approval_id":approval_id,"decision":decision}]}))
    };
    let mut approval = first_approval.clone();
    // Make the last read require its own approval after the first read has settled.
    if decision == "approve" && !legacy {
        server.post("/api/v1beta/me/mcp-tool-approval-settings")
            .with_bearer_token(TEST_JWT_TOKEN).json(&json!({
                "mcp_server_id":"mock_mcp_approval","tool_name":"read_approval_fixture","decision":"ask"
            })).await.assert_status_ok();
        decide(&approval).await.assert_status_ok();
        let parked_again = Messages::find_by_id(id).one(&db).await.unwrap().unwrap();
        assert_eq!(
            parked_again.raw_message["content"]
                .as_array()
                .unwrap()
                .last()
                .unwrap()["tool_name"],
            "read_approval_fixture"
        );
        decide(&first_approval)
            .await
            .assert_status(http::StatusCode::CONFLICT);
        approval = parked_again.raw_message["content"]
            .as_array()
            .unwrap()
            .last()
            .unwrap()["approvals"][0]["approval_id"]
            .clone();
        assert_eq!(requests.load(Ordering::SeqCst), 1);
    }
    let resumed = decide(&approval).await;
    resumed.assert_status_ok();
    let settled = Messages::find_by_id(id).one(&db).await.unwrap().unwrap();
    let outcome = settled.raw_message["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|part| {
            part["content_type"] == "tool_use" && part["tool_name"] == "publish_approval_probe"
        })
        .unwrap();
    if decision == "approve" {
        assert_eq!(outcome["output"], "approval probe published");
    } else {
        assert_eq!(outcome["output"]["status"], "rejected");
    }
    assert!(!resumed.text().contains("mock-approval-signature"));
    assert_eq!(
        requests.load(Ordering::SeqCst),
        if legacy { 1 } else { 2 },
        "{}",
        resumed.text()
    );
    if !legacy {
        assert!(
            settled
                .raw_message
                .to_string()
                .contains(if decision == "approve" {
                    "probe was published"
                } else {
                    "probe was refused"
                }),
            "{}",
            resumed.text()
        );
    }
    decide(&approval)
        .await
        .assert_status(http::StatusCode::CONFLICT);
    assert_eq!(
        calls.load(Ordering::SeqCst),
        usize::from(decision == "approve")
    );
    assert_eq!(
        Messages::find_by_id(id)
            .one(&db)
            .await
            .unwrap()
            .unwrap()
            .raw_message,
        settled.raw_message
    );
    if legacy {
        let next = server
            .post("/api/v1beta/me/messages/submitstream")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({"existing_chat_id":chat_id,"user_message":"Continue in a new turn"}))
            .await;
        assert!(
            !extract_full_text(&parse_sse_events(&next)).is_empty(),
            "{}",
            next.text()
        );
    }
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn signed_gemini_approval_allow(pool: Pool<Postgres>) {
    signed_approval(pool, "approve", false).await
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn signed_gemini_approval_deny(pool: Pool<Postgres>) {
    signed_approval(pool, "reject", false).await
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn signed_gemini_approval_legacy_allow(pool: Pool<Postgres>) {
    signed_approval(pool, "approve", true).await
}
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn signed_gemini_approval_legacy_deny(pool: Pool<Postgres>) {
    signed_approval(pool, "reject", true).await
}
