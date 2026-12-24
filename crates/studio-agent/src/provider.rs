//! One streaming interface over the three wire formats.

use crate::routing::{ProviderConfig, ProviderKind};
use crate::secrets::Secret;
use async_trait::async_trait;
use serde_json::{Value, json};
use std::collections::BTreeMap;
use std::time::Duration;

#[derive(Debug, Clone)]
pub struct Message {
    pub from_model: bool,
    pub content: String,
    /// Attached images as `data:` URLs.
    pub images: Vec<String>,
}

impl Message {
    pub fn user(content: impl Into<String>) -> Self {
        Self {
            from_model: false,
            content: content.into(),
            images: Vec::new(),
        }
    }

    pub fn model(content: impl Into<String>) -> Self {
        Self {
            from_model: true,
            ..Self::user(content)
        }
    }
}

#[derive(Debug, Clone)]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub schema: Value,
}

#[derive(Debug, Clone)]
pub struct ChatRequest {
    pub system: String,
    pub messages: Vec<Message>,
    pub model: String,
    /// `None` for models that reject it.
    pub temperature: Option<f64>,
    pub max_tokens: u32,
    pub tools: Vec<ToolSpec>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ToolCall {
    pub name: String,
    pub arguments: Value,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct ChatResponse {
    pub text: String,
    pub tool_calls: Vec<ToolCall>,
    pub input_tokens: u64,
    pub output_tokens: u64,
    /// The reply stopped because it reached the output token limit.
    pub truncated: bool,
}

#[derive(Debug, thiserror::Error)]
pub enum ProviderError {
    #[error("could not reach the endpoint: {0}")]
    Network(String),
    #[error("HTTP {status}: {message}")]
    Status { status: u16, message: String },
    #[error("unexpected response: {0}")]
    Protocol(String),
}

/// Receives streamed text as it arrives.
pub type DeltaSink<'a> = &'a (dyn Fn(&str) + Send + Sync);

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
        })
    }

    fn body(&self, request: &ChatRequest) -> (String, Value) {
        let role = |m: &Message, assistant: &'static str| {
            if m.from_model { assistant } else { "user" }
        };
        match self.kind {
            ProviderKind::OpenaiCompatible => {
                let mut all = vec![json!({"role": "system", "content": request.system})];
                all.extend(request.messages.iter().map(|m| {
                    let content =
                        if m.images.is_empty() {
                            json!(m.content)
                        } else {
                            let mut parts = vec![json!({"type": "text", "text": m.content})];
                            parts.extend(m.images.iter().map(
                                |url| json!({"type": "image_url", "image_url": {"url": url}}),
                            ));
                            json!(parts)
                        };
                    json!({"role": role(m, "assistant"), "content": content})
                }));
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
                (format!("{}/chat/completions", self.base_url), body)
            }
            ProviderKind::Anthropic => {
                let all: Vec<_> = request
                    .messages
                    .iter()
                    .map(|m| {
                        let content = if m.images.is_empty() {
                            json!(m.content)
                        } else {
                            let mut parts: Vec<Value> = m
                                .images
                                .iter()
                                .filter_map(|url| data_parts(url))
                                .map(|(mime, data)| {
                                    json!({"type": "image", "source": {"type": "base64", "media_type": mime, "data": data}})
                                })
                                .collect();
                            parts.push(json!({"type": "text", "text": m.content}));
                            json!(parts)
                        };
                        json!({"role": role(m, "assistant"), "content": content})
                    })
                    .collect();
                let mut body = json!({
                    "model": request.model,
                    "system": request.system,
                    "messages": all,
                    "max_tokens": request.max_tokens,
                    "stream": true,
                });
                if let Some(temperature) = request.temperature {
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
                (format!("{}/messages", self.base_url), body)
            }
            ProviderKind::Gemini => {
                let all: Vec<_> = request
                    .messages
                    .iter()
                    .map(|m| {
                        let mut parts = vec![json!({"text": m.content})];
                        parts.extend(m.images.iter().filter_map(|url| data_parts(url)).map(
                            |(mime, data)| json!({"inline_data": {"mime_type": mime, "data": data}}),
                        ));
                        json!({"role": role(m, "model"), "parts": parts})
                    })
                    .collect();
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
                let url = format!(
                    "{}/models/{}:streamGenerateContent?alt=sse",
                    self.base_url, request.model
                );
                (url, body)
            }
        }
    }
}

/// Accumulates server-sent events from any of the wire formats.
#[derive(Default)]
struct Assembler {
    out: ChatResponse,
    calls: BTreeMap<u64, (String, String)>,
}

impl Assembler {
    fn event(
        &mut self,
        kind: ProviderKind,
        data: &Value,
        on_delta: DeltaSink<'_>,
    ) -> Result<(), ProviderError> {
        if let Some(error) = data.get("error").filter(|e| !e.is_null()) {
            let message = error["message"].as_str().unwrap_or("stream error");
            return Err(ProviderError::Protocol(message.to_string()));
        }
        let text = |t: &str, out: &mut ChatResponse| {
            if !t.is_empty() {
                out.text.push_str(t);
                on_delta(t);
            }
        };
        match kind {
            ProviderKind::OpenaiCompatible => {
                let delta = &data["choices"][0]["delta"];
                if let Some(t) = delta["content"].as_str() {
                    text(t, &mut self.out);
                }
                for call in delta["tool_calls"].as_array().into_iter().flatten() {
                    let slot = self
                        .calls
                        .entry(call["index"].as_u64().unwrap_or(0))
                        .or_default();
                    slot.0
                        .push_str(call["function"]["name"].as_str().unwrap_or_default());
                    slot.1
                        .push_str(call["function"]["arguments"].as_str().unwrap_or_default());
                }
                if data["choices"][0]["finish_reason"] == "length" {
                    self.out.truncated = true;
                }
                if let Some(n) = data["usage"]["prompt_tokens"].as_u64() {
                    self.out.input_tokens = n;
                }
                if let Some(n) = data["usage"]["completion_tokens"].as_u64() {
                    self.out.output_tokens = n;
                }
            }
            ProviderKind::Anthropic => {
                let index = data["index"].as_u64().unwrap_or(0);
                match data["type"].as_str().unwrap_or_default() {
                    "message_start" => {
                        if let Some(n) = data["message"]["usage"]["input_tokens"].as_u64() {
                            self.out.input_tokens = n;
                        }
                    }
                    "content_block_start" if data["content_block"]["type"] == "tool_use" => {
                        let name = data["content_block"]["name"].as_str().unwrap_or_default();
                        self.calls.insert(index, (name.to_string(), String::new()));
                    }
                    "content_block_delta" => {
                        if let Some(t) = data["delta"]["text"].as_str() {
                            text(t, &mut self.out);
                        }
                        if let Some(part) = data["delta"]["partial_json"].as_str()
                            && let Some(slot) = self.calls.get_mut(&index)
                        {
                            slot.1.push_str(part);
                        }
                    }
                    "message_delta" => {
                        if data["delta"]["stop_reason"] == "max_tokens" {
                            self.out.truncated = true;
                        }
                        if let Some(n) = data["usage"]["output_tokens"].as_u64() {
                            self.out.output_tokens = n;
                        }
                    }
                    _ => {}
                }
            }
            ProviderKind::Gemini => {
                for part in data["candidates"][0]["content"]["parts"]
                    .as_array()
                    .into_iter()
                    .flatten()
                {
                    if let Some(t) = part["text"].as_str() {
                        text(t, &mut self.out);
                    }
                    if let Some(name) = part["functionCall"]["name"].as_str() {
                        self.out.tool_calls.push(ToolCall {
                            name: name.to_string(),
                            arguments: part["functionCall"]["args"].clone(),
                        });
                    }
                }
                if data["candidates"][0]["finishReason"] == "MAX_TOKENS" {
                    self.out.truncated = true;
                }
                if let Some(n) = data["usageMetadata"]["promptTokenCount"].as_u64() {
                    self.out.input_tokens = n;
                }
                if let Some(n) = data["usageMetadata"]["candidatesTokenCount"].as_u64() {
                    self.out.output_tokens = n;
                }
            }
        }
        Ok(())
    }

    fn finish(mut self) -> Result<ChatResponse, ProviderError> {
        for (name, arguments) in self.calls.into_values() {
            let arguments = if arguments.trim().is_empty() {
                json!({})
            } else {
                match serde_json::from_str(&arguments) {
                    Ok(arguments) => arguments,
                    // The limit cut this call off part way through.
                    Err(_) if self.out.truncated => continue,
                    Err(e) => {
                        return Err(ProviderError::Protocol(format!("tool arguments: {e}")));
                    }
                }
            };
            self.out.tool_calls.push(ToolCall { name, arguments });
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
        assembler.finish()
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
