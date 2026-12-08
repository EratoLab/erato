use crate::config::{ModelCapabilities, ModelReasoningEffort, ModelSettings, ModelVerbosity};
use crate::models::message::{ContentPart, GenerationInputMessages, InputMessage, MessageRole};
use async_trait::async_trait;
use eyre::Result;
use futures::Stream;
use genai::chat::ChatRole as GenAiChatRole;
use genai::chat::MessageContent as GenAiMessageContent;
use genai::chat::{CacheControl, ChatOptions, ChatRequest, ReasoningEffort, Verbosity};
use genai::chat::{ChatMessage, ToolCall, ToolResponse};
use genai::chat::{ChatResponse, ChatStreamEvent};
use serde_json::{Value as JsonValue, json};
use std::pin::Pin;
use std::sync::Arc;

pub type GenAIChatStream =
    Pin<Box<dyn Stream<Item = genai::Result<ChatStreamEvent>> + Send + 'static>>;

/// A constructible streaming response that allows test clients to provide arbitrary event streams.
pub struct GenAIChatStreamResponse {
    pub stream: GenAIChatStream,
}

impl GenAIChatStreamResponse {
    pub fn new<S>(stream: S) -> Self
    where
        S: Stream<Item = genai::Result<ChatStreamEvent>> + Send + 'static,
    {
        Self {
            stream: Box::pin(stream),
        }
    }
}

/// Abstraction over the inference operations used by Erato.
///
/// Tests can implement this trait to return deterministic responses or provider errors without
/// setting up an HTTP inference provider.
#[async_trait]
pub trait GenAIClient: Send + Sync {
    async fn exec_chat(
        &self,
        model: &str,
        chat_request: ChatRequest,
        options: Option<&ChatOptions>,
    ) -> genai::Result<ChatResponse>;

    async fn exec_chat_stream(
        &self,
        model: &str,
        chat_request: ChatRequest,
        options: Option<&ChatOptions>,
    ) -> genai::Result<GenAIChatStreamResponse>;
}

#[async_trait]
impl GenAIClient for genai::Client {
    async fn exec_chat(
        &self,
        model: &str,
        chat_request: ChatRequest,
        options: Option<&ChatOptions>,
    ) -> genai::Result<ChatResponse> {
        let _memory = crate::metrics::owned::Reservation::measured(
            "provider.request_copy",
            &crate::metrics::owned::ProviderRequestView(&chat_request),
        );
        crate::metrics::components::scope(
            crate::metrics::components::Component::ProviderRequest,
            genai::Client::exec_chat(self, model, chat_request, options),
        )
        .await
    }

    async fn exec_chat_stream(
        &self,
        model: &str,
        chat_request: ChatRequest,
        options: Option<&ChatOptions>,
    ) -> genai::Result<GenAIChatStreamResponse> {
        let _memory = crate::metrics::owned::Reservation::measured(
            "provider.request_copy",
            &crate::metrics::owned::ProviderRequestView(&chat_request),
        );
        let response = crate::metrics::components::scope(
            crate::metrics::components::Component::ProviderRequest,
            genai::Client::exec_chat_stream(self, model, chat_request, options),
        )
        .await?;
        Ok(GenAIChatStreamResponse::new(response.stream))
    }
}

impl From<ContentPart> for GenAiMessageContent {
    fn from(content: ContentPart) -> Self {
        match content {
            ContentPart::Text(text) => GenAiMessageContent::from_text(text),
            // Replay turns a spoken part into text before this point; the
            // markup keeps it recognisable if one ever arrives here.
            ContentPart::Spoken(spoken) => GenAiMessageContent::from_text(
                crate::services::speech::reply_split::spoken_markup(&spoken.text),
            ),
            ContentPart::Reasoning(reasoning) => {
                GenAiMessageContent::from_parts(vec![genai::chat::ContentPart::ReasoningContent(
                    reasoning.text,
                )])
            }
            ContentPart::ToolUse(tool_use) => {
                GenAiMessageContent::from_parts(vec![genai::chat::ContentPart::ToolResponse(
                    ToolResponse {
                        fn_name: Some(tool_use.tool_name),
                        call_id: tool_use.tool_call_id,
                        content: serde_json::to_string(&tool_use.output)
                            .expect("Failed to serialize tool output"),
                    },
                )])
            }
            ContentPart::TextFilePointer(_) => {
                // This should never happen after resolve_file_pointers_in_generation_input
                // Log error and return empty text
                tracing::error!(
                    "TextFilePointer found during LLM conversion - should have been resolved"
                );
                GenAiMessageContent::from_text(String::new())
            }
            ContentPart::ImageFilePointer(_) => {
                // This should never happen after resolve_file_pointers_in_generation_input
                // Log error and return empty text
                tracing::error!(
                    "ImageFilePointer found during LLM conversion - should have been resolved"
                );
                GenAiMessageContent::from_text(String::new())
            }
            ContentPart::Image(image) => {
                // Convert our Image content part to genai's binary content
                let binary_part = genai::chat::ContentPart::from_binary_base64(
                    image.content_type,
                    Arc::from(image.base64_data.as_str()),
                    None,
                );
                GenAiMessageContent::from_parts(vec![binary_part])
            }
            ContentPart::ActionFacetMarker(_)
            | ContentPart::DelegationPreambleMarker(_)
            | ContentPart::TurnInstructionMarker(_)
            | ContentPart::TaskResult(_)
            | ContentPart::CompactionMarker(_) => {
                // Should never reach here after resolve_directive_markers_in_generation_input.
                // Log error and return empty text rather than panicking.
                tracing::error!(
                    "Directive marker found during LLM conversion - should have been resolved"
                );
                GenAiMessageContent::from_text(String::new())
            }
            ContentPart::AudioFilePointer(_)
            | ContentPart::ClientToolPending(_)
            | ContentPart::ToolApprovalRequest(_)
            | ContentPart::ToolApproval(_)
            | ContentPart::ToolRejection(_) => {
                // Approval lifecycle entries are deliberately excluded from
                // provider requests by prompt composition.
                GenAiMessageContent::from_text(String::new())
            }
        }
    }
}

impl InputMessage {
    pub fn into_chat_message(mut self) -> ChatMessage {
        if let ContentPart::ToolUse(tool_use) = &mut self.content
            && tool_use.tool_name == crate::services::embedded_images::TOOL_NAME
            && let Some(output) = &mut tool_use.output
        {
            crate::services::embedded_images::take_output_image(output);
        }
        match self.role {
            MessageRole::System => ChatMessage::system(self.content),
            MessageRole::User => ChatMessage::user(self.content),
            MessageRole::Assistant => match self.content {
                ContentPart::ToolUse(tool_use) => ChatMessage::from(vec![ToolCall {
                    call_id: tool_use.tool_call_id,
                    fn_name: tool_use.tool_name,
                    fn_arguments: tool_use.input.unwrap_or_else(|| json!({})),
                    thought_signatures: None,
                }]),
                content => ChatMessage::assistant(content),
            },
            MessageRole::Tool => match self.content {
                ContentPart::ToolUse(tool_use) => ChatMessage::from(ToolResponse {
                    fn_name: Some(tool_use.tool_name),
                    call_id: tool_use.tool_call_id,
                    content: serde_json::to_string(&tool_use.output)
                        .expect("Failed to serialize tool output"),
                }),
                content => ChatMessage {
                    role: GenAiChatRole::Tool,
                    content: content.into(),
                    options: None,
                },
            },
        }
    }
}

impl GenerationInputMessages {
    pub fn into_chat_request(self) -> ChatRequest {
        let messages = self
            .messages
            .into_iter()
            .filter(|message| !matches!(message.content, ContentPart::CompactionMarker(_)))
            .flat_map(|message| {
                // Keep the image in the durable tool result until conversion:
                // raw ContentPart::Image cannot round-trip its internally tagged
                // discriminator and MIME type, both named content_type.
                let image = if message.role == MessageRole::Tool {
                    match &message.content {
                        ContentPart::ToolUse(tool_use)
                            if tool_use.tool_name
                                == crate::services::embedded_images::TOOL_NAME =>
                        {
                            tool_use.output.clone().and_then(|mut output| {
                                crate::services::embedded_images::take_output_image(&mut output)
                            })
                        }
                        _ => None,
                    }
                } else {
                    None
                };
                let mut messages = vec![message.into_chat_message()];
                if let Some(image) = image {
                    messages.push(ChatMessage::user(ContentPart::Image(image)));
                }
                messages
            })
            .collect();
        ChatRequest {
            messages,
            ..Default::default()
        }
    }
}

/// OpenAI-compatible request parts for normalization
#[derive(Debug, Clone)]
pub struct OpenAIRequestParts {
    pub messages: Vec<JsonValue>,
    pub tools: Option<Vec<JsonValue>>,
}

/// Convert a ChatRequest into OpenAI-compatible request parts for normalization
/// Adapted from rust-genai's OpenAI adapter implementation
pub fn into_openai_request_parts(chat_req: &ChatRequest) -> Result<OpenAIRequestParts> {
    let mut messages: Vec<JsonValue> = Vec::new();

    // -- Process the system message if present
    if let Some(system_msg) = &chat_req.system {
        messages.push(json!({"role": "system", "content": system_msg}));
    }

    // -- Process the messages
    for msg in &chat_req.messages {
        match msg.role {
            GenAiChatRole::System => {
                if let Some(text) = msg.content.first_text() {
                    messages.push(json!({"role": "system", "content": text}));
                }
            }
            GenAiChatRole::User => {
                // Skip tool calls and responses in user messages for normalization
                if msg.content.contains_tool_call() || msg.content.contains_tool_response() {
                    continue;
                }

                let content = if msg.content.is_text_only() {
                    // Simple text content
                    msg.content
                        .first_text()
                        .map(|text| json!(text))
                        .unwrap_or(json!(""))
                } else {
                    // Multi-part content
                    json!(
                        msg.content
                            .parts()
                            .iter()
                            .filter_map(|part| match part {
                                genai::chat::ContentPart::Text(text) => {
                                    Some(json!({"type": "text", "text": text.clone()}))
                                }
                                // For now, skip other content types as they're not in our current model
                                _ => None,
                            })
                            .collect::<Vec<JsonValue>>()
                    )
                };
                messages.push(json!({"role": "user", "content": content}));
            }
            GenAiChatRole::Assistant => {
                let tool_calls = msg.content.tool_calls();
                if !tool_calls.is_empty() {
                    let tool_calls_json = tool_calls
                        .iter()
                        .map(|tool_call| {
                            json!({
                                "type": "function",
                                "id": tool_call.call_id,
                                "function": {
                                    "name": tool_call.fn_name,
                                    "arguments": tool_call.fn_arguments.to_string(),
                                }
                            })
                        })
                        .collect::<Vec<JsonValue>>();
                    messages.push(json!({
                        "role": "assistant",
                        "tool_calls": tool_calls_json,
                        "content": ""
                    }));
                } else if let Some(text) = msg.content.first_text() {
                    messages.push(json!({"role": "assistant", "content": text}));
                }
                // Skip other content types for normalization
            }
            GenAiChatRole::Tool => {
                let tool_responses = msg.content.tool_responses();
                for tool_response in tool_responses {
                    messages.push(json!({
                        "role": "tool",
                        "content": tool_response.content,
                        "tool_call_id": tool_response.call_id,
                    }));
                }
            }
        }
    }

    // -- Process the tools
    let tools = chat_req.tools.as_ref().map(|tools| {
        tools
            .iter()
            .map(|tool| {
                json!({
                    "type": "function",
                    "function": {
                        "name": tool.name,
                        "description": tool.description,
                        "parameters": tool.schema.clone().unwrap_or_else(|| json!({})),
                        "strict": false,
                    }
                })
            })
            .collect::<Vec<JsonValue>>()
    });

    Ok(OpenAIRequestParts { messages, tools })
}

fn map_reasoning_effort(effort: ModelReasoningEffort) -> ReasoningEffort {
    match effort {
        ModelReasoningEffort::None => ReasoningEffort::Zero,
        ModelReasoningEffort::Minimal => ReasoningEffort::Minimal,
        ModelReasoningEffort::Low => ReasoningEffort::Low,
        ModelReasoningEffort::Medium => ReasoningEffort::Medium,
        ModelReasoningEffort::High => ReasoningEffort::High,
    }
}

fn map_verbosity(verbosity: ModelVerbosity) -> Verbosity {
    match verbosity {
        ModelVerbosity::Low => Verbosity::Low,
        ModelVerbosity::Medium => Verbosity::Medium,
        ModelVerbosity::High => Verbosity::High,
    }
}

fn apply_model_settings(
    mut options: ChatOptions,
    model_settings: &ModelSettings,
    model_capabilities: &ModelCapabilities,
) -> ChatOptions {
    if let Some(temperature) = model_settings.temperature {
        options = options.with_temperature(temperature);
    }
    if let Some(top_p) = model_settings.top_p {
        options = options.with_top_p(top_p);
    }
    if let Some(reasoning_effort) = model_settings.reasoning_effort {
        options = options.with_reasoning_effort(map_reasoning_effort(reasoning_effort));
        if reasoning_effort != ModelReasoningEffort::None {
            if model_capabilities.supports_reasoning_summary {
                options = options.with_capture_reasoning_content(true);
            }
            if model_capabilities.supports_encrypted_reasoning_content {
                options = options.with_capture_encrypted_reasoning_content(true);
            }
        }
    }
    if let Some(verbosity) = model_settings.verbosity {
        options = options.with_verbosity(map_verbosity(verbosity));
    }
    options
}

pub fn build_chat_options_for_completion(
    model_settings: &ModelSettings,
    model_capabilities: &ModelCapabilities,
) -> ChatOptions {
    let options = ChatOptions::default()
        .with_capture_content(true)
        .with_capture_tool_calls(true)
        .with_capture_usage(true);
    apply_model_settings(options, model_settings, model_capabilities)
}

/// Options for the model calls of a chat answer. Each call of an answer
/// repeats the previous call's input and adds to its end, so these calls ask
/// for prompt caching. Without that intent, genai opts OpenAI GPT-5.6 and
/// later out of caching altogether (`prompt_cache_options.mode = "explicit"`
/// with no breakpoint); with it, OpenAI's automatic caching applies.
/// `Ephemeral5m` adds no field to requests for older OpenAI models or
/// OpenAI-compatible endpoints. One-shot calls keep the completion options:
/// on GPT-5.6 and later a cache write costs 1.25 times the input price.
pub fn build_chat_options_for_answer(
    model_settings: &ModelSettings,
    model_capabilities: &ModelCapabilities,
) -> ChatOptions {
    build_chat_options_for_completion(model_settings, model_capabilities)
        .with_cache_control(CacheControl::Ephemeral5m)
}

pub fn build_chat_options_for_summary(
    model_settings: &ModelSettings,
    model_capabilities: &ModelCapabilities,
    max_tokens: u32,
) -> ChatOptions {
    let options = ChatOptions::default()
        .with_capture_content(true)
        .with_max_tokens(max_tokens);
    apply_model_settings(options, model_settings, model_capabilities)
}

#[cfg(test)]
mod tests {
    use super::*;
    use futures::{StreamExt, stream};

    struct ErroringGenAIClient;

    #[async_trait::async_trait]
    impl GenAIClient for ErroringGenAIClient {
        async fn exec_chat(
            &self,
            _model: &str,
            _chat_request: ChatRequest,
            _options: Option<&ChatOptions>,
        ) -> genai::Result<ChatResponse> {
            Err(genai::Error::Internal("forced chat error".to_string()))
        }

        async fn exec_chat_stream(
            &self,
            _model: &str,
            _chat_request: ChatRequest,
            _options: Option<&ChatOptions>,
        ) -> genai::Result<GenAIChatStreamResponse> {
            Ok(GenAIChatStreamResponse::new(stream::iter([Err(
                genai::Error::Internal("forced stream error".to_string()),
            )])))
        }
    }

    fn reasoning_model_settings() -> ModelSettings {
        ModelSettings {
            reasoning_effort: Some(ModelReasoningEffort::High),
            ..Default::default()
        }
    }

    #[test]
    fn completion_options_capture_reasoning_when_encrypted_reasoning_supported() {
        let options = build_chat_options_for_completion(
            &reasoning_model_settings(),
            &ModelCapabilities::default(),
        );

        assert_eq!(options.capture_reasoning_content, Some(true));
        assert_eq!(options.capture_encrypted_reasoning_content, Some(true));
    }

    #[test]
    fn answer_options_ask_for_prompt_caching_and_one_shot_options_do_not() {
        let settings = reasoning_model_settings();
        let capabilities = ModelCapabilities::default();
        let answer = build_chat_options_for_answer(&settings, &capabilities);
        let one_shot = build_chat_options_for_completion(&settings, &capabilities);

        assert_eq!(answer.cache_control, Some(CacheControl::Ephemeral5m));
        assert_eq!(answer.prompt_cache_key, None);
        assert_eq!(one_shot.cache_control, None);
        assert_eq!(
            format!("{:?}", answer.reasoning_effort),
            format!("{:?}", one_shot.reasoning_effort)
        );
        assert_eq!(answer.capture_tool_calls, Some(true));
    }

    #[tokio::test]
    async fn answer_requests_leave_openai_prompt_caching_on() {
        use axum::{Json, Router, http::StatusCode, routing::post};
        use genai::adapter::AdapterKind;
        use genai::resolver::{AuthData, Endpoint, ServiceTargetResolver};
        use genai::{ModelIden, ServiceTarget};

        let (sender, mut bodies) = tokio::sync::mpsc::unbounded_channel();
        let app = Router::new().route(
            "/v1/responses",
            post(async move |Json(body): Json<JsonValue>| {
                sender.send(body).unwrap();
                StatusCode::SERVICE_UNAVAILABLE
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let local = format!("http://{}", listener.local_addr().unwrap());
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        // genai sends OpenAI's cache fields only to OpenAI's own host, so
        // requests addressed there reach the local server as a proxy.
        let via_local = reqwest::Client::builder()
            .proxy(reqwest::Proxy::http(&local).unwrap())
            .build()
            .unwrap();

        let settings = ModelSettings::default();
        let capabilities = ModelCapabilities::default();
        let answer = build_chat_options_for_answer(&settings, &capabilities);
        let one_shot = build_chat_options_for_completion(&settings, &capabilities);
        let openai = "http://api.openai.com/v1/".to_string();
        let compatible = format!("{local}/v1/");
        let cases = [
            (
                &openai,
                "gpt-6.1-sol",
                &one_shot,
                Some(json!({"mode": "explicit"})),
            ),
            (&openai, "gpt-6.1-sol", &answer, None),
            (&openai, "gpt-5.4-mini", &answer, None),
            (&compatible, "gpt-6.1-sol", &answer, None),
        ];
        for (base_url, model, options, expected_cache_options) in cases {
            let target = ServiceTarget {
                endpoint: Endpoint::from_owned(base_url.clone()),
                auth: AuthData::from_single("test-key"),
                model: ModelIden::new(AdapterKind::OpenAIResp, model),
            };
            let client = genai::Client::builder()
                .with_reqwest(via_local.clone())
                .with_service_target_resolver(ServiceTargetResolver::from_resolver_fn(
                    move |_: ServiceTarget| -> Result<ServiceTarget, genai::resolver::Error> {
                        Ok(target.clone())
                    },
                ))
                .build()
                .unwrap();
            let _ = client
                .exec_chat(
                    "PLACEHOLDER_MODEL",
                    ChatRequest::from_user("Hi"),
                    Some(options),
                )
                .await;

            let body = bodies.try_recv().unwrap();
            assert_eq!(body["model"], model);
            assert_eq!(
                body.get("prompt_cache_options"),
                expected_cache_options.as_ref(),
                "{model} at {base_url}"
            );
            assert_eq!(body.get("prompt_cache_retention"), None, "{model}");
            assert_eq!(body.get("prompt_cache_key"), None, "{model}");
        }
        server.abort();
    }

    #[tokio::test]
    async fn vertex_stream_reasoning_effort() {
        use crate::config::ChatProviderConfig;
        use crate::state::AppState;
        use axum::{Json, Router, extract::Path, routing::post};

        let (sender, mut requests) = tokio::sync::mpsc::channel(1);
        let app = Router::new()
            .route(
                "/publishers/google/models/{action}",
                post(async move |Path(action): Path<String>, Json(body): Json<JsonValue>| {
                    sender.send((action, body)).await.unwrap();
                    (
                        [(axum::http::header::CONTENT_TYPE, "text/event-stream")],
                        "data: {\"candidates\":[{\"content\":{\"parts\":[{\"text\":\"Hello\"}]},\"finishReason\":\"STOP\"}]}\n\n",
                    )
                }),
            );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base_url = format!(
            "http://{}/publishers/google/",
            listener.local_addr().unwrap()
        );
        let server = tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });

        for model in ["gemini-4-argon", "gemini-4-neon", "gemini-2.5-flash"] {
            let client = AppState::build_genai_client(ChatProviderConfig {
                provider_kind: "vertex_ai".into(),
                model_name: model.into(),
                base_url: Some(base_url.clone()),
                ..Default::default()
            })
            .unwrap();
            for (effort, level, budget) in [
                (None, None, None),
                (Some(ModelReasoningEffort::Low), Some("LOW"), Some(1000)),
                (
                    Some(ModelReasoningEffort::Medium),
                    Some("MEDIUM"),
                    Some(8000),
                ),
                (Some(ModelReasoningEffort::High), Some("HIGH"), Some(24000)),
            ] {
                let settings = ModelSettings {
                    reasoning_effort: effort,
                    ..Default::default()
                };
                let options =
                    build_chat_options_for_completion(&settings, &ModelCapabilities::default());
                let mut stream = client
                    .exec_chat_stream(model, ChatRequest::from_user("Hi"), Some(&options))
                    .await
                    .unwrap()
                    .stream;
                let mut answer = String::new();
                while let Some(event) = stream.next().await {
                    if let ChatStreamEvent::Chunk(chunk) = event.unwrap() {
                        answer.push_str(&chunk.content);
                    }
                }
                assert_eq!(answer, "Hello", "{model} {effort:?}");
                let (action, body) = requests.try_recv().unwrap();
                assert_eq!(action, format!("{model}:streamGenerateContent"));
                let thinking = &body["generationConfig"]["thinkingConfig"];
                let (expected_level, expected_budget) = if model == "gemini-2.5-flash" {
                    (None, budget)
                } else {
                    (level, None)
                };
                assert_eq!(
                    thinking.get("thinkingLevel"),
                    expected_level.map(|v| json!(v)).as_ref(),
                    "{model} {effort:?}"
                );
                assert_eq!(
                    thinking.get("thinkingBudget"),
                    expected_budget.map(|v| json!(v)).as_ref(),
                    "{model} {effort:?}"
                );
            }
        }
        server.abort();
    }

    #[tokio::test]
    async fn alternative_client_can_inject_errors_during_streaming() {
        let client: Arc<dyn GenAIClient> = Arc::new(ErroringGenAIClient);
        let mut response = client
            .exec_chat_stream("test-model", ChatRequest::default(), None)
            .await
            .expect("test client should start the stream");

        let error = response
            .stream
            .next()
            .await
            .expect("test stream should contain an event")
            .expect_err("test stream event should be an error");

        assert!(
            matches!(error, genai::Error::Internal(message) if message == "forced stream error")
        );
    }

    #[test]
    fn completion_options_capture_reasoning_without_encrypted_reasoning_when_unsupported() {
        let model_capabilities = ModelCapabilities {
            supports_encrypted_reasoning_content: false,
            ..Default::default()
        };

        let options =
            build_chat_options_for_completion(&reasoning_model_settings(), &model_capabilities);

        assert_eq!(options.capture_reasoning_content, Some(true));
        assert_eq!(options.capture_encrypted_reasoning_content, None);
    }

    #[test]
    fn completion_options_capture_encrypted_reasoning_without_summary_when_summary_unsupported() {
        let model_capabilities = ModelCapabilities {
            supports_reasoning_summary: false,
            ..Default::default()
        };

        let options =
            build_chat_options_for_completion(&reasoning_model_settings(), &model_capabilities);

        assert_eq!(options.capture_reasoning_content, None);
        assert_eq!(options.capture_encrypted_reasoning_content, Some(true));
    }
}
