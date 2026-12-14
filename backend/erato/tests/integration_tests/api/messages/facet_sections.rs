//! Conditional sections of an action facet's template and of its client
//! tools, decided per request by the arguments the pane sends, and action
//! facet arguments the facet does not allow ignored rather than refused.
use super::*;

const TEMPLATE: &str = "Edit the deck.{{#language}} Name the language of every text.{{/language}} \
    Selection: {{selection}}";
const DESCRIPTION: &str = "Edit a text.{{#language}} Pass the text's language.{{/language}}";
const PARAMETERS: &str = r#"{"type":"object","properties":{{{#language}}"language":{"type":"string"},{{/language}}"text":{"type":"string"}},"required":[{{#language}}"language",{{/language}}"text"]}"#;

/// The offered `edit_text` tool and the request's text, per model request.
fn offers(bodies: &[String]) -> Vec<(Value, String)> {
    bodies
        .iter()
        .filter_map(|body| {
            let parsed: Value = serde_json::from_str(body).expect("recorded body is JSON");
            let tool = parsed["tools"]
                .as_array()?
                .iter()
                .find(|tool| tool["function"]["name"] == "edit_text")?
                .clone();
            Some((tool, body.clone()))
        })
        .collect()
}

/// # Test Categories
/// - `uses-db`
/// - `auth-required`
/// - `sse-streaming`
/// - `uses-mocked-llm`
#[sqlx::test(migrator = "crate::MIGRATOR")]
async fn sections_follow_the_pane_and_unknown_facet_args_are_ignored(pool: Pool<Postgres>) {
    let recorder = RequestBodyRecorder::new();
    let mut mocks = MockSet::new();
    let captured = recorder.clone();
    mocks.mock(move |when, then| {
        when.post().path("/v1/chat/completions").matcher(captured);
        mock_llm_sse_response(then, build_openai_text_streaming_response(&["DONE"]));
    });
    let (mut config, _llm) = setup_mock_llm_server_with_mocks(mocks).await;
    config.action_facets.facets.insert(
        "deck".into(),
        ActionFacetConfig {
            display_name: "Deck".into(),
            template: TEMPLATE.into(),
            allowed_args: vec!["selection".into(), "pane_features".into()],
            tool_call_allowlist: vec!["deck/*".into()],
            ..Default::default()
        },
    );
    config.client_tools.tools.insert(
        "edit_text".into(),
        ClientToolConfig {
            name: "edit_text".into(),
            namespace: Some("deck".into()),
            description: DESCRIPTION.into(),
            parameters: PARAMETERS.into(),
            ..Default::default()
        },
    );
    let state = test_app_state(config, pool).await;
    get_or_create_user(&state.db, TEST_USER_ISSUER, TEST_USER_SUBJECT, None)
        .await
        .unwrap();
    let server = app_server(state);
    for args in [
        // A pane that declares nothing: today's package.
        json!({"selection": "S-OLD"}),
        json!({"selection": "S-NEW", "pane_features": "language, chart_old"}),
        // A pane whose cached allowed_args list an argument the facet no
        // longer allows: ignored, and its value decides and renders nothing.
        json!({"selection": "S-STALE", "language": "de", "rogue": "{{#language}}ROGUE{{/language}}"}),
    ] {
        server
            .post("/api/v1beta/me/messages/submitstream")
            .with_bearer_token(TEST_JWT_TOKEN)
            .json(&json!({
                "user_message": "Edit it",
                "action_facet": {"id": "deck", "args": args},
            }))
            .await
            .assert_status_ok();
    }

    let offers = offers(&recorder.bodies());
    assert_eq!(offers.len(), 3, "one model request per submit");
    let old_schema = json!({
        "type": "object",
        "properties": {"text": {"type": "string"}},
        "required": ["text"],
    });
    for (index, selection) in [(0, "S-OLD"), (2, "S-STALE")] {
        let (tool, body) = &offers[index];
        assert_eq!(tool["function"]["description"], "Edit a text.");
        assert_eq!(tool["function"]["parameters"], old_schema);
        assert!(
            body.contains(&format!("Edit the deck. Selection: {selection}")),
            "{body}"
        );
        assert!(!body.contains("Name the language"), "{body}");
        assert!(!body.contains("ROGUE"), "{body}");
        assert!(!body.contains("{{"), "no tag reaches the model: {body}");
    }
    let (tool, body) = &offers[1];
    assert_eq!(
        tool["function"]["description"],
        "Edit a text. Pass the text's language."
    );
    assert_eq!(
        tool["function"]["parameters"],
        json!({
            "type": "object",
            "properties": {"language": {"type": "string"}, "text": {"type": "string"}},
            "required": ["language", "text"],
        })
    );
    assert!(
        body.contains("Edit the deck. Name the language of every text. Selection: S-NEW"),
        "{body}"
    );
}
