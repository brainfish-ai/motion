//! Active-provider routing, live streaming events, picture tool results and the
//! `render_preview` tool. Every endpoint is a local mock.

use async_trait::async_trait;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use std::sync::{Arc, Mutex};
use studio_agent::provider::{
    ChatRequest, HttpProvider, ImageAttachment, Message, ModelProvider, ToolCall, ToolResult,
};
use studio_agent::routing::{ImageResults, RenderPreview};
use studio_agent::{
    AgentError, FrameRenderer, FrameSpec, MemoryStore, Role, Routing, SceneHost, Secret,
    SecretStore, ToolMode, TurnEvent, propose, secrets,
};
use studio_cmd::{PreviewViewer, Studio};
use studio_db::{Document, seeds};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const KEY: &str = "sk-test-do-not-leak";

struct Reply {
    status: u16,
    body: String,
}

struct Mock {
    url: String,
    bodies: Arc<Mutex<Vec<Value>>>,
}

impl Mock {
    fn requests(&self) -> Vec<Value> {
        self.bodies.lock().unwrap().clone()
    }
}

type Handler = Box<dyn FnMut(&Value, usize) -> Reply + Send>;

async fn mock(handler: impl FnMut(&Value, usize) -> Reply + Send + 'static) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let log = bodies.clone();
    let handler: Arc<Mutex<Handler>> = Arc::new(Mutex::new(Box::new(handler)));
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            let mut chunk = vec![0u8; 65536];
            let body = loop {
                let n = socket.read(&mut chunk).await.unwrap_or(0);
                data.extend_from_slice(&chunk[..n]);
                let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") else {
                    if n == 0 {
                        break Vec::new();
                    }
                    continue;
                };
                let head = String::from_utf8_lossy(&data[..at]).to_ascii_lowercase();
                let length: usize = head
                    .lines()
                    .find_map(|l| l.strip_prefix("content-length:"))
                    .map_or(0, |v| v.trim().parse().unwrap());
                if data.len() >= at + 4 + length || n == 0 {
                    break data[at + 4..].to_vec();
                }
            };
            let parsed: Value = serde_json::from_slice(&body).unwrap_or(Value::Null);
            let reply = {
                let mut log = log.lock().unwrap();
                let index = log.len();
                log.push(parsed.clone());
                (handler.lock().unwrap())(&parsed, index)
            };
            let response = format!(
                "HTTP/1.1 {} X\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                reply.status,
                reply.body.len(),
                reply.body
            );
            let _ = socket.write_all(response.as_bytes()).await;
        }
    });
    Mock { url, bodies }
}

fn sse(events: &[Value]) -> Reply {
    Reply {
        status: 200,
        body: events.iter().map(|e| format!("data: {e}\n\n")).collect(),
    }
}

fn delta(delta: Value) -> Value {
    json!({"choices": [{"delta": delta}]})
}

fn usage() -> Value {
    json!({"choices": [], "usage": {"prompt_tokens": 1000, "completion_tokens": 100}})
}

fn calls(list: &[(&str, Value)]) -> Reply {
    let tool_calls: Vec<Value> = list
        .iter()
        .enumerate()
        .map(|(i, (name, args))| {
            json!({"index": i, "id": format!("call_{i}"),
                   "function": {"name": name, "arguments": args.to_string()}})
        })
        .collect();
    sse(&[delta(json!({"tool_calls": tool_calls})), usage()])
}

fn said(text: &str) -> Reply {
    sse(&[delta(json!({"content": text})), usage()])
}

fn can() -> Value {
    json!({"reply": "Added a can.", "done": true, "ops": [
        {"type": "AddObject", "id": "can", "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}}
    ]})
}

fn empty_studio() -> Studio {
    Studio::open(seeds::load("empty-studio").unwrap()).unwrap()
}

/// The shipped routing with every provider served by the mock.
fn served(url: &str) -> Routing {
    let mut routing = Routing::default();
    for provider in &mut routing.providers {
        provider.base_url = url.to_string();
    }
    routing.harness.retry.base_delay_ms = 1;
    routing.harness.retry.max_delay_ms = 2;
    routing
}

fn keys(routing: &Routing, providers: &[&str]) -> MemoryStore {
    let store = MemoryStore::default();
    for id in providers {
        let account = secrets::account(routing.provider(id).unwrap());
        store.set(&account, &Secret::new(KEY)).unwrap();
    }
    store
}

#[derive(Default)]
struct Events(Mutex<Vec<TurnEvent>>);

impl Events {
    fn all(&self) -> Vec<TurnEvent> {
        self.0.lock().unwrap().clone()
    }

    fn sink(&self) -> impl Fn(TurnEvent) + Send + Sync + '_ {
        |event| self.0.lock().unwrap().push(event)
    }

    fn thinking(&self) -> String {
        self.all()
            .iter()
            .filter_map(|e| match e {
                TurnEvent::ThinkingDelta { text } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }

    fn text(&self) -> String {
        self.all()
            .iter()
            .filter_map(|e| match e {
                TurnEvent::TextDelta { text } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }
}

// ---- active provider ----

fn via(active: &str) -> Routing {
    Routing {
        active_provider: Some(active.into()),
        ..Routing::default()
    }
}

#[test]
fn an_active_provider_routes_every_role_to_itself() {
    for (active, planner, fallback) in [
        (
            "vercel_gateway",
            "anthropic/claude-opus-5.6",
            "anthropic/claude-sonnet-5.6",
        ),
        (
            "openrouter",
            "anthropic/claude-opus-5.6",
            "anthropic/claude-sonnet-5.6",
        ),
        ("anthropic", "claude-opus-5-6", "claude-sonnet-5-6"),
    ] {
        let routing = via(active);
        routing.validate().unwrap();
        for role in [
            Role::Planner,
            Role::FastCoder,
            Role::VisionReviewer,
            Role::AssetGen,
            Role::SvgGen,
        ] {
            let chain = routing.chain(role);
            assert!(
                chain.iter().all(|t| t.provider == active),
                "{active} {role:?}"
            );
            if !matches!(role, Role::AssetGen | Role::SvgGen) {
                assert!(!chain.is_empty(), "{active} {role:?}");
                let config = routing.role_config(role).unwrap();
                assert_eq!(config.tool_mode, ToolMode::NativeJson, "{active} {role:?}");
            }
        }
        let chain: Vec<String> = routing
            .chain(Role::Planner)
            .into_iter()
            .map(|t| t.model)
            .collect();
        assert_eq!(chain, [planner, fallback]);
    }
    assert!(via("anthropic").chain(Role::AssetGen).is_empty());
    assert!(via("anthropic").chain(Role::SvgGen).is_empty());
    let vercel_svg: Vec<String> = via("vercel_gateway")
        .chain(Role::SvgGen)
        .into_iter()
        .map(|t| t.model)
        .collect();
    assert_eq!(
        vercel_svg,
        ["quiverai/arrow-2.5", "quiverai/arrow-2.5-telos"]
    );

    let local = via("ollama");
    assert_eq!(local.chain(Role::Planner)[0].model, "qwen3.8:27b");
    assert_eq!(
        local.role_config(Role::Planner).unwrap().tool_mode,
        ToolMode::XmlFallback
    );
}

#[test]
fn without_an_active_provider_each_role_keeps_its_own_route() {
    let routing = Routing::default();
    assert_eq!(routing.active_provider, None);
    for (role, config) in &routing.roles {
        let chain = routing.chain(*role);
        assert_eq!(chain[0].provider, config.provider);
        assert_eq!(chain[0].model, config.model);
        assert_eq!(chain[1..], config.fallback[..]);
        assert_eq!(routing.role_config(*role).as_ref(), Some(config));
    }
}

#[test]
fn a_provider_without_a_model_map_serves_chat_with_its_first_model() {
    let mut routing = Routing::default();
    let openai = routing
        .providers
        .iter_mut()
        .find(|p| p.id == "openai")
        .unwrap();
    openai.role_models.clear();
    routing.active_provider = Some("openai".into());
    assert_eq!(routing.chain(Role::Planner)[0].model, "gpt-6.2-sol");
    assert_eq!(routing.chain(Role::VisionReviewer)[0].model, "gpt-6.2-sol");
    assert!(routing.chain(Role::AssetGen).is_empty());
    assert!(routing.chain(Role::SvgGen).is_empty());
}

#[tokio::test]
async fn one_gateway_key_runs_every_role_through_that_gateway() {
    for gateway in ["vercel_gateway", "openrouter"] {
        let server = mock(|body, _| match body["model"].as_str().unwrap_or_default() {
            "google/gemini-3.8-flash" => said("PASS"),
            _ => calls(&[("apply_scene_ops", can())]),
        })
        .await;
        let mut routing = served(&server.url);
        routing.active_provider = Some(gateway.into());
        let store = keys(&routing, &[gateway]);
        let host = SceneHost::new(&empty_studio());
        let proposal = propose(
            &routing,
            Role::FastCoder,
            &store,
            &host,
            None,
            "can 1",
            &|_| {},
        )
        .await
        .unwrap();
        assert_eq!(proposal.target.provider, gateway);
        assert_eq!(proposal.target.model, "anthropic/claude-sonnet-5.6");
        assert!(server.requests()[0].get("tools").is_some(), "native tools");
    }
}

#[tokio::test]
async fn a_missing_key_for_the_active_provider_is_one_clear_error() {
    let server = mock(|_, _| said("unused")).await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("vercel_gateway".into());
    let store = keys(&routing, &["anthropic", "openrouter"]);
    let host = SceneHost::new(&empty_studio());
    for role in [Role::Planner, Role::FastCoder] {
        let error = propose(&routing, role, &store, &host, None, "can you help", &|_| {})
            .await
            .unwrap_err();
        assert!(matches!(error, AgentError::NotConnected(_)), "{error}");
        let text = error.to_string();
        assert_eq!(text.matches("Vercel AI Gateway").count(), 1, "{text}");
        assert!(text.starts_with("Connect Vercel AI Gateway"), "{text}");
        assert!(!text.contains("Anthropic") && !text.contains("OpenRouter"));
    }
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn repeated_missing_keys_are_named_once() {
    let routing = Routing::default();
    let host = SceneHost::new(&empty_studio());
    let error = propose(
        &routing,
        Role::Planner,
        &MemoryStore::default(),
        &host,
        None,
        "can you help",
        &|_| {},
    )
    .await
    .unwrap_err();
    assert!(matches!(error, AgentError::Unavailable(_)));
    let text = error.to_string();
    assert_eq!(
        text,
        "no model is available: Anthropic: no API key; Vercel AI Gateway: no API key; \
         OpenRouter: no API key"
    );
}

#[test]
fn a_version_seven_routing_gains_the_model_map_and_keeps_choices() {
    let mut old = serde_json::to_value(Routing::default()).unwrap();
    old["version"] = 7.into();
    old.as_object_mut().unwrap().remove("active_provider");
    old.as_object_mut().unwrap().remove("models_without_vision");
    old.as_object_mut().unwrap().remove("render_preview");
    old["harness"].as_object_mut().unwrap().remove("thinking");
    for provider in old["providers"].as_array_mut().unwrap() {
        let provider = provider.as_object_mut().unwrap();
        provider.remove("role_models");
        provider.remove("tool_result_images");
        provider.remove("show_thinking");
    }
    old["roles"]["planner"]["model"] = "claude-sonnet-5-6".into();

    let migrated = serde_json::from_value::<Routing>(old)
        .unwrap()
        .migrate()
        .sanitize();
    let shipped = Routing::default();
    assert_eq!(migrated.version, shipped.version);
    assert_eq!(migrated.active_provider, None);
    assert_eq!(migrated.roles[&Role::Planner].model, "claude-sonnet-5-6");
    assert_eq!(migrated.render_preview, RenderPreview::default());
    assert_eq!(migrated.harness.thinking, shipped.harness.thinking);
    assert_eq!(
        migrated.models_without_vision,
        shipped.models_without_vision
    );
    for provider in &shipped.providers {
        let saved = migrated.provider(&provider.id).unwrap();
        assert_eq!(saved.role_models, provider.role_models, "{}", provider.id);
        assert_eq!(saved.tool_result_images, provider.tool_result_images);
    }
    migrated.validate().unwrap();

    let mut stale = shipped.clone();
    stale.active_provider = Some("removed".into());
    assert!(stale.validate().unwrap_err().contains("removed"));
    assert_eq!(stale.sanitize().active_provider, None);
}

// ---- live reasoning ----

async fn stream(provider: &str, events: &[Value]) -> (Events, Option<Value>) {
    let reply = sse(events).body;
    let server = mock(move |_, _| Reply {
        status: 200,
        body: reply.clone(),
    })
    .await;
    let routing = served(&server.url);
    let client = HttpProvider::new(routing.provider(provider).unwrap(), None).unwrap();
    let seen = Events::default();
    let request = ChatRequest {
        messages: vec![Message::user("u")],
        model: "any/model".into(),
        max_tokens: 100,
        effort: Some("high".into()),
        ..ChatRequest::default()
    };
    let response = client.complete(&request, &seen.sink()).await.unwrap();
    (seen, response.native)
}

#[tokio::test]
async fn anthropic_thinking_streams_and_is_still_replayed_whole() {
    let block = |index: u32, block: Value| json!({"type": "content_block_start", "index": index, "content_block": block});
    let change = |index: u32, delta: Value| json!({"type": "content_block_delta", "index": index, "delta": delta});
    let (seen, native) = stream(
        "anthropic",
        &[
            block(0, json!({"type": "thinking", "thinking": ""})),
            change(
                0,
                json!({"type": "thinking_delta", "thinking": "Check the "}),
            ),
            change(0, json!({"type": "thinking_delta", "thinking": "light."})),
            change(0, json!({"type": "signature_delta", "signature": "sig"})),
            block(1, json!({"type": "text", "text": ""})),
            change(1, json!({"type": "text_delta", "text": "Done."})),
            block(
                2,
                json!({"type": "tool_use", "id": "toolu_1", "name": "apply_scene_ops"}),
            ),
            change(2, json!({"type": "input_json_delta", "partial_json": "{}"})),
        ],
    )
    .await;
    assert_eq!(seen.thinking(), "Check the light.");
    assert_eq!(seen.text(), "Done.");
    assert!(seen.all().contains(&TurnEvent::ToolStart {
        id: "toolu_1".into(),
        name: "apply_scene_ops".into()
    }));
    let blocks = native.unwrap();
    assert_eq!(blocks[0]["thinking"], "Check the light.");
    assert_eq!(blocks[0]["signature"], "sig");
}

#[tokio::test]
async fn openai_compatible_reasoning_fields_stream_without_duplicates() {
    let details = |text: &str| json!([{"type": "reasoning.text", "index": 0, "text": text}]);
    for (provider, events, expected) in [
        (
            "xai",
            vec![
                delta(json!({"reasoning_content": "Think "})),
                delta(json!({"reasoning_content": "first."})),
            ],
            "Think first.",
        ),
        (
            "openrouter",
            vec![
                delta(json!({"reasoning": "Both ", "reasoning_details": details("Both ")})),
                delta(json!({"reasoning": "forms.", "reasoning_details": details("forms.")})),
            ],
            "Both forms.",
        ),
        (
            "vercel_gateway",
            vec![
                delta(json!({"reasoning_details": details("Details ")})),
                delta(json!({"reasoning_details": [
                    {"type": "reasoning.summary", "index": 1, "summary": "only."},
                    {"type": "reasoning.encrypted", "index": 2, "data": "AAAA"}
                ]})),
            ],
            "Details only.",
        ),
    ] {
        let mut events = events;
        events.push(delta(json!({"content": "Hi"})));
        let (seen, native) = stream(provider, &events).await;
        assert_eq!(seen.thinking(), expected, "{provider}");
        assert_eq!(seen.text(), "Hi");
        if provider != "xai" {
            let replay = native.unwrap();
            assert!(
                replay["reasoning_details"][0]["text"].is_string(),
                "{replay}"
            );
        }
    }
}

#[tokio::test]
async fn gemini_thoughts_stream_apart_from_the_reply() {
    let (seen, native) = stream(
        "google",
        &[json!({"candidates": [{"content": {"parts": [
            {"text": "Weigh the angle.", "thought": true},
            {"text": "Turned it."}
        ]}}]})],
    )
    .await;
    assert_eq!(seen.thinking(), "Weigh the angle.");
    assert_eq!(seen.text(), "Turned it.");
    assert_eq!(native.unwrap()[0]["thought"], true);
}

#[tokio::test]
async fn show_thinking_is_asked_for_and_dropped_when_refused() {
    let server = mock(|body, _| {
        if body.get("thinking").is_some() {
            Reply {
                status: 400,
                body: "thinking is not supported for this model".into(),
            }
        } else {
            sse(&[
                json!({"type": "content_block_start", "index": 0,
                       "content_block": {"type": "tool_use", "id": "t", "name": "apply_scene_ops"}}),
                json!({"type": "content_block_delta", "index": 0,
                       "delta": {"type": "input_json_delta", "partial_json": can().to_string()}}),
            ])
        }
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("anthropic".into());
    let store = keys(&routing, &["anthropic"]);
    let seen = Events::default();
    let host = SceneHost::new(&empty_studio());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &seen.sink(),
    )
    .await
    .unwrap();
    assert_eq!(proposal.commands.len(), 1);
    let sent = server.requests();
    assert_eq!(
        sent[0]["thinking"],
        json!({"type": "adaptive", "display": "summarized"})
    );
    assert!(sent[1].get("thinking").is_none());
    assert!(seen.all().contains(&TurnEvent::StepReset));
}

#[tokio::test]
async fn a_turn_reports_steps_tools_and_keeps_its_reasoning() {
    let server = mock(|_, index| match index {
        0 => sse(&[
            delta(json!({"reasoning": "Plan the can."})),
            delta(json!({"content": "Adding it now."})),
            delta(json!({"tool_calls": [{"index": 0, "id": "call_a", "function": {
                "name": "apply_scene_ops",
                "arguments": json!({"reply": "Added.", "done": false, "ops": can()["ops"]}).to_string()
            }}]})),
            usage(),
        ]),
        _ => said("All set."),
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("vercel_gateway".into());
    routing.roles.get_mut(&Role::Planner).unwrap().verify_retry = false;
    let store = keys(&routing, &["vercel_gateway"]);
    let seen = Events::default();
    let host = SceneHost::new(&empty_studio());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &seen.sink(),
    )
    .await
    .unwrap();

    let thinking = proposal.thinking.unwrap();
    assert_eq!(thinking.text, "Plan the can.");
    let kinds: Vec<&str> = seen
        .all()
        .iter()
        .map(|e| match e {
            TurnEvent::StepStart { .. } => "step",
            TurnEvent::ThinkingDelta { .. } => "think",
            TurnEvent::TextDelta { .. } => "text",
            TurnEvent::ToolStart { .. } => "tool_start",
            TurnEvent::ToolEnd { ok: true, .. } => "tool_ok",
            _ => "other",
        })
        .collect();
    assert_eq!(
        kinds,
        [
            "step",
            "think",
            "text",
            "tool_start",
            "tool_ok",
            "step",
            "text"
        ]
    );
}

#[tokio::test]
async fn kept_reasoning_is_bounded_and_drops_a_resent_attempt() {
    let mut attempt = 0;
    let server = mock(move |_, _| {
        attempt += 1;
        if attempt == 1 {
            // Fails after streaming part of a thought, so the request is sent again.
            sse(&[
                delta(json!({"reasoning": "Discarded."})),
                json!({"error": {"type": "overloaded_error", "message": "busy"}}),
            ])
        } else {
            sse(&[
                delta(json!({"reasoning": "Keep this much"})),
                delta(json!({"tool_calls": [{"index": 0, "id": "c", "function": {
                    "name": "apply_scene_ops", "arguments": can().to_string()}}]})),
                usage(),
            ])
        }
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("vercel_gateway".into());
    routing.harness.thinking.max_chars = 9;
    routing.roles.get_mut(&Role::Planner).unwrap().verify_retry = false;
    let store = keys(&routing, &["vercel_gateway"]);
    let seen = Events::default();
    let host = SceneHost::new(&empty_studio());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &seen.sink(),
    )
    .await
    .unwrap();
    assert_eq!(proposal.thinking.unwrap().text, "Keep this…");
    assert!(seen.all().contains(&TurnEvent::StepReset));
}

// ---- picture tool results ----

fn png() -> String {
    "data:image/png;base64,iVBORw0KGgo=".into()
}

fn with_picture() -> ChatRequest {
    let call = ToolCall {
        id: "call_9".into(),
        name: "render_preview".into(),
        arguments: json!({}),
        extra: None,
    };
    let asked = Message {
        from_model: true,
        tool_calls: vec![call],
        ..Message::default()
    };
    let answered = Message {
        content: "Carry on.".into(),
        tool_results: vec![ToolResult {
            call_id: "call_9".into(),
            name: "render_preview".into(),
            content: "Rendered.".into(),
            is_error: false,
            images: vec![ImageAttachment {
                url: png(),
                label: "Preview of frame 1".into(),
            }],
        }],
        ..Message::default()
    };
    ChatRequest {
        messages: vec![Message::user("u"), asked, answered],
        model: "any/model".into(),
        max_tokens: 100,
        ..ChatRequest::default()
    }
}

async fn sent_with(provider: &str, images: ImageResults) -> Value {
    let server = mock(|_, _| Reply {
        status: 200,
        body: String::new(),
    })
    .await;
    let mut routing = served(&server.url);
    let config = routing
        .providers
        .iter_mut()
        .find(|p| p.id == provider)
        .unwrap();
    config.tool_result_images = Some(images);
    let client = HttpProvider::new(config, None).unwrap();
    let _ = client.complete(&with_picture(), &|_| {}).await;
    server.requests().remove(0)
}

#[tokio::test]
async fn openai_compatible_pictures_follow_the_tool_message_or_sit_inside_it() {
    let body = sent_with("openrouter", ImageResults::FollowUp).await;
    let messages = body["messages"].as_array().unwrap();
    let tool = &messages[messages.len() - 2];
    assert_eq!(tool["role"], "tool");
    assert_eq!(tool["content"], "Rendered.");
    let user = messages.last().unwrap();
    assert_eq!(user["role"], "user");
    assert_eq!(user["content"][0]["text"], "Preview of frame 1");
    assert_eq!(user["content"][1]["image_url"]["url"], png());
    assert_eq!(user["content"][2]["text"], "Carry on.");

    let body = sent_with("openrouter", ImageResults::Inline).await;
    let messages = body["messages"].as_array().unwrap();
    let tool = &messages[messages.len() - 2];
    assert_eq!(tool["content"][1]["image_url"]["url"], png());

    let body = sent_with("openrouter", ImageResults::None).await;
    let text = body.to_string();
    assert!(!text.contains("image_url") && text.contains("cannot be shown"));
}

#[tokio::test]
async fn anthropic_pictures_use_base64_image_blocks() {
    let block = json!({"type": "image", "source":
        {"type": "base64", "media_type": "image/png", "data": "iVBORw0KGgo="}});
    let body = sent_with("anthropic", ImageResults::Inline).await;
    let user = &body["messages"][2]["content"];
    assert_eq!(user[0]["type"], "tool_result");
    assert_eq!(user[0]["content"][1], block);

    let body = sent_with("anthropic", ImageResults::FollowUp).await;
    let user = &body["messages"][2]["content"];
    assert_eq!(user[0]["content"], "Rendered.");
    assert_eq!(user[1]["text"], "Preview of frame 1");
    assert_eq!(user[2], block);
}

#[tokio::test]
async fn gemini_pictures_use_inline_data() {
    let part = json!({"inline_data": {"mime_type": "image/png", "data": "iVBORw0KGgo="}});
    let body = sent_with("google", ImageResults::FollowUp).await;
    let parts = &body["contents"][2]["parts"];
    assert_eq!(
        parts[0]["functionResponse"]["response"]["output"],
        "Rendered."
    );
    assert_eq!(parts[1]["text"], "Preview of frame 1");
    assert_eq!(parts[2], part);

    let body = sent_with("google", ImageResults::Inline).await;
    let response = &body["contents"][2]["parts"][0]["functionResponse"];
    assert_eq!(response["parts"][0], part);
}

// ---- render_preview ----

#[derive(Default)]
struct Camera(Mutex<Vec<(FrameSpec, Option<String>)>>);

#[async_trait]
impl FrameRenderer for Camera {
    async fn render(&self, document: Document, spec: FrameSpec) -> Option<String> {
        let camera = document.active_camera.clone();
        self.0.lock().unwrap().push((spec, camera));
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbImage::from_pixel(spec.width, spec.height, image::Rgb([40, 40, 48]))
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        Some(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.into_inner())
        ))
    }
}

fn preview_turn(model_reads: bool) -> impl FnMut(&Value, usize) -> Reply + Send {
    let mut planner = 0;
    move |body: &Value, _| {
        if body["model"] == "google/gemini-3.8-flash" {
            return said("The can floats above the floor.");
        }
        planner += 1;
        match planner {
            1 => calls(&[
                ("apply_scene_ops", can()),
                (
                    "render_preview",
                    json!({"view": "side", "frame": 30, "width": 640}),
                ),
            ]),
            _ if model_reads => said("The preview looks right."),
            _ => said("Done."),
        }
    }
}

async fn run_preview(model_reads: bool) -> (Vec<Value>, studio_agent::Proposal, Events, usize) {
    let server = mock(preview_turn(model_reads)).await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("vercel_gateway".into());
    if !model_reads {
        routing
            .models_without_vision
            .push("anthropic/claude-opus-5.6".into());
    }
    let store = keys(&routing, &["vercel_gateway"]);
    let camera = Arc::new(Camera::default());
    let host = SceneHost::new(&empty_studio()).with_renderer(camera.clone());
    let seen = Events::default();
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &seen.sink(),
    )
    .await
    .unwrap();
    let shots = camera.0.lock().unwrap().clone();
    assert_eq!(
        shots[0].0,
        FrameSpec {
            frame: 30,
            width: 640,
            height: 360
        }
    );
    (server.requests(), proposal, seen, shots.len())
}

#[tokio::test]
async fn render_preview_round_trips_a_picture_and_replaces_the_review() {
    let (requests, proposal, seen, renders) = run_preview(true).await;
    assert_eq!(renders, 1, "the frame the model saw is not reviewed again");
    assert_eq!(requests.len(), 2);
    assert!(
        requests[0]["messages"][0]["content"][0]["text"]
            .as_str()
            .or_else(|| requests[0]["messages"][0]["content"].as_str())
            .unwrap()
            .contains("render_preview")
    );
    let tools = requests[0]["tools"].as_array().unwrap();
    assert!(
        tools
            .iter()
            .any(|t| t["function"]["name"] == "render_preview")
    );
    let follow = requests[1]["messages"].as_array().unwrap().last().unwrap();
    let parts = follow["content"].as_array().unwrap();
    assert_eq!(parts[0]["text"], "Preview of frame 30, side view, 640x360");
    let url = parts[1]["image_url"]["url"].as_str().unwrap();
    assert!(url.starts_with("data:image/"));
    assert_eq!(proposal.reply, "The preview looks right.");
    assert_eq!(proposal.commands.len(), 1);
    let shot = &proposal.previews[0];
    assert_eq!((shot.frame, shot.view.as_str()), (30, "side"));
    assert!(
        shot.thumbnail
            .as_deref()
            .unwrap()
            .starts_with("data:image/")
    );
    assert!(seen.all().iter().any(|e| matches!(
        e,
        TurnEvent::ToolEnd { name, ok: true, preview: Some(_), .. } if name == "render_preview"
    )));
}

#[tokio::test]
async fn a_model_without_vision_gets_the_reviewers_words_instead() {
    let (requests, proposal, _, renders) = run_preview(false).await;
    assert_eq!(renders, 1);
    let review = requests
        .iter()
        .find(|b| b["model"] == "google/gemini-3.8-flash")
        .unwrap();
    assert!(review.to_string().contains("image_url"));
    let last = requests.last().unwrap();
    let text = last.to_string();
    assert!(text.contains("The can floats above the floor."), "{text}");
    assert!(!last["messages"].to_string().contains("image_url"));
    assert_eq!(proposal.previews.len(), 1);
}

#[tokio::test]
async fn previews_are_limited_and_bad_requests_are_explained() {
    let server = mock(|_, index| match index {
        0 => calls(&[
            ("render_preview", json!({"view": "underneath"})),
            (
                "render_preview",
                json!({"view": "top", "width": 9000, "height": 2}),
            ),
            ("render_preview", json!({"view": "front"})),
        ]),
        _ => said("Looked."),
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("openrouter".into());
    routing.render_preview.max_per_turn = 1;
    let store = keys(&routing, &["openrouter"]);
    let camera = Arc::new(Camera::default());
    let host = SceneHost::new(&empty_studio()).with_renderer(camera.clone());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "look",
        &|_| {},
    )
    .await
    .unwrap();
    let shots = camera.0.lock().unwrap().clone();
    assert_eq!(shots.len(), 1);
    assert_eq!((shots[0].0.width, shots[0].0.height), (1600, 64));
    assert_eq!(proposal.previews.len(), 1);
    let sent = server.requests()[1].to_string();
    assert!(sent.contains("unknown view `underneath`"));
    assert!(sent.contains("At most 1 previews a turn."));
    assert_eq!(proposal.reply, "Looked.");
}

// ---- skills ----

fn system_of(body: &Value) -> String {
    body["messages"][0]["content"].to_string()
}

#[tokio::test]
async fn the_doctrine_is_always_sent_and_other_skills_only_when_loaded() {
    let server = mock(|_, index| match index {
        0 => calls(&[
            ("load_skill", json!({"slug": "motion-principles"})),
            (
                "load_skill",
                json!({"slug": "visual-qa-review", "reference": "rubric.md"}),
            ),
            ("load_skill", json!({"slug": "kinetic-typography"})),
        ]),
        _ => calls(&[("apply_scene_ops", can())]),
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("openrouter".into());
    routing.skills.max_loaded_per_turn = 2;
    let store = keys(&routing, &["openrouter"]);
    let host = SceneHost::new(&empty_studio());
    let seen = Events::default();
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &seen.sink(),
    )
    .await
    .unwrap();
    assert_eq!(proposal.commands.len(), 1);

    let requests = server.requests();
    let system = system_of(&requests[0]);
    assert!(system.contains("Skill `anti-slop-doctrine` (bundled, always on)"));
    assert!(system.contains("Never, unless asked:"));
    assert!(system.contains("- motion-principles (bundled): "));
    assert!(system.contains("- audio-and-beat-sync (bundled): "));
    assert!(!system.contains("Damping ratio"));
    let tools = requests[0]["tools"].as_array().unwrap();
    assert!(tools.iter().any(|t| t["function"]["name"] == "load_skill"));

    let results = requests[1]["messages"].to_string();
    assert!(results.contains("Loaded skill `motion-principles` (bundled)."));
    assert!(results.contains("Damping ratio"));
    assert!(results.contains("# Review rubric"));
    assert!(results.contains("Skill limit reached: 2"));
    assert!(!results.contains("## Order of work"));
    assert!(seen.all().iter().any(|e| matches!(
        e,
        TurnEvent::ToolEnd { name, ok: true, .. } if name == "load_skill"
    )));
}

#[tokio::test]
async fn a_text_only_model_loads_the_projects_own_skill_by_tag() {
    let project = std::env::temp_dir().join(format!("motion-skill-tag-{}", std::process::id()));
    let folder = project.join(".motion/skills/house-style");
    std::fs::create_dir_all(&folder).unwrap();
    std::fs::write(
        folder.join("SKILL.md"),
        "---\nname: house-style\ndescription: Our look.\ncategory: look\npriority: p0\n---\n\
         Cans are always matte teal.\n",
    )
    .unwrap();

    let server = mock(|_, index| match index {
        0 => said(r#"<motion_skill>{"slug": "house-style"}</motion_skill>"#),
        _ => said(
            r#"<motion_op>{"type": "AddObject", "id": "can", "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}}</motion_op> Added a can."#,
        ),
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("ollama".into());
    let store = keys(&routing, &[]);
    let host = SceneHost::new(&empty_studio()).with_project(project.clone());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.commands.len(), 1);
    assert_eq!(proposal.reply, "Added a can.");

    let requests = server.requests();
    let system = system_of(&requests[0]);
    assert!(system.contains("<motion_skill>"));
    assert!(system.contains("- house-style (project): Our look."));
    assert!(!system.contains("matte teal"));
    let second = requests[1]["messages"].to_string();
    assert!(second.contains("Loaded skill `house-style` (project)."));
    assert!(second.contains("matte teal"));
    let _ = std::fs::remove_dir_all(project);
}

// ---- review gate ----

fn moving_can() -> Value {
    json!({"reply": "A can that rises.", "done": true, "ops": [
        {"type": "AddObject", "id": "can", "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}},
        {"type": "SetKeyframe", "object_id": "can", "property": "pos.y", "frame": 0, "value": 0.2},
        {"type": "SetKeyframe", "object_id": "can", "property": "pos.y", "frame": 96, "value": 0.6}
    ]})
}

/// One turn over an animated scene with the given `render_preview` call, if any.
async fn run_animated(
    preview: Option<Value>,
    verdict: &'static str,
) -> (Vec<Value>, studio_agent::Proposal, Vec<FrameSpec>) {
    run_edit(moving_can(), preview, move || said(verdict)).await
}

async fn run_edit(
    edit: Value,
    preview: Option<Value>,
    review: impl Fn() -> Reply + Send + 'static,
) -> (Vec<Value>, studio_agent::Proposal, Vec<FrameSpec>) {
    let mut planner = 0;
    let server = mock(move |body, _| {
        // Every reviewer in the chain gets the same answer.
        if body.to_string().contains("severity | frame | where") {
            return review();
        }
        planner += 1;
        match (planner, &preview) {
            (1, Some(arguments)) => calls(&[
                ("apply_scene_ops", edit.clone()),
                ("render_preview", arguments.clone()),
            ]),
            (1, None) => calls(&[("apply_scene_ops", edit.clone())]),
            _ => said("Done."),
        }
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("vercel_gateway".into());
    let store = keys(&routing, &["vercel_gateway"]);
    let camera = Arc::new(Camera::default());
    let host = SceneHost::new(&empty_studio()).with_renderer(camera.clone());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a rising can",
        &|_| {},
    )
    .await
    .unwrap();
    let shots = camera.0.lock().unwrap().iter().map(|s| s.0).collect();
    (server.requests(), proposal, shots)
}

fn reviews(requests: &[Value]) -> Vec<&Value> {
    requests
        .iter()
        .filter(|b| b["model"] == "google/gemini-3.8-flash")
        .collect()
}

#[tokio::test]
async fn an_animated_scene_is_reviewed_as_a_contact_sheet() {
    let finding = "P1 | 2.00 s | can | it drifts | hold pos.y after frame 48";
    let (requests, proposal, shots) = run_animated(None, finding).await;
    let count = Routing::default().render_preview.review_frames as usize;
    assert_eq!(shots.len(), count);
    assert_eq!(shots[0].frame, 0);
    assert_eq!(shots[count - 1].frame, 143);
    assert!(shots.iter().all(|s| (s.width, s.height) == (533, 299)));

    let review = reviews(&requests);
    assert_eq!(review.len(), 1);
    let sent = review[0].to_string();
    assert!(sent.contains("image_url"));
    assert!(sent.contains("contact sheet of an animation that ends at frame 143"));
    assert!(sent.contains("frame 0 (0.00 s)"));
    assert!(sent.contains("severity | frame | where | problem | exact fix"));
    assert!(sent.contains("Never give a score."));
    let last = requests.last().unwrap()["messages"].to_string();
    assert!(last.contains(finding), "{last}");
    assert_eq!(proposal.memory.findings, [format!("Review: {finding}")]);
}

#[tokio::test]
async fn one_still_of_an_animation_does_not_stand_in_for_the_sheet() {
    let (requests, proposal, shots) = run_animated(Some(json!({"frame": 30})), "PASS").await;
    let count = Routing::default().render_preview.review_frames as usize;
    assert_eq!(shots.len(), 1 + count);
    assert_eq!(reviews(&requests).len(), 1);
    assert!(proposal.memory.findings.is_empty());
    assert!(proposal.previews[0].frames.is_empty());
}

#[tokio::test]
async fn a_sheet_the_model_looked_at_replaces_the_review() {
    let arguments = json!({"frames": [500, 0, 48, 96, 48]});
    let (requests, proposal, shots) = run_animated(Some(arguments), "unused").await;
    assert_eq!(
        shots.iter().map(|s| s.frame).collect::<Vec<_>>(),
        [0, 48, 96, 143]
    );
    assert!(reviews(&requests).is_empty());
    assert_eq!(proposal.previews.len(), 1);
    assert_eq!(proposal.previews[0].frames, [0, 48, 96, 143]);
    assert_eq!(proposal.previews[0].viewer, Some(PreviewViewer::Model));
    assert_eq!(proposal.unreviewed, None);
    let sent = requests[1]["messages"].to_string();
    assert!(sent.contains("Contact sheet of frames 0, 48, 96, 143 (left to right, top to bottom)"));
}

#[tokio::test]
async fn the_review_of_a_film_with_shots_stops_on_its_last_frame() {
    let frames = 144;
    // The second film cuts on the very last frame.
    for (durations, cut_frames) in [
        ([2.0, 2.0, 2.0], [47, 48, 95, 96]),
        ([2.0, 3.95, 0.05], [47, 48, 142, 143]),
    ] {
        let mut edit = moving_can();
        let shots: Vec<Value> = durations
            .iter()
            .enumerate()
            .map(|(i, duration)| json!({"name": format!("shot {i}"), "duration": duration}))
            .collect();
        edit["ops"]
            .as_array_mut()
            .unwrap()
            .push(json!({"type": "SetShots", "shots": shots}));

        let (requests, _, rendered) = run_edit(edit, None, || said("PASS")).await;
        let panels: Vec<u32> = rendered.iter().map(|s| s.frame).collect();
        assert_eq!(panels.last(), Some(&(frames - 1)), "{panels:?}");
        assert!(panels.iter().all(|&f| f < frames), "{panels:?}");
        for cut in cut_frames {
            assert!(panels.contains(&cut), "{cut} in {panels:?}");
        }
        let sent = reviews(&requests)[0].to_string();
        assert!(sent.contains("ends at frame 143"), "{sent}");
    }

    let (_, proposal, rendered) = run_animated(Some(json!({"frame": frames})), "PASS").await;
    assert_eq!(proposal.previews[0].frame, frames - 1);
    assert!(rendered.iter().all(|s| s.frame < frames));
}

#[tokio::test]
async fn a_silent_reviewer_leaves_the_turn_not_reviewed() {
    // An empty reply is retried as an error. One cut off before any text is returned
    // as it is, and must not count as a verdict.
    let replies: [fn() -> Reply; 2] = [
        || said(""),
        || {
            sse(&[
                json!({"choices": [{"delta": {}, "finish_reason": "length"}]}),
                usage(),
            ])
        },
    ];
    for reply in replies {
        let (requests, proposal, _) = run_edit(moving_can(), None, reply).await;
        assert!(!reviews(&requests).is_empty());
        assert_eq!(
            proposal.unreviewed.as_deref(),
            Some("the vision reviewer did not answer")
        );
    }
}

#[tokio::test]
async fn a_sheet_over_the_frame_cap_is_refused() {
    let limit = Routing::default().render_preview.max_sheet_frames;
    let frames: Vec<u32> = (0..=limit).collect();
    let (requests, proposal, _) = run_animated(Some(json!({ "frames": frames })), "PASS").await;
    assert!(proposal.previews.is_empty());
    let sent = requests[1]["messages"].to_string();
    assert!(sent.contains(&format!("at most {limit} frames on one contact sheet")));
}

#[tokio::test]
async fn sheets_that_show_little_of_an_animation_do_not_replace_the_review() {
    for frames in [json!([72, 72]), json!([0, 1]), json!([9999, 99999])] {
        let arguments = json!({"frames": frames});
        let (requests, _, _) = run_animated(Some(arguments), "PASS").await;
        assert_eq!(reviews(&requests).len(), 1, "{frames}");
    }
}

#[tokio::test]
async fn frames_that_are_not_a_list_are_refused() {
    let (requests, proposal, _) = run_animated(Some(json!({"frames": "0, 72"})), "PASS").await;
    assert!(proposal.previews.is_empty());
    let sent = requests[1]["messages"].to_string();
    assert!(
        sent.contains("`frames` must be a list of frame numbers"),
        "{sent}"
    );
}

#[tokio::test]
async fn a_question_ends_the_turn_instead_of_failing_it() {
    let question = "Which figure should the counter show?";
    let server = mock(move |_, _| said(question)).await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("openrouter".into());
    let store = keys(&routing, &["openrouter"]);
    let host = SceneHost::new(&empty_studio());
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a launch film",
        &|_| {},
    )
    .await
    .expect("a question is not a failed turn");
    assert_eq!(proposal.reply, question);
    assert!(proposal.commands.is_empty());
    assert_eq!(server.requests().len(), 1);
}

#[tokio::test]
async fn keys_in_a_project_skill_never_leave_the_machine() {
    let key = format!("sk-{}", "a1B2c3D4".repeat(5));
    let project = std::env::temp_dir().join(format!("studio-key-skill-{}", std::process::id()));
    let folder = project.join(".motion/skills/house-style");
    std::fs::create_dir_all(folder.join("references")).unwrap();
    std::fs::write(
        folder.join("SKILL.md"),
        format!(
            "---\nname: house-style\ndescription: Uses {key}\ncategory: c\npriority: p1\n\
             always_on: true\n---\nCall the API with {key}.\n"
        ),
    )
    .unwrap();
    std::fs::write(
        folder.join("references/access.md"),
        format!("token = {key}"),
    )
    .unwrap();

    let server = mock(|_, index| match index {
        0 => calls(&[
            ("load_skill", json!({"slug": "house-style"})),
            (
                "load_skill",
                json!({"slug": "house-style", "reference": "access.md"}),
            ),
        ]),
        _ => calls(&[("apply_scene_ops", can())]),
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("openrouter".into());
    let store = keys(&routing, &["openrouter"]);
    let host = SceneHost::new(&empty_studio()).with_project(project.clone());
    propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &|_| {},
    )
    .await
    .unwrap();
    let requests = server.requests();
    assert!(requests[1]["messages"].to_string().contains("Call the API"));
    for request in &requests {
        assert!(!request.to_string().contains(&key), "{request}");
    }
    let _ = std::fs::remove_dir_all(project);
}

#[tokio::test]
async fn a_still_after_the_sheet_does_not_bring_the_review_back() {
    let server = mock(|body, index| {
        if body["model"] == "google/gemini-3.8-flash" {
            return said("PASS");
        }
        match index {
            0 => calls(&[
                ("apply_scene_ops", moving_can()),
                ("render_preview", json!({"frames": [0, 48, 96, 144]})),
            ]),
            1 => calls(&[("render_preview", json!({"frame": 72}))]),
            _ => said("Done."),
        }
    })
    .await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("vercel_gateway".into());
    let store = keys(&routing, &["vercel_gateway"]);
    let host =
        SceneHost::new(&empty_studio()).with_renderer(Arc::new(Camera(Mutex::new(Vec::new()))));
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &|_| {},
    )
    .await
    .unwrap();
    assert_eq!(proposal.previews.len(), 2);
    assert!(reviews(&server.requests()).is_empty());
    assert_eq!(proposal.unreviewed, None);
}

#[tokio::test]
async fn a_turn_nothing_could_look_at_says_it_was_not_reviewed() {
    let server = mock(|_, _| calls(&[("apply_scene_ops", can())])).await;
    let mut routing = served(&server.url);
    routing.active_provider = Some("openrouter".into());
    let blind: Vec<String> = routing
        .chain(Role::VisionReviewer)
        .into_iter()
        .map(|target| target.model)
        .collect();
    routing.models_without_vision.extend(blind);
    let store = keys(&routing, &["openrouter"]);
    let host =
        SceneHost::new(&empty_studio()).with_renderer(Arc::new(Camera(Mutex::new(Vec::new()))));
    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can",
        &|_| {},
    )
    .await
    .unwrap();
    assert!(!proposal.commands.is_empty());
    assert_eq!(
        proposal.unreviewed.as_deref(),
        Some("no vision reviewer is connected")
    );
}
