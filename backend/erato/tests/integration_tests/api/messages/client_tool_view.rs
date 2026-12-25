//! A client tool's page data reaches the page with its call and the result's
//! view part is stored with the call; neither reaches the model.
use super::*;
use erato::services::background_tasks::StreamingEvent;
use std::time::Duration;

const TOOL: &str = "plan_route";
const CALL: &str = "call_plan_route";

struct Setup {
    server: TestServer,
    state: erato::state::AppState,
    chat_id: Uuid,
    recorder: RequestBodyRecorder,
}

async fn setup(pool: Pool<Postgres>) -> Setup {
    let recorder = RequestBodyRecorder::new();
    let mut mocks = MockSet::new();
    let capture = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[TOOL], &[CALL]))
            .matcher(capture);
        mock_llm_sse_response(
            then,
            build_openai_tool_calls_streaming_response(&[(CALL, TOOL, json!({}))]),
        );
    });
    let capture = recorder.clone();
    mocks.mock(move |when, then| {
        when.post()
            .path("/v1/chat/completions")
            .matcher(BodyContainsMatcher::new(&[CALL], &[]))
            .matcher(capture);
        mock_llm_sse_response(
            then,
            build_openai_text_streaming_response(&["ROUTE-ANSWER"]),
        );
    });
    let (mut config, _llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.client_tools.tools.insert(
        TOOL.into(),
        ClientToolConfig {
            name: TOOL.into(),
            namespace: Some("maps".into()),
            description: "Read-only test tool".into(),
            parameters: r#"{"type":"object","properties":{}}"#.into(),
            timeout_ms: Some(10_000),
            page_data: Some(r#"{"closures":[{"name":"SYNTHETIC-PAGE-DATA"}]}"#.into()),
            ..Default::default()
        },
    );
    config.facets.tool_call_allowlist = vec!["maps/*".into()];
    let state = test_app_state(config, pool).await;
    let chat_id = seed_origin_chat(&state.db).await;
    let server = app_server(state.clone());
    Setup {
        server,
        state,
        chat_id,
        recorder,
    }
}

/// Answers the one call with `view` beside its result once it is dispatched,
/// and returns the page data its event carried.
async fn answer_with_view(setup: &Setup, view: Value) -> Option<Value> {
    loop {
        if let Some(task) = setup.state.background_tasks.get_task(&setup.chat_id).await {
            for event in task.get_event_history().await {
                if let StreamingEvent::ClientToolCall {
                    message_id,
                    tool_call_id,
                    page_data,
                    ..
                } = event
                {
                    let response = setup
                        .server
                        .post("/api/v1beta/me/messages/clienttoolresult")
                        .with_bearer_token(TEST_JWT_TOKEN)
                        .json(&json!({
                            "chat_id": setup.chat_id,
                            "message_id": message_id,
                            "tool_call_id": tool_call_id,
                            "result": { "minutes": 42 },
                            "view": view,
                        }))
                        .await;
                    response.assert_status_ok();
                    assert_eq!(response.json::<Value>()["delivered"], true);
                    return page_data;
                }
            }
        }
        tokio::time::sleep(Duration::from_millis(5)).await;
    }
}

async fn run(setup: &Setup, view: Value) -> (axum_test::TestResponse, Option<Value>) {
    tokio::time::timeout(Duration::from_secs(30), async {
        tokio::join!(
            setup
                .server
                .post("/api/v1beta/me/messages/submitstream")
                .with_bearer_token(TEST_JWT_TOKEN)
                .json(&json!({ "existing_chat_id": setup.chat_id, "user_message": "plan" })),
            answer_with_view(setup, view)
        )
    })
    .await
    .expect("the turn did not finish")
}

fn stored_tool_part(response: &axum_test::TestResponse) -> Value {
    parse_sse_events(response)
        .into_iter()
        .filter_map(|event| serde_json::from_str::<Value>(&event.data).ok())
        .find(|event| event["message_type"] == "assistant_message_completed")
        .expect("completed event")["content"]
        .as_array()
        .unwrap()
        .iter()
        .find(|part| part["content_type"] == "tool_use")
        .expect("tool part")
        .clone()
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn the_view_is_kept_for_the_page_and_page_data_rides_with_the_call(pool: Pool<Postgres>) {
    let setup = setup(pool).await;
    let view = json!({ "line": "SYNTHETIC-VIEW-LINE", "pins": [[47.1, 11.2]] });
    let (response, page_data) = run(&setup, view.clone()).await;
    response.assert_status_ok();
    assert_eq!(
        page_data,
        Some(json!({ "closures": [{ "name": "SYNTHETIC-PAGE-DATA" }] }))
    );
    let sse_call = parse_sse_events(&response)
        .into_iter()
        .filter_map(|event| serde_json::from_str::<Value>(&event.data).ok())
        .find(|event| event["message_type"] == "client_tool_call")
        .expect("client_tool_call event");
    assert_eq!(
        sse_call["page_data"]["closures"][0]["name"],
        "SYNTHETIC-PAGE-DATA"
    );

    let part = stored_tool_part(&response);
    assert_eq!(part["output"]["result"], json!({ "minutes": 42 }));
    assert_eq!(part["result_details"]["view_output"], view);

    let bodies = setup.recorder.bodies();
    assert!(
        bodies
            .iter()
            .any(|body| body.contains(CALL) && body.contains("minutes"))
    );
    for body in bodies {
        assert!(!body.contains("SYNTHETIC-VIEW-LINE"), "{body}");
        assert!(!body.contains("SYNTHETIC-PAGE-DATA"), "{body}");
    }
}

#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn a_view_too_large_to_keep_leaves_the_result_alone(pool: Pool<Postgres>) {
    let setup = setup(pool).await;
    let view = json!({ "line": "x".repeat(64 * 1024) });
    let (response, _) = run(&setup, view).await;
    response.assert_status_ok();
    let part = stored_tool_part(&response);
    assert_eq!(part["status"], "success");
    assert_eq!(part["output"]["result"], json!({ "minutes": 42 }));
    assert!(
        part.get("result_details").is_none_or(Value::is_null),
        "{part}"
    );
}
