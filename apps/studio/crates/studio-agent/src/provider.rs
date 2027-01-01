//! One streaming interface over the three wire formats.

use crate::events::TurnEvent;
use crate::routing::{EffortStyle, ImageResults, PromptCache, ProviderConfig, ProviderKind};
use crate::secrets::Secret;
use async_trait::async_trait;
use serde_json::{Map, Value, json};
use std::collections::BTreeMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Message {
    pub from_model: bool,
    pub content: String,
    /// Attached images as `data:` URLs.
    pub images: Vec<String>,
    /// Calls the model made in this turn.
    pub tool_calls: Vec<ToolCall>,
    /// Answers to the calls of the model turn before this one.
    pub tool_results: Vec<ToolResult>,
    /// Reasoning blocks and signatures as the provider sent them, which must go
    /// back unchanged to the same wire format.
    pub native: Option<Value>,
}

impl Message {
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            content: content.into(),
            ..Self::default()
        }
    }

    pub fn model(content: impl Into<String>) -> Self {
        Self {
            from_model: true,
            ..Self::user(content)
        }
    }

    /// The model's reply as it is replayed on the next step.
    pub fn replay(response: &ChatResponse) -> Self {
        Self {
            from_model: true,
            content: response.text.clone(),
            tool_calls: response.tool_calls.clone(),
            native: response.native.clone(),
            ..Self::default()
        }
    }
}

#[derive(Debug, Clone)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub schema: Value,
}

#[derive(Debug, Clone, Default)]
pub struct ChatRequest {
    pub system: String,
    pub messages: Vec<Message>,
    pub model: String,
    /// `None` for models that reject it.
    pub temperature: Option<f64>,
    pub max_tokens: u32,
    pub tools: Vec<ToolSpec>,
    /// Reasoning effort, sent the way the endpoint takes it.
    pub effort: Option<String>,
    /// Marks cache breakpoints where the endpoint supports them.
    pub cache: bool,
    /// Index of the last message that stays the same across later requests.
    pub stable_prefix: Option<usize>,
    /// Leaves out the request for readable reasoning, for replies no one watches
    /// or after an endpoint refused it.
    pub hide_thinking: bool,
}

/// Ids the wire format never sent, made up so results can name their call.
const LOCAL_ID: &str = "local_";

fn local_id() -> String {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    format!("{LOCAL_ID}{}", NEXT.fetch_add(1, Ordering::Relaxed))
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolCall {
    pub id: String,
    pub name: String,
    pub arguments: Value,
    /// Provider data carried with the call, such as a thought signature.
    pub extra: Option<Value>,
}

impl ToolCall {
    pub fn new(name: impl Into<String>, arguments: Value) -> Self {
        Self {
            id: local_id(),
            name: name.into(),
            arguments,
            extra: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolResult {
    pub call_id: String,
    pub name: String,
    pub content: String,
    pub is_error: bool,
    /// Pictures the tool produced.
    pub images: Vec<ImageAttachment>,
}

/// A picture attached to a tool result.
#[derive(Debug, Clone, PartialEq)]
pub struct ImageAttachment {
    /// A base64 `data:` URL.
    pub url: String,
    /// What the picture shows.
    pub label: String,
}

/// Why the model stopped writing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FinishReason {
    Stop,
    /// The output token limit or the context window was reached.
    Length,
    ToolCalls,
    ContentFilter,
    Other,
}

impl FinishReason {
    pub fn parse(reason: &str) -> Self {
        match reason.to_ascii_lowercase().as_str() {
            "stop" | "end_turn" | "stop_sequence" => Self::Stop,
            "length"
            | "max_tokens"
            | "max_output_tokens"
            | "model_length"
            | "model_context_window_exceeded" => Self::Length,
            "tool_calls" | "tool_use" | "function_call" => Self::ToolCalls,
            "content_filter" | "safety" | "recitation" | "refusal" | "blocklist"
            | "prohibited_content" => Self::ContentFilter,
            _ => Self::Other,
        }
    }

    /// Endpoints and gateways spell the field three ways.
    fn read(value: &Value) -> Option<Self> {
        ["finish_reason", "stop_reason", "finishReason"]
            .iter()
            .find_map(|key| value[*key].as_str())
            .filter(|reason| !reason.is_empty())
            .map(Self::parse)
    }
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChatResponse {
    pub text: String,
    pub tool_calls: Vec<ToolCall>,
    /// Every prompt token, cached or not.
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: u64,
    pub cache_write_tokens: u64,
    pub finish_reason: Option<FinishReason>,
    /// See [`Message::native`].
    pub native: Option<Value>,
}

impl ChatResponse {
    /// The reply stopped because it reached the output token limit.
    pub fn truncated(&self) -> bool {
        self.finish_reason == Some(FinishReason::Length)
    }

    /// Nothing usable came back, and not because of the output limit.
    pub fn is_empty(&self) -> bool {
        self.text.trim().is_empty() && self.tool_calls.is_empty() && !self.truncated()
    }
}

#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    #[error("could not reach the endpoint: {0}")]
    Network(String),
    #[error("HTTP {status}: {message}")]
    Status {
        status: u16,
        message: String,
        /// Seconds the endpoint asked to wait.
        retry_after: Option<u64>,
    },
    #[error("unexpected response: {0}")]
    Protocol(String),
    #[error("the model sent an empty reply")]
    Empty,
}

/// Receives live updates as a reply streams in.
pub type DeltaSink<'a> = &'a (dyn Fn(TurnEvent) + Send + Sync);

#[async_trait]
pub trait ModelProvider: Send + Sync {
    async fn complete(
        &self,
        request: &ChatRequest,
        on_delta: DeltaSink<'_>,
    ) -> Result<ChatResponse, ProviderError>;

    /// Cheap authenticated request used by the connection test.
    async fn ping(&self) -> Result<String, ProviderError>;
}

/// Splits a `data:<mime>;base64,<data>` URL.
fn data_parts(url: &str) -> Option<(&str, &str)> {
    url.strip_prefix("data:")?.split_once(";base64,")
}

/// Longest silence allowed while a reply streams in.
const READ_TIMEOUT: Duration = Duration::from_secs(120);
/// Longest a whole reply may take. Long reasoning replies run for several minutes.
const TOTAL_TIMEOUT: Duration = Duration::from_secs(900);

pub struct HttpProvider {
    kind: ProviderKind,
    max_completion_tokens: bool,
    effort_style: Option<EffortStyle>,
    prompt_cache: Option<PromptCache>,
    tool_result_images: ImageResults,
    show_thinking: bool,
    pub(crate) base_url: String,
    pub(crate) key: Option<Secret>,
    pub(crate) client: reqwest::Client,
    key_check_path: Option<String>,
}

fn install_crypto() {
    // ring is used instead of aws-lc to keep the dependency licences narrow.
    #[allow(deprecated)]
    let provider = rustls::crypto::ring::default_provider();
    // Fails only when a provider is already installed, which is fine.
    let _ = provider.install_default();
}

fn ephemeral() -> Value {
    json!({"type": "ephemeral"})
}

/// Puts a breakpoint on the last block that can carry one, turning plain text
/// content into a block first.
fn mark_block(message: &mut Value) {
    let content = &mut message["content"];
    if let Some(text) = content.as_str() {
        if text.is_empty() {
            return;
        }
        *content = json!([{"type": "text", "text": text}]);
    }
    if let Some(block) = content.as_array_mut().and_then(|blocks| {
        blocks
            .iter_mut()
            .rev()
            .find(|b| !matches!(b["type"].as_str(), Some("thinking" | "redacted_thinking")))
    }) {
        block["cache_control"] = ephemeral();
    }
}

fn image_url_part(url: &str) -> Value {
    json!({"type": "image_url", "image_url": {"url": url}})
}

fn anthropic_image(url: &str) -> Option<Value> {
    data_parts(url).map(|(mime, data)| {
        json!({"type": "image", "source": {"type": "base64", "media_type": mime, "data": data}})
    })
}

fn gemini_image(url: &str) -> Option<Value> {
    data_parts(url).map(|(mime, data)| json!({"inline_data": {"mime_type": mime, "data": data}}))
}

/// The text of a tool result, noting pictures the model cannot be shown.
fn result_text(result: &ToolResult, images: ImageResults) -> String {
    if images != ImageResults::None || result.images.is_empty() {
        return result.content.clone();
    }
    let labels: Vec<&str> = result.images.iter().map(|i| i.label.as_str()).collect();
    format!(
        "{} (A picture was made but cannot be shown to this model: {}.)",
        result.content,
        labels.join(", ")
    )
}

/// Tool pictures that go into the user message after the results.
fn follow_up_images(message: &Message, images: ImageResults) -> Vec<&ImageAttachment> {
    if images != ImageResults::FollowUp {
        return Vec::new();
    }
    message
        .tool_results
        .iter()
        .flat_map(|r| &r.images)
        .collect()
}

fn openai_message(message: &Message, images: ImageResults, out: &mut Vec<Value>) {
    if message.from_model {
        let mut value = json!({"role": "assistant", "content": message.content});
        if !message.tool_calls.is_empty() {
            if message.content.is_empty() {
                value["content"] = Value::Null;
            }
            value["tool_calls"] = message
                .tool_calls
                .iter()
                .map(|call| {
                    let mut value = json!({"id": call.id, "type": "function", "function": {
                        "name": call.name, "arguments": call.arguments.to_string(),
                    }});
                    if let Some(extra) = &call.extra {
                        value["extra_content"] = extra.clone();
                    }
                    value
                })
                .collect();
        }
        if let Some(details) = message
            .native
            .as_ref()
            .and_then(|n| n.get("reasoning_details"))
        {
            value["reasoning_details"] = details.clone();
        }
        out.push(value);
        return;
    }
    for result in &message.tool_results {
        let text = result_text(result, images);
        let content = if images == ImageResults::Inline && !result.images.is_empty() {
            let mut parts = vec![json!({"type": "text", "text": text})];
            parts.extend(result.images.iter().map(|i| image_url_part(&i.url)));
            json!(parts)
        } else {
            json!(text)
        };
        out.push(json!({"role": "tool", "tool_call_id": result.call_id, "content": content}));
    }
    let attached = follow_up_images(message, images);
    if message.content.is_empty()
        && message.images.is_empty()
        && attached.is_empty()
        && !message.tool_results.is_empty()
    {
        return;
    }
    let content = if !attached.is_empty() {
        let mut parts = Vec::new();
        for image in attached {
            parts.push(json!({"type": "text", "text": image.label}));
            parts.push(image_url_part(&image.url));
        }
        parts.extend(message.images.iter().map(|url| image_url_part(url)));
        if !message.content.is_empty() {
            parts.push(json!({"type": "text", "text": message.content}));
        }
        json!(parts)
    } else if message.images.is_empty() {
        json!(message.content)
    } else {
        let mut parts = vec![json!({"type": "text", "text": message.content})];
        parts.extend(message.images.iter().map(|url| image_url_part(url)));
        json!(parts)
    };
    out.push(json!({"role": "user", "content": content}));
}

fn anthropic_message(message: &Message, images: ImageResults) -> Value {
    if message.from_model {
        if let Some(blocks) = message.native.as_ref().filter(|n| n.is_array()) {
            return json!({"role": "assistant", "content": blocks});
        }
        if message.tool_calls.is_empty() && !message.content.is_empty() {
            return json!({"role": "assistant", "content": message.content});
        }
        let mut blocks = Vec::new();
        if !message.content.is_empty() {
            blocks.push(json!({"type": "text", "text": message.content}));
        }
        blocks.extend(message.tool_calls.iter().map(|call| {
            json!({"type": "tool_use", "id": call.id, "name": call.name, "input": call.arguments})
        }));
        if blocks.is_empty() {
            blocks.push(json!({"type": "text", "text": "(no reply)"}));
        }
        return json!({"role": "assistant", "content": blocks});
    }
    if message.images.is_empty() && message.tool_results.is_empty() {
        return json!({"role": "user", "content": message.content});
    }
    let mut blocks: Vec<Value> = message
        .tool_results
        .iter()
        .map(|r| {
            let text = result_text(r, images);
            let content = if images == ImageResults::Inline && !r.images.is_empty() {
                let mut parts = vec![json!({"type": "text", "text": text})];
                parts.extend(r.images.iter().filter_map(|i| anthropic_image(&i.url)));
                json!(parts)
            } else {
                json!(text)
            };
            json!({"type": "tool_result", "tool_use_id": r.call_id, "content": content,
                   "is_error": r.is_error})
        })
        .collect();
    for image in follow_up_images(message, images) {
        blocks.push(json!({"type": "text", "text": image.label}));
        blocks.extend(anthropic_image(&image.url));
    }
    blocks.extend(message.images.iter().filter_map(|url| anthropic_image(url)));
    if !message.content.is_empty() {
        blocks.push(json!({"type": "text", "text": message.content}));
    }
    json!({"role": "user", "content": blocks})
}

fn gemini_parts(message: &Message, images: ImageResults) -> Vec<Value> {
    if message.from_model {
        if let Some(parts) = message.native.as_ref().and_then(Value::as_array) {
            return parts.clone();
        }
        let mut parts = Vec::new();
        if !message.content.is_empty() || message.tool_calls.is_empty() {
            parts.push(json!({"text": message.content}));
        }
        parts.extend(
            message
                .tool_calls
                .iter()
                .map(|c| json!({"functionCall": {"name": c.name, "args": c.arguments}})),
        );
        return parts;
    }
    let mut parts: Vec<Value> = message
        .tool_results
        .iter()
        .map(|r| {
            let key = if r.is_error { "error" } else { "output" };
            let text = result_text(r, images);
            let mut response =
                json!({"name": r.name, "response": Map::from_iter([(key.into(), json!(text))])});
            if !r.call_id.starts_with(LOCAL_ID) {
                response["id"] = json!(r.call_id);
            }
            if images == ImageResults::Inline && !r.images.is_empty() {
                response["parts"] = r
                    .images
                    .iter()
                    .filter_map(|i| gemini_image(&i.url))
                    .collect();
            }
            json!({"functionResponse": response})
        })
        .collect();
    for image in follow_up_images(message, images) {
        parts.push(json!({"text": image.label}));
        parts.extend(gemini_image(&image.url));
    }
    if !message.content.is_empty() || message.tool_results.is_empty() {
        parts.push(json!({"text": message.content}));
    }
    parts.extend(message.images.iter().filter_map(|url| gemini_image(url)));
    parts
}

impl HttpProvider {
    pub fn new(config: &ProviderConfig, key: Option<Secret>) -> Result<Self, ProviderError> {
        install_crypto();
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(5))
            .read_timeout(READ_TIMEOUT)
            .timeout(TOTAL_TIMEOUT)
            // A redirect must never carry the key to another host.
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .map_err(|e| ProviderError::Network(e.to_string()))?;
        Ok(Self {
            kind: config.kind,
            max_completion_tokens: config.max_completion_tokens == Some(true),
            effort_style: config.effort_style,
            prompt_cache: config.prompt_cache,
            tool_result_images: config.tool_result_images.unwrap_or_default(),
            show_thinking: config.show_thinking == Some(true),
            base_url: config.base_url.trim_end_matches('/').to_string(),
            key,
            client,
            key_check_path: config.key_check_path.clone(),
        })
    }

    pub(crate) fn authorise(&self, builder: reqwest::RequestBuilder) -> reqwest::RequestBuilder {
        let builder = match self.kind {
            ProviderKind::Anthropic => builder.header("anthropic-version", "2023-06-01"),
            _ => builder,
        };
        let Some(key) = &self.key else {
            return builder;
        };
        match self.kind {
            ProviderKind::OpenaiCompatible => builder.bearer_auth(key.expose()),
            ProviderKind::Anthropic => builder.header("x-api-key", key.expose()),
            ProviderKind::Gemini => builder.header("x-goog-api-key", key.expose()),
        }
    }

    pub(crate) async fn check(
        &self,
        response: reqwest::Response,
    ) -> Result<reqwest::Response, ProviderError> {
        let status = response.status();
        if status.is_success() {
            return Ok(response);
        }
        let retry_after = response
            .headers()
            .get(reqwest::header::RETRY_AFTER)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.trim().parse().ok());
        let mut message = response.text().await.unwrap_or_default();
        if let Some(key) = &self.key
            && !key.expose().is_empty()
        {
            message = message.replace(key.expose(), "[redacted]");
        }
        message = message.chars().take(300).collect();
        Err(ProviderError::Status {
            status: status.as_u16(),
            message,
            retry_after,
        })
    }

    /// Indexes of the messages that end a cacheable prefix.
    fn breakpoints(request: &ChatRequest) -> Vec<usize> {
        let mut marks: Vec<usize> = request.stable_prefix.into_iter().collect();
        if let Some(last) = request.messages.len().checked_sub(1)
            && !marks.contains(&last)
        {
            marks.push(last);
        }
        marks
    }

    fn body(&self, request: &ChatRequest) -> (String, Value) {
        let cache = self.prompt_cache.filter(|_| request.cache);
        let marks = Self::breakpoints(request);
        match self.kind {
            ProviderKind::OpenaiCompatible => {
                let mut all = vec![json!({"role": "system", "content": request.system})];
                let mut ends = Vec::new();
                for message in &request.messages {
                    openai_message(message, self.tool_result_images, &mut all);
                    ends.push(all.len() - 1);
                }
                if let Some(style) = cache {
                    let targets = std::iter::once(0).chain(marks.iter().map(|i| ends[*i]));
                    for index in targets {
                        match style {
                            PromptCache::ContentBlock => mark_block(&mut all[index]),
                            PromptCache::Message => all[index]["cache_control"] = ephemeral(),
                        }
                    }
                }
                let mut body = json!({
                    "model": request.model,
                    "messages": all,
                    "stream": true,
                    "stream_options": {"include_usage": true},
                });
                if self.max_completion_tokens {
                    body["max_completion_tokens"] = request.max_tokens.into();
                } else {
                    body["max_tokens"] = request.max_tokens.into();
                    if let Some(temperature) = request.temperature {
                        body["temperature"] = temperature.into();
                    }
                }
                if !request.tools.is_empty() {
                    body["tools"] = request
                        .tools
                        .iter()
                        .map(|tool| {
                            json!({"type": "function", "function": {
                                "name": tool.name, "description": tool.description, "parameters": tool.schema,
                            }})
                        })
                        .collect();
                }
                self.add_effort(request, &mut body);
                (format!("{}/chat/completions", self.base_url), body)
            }
            ProviderKind::Anthropic => {
                let mut all: Vec<Value> = request
                    .messages
                    .iter()
                    .map(|m| anthropic_message(m, self.tool_result_images))
                    .collect();
                let mut system = json!(request.system);
                if cache.is_some() {
                    for index in &marks {
                        mark_block(&mut all[*index]);
                    }
                    system = json!([{"type": "text", "text": request.system,
                                     "cache_control": ephemeral()}]);
                }
                let mut body = json!({
                    "model": request.model,
                    "system": system,
                    "messages": all,
                    "max_tokens": request.max_tokens,
                    "stream": true,
                });
                if self.shows_thinking(request) {
                    // Extended thinking takes no temperature.
                    body["thinking"] = json!({"type": "adaptive", "display": "summarized"});
                } else if let Some(temperature) = request.temperature {
                    body["temperature"] = temperature.clamp(0.0, 1.0).into();
                }
                if !request.tools.is_empty() {
                    body["tools"] = request
                        .tools
                        .iter()
                        .map(|tool| {
                            json!({
                                "name": tool.name, "description": tool.description, "input_schema": tool.schema,
                            })
                        })
                        .collect();
                }
                self.add_effort(request, &mut body);
                (format!("{}/messages", self.base_url), body)
            }
            ProviderKind::Gemini => {
                let mut all: Vec<Value> = Vec::new();
                for message in &request.messages {
                    let role = if message.from_model { "model" } else { "user" };
                    let parts = gemini_parts(message, self.tool_result_images);
                    match all.last_mut() {
                        Some(last) if last["role"] == role => {
                            if let Some(existing) = last["parts"].as_array_mut() {
                                existing.extend(parts);
                            }
                        }
                        _ => all.push(json!({"role": role, "parts": parts})),
                    }
                }
                let mut body = json!({
                    "systemInstruction": {"parts": [{"text": request.system}]},
                    "contents": all,
                    "generationConfig": {"maxOutputTokens": request.max_tokens},
                });
                if let Some(temperature) = request.temperature {
                    body["generationConfig"]["temperature"] = temperature.into();
                }
                if !request.tools.is_empty() {
                    let declarations: Vec<Value> = request
                        .tools
                        .iter()
                        .map(|tool| {
                            json!({
                                "name": tool.name, "description": tool.description, "parameters": tool.schema,
                            })
                        })
                        .collect();
                    body["tools"] = json!([{"functionDeclarations": declarations}]);
                }
                self.add_effort(request, &mut body);
                if self.shows_thinking(request) {
                    body["generationConfig"]["thinkingConfig"]["includeThoughts"] = true.into();
                }
                let url = format!(
                    "{}/models/{}:streamGenerateContent?alt=sse",
                    self.base_url, request.model
                );
                (url, body)
            }
        }
    }

    /// Readable reasoning is only asked for when the request asks the model to reason.
    fn shows_thinking(&self, request: &ChatRequest) -> bool {
        self.show_thinking && !request.hide_thinking && request.effort.is_some()
    }

    fn add_effort(&self, request: &ChatRequest, body: &mut Value) {
        let (Some(style), Some(effort)) = (self.effort_style, request.effort.as_deref()) else {
            return;
        };
        // `max` is spelled `xhigh` outside the Anthropic-shaped fields.
        let capped = if effort == "max" { "xhigh" } else { effort };
        match style {
            EffortStyle::OutputConfig => body["output_config"] = json!({"effort": effort}),
            EffortStyle::ReasoningEffort => body["reasoning_effort"] = capped.into(),
            EffortStyle::ReasoningObject => body["reasoning"] = json!({"effort": effort}),
            EffortStyle::ThinkingLevel => {
                body["generationConfig"]["thinkingConfig"] = json!({"thinkingLevel": capped});
            }
        }
    }
}

#[derive(Default)]
struct PartialCall {
    id: String,
    name: String,
    arguments: String,
    extra: Option<Value>,
    announced: bool,
}

/// Accumulates server-sent events from any of the wire formats.
#[derive(Default)]
struct Assembler {
    out: ChatResponse,
    calls: BTreeMap<u64, PartialCall>,
    /// Anthropic content blocks, by index.
    blocks: BTreeMap<u64, Value>,
    /// Gemini parts in order.
    parts: Vec<Value>,
    /// OpenAI-compatible reasoning details, merged by index.
    reasoning: Vec<Value>,
    /// Plain reasoning text was streamed, so the details that repeat it are not shown.
    plain_reasoning: bool,
    uncached_tokens: u64,
}

fn thought(text: &str, on_delta: DeltaSink<'_>) {
    if !text.is_empty() {
        on_delta(TurnEvent::ThinkingDelta {
            text: text.to_string(),
        });
    }
}

fn tool_started(id: &str, name: &str, on_delta: DeltaSink<'_>) {
    on_delta(TurnEvent::ToolStart {
        id: id.to_string(),
        name: name.to_string(),
    });
}

fn append(target: &mut Value, key: &str, part: &str) {
    match target.get_mut(key) {
        Some(Value::String(text)) => text.push_str(part),
        _ => target[key] = part.into(),
    }
}

/// Streams send one reasoning block in pieces that share an index and type.
fn merge_reasoning(all: &mut Vec<Value>, piece: &Value) {
    let same = |entry: &&mut Value| {
        !piece["index"].is_null()
            && entry["index"] == piece["index"]
            && entry["type"] == piece["type"]
    };
    let Some(entry) = all.iter_mut().find(same) else {
        all.push(piece.clone());
        return;
    };
    let Some(fields) = piece.as_object() else {
        return;
    };
    for (key, value) in fields {
        match (key.as_str(), value.as_str()) {
            ("text" | "summary" | "data", Some(part)) => append(entry, key, part),
            _ if !value.is_null() => entry[key.as_str()] = value.clone(),
            _ => {}
        }
    }
}

/// A stream error that the same request may well get past.
fn stream_error(error: &Value) -> ProviderError {
    let message = error["message"]
        .as_str()
        .unwrap_or("stream error")
        .to_string();
    let status = match error["type"].as_str() {
        Some("overloaded_error") => Some(529),
        Some("rate_limit_error") => Some(429),
        Some("api_error") => Some(500),
        _ => error["code"]
            .as_u64()
            .and_then(|c| u16::try_from(c).ok())
            .filter(|c| (400..600).contains(c)),
    };
    match status {
        Some(status) => ProviderError::Status {
            status,
            message: message.chars().take(300).collect(),
            retry_after: None,
        },
        None => ProviderError::Protocol(message),
    }
}

impl Assembler {
    fn finished(&mut self, reason: Option<FinishReason>) {
        // A later "stop" must not hide that the limit was reached.
        if let Some(reason) = reason
            && self.out.finish_reason != Some(FinishReason::Length)
        {
            self.out.finish_reason = Some(reason);
        }
    }

    fn text(&mut self, text: &str, on_delta: DeltaSink<'_>) {
        if !text.is_empty() {
            self.out.text.push_str(text);
            on_delta(TurnEvent::TextDelta {
                text: text.to_string(),
            });
        }
    }

    fn event(
        &mut self,
        kind: ProviderKind,
        data: &Value,
        on_delta: DeltaSink<'_>,
    ) -> Result<(), ProviderError> {
        if let Some(error) = data.get("error").filter(|e| !e.is_null()) {
            return Err(stream_error(error));
        }
        match kind {
            ProviderKind::OpenaiCompatible => self.openai(data, on_delta),
            ProviderKind::Anthropic => self.anthropic(data, on_delta),
            ProviderKind::Gemini => self.gemini(data, on_delta),
        }
        Ok(())
    }

    fn openai(&mut self, data: &Value, on_delta: DeltaSink<'_>) {
        let choice = &data["choices"][0];
        let delta = &choice["delta"];
        let plain = ["reasoning_content", "reasoning"]
            .iter()
            .find_map(|key| delta[*key].as_str().filter(|t| !t.is_empty()));
        if let Some(t) = plain {
            self.plain_reasoning = true;
            thought(t, on_delta);
        } else if !self.plain_reasoning {
            for piece in delta["reasoning_details"].as_array().into_iter().flatten() {
                let key = match piece["type"].as_str() {
                    Some("reasoning.text") => "text",
                    Some("reasoning.summary") => "summary",
                    _ => continue,
                };
                thought(piece[key].as_str().unwrap_or_default(), on_delta);
            }
        }
        if let Some(t) = delta["content"].as_str() {
            self.text(t, on_delta);
        }
        for call in delta["tool_calls"].as_array().into_iter().flatten() {
            let index = call["index"].as_u64().unwrap_or(0);
            let slot = self.calls.entry(index).or_default();
            if let Some(id) = call["id"].as_str().filter(|id| !id.is_empty()) {
                slot.id = id.to_string();
            }
            slot.name
                .push_str(call["function"]["name"].as_str().unwrap_or_default());
            slot.arguments
                .push_str(call["function"]["arguments"].as_str().unwrap_or_default());
            if let Some(extra) = call.get("extra_content").filter(|e| !e.is_null()) {
                slot.extra = Some(extra.clone());
            }
            if !slot.announced && !slot.name.is_empty() {
                slot.announced = true;
                let id = if slot.id.is_empty() {
                    format!("call-{index}")
                } else {
                    slot.id.clone()
                };
                tool_started(&id, &slot.name, on_delta);
            }
        }
        for piece in delta["reasoning_details"].as_array().into_iter().flatten() {
            merge_reasoning(&mut self.reasoning, piece);
        }
        self.finished(FinishReason::read(choice));
        let usage = &data["usage"];
        if let Some(n) = usage["prompt_tokens"].as_u64() {
            self.out.input_tokens = n;
        }
        if let Some(n) = usage["completion_tokens"].as_u64() {
            self.out.output_tokens = n;
        }
        if let Some(n) = usage["prompt_tokens_details"]["cached_tokens"].as_u64() {
            self.out.cache_read_tokens = n;
        }
        if let Some(n) = usage["prompt_tokens_details"]["cache_write_tokens"].as_u64() {
            self.out.cache_write_tokens = n;
        }
    }

    fn anthropic_usage(&mut self, usage: &Value) {
        if let Some(n) = usage["input_tokens"].as_u64() {
            self.uncached_tokens = n;
        }
        if let Some(n) = usage["cache_read_input_tokens"].as_u64() {
            self.out.cache_read_tokens = n;
        }
        if let Some(n) = usage["cache_creation_input_tokens"].as_u64() {
            self.out.cache_write_tokens = n;
        }
        if let Some(n) = usage["output_tokens"].as_u64() {
            self.out.output_tokens = n;
        }
    }

    fn anthropic(&mut self, data: &Value, on_delta: DeltaSink<'_>) {
        let index = data["index"].as_u64().unwrap_or(0);
        match data["type"].as_str().unwrap_or_default() {
            "message_start" => {
                let message = &data["message"];
                self.anthropic_usage(&message["usage"]);
                self.finished(FinishReason::read(message));
            }
            "content_block_start" => {
                let block = data["content_block"].clone();
                if block["type"] == "tool_use" {
                    tool_started(
                        block["id"].as_str().unwrap_or_default(),
                        block["name"].as_str().unwrap_or_default(),
                        on_delta,
                    );
                    self.calls.insert(
                        index,
                        PartialCall {
                            id: block["id"].as_str().unwrap_or_default().to_string(),
                            name: block["name"].as_str().unwrap_or_default().to_string(),
                            ..PartialCall::default()
                        },
                    );
                }
                if let Some(t) = block["text"].as_str() {
                    self.text(t, on_delta);
                }
                thought(block["thinking"].as_str().unwrap_or_default(), on_delta);
                self.blocks.insert(index, block);
            }
            "content_block_delta" => {
                let delta = &data["delta"];
                if let Some(t) = delta["text"].as_str() {
                    self.text(t, on_delta);
                }
                thought(delta["thinking"].as_str().unwrap_or_default(), on_delta);
                for key in ["text", "thinking", "signature"] {
                    if let Some(part) = delta[key].as_str() {
                        let block = self
                            .blocks
                            .entry(index)
                            .or_insert_with(|| json!({"type": "text"}));
                        append(block, key, part);
                    }
                }
                if let Some(part) = delta["partial_json"].as_str()
                    && let Some(slot) = self.calls.get_mut(&index)
                {
                    slot.arguments.push_str(part);
                }
            }
            "message_delta" => {
                self.finished(FinishReason::read(&data["delta"]));
                self.anthropic_usage(&data["usage"]);
            }
            _ => {}
        }
    }

    fn gemini(&mut self, data: &Value, on_delta: DeltaSink<'_>) {
        let candidate = &data["candidates"][0];
        for part in candidate["content"]["parts"]
            .as_array()
            .into_iter()
            .flatten()
        {
            if let Some(t) = part["text"].as_str() {
                if part["thought"] == true {
                    thought(t, on_delta);
                } else {
                    self.text(t, on_delta);
                }
            }
            let mut part = part.clone();
            if let Some(name) = part["functionCall"]["name"].as_str() {
                let id = part["functionCall"]["id"]
                    .as_str()
                    .map_or_else(local_id, str::to_string);
                tool_started(&id, name, on_delta);
                self.out.tool_calls.push(ToolCall {
                    id,
                    name: name.to_string(),
                    arguments: part["functionCall"]["args"].clone(),
                    extra: None,
                });
            }
            let plain = |p: &Value| {
                p.as_object()
                    .is_some_and(|o| o.len() == 1 && o.contains_key("text"))
            };
            match self.parts.last_mut() {
                Some(last) if plain(last) && plain(&part) => {
                    if let Some(Value::String(text)) = part.get_mut("text").map(Value::take) {
                        append(last, "text", &text);
                    }
                }
                _ => self.parts.push(part),
            }
        }
        self.finished(FinishReason::read(candidate));
        let usage = &data["usageMetadata"];
        if let Some(n) = usage["promptTokenCount"].as_u64() {
            self.out.input_tokens = n;
        }
        if let Some(n) = usage["candidatesTokenCount"].as_u64() {
            self.out.output_tokens = n;
        }
        if let Some(n) = usage["cachedContentTokenCount"].as_u64() {
            self.out.cache_read_tokens = n;
        }
    }

    fn finish(mut self, kind: ProviderKind) -> Result<ChatResponse, ProviderError> {
        let truncated = self.out.truncated();
        for (index, call) in self.calls {
            let arguments = if call.arguments.trim().is_empty() {
                json!({})
            } else {
                match serde_json::from_str(&call.arguments) {
                    Ok(arguments) => arguments,
                    // The limit cut this call off part way through.
                    Err(_) if truncated => {
                        self.blocks.remove(&index);
                        continue;
                    }
                    Err(e) => {
                        return Err(ProviderError::Protocol(format!("tool arguments: {e}")));
                    }
                }
            };
            let id = if call.id.is_empty() {
                local_id()
            } else {
                call.id
            };
            if let Some(block) = self.blocks.get_mut(&index) {
                block["id"] = json!(id);
                block["input"] = arguments.clone();
            }
            self.out.tool_calls.push(ToolCall {
                id,
                name: call.name,
                arguments,
                extra: call.extra,
            });
        }
        match kind {
            ProviderKind::Anthropic => {
                self.out.input_tokens =
                    self.uncached_tokens + self.out.cache_read_tokens + self.out.cache_write_tokens;
                let blocks: Vec<Value> = self
                    .blocks
                    .into_values()
                    .filter(|b| match b["type"].as_str() {
                        Some("text") => b["text"].as_str().is_some_and(|t| !t.is_empty()),
                        Some("thinking") => b["signature"].as_str().is_some_and(|s| !s.is_empty()),
                        _ => true,
                    })
                    .collect();
                // Only reasoning needs the blocks back exactly as they came.
                if blocks
                    .iter()
                    .any(|b| b["type"].as_str().is_some_and(|t| t.ends_with("thinking")))
                {
                    self.out.native = Some(Value::Array(blocks));
                }
            }
            ProviderKind::Gemini => {
                if self
                    .parts
                    .iter()
                    .any(|p| !p["thoughtSignature"].is_null() || p["thought"] == true)
                {
                    self.out.native = Some(Value::Array(self.parts));
                }
            }
            ProviderKind::OpenaiCompatible => {
                if !self.reasoning.is_empty() {
                    self.out.native = Some(json!({"reasoning_details": self.reasoning}));
                }
            }
        }
        Ok(self.out)
    }
}

const MIN_RESPONSE_BYTES: usize = 4 * 1024 * 1024;
/// Streamed events cost a few hundred bytes of framing for each output token.
const BYTES_PER_OUTPUT_TOKEN: usize = 512;

#[async_trait]
impl ModelProvider for HttpProvider {
    async fn complete(
        &self,
        request: &ChatRequest,
        on_delta: DeltaSink<'_>,
    ) -> Result<ChatResponse, ProviderError> {
        let (url, body) = self.body(request);
        let response = self
            .authorise(self.client.post(url))
            .json(&body)
            .send()
            .await
            .map_err(|e| ProviderError::Network(e.without_url().to_string()))?;
        let mut response = self.check(response).await?;
        let mut assembler = Assembler::default();
        let mut buffer: Vec<u8> = Vec::new();
        let mut received = 0;
        let limit = MIN_RESPONSE_BYTES
            .max((request.max_tokens as usize).saturating_mul(BYTES_PER_OUTPUT_TOKEN));
        loop {
            let chunk = response
                .chunk()
                .await
                .map_err(|e| ProviderError::Network(e.without_url().to_string()))?;
            let done = chunk.is_none();
            if let Some(chunk) = chunk {
                received += chunk.len();
                if received > limit {
                    return Err(ProviderError::Protocol("response is too large".into()));
                }
                buffer.extend_from_slice(&chunk);
            } else {
                buffer.push(b'\n');
            }
            while let Some(end) = buffer.iter().position(|b| *b == b'\n') {
                let line: Vec<u8> = buffer.drain(..=end).collect();
                let line = String::from_utf8_lossy(&line);
                let Some(data) = line.trim_end().strip_prefix("data:") else {
                    continue;
                };
                let data = data.trim();
                if data == "[DONE]" || data.is_empty() {
                    continue;
                }
                let value: Value = serde_json::from_str(data)
                    .map_err(|e| ProviderError::Protocol(e.to_string()))?;
                assembler.event(self.kind, &value, on_delta)?;
            }
            if done {
                break;
            }
        }
        assembler.finish(self.kind)
    }

    async fn ping(&self) -> Result<String, ProviderError> {
        let path = self.key_check_path.as_deref().unwrap_or("/models");
        let response = self
            .authorise(self.client.get(format!("{}{path}", self.base_url)))
            .timeout(Duration::from_secs(10))
            .send()
            .await
            .map_err(|e| ProviderError::Network(e.without_url().to_string()))?;
        let response = self.check(response).await?;
        if self.key_check_path.is_some() {
            return Ok("Endpoint reachable, API key accepted".to_string());
        }
        let body: Value = response
            .json()
            .await
            .map_err(|e| ProviderError::Protocol(e.without_url().to_string()))?;
        let count = body["data"]
            .as_array()
            .or_else(|| body["models"].as_array())
            .map(Vec::len);
        Ok(match count {
            Some(n) => format!("Endpoint reachable, {n} models listed"),
            None => "Endpoint reachable".to_string(),
        })
    }
}
