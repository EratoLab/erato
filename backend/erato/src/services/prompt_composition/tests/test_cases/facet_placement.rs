use super::*;
use crate::config::{ActionFacetConfig, AppConfig, TurnInstructionKind};
use crate::models::message::BuiltinTurnInstruction;
use crate::server::api::v1beta::file_resolution::resolve_directive_markers_with_config;
use crate::services::prompt_composition::{
    AbstractChatSequence, TurnInstruction, turn_instructions_for_turn,
};
use erato_config::reply_speech::ReplySpeechWording;

fn config() -> AppConfig {
    let mut config = AppConfig::default();
    config.facets.facet_prompt_template = Some(PromptSourceSpecification::Static {
        content: "Enable {{facet_display_name}}".into(),
    });
    for id in ["alpha", "zeta", "hidden"] {
        config.facets.facets.insert(
            id.into(),
            FacetConfig {
                display_name: id.into(),
                additional_system_prompt: Some(PromptSourceSpecification::Static {
                    content: format!("{id} instructions"),
                }),
                hidden: id == "hidden",
                ..Default::default()
            },
        );
    }
    config.action_facets.facets.insert(
        "action".into(),
        ActionFacetConfig {
            display_name: "Action".into(),
            template: "Current action {{value}}".into(),
            allowed_args: vec!["value".into()],
            ..Default::default()
        },
    );
    config
}

async fn compose(
    repo: &MockMessageRepository,
    tip: Uuid,
    selected: &[&str],
    action: Option<&str>,
) -> (AbstractChatSequence, GenerationInputMessages) {
    compose_with_files(repo, tip, selected, action, &[]).await
}

async fn compose_with_files(
    repo: &MockMessageRepository,
    tip: Uuid,
    selected: &[&str],
    action: Option<&str>,
    files: &[Uuid],
) -> (AbstractChatSequence, GenerationInputMessages) {
    compose_turn(repo, tip, selected, action, files, &[]).await
}

async fn compose_turn(
    repo: &MockMessageRepository,
    tip: Uuid,
    selected: &[&str],
    action: Option<&str>,
    files: &[Uuid],
    turn_instructions: &[TurnInstruction],
) -> (AbstractChatSequence, GenerationInputMessages) {
    let config = config();
    let action = action.map(|value| ActionFacetUserInput {
        id: "action".into(),
        args: HashMap::from([("value".into(), value.into())]),
    });
    let sequence = build_abstract_sequence_with_facet_tool_expansions(
        repo,
        &MockPromptProvider::new()
            .with_system_prompt("base")
            .with_assistant("Assistant", "persona", vec![]),
        &create_test_chat(),
        &tip,
        files.to_vec(),
        &create_test_chat_provider_config(),
        &config.facets,
        &selected
            .iter()
            .map(|id| (*id).to_string())
            .collect::<Vec<_>>(),
        None,
        None,
        None,
        None,
        None,
        None,
        action.as_ref(),
        &config.action_facets.facets,
        None,
        &turn_instructions.iter().cloned().collect(),
    )
    .await
    .unwrap();
    let mut resolver = MockFileResolver::new();
    for file in files {
        resolver.add_file(*file, "attachment.txt", "current attachment");
    }
    let (_, messages) = resolve_sequence(sequence.clone(), repo, &resolver)
        .await
        .unwrap();
    (sequence, messages)
}

fn labels(messages: &GenerationInputMessages) -> Vec<String> {
    messages
        .messages
        .iter()
        .map(|m| match &m.content {
            ContentPart::ActionFacetMarker(marker) => format!("action:{}", marker.args["value"]),
            ContentPart::TurnInstructionMarker(marker) => {
                format!("turn:{}", serde_json::to_value(&marker.kind).unwrap())
            }
            _ => m.full_text(),
        })
        .collect()
}

fn reminder(text: &str) -> String {
    format!("<system-reminder>\n{text}\n</system-reminder>")
}

fn baseline() -> Vec<String> {
    ["base", "persona", "hidden instructions"]
        .map(str::to_string)
        .to_vec()
}

#[tokio::test]
async fn normal_and_action_facets_follow_history_in_deterministic_order() {
    for (selected, action) in [
        (vec!["alpha"], None),
        (vec![], Some("now")),
        (vec!["zeta", "alpha"], Some("now")),
    ] {
        let mut repo = MockMessageRepository::new();
        let u1 = Uuid::new_v4();
        repo.add_message(u1, None, MessageRole::User, "U1");
        let (_, first) = compose(&repo, u1, &[], None).await;
        assert_eq!(labels(&first), [baseline(), vec!["U1".into()]].concat());
        let r1 = Uuid::new_v4();
        repo.add_message(r1, Some(u1), MessageRole::Assistant, "R1");
        repo.update_generation_input_messages(r1, &first);
        let u2 = Uuid::new_v4();
        repo.add_message(u2, Some(r1), MessageRole::User, "U2");
        let (sequence, second) = compose(&repo, u2, &selected, action).await;
        let mut expected = [baseline(), vec!["U1".into(), "R1".into()]].concat();
        let mut sorted = selected.clone();
        sorted.sort();
        for id in sorted {
            expected.extend([
                reminder(&format!("Enable {id}")),
                reminder(&format!("{id} instructions")),
            ]);
        }
        if action.is_some() {
            expected.push("action:now".into());
        }
        expected.push("U2".into());
        assert_eq!(labels(&second), expected);
        let history = sequence
            .parts
            .iter()
            .position(|p| matches!(p, AbstractChatSequencePart::PreviousAssistantMessage { .. }))
            .unwrap();
        let current = sequence
            .parts
            .iter()
            .position(|p| matches!(p, AbstractChatSequencePart::CurrentUserContent { .. }))
            .unwrap();
        for (index, part) in sequence.parts.iter().enumerate() {
            if matches!(
                part,
                AbstractChatSequencePart::FacetPromptTemplate { .. }
                    | AbstractChatSequencePart::NormalFacetAdditionalPrompt { .. }
                    | AbstractChatSequencePart::ActionFacetPrompt { .. }
            ) {
                assert!(index > history && index < current);
            }
        }
        assert!(
            second
                .messages
                .iter()
                .skip(3)
                .all(|m| m.role != MessageRole::System)
        );
    }
}

#[tokio::test]
async fn first_turn_directives_and_later_replay_keep_one_hidden_baseline() {
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let (_, first) = compose(&repo, u1, &["alpha"], Some("first")).await;
    let expected = [
        baseline(),
        vec![
            reminder("Enable alpha"),
            reminder("alpha instructions"),
            "action:first".into(),
            "U1".into(),
        ],
    ]
    .concat();
    assert_eq!(labels(&first), expected);
    let r1 = Uuid::new_v4();
    repo.add_message(r1, Some(u1), MessageRole::Assistant, "R1");
    repo.update_generation_input_messages(r1, &first);
    repo.set_generation_parameters(r1, serde_json::json!({"selected_facets": {"alpha": true}}));
    let u2 = Uuid::new_v4();
    repo.add_message(u2, Some(r1), MessageRole::User, "U2");
    let (_, second) = compose(&repo, u2, &["alpha"], None).await;
    assert_eq!(
        labels(&second),
        [
            baseline(),
            vec![
                reminder("Enable alpha"),
                reminder("alpha instructions"),
                "U1".into(),
                "R1".into(),
                "U2".into()
            ]
        ]
        .concat()
    );
}

#[tokio::test]
async fn branch_edit_and_regeneration_use_selected_ancestry_and_turn_context() {
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let (_, first) = compose(&repo, u1, &[], None).await;
    let r1 = Uuid::new_v4();
    repo.add_message(r1, Some(u1), MessageRole::Assistant, "R1");
    repo.update_generation_input_messages(r1, &first);
    let u2 = Uuid::new_v4();
    repo.add_message(u2, Some(r1), MessageRole::User, "original U2");
    let (_, original) = compose(&repo, u2, &["zeta"], Some("original")).await;
    let r2 = Uuid::new_v4();
    repo.add_message(r2, Some(u2), MessageRole::Assistant, "descendant R2");
    repo.update_generation_input_messages(r2, &original);
    repo.set_generation_parameters(r2, serde_json::json!({"selected_facets": {"alpha": true}}));
    for (tip, text) in [
        (Uuid::new_v4(), "branch U2"),
        (Uuid::new_v4(), "edited U2"),
        (u2, "original U2"),
    ] {
        if tip != u2 {
            repo.add_message(tip, Some(r1), MessageRole::User, text);
        }
        let (_, result) = compose(&repo, tip, &["alpha"], Some("chosen")).await;
        assert_eq!(
            labels(&result),
            [
                baseline(),
                vec![
                    "U1".into(),
                    "R1".into(),
                    reminder("Enable alpha"),
                    reminder("alpha instructions"),
                    "action:chosen".into(),
                    text.into()
                ]
            ]
            .concat()
        );
    }
}

#[tokio::test]
async fn legacy_snapshot_can_continue_and_round_trip_without_migration() {
    let mut repo = MockMessageRepository::new();
    let r2 = Uuid::new_v4();
    repo.add_message(r2, None, MessageRole::Assistant, "R2");
    // Literal pre-refactor DB JSON, including old prefix placement, persisted
    // rendered normal facets, a legacy System action and a User action marker.
    repo.messages
        .get_mut(&r2)
        .unwrap()
        .generation_input_messages =
        Some(serde_json::from_str(include_str!("fixtures/pre_tip_facet_history.json")).unwrap());
    let u3 = Uuid::new_v4();
    repo.add_message(u3, Some(r2), MessageRole::User, "U3");
    let (_, result) = compose(&repo, u3, &["alpha"], Some("new")).await;
    let expected = vec![
        "base".into(),
        "persona".into(),
        "hidden instructions".into(),
        "old facet template".into(),
        "old facet instructions".into(),
        "U1".into(),
        "R1".into(),
        "U2".into(),
        "R2".into(),
        reminder("Enable alpha"),
        reminder("alpha instructions"),
        "action:new".into(),
        "U3".into(),
    ];
    assert_eq!(labels(&result), expected);
    let json = serde_json::to_value(&result).unwrap();
    let reloaded = GenerationInputMessages::validate(&json).unwrap();
    assert_eq!(labels(&reloaded), expected);
    let r3 = Uuid::new_v4();
    repo.add_message(r3, Some(u3), MessageRole::Assistant, "R3");
    repo.update_generation_input_messages(r3, &reloaded);
    repo.set_generation_parameters(r3, serde_json::json!({"selected_facets": {"alpha": true}}));
    let u4 = Uuid::new_v4();
    repo.add_message(u4, Some(r3), MessageRole::User, "U4");
    let (_, continued) = compose(&repo, u4, &["alpha"], None).await;
    let mut expected = expected;
    expected.retain(|text| text != "action:new");
    expected.extend(["R3".into(), "U4".into()]);
    assert_eq!(labels(&continued), expected);
}

/// Capture the real adapter HTTP body, rather than using our OpenAI-shaped
/// normalization helper (which does not exercise provider-specific hoisting).
pub(super) async fn provider_body(
    kind: genai::adapter::AdapterKind,
    request: genai::chat::ChatRequest,
) -> JsonValue {
    use axum::{Json, Router, http::StatusCode};
    use genai::resolver::{AuthData, Endpoint};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let endpoint = format!("http://{}/", listener.local_addr().unwrap());
    let (tx, mut rx) = tokio::sync::mpsc::channel(1);
    let app = Router::new().fallback(move |Json(body): Json<JsonValue>| {
        let tx = tx.clone();
        async move {
            tx.send(body).await.unwrap();
            // No model inference needed: the contract is the outbound payload.
            (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "capture complete"})),
            )
        }
    });
    let server = tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });
    let model = match kind {
        genai::adapter::AdapterKind::Anthropic => "claude-sonnet-4-5",
        genai::adapter::AdapterKind::Gemini => "gemini-2.5-pro",
        _ => "gpt-4.1",
    };
    let target = genai::ServiceTarget {
        endpoint: Endpoint::from_owned(endpoint),
        auth: AuthData::from_single("test-key"),
        model: genai::ModelIden::new(kind, model),
    };
    let result = tokio::time::timeout(
        std::time::Duration::from_secs(10),
        genai::Client::new()
            .unwrap()
            .exec_chat(target, request, None),
    )
    .await
    .unwrap();
    let body = tokio::time::timeout(std::time::Duration::from_secs(1), rx.recv())
        .await
        .unwrap_or_else(|_| panic!("no outbound request for {kind:?}: {result:?}"))
        .unwrap();
    server.abort();
    body
}

fn assert_wire_order(body: &JsonValue, expected: &[&str]) {
    let messages = body
        .get("messages")
        .or_else(|| body.get("input"))
        .or_else(|| body.get("contents"))
        .unwrap();
    let text = serde_json::to_string(messages).unwrap();
    let mut rest = text.as_str();
    for needle in expected {
        let offset = rest
            .find(needle)
            .unwrap_or_else(|| panic!("Missing/out-of-order {needle:?} in {body}"));
        rest = &rest[offset + needle.len()..];
    }
    for key in [
        "system",
        "systemInstruction",
        "system_instruction",
        "instructions",
    ] {
        if let Some(system) = body.get(key) {
            let system = system.to_string();
            assert!(
                !system.contains("Enable alpha")
                    && !system.contains("alpha instructions")
                    && !system.contains("Current action"),
                "directive hoisted: {body}"
            );
        }
    }
}

#[tokio::test]
async fn provider_serialization_keeps_tip_directives_before_user_and_tool_continuation() {
    use genai::adapter::AdapterKind;
    use genai::chat::{
        ChatMessage, ContentPart as ProviderPart, MessageContent, ToolCall, ToolResponse,
    };
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let (_, first) = compose(&repo, u1, &[], None).await;
    let r1 = Uuid::new_v4();
    repo.add_message(r1, Some(u1), MessageRole::Assistant, "R1");
    repo.update_generation_input_messages(r1, &first);
    let u2 = Uuid::new_v4();
    repo.add_message(u2, Some(r1), MessageRole::User, "U2");
    let (_, messages) = compose(&repo, u2, &["alpha"], Some("wire")).await;
    let request = resolve_directive_markers_with_config(&config(), messages).into_chat_request();
    let expected = [
        "U1",
        "R1",
        "Enable alpha",
        "alpha instructions",
        "Current action wire",
        "U2",
    ];
    for kind in [
        AdapterKind::OpenAI,
        AdapterKind::OpenAIResp,
        AdapterKind::Gemini,
        AdapterKind::Anthropic,
        AdapterKind::Ollama,
    ] {
        let body = provider_body(kind, request.clone()).await;
        assert_wire_order(&body, &expected);
        // Mimic the same in-flight turn's signed thinking + tool round-trip.
        // Composition does not run again during continuation; its prefix stays
        // ahead of the newly appended assistant/tool content.
        let mut continuation = request.clone();
        let thinking = if kind == AdapterKind::OpenAIResp {
            ProviderPart::ReasoningItem(genai::chat::ReasoningItem::from_encrypted_content(
                "encrypted-tip-thinking",
            ))
        } else {
            ProviderPart::ReasoningContent("continuation thinking".into())
        };
        continuation
            .messages
            .push(ChatMessage::assistant(MessageContent::from_parts(vec![
                thinking,
                ProviderPart::ThoughtSignature("test-signature".into()),
                ProviderPart::ToolCall(ToolCall {
                    call_id: "call-tip".into(),
                    fn_name: "lookup".into(),
                    fn_arguments: serde_json::json!({}),
                    thought_signatures: None,
                }),
            ])));
        continuation.messages.push(ChatMessage::from(ToolResponse {
            call_id: "call-tip".into(),
            fn_name: Some("lookup".into()),
            content: "tool continuation result".into(),
        }));
        let body = provider_body(kind, continuation).await;
        assert_wire_order(
            &body,
            &[expected.as_slice(), &["lookup", "tool continuation result"]].concat(),
        );
        if kind == AdapterKind::OpenAIResp {
            assert_wire_order(
                &body,
                &[
                    expected.as_slice(),
                    &[
                        "encrypted-tip-thinking",
                        "lookup",
                        "tool continuation result",
                    ],
                ]
                .concat(),
            );
        }
        if kind == AdapterKind::Anthropic {
            let text = body.to_string();
            assert!(text.contains("continuation thinking") && text.contains("test-signature"));
        }
    }
}

#[tokio::test]
async fn current_attachments_follow_tip_directives_and_user_text() {
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let (_, first) = compose(&repo, u1, &[], None).await;
    let r1 = Uuid::new_v4();
    repo.add_message(r1, Some(u1), MessageRole::Assistant, "R1");
    repo.update_generation_input_messages(r1, &first);
    let u2 = Uuid::new_v4();
    repo.add_message(u2, Some(r1), MessageRole::User, "U2");
    let file = Uuid::new_v4();
    let (sequence, messages) =
        compose_with_files(&repo, u2, &["alpha"], Some("attached"), &[file]).await;
    assert!(
        matches!(sequence.parts.last(), Some(AbstractChatSequencePart::UserFile { file_id }) if *file_id == file)
    );
    assert_eq!(
        labels(&messages),
        [
            baseline(),
            vec![
                "U1".into(),
                "R1".into(),
                reminder("Enable alpha"),
                reminder("alpha instructions"),
                "action:attached".into(),
                "U2".into(),
                "".into()
            ]
        ]
        .concat()
    );
    assert!(
        matches!(&messages.messages.last().unwrap().content, ContentPart::TextFilePointer(pointer) if pointer.file_upload_id == file)
    );
}

#[tokio::test]
async fn baseline_survives_successive_facet_activations_and_persisted_replay() {
    // Exercise both prompt arms independently as well as their combination.
    for (template, additional) in [(true, true), (true, false), (false, true)] {
        let mut config = config();
        for id in ["alpha", "zeta"] {
            let facet = config.facets.facets.get_mut(id).unwrap();
            facet.disable_facet_prompt_template = !template;
            if !additional {
                facet.additional_system_prompt = None;
            }
        }
        let provider = MockPromptProvider::new()
            .with_system_prompt("base")
            .with_assistant("Assistant", "persona", vec![]);
        let mut repo = MockMessageRepository::new();
        let mut previous = None;
        let mut expected = baseline();
        for (turn, selected) in [vec![], vec!["alpha"], vec!["zeta"], vec!["zeta"]]
            .into_iter()
            .enumerate()
        {
            let user = Uuid::new_v4();
            let user_text = format!("U{}", turn + 1);
            repo.add_message(user, previous, MessageRole::User, &user_text);
            let sequence = build_abstract_sequence(
                &repo,
                &provider,
                &create_test_chat(),
                &user,
                vec![],
                &create_test_chat_provider_config(),
                &config.facets,
                &selected
                    .iter()
                    .map(|id| (*id).to_string())
                    .collect::<Vec<_>>(),
                None,
            )
            .await
            .unwrap();
            let (_, snapshot) = resolve_sequence(sequence, &repo, &MockFileResolver::new())
                .await
                .unwrap();
            if turn == 1 || turn == 2 {
                let id = selected[0];
                if template {
                    expected.push(reminder(&format!("Enable {id}")));
                }
                if additional {
                    expected.push(reminder(&format!("{id} instructions")));
                }
            }
            expected.push(user_text);
            assert_eq!(labels(&snapshot), expected);
            assert!(
                snapshot.messages[..3]
                    .iter()
                    .all(|m| m.role == MessageRole::System)
            );
            assert!(
                snapshot.messages[3..]
                    .iter()
                    .all(|m| m.role != MessageRole::System)
            );
            let reply = Uuid::new_v4();
            let reply_text = format!("R{}", turn + 1);
            repo.add_message(reply, Some(user), MessageRole::Assistant, &reply_text);
            repo.update_generation_input_messages(reply, &snapshot);
            let selected = selected
                .into_iter()
                .map(|id| (id, true))
                .collect::<HashMap<_, _>>();
            repo.set_generation_parameters(reply, serde_json::json!({"selected_facets": selected}));
            expected.push(reply_text);
            previous = Some(reply);
        }
    }
}

#[tokio::test]
async fn context_rebase_replaces_baseline_including_hidden_only_head() {
    for hidden_only in [false, true] {
        let mut repo = MockMessageRepository::new();
        let user = Uuid::new_v4();
        repo.add_message(user, None, MessageRole::User, "U1");
        let (_, first) = compose(&repo, user, &["alpha"], Some("old")).await;
        let reply = Uuid::new_v4();
        repo.add_message(reply, Some(user), MessageRole::Assistant, "R1");
        repo.update_generation_input_messages(reply, &first);
        repo.set_generation_parameters(
            reply,
            serde_json::json!({"selected_facets": {"alpha": true}}),
        );
        let next_user = Uuid::new_v4();
        repo.add_message(next_user, Some(reply), MessageRole::User, "U2");
        let mut chat = create_delegated_test_chat(None, None, true);
        let mut configuration = crate::models::chat::parse_chat_configuration(&chat)
            .unwrap()
            .unwrap();
        configuration.provenance.as_mut().unwrap().rebase_cutoff =
            Some(repo.messages[&reply].created_at + chrono::Duration::seconds(1));
        chat.assistant_configuration = Some(configuration.to_json().unwrap());
        let mut config = config();
        config
            .facets
            .facets
            .get_mut("hidden")
            .unwrap()
            .additional_system_prompt = Some(PromptSourceSpecification::Static {
            content: "new hidden".into(),
        });
        let provider = if hidden_only {
            MockPromptProvider::new()
        } else {
            MockPromptProvider::new()
                .with_system_prompt("new base")
                .with_assistant("New assistant", "new persona", vec![])
        };
        let sequence = build_abstract_sequence(
            &repo,
            &provider,
            &chat,
            &next_user,
            vec![],
            &create_test_chat_provider_config(),
            &config.facets,
            &["zeta".into()],
            None,
        )
        .await
        .unwrap();
        let (_, snapshot) = resolve_sequence(sequence, &repo, &MockFileResolver::new())
            .await
            .unwrap();
        let head = if hidden_only {
            vec!["new hidden".to_string()]
        } else {
            vec!["new base".into(), "new persona".into(), "new hidden".into()]
        };
        assert_eq!(
            labels(&snapshot),
            [
                head,
                vec![
                    reminder("Enable alpha"),
                    reminder("alpha instructions"),
                    "U1".into(),
                    "R1".into(),
                    reminder("Enable zeta"),
                    reminder("zeta instructions"),
                    "U2".into(),
                ]
            ]
            .concat()
        );
    }
}

const SPOKEN: &str = "turn:\"spoken_reply\"";
const PROTOCOL: &str = "turn:\"spoken_and_written\"";

#[tokio::test]
async fn turn_instruction_is_last_before_the_user_message_and_never_replays() {
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let spoken = [
        TurnInstruction::Builtin(BuiltinTurnInstruction::SpokenAndWritten),
        TurnInstruction::Configured(TurnInstructionKind::SpokenReply),
    ];
    let (_, first) = compose_turn(&repo, u1, &["alpha"], Some("first"), &[], &spoken).await;
    assert_eq!(
        labels(&first),
        [
            baseline(),
            vec![
                reminder("Enable alpha"),
                reminder("alpha instructions"),
                "action:first".into(),
                SPOKEN.into(),
                PROTOCOL.into(),
                "U1".into(),
            ],
        ]
        .concat()
    );
    let marker = first
        .messages
        .iter()
        .find(|m| matches!(m.content, ContentPart::TurnInstructionMarker(_)))
        .unwrap();
    assert_eq!(marker.role, MessageRole::User);
    let reloaded =
        GenerationInputMessages::validate(&serde_json::to_value(&first).unwrap()).unwrap();
    assert_eq!(labels(&reloaded), labels(&first));

    let r1 = Uuid::new_v4();
    repo.add_message(r1, Some(u1), MessageRole::Assistant, "R1");
    repo.update_generation_input_messages(r1, &first);
    repo.set_generation_parameters(r1, serde_json::json!({"selected_facets": {"alpha": true}}));
    let u2 = Uuid::new_v4();
    repo.add_message(u2, Some(r1), MessageRole::User, "U2");
    let (_, typed) = compose(&repo, u2, &["alpha"], None).await;
    let history = [
        baseline(),
        vec![
            reminder("Enable alpha"),
            reminder("alpha instructions"),
            "U1".into(),
            "R1".into(),
        ],
    ]
    .concat();
    assert_eq!(
        labels(&typed),
        [history.clone(), vec!["U2".into()]].concat()
    );

    let (_, spoken_again) = compose_turn(&repo, u2, &["alpha"], None, &[], &spoken).await;
    assert_eq!(
        labels(&spoken_again),
        [history, vec![SPOKEN.into(), PROTOCOL.into(), "U2".into()]].concat()
    );
}

#[tokio::test]
async fn only_a_turn_that_asks_for_a_spoken_part_sees_what_was_said_before() {
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let r1 = Uuid::new_v4();
    repo.add_message_with_content(
        r1,
        Some(u1),
        MessageRole::Assistant,
        vec![
            ContentPart::Spoken(crate::models::message::ContentPartSpoken {
                text: "Kurz gesagt.".into(),
            }),
            ContentPart::Text(ContentPartText {
                text: "Die lange Fassung.".into(),
            }),
        ],
    );
    let u2 = Uuid::new_v4();
    repo.add_message(u2, Some(r1), MessageRole::User, "U2");

    let natural = [
        TurnInstruction::Builtin(BuiltinTurnInstruction::SpokenAndWritten),
        TurnInstruction::Configured(TurnInstructionKind::SpokenReply),
    ];
    let (_, spoken) = compose_turn(&repo, u2, &[], None, &[], &natural).await;
    assert!(
        labels(&spoken).contains(&"<spoken>Kurz gesagt.</spoken>\n\nDie lange Fassung.".into())
    );

    let precise = [TurnInstruction::Configured(
        TurnInstructionKind::SpokenReply,
    )];
    for instructions in [&precise[..], &[]] {
        let (_, other) = compose_turn(&repo, u2, &[], None, &[], instructions).await;
        let labels = labels(&other);
        assert!(labels.contains(&"Die lange Fassung.".into()));
        assert!(!labels.iter().any(|label| label.contains("Kurz gesagt")));
    }

    // A later turn reads the older reply from the spoken turn's saved prompt.
    let r2 = Uuid::new_v4();
    repo.add_message(r2, Some(u2), MessageRole::Assistant, "R2");
    repo.update_generation_input_messages(r2, &spoken);
    let u3 = Uuid::new_v4();
    repo.add_message(u3, Some(r2), MessageRole::User, "U3");
    let (_, spoken_later) = compose_turn(&repo, u3, &[], None, &[], &natural).await;
    assert!(
        labels(&spoken_later)
            .contains(&"<spoken>Kurz gesagt.</spoken>\n\nDie lange Fassung.".into())
    );
    for instructions in [&precise[..], &[]] {
        let (_, other) = compose_turn(&repo, u3, &[], None, &[], instructions).await;
        let labels = labels(&other);
        assert!(labels.contains(&"Die lange Fassung.".into()), "{labels:?}");
        assert!(labels.contains(&"R2".into()));
        assert!(!labels.iter().any(|label| label.contains("<spoken>")));
    }
}

#[test]
fn spoken_markup_is_taken_off_the_start_only() {
    use crate::services::speech::reply_split::without_spoken_markup;
    assert_eq!(
        without_spoken_markup("<spoken>Ja.</spoken>\n\nDer Termin ist am 3. März.").as_deref(),
        Some("Der Termin ist am 3. März.")
    );
    assert_eq!(
        without_spoken_markup("<spoken>Ich schaue nach.</spoken>"),
        None
    );
    assert_eq!(
        without_spoken_markup("Zitat: <spoken>bleibt</spoken>").as_deref(),
        Some("Zitat: <spoken>bleibt</spoken>")
    );
    assert_eq!(
        without_spoken_markup("<spoken>offen").as_deref(),
        Some("<spoken>offen")
    );
}

#[test]
fn outlook_draft_scheduling_guidance_reaches_custom_review_templates_only_when_supported() {
    let mut config = config();
    let review = "Current draft: {{full_body}}";
    let draft = "Hallo Anna, lass uns die Budgetplanung besprechen.";
    config.action_facets.facets.insert(
        "outlook_review_draft".into(),
        ActionFacetConfig {
            template: review.into(),
            allowed_args: vec!["full_body".into()],
            ..Default::default()
        },
    );
    config.action_facets.facets.insert(
        "outlook_schedule".into(),
        ActionFacetConfig {
            template: "Handle the slot selection.".into(),
            ..Default::default()
        },
    );

    let render = |config: &AppConfig, facet_id: &str| {
        let marker = crate::models::message::ContentPartActionFacetMarker {
            facet_id: facet_id.into(),
            args: HashMap::from([("full_body".into(), draft.into())]),
        };
        let messages = GenerationInputMessages {
            messages: vec![InputMessage {
                role: MessageRole::User,
                content: ContentPart::ActionFacetMarker(marker),
            }],
        };
        resolve_directive_markers_with_config(config, messages).messages[0].full_text()
    };

    let draft_only = format!("Current draft: {draft}");
    assert_eq!(
        render(&config, "outlook_review_draft"),
        reminder(&draft_only)
    );
    config
        .action_facets
        .facets
        .get_mut("outlook_schedule")
        .unwrap()
        .client_actions
        .push("outlook.create_appointment".into());
    let first = render(&config, "outlook_review_draft");
    for expected in [
        draft_only.as_str(),
        "fetch_availability",
        "numbered options",
        "prefilled appointment",
        "only if a tool reports a permission error",
    ] {
        assert!(first.contains(expected), "missing {expected} in {first}");
    }
    assert_eq!(
        render(&config, "outlook_schedule"),
        reminder("Handle the slot selection.")
    );
}

#[test]
fn turn_instruction_renders_its_configured_prompt_or_nothing() {
    let turn = |kind: serde_json::Value| GenerationInputMessages {
        messages: vec![
            serde_json::from_value(serde_json::json!({
                "role": "user",
                "content": { "content_type": "turn_instruction_marker", "kind": kind },
            }))
            .unwrap(),
            InputMessage {
                role: MessageRole::User,
                content: ContentPart::Text(ContentPartText { text: "U1".into() }),
            },
        ],
    };
    let spoken = || turn("spoken_reply".into());
    let mut config = config();
    for unset in [None, Some("  \n".to_string())] {
        config.turn_instructions.spoken_reply.prompt = unset;
        assert_eq!(
            labels(&resolve_directive_markers_with_config(&config, spoken())),
            ["U1"]
        );
    }
    config.turn_instructions.spoken_reply.prompt = Some("Answer as speech.\n".into());
    let resolved = resolve_directive_markers_with_config(&config, spoken());
    assert_eq!(
        labels(&resolved),
        [reminder("Answer as speech."), "U1".into()]
    );
    assert_eq!(resolved.messages[0].role, MessageRole::User);

    let resolved =
        resolve_directive_markers_with_config(&config, turn("spoken_and_written".into()));
    assert_eq!(
        labels(&resolved),
        [
            reminder(crate::services::speech::reply_split::SPOKEN_AND_WRITTEN_PROTOCOL),
            "U1".into()
        ]
    );
    config.turn_instructions.spoken_reply.prompt = None;
    let resolved =
        resolve_directive_markers_with_config(&config, turn("spoken_and_written".into()));
    assert_eq!(
        labels(&resolved),
        [
            reminder(&crate::services::speech::reply_split::protocol_text(false)),
            "U1".into()
        ]
    );

    // A type removed after the snapshot was stored still loads and adds nothing.
    let retired = turn("retired_type".into());
    let reloaded =
        GenerationInputMessages::validate(&serde_json::to_value(&retired).unwrap()).unwrap();
    assert_eq!(
        labels(&resolve_directive_markers_with_config(&config, reloaded)),
        ["U1"]
    );
}

#[test]
fn a_spoken_reply_keeps_the_configured_style_and_natural_adds_the_protocol() {
    let natural = Some(ReplySpeechWording::Natural);
    let protocol = TurnInstruction::Builtin(BuiltinTurnInstruction::SpokenAndWritten);
    let mut config = config().turn_instructions;
    assert_eq!(
        turn_instructions_for_turn(&config, natural, None, None)
            .into_iter()
            .collect::<Vec<_>>(),
        std::slice::from_ref(&protocol)
    );
    assert!(
        turn_instructions_for_turn(&config, Some(ReplySpeechWording::Precise), None, None)
            .is_empty()
    );
    config.spoken_reply.prompt = Some("Answer as speech.".into());
    assert!(turn_instructions_for_turn(&config, None, None, None).is_empty());
    assert_eq!(
        turn_instructions_for_turn(&config, Some(ReplySpeechWording::Precise), None, None)
            .into_iter()
            .collect::<Vec<_>>(),
        [TurnInstruction::Configured(
            TurnInstructionKind::SpokenReply
        )]
    );
    assert_eq!(
        turn_instructions_for_turn(&config, natural, None, None)
            .into_iter()
            .collect::<Vec<_>>(),
        [
            TurnInstruction::Configured(TurnInstructionKind::SpokenReply),
            protocol.clone()
        ]
    );
}

#[test]
fn a_spoken_turn_names_its_language_whether_or_not_it_is_read_back() {
    let config = config().turn_instructions;
    let spoken = TurnInstruction::SpokenLanguage("de".into());
    assert_eq!(
        turn_instructions_for_turn(&config, None, Some("de"), None)
            .into_iter()
            .collect::<Vec<_>>(),
        std::slice::from_ref(&spoken)
    );
    assert_eq!(
        turn_instructions_for_turn(&config, Some(ReplySpeechWording::Natural), Some("de"), None)
            .into_iter()
            .collect::<Vec<_>>(),
        [
            TurnInstruction::Builtin(BuiltinTurnInstruction::SpokenAndWritten),
            spoken
        ]
    );
    assert_eq!(
        config.spoken_language_text("German"),
        "The user spoke German in this turn."
    );
}

fn spoken_reply(repo: &mut MockMessageRepository, id: Uuid, previous: Uuid) {
    repo.add_message_with_content(
        id,
        Some(previous),
        MessageRole::Assistant,
        vec![
            ContentPart::Spoken(crate::models::message::ContentPartSpoken {
                text: "Morgen um zwei. Soll ich ihn eintragen?".into(),
            }),
            ContentPart::Text(ContentPartText {
                text: "| Mo | 14:00 |".into(),
            }),
        ],
    );
}

fn answering_cut_off(repo: &mut MockMessageRepository, id: Uuid, reply: Uuid, spoken: &[&str]) {
    repo.add_message(id, Some(reply), MessageRole::User, "U2");
    repo.messages.get_mut(&id).unwrap().input_parameters = Some(serde_json::json!({
        "interrupted_reply": { "reply_id": reply, "heard": "Morgen um zwei.", "spoken": spoken }
    }));
}

const NATURAL: TurnInstruction = TurnInstruction::Builtin(BuiltinTurnInstruction::SpokenAndWritten);

fn replayed(said: &str) -> String {
    format!("<spoken>{said}</spoken>\n\n| Mo | 14:00 |")
}

#[tokio::test]
async fn a_reply_cut_off_keeps_its_spoken_part_as_heard_and_only_the_next_turn_says_so() {
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let (_, first) = compose(&repo, u1, &[], None).await;
    let r1 = Uuid::new_v4();
    spoken_reply(&mut repo, r1, u1);
    repo.update_generation_input_messages(r1, &first);
    let u2 = Uuid::new_v4();
    answering_cut_off(&mut repo, u2, r1, &["Morgen um zwei."]);
    let note = TurnInstruction::InterruptedReply("Morgen um zwei.".into());
    let (_, next) = compose_turn(&repo, u2, &[], None, &[], &[NATURAL, note.clone()]).await;
    let resolved = labels(&resolve_directive_markers_with_config(
        &config(),
        next.clone(),
    ));
    assert!(
        resolved.contains(&replayed("Morgen um zwei.")),
        "{resolved:?}"
    );
    assert!(!resolved.iter().any(|label| label.contains("Soll ich")));
    assert!(resolved.contains(&reminder(
        "Your previous spoken reply was cut off by the user after: “Morgen um zwei.” They heard only that part. Respond to what they just said. Don't repeat what they heard; offer the rest only if it still matters."
    )));

    // A typed answer sees the written text alone, and the note.
    let (_, typed) = compose_turn(&repo, u2, &[], None, &[], &[note]).await;
    let typed = labels(&typed);
    assert!(typed.contains(&"| Mo | 14:00 |".into()), "{typed:?}");
    assert!(typed.contains(&"turn:\"interrupted_reply\"".into()));
    assert!(!typed.iter().any(|label| label.contains("Morgen")));

    let r2 = Uuid::new_v4();
    repo.add_message(r2, Some(u2), MessageRole::Assistant, "R2");
    repo.update_generation_input_messages(r2, &next);
    let u3 = Uuid::new_v4();
    repo.add_message(u3, Some(r2), MessageRole::User, "U3");
    let (_, later) = compose_turn(&repo, u3, &[], None, &[], &[NATURAL]).await;
    let later = labels(&later);
    assert!(later.contains(&replayed("Morgen um zwei.")), "{later:?}");
    assert!(!later.iter().any(|label| label.contains("Soll ich")));
    assert!(!later.contains(&"turn:\"interrupted_reply\"".into()));
}

#[tokio::test]
async fn what_was_heard_applies_only_to_the_reply_the_server_checked() {
    // A submit re-anchored below a later reply: the cut names the reply the
    // user heard, never the one the message now follows.
    let mut repo = MockMessageRepository::new();
    let u1 = Uuid::new_v4();
    repo.add_message(u1, None, MessageRole::User, "U1");
    let r1 = Uuid::new_v4();
    spoken_reply(&mut repo, r1, u1);
    let delivered = Uuid::new_v4();
    repo.add_message(delivered, Some(r1), MessageRole::User, "T");
    let r2 = Uuid::new_v4();
    spoken_reply(&mut repo, r2, delivered);
    let u2 = Uuid::new_v4();
    answering_cut_off(&mut repo, u2, r2, &["Morgen um zwei."]);
    repo.messages.get_mut(&u2).unwrap().input_parameters = Some(serde_json::json!({
        "interrupted_reply": { "reply_id": r1, "heard": "Morgen um zwei.", "spoken": ["Morgen um zwei."] }
    }));
    let (_, next) = compose_turn(&repo, u2, &[], None, &[], &[NATURAL]).await;
    let replies: Vec<String> = labels(&next)
        .into_iter()
        .filter(|label| label.starts_with("<spoken>"))
        .collect();
    assert_eq!(
        replies,
        [
            replayed("Morgen um zwei."),
            replayed("Morgen um zwei. Soll ich ihn eintragen?")
        ]
    );
}

#[test]
fn only_a_turn_after_a_cut_off_reply_says_what_was_heard_and_last() {
    let config = config().turn_instructions;
    let heard = TurnInstruction::InterruptedReply("Morgen um".into());
    assert_eq!(
        turn_instructions_for_turn(&config, None, None, Some("Morgen um"))
            .into_iter()
            .collect::<Vec<_>>(),
        std::slice::from_ref(&heard)
    );
    assert_eq!(
        turn_instructions_for_turn(
            &config,
            Some(ReplySpeechWording::Natural),
            Some("de"),
            Some("Morgen um")
        )
        .into_iter()
        .collect::<Vec<_>>(),
        [
            TurnInstruction::Builtin(BuiltinTurnInstruction::SpokenAndWritten),
            TurnInstruction::SpokenLanguage("de".into()),
            heard
        ]
    );
    assert!(
        !turn_instructions_for_turn(&config, Some(ReplySpeechWording::Natural), None, None)
            .iter()
            .any(|instruction| instruction.heard().is_some())
    );
}
