//! Assistant API endpoint integration tests.

use axum::Router;
use axum::http;
use axum_test::TestServer;
use erato::config::{
    FacetConfig, FacetsConfig, McpServerAuthenticationConfig, McpServerConfig,
    McpServerPermissionRule, ModelSettings, PromptSourceSpecification,
};
use erato::policy::engine::PolicyEngine;
use erato::server::router::router;
use serde_json::{Value, json};
use sqlx::Pool;
use sqlx::postgres::Postgres;
use std::collections::HashMap;

use crate::test_app_state;
use crate::test_utils::{
    JwtTokenBuilder, TEST_JWT_TOKEN, TEST_USER_ISSUER, TEST_USER_SUBJECT, TestRequestAuthExt,
    hermetic_app_config, setup_mock_llm_server,
};

/// Test creating an assistant via the model directly (bypassing API).
///
/// # Test Categories
/// - `uses-db`
///
/// # Test Behavior
/// Verifies that the assistant model function works correctly.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_create_assistant_model_directly(pool: Pool<Postgres>) {
    println!("Starting assistant model test");

    // Create app state with the database connection
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    println!("Created user with ID: {}", user.id);

    // Test creating an assistant directly via the model
    // Note: Subject should now contain the user UUID (as per MeProfile.to_subject() behavior)
    let subject_for_assistant = erato::policy::types::Subject::User(user.id.to_string());

    let assistant = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &subject_for_assistant,
        "Test Assistant".to_string(),
        Some("A test assistant".to_string()),
        "You are a helpful test assistant.".to_string(),
        Some(vec!["server1".to_string(), "server2".to_string()]),
        None,
        Some("openai".to_string()),
        false,
        None,
        None,
    )
    .await;

    match assistant {
        Ok(created) => {
            println!("Successfully created assistant with ID: {}", created.id);
            assert_eq!(created.name, "Test Assistant");
            assert_eq!(created.description, Some("A test assistant".to_string()));
            assert_eq!(created.prompt, "You are a helpful test assistant.");
        }
        Err(e) => {
            panic!("Failed to create assistant: {}", e);
        }
    }
}

/// Test retrieving all assistants for the authenticated user.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that the list_assistants endpoint returns all non-archived assistants
/// for the authenticated user.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_assistants_endpoint(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    // Create multiple assistants via the model directly
    // Note: Subject should now contain the user UUID (as per MeProfile.to_subject() behavior)
    let assistant1 = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "Assistant 1".to_string(),
        Some("First test assistant".to_string()),
        "You are assistant 1".to_string(),
        Some(vec!["server1".to_string()]),
        None,
        Some("openai".to_string()),
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant 1");

    let _assistant2 = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "Assistant 2".to_string(),
        Some("Second test assistant".to_string()),
        "You are assistant 2".to_string(),
        Some(vec!["server2".to_string()]),
        None,
        Some("anthropic".to_string()),
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant 2");

    // Archive one assistant to test filtering
    erato::models::assistant::archive_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        assistant1.id,
    )
    .await
    .expect("Failed to archive assistant");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test listing assistants
    let response = server
        .get("/api/v1beta/assistants")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 200 OK
    if response.status_code() != http::StatusCode::OK {
        eprintln!("Response status: {}", response.status_code());
        eprintln!("Response headers: {:?}", response.headers());
        let body = response.text();
        eprintln!("Response body: '{}'", body);
        eprintln!("Body length: {}", body.len());
        panic!("Expected 200 OK but got {}", response.status_code());
    }
    assert_eq!(response.status_code(), http::StatusCode::OK);

    let assistants_response: Value = response.json();
    let assistants = assistants_response
        .as_array()
        .expect("Response should be an array");

    // Should only return non-archived assistants (assistant2 only)
    assert_eq!(assistants.len(), 1);
    assert_eq!(assistants[0]["name"], "Assistant 2");
    assert_eq!(assistants[0]["description"], "Second test assistant");
}

/// Test retrieving a specific assistant by ID.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that the get_assistant endpoint returns the requested assistant
/// when it exists and belongs to the user.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_get_assistant_endpoint(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    // Create an assistant via the model directly
    // Note: Subject should now contain the user UUID (as per MeProfile.to_subject() behavior)
    let assistant = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "Test Assistant".to_string(),
        Some("A test assistant".to_string()),
        "You are a helpful assistant".to_string(),
        Some(vec!["server1".to_string()]),
        Some(vec!["server1".to_string()]),
        Some("openai".to_string()),
        true,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test getting the assistant
    let response = server
        .get(&format!("/api/v1beta/assistants/{}", assistant.id))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 200 OK
    assert_eq!(response.status_code(), http::StatusCode::OK);

    let assistant_response: Value = response.json();
    assert_eq!(assistant_response["id"], json!(assistant.id.to_string()));
    assert_eq!(assistant_response["name"], "Test Assistant");
    assert_eq!(assistant_response["description"], "A test assistant");
    assert_eq!(assistant_response["prompt"], "You are a helpful assistant");
    assert_eq!(assistant_response["facet_ids"], json!(["server1"]));
    assert_eq!(assistant_response["enforce_facet_settings"], true);
    assert_eq!(assistant_response["files"], json!([])); // Should have empty files array
}

/// Test updating an existing assistant.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that the update_assistant endpoint updates the specified fields
/// of an existing assistant.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_update_assistant_endpoint(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let (mut app_config, _server) = setup_mock_llm_server(None).await;
    app_config.mcp_servers.insert(
        "server1".to_string(),
        McpServerConfig {
            glossary: Default::default(),
            surface_hints: false,
            mcp_apps: Default::default(),
            elicitation: Default::default(),
            display_name: None,
            approval_argument: None,
            protocol_mode: Default::default(),
            transport_type: "streamable_http".to_string(),
            url: "http://127.0.0.1:8123/mcp/server1".to_string(),
            http_headers: None,
            allow_tools: None,
            exclude_tools: vec![],
            wait_tools: vec![],
            authentication: McpServerAuthenticationConfig::None,
            max_session_idle_seconds: None,
            default_tool_annotations: Default::default(),
            override_tool_annotations: Default::default(),
            tools: Default::default(),
        },
    );
    app_config.facets = FacetsConfig {
        facets: HashMap::from([
            (
                "web_search".to_string(),
                FacetConfig {
                    display_name: "Web search".to_string(),
                    icon: Some("iconoir-globe".to_string()),
                    additional_system_prompt: Some(PromptSourceSpecification::Static {
                        content: "Please execute one or multiple web searches.".to_string(),
                    }),
                    tool_call_allowlist: vec!["web-search-mcp/*".to_string()],
                    model_settings: ModelSettings::default(),
                    disable_facet_prompt_template: false,
                    hidden: false,
                    hidden_always_active_for_platform: None,
                    delegation: None,
                    child_chat_provider: None,
                    child_host_context: None,
                    show_indicator_with_display_name: None,
                },
            ),
            (
                "image_generation".to_string(),
                FacetConfig {
                    display_name: "Image generation".to_string(),
                    icon: Some("iconoir-image".to_string()),
                    additional_system_prompt: Some(PromptSourceSpecification::Static {
                        content: "Generate images when appropriate.".to_string(),
                    }),
                    tool_call_allowlist: vec![],
                    model_settings: ModelSettings::default(),
                    disable_facet_prompt_template: false,
                    hidden: false,
                    hidden_always_active_for_platform: None,
                    delegation: None,
                    child_chat_provider: None,
                    child_host_context: None,
                    show_indicator_with_display_name: None,
                },
            ),
        ]),
        priority_order: vec!["web_search".to_string(), "image_generation".to_string()],
        tool_call_allowlist: vec![],
        facet_prompt_template: None,
        only_single_facet: false,
        show_facet_indicator_with_display_name: false,
        default_selected_facets: vec![],
    };
    let app_state = test_app_state(app_config, pool).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    // Create an assistant via the model directly
    // Note: Subject should now contain the user UUID (as per MeProfile.to_subject() behavior)
    let assistant = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "Original Assistant".to_string(),
        Some("Original description".to_string()),
        "Original prompt".to_string(),
        Some(vec!["server1".to_string()]),
        Some(vec!["web_search".to_string()]),
        Some("mock-llm".to_string()),
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test updating the assistant with partial data
    let update_request = json!({
        "name": "Updated Assistant",
        "prompt": "Updated prompt",
        "facet_ids": ["image_generation"],
        "enforce_facet_settings": true
    });

    let response = server
        .put(&format!("/api/v1beta/assistants/{}", assistant.id))
        .json(&update_request)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 200 OK
    assert_eq!(response.status_code(), http::StatusCode::OK);

    let assistant_response: Value = response.json();
    assert_eq!(assistant_response["id"], json!(assistant.id.to_string()));
    assert_eq!(assistant_response["name"], "Updated Assistant");
    assert_eq!(assistant_response["description"], "Original description"); // Should remain unchanged
    assert_eq!(assistant_response["prompt"], "Updated prompt");
    assert_eq!(assistant_response["facet_ids"], json!(["image_generation"]));
    assert_eq!(assistant_response["enforce_facet_settings"], true);
    assert_eq!(assistant_response["mcp_server_ids"], json!(["server1"])); // Should remain unchanged
}

/// Test clearing an assistant's MCP server restriction with an empty list.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that updating with `mcp_server_ids: []` removes the restriction
/// entirely (stored as NULL = all servers) instead of persisting an empty
/// list, which generation-time filtering would read as "no servers at all".
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_update_assistant_empty_mcp_servers_clears_restriction(pool: Pool<Postgres>) {
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    let user = erato::models::user::get_or_create_user(
        &app_state.db,
        TEST_USER_ISSUER,
        TEST_USER_SUBJECT,
        None,
    )
    .await
    .expect("Failed to create user");

    let assistant = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "Restricted Assistant".to_string(),
        None,
        "You are a restricted assistant.".to_string(),
        Some(vec!["server1".to_string()]),
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant");
    assert_eq!(assistant.mcp_server_ids, Some(vec!["server1".to_string()]));

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    let response = server
        .put(&format!("/api/v1beta/assistants/{}", assistant.id))
        .json(&json!({ "mcp_server_ids": [] }))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(response.status_code(), http::StatusCode::OK);
    let assistant_response: Value = response.json();
    // skip_serializing_if drops the field entirely once the restriction is gone
    assert_eq!(assistant_response["mcp_server_ids"], json!(null));

    let get_response = server
        .get(&format!("/api/v1beta/assistants/{}", assistant.id))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(get_response.status_code(), http::StatusCode::OK);
    let fetched: Value = get_response.json();
    assert_eq!(fetched["mcp_server_ids"], json!(null));
}

/// Test archiving an assistant.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that the archive_assistant endpoint archives the specified assistant
/// and it no longer appears in the assistants list.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_archive_assistant_endpoint(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let requests = crate::test_utils::RequestBodyRecorder::new();
    let recorder = requests.clone();
    let mut mocks = mocktail::MockSet::new();
    mocks.mock(move |when, then| {
        when.post().path("/v1/chat/completions").matcher(recorder);
        then.status(http::StatusCode::OK)
            .headers([("Content-Type", "text/event-stream")])
            .bytes_stream_with_delays(crate::test_utils::build_openai_text_streaming_response(&[
                "Reply",
            ]));
    });
    let (config, _llm) = crate::test_utils::setup_mock_llm_server_with_mocks(mocks).await;
    let app_state = test_app_state(config, pool.clone()).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    // Create an assistant via the model directly
    // Note: Subject should now contain the user UUID (as per MeProfile.to_subject() behavior)
    let assistant = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "To Archive Assistant".to_string(),
        Some("This will be archived".to_string()),
        "This assistant will be archived".to_string(),
        None,
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant");

    let viewer =
        erato::models::user::get_or_create_user(&app_state.db, issuer, "shared-viewer", None)
            .await
            .unwrap();
    let viewer_token = JwtTokenBuilder::new().subject("shared-viewer").build();
    erato::models::share_grant::create_share_grant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user.id.to_string()),
        "assistant".into(),
        assistant.id.to_string(),
        "user".into(),
        "id".into(),
        viewer.id.to_string(),
        "viewer".into(),
    )
    .await
    .unwrap();

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Verify assistant appears in list before archiving
    let list_response = server
        .get("/api/v1beta/assistants")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(list_response.status_code(), http::StatusCode::OK);
    let list_before: Value = list_response.json();
    assert_eq!(list_before.as_array().unwrap().len(), 1);

    let detail_url = format!("/api/v1beta/assistants/{}", assistant.id);
    let submit_url = "/api/v1beta/me/messages/submitstream";
    let mut conversations = Vec::new();
    for token in [TEST_JWT_TOKEN, viewer_token.as_str()] {
        server
            .get(&detail_url)
            .with_bearer_token(token)
            .await
            .assert_status_ok();
        let response = server
            .post(submit_url)
            .with_bearer_token(token)
            .json(&json!({"assistant_id": assistant.id, "user_message": "Opening turn"}))
            .await;
        response.assert_status_ok();
        let events = crate::test_utils::parse_sse_events(&response);
        let chat_id = crate::test_utils::extract_chat_id(&events).unwrap();
        conversations.push((token, chat_id));
    }

    // Test archiving the assistant
    let response = server
        .post(&format!("/api/v1beta/assistants/{}/archive", assistant.id))
        .json(&json!({}))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 200 OK
    assert_eq!(response.status_code(), http::StatusCode::OK);

    // Verify the response includes archived_at timestamp
    let archive_response: Value = response.json();
    assert_eq!(archive_response["id"], json!(assistant.id.to_string()));
    assert!(archive_response["archived_at"].is_string());

    // Verify assistant no longer appears in list after archiving
    let list_response = server
        .get("/api/v1beta/assistants")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(list_response.status_code(), http::StatusCode::OK);
    let list_after: Value = list_response.json();
    assert_eq!(list_after.as_array().unwrap().len(), 0);
    let counts = || {
        sqlx::query_as::<_, (i64, i64)>(
            "SELECT (SELECT count(*) FROM chats), (SELECT count(*) FROM messages)",
        )
        .fetch_one(&pool)
    };
    let before = counts().await.unwrap();
    for (token, _) in &conversations {
        server
            .get(&detail_url)
            .with_bearer_token(token)
            .await
            .assert_status_not_found();
        for (url, body) in [
            (
                "/api/v1beta/me/chats",
                json!({"assistant_id": assistant.id}),
            ),
            (
                submit_url,
                json!({"assistant_id": assistant.id, "user_message": "Rejected turn"}),
            ),
            (
                "/api/v1beta/token_usage/estimate",
                json!({"new_chat": {"assistant_id": assistant.id}, "user_message": "Rejected turn"}),
            ),
        ] {
            server
                .post(url)
                .with_bearer_token(token)
                .json(&body)
                .await
                .assert_status_not_found();
        }
    }
    assert_eq!(counts().await.unwrap(), before);
    assert!(
        requests
            .bodies()
            .iter()
            .all(|body| !body.contains("Rejected turn"))
    );

    for (token, chat_id) in conversations {
        let scoped_url = format!("/api/v1beta/me/chats/{chat_id}/assistant");
        let other_user = if token == TEST_JWT_TOKEN {
            viewer_token.as_str()
        } else {
            TEST_JWT_TOKEN
        };
        server
            .get(&scoped_url)
            .with_bearer_token(other_user)
            .await
            .assert_status_not_found();
        let scoped = server.get(&scoped_url).with_bearer_token(token).await;
        scoped.assert_status_ok();
        let detail: Value = scoped.json();
        assert_eq!(detail["prompt"], assistant.prompt);
        assert!(detail["archived_at"].is_string());
        let history = server
            .get(&format!("/api/v1beta/chats/{chat_id}/messages"))
            .with_bearer_token(token)
            .await;
        history.assert_status_ok();
        assert!(history.text().contains("Opening turn"));
        let followup = server
            .post(submit_url)
            .with_bearer_token(token)
            .json(&json!({"existing_chat_id": chat_id, "user_message": "Follow-up turn"}))
            .await;
        followup.assert_status_ok();
        assert!(crate::test_utils::has_event_type(
            &crate::test_utils::parse_sse_events(&followup),
            "assistant_message_completed"
        ));
        assert!(
            requests
                .bodies()
                .iter()
                .any(|body| body.contains(&assistant.prompt) && body.contains("Follow-up turn"))
        );
    }
}

/// Test assistant authorization (users can only access their own assistants).
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that users cannot access assistants created by other users.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_assistant_authorization(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    // Create two test users
    let user1_subject = "test-subject-1-for-auth";
    let user1 = erato::models::user::get_or_create_user(
        &app_state.db,
        TEST_USER_ISSUER,
        user1_subject,
        None,
    )
    .await
    .expect("Failed to create user 1");

    let user2_subject = "test-subject-2-for-auth";
    let _user2 = erato::models::user::get_or_create_user(
        &app_state.db,
        TEST_USER_ISSUER,
        user2_subject,
        None,
    )
    .await
    .expect("Failed to create user 2");

    // Create an assistant for user 1
    // Note: Subject should now contain the user UUID (as per MeProfile.to_subject() behavior)
    let assistant = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user1.id.to_string()),
        "User 1 Assistant".to_string(),
        None,
        "You are user 1's assistant".to_string(),
        None,
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create assistant");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test that user 2 cannot access user 1's assistant
    let response = server
        .get(&format!("/api/v1beta/assistants/{}", assistant.id))
        .with_bearer_token(TEST_JWT_TOKEN) // This uses the default test subject, which is different from user1_subject
        .await;

    // Should return 404 Not Found (access denied is masked as not found for security)
    assert_eq!(response.status_code(), http::StatusCode::NOT_FOUND);

    // Test that user 2 cannot update user 1's assistant
    let update_request = json!({
        "name": "Hacked Assistant"
    });

    let response = server
        .put(&format!("/api/v1beta/assistants/{}", assistant.id))
        .json(&update_request)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 404 Not Found
    assert_eq!(response.status_code(), http::StatusCode::NOT_FOUND);

    // Test that user 2 cannot archive user 1's assistant
    let response = server
        .post(&format!("/api/v1beta/assistants/{}/archive", assistant.id))
        .json(&json!({}))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 404 Not Found
    assert_eq!(response.status_code(), http::StatusCode::NOT_FOUND);
}

/// Test error cases for assistant endpoints.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that error cases are handled properly (invalid JSON, missing fields, etc.).
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_assistant_error_cases(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let _user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test creating assistant with missing required fields
    let invalid_request = json!({
        "description": "Missing name and prompt"
    });

    let response = server
        .post("/api/v1beta/assistants")
        .json(&invalid_request)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 422 Unprocessable Entity (validation error for missing required fields)
    assert_eq!(
        response.status_code(),
        http::StatusCode::UNPROCESSABLE_ENTITY
    );

    // Test accessing non-existent assistant
    let fake_id = sqlx::types::Uuid::new_v4();
    let response = server
        .get(&format!("/api/v1beta/assistants/{}", fake_id))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 404 Not Found
    assert_eq!(response.status_code(), http::StatusCode::NOT_FOUND);

    // Test updating non-existent assistant
    let update_request = json!({
        "name": "Updated Name"
    });

    let response = server
        .put(&format!("/api/v1beta/assistants/{}", fake_id))
        .json(&update_request)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 404 Not Found
    assert_eq!(response.status_code(), http::StatusCode::NOT_FOUND);

    // Test archiving non-existent assistant
    let response = server
        .post(&format!("/api/v1beta/assistants/{}/archive", fake_id))
        .json(&json!({}))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 404 Not Found
    assert_eq!(response.status_code(), http::StatusCode::NOT_FOUND);

    // Test invalid UUID format
    let response = server
        .get("/api/v1beta/assistants/invalid-uuid")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 400 Bad Request or 404 Not Found depending on implementation
    assert!(
        response.status_code() == http::StatusCode::BAD_REQUEST
            || response.status_code() == http::StatusCode::NOT_FOUND
    );
}

/// Test creating an assistant via the API endpoint.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
/// - `api-endpoint`
///
/// # Test Behavior
/// Verifies that the create_assistant API endpoint successfully creates an assistant
/// with all the provided data and returns the correct response.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_create_assistant_endpoint(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let (mut app_config, _server) = setup_mock_llm_server(None).await;
    app_config.mcp_servers.insert(
        "server1".to_string(),
        McpServerConfig {
            glossary: Default::default(),
            surface_hints: false,
            mcp_apps: Default::default(),
            elicitation: Default::default(),
            display_name: None,
            approval_argument: None,
            protocol_mode: Default::default(),
            transport_type: "streamable_http".to_string(),
            url: "http://127.0.0.1:8123/mcp/server1".to_string(),
            http_headers: None,
            allow_tools: None,
            exclude_tools: vec![],
            wait_tools: vec![],
            authentication: McpServerAuthenticationConfig::None,
            max_session_idle_seconds: None,
            default_tool_annotations: Default::default(),
            override_tool_annotations: Default::default(),
            tools: Default::default(),
        },
    );
    app_config.mcp_servers.insert(
        "server2".to_string(),
        McpServerConfig {
            glossary: Default::default(),
            surface_hints: false,
            mcp_apps: Default::default(),
            elicitation: Default::default(),
            display_name: None,
            approval_argument: None,
            protocol_mode: Default::default(),
            transport_type: "streamable_http".to_string(),
            url: "http://127.0.0.1:8123/mcp/server2".to_string(),
            http_headers: None,
            allow_tools: None,
            exclude_tools: vec![],
            wait_tools: vec![],
            authentication: McpServerAuthenticationConfig::None,
            max_session_idle_seconds: None,
            default_tool_annotations: Default::default(),
            override_tool_annotations: Default::default(),
            tools: Default::default(),
        },
    );
    app_config.facets = FacetsConfig {
        facets: HashMap::from([(
            "web_search".to_string(),
            FacetConfig {
                display_name: "Web search".to_string(),
                icon: Some("iconoir-globe".to_string()),
                additional_system_prompt: Some(PromptSourceSpecification::Static {
                    content: "Please execute one or multiple web searches.".to_string(),
                }),
                tool_call_allowlist: vec!["web-search-mcp/*".to_string()],
                model_settings: ModelSettings::default(),
                disable_facet_prompt_template: false,
                hidden: false,
                hidden_always_active_for_platform: None,
                delegation: None,
                child_chat_provider: None,
                child_host_context: None,
                show_indicator_with_display_name: None,
            },
        )]),
        priority_order: vec!["web_search".to_string()],
        tool_call_allowlist: vec![],
        facet_prompt_template: None,
        only_single_facet: false,
        show_facet_indicator_with_display_name: false,
        default_selected_facets: vec![],
    };
    let app_state = test_app_state(app_config, pool).await;

    // Create a test user - use TEST_USER_SUBJECT to match TEST_JWT_TOKEN
    let issuer = TEST_USER_ISSUER;
    let subject = TEST_USER_SUBJECT;
    let _user = erato::models::user::get_or_create_user(&app_state.db, issuer, subject, None)
        .await
        .expect("Failed to create user");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test creating an assistant via the API
    let create_request = json!({
        "name": "API Test Assistant",
        "welcome_message": "## Welcome",
        "starter_prompts": [{"name":"Start", "prompt":"Help me start"}],
        "description": "An assistant created via the API endpoint",
        "prompt": "You are a helpful test assistant created via the API.",
        "mcp_server_ids": ["server1", "server2"],
        "facet_ids": ["web_search"],
        "default_chat_provider": "mock-llm",
        "enforce_facet_settings": true
    });
    let response = server
        .post("/api/v1beta/assistants")
        .json(&create_request)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    // Should return 201 CREATED
    assert_eq!(response.status_code(), http::StatusCode::CREATED);

    let create_response: Value = response.json();

    // Verify the assistant data directly (flattened response due to #[serde(flatten)])
    assert_eq!(create_response["name"], "API Test Assistant");
    assert_eq!(
        create_response["description"],
        "An assistant created via the API endpoint"
    );
    assert_eq!(
        create_response["prompt"],
        "You are a helpful test assistant created via the API."
    );
    assert_eq!(create_response["default_chat_provider"], "mock-llm");
    assert_eq!(create_response["facet_ids"], json!(["web_search"]));
    assert_eq!(create_response["enforce_facet_settings"], true);

    // Verify mcp_server_ids is an array with the expected values
    assert!(create_response["mcp_server_ids"].is_array());
    let mcp_servers = create_response["mcp_server_ids"].as_array().unwrap();
    assert_eq!(mcp_servers.len(), 2);
    assert!(mcp_servers.contains(&json!("server1")));
    assert!(mcp_servers.contains(&json!("server2")));

    // Verify the assistant has an ID and timestamps
    assert!(create_response["id"].is_string());
    assert!(create_response["created_at"].is_string());
    assert!(create_response["updated_at"].is_string());
    assert!(create_response["archived_at"].is_null());

    // Store the assistant ID for further testing
    let assistant_id = create_response["id"].as_str().unwrap();

    // Verify we can retrieve the created assistant
    let get_response = server
        .get(&format!("/api/v1beta/assistants/{}", assistant_id))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(get_response.status_code(), http::StatusCode::OK);

    let get_response_json: Value = get_response.json();
    assert_eq!(get_response_json["welcome_message"], "## Welcome");
    assert_eq!(
        get_response_json["starter_prompts"],
        json!([{"name":"Start", "prompt":"Help me start"}])
    );
    let unchanged = server
        .put(&format!("/api/v1beta/assistants/{}", assistant_id))
        .json(&json!({"name":"Renamed"}))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(unchanged.status_code(), http::StatusCode::OK);
    assert_eq!(unchanged.json::<Value>()["welcome_message"], "## Welcome");
    let cleared = server
        .put(&format!("/api/v1beta/assistants/{}", assistant_id))
        .json(&json!({"welcome_message":"", "starter_prompts":[]}))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(cleared.status_code(), http::StatusCode::OK);
    assert!(cleared.json::<Value>()["welcome_message"].is_null());
    assert_eq!(cleared.json::<Value>()["starter_prompts"], json!([]));
    assert_eq!(get_response_json["name"], "API Test Assistant");
    assert_eq!(get_response_json["id"], assistant_id);
    // Verify files field exists (should be empty since we didn't add any files)
    assert!(get_response_json["files"].is_array());
    assert_eq!(get_response_json["files"].as_array().unwrap().len(), 0);
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_create_assistant_rejects_too_many_files(pool: Pool<Postgres>) {
    let (mut app_config, _server) = setup_mock_llm_server(None).await;
    app_config.assistants.max_files = 1;
    let app_state = test_app_state(app_config, pool).await;

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    let response = server
        .post("/api/v1beta/assistants")
        .json(&json!({
            "name": "Too Many Files",
            "prompt": "You are a test assistant.",
            "file_ids": [
                "00000000-0000-0000-0000-000000000001",
                "00000000-0000-0000-0000-000000000002"
            ]
        }))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(
        response.status_code(),
        http::StatusCode::UNPROCESSABLE_ENTITY
    );
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_create_assistant_rejects_unauthorized_mcp_server(pool: Pool<Postgres>) {
    let mut app_config = hermetic_app_config(None, None);
    app_config.mcp_servers.insert(
        "restricted-server".to_string(),
        McpServerConfig {
            glossary: Default::default(),
            surface_hints: false,
            mcp_apps: Default::default(),
            elicitation: Default::default(),
            display_name: None,
            approval_argument: None,
            protocol_mode: Default::default(),
            transport_type: "streamable_http".to_string(),
            url: "http://127.0.0.1:8123/mcp".to_string(),
            http_headers: None,
            allow_tools: None,
            exclude_tools: vec![],
            wait_tools: vec![],
            authentication: McpServerAuthenticationConfig::None,
            max_session_idle_seconds: None,
            default_tool_annotations: Default::default(),
            override_tool_annotations: Default::default(),
            tools: Default::default(),
        },
    );
    app_config.mcp_server_permissions.rules.insert(
        "premium-only".to_string(),
        McpServerPermissionRule::AllowForGroupMembers {
            mcp_server_ids: vec!["restricted-server".to_string()],
            groups: vec!["premium".to_string()],
        },
    );

    let app_state = test_app_state(app_config, pool).await;
    let _user = erato::models::user::get_or_create_user(
        &app_state.db,
        TEST_USER_ISSUER,
        TEST_USER_SUBJECT,
        None,
    )
    .await
    .expect("Failed to create user");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    let create_request = json!({
        "name": "Restricted Assistant",
        "prompt": "You are restricted.",
        "mcp_server_ids": ["restricted-server"],
        "enforce_facet_settings": false
    });

    let response = server
        .post("/api/v1beta/assistants")
        .json(&create_request)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(response.status_code(), http::StatusCode::BAD_REQUEST);

    let premium_token = JwtTokenBuilder::new()
        .groups(vec!["premium".to_string()])
        .build();
    let premium_response = server
        .post("/api/v1beta/assistants")
        .json(&create_request)
        .with_bearer_token(&premium_token)
        .await;
    assert_eq!(premium_response.status_code(), http::StatusCode::CREATED);
}

/// Test the sharing_relation filter for listing assistants.
///
/// # Test Categories
/// - `uses-db`
/// - `auth-required`
///
/// # Test Behavior
/// Verifies that the list_assistants endpoint correctly filters by sharing_relation:
/// - `all`: Returns both owned and shared assistants
/// - `owned_by_user`: Returns only assistants owned by the user
/// - `shared_with_user`: Returns only assistants shared with the user (not owned)
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_list_assistants_sharing_relation_filter(pool: Pool<Postgres>) {
    // Create app state with the database connection
    let app_state = test_app_state(hermetic_app_config(None, None), pool).await;

    // Create two test users
    let user1_subject = TEST_USER_SUBJECT;
    let user1 = erato::models::user::get_or_create_user(
        &app_state.db,
        TEST_USER_ISSUER,
        user1_subject,
        None,
    )
    .await
    .expect("Failed to create user 1");

    let user2_subject = "test-subject-2-sharing-filter";
    let user2 = erato::models::user::get_or_create_user(
        &app_state.db,
        TEST_USER_ISSUER,
        user2_subject,
        None,
    )
    .await
    .expect("Failed to create user 2");

    // Create assistants owned by user1
    let owned_assistant1 = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user1.id.to_string()),
        "Owned Assistant 1".to_string(),
        Some("User 1 owns this".to_string()),
        "You are owned assistant 1".to_string(),
        None,
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create owned assistant 1");

    let owned_assistant2 = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user1.id.to_string()),
        "Owned Assistant 2".to_string(),
        Some("User 1 owns this too".to_string()),
        "You are owned assistant 2".to_string(),
        None,
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create owned assistant 2");

    // Create assistants owned by user2 that will be shared with user1
    let shared_assistant1 = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user2.id.to_string()),
        "Shared Assistant 1".to_string(),
        Some("User 2 owns this, shared with user 1".to_string()),
        "You are shared assistant 1".to_string(),
        None,
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create shared assistant 1");

    let shared_assistant2 = erato::models::assistant::create_assistant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user2.id.to_string()),
        "Shared Assistant 2".to_string(),
        Some("User 2 owns this, shared with user 1".to_string()),
        "You are shared assistant 2".to_string(),
        None,
        None,
        None,
        false,
        None,
        None,
    )
    .await
    .expect("Failed to create shared assistant 2");

    // Share the assistants with user1
    erato::models::share_grant::create_share_grant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user2.id.to_string()),
        "assistant".to_string(),
        shared_assistant1.id.to_string(),
        "user".to_string(),
        "id".to_string(),
        user1.id.to_string(),
        "viewer".to_string(),
    )
    .await
    .expect("Failed to create share grant 1");

    erato::models::share_grant::create_share_grant(
        &app_state.db,
        &PolicyEngine::new(),
        &erato::policy::types::Subject::User(user2.id.to_string()),
        "assistant".to_string(),
        shared_assistant2.id.to_string(),
        "user".to_string(),
        "id".to_string(),
        user1.id.to_string(),
        "viewer".to_string(),
    )
    .await
    .expect("Failed to create share grant 2");

    let app: Router = router(app_state.clone())
        .split_for_parts()
        .0
        .with_state(app_state);

    // Create the test server with our router
    let server = TestServer::new(app.into_make_service()).expect("Failed to create test server");

    // Test 1: List all assistants (default behavior, sharing_relation=all)
    let response = server
        .get("/api/v1beta/assistants")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(response.status_code(), http::StatusCode::OK);
    let all_assistants: Value = response.json();
    let all_array = all_assistants
        .as_array()
        .expect("Response should be an array");
    assert_eq!(all_array.len(), 4); // 2 owned + 2 shared

    // Test 2: List all assistants with explicit sharing_relation=all
    let response = server
        .get("/api/v1beta/assistants?sharing_relation=all")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(response.status_code(), http::StatusCode::OK);
    let all_explicit: Value = response.json();
    let all_explicit_array = all_explicit
        .as_array()
        .expect("Response should be an array");
    assert_eq!(all_explicit_array.len(), 4); // 2 owned + 2 shared

    // Test 3: List only owned assistants (sharing_relation=owned_by_user)
    let response = server
        .get("/api/v1beta/assistants?sharing_relation=owned_by_user")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(response.status_code(), http::StatusCode::OK);
    let owned_only: Value = response.json();
    let owned_array = owned_only.as_array().expect("Response should be an array");
    assert_eq!(owned_array.len(), 2); // Only 2 owned assistants

    // Verify they are the correct assistants
    let owned_ids: Vec<String> = owned_array
        .iter()
        .map(|a| a["id"].as_str().unwrap().to_string())
        .collect();
    assert!(owned_ids.contains(&owned_assistant1.id.to_string()));
    assert!(owned_ids.contains(&owned_assistant2.id.to_string()));

    // Test 4: List only shared assistants (sharing_relation=shared_with_user)
    let response = server
        .get("/api/v1beta/assistants?sharing_relation=shared_with_user")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(response.status_code(), http::StatusCode::OK);
    let shared_only: Value = response.json();
    let shared_array = shared_only.as_array().expect("Response should be an array");
    assert_eq!(shared_array.len(), 2); // Only 2 shared assistants

    // Verify they are the correct assistants
    let shared_ids: Vec<String> = shared_array
        .iter()
        .map(|a| a["id"].as_str().unwrap().to_string())
        .collect();
    assert!(shared_ids.contains(&shared_assistant1.id.to_string()));
    assert!(shared_ids.contains(&shared_assistant2.id.to_string()));

    // Verify can_edit is false for shared assistants
    for assistant in shared_array {
        assert_eq!(assistant["can_edit"], false);
    }

    // Test 5: Archived assistants stay hidden by default.
    let response = server
        .post(&format!(
            "/api/v1beta/assistants/{}/archive",
            owned_assistant2.id
        ))
        .json(&json!({}))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(response.status_code(), http::StatusCode::OK);

    let response = server
        .get("/api/v1beta/assistants?sharing_relation=owned_by_user")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(response.status_code(), http::StatusCode::OK);
    let active_owned: Value = response.json();
    assert_eq!(
        active_owned
            .as_array()
            .expect("Response should be an array")
            .len(),
        1
    );

    // Test 6: Owned-assistant management can opt into archived assistants.
    let response = server
        .get("/api/v1beta/assistants?sharing_relation=owned_by_user&include_archived=true")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;
    assert_eq!(response.status_code(), http::StatusCode::OK);
    let owned_with_archived: Value = response.json();
    let owned_with_archived_array = owned_with_archived
        .as_array()
        .expect("Response should be an array");
    assert_eq!(owned_with_archived_array.len(), 2);
    let archived_assistant = owned_with_archived_array
        .iter()
        .find(|assistant| assistant["id"] == owned_assistant2.id.to_string())
        .expect("Archived assistant should be included");
    assert!(archived_assistant["archived_at"].is_string());

    // Test 7: Invalid sharing_relation value should return 400 Bad Request
    let response = server
        .get("/api/v1beta/assistants?sharing_relation=invalid_value")
        .with_bearer_token(TEST_JWT_TOKEN)
        .await;

    assert_eq!(response.status_code(), http::StatusCode::BAD_REQUEST);
}

/// Usage combines Hub versions and delegated/archived chats, counts all persisted
/// generations, and deduplicates people separately over the range and buckets.
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_assistant_usage_aggregation_and_access(pool: Pool<Postgres>) {
    let mut config = hermetic_app_config(None, None);
    config.assistants.enabled = true;
    config.assistants.usage_view_enabled = true;
    let state = test_app_state(config, pool.clone()).await;
    let user = erato::models::user::get_or_create_user(
        &state.db,
        TEST_USER_ISSUER,
        TEST_USER_SUBJECT,
        None,
    )
    .await
    .unwrap();
    let source: sqlx::types::Uuid = sqlx::query_scalar("INSERT INTO assistants (owner_user_id, name, prompt) VALUES ($1, 'Usage test', '') RETURNING id").bind(user.id).fetch_one(&pool).await.unwrap();
    let version: sqlx::types::Uuid = sqlx::query_scalar("INSERT INTO assistants (owner_user_id, name, prompt) VALUES ($1, 'Version', '') RETURNING id").bind(user.id).fetch_one(&pool).await.unwrap();
    let hub: sqlx::types::Uuid = sqlx::query_scalar("INSERT INTO assistant_hub_assistants (source_assistant_id, owner_user_id) VALUES ($1, $2) RETURNING id").bind(source).bind(user.id).fetch_one(&pool).await.unwrap();
    sqlx::query("INSERT INTO assistant_hub_assistant_versions (assistant_hub_assistant_id, assistant_id, status, version_number, long_description) VALUES ($1, $2, 'review_accepted', '1', '')").bind(hub).bind(version).execute(&pool).await.unwrap();
    for (assistant, owner, delegated) in [
        (source, "person-a", false),
        (version, "person-a", true),
        (version, "person-b", false),
    ] {
        let chat: sqlx::types::Uuid = sqlx::query_scalar("INSERT INTO chats (owner_user_id, assistant_configuration, archived_at) VALUES ($1, $2, now()) RETURNING id")
            .bind(owner).bind(json!({"assistant_id": assistant, "provenance": {"kind": if delegated {"delegation"} else {"handoff"}}})).fetch_one(&pool).await.unwrap();
        for days in [0, 1, 400] {
            sqlx::query("INSERT INTO messages (chat_id, raw_message, generation_metadata, created_at) VALUES ($1, '{\"role\":\"assistant\",\"content\":[]}', '{}', (date_trunc('day', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') - make_interval(days => $2))")
                .bind(chat).bind(days).execute(&pool).await.unwrap();
        }
        // A user message and an unfinished placeholder must not add invocations.
        sqlx::query("INSERT INTO messages (chat_id, raw_message) VALUES ($1, '{\"role\":\"user\",\"content\":[]}'), ($1, '{\"role\":\"assistant\",\"content\":[]}')").bind(chat).execute(&pool).await.unwrap();
    }
    let server = TestServer::new(
        router(state.clone())
            .split_for_parts()
            .0
            .with_state(state)
            .into_make_service(),
    )
    .unwrap();
    let url = format!("/api/v1beta/assistants/{source}/usage");
    for (weeks, buckets, bucket_days) in [(1, 7, 1), (4, 28, 1), (12, 12, 7), (52, 52, 7)] {
        let response = server
            .get(&format!("{url}?weeks={weeks}"))
            .with_bearer_token(TEST_JWT_TOKEN)
            .await;
        response.assert_status_ok();
        let body: Value = response.json();
        assert_eq!(body["total_invocations"], 6);
        assert_eq!(body["total_unique_users"], 2);
        assert_eq!(body["bucket_days"], bucket_days);
        let points = body["buckets"].as_array().unwrap();
        assert_eq!(points.len(), buckets);
        assert_eq!(
            points
                .iter()
                .map(|p| p["invocations"].as_i64().unwrap())
                .sum::<i64>(),
            6
        );
        assert_eq!(points.last().unwrap()["unique_users"], 2);
        if bucket_days == 1 {
            assert_eq!(
                points
                    .iter()
                    .map(|p| p["unique_users"].as_i64().unwrap())
                    .sum::<i64>(),
                4
            );
        }
    }
    server
        .get(&format!("{url}?weeks=2"))
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .assert_status_bad_request();
    let outsider = erato::models::user::get_or_create_user(
        &test_app_state(hermetic_app_config(None, None), pool.clone())
            .await
            .db,
        TEST_USER_ISSUER,
        "usage-outsider",
        None,
    )
    .await
    .unwrap();
    sqlx::query("UPDATE assistants SET owner_user_id = $1 WHERE id = $2")
        .bind(outsider.id)
        .bind(source)
        .execute(&pool)
        .await
        .unwrap();
    // A fresh router ensures authorization data reflects the ownership change.
    let mut config = hermetic_app_config(None, None);
    config.assistants.enabled = true;
    config.assistants.usage_view_enabled = true;
    let state = test_app_state(config, pool.clone()).await;
    let server = TestServer::new(
        router(state.clone())
            .split_for_parts()
            .0
            .with_state(state)
            .into_make_service(),
    )
    .unwrap();
    server
        .get(&url)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .assert_status_forbidden();
    for (role, expected) in [
        ("viewer", http::StatusCode::FORBIDDEN),
        ("editor", http::StatusCode::OK),
    ] {
        sqlx::query("DELETE FROM share_grants WHERE resource_id = $1")
            .bind(source.to_string())
            .execute(&pool)
            .await
            .unwrap();
        sqlx::query("INSERT INTO share_grants (resource_type, resource_id, subject_type, subject_id_type, subject_id, role) VALUES ('assistant', $1, 'user', 'id', $2, $3)").bind(source.to_string()).bind(user.id.to_string()).bind(role).execute(&pool).await.unwrap();
        let mut config = hermetic_app_config(None, None);
        config.assistants.enabled = true;
        config.assistants.usage_view_enabled = true;
        let state = test_app_state(config, pool.clone()).await;
        let server = TestServer::new(
            router(state.clone())
                .split_for_parts()
                .0
                .with_state(state)
                .into_make_service(),
        )
        .unwrap();
        server
            .get(&url)
            .with_bearer_token(TEST_JWT_TOKEN)
            .await
            .assert_status(expected);
    }
    let state = test_app_state(hermetic_app_config(None, None), pool).await;
    let server = TestServer::new(
        router(state.clone())
            .split_for_parts()
            .0
            .with_state(state)
            .into_make_service(),
    )
    .unwrap();
    server
        .get(&url)
        .with_bearer_token(TEST_JWT_TOKEN)
        .await
        .assert_status_not_found();
}

/// Directory grants must agree between shared-list permissions and updates.
/// # Test Categories
/// - `uses-db`
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn test_organization_user_editor_list_and_update(pool: Pool<Postgres>) {
    let state = test_app_state(hermetic_app_config(None, None), pool.clone()).await;
    let owner = erato::models::user::get_or_create_user(
        &state.db,
        TEST_USER_ISSUER,
        "assistant-owner",
        None,
    )
    .await
    .unwrap();
    let user = erato::models::user::get_or_create_user(
        &state.db,
        TEST_USER_ISSUER,
        TEST_USER_SUBJECT,
        None,
    )
    .await
    .unwrap();
    let token = JwtTokenBuilder::new()
        .organization_user_id("directory-user")
        .build();
    let internal_user_id = user.id.to_string();
    for (id_type, grant_id, role, enabled, visible, editable) in [
        (
            "organization_user_id",
            "directory-user",
            "editor",
            true,
            true,
            true,
        ),
        (
            "organization_user_id",
            "directory-user",
            "viewer",
            true,
            true,
            false,
        ),
        (
            "organization_user_id",
            "unrelated",
            "editor",
            true,
            false,
            false,
        ),
        (
            "organization_user_id",
            internal_user_id.as_str(),
            "editor",
            true,
            false,
            false,
        ),
        ("id", "directory-user", "editor", true, false, false),
        ("id", internal_user_id.as_str(), "editor", true, true, true),
        (
            "organization_user_id",
            "directory-user",
            "editor",
            false,
            true,
            false,
        ),
    ] {
        let assistant: sqlx::types::Uuid = sqlx::query_scalar("INSERT INTO assistants (owner_user_id, name, prompt) VALUES ($1, 'Original', 'Original prompt') RETURNING id")
            .bind(owner.id).fetch_one(&pool).await.unwrap();
        sqlx::query("INSERT INTO share_grants (resource_type, resource_id, subject_type, subject_id_type, subject_id, role) VALUES ('assistant', $1, 'user', $2, $3, $4)")
            .bind(assistant.to_string()).bind(id_type).bind(grant_id).bind(role).execute(&pool).await.unwrap();
        let mut config = hermetic_app_config(None, None);
        config.assistants.enabled = true;
        config.assistants.enable_edit_sharing = enabled;
        let state = test_app_state(config, pool.clone()).await;
        let server = TestServer::new(
            router(state.clone())
                .split_for_parts()
                .0
                .with_state(state)
                .into_make_service(),
        )
        .unwrap();
        let response = server
            .get("/api/v1beta/assistants?sharing_relation=shared_with_user")
            .with_bearer_token(&token)
            .await;
        response.assert_status_ok();
        let body: Value = response.json();
        let entry = body
            .as_array()
            .unwrap()
            .iter()
            .find(|entry| entry["id"] == assistant.to_string());
        assert_eq!(
            entry.is_some(),
            visible,
            "{id_type}/{grant_id}/{role}/{enabled}"
        );
        if let Some(entry) = entry {
            assert_eq!(entry["can_edit"], editable);
        }
        let response = server
            .put(&format!("/api/v1beta/assistants/{assistant}"))
            .with_bearer_token(&token)
            .json(&json!({"name": "Updated"}))
            .await;
        response.assert_status(if editable {
            http::StatusCode::OK
        } else {
            http::StatusCode::NOT_FOUND
        });
        let name: String = sqlx::query_scalar("SELECT name FROM assistants WHERE id = $1")
            .bind(assistant)
            .fetch_one(&pool)
            .await
            .unwrap();
        assert_eq!(name, if editable { "Updated" } else { "Original" });
    }
}
