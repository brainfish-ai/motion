//! Exercises the providers and the turn loop against a local mock server.

use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use studio_agent::provider::{ChatRequest, ChatResponse, HttpProvider, Message, ModelProvider};
use studio_agent::{
    AgentError, MemoryStore, ModelRef, Role, Routing, SceneHost, Secret, SecretStore, ToolMode,
    propose, secrets,
};
use studio_cmd::Studio;
use studio_db::seeds;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

struct Mock {
    url: String,
    requests: Arc<Mutex<Vec<String>>>,
}

/// Serves the given bodies in order, repeating the last one.
async fn mock(bodies: Vec<String>) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let log = requests.clone();
    tokio::spawn(async move {
        let mut served = 0;
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                let n = socket.read(&mut chunk).await.unwrap();
                data.extend_from_slice(&chunk[..n]);
                let text = String::from_utf8_lossy(&data).to_string();
                let Some((head, body)) = text.split_once("\r\n\r\n") else {
                    continue;
                };
                let length: usize = head
                    .lines()
                    .find_map(|l| {
                        l.to_ascii_lowercase()
                            .strip_prefix("content-length:")
                            .map(|v| v.trim().parse().unwrap())
                    })
                    .unwrap_or(0);
                if body.len() >= length || n == 0 {
                    log.lock().unwrap().push(text);
                    break;
                }
            }
            let body = &bodies[served.min(bodies.len() - 1)];
            served += 1;
            let response = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{body}",
                body.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    Mock { url, requests }
}

fn sse(events: &[Value]) -> String {
    events.iter().map(|e| format!("data: {e}\n\n")).collect()
}

fn openai_text(text: &str) -> String {
    sse(&[
        json!({"choices": [{"delta": {"content": text}}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 1000, "completion_tokens": 100}}),
    ]) + "data: [DONE]\n\n"
}

fn routing_to(provider: &str, url: &str, mode: ToolMode) -> Routing {
    let mut routing = Routing::default();
    routing
        .providers
        .iter_mut()
        .find(|p| p.id == provider)
        .unwrap()
        .base_url = url.to_string();
    let role = routing.roles.get_mut(&Role::FastCoder).unwrap();
    role.provider = provider.to_string();
    role.tool_mode = mode;
    role.fallback.clear();
    routing
}

fn host() -> SceneHost {
    SceneHost::new(&Studio::open(seeds::load("architectural-desk-lamp").unwrap()).unwrap())
}

fn store_with_key(routing: &Routing, provider: &str) -> MemoryStore {
    let store = MemoryStore::default();
    let account = secrets::account(routing.provider(provider).unwrap());
    store.set(&account, &Secret::new("test-key")).unwrap();
    store
}

const ROUGHNESS_OP: &str = r#"<motion_op>{"type":"SetMaterialParam","material":"brass","param":"roughness","value":0.3}</motion_op>"#;

#[tokio::test]
async fn local_model_with_tagged_edits() {
    let server = mock(vec![openai_text(&format!("{ROUGHNESS_OP}\nSofter brass."))]).await;
    let routing = routing_to("ollama", &server.url, ToolMode::XmlFallback);
    let proposal = propose(
        &routing,
        Role::FastCoder,
        &MemoryStore::default(),
        &host(),
        None,
        "soften the brass",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.commands.len(), 1);
    assert_eq!(proposal.reply, "Softer brass.");
    assert_eq!(proposal.cost_usd, 0.0);
    assert!(!server.requests.lock().unwrap()[0].contains("authorization"));
}

#[tokio::test]
async fn retries_until_the_checks_pass() {
    let bad = r#"<motion_op>{"type":"SetModifierParam","object":"dimmer_dial","modifier":"radial_knurl","param":"pitch_mm","value":2.5}</motion_op>"#;
    let server = mock(vec![openai_text(bad), openai_text(ROUGHNESS_OP)]).await;
    let routing = routing_to("ollama", &server.url, ToolMode::XmlFallback);
    let proposal = propose(
        &routing,
        Role::FastCoder,
        &MemoryStore::default(),
        &host(),
        None,
        "coarser",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.attempts, 2);
    assert!(server.requests.lock().unwrap()[1].contains("scene checks failed"));
}

#[tokio::test]
async fn anthropic_tool_call() {
    let events = sse(&[
        json!({"type": "message_start", "message": {"usage": {"input_tokens": 500}}}),
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "name": "apply_scene_ops"}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta",
            "partial_json": "{\"reply\":\"Done\",\"done\":true,\"ops\":[{\"type\":\"SetPostParam\",\"param\":\"ao\",\"value\":\"0.6\"}]}"}}),
        json!({"type": "message_delta", "usage": {"output_tokens": 40}}),
    ]);
    let server = mock(vec![events]).await;
    let routing = routing_to("anthropic", &server.url, ToolMode::NativeJson);
    let secrets = store_with_key(&routing, "anthropic");
    let proposal = propose(
        &routing,
        Role::FastCoder,
        &secrets,
        &host(),
        None,
        "more AO",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.reply, "Done");
    assert!(proposal.cost_usd > 0.0);
    assert!(server.requests.lock().unwrap()[0].contains("x-api-key: test-key"));
}

#[tokio::test]
async fn gemini_function_call() {
    let events = sse(&[json!({
        "candidates": [{"content": {"parts": [{"functionCall": {"name": "apply_scene_ops", "args": {
            "reply": "Warmer", "ops": [{"type": "SetLightParam", "light": "softbox_key", "param": "kelvin", "value": 3800}]
        }}}]}}],
        "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5}
    })]);
    let server = mock(vec![events]).await;
    let routing = routing_to("google", &server.url, ToolMode::NativeJson);
    let secrets = store_with_key(&routing, "google");
    let proposal = propose(
        &routing,
        Role::FastCoder,
        &secrets,
        &host(),
        None,
        "warmer",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.commands.len(), 1);
}

#[tokio::test]
async fn falls_back_when_the_primary_is_down() {
    let server = mock(vec![openai_text(ROUGHNESS_OP)]).await;
    let mut routing = routing_to("ollama", "http://127.0.0.1:1/v1", ToolMode::XmlFallback);
    routing
        .providers
        .iter_mut()
        .find(|p| p.id == "featherless")
        .unwrap()
        .base_url = server.url.clone();
    routing.roles.get_mut(&Role::FastCoder).unwrap().fallback = vec![ModelRef {
        provider: "featherless".into(),
        model: "brainfish/motion-scene-coder-0.5b".into(),
    }];
    let secrets = store_with_key(&routing, "featherless");
    let proposal = propose(
        &routing,
        Role::FastCoder,
        &secrets,
        &host(),
        None,
        "soften",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.target.provider, "featherless");
}

#[tokio::test]
async fn budget_cap_blocks_the_request() {
    let server = mock(vec![openai_text(ROUGHNESS_OP)]).await;
    let mut routing = routing_to("openrouter", &server.url, ToolMode::XmlFallback);
    routing
        .roles
        .get_mut(&Role::FastCoder)
        .unwrap()
        .turn_budget_usd = 0.000_001;
    let secrets = store_with_key(&routing, "openrouter");
    let error = propose(
        &routing,
        Role::FastCoder,
        &secrets,
        &host(),
        None,
        "soften",
        &|_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(error, AgentError::Budget(_)));
    assert!(server.requests.lock().unwrap().is_empty());
}

#[tokio::test]
async fn missing_key_is_reported_as_unavailable() {
    let routing = routing_to("anthropic", "http://127.0.0.1:1/v1", ToolMode::NativeJson);
    let error = propose(
        &routing,
        Role::FastCoder,
        &MemoryStore::default(),
        &host(),
        None,
        "x",
        &|_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(error, AgentError::Unavailable(m) if m.contains("no API key")));
}

#[test]
fn keys_are_bound_to_the_endpoint_host() {
    let mut routing = Routing::default();
    let before = secrets::account(routing.provider("anthropic").unwrap());
    assert_eq!(before, "anthropic@api.anthropic.com");
    routing
        .providers
        .iter_mut()
        .find(|p| p.id == "anthropic")
        .unwrap()
        .base_url = "https://example.test/v1".into();
    assert_ne!(
        secrets::account(routing.provider("anthropic").unwrap()),
        before
    );
    assert_eq!(format!("{:?}", Secret::new("abc")), "[redacted]");
}

#[test]
fn plain_http_is_limited_to_localhost() {
    let mut routing = Routing::default();
    assert_eq!(routing.validate(), Ok(()));
    routing.providers[1].base_url = "http://example.test/v1".into();
    assert!(routing.validate().is_err());
}

fn ask(max_tokens: u32) -> ChatRequest {
    ChatRequest {
        system: "s".into(),
        messages: vec![Message::user("u")],
        model: "any/model".into(),
        temperature: None,
        max_tokens,
        ..ChatRequest::default()
    }
}

async fn complete(provider: &str, body: String, max_tokens: u32) -> Result<ChatResponse, String> {
    let server = mock(vec![body]).await;
    let mut routing = Routing::default();
    let config = routing
        .providers
        .iter_mut()
        .find(|p| p.id == provider)
        .unwrap();
    config.base_url = server.url.clone();
    HttpProvider::new(config, None)
        .unwrap()
        .complete(&ask(max_tokens), &|_| {})
        .await
        .map_err(|e| e.to_string())
}

#[tokio::test]
async fn every_wire_format_reports_a_reply_cut_off_at_the_limit() {
    let cut_openai = sse(&[json!({"choices": [{"delta": {"tool_calls": [{"index": 0,
        "function": {"name": "apply_scene_ops", "arguments": "{\"ops\": [{\"ty"}}]},
        "finish_reason": "length"}]})]);
    let cut_anthropic = sse(&[
        json!({"type": "content_block_start", "index": 0, "content_block": {"type": "tool_use", "name": "apply_scene_ops"}}),
        json!({"type": "content_block_delta", "index": 0, "delta": {"type": "input_json_delta", "partial_json": "{\"op"}}),
        json!({"type": "message_delta", "delta": {"stop_reason": "max_tokens"}, "usage": {"output_tokens": 9}}),
    ]);
    let cut_gemini =
        sse(&[json!({"candidates": [{"content": {"parts": []}, "finishReason": "MAX_TOKENS"}]})]);
    for (provider, body) in [
        ("vercel_gateway", cut_openai),
        ("anthropic", cut_anthropic),
        ("google", cut_gemini),
    ] {
        let response = complete(provider, body, 100).await.unwrap();
        assert!(response.truncated(), "{provider}");
        assert!(response.tool_calls.is_empty(), "{provider}");
    }

    let done = complete("vercel_gateway", openai_text("ok"), 100)
        .await
        .unwrap();
    assert!(!done.truncated());
}

#[tokio::test]
async fn a_large_output_cap_leaves_room_for_a_long_reasoning_stream() {
    let delta = sse(&[json!({"choices": [{"delta": {"reasoning": "x".repeat(200)}}]})]);
    let body = delta.repeat(5 * 1024 * 1024 / delta.len()) + &openai_text("ok");

    let response = complete("vercel_gateway", body.clone(), 32_000).await;
    assert_eq!(response.unwrap().text, "ok");
    let error = complete("vercel_gateway", body, 1_000).await.unwrap_err();
    assert!(error.contains("too large"), "{error}");
}
