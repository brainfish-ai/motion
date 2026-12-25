//! Scene authoring through a single gateway key: multi-step tool loop, image assets,
//! history and the vision review. Every endpoint is a local mock.

use async_trait::async_trait;
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use studio_agent::assets::{AssetDirs, AssetPipeline};
use studio_agent::routing::role_for;
use studio_agent::{
    AgentError, FrameRenderer, FrameSpec, MemoryStore, ModelRef, Role, Routing, SceneHost, Secret,
    SecretStore, propose, secrets,
};
use studio_cmd::{AssetStatus, Studio, TurnRequest, TurnStatus};
use studio_db::{Document, seeds};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const KEY: &str = "sk-test-do-not-leak";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nmotion-studio-test-pixels";

type Handler = Box<dyn FnMut(&Value) -> (String, String) + Send>;

struct Mock {
    url: String,
    requests: Arc<Mutex<Vec<(String, Value)>>>,
}

impl Mock {
    fn chats(&self) -> Vec<Value> {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, body)| body.get("modalities").is_none())
            .map(|(_, body)| body.clone())
            .collect()
    }

    fn images(&self) -> Vec<Value> {
        self.requests
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, body)| body.get("modalities").is_some())
            .map(|(_, body)| body.clone())
            .collect()
    }

    fn head(&self, index: usize) -> String {
        self.requests.lock().unwrap()[index].0.clone()
    }
}

/// One server for chat and image routes. `handler` sees each request body and returns the
/// content type and body to answer with.
async fn mock(mut handler: Handler) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let requests = Arc::new(Mutex::new(Vec::new()));
    let log = requests.clone();
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let mut data = Vec::new();
            let mut chunk = [0u8; 16384];
            let (head, body) = loop {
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
                    break (head.to_string(), body.to_string());
                }
            };
            let parsed: Value = serde_json::from_str(&body).unwrap_or(Value::Null);
            let (content_type, reply) = handler(&parsed);
            log.lock().unwrap().push((head, parsed));
            let response = format!(
                "HTTP/1.1 200 OK\r\ncontent-type: {content_type}\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{reply}",
                reply.len()
            );
            socket.write_all(response.as_bytes()).await.unwrap();
        }
    });
    Mock { url, requests }
}

fn image_reply() -> (String, String) {
    let url = format!("data:image/png;base64,{}", STANDARD.encode(PNG));
    (
        "application/json".into(),
        json!({
            "choices": [{"message": {"images": [{"type": "image_url", "image_url": {"url": url}}]}}],
            "usage": {"cost": 0.034},
        })
        .to_string(),
    )
}

fn sse(delta: Value) -> (String, String) {
    let events = [
        json!({"choices": [{"delta": delta}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 2000, "completion_tokens": 500}}),
    ];
    let mut body: String = events.iter().map(|e| format!("data: {e}\n\n")).collect();
    body.push_str("data: [DONE]\n\n");
    ("text/event-stream".into(), body)
}

fn calls(list: &[(&str, Value)]) -> (String, String) {
    let tool_calls: Vec<Value> = list
        .iter()
        .enumerate()
        .map(|(i, (name, args))| {
            json!({"index": i, "function": {"name": name, "arguments": args.to_string()}})
        })
        .collect();
    sse(json!({ "tool_calls": tool_calls }))
}

/// The text of a message, whether it was sent as a string or as blocks.
fn text_of(message: &Value) -> String {
    match &message["content"] {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect(),
        _ => String::new(),
    }
}

/// The `assets/` paths the image tool results report, in order.
fn saved_paths(body: &Value) -> Vec<String> {
    body["messages"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|m| m["role"] == "tool")
        .flat_map(|m| {
            text_of(m)
                .split('`')
                .filter(|part| part.starts_with("assets/"))
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .collect()
}

fn scene_ops(paths: &[String]) -> Value {
    json!({
        "title": "Coke ad",
        "reply": "Built a bottle with a label, lights and a camera move.",
        "done": true,
        "ops": [
            {"type": "AddMaterial", "id": "label", "base_color": "#b3261e", "roughness": "0.3",
             "clearcoat": 1, "textures": {"decal": paths[0], "normal": paths[1]}},
            {"type": "AddObject", "id": "bottle", "label": "Coke_Bottle", "material_id": "label",
             "geometry": {"type": "lathe", "points": [[0,0],[0.16,0],[0.18,0.5],[0.06,0.75],[0,0.76]]}},
            {"type": "AddLight", "id": "rim", "kind": "spot", "pos": [1.5, 1.6, -1.4], "target": [0, 0.4, 0]},
            {"type": "AddCamera", "id": "cam_ad", "pos": [0, 0.6, 2.8], "target": [0, 0.4, 0], "focal_mm": 85},
            {"type": "SetActiveCamera", "id": "cam_ad"},
            {"type": "SetEnvironment", "env_rotation": 30, "env_intensity": 1.2},
            {"type": "SetTimeline", "fps": 24, "frames": 120},
            {"type": "SetKeyframe", "object_id": "cam_ad", "property": "cam.pos.z", "frame": 0, "value": 3.2},
            {"type": "SetKeyframe", "object_id": "cam_ad", "property": "cam.pos.z", "frame": 120, "value": 2.4,
             "easing": "ease_out"}
        ]
    })
}

/// Asks for two maps first, then builds the scene with the paths it was told.
fn author() -> Handler {
    let mut chats = 0;
    Box::new(move |body: &Value| {
        if body.get("modalities").is_some() {
            return image_reply();
        }
        chats += 1;
        match chats {
            1 => calls(&[
                (
                    "generate_asset",
                    json!({"kind": "decal", "prompt": "red soda label", "name": "label"}),
                ),
                (
                    "generate_asset",
                    json!({"kind": "normal", "prompt": "condensation droplets", "name": "condensation"}),
                ),
            ]),
            _ => calls(&[("apply_scene_ops", scene_ops(&saved_paths(body)))]),
        }
    })
}

fn scratch() -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "motion-authoring-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    dir
}

fn dirs(root: &std::path::Path) -> AssetDirs {
    AssetDirs {
        cache: root.join(".motion/cache/assets"),
        assets: root.join("assets"),
    }
}

/// The shipped routing with one gateway pointed at `url` and every other endpoint dead.
fn only(gateway: &str, url: &str) -> (Routing, MemoryStore) {
    let mut routing = Routing::default();
    for provider in &mut routing.providers {
        provider.base_url = if provider.id == gateway {
            url.to_string()
        } else {
            "http://127.0.0.1:1/v1".to_string()
        };
    }
    let store = MemoryStore::default();
    let account = secrets::account(routing.provider(gateway).unwrap());
    store.set(&account, &Secret::new(KEY)).unwrap();
    (routing, store)
}

fn empty_studio() -> Studio {
    Studio::open(seeds::load("empty-studio").unwrap()).unwrap()
}

async fn authors_an_ad_with(gateway: &str) {
    let server = mock(author()).await;
    let (routing, store) = only(gateway, &server.url);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };
    let mut studio = empty_studio();
    let host = SceneHost::new(&studio).with_thread(&studio, "thread_main");
    let prompt = "create an ad for coke";
    assert_eq!(role_for(prompt), Role::Planner);

    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        Some(&pipeline),
        prompt,
        &|_| {},
    )
    .await
    .unwrap();

    assert_eq!(
        proposal.target,
        ModelRef {
            provider: gateway.into(),
            model: "anthropic/claude-opus-5.6".into()
        }
    );
    assert_eq!(proposal.assets.len(), 2);
    assert!(proposal.assets.iter().all(|a| {
        a.status == AssetStatus::Generated
            && a.provider == gateway
            && a.model == "google/gemini-nano-banana-3"
    }));
    assert_eq!(proposal.commands.len(), 9);
    assert_eq!(proposal.title.as_deref(), Some("Coke ad"));

    let chats = server.chats();
    assert_eq!(chats.len(), 2, "done=true ends the loop");
    assert_eq!(chats[0]["model"], "anthropic/claude-opus-5.6");
    assert!(chats[0].get("temperature").is_none());
    assert_eq!(chats[0]["max_tokens"], 32_000);
    let tools: Vec<&str> = chats[0]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["function"]["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        tools,
        [
            "apply_scene_ops",
            "generate_asset",
            "generate_asset_batch",
            "generate_svg",
            "vectorize_asset",
            "load_skill"
        ]
    );
    let messages = chats[0]["messages"].as_array().unwrap();
    assert!(text_of(&messages[0]).contains("AddObject"));
    assert!(text_of(messages.last().unwrap()).contains("\"lights\""));
    assert!(server.head(0).starts_with("POST /v1/chat/completions"));
    assert!(
        server
            .head(0)
            .contains(&format!("authorization: Bearer {KEY}"))
    );
    assert_eq!(server.images().len(), 2);
    assert_eq!(server.images()[0]["model"], "google/gemini-nano-banana-3");

    let chat_cost = 2.0 * (2000.0 * 4.0 + 500.0 * 20.0) / 1.0e6;
    assert!((proposal.cost_usd - (chat_cost + 0.068)).abs() < 1.0e-9);
    assert!(!format!("{proposal:?}").contains(KEY));

    let turn = studio.run_turn(TurnRequest {
        thread: "thread_main".into(),
        prompt: prompt.into(),
        reply: proposal.reply,
        commands: proposal.commands,
        title: proposal.title,
        provider: gateway.into(),
        verify_source: "test".into(),
        cost_usd: proposal.cost_usd,
        assets: proposal.assets,
        memory: proposal.memory,
        ..TurnRequest::default()
    });
    assert_eq!(turn.status, TurnStatus::Applied, "{}", turn.reply);
    let material = studio.store().material("label").unwrap();
    let textures = material.textures.clone().unwrap();
    assert!(textures.decal.unwrap().starts_with("assets/decal-label-"));
    assert!(
        textures
            .normal
            .unwrap()
            .starts_with("assets/normal-condensation-")
    );
    assert_eq!(
        studio.store().settings.active_camera.as_deref(),
        Some("cam_ad")
    );
    assert_eq!(studio.store().settings.timeline.tracks.len(), 1);
    assert_eq!(
        studio
            .store()
            .settings
            .environment
            .as_ref()
            .unwrap()
            .rotation,
        30.0
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn a_vercel_key_alone_authors_the_scene_and_its_assets() {
    authors_an_ad_with("vercel_gateway").await;
}

#[tokio::test]
async fn an_openrouter_key_alone_authors_the_scene_and_its_assets() {
    authors_an_ad_with("openrouter").await;
}

#[tokio::test]
async fn a_numeric_tweak_with_only_a_gateway_key_reaches_the_fast_fallback() {
    let server = mock(Box::new(|_: &Value| {
        sse(json!({"content": "<motion_op>{\"type\":\"SetPostParam\",\"param\":\"exposure_ev\",\"value\":0.3}</motion_op> Brighter."}))
    }))
    .await;
    let (routing, store) = only("vercel_gateway", &server.url);
    let host = SceneHost::new(&empty_studio());

    let proposal = propose(
        &routing,
        role_for("exposure 0.3"),
        &store,
        &host,
        None,
        "exposure 0.3",
        &|_| {},
    )
    .await
    .unwrap();

    assert_eq!(proposal.target.model, "anthropic/claude-sonnet-5.6");
    assert_eq!(proposal.commands.len(), 1);
    assert_eq!(server.chats().len(), 1);
}

#[tokio::test]
async fn earlier_turns_and_the_scene_are_sent_with_a_new_prompt() {
    let server = mock(Box::new(|_: &Value| {
        calls(&[(
            "apply_scene_ops",
            json!({"reply": "Warmer.", "done": true, "ops": [
                {"type": "SetLightParam", "light": "softbox_key", "param": "kelvin", "value": 3800}
            ]}),
        )])
    }))
    .await;
    let (routing, store) = only("vercel_gateway", &server.url);
    let mut studio = empty_studio();
    let added = studio.run_turn(TurnRequest {
        thread: "thread_main".into(),
        prompt: "add a can".into(),
        reply: "Added a can.".into(),
        commands: serde_json::from_value(json!([
            {"type": "AddObject", "id": "can", "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}}
        ]))
        .unwrap(),
        ..TurnRequest::default()
    });
    assert_eq!(added.status, TurnStatus::Applied);
    let host = SceneHost::new(&studio)
        .with_thread(&studio, "thread_main")
        .with_assets(vec!["assets/sky-dusk.png".into()]);

    propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "warm it up",
        &|_| {},
    )
    .await
    .unwrap();

    let chat = &server.chats()[0];
    let messages = chat["messages"].as_array().unwrap();
    let roles: Vec<&str> = messages
        .iter()
        .map(|m| m["role"].as_str().unwrap())
        .collect();
    assert_eq!(roles, ["system", "user", "assistant", "user"]);
    assert_eq!(text_of(&messages[1]), "add a can");
    let earlier = text_of(&messages[2]);
    assert!(earlier.contains("Added a can.") && earlier.contains("Add can"));
    assert!(!text_of(&messages[0]).contains("Scene snapshot"));
    let asked = text_of(&messages[3]);
    assert!(
        asked.starts_with("warm it up\n\nScene snapshot:"),
        "{asked}"
    );
    for part in [
        "\"id\":\"can\"",
        "\"type\":\"cylinder\"",
        "\"focal_mm\"",
        "\"frames\":144",
        "assets/sky-dusk.png",
    ] {
        assert!(asked.contains(part), "{part}");
    }
}

struct FakeRenderer(Arc<AtomicUsize>);

#[async_trait]
impl FrameRenderer for FakeRenderer {
    async fn render(&self, document: Document, spec: FrameSpec) -> Option<String> {
        assert!(document.objects.iter().any(|o| o.id == "can"));
        assert_eq!((spec.width, spec.height), (960, 540));
        assert_eq!(spec.frame, (document.timeline.frames - 1) / 2);
        self.0.fetch_add(1, Ordering::SeqCst);
        let mut png = std::io::Cursor::new(Vec::new());
        image::RgbImage::new(spec.width / 8, spec.height / 8)
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        Some(format!(
            "data:image/png;base64,{}",
            STANDARD.encode(png.into_inner())
        ))
    }
}

#[tokio::test]
async fn the_vision_reviewer_checks_a_render_once() {
    let mut planner = 0;
    let server = mock(Box::new(move |body: &Value| {
        if body["model"] == "google/gemini-3.8-flash" {
            return sse(json!({"content": "The can has no material; make it brushed metal."}));
        }
        planner += 1;
        match planner {
            1 => calls(&[(
                "apply_scene_ops",
                json!({"reply": "Added a can.", "done": true, "ops": [
                    {"type": "AddObject", "id": "can", "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}}
                ]}),
            )]),
            _ => calls(&[(
                "apply_scene_ops",
                json!({"reply": "Gave the can a metal finish.", "done": true, "ops": [
                    {"type": "AddMaterial", "id": "metal", "metallic": 1, "roughness": 0.3},
                    {"type": "AssignMaterial", "object_id": "can", "material_id": "metal"}
                ]}),
            )]),
        }
    }))
    .await;
    let (routing, store) = only("vercel_gateway", &server.url);
    let renders = Arc::new(AtomicUsize::new(0));
    let host =
        SceneHost::new(&empty_studio()).with_renderer(Arc::new(FakeRenderer(renders.clone())));

    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "a can ad",
        &|_| {},
    )
    .await
    .unwrap();

    assert_eq!(renders.load(Ordering::SeqCst), 1);
    assert_eq!(proposal.commands.len(), 3);
    assert_eq!(proposal.reply, "Gave the can a metal finish.");
    let chats = server.chats();
    assert_eq!(chats.len(), 3);
    let review = &chats[1];
    assert_eq!(
        review["messages"][1]["content"][1]["type"], "image_url",
        "{review}"
    );
    let fix = chats[2]["messages"].as_array().unwrap().last().unwrap();
    assert!(fix["content"].as_str().unwrap().contains("brushed metal"));
}

#[tokio::test]
async fn a_spent_session_budget_stops_before_any_request() {
    let server = mock(author()).await;
    let (routing, store) = only("vercel_gateway", &server.url);
    let host = SceneHost::new(&empty_studio()).with_session_spent(5.0);

    let error = propose(
        &routing,
        Role::Planner,
        &store,
        &host,
        None,
        "create an ad",
        &|_| {},
    )
    .await
    .unwrap_err();

    assert!(matches!(error, AgentError::Budget(_)), "{error}");
    assert!(server.chats().is_empty());
}

#[test]
fn a_version_three_routing_gains_gateway_chat_without_losing_choices() {
    let shipped = Routing::default();
    assert_eq!(shipped.version, 11);
    let v3 = |mutate: &dyn Fn(&mut Value)| {
        let mut old = serde_json::to_value(&shipped).unwrap();
        old["version"] = 3.into();
        old.as_object_mut()
            .unwrap()
            .remove("models_without_temperature");
        old["pricing"]
            .as_object_mut()
            .unwrap()
            .retain(|k, _| !k.contains("claude-opus-5.6"));
        for provider in old["providers"].as_array_mut().unwrap() {
            if provider["id"] == "vercel_gateway" {
                provider["models"] = json!(["google/gemini-nano-banana-3"]);
            }
        }
        old["roles"]["planner"]["fallback"] =
            json!([{"provider": "anthropic", "model": "claude-sonnet-5-6"}]);
        old["roles"]["fast_coder"]["fallback"] = json!([
            {"provider": "featherless", "model": "brainfish/motion-scene-coder-0.5b"},
            {"provider": "anthropic", "model": "claude-sonnet-5-6"}
        ]);
        old["roles"]["vision_reviewer"]["fallback"] = json!([]);
        old["roles"]["planner"]["max_tokens"] = 8192.into();
        old["roles"]["planner"]["turn_budget_usd"] = 0.5.into();
        old["budgets"]["turn_cap_usd"] = 0.5.into();
        old["roles"]["planner"]
            .as_object_mut()
            .unwrap()
            .remove("max_tokens_floor");
        mutate(&mut old);
        serde_json::from_value::<Routing>(old).unwrap().migrate()
    };

    let migrated = v3(&|_| {});
    assert_eq!(migrated.version, 11);
    assert_eq!(migrated.budgets, shipped.budgets);
    for role in [Role::Planner, Role::FastCoder, Role::VisionReviewer] {
        assert_eq!(migrated.roles[&role], shipped.roles[&role], "{role:?}");
    }
    assert!(
        migrated
            .provider("vercel_gateway")
            .unwrap()
            .models
            .contains(&"anthropic/claude-opus-5.6".to_string())
    );
    assert_eq!(
        migrated.pricing["anthropic/claude-opus-5.6"],
        shipped.pricing["anthropic/claude-opus-5.6"]
    );
    assert_eq!(
        migrated.models_without_temperature,
        shipped.models_without_temperature
    );

    let chosen = v3(&|old| {
        old["roles"]["planner"]["fallback"] = json!([]);
        old["roles"]["vision_reviewer"]["provider"] = "ollama".into();
        old["roles"]["vision_reviewer"]["model"] = "gemma4:12b".into();
    });
    assert!(chosen.roles[&Role::Planner].fallback.is_empty());
    assert!(chosen.roles[&Role::VisionReviewer].fallback.is_empty());
}

#[test]
fn a_version_four_planner_gains_headroom_only_while_it_has_the_shipped_cap() {
    let shipped = Routing::default();
    let v4 = |max_tokens: u32| {
        let mut old = serde_json::to_value(&shipped).unwrap();
        old["version"] = 4.into();
        old.as_object_mut().unwrap().remove("image_aspect_ratios");
        old["budgets"]["turn_cap_usd"] = 0.5.into();
        let planner = old["roles"]["planner"].as_object_mut().unwrap();
        planner.remove("max_tokens_floor");
        planner.insert("max_tokens".into(), max_tokens.into());
        planner.insert("turn_budget_usd".into(), 0.5.into());
        serde_json::from_value::<Routing>(old).unwrap().migrate()
    };

    let raised = v4(8192);
    assert_eq!(raised.roles[&Role::Planner], shipped.roles[&Role::Planner]);
    assert_eq!(raised.roles[&Role::Planner].max_tokens, 32_000);
    assert_eq!(raised.image_aspect_ratios, shipped.image_aspect_ratios);

    let chosen = v4(4000);
    assert_eq!(chosen.roles[&Role::Planner].max_tokens, 4000);
    assert_eq!(chosen.roles[&Role::Planner].max_tokens_floor, None);
}

#[test]
fn a_version_five_turn_budget_is_raised_only_while_it_is_the_shipped_one() {
    let v5 = |planner: f64, cap: f64| {
        let mut old = Routing {
            version: 5,
            ..Routing::default()
        };
        old.roles.get_mut(&Role::Planner).unwrap().turn_budget_usd = planner;
        old.budgets.turn_cap_usd = cap;
        let new = old.migrate();
        (
            new.roles[&Role::Planner].turn_budget_usd,
            new.budgets.turn_cap_usd,
        )
    };

    assert_eq!(v5(0.5, 0.5), (1.5, 1.5));
    assert_eq!(v5(0.2, 0.5), (0.2, 1.5));
    assert_eq!(v5(0.5, 0.0), (1.5, 0.0));
    assert_eq!(v5(3.0, 2.0), (3.0, 2.0));
}

fn with_budget(routing: &mut Routing, usd: f64) {
    routing.budgets.turn_cap_usd = usd;
    routing.budgets.session_cap_usd = usd * 10.0;
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .turn_budget_usd = usd;
}

fn add_can() -> (String, String) {
    calls(&[(
        "apply_scene_ops",
        json!({"reply": "Added a can.", "done": true, "ops": [
            {"type": "AddObject", "id": "can", "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}}
        ]}),
    )])
}

/// A reply that spent every output token it was given without calling a tool.
fn cut_off(body: &Value) -> (String, String) {
    let used = body["max_tokens"].as_u64().unwrap();
    let events = [
        json!({"choices": [{"delta": {}, "finish_reason": "length"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 2000, "completion_tokens": used}}),
    ];
    let body: String = events.iter().map(|e| format!("data: {e}\n\n")).collect();
    ("text/event-stream".into(), body)
}

async fn plan(
    routing: &Routing,
    store: &MemoryStore,
) -> Result<studio_agent::Proposal, AgentError> {
    let host = SceneHost::new(&empty_studio());
    propose(
        routing,
        Role::Planner,
        store,
        &host,
        None,
        "create a can ad",
        &|_| {},
    )
    .await
}

#[tokio::test]
async fn both_gateways_are_sent_the_configured_output_cap() {
    for gateway in ["vercel_gateway", "openrouter"] {
        for configured in [32_000, 12_345] {
            let server = mock(Box::new(|_: &Value| add_can())).await;
            let (mut routing, store) = only(gateway, &server.url);
            with_budget(&mut routing, 5.0);
            routing.roles.get_mut(&Role::Planner).unwrap().max_tokens = configured;

            plan(&routing, &store).await.unwrap();

            assert_eq!(server.chats()[0]["max_tokens"], configured, "{gateway}");
        }
    }
}

#[tokio::test]
async fn a_cut_off_reply_is_retried_with_a_request_for_a_smaller_batch() {
    let mut served = 0;
    let server = mock(Box::new(move |body: &Value| {
        served += 1;
        if served == 1 {
            cut_off(body)
        } else {
            add_can()
        }
    }))
    .await;
    let (mut routing, store) = only("vercel_gateway", &server.url);
    with_budget(&mut routing, 5.0);
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .max_tokens_on_length = None;

    let proposal = plan(&routing, &store).await.unwrap();

    assert_eq!(proposal.commands.len(), 1);
    assert_eq!(proposal.attempts, 2);
    let retry = server.chats()[1]["messages"].clone();
    let asked = retry.as_array().unwrap().last().unwrap()["content"]
        .as_str()
        .unwrap()
        .to_string();
    assert!(
        asked.contains("cut off at the output token limit"),
        "{asked}"
    );
}

#[tokio::test]
async fn a_cut_off_reply_says_why_instead_of_blaming_the_tool_or_the_budget() {
    let server = mock(Box::new(cut_off)).await;
    let (mut routing, store) = only("vercel_gateway", &server.url);
    with_budget(&mut routing, 0.5);

    let error = plan(&routing, &store).await.unwrap_err().to_string();

    for part in [
        "output token limit before calling a tool",
        "The turn budget lowered the limit from 32000",
        "left no room to retry",
    ] {
        assert!(error.contains(part), "{part}: {error}");
    }
    assert_eq!(server.chats().len(), 1);
    let lowered = server.chats()[0]["max_tokens"].as_u64().unwrap();
    assert!((8192..32_000).contains(&lowered), "{lowered}");

    let server = mock(Box::new(cut_off)).await;
    let (mut routing, store) = only("vercel_gateway", &server.url);
    with_budget(&mut routing, 50.0);

    let error = plan(&routing, &store).await.unwrap_err().to_string();

    assert!(error.contains("Raise `max_tokens`"), "{error}");
    let sent: Vec<u64> = server
        .chats()
        .iter()
        .map(|c| c["max_tokens"].as_u64().unwrap())
        .collect();
    assert_eq!(
        sent,
        [32_000, 64_000, 32_000, 32_000, 32_000],
        "the first try, one larger retry and three smaller batches"
    );
}

/// The output sizes of a live two-step build, at the shipped price and budgets.
#[tokio::test]
async fn the_shipped_budget_sends_the_full_cap_on_both_steps_of_a_build() {
    let mut served = 0;
    let server = mock(Box::new(move |_: &Value| {
        served += 1;
        let (output, done) = if served == 1 {
            (14_292, false)
        } else {
            (7_416, true)
        };
        let args = json!({"reply": "Built.", "done": done, "ops": [
            {"type": "AddObject", "id": format!("can_{served}"),
             "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}}
        ]});
        let events = [
            json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "function":
                {"name": "apply_scene_ops", "arguments": args.to_string()}}]}}]}),
            json!({"choices": [], "usage": {"prompt_tokens": 6405, "completion_tokens": output}}),
        ];
        let body: String = events.iter().map(|e| format!("data: {e}\n\n")).collect();
        ("text/event-stream".into(), body)
    }))
    .await;
    let (routing, store) = only("vercel_gateway", &server.url);

    let proposal = plan(&routing, &store).await.unwrap();

    assert_eq!(proposal.commands.len(), 2);
    assert_eq!(proposal.reply, "Built.");
    let sent: Vec<Value> = server
        .chats()
        .iter()
        .map(|c| c["max_tokens"].clone())
        .collect();
    assert_eq!(sent, [json!(32_000), json!(32_000)]);
}

#[test]
fn a_version_nine_routing_gains_skill_caps_and_keeps_its_choices() {
    let shipped = Routing::default();
    let mut old = serde_json::to_value(&shipped).unwrap();
    old["version"] = 9.into();
    old.as_object_mut().unwrap().remove("skills");
    let preview = old["render_preview"].as_object_mut().unwrap();
    for key in [
        "max_review_chars",
        "review_frames",
        "max_sheet_frames",
        "inspect_min_frames",
        "inspect_min_spread",
        "min_text_percent",
    ] {
        preview.remove(key);
    }
    old["render_preview"]["max_per_turn"] = 1.into();
    old["assets"]["svg_gen"]["max_prompt_chars"] = 1234.into();
    old["roles"]["svg_gen"]["model"] = "my/own-svg-model".into();

    let migrated = serde_json::from_value::<Routing>(old.clone())
        .unwrap()
        .migrate();
    assert_eq!(migrated.version, 11);
    assert_eq!(migrated.skills, shipped.skills);
    assert_eq!(
        migrated.render_preview.review_frames,
        shipped.render_preview.review_frames
    );
    assert_eq!(migrated.render_preview.max_per_turn, 1);
    assert_eq!(migrated.assets.svg_gen.max_prompt_chars, 1234);
    assert_eq!(migrated.roles[&Role::SvgGen].model, "my/own-svg-model");
    assert!(migrated.validate().is_ok());

    old["skills"] = json!({"max_loaded_per_turn": 2});
    let partial: Routing = serde_json::from_value(old).unwrap();
    assert_eq!(partial.skills.max_loaded_per_turn, 2);
    assert_eq!(
        partial.skills.max_skill_bytes,
        shipped.skills.max_skill_bytes
    );

    let mut broken = shipped.clone();
    broken.skills.max_skill_bytes = 0;
    assert!(broken.validate().is_err());
    let mut broken = shipped.clone();
    broken.render_preview.max_sheet_frames = broken.render_preview.review_frames - 1;
    assert!(broken.validate().is_err());
    let mut broken = shipped;
    broken.render_preview.inspect_min_spread = 1.5;
    assert!(broken.validate().is_err());
}
