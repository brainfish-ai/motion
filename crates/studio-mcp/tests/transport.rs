use rmcp::ServiceExt;
use serde_json::{Value, json};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use studio_cmd::Studio;
use studio_db::seeds;
use studio_mcp::{MotionServer, SharedStudio};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

fn server() -> (MotionServer, SharedStudio, Arc<AtomicUsize>) {
    let studio = Arc::new(Mutex::new(
        Studio::open(seeds::load("architectural-desk-lamp").unwrap()).unwrap(),
    ));
    let changes = Arc::new(AtomicUsize::new(0));
    let counter = changes.clone();
    let server = MotionServer::new(
        studio.clone(),
        Arc::new(move || {
            counter.fetch_add(1, Ordering::SeqCst);
        }),
    );
    (server, studio, changes)
}

fn initialize() -> Value {
    json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {
        "protocolVersion": "2025-06-18", "capabilities": {},
        "clientInfo": {"name": "test", "version": "1"},
    }})
}

#[tokio::test]
async fn stdio_style_session_edits_the_scene() {
    let (server, studio, changes) = server();
    let (client, remote) = tokio::io::duplex(1 << 20);
    tokio::spawn(async move {
        let running = server.serve(tokio::io::split(remote)).await.unwrap();
        let _ = running.waiting().await;
    });
    let (read, mut write) = tokio::io::split(client);
    let mut lines = BufReader::new(read).lines();
    let mut send = async |message: Value| {
        write
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
    };

    send(initialize()).await;
    let reply: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
    assert_eq!(reply["result"]["serverInfo"]["name"], "motion-studio");
    send(json!({"jsonrpc": "2.0", "method": "notifications/initialized"})).await;

    send(json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})).await;
    let reply: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
    let names: Vec<&str> = reply["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    assert!(names.contains(&"scene_apply_ops"), "{names:?}");

    send(json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {
        "name": "scene_apply_ops",
        "arguments": {"ops": [{"type": "SetMaterialParam", "material": "brass", "param": "roughness", "value": 0.31}]},
    }}))
    .await;
    let reply: Value = serde_json::from_str(&lines.next_line().await.unwrap().unwrap()).unwrap();
    assert_ne!(reply["result"]["isError"], true, "{reply}");
    assert_eq!(
        studio
            .lock()
            .unwrap()
            .store()
            .material("brass")
            .unwrap()
            .roughness,
        0.31
    );
    {
        let snapshot = studio.lock().unwrap().snapshot();
        let turn = snapshot.turns.last().unwrap();
        assert!(
            snapshot.threads.iter().any(|t| t.id == turn.thread),
            "hidden thread {}",
            turn.thread
        );
    }
    assert_eq!(changes.load(Ordering::SeqCst), 1);
}

#[tokio::test]
async fn http_requires_the_token_and_a_trusted_origin() {
    #[allow(deprecated)]
    let _ = rustls::crypto::ring::default_provider().install_default();
    let (server, _, _) = server();
    let http = studio_mcp::http::serve(server, 0, vec!["tauri://localhost".into()])
        .await
        .unwrap();
    assert!(http.address.ip().is_loopback());
    let client = reqwest::Client::new();
    let post = |token: Option<&str>, origin: Option<&str>| {
        let mut request = client
            .post(http.url())
            .header("accept", "application/json, text/event-stream")
            .json(&initialize());
        if let Some(token) = token {
            request = request.bearer_auth(token);
        }
        if let Some(origin) = origin {
            request = request.header("origin", origin);
        }
        async move { request.send().await.unwrap().status().as_u16() }
    };
    assert_eq!(post(None, None).await, 401);
    assert_eq!(post(Some("wrong"), None).await, 401);
    assert_eq!(
        post(Some(&http.token), Some("https://example.test")).await,
        403
    );
    assert_eq!(post(Some(&http.token), None).await, 200);
    assert_eq!(
        post(Some(&http.token), Some("tauri://localhost")).await,
        200
    );
}
