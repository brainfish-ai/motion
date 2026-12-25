//! Asset generation against local mock gateways. No test reaches a real service.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use studio_agent::assets::{self, AssetBatchRequest, AssetDirs, AssetPipeline, AssetRequest};
use studio_agent::routing::ImageEndpoint;
use studio_agent::{
    MemoryStore, ModelRef, Role, Routing, SceneHost, Secret, SecretStore, ToolMode, propose,
    secrets,
};
use studio_cmd::{AssetKind, AssetStatus, Studio};
use studio_db::seeds;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const KEY: &str = "sk-test-do-not-leak";
const PNG: &[u8] = b"\x89PNG\r\n\x1a\nmotion-studio-test-pixels";

struct Mock {
    url: String,
    requests: Arc<Mutex<Vec<String>>>,
}

impl Mock {
    fn count(&self) -> usize {
        self.requests.lock().unwrap().len()
    }

    fn head(&self, index: usize) -> String {
        let requests = self.requests.lock().unwrap();
        requests[index].split_once("\r\n\r\n").unwrap().0.into()
    }

    fn body(&self, index: usize) -> Value {
        let requests = self.requests.lock().unwrap();
        serde_json::from_str(requests[index].split_once("\r\n\r\n").unwrap().1).unwrap()
    }
}

/// Serves the given status and body pairs in order, repeating the last one.
async fn mock(replies: Vec<(u16, Vec<u8>)>) -> Mock {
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
            let (status, body) = &replies[served.min(replies.len() - 1)];
            served += 1;
            let head = format!(
                "HTTP/1.1 {status} Mock\r\ncontent-length: {}\r\nconnection: close\r\n\r\n",
                body.len()
            );
            socket.write_all(head.as_bytes()).await.unwrap();
            socket.write_all(body).await.unwrap();
        }
    });
    Mock { url, requests }
}

fn data_url() -> String {
    format!("data:image/png;base64,{}", STANDARD.encode(PNG))
}

fn ok(body: Value) -> (u16, Vec<u8>) {
    (200, body.to_string().into_bytes())
}

fn chat_image(image: Value) -> (u16, Vec<u8>) {
    ok(json!({
        "choices": [{"message": {"role": "assistant", "content": "", "images": [image]}}],
        "usage": {"prompt_tokens": 20, "completion_tokens": 1120, "cost": 0.0336},
    }))
}

fn image_url_reply() -> (u16, Vec<u8>) {
    chat_image(json!({"type": "image_url", "image_url": {"url": data_url()}}))
}

fn scratch() -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "motion-assets-{}-{}",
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

/// The shipped routing with both gateways pointed at local servers.
fn gateways(vercel: &str, openrouter: &str) -> Routing {
    let mut routing = Routing::default();
    for (id, url) in [("vercel_gateway", vercel), ("openrouter", openrouter)] {
        let provider = routing.providers.iter_mut().find(|p| p.id == id).unwrap();
        provider.base_url = url.to_string();
    }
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

fn request(prompt: &str) -> AssetRequest {
    AssetRequest {
        kind: AssetKind::Albedo,
        prompt: prompt.into(),
        name: Some("walnut".into()),
        width: 1024,
        height: 1024,
        seed: None,
        refs: Vec::new(),
    }
}

fn default_model(routing: &Routing) -> String {
    routing.roles[&Role::AssetGen].model.clone()
}

#[tokio::test]
async fn sends_the_gateway_request_and_saves_the_image() {
    let server = mock(vec![image_url_reply()]).await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("oiled walnut"), 1.0).await;

    assert_eq!(step.status, AssetStatus::Generated, "{:?}", step.message);
    assert_eq!(step.provider, "vercel_gateway");
    assert_eq!(step.model, default_model(&routing));
    assert_eq!(step.cost_usd, Some(0.0336));
    let path = step.path.unwrap();
    assert!(path.starts_with("assets/albedo-walnut-") && path.ends_with(".png"));
    assert_eq!(std::fs::read(root.join(&path)).unwrap(), PNG);
    assert_eq!(
        std::fs::read_dir(root.join(".motion/cache/assets"))
            .unwrap()
            .count(),
        1
    );
    assert!(
        assets::preview_data_url(&dirs(&root), &path)
            .unwrap()
            .starts_with("data:image/png;base64,")
    );

    let head = server.head(0);
    assert!(head.starts_with("POST /v1/chat/completions"));
    assert!(head.contains(&format!("authorization: Bearer {KEY}")));
    let body = server.body(0);
    assert_eq!(body["model"], default_model(&routing));
    assert_eq!(body["modalities"], json!(["image", "text"]));
    assert_eq!(body["stream"], false);
    assert_eq!(body["max_tokens"], 8192);
    assert_eq!(
        body["providerOptions"]["google"]["imageConfig"],
        json!({"aspectRatio": "1:1", "imageSize": "1K"})
    );
    assert!(
        body["messages"][0]["content"]
            .as_str()
            .unwrap()
            .starts_with("oiled walnut")
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn reads_every_image_field_shape() {
    let encoded = STANDARD.encode(PNG);
    let linked = mock(vec![(200, PNG.to_vec())]).await;
    let shapes = [
        chat_image(json!({"b64_json": encoded})),
        chat_image(json!({"image_url": data_url()})),
        ok(
            json!({"choices": [{"message": {"content": [{"type": "image_url", "image_url": {"url": data_url()}}]}}]}),
        ),
        ok(
            json!({"data": [{"b64_json": encoded}], "provider_metadata": {"gateway": {"cost": "0.05"}}}),
        ),
        chat_image(json!({"image_url": {"url": format!("{}/file.png", linked.url)}})),
    ];
    for (index, reply) in shapes.into_iter().enumerate() {
        let server = mock(vec![reply]).await;
        let routing = gateways(&server.url, &server.url);
        let store = keys(&routing, &["vercel_gateway"]);
        let root = scratch();
        let pipeline = AssetPipeline {
            routing: &routing,
            secrets: &store,
            dirs: dirs(&root),
        };
        let step = pipeline.generate(&request("walnut"), 1.0).await;
        assert_eq!(step.status, AssetStatus::Generated, "shape {index}");
        assert_eq!(std::fs::read(root.join(step.path.unwrap())).unwrap(), PNG);
        if index == 3 {
            assert_eq!(step.cost_usd, Some(0.05));
        }
        std::fs::remove_dir_all(root).unwrap();
    }
    assert_eq!(linked.count(), 1);
    assert!(!linked.head(0).to_lowercase().contains("authorization"));
}

#[tokio::test]
async fn identical_requests_reuse_the_cache() {
    let server = mock(vec![image_url_reply()]).await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let first = pipeline.generate(&request("oiled walnut"), 1.0).await;
    let second = pipeline.generate(&request("  oiled   walnut "), 0.0).await;

    assert_eq!(server.count(), 1);
    assert_eq!(second.status, AssetStatus::Cached);
    assert_eq!(second.cost_usd, Some(0.0));
    assert_eq!(second.path, first.path);

    // A cached image is real, so it is served even after the key is removed.
    let without_key = MemoryStore::default();
    let offline = AssetPipeline {
        routing: &routing,
        secrets: &without_key,
        dirs: dirs(&root),
    };
    let third = offline.generate(&request("oiled walnut"), 1.0).await;
    assert_eq!(third.status, AssetStatus::Cached);

    let mut seeded = request("oiled walnut");
    seeded.seed = Some(7);
    assert_eq!(
        pipeline.generate(&seeded, 1.0).await.status,
        AssetStatus::Generated
    );
    assert_eq!(server.count(), 2);
    assert_eq!(server.body(1)["seed"], 7);
    std::fs::remove_dir_all(root).unwrap();
}

/// What a gateway returns for a 2:1 request: a 16:9 picture. Red and blue mark the
/// strips above and below the 2:1 middle, green and white its left and right edges.
fn wide_reply() -> (u16, Vec<u8>) {
    let picture = image::RgbImage::from_fn(2720, 1530, |x, y| {
        image::Rgb(match (x, y) {
            (_, ..85) => [255, 0, 0],
            (_, 1445..) => [0, 0, 255],
            (..40, _) => [0, 255, 0],
            (2680.., _) => [255, 255, 255],
            _ => [20, 40, 60],
        })
    });
    let mut png = std::io::Cursor::new(Vec::new());
    picture.write_to(&mut png, image::ImageFormat::Png).unwrap();
    let url = format!(
        "data:image/png;base64,{}",
        STANDARD.encode(png.into_inner())
    );
    chat_image(json!({"type": "image_url", "image_url": {"url": url}}))
}

fn sky(width: u32, height: u32) -> AssetRequest {
    AssetRequest {
        kind: AssetKind::Sky,
        width,
        height,
        ..request("crimson studio")
    }
}

#[tokio::test]
async fn a_panorama_is_saved_at_exactly_the_requested_two_to_one_size() {
    let server = mock(vec![wide_reply()]).await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&sky(2048, 1024), 1.0).await;

    assert_eq!(step.status, AssetStatus::Generated, "{:?}", step.message);
    let body = server.body(0);
    assert_eq!(
        body["providerOptions"]["google"]["imageConfig"],
        json!({"aspectRatio": "16:9", "imageSize": "2K"})
    );
    let prompt = body["messages"][0]["content"].as_str().unwrap();
    for part in [
        "equirectangular panorama",
        "no ceiling trusses",
        "2048x1024",
    ] {
        assert!(prompt.contains(part), "{part}: {prompt}");
    }

    let path = step.path.unwrap();
    let saved = image::open(root.join(&path)).unwrap().into_rgb8();
    assert_eq!(saved.dimensions(), (2048, 1024));
    // The strips above and below are trimmed; both ends of the 360 degree turn remain.
    assert_eq!(saved.get_pixel(1024, 0).0, [20, 40, 60]);
    assert_eq!(saved.get_pixel(1024, 1023).0, [20, 40, 60]);
    assert_eq!(saved.get_pixel(0, 512).0, [0, 255, 0]);
    assert_eq!(saved.get_pixel(2047, 512).0, [255, 255, 255]);

    let again = pipeline.generate(&sky(2048, 1024), 1.0).await;
    assert_eq!(again.status, AssetStatus::Cached);
    assert_eq!(again.path.as_deref(), Some(path.as_str()));
    assert_eq!(server.count(), 1);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn only_a_two_to_one_panorama_is_refitted() {
    let server = mock(vec![image_url_reply()]).await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let square = pipeline.generate(&sky(1024, 1024), 1.0).await;
    assert_eq!(square.status, AssetStatus::Generated);
    assert_eq!(std::fs::read(root.join(square.path.unwrap())).unwrap(), PNG);

    // `PNG` has no real pixels, so a panorama cannot be fitted and nothing is saved.
    let broken = pipeline.generate(&sky(2048, 1024), 1.0).await;
    assert_eq!(broken.status, AssetStatus::Failed);
    assert_eq!(broken.path, None);
    let why = broken.message.unwrap();
    assert!(why.contains("could not be read"), "{why}");
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn falls_back_when_the_primary_has_no_key() {
    let primary = mock(vec![image_url_reply()]).await;
    let fallback = mock(vec![wide_reply()]).await;
    let routing = gateways(&primary.url, &fallback.url);
    let store = keys(&routing, &["openrouter"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let mut wide = request("evening");
    wide.kind = AssetKind::Sky;
    wide.width = 2048;
    let step = pipeline.generate(&wide, 1.0).await;

    assert_eq!(step.status, AssetStatus::Generated);
    assert_eq!(step.provider, "openrouter");
    assert_eq!(primary.count(), 0);
    assert_eq!(
        fallback.body(0)["image_config"],
        json!({"aspect_ratio": "16:9", "image_size": "2K"})
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn falls_back_on_server_and_rate_limit_errors() {
    for status in [500, 429] {
        let primary = mock(vec![(status, b"busy".to_vec())]).await;
        let fallback = mock(vec![image_url_reply()]).await;
        let mut routing = gateways(&primary.url, &fallback.url);
        routing.harness.retry.base_delay_ms = 1;
        let store = keys(&routing, &["vercel_gateway", "openrouter"]);
        let root = scratch();
        let pipeline = AssetPipeline {
            routing: &routing,
            secrets: &store,
            dirs: dirs(&root),
        };

        let step = pipeline.generate(&request("walnut"), 1.0).await;
        assert_eq!(step.status, AssetStatus::Generated);
        assert_eq!(step.provider, "openrouter");
        // The primary is retried before the fallback is tried.
        assert_eq!((primary.count(), fallback.count()), (4, 1));

        // The next identical request must not try the failing primary again.
        let again = pipeline.generate(&request("walnut"), 1.0).await;
        assert_eq!(again.status, AssetStatus::Cached);
        assert_eq!(again.provider, "openrouter");
        assert_eq!((primary.count(), fallback.count()), (4, 1));
        std::fs::remove_dir_all(root).unwrap();
    }
}

#[tokio::test]
async fn a_rate_limited_image_is_retried_on_the_same_model() {
    let primary = mock(vec![(429, b"busy".to_vec()), image_url_reply()]).await;
    let mut routing = gateways(&primary.url, &primary.url);
    routing.harness.retry.base_delay_ms = 1;
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };
    let step = pipeline.generate(&request("walnut"), 1.0).await;
    assert_eq!(step.status, AssetStatus::Generated);
    assert_eq!(step.provider, "vercel_gateway");
    assert_eq!(primary.count(), 2);
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn reports_a_missing_key_without_inventing_an_image() {
    let server = mock(vec![image_url_reply()]).await;
    let routing = gateways(&server.url, &server.url);
    let store = MemoryStore::default();
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("walnut"), 1.0).await;

    assert_eq!(step.status, AssetStatus::NeedsKey);
    assert_eq!(step.path, None);
    assert_eq!(step.cost_usd, None);
    assert_eq!(
        step.message.as_deref(),
        Some("No API key is stored for Vercel AI Gateway or OpenRouter")
    );
    assert!(assets::describe(&[step]).contains("Models & Providers"));
    assert_eq!(server.count(), 0);
    assert!(!root.join("assets").exists());
}

#[tokio::test]
async fn model_provider_and_endpoint_come_only_from_config() {
    let server = mock(vec![image_url_reply()]).await;
    let mut routing = Routing::default();
    let mut provider = routing.provider("openrouter").unwrap().clone();
    provider.id = "lab".into();
    provider.base_url = server.url.clone();
    provider.image_api = None;
    routing.providers.push(provider);
    let role = routing.roles.get_mut(&Role::AssetGen).unwrap();
    role.provider = "lab".into();
    role.model = "acme/imagine-9:batch".into();
    role.fallback.clear();
    let store = keys(&routing, &["lab"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("walnut"), 1.0).await;

    assert_eq!(step.status, AssetStatus::Generated);
    assert_eq!(
        (step.provider.as_str(), step.model.as_str()),
        ("lab", "acme/imagine-9:batch")
    );
    let body = server.body(0);
    assert_eq!(body["model"], "acme/imagine-9:batch");
    assert!(body.get("providerOptions").is_none() && body.get("image_config").is_none());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn temperature_follows_each_providers_config() {
    let primary = mock(vec![(500, b"busy".to_vec())]).await;
    let fallback = mock(vec![image_url_reply()]).await;
    let routing = gateways(&primary.url, &fallback.url);
    let store = keys(&routing, &["vercel_gateway", "openrouter"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    pipeline.generate(&request("walnut"), 1.0).await;

    let omitted = primary.body(0);
    assert!(omitted.get("temperature").is_none());
    assert!(omitted["max_tokens"].is_u64() && omitted["providerOptions"].is_object());
    assert!(fallback.body(0)["temperature"].is_f64());
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn own_key_spend_is_not_reported_as_free() {
    let server = mock(vec![ok(json!({
        "choices": [{"message": {"images": [{"image_url": {"url": data_url()}}]}}],
        "usage": {"cost": 0, "is_byok": true, "market_cost": 0.042831},
        "provider_metadata": {"gateway": {"cost": "0"}},
    }))])
    .await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("walnut"), 1.0).await;

    assert_eq!(step.cost_usd, Some(0.042831));
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn images_route_is_selected_by_config() {
    let server = mock(vec![ok(
        json!({"data": [{"b64_json": STANDARD.encode(PNG)}]}),
    )])
    .await;
    let mut routing = gateways(&server.url, &server.url);
    let provider = routing
        .providers
        .iter_mut()
        .find(|p| p.id == "openrouter")
        .unwrap();
    provider.image_api.as_mut().unwrap().endpoint = ImageEndpoint::ImagesGenerations;
    let store = keys(&routing, &["openrouter"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("walnut"), 1.0).await;

    assert_eq!(step.status, AssetStatus::Generated);
    assert_eq!(step.cost_usd, None, "an unreported price stays unknown");
    assert!(server.head(0).starts_with("POST /v1/images/generations"));
    let body = server.body(0);
    assert_eq!(body["aspect_ratio"], "1:1");
    assert_eq!(body["resolution"], "1K");
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn references_stay_inside_the_asset_folder() {
    let server = mock(vec![image_url_reply()]).await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };
    let first = pipeline.generate(&request("walnut"), 1.0).await;

    for path in ["assets/../secret.png", "/etc/hosts", "assets/missing.png"] {
        let mut bad = request("variation");
        bad.refs = vec![path.into()];
        assert_eq!(
            pipeline.generate(&bad, 1.0).await.status,
            AssetStatus::Failed,
            "{path}"
        );
        assert!(assets::preview_data_url(&dirs(&root), path).is_err());
    }
    assert_eq!(server.count(), 1);

    let mut variation = request("variation");
    variation.refs = vec![first.path.unwrap()];
    pipeline.generate(&variation, 1.0).await;
    assert_eq!(
        server.body(1)["messages"][0]["content"][1]["image_url"]["url"],
        data_url()
    );
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn text_only_replies_are_errors_that_still_count_their_cost() {
    let server = mock(vec![ok(json!({
        "choices": [{"message": {"content": "I can only describe that."}}],
        "usage": {"cost": 0.001},
    }))])
    .await;
    let routing = gateways(&server.url, &server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("walnut"), 1.0).await;

    assert_eq!(step.status, AssetStatus::Failed);
    assert_eq!(step.cost_usd, Some(0.001));
    assert!(step.message.unwrap().contains("no image was returned"));
    assert!(!root.join("assets").exists());

    let broke = pipeline.generate(&request("walnut"), 0.0).await;
    assert!(broke.message.unwrap().contains("budget"));
    assert_eq!(server.count(), 1);
}

#[tokio::test]
async fn the_key_never_appears_in_results_or_config() {
    let echo = format!("bad key {KEY}");
    let primary = mock(vec![(401, echo.clone().into_bytes())]).await;
    let fallback = mock(vec![ok(
        json!({"choices": [{"message": {"content": echo}}]}),
    )])
    .await;
    let routing = gateways(&primary.url, &fallback.url);
    let store = keys(&routing, &["vercel_gateway", "openrouter"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let step = pipeline.generate(&request("walnut"), 1.0).await;

    assert_eq!(step.status, AssetStatus::Failed);
    let shown =
        serde_json::to_string(&step).unwrap() + &assets::describe(std::slice::from_ref(&step));
    assert!(shown.contains("[redacted]"));
    assert!(!shown.contains(KEY));
    assert!(!serde_json::to_string(&routing).unwrap().contains(KEY));
    assert!(!format!("{:?}", Secret::new(KEY)).contains(KEY));
}

fn host() -> SceneHost {
    SceneHost::new(&Studio::open(seeds::load("architectural-desk-lamp").unwrap()).unwrap())
}

fn chat(mut routing: Routing, url: &str, mode: ToolMode) -> Routing {
    let provider = routing
        .providers
        .iter_mut()
        .find(|p| p.id == "ollama")
        .unwrap();
    provider.base_url = url.to_string();
    let role = routing.roles.get_mut(&Role::Planner).unwrap();
    role.provider = "ollama".into();
    role.model = "local-planner".into();
    role.tool_mode = mode;
    role.fallback = Vec::<ModelRef>::new();
    routing
}

fn stream(delta: Value) -> (u16, Vec<u8>) {
    let event = json!({"choices": [{"delta": delta}]});
    (
        200,
        format!("data: {event}\n\ndata: [DONE]\n\n").into_bytes(),
    )
}

fn call(name: &str, arguments: Value) -> Value {
    json!({"tool_calls": [{"index": 0, "function": {"name": name, "arguments": arguments.to_string()}}]})
}

#[tokio::test]
async fn the_agent_is_told_the_saved_path_before_it_edits() {
    let images = mock(vec![image_url_reply()]).await;
    let model = mock(vec![
        stream(call(
            "generate_asset",
            json!({"kind": "albedo", "prompt": "walnut", "name": "walnut"}),
        )),
        stream(call(
            "apply_scene_ops",
            json!({"reply": "Softer brass.", "ops": [
                {"type": "SetMaterialParam", "material": "brass", "param": "roughness", "value": "0.3"}
            ]}),
        )),
    ])
    .await;
    let routing = chat(
        gateways(&images.url, &images.url),
        &model.url,
        ToolMode::NativeJson,
    );
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host(),
        Some(&pipeline),
        "a walnut look",
        &|_| {},
    )
    .await
    .unwrap();

    assert_eq!(proposal.commands.len(), 1);
    assert_eq!(proposal.assets.len(), 1);
    assert_eq!(proposal.cost_usd, 0.0336);
    let path = proposal.assets[0].path.clone().unwrap();
    let tools = model.body(0)["tools"].clone();
    assert_eq!(tools[1]["function"]["name"], "generate_asset");
    let follow_up = model.body(1)["messages"].to_string();
    assert!(follow_up.contains(&path));
    std::fs::remove_dir_all(root).unwrap();
}

#[tokio::test]
async fn a_tagged_request_without_a_key_ends_the_turn_honestly() {
    let tag = r#"<motion_asset>{"kind":"sky","prompt":"dusk"}</motion_asset> Here is your sky."#;
    let model = mock(vec![stream(json!({"content": tag}))]).await;
    let routing = chat(
        gateways(&model.url, &model.url),
        &model.url,
        ToolMode::XmlFallback,
    );
    let store = MemoryStore::default();
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let proposal = propose(
        &routing,
        Role::Planner,
        &store,
        &host(),
        Some(&pipeline),
        "a dusk sky",
        &|_| {},
    )
    .await
    .unwrap();

    assert!(proposal.commands.is_empty());
    assert_eq!(proposal.assets[0].status, AssetStatus::NeedsKey);
    assert!(proposal.reply.starts_with("No sky image was generated"));
    assert!(!proposal.reply.contains("Here is your sky"));
    assert_eq!(model.count(), 1);
}

#[test]
fn recognises_direct_image_requests() {
    let fixture =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/asset-intents.json");
    let cases: Vec<Value> =
        serde_json::from_str(&std::fs::read_to_string(fixture).unwrap()).unwrap();
    for case in cases {
        let prompt = case["prompt"].as_str().unwrap();
        let found = assets::intent(prompt);
        match case["kind"].as_str() {
            None => assert!(found.is_none(), "{prompt}"),
            Some(kind) => {
                let found = found.unwrap_or_else(|| panic!("{prompt}"));
                assert_eq!(found.kind.id(), kind, "{prompt}");
                assert_eq!(json!(found.width), case["width"], "{prompt}");
                assert_eq!(json!(found.height), case["height"], "{prompt}");
            }
        }
    }
}

#[test]
fn migrates_old_routing_without_replacing_choices() {
    let shipped = Routing::default();
    let mut old = serde_json::to_value(&shipped).unwrap();
    let object = old.as_object_mut().unwrap();
    object.remove("version");
    object.remove("model_labels");
    old["roles"]["asset_gen"]["provider"] = "openrouter".into();
    old["roles"]["asset_gen"]["model"] = "my/own-model".into();
    old["providers"]
        .as_array_mut()
        .unwrap()
        .retain(|p| p["id"] != "vercel_gateway");
    let migrated = serde_json::from_value::<Routing>(old).unwrap().migrate();

    assert_eq!(migrated.roles[&Role::AssetGen].model, "my/own-model");
    assert!(migrated.provider("vercel_gateway").is_some());
    assert_eq!(migrated.model_labels, shipped.model_labels);

    let mut unassigned = shipped.clone();
    let role = unassigned.roles.get_mut(&Role::AssetGen).unwrap();
    role.provider.clear();
    role.model.clear();
    role.fallback.clear();
    assert!(
        unassigned
            .clone()
            .migrate()
            .chain(Role::AssetGen)
            .is_empty(),
        "clearing the role on this release is a choice"
    );
}

#[test]
fn migration_fills_request_options_without_overriding() {
    let shipped = Routing::default();
    let omit = |routing: &Routing| {
        let api = routing.provider("vercel_gateway").unwrap().image_api;
        api.unwrap().omit_temperature
    };
    let mut saved = shipped.clone();
    saved.version = 2;
    let gateway = saved
        .providers
        .iter_mut()
        .find(|p| p.id == "vercel_gateway")
        .unwrap();
    gateway.image_api.as_mut().unwrap().omit_temperature = None;
    let role = saved.roles.get_mut(&Role::AssetGen).unwrap();
    role.provider.clear();
    role.model.clear();
    role.fallback.clear();

    let migrated = saved.clone().migrate();
    assert_eq!(migrated.version, shipped.version);
    assert_eq!(omit(&migrated), Some(true));
    assert!(migrated.chain(Role::AssetGen).is_empty());
    assert_eq!(
        migrated.provider("openrouter"),
        shipped.provider("openrouter")
    );

    let index = saved
        .providers
        .iter()
        .position(|p| p.id == "vercel_gateway")
        .unwrap();
    let mut explicit = saved.clone();
    explicit.providers[index]
        .image_api
        .as_mut()
        .unwrap()
        .omit_temperature = Some(false);
    assert_eq!(omit(&explicit.migrate()), Some(false));

    let mut proxied = saved;
    proxied.providers[index].base_url = "https://proxy.example/v1".into();
    assert_eq!(omit(&proxied.migrate()), None);
}

#[tokio::test]
async fn batch_generates_style_seed_first_and_respects_config_caps() {
    use studio_agent::AssetBatchRequest;
    let server = mock(vec![
        chat_image(json!({"type": "image_url", "image_url": {"url": data_url()}})),
        chat_image(json!({"type": "image_url", "image_url": {"url": data_url()}})),
        chat_image(json!({"type": "image_url", "image_url": {"url": data_url()}})),
        chat_image(json!({"type": "image_url", "image_url": {"url": data_url()}})),
        chat_image(json!({"type": "image_url", "image_url": {"url": data_url()}})),
    ])
    .await;
    let mut routing = gateways(&server.url, &server.url);
    routing.assets.max_per_turn = 20;
    routing.assets.max_batch_size = 10;
    routing.assets.max_refs = 2;
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let steps = pipeline
        .generate_batch(
            &AssetBatchRequest {
                style_seed: Some(request("editorial ink style seed")),
                seed_ref: None,
                items: vec![
                    AssetRequest {
                        name: Some("plate-a".into()),
                        ..request("studio mascot waving")
                    },
                    AssetRequest {
                        name: Some("plate-b".into()),
                        ..request("studio mascot sketching")
                    },
                ],
            },
            5.0,
            routing.assets.max_per_turn,
        )
        .await;

    assert_eq!(steps.len(), 3);
    assert!(
        steps
            .iter()
            .all(|s| s.status == AssetStatus::Generated && s.path.is_some()),
        "{steps:?}"
    );
    // First call had no reference image; subsequent batch items received the seed plate.
    assert!(
        server.body(0)["messages"][0]["content"].is_string(),
        "seed request should be plain text"
    );
    for idx in [1, 2] {
        let body = server.body(idx);
        let parts = body["messages"][0]["content"]
            .as_array()
            .expect("batch item should include seed ref image part");
        assert!(
            parts.iter().any(|p| p["type"] == "image_url"),
            "missing seed ref in request {idx}"
        );
    }

    // Reports dropped items beyond remaining_turn_slots cap from config.
    let limited = pipeline
        .generate_batch(
            &AssetBatchRequest {
                style_seed: None,
                seed_ref: steps[0].path.clone(),
                items: vec![request("one"), request("two"), request("three")],
            },
            5.0,
            2,
        )
        .await;
    assert_eq!(limited.len(), 3);
    assert_eq!(
        limited
            .iter()
            .filter(|s| s.status == AssetStatus::Generated)
            .count(),
        2
    );
    assert_eq!(limited[2].status, AssetStatus::Failed);
    assert!(
        limited[2]
            .message
            .as_deref()
            .is_some_and(|m| m.contains("Dropped")),
        "{:?}",
        limited[2].message
    );

    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn omitted_size_uses_configured_default_size_not_hardcoded_1024() {
    let server = mock(vec![image_url_reply()]).await;
    let mut routing = gateways(&server.url, &server.url);
    routing.assets.default_size = 512;
    routing.assets.max_edge = 768;
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };

    let req: AssetRequest = serde_json::from_value(json!({
        "prompt": "editorial line art badge",
        "kind": "albedo"
    }))
    .unwrap();
    assert_eq!((req.width, req.height), (0, 0));
    let step = pipeline.generate(&req, 1.0).await;
    assert_eq!(step.status, AssetStatus::Generated, "{:?}", step.message);

    // Direct intent path also emits 0 so routing.assets.default_size (512) applies under max_edge (768).
    let direct = assets::intent("generate a wood texture").unwrap();
    assert_eq!((direct.width, direct.height), (0, 0));
    let direct_step = pipeline.generate(&direct, 1.0).await;
    assert_eq!(
        direct_step.status,
        AssetStatus::Generated,
        "{:?}",
        direct_step.message
    );
    assert_eq!((direct_step.width, direct_step.height), (512, 512));
    let _ = std::fs::remove_dir_all(root);
}

#[tokio::test]
async fn batch_fails_fast_when_style_seed_fails_and_keeps_seed_ref_first() {
    let fail_server = mock(vec![(400, b"bad request".to_vec())]).await;
    let routing = gateways(&fail_server.url, &fail_server.url);
    let store = keys(&routing, &["vercel_gateway"]);
    let root = scratch();
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };
    let steps = pipeline
        .generate_batch(
            &AssetBatchRequest {
                style_seed: Some(request("seed")),
                seed_ref: None,
                items: vec![request("item-a"), request("item-b")],
            },
            5.0,
            routing.assets.max_per_turn,
        )
        .await;
    assert_eq!(steps.len(), 3);
    assert!(steps.iter().all(|s| s.status == AssetStatus::Failed));
    assert!(
        steps[1]
            .message
            .as_deref()
            .is_some_and(|m| m.contains("style seed failed")),
        "{:?}",
        steps[1].message
    );
    assert_eq!(
        fail_server.count(),
        1,
        "should not call provider for unseeded items"
    );

    // Seed ref stays at index 0 even when refs already meet max_refs.
    let ok_server = mock(vec![image_url_reply()]).await;
    let mut routing = gateways(&ok_server.url, &ok_server.url);
    routing.assets.max_refs = 2;
    let store = keys(&routing, &["vercel_gateway"]);
    let pipeline = AssetPipeline {
        routing: &routing,
        secrets: &store,
        dirs: dirs(&root),
    };
    std::fs::create_dir_all(root.join("assets")).unwrap();
    for name in ["seed.png", "r1.png", "r2.png"] {
        std::fs::write(root.join("assets").join(name), PNG).unwrap();
    }
    let seeded = pipeline
        .generate_batch(
            &AssetBatchRequest {
                style_seed: None,
                seed_ref: Some("assets/seed.png".into()),
                items: vec![AssetRequest {
                    refs: vec!["assets/r1.png".into(), "assets/r2.png".into()],
                    ..request("seeded item")
                }],
            },
            5.0,
            2,
        )
        .await;
    assert_eq!(seeded.len(), 1);
    assert_eq!(
        seeded[0].status,
        AssetStatus::Generated,
        "{:?}",
        seeded[0].message
    );
    let body = ok_server.body(0);
    let parts = body["messages"][0]["content"]
        .as_array()
        .expect("multipart content with refs");
    assert_eq!(parts.iter().filter(|p| p["type"] == "image_url").count(), 2);
    let _ = std::fs::remove_dir_all(root);
}
