//! Long sessions and unreliable endpoints: memory, compaction, retries, loop
//! detection, cancel and steer, prompt caching, project notes and native tool
//! replay. Every endpoint is a local mock.

use serde_json::{Value, json};
use std::path::PathBuf;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use studio_agent::provider::{
    ChatRequest, FinishReason, HttpProvider, Message, ModelProvider, ProviderError, ToolSpec,
};
use studio_agent::routing::{EffortStyle, PromptCache};
use studio_agent::{
    ModelRef, Notes, Proposal, Role, Routing, SceneHost, Secret, SecretStore, ToolMode,
    TurnControl, propose, secrets,
};
use studio_cmd::{Studio, TurnMemory, TurnRequest, TurnStatus};
use studio_db::seeds;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

struct Reply {
    status: u16,
    body: String,
    delay: Duration,
}

fn ok(body: String) -> Reply {
    Reply {
        status: 200,
        body,
        delay: Duration::ZERO,
    }
}

fn status(status: u16, message: &str) -> Reply {
    Reply {
        status,
        body: message.to_string(),
        delay: Duration::ZERO,
    }
}

type Handler = Box<dyn FnMut(&Value, usize) -> Reply + Send>;

struct Mock {
    url: String,
    bodies: Arc<Mutex<Vec<Value>>>,
}

impl Mock {
    fn requests(&self) -> Vec<Value> {
        self.bodies.lock().unwrap().clone()
    }
}

/// `handler` is given each request body and how many came before it.
async fn mock(handler: impl FnMut(&Value, usize) -> Reply + Send + 'static) -> Mock {
    let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/v1", listener.local_addr().unwrap());
    let bodies = Arc::new(Mutex::new(Vec::new()));
    let log = bodies.clone();
    let handler: Arc<Mutex<Handler>> = Arc::new(Mutex::new(Box::new(handler)));
    tokio::spawn(async move {
        loop {
            let (mut socket, _) = listener.accept().await.unwrap();
            let log = log.clone();
            let handler = handler.clone();
            tokio::spawn(async move {
                let mut data = Vec::new();
                let mut chunk = vec![0u8; 65536];
                let body = loop {
                    let n = socket.read(&mut chunk).await.unwrap_or(0);
                    data.extend_from_slice(&chunk[..n]);
                    let Some(at) = data.windows(4).position(|w| w == b"\r\n\r\n") else {
                        if n == 0 {
                            return;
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
                tokio::time::sleep(reply.delay).await;
                let response = format!(
                    "HTTP/1.1 {} X\r\ncontent-type: text/event-stream\r\ncontent-length: {}\r\nconnection: close\r\n\r\n{}",
                    reply.status,
                    reply.body.len(),
                    reply.body
                );
                let _ = socket.write_all(response.as_bytes()).await;
            });
        }
    });
    Mock { url, bodies }
}

fn sse(events: &[Value]) -> String {
    events.iter().map(|e| format!("data: {e}\n\n")).collect()
}

/// An OpenAI-style reply carrying tool calls with ids `call_0`, `call_1`…
fn calls(list: &[(&str, Value)]) -> Reply {
    let tool_calls: Vec<Value> = list
        .iter()
        .enumerate()
        .map(|(i, (name, args))| {
            json!({"index": i, "id": format!("call_{i}"),
                   "function": {"name": name, "arguments": args.to_string()}})
        })
        .collect();
    ok(sse(&[
        json!({"choices": [{"delta": {"tool_calls": tool_calls}, "finish_reason": "tool_calls"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 1000, "completion_tokens": 100}}),
    ]))
}

fn said(text: &str) -> Reply {
    ok(sse(&[
        json!({"choices": [{"delta": {"content": text}, "finish_reason": "stop"}]}),
        json!({"choices": [], "usage": {"prompt_tokens": 1000, "completion_tokens": 100}}),
    ]))
}

fn cut_off() -> Reply {
    ok(sse(&[
        json!({"choices": [{"delta": {}, "finish_reason": "length"}]}),
    ]))
}

fn can(id: &str) -> Value {
    json!({"type": "AddObject", "id": id, "geometry": {"type": "cylinder", "radius": 0.1, "height": 0.4}})
}

fn edit(ops: Vec<Value>, done: bool) -> Reply {
    calls(&[(
        "apply_scene_ops",
        json!({"reply": "Edited.", "done": done, "ops": ops}),
    )])
}

fn inspect(ids: &[&str]) -> Reply {
    calls(&[("inspect_scene", json!({"target": "objects", "ids": ids}))])
}

/// The planner on one provider served by the mock, with quick retries and no
/// review or fallback.
fn planner(provider: &str, url: &str) -> (Routing, studio_agent::MemoryStore) {
    let mut routing = Routing::default();
    for config in &mut routing.providers {
        config.base_url = "http://127.0.0.1:1/v1".into();
    }
    routing
        .providers
        .iter_mut()
        .find(|p| p.id == provider)
        .unwrap()
        .base_url = url.to_string();
    routing.harness.retry.base_delay_ms = 1;
    routing.harness.retry.max_delay_ms = 20;
    routing.budgets.turn_cap_usd = 50.0;
    routing.budgets.session_cap_usd = 100.0;
    routing.roles.remove(&Role::VisionReviewer);
    let role = routing.roles.get_mut(&Role::Planner).unwrap();
    role.provider = provider.into();
    role.model = "test/model".into();
    role.fallback.clear();
    role.turn_budget_usd = 50.0;
    let store = studio_agent::MemoryStore::default();
    let account = secrets::account(routing.provider(provider).unwrap());
    store.set(&account, &Secret::new("test-key")).unwrap();
    (routing, store)
}

fn empty_studio() -> Studio {
    Studio::open(seeds::load("empty-studio").unwrap()).unwrap()
}

async fn run(
    routing: &Routing,
    store: &studio_agent::MemoryStore,
    host: &SceneHost,
    prompt: &str,
) -> Proposal {
    propose(routing, Role::Planner, store, host, None, prompt, &|_| {})
        .await
        .unwrap()
}

fn text_of(message: &Value) -> String {
    match &message["content"] {
        Value::String(text) => text.clone(),
        Value::Array(parts) => parts.iter().filter_map(|p| p["text"].as_str()).collect(),
        _ => String::new(),
    }
}

fn messages(body: &Value) -> &Vec<Value> {
    body["messages"].as_array().unwrap()
}

fn all_text(body: &Value) -> String {
    messages(body)
        .iter()
        .map(text_of)
        .collect::<Vec<_>>()
        .join("\n")
}

fn tool_names(body: &Value) -> Vec<&str> {
    body["tools"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| t["function"]["name"].as_str())
        .collect()
}

fn scratch(name: &str) -> PathBuf {
    static NEXT: AtomicUsize = AtomicUsize::new(0);
    let dir = std::env::temp_dir().join(format!(
        "motion-harness-{name}-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

// ---- finish reasons and the larger output cap ----

async fn finish_of(provider: &str, events: &[Value]) -> Option<FinishReason> {
    let body = sse(events);
    let server = mock(move |_, _| ok(body.clone())).await;
    let (routing, _) = planner(provider, &server.url);
    HttpProvider::new(routing.provider(provider).unwrap(), None)
        .unwrap()
        .complete(&ChatRequest::default(), &|_| {})
        .await
        .unwrap()
        .finish_reason
}

#[tokio::test]
async fn every_wire_format_types_its_finish_reason() {
    let choice = |key: &str, value: &str| json!({"choices": [{"delta": {}, key: value}]});
    for (key, value, expected) in [
        ("finish_reason", "stop", FinishReason::Stop),
        ("finish_reason", "length", FinishReason::Length),
        ("finish_reason", "tool_calls", FinishReason::ToolCalls),
        ("stop_reason", "max_tokens", FinishReason::Length),
        ("finishReason", "MAX_TOKENS", FinishReason::Length),
        (
            "finish_reason",
            "content_filter",
            FinishReason::ContentFilter,
        ),
        ("finish_reason", "surprise", FinishReason::Other),
    ] {
        let got = finish_of("vercel_gateway", &[choice(key, value)]).await;
        assert_eq!(got, Some(expected), "{key} {value}");
    }
    for (value, expected) in [
        ("end_turn", FinishReason::Stop),
        ("tool_use", FinishReason::ToolCalls),
        ("max_tokens", FinishReason::Length),
        ("refusal", FinishReason::ContentFilter),
    ] {
        let event = json!({"type": "message_delta", "delta": {"stop_reason": value}});
        assert_eq!(finish_of("anthropic", &[event]).await, Some(expected));
    }
    for (value, expected) in [
        ("STOP", FinishReason::Stop),
        ("MAX_TOKENS", FinishReason::Length),
        ("SAFETY", FinishReason::ContentFilter),
    ] {
        let event = json!({"candidates": [{"finishReason": value}]});
        assert_eq!(finish_of("google", &[event]).await, Some(expected));
    }
    // A trailing stop does not hide that the limit was reached.
    let both = [
        choice("finish_reason", "length"),
        choice("finish_reason", "stop"),
    ];
    assert_eq!(
        finish_of("vercel_gateway", &both).await,
        Some(FinishReason::Length)
    );
}

#[tokio::test]
async fn a_cut_off_step_is_retried_once_with_the_larger_cap() {
    let server = mock(|_, i| {
        if i == 0 {
            cut_off()
        } else {
            edit(vec![can("can")], true)
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;

    let sent = server.requests();
    assert_eq!(sent[0]["max_tokens"], 32_000);
    assert_eq!(sent[1]["max_tokens"], 64_000);
    assert_eq!(
        sent[0]["messages"], sent[1]["messages"],
        "the same step again"
    );
    assert_eq!(proposal.commands.len(), 1);
    assert_eq!(proposal.attempts, 1, "a larger cap is not a failed attempt");
}

#[tokio::test]
async fn the_larger_cap_is_clamped_to_the_turn_budget_and_the_window() {
    let server = mock(|_, i| {
        if i == 0 {
            cut_off()
        } else {
            edit(vec![can("can")], true)
        }
    })
    .await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.pricing.insert("test/model".into(), [4.0, 20.0]);
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .turn_budget_usd = 0.9;
    run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    let boosted = server.requests()[1]["max_tokens"].as_u64().unwrap();
    assert!((40_000..45_000).contains(&boosted), "{boosted}");

    let server = mock(|_, i| {
        if i == 0 {
            cut_off()
        } else {
            edit(vec![can("can")], true)
        }
    })
    .await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .context_window = 40_000;
    run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    let boosted = server.requests()[1]["max_tokens"].as_u64().unwrap();
    assert!((32_001..40_000).contains(&boosted), "{boosted}");
}

#[tokio::test]
async fn a_refused_larger_cap_falls_back_to_a_smaller_batch() {
    let server = mock(|_, i| match i {
        0 => cut_off(),
        1 => status(400, "max_tokens is too large for this model"),
        _ => edit(vec![can("can")], true),
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    let sent = server.requests();
    assert_eq!(sent[2]["max_tokens"], 32_000);
    assert!(all_text(&sent[2]).contains("send a smaller first batch"));
    assert_eq!(proposal.commands.len(), 1);
}

// ---- the scene ledger ----

fn turn(prompt: &str, commands: Value, memory: TurnMemory) -> TurnRequest {
    TurnRequest {
        thread: "thread_main".into(),
        prompt: prompt.into(),
        reply: "Done.".into(),
        commands: serde_json::from_value(commands).unwrap(),
        memory,
        ..TurnRequest::default()
    }
}

/// Twelve turns, the first of which sets a rule and adds a can.
fn long_thread() -> Studio {
    let mut studio = empty_studio();
    studio.run_turn(turn(
        "Add a can. Never change the brass colour.",
        json!([can("can")]),
        TurnMemory::default(),
    ));
    studio.run_turn(turn(
        "add a light",
        json!([{"type": "AddLight", "id": "rim", "kind": "spot", "position": [1, 2, 3]}]),
        TurnMemory {
            steers: vec!["keep the floor matte".into()],
            findings: vec!["Review: the can floats above the floor".into()],
            token_ratio: None,
        },
    ));
    for i in 3..=11 {
        studio.run_turn(turn(
            &format!("tweak {i}"),
            json!([]),
            TurnMemory::default(),
        ));
    }
    studio.run_turn(turn(
        "Build a short product ad for the can",
        json!([]),
        TurnMemory::default(),
    ));
    assert_eq!(studio.turns().len(), 12);
    studio
}

#[tokio::test]
async fn old_turns_become_a_ledger_that_keeps_rules_and_the_objective() {
    let server = mock(|_, _| edit(vec![can("can_2")], true)).await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let studio = long_thread();
    let host = SceneHost::new(&studio).with_thread(&studio, "thread_main");
    run(&routing, &store, &host, "continue").await;

    let body = &server.requests()[0];
    let ledger = text_of(&messages(body)[1]);
    for part in [
        "Scene ledger",
        "Active objective: Build a short product ad for the can",
        "- Never change the brass colour.",
        "- keep the floor matte",
        "- #2 add a light",
        "objects: added can",
        "lights: added rim",
        "Review: the can floats above the floor",
        "carry on with the active objective",
    ] {
        assert!(ledger.contains(part), "{part}: {ledger}");
    }
    // The latest eight turns follow in full, then the new prompt.
    let prompts: Vec<String> = messages(body)[2..]
        .iter()
        .filter(|m| m["role"] == "user")
        .map(text_of)
        .collect();
    assert_eq!(prompts.len(), 9);
    assert_eq!(prompts[0], "tweak 5");
    assert!(prompts[8].starts_with("continue\n\nScene snapshot:"));
    // Only the view is condensed; the thread keeps every turn.
    assert_eq!(studio.turns().len(), 12);
}

#[tokio::test]
async fn history_length_is_configurable_and_no_ledger_is_needed_when_all_fits() {
    let server = mock(|_, _| edit(vec![can("can_2")], true)).await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.harness.history_turns = 20;
    let studio = long_thread();
    let host = SceneHost::new(&studio).with_thread(&studio, "thread_main");
    run(&routing, &store, &host, "warmer").await;
    assert!(!all_text(&server.requests()[0]).contains("Scene ledger"));
    assert_eq!(messages(&server.requests()[0]).len(), 26);

    routing.roles.get_mut(&Role::Planner).unwrap().history_turns = Some(1);
    run(&routing, &store, &host, "warmer").await;
    let body = &server.requests()[1];
    assert_eq!(messages(body).len(), 5);
    assert!(text_of(&messages(body)[1]).contains("Never change the brass colour."));
}

// ---- over budget: outline and inspect_scene ----

#[tokio::test]
async fn an_oversized_scene_is_outlined_and_read_back_on_demand() {
    let server = mock(|body, i| {
        if i == 0 {
            assert!(all_text(body).contains("Scene outline:"));
            inspect(&["dimmer_dial", "nothing_here"])
        } else {
            edit(vec![can("can")], true)
        }
    })
    .await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .context_budget_tokens = Some(100);
    let lamp = Studio::open(seeds::load("architectural-desk-lamp").unwrap()).unwrap();
    let proposal = run(&routing, &store, &SceneHost::new(&lamp), "add a can").await;
    assert_eq!(proposal.commands.len(), 1);

    let sent = server.requests();
    let prompt = text_of(messages(&sent[0]).last().unwrap());
    assert!(prompt.contains("\"counts\""), "{prompt}");
    assert!(prompt.contains("\"bounds\"") && prompt.contains("\"active_camera\""));
    assert!(!prompt.contains("Scene snapshot") && !prompt.contains("lamp.scene.ts"));
    assert!(tool_names(&sent[0]).contains(&"inspect_scene"));
    let result = messages(&sent[1])
        .iter()
        .find(|m| m["role"] == "tool")
        .unwrap();
    assert_eq!(result["tool_call_id"], "call_0");
    let found = text_of(result);
    assert!(found.contains("\"radial_knurl\""), "{found}");
    assert!(found.contains("\"missing\":[\"nothing_here\"]"), "{found}");

    // Within budget the scene is sent in full and there is nothing to inspect.
    let server = mock(|_, _| edit(vec![can("can")], true)).await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    run(&routing, &store, &SceneHost::new(&lamp), "add a can").await;
    assert!(all_text(&server.requests()[0]).contains("lamp.scene.ts"));
    assert!(!tool_names(&server.requests()[0]).contains(&"inspect_scene"));
}

#[tokio::test]
async fn a_long_turn_drops_old_steps_in_call_and_result_pairs() {
    let server = mock(|_, i| {
        if i < 4 {
            edit(vec![can(&format!("can_{i}"))], false)
        } else {
            said("Built four cans.")
        }
    })
    .await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .context_budget_tokens = Some(100);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "cans").await;
    assert_eq!(proposal.commands.len(), 4);

    let last = server.requests().pop().unwrap();
    let kept = messages(&last);
    let asked: Vec<&str> = kept
        .iter()
        .flat_map(|m| m["tool_calls"].as_array().into_iter().flatten())
        .filter_map(|c| c["id"].as_str())
        .collect();
    let answered = kept.iter().filter(|m| m["role"] == "tool").count();
    assert_eq!(asked.len(), 1, "only the latest step is kept");
    assert_eq!(answered, 1);
    assert!(all_text(&last).contains("3 earlier steps of this turn were condensed"));
}

// ---- retries on the same model ----

#[tokio::test]
async fn rate_limits_server_errors_and_empty_replies_are_retried_on_the_same_model() {
    let server = mock(|_, i| match i {
        0 => status(429, "slow down"),
        1 => status(503, "overloaded"),
        2 => said(""),
        _ => edit(vec![can("can")], true),
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    let sent = server.requests();
    assert_eq!(sent.len(), 4);
    assert!(sent.iter().all(|b| b["model"] == "test/model"));
    assert_eq!(sent[0]["messages"], sent[3]["messages"]);
    assert_eq!(proposal.commands.len(), 1);
}

#[tokio::test]
async fn the_fallback_is_tried_only_after_the_same_model_gives_up() {
    let primary = mock(|_, _| status(500, "boom")).await;
    let backup = mock(|_, _| edit(vec![can("can")], true)).await;
    let (mut routing, store) = planner("vercel_gateway", &primary.url);
    let other = routing
        .providers
        .iter_mut()
        .find(|p| p.id == "ollama")
        .unwrap();
    other.base_url = backup.url.clone();
    routing.roles.get_mut(&Role::Planner).unwrap().fallback = vec![ModelRef {
        provider: "ollama".into(),
        model: "local".into(),
    }];
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    assert_eq!(primary.requests().len(), 4, "one try and three retries");
    assert_eq!(backup.requests().len(), 1);
    assert_eq!(proposal.target.model, "local");

    // A refused request is not worth repeating.
    let primary = mock(|_, _| status(401, "bad key")).await;
    let (routing, store) = planner("vercel_gateway", &primary.url);
    let host = SceneHost::new(&empty_studio());
    let error = propose(&routing, Role::Planner, &store, &host, None, "x", &|_| {})
        .await
        .unwrap_err();
    assert!(error.to_string().contains("401"), "{error}");
    assert_eq!(primary.requests().len(), 1);
}

#[tokio::test]
async fn a_payload_too_large_is_retried_with_an_outline() {
    let server = mock(|_, i| {
        if i == 0 {
            status(413, "payload too large")
        } else {
            edit(vec![can("can")], true)
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    let sent = server.requests();
    assert_eq!(sent.len(), 2);
    assert!(all_text(&sent[0]).contains("Scene snapshot:"));
    assert!(all_text(&sent[1]).contains("Scene outline:"));
}

// ---- loop guard ----

#[tokio::test]
async fn a_repeating_step_is_warned_at_three_and_stopped_at_five() {
    let server = mock(|_, _| inspect(&["cyc"])).await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "look").await;
    let sent = server.requests();
    assert_eq!(sent.len(), 5);
    let warned: Vec<bool> = sent
        .iter()
        .map(|b| all_text(b).contains("repeated the same step"))
        .collect();
    assert_eq!(warned, [false, false, false, true, true]);
    assert!(
        proposal.reply.contains("repeated the same steps 5 times"),
        "{}",
        proposal.reply
    );
}

#[tokio::test]
async fn a_two_step_cycle_is_stopped() {
    let server = mock(|_, i| inspect(if i % 2 == 0 { &["cyc"] } else { &["floor"] })).await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.harness.loop_guard.stop_repeats = 3;
    routing.harness.loop_guard.warn_repeats = 2;
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "look").await;
    assert_eq!(server.requests().len(), 6);
    assert!(proposal.reply.contains("repeated"), "{}", proposal.reply);
}

#[tokio::test]
async fn real_edits_reset_the_guard_and_repeated_no_op_edits_do_not() {
    // Look, look, change, over and over: each change is progress.
    let server = mock(|_, i| {
        if i == 7 {
            said("Done.")
        } else if i % 3 == 2 {
            edit(vec![can(&format!("can_{i}"))], false)
        } else {
            inspect(&["cyc"])
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "cans").await;
    assert_eq!(proposal.commands.len(), 2);
    assert!(
        server
            .requests()
            .iter()
            .all(|b| !all_text(b).contains("repeated the same step"))
    );

    // The same edit again changes nothing, so it counts.
    let exposure = json!({"type": "SetPostParam", "param": "exposure_ev", "value": 0.4});
    let server = mock(move |_, _| edit(vec![exposure.clone()], false)).await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(
        &routing,
        &store,
        &SceneHost::new(&empty_studio()),
        "brighter",
    )
    .await;
    assert_eq!(server.requests().len(), 5);
    assert_eq!(proposal.commands.len(), 1, "no duplicates are recorded");
    assert!(all_text(&server.requests()[2]).contains("Now apply"));
}

#[tokio::test]
async fn a_failure_that_keeps_coming_back_is_stopped() {
    let bad = json!({"type": "SetVisibility", "object": "ghost", "visible": false});
    let server = mock(move |_, _| edit(vec![bad.clone()], false)).await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.roles.get_mut(&Role::Planner).unwrap().max_retries = 5;
    let proposal = run(
        &routing,
        &store,
        &SceneHost::new(&empty_studio()),
        "hide it",
    )
    .await;
    assert_eq!(server.requests().len(), 5);
    assert!(proposal.commands.is_empty());
    assert!(proposal.reply.contains("repeated"), "{}", proposal.reply);
    assert!(proposal.memory.findings.iter().any(|f| f.contains("ghost")));
}

// ---- cancel and steer ----

#[tokio::test]
async fn cancelling_stops_a_request_in_flight_and_keeps_finished_edits() {
    let server = mock(|_, i| {
        if i == 0 {
            edit(vec![can("can")], false)
        } else {
            Reply {
                delay: Duration::from_secs(30),
                ..said("late")
            }
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let control = TurnControl::default();
    let host = SceneHost::new(&empty_studio()).with_control(control.clone());
    let started = Instant::now();
    let (proposal, ()) = tokio::join!(run(&routing, &store, &host, "cans"), async {
        while server.requests().len() < 2 {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        control.cancel();
    });
    assert!(started.elapsed() < Duration::from_secs(5));
    assert_eq!(proposal.commands.len(), 1);
    assert!(proposal.reply.contains("you stopped the turn"));
    assert!(!control.steer("too late"));
}

#[tokio::test]
async fn cancelling_during_backoff_or_before_the_first_request_is_immediate() {
    let server = mock(|_, _| status(429, "slow down")).await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.harness.retry.base_delay_ms = 60_000;
    routing.harness.retry.max_delay_ms = 60_000;
    let control = TurnControl::default();
    let host = SceneHost::new(&empty_studio()).with_control(control.clone());
    let started = Instant::now();
    let (proposal, ()) = tokio::join!(run(&routing, &store, &host, "cans"), async {
        while server.requests().is_empty() {
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
        control.cancel();
    });
    assert!(started.elapsed() < Duration::from_secs(5));
    assert!(proposal.commands.is_empty());
    assert_eq!(
        proposal.reply,
        "The scene was not edited: you stopped the turn."
    );

    let server = mock(|_, _| said("never")).await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let control = TurnControl::default();
    control.cancel();
    let host = SceneHost::new(&empty_studio()).with_control(control);
    run(&routing, &store, &host, "cans").await;
    assert!(server.requests().is_empty());
}

#[tokio::test]
async fn a_steer_arrives_at_the_next_step_and_becomes_a_lasting_rule() {
    let control = TurnControl::default();
    let steer = control.clone();
    let server = mock(move |_, i| {
        if i == 0 {
            assert!(steer.steer("make the can red"));
            edit(vec![can("can")], false)
        } else if i == 1 {
            // Sent while the model writes its final answer.
            assert!(steer.steer("and keep it centred"));
            said("Red can.")
        } else {
            said("Centred.")
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let mut studio = empty_studio();
    let host = SceneHost::new(&studio).with_control(control.clone());
    let proposal = run(&routing, &store, &host, "add a can").await;

    let sent = server.requests();
    assert_eq!(sent.len(), 3);
    assert!(!all_text(&sent[0]).contains("make the can red"));
    let added = messages(&sent[1]).last().unwrap();
    assert_eq!(added["role"], "user");
    assert!(text_of(added).contains("make the can red"));
    assert!(text_of(messages(&sent[2]).last().unwrap()).contains("and keep it centred"));
    assert_eq!(
        proposal.memory.steers,
        ["make the can red", "and keep it centred"]
    );
    assert_eq!(proposal.reply, "Centred.");

    // Once the turn leaves the recent window the steers are still constraints.
    let applied = studio.run_turn(TurnRequest {
        thread: "thread_main".into(),
        prompt: "add a can".into(),
        reply: proposal.reply,
        commands: proposal.commands,
        memory: proposal.memory,
        ..TurnRequest::default()
    });
    assert_eq!(applied.status, TurnStatus::Applied);
    studio.run_turn(turn("later", json!([]), TurnMemory::default()));
    let server = mock(|_, _| edit(vec![can("can_2")], true)).await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.harness.history_turns = 1;
    let host = SceneHost::new(&studio).with_thread(&studio, "thread_main");
    run(&routing, &store, &host, "another").await;
    let ledger = text_of(&messages(&server.requests()[0])[1]);
    assert!(ledger.contains("- make the can red"), "{ledger}");
}

#[tokio::test]
async fn a_note_that_arrives_too_late_is_reported_not_lost() {
    let control = TurnControl::default();
    let steer = control.clone();
    let server = mock(move |_, _| {
        assert!(steer.steer("make it blue"));
        // Spends the whole turn budget, so there is no next step to deliver to.
        let args = json!({"reply": "Added.", "ops": [can("can")]});
        ok(sse(&[
            json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "function":
                {"name": "apply_scene_ops", "arguments": args.to_string()}}]}}]}),
            json!({"choices": [], "usage": {"prompt_tokens": 100, "completion_tokens": 100_000}}),
        ]))
    })
    .await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing
        .roles
        .get_mut(&Role::Planner)
        .unwrap()
        .turn_budget_usd = 1.0;
    let host = SceneHost::new(&empty_studio()).with_control(control);
    let proposal = run(&routing, &store, &host, "add a can").await;
    assert_eq!(server.requests().len(), 1);
    assert!(
        proposal
            .reply
            .contains("Not applied, send it again: make it blue"),
        "{}",
        proposal.reply
    );
    assert_eq!(proposal.memory.steers, ["make it blue"]);
}

// ---- prompt caching and a stable prefix ----

fn anthropic_edit(id: &str, done: bool) -> Reply {
    let args = json!({"reply": "Added.", "done": done, "ops": [can(id)]});
    ok(sse(&[
        json!({"type": "message_start", "message": {"usage": {
            "input_tokens": 10, "cache_read_input_tokens": 900, "cache_creation_input_tokens": 100}}}),
        json!({"type": "content_block_start", "index": 0, "content_block":
            {"type": "thinking", "thinking": ""}}),
        json!({"type": "content_block_delta", "index": 0, "delta":
            {"type": "thinking_delta", "thinking": "plan"}}),
        json!({"type": "content_block_delta", "index": 0, "delta":
            {"type": "signature_delta", "signature": "sig-abc"}}),
        json!({"type": "content_block_start", "index": 1, "content_block":
            {"type": "tool_use", "id": format!("toolu_{id}"), "name": "apply_scene_ops", "input": {}}}),
        json!({"type": "content_block_delta", "index": 1, "delta":
            {"type": "input_json_delta", "partial_json": args.to_string()}}),
        json!({"type": "message_delta", "delta": {"stop_reason": "tool_use"},
               "usage": {"output_tokens": 50}}),
    ]))
}

fn without_marks(value: &Value) -> Value {
    match value {
        Value::Object(map) => Value::Object(
            map.iter()
                .filter(|(k, _)| *k != "cache_control")
                .map(|(k, v)| (k.clone(), without_marks(v)))
                .collect(),
        ),
        Value::Array(items) => Value::Array(items.iter().map(without_marks).collect()),
        other => other.clone(),
    }
}

/// Plain text content as one block, the way a marked message is sent.
fn as_blocks(message: &Value) -> Value {
    let mut message = without_marks(message);
    if let Some(text) = message["content"].as_str() {
        message["content"] = json!([{"type": "text", "text": text}]);
    }
    message
}

#[tokio::test]
async fn anthropic_requests_keep_a_stable_prefix_and_mark_cache_breakpoints() {
    let server = mock(|_, i| anthropic_edit(&format!("can_{i}"), i == 1)).await;
    let (routing, store) = planner("anthropic", &server.url);
    let studio = long_thread();
    let host = SceneHost::new(&studio).with_thread(&studio, "thread_main");
    let proposal = run(&routing, &store, &host, "add cans").await;
    assert_eq!(proposal.commands.len(), 2);
    // Cache reads and writes are prompt tokens, and writes cost their premium.
    let per_step = (10.0 + 900.0 + 100.0 * 1.25) * 4.0 + 50.0 * 20.0;
    assert!((proposal.cost_usd - 2.0 * per_step / 1e6).abs() < 1e-9);

    let sent = server.requests();
    assert_eq!(sent[0]["system"], sent[1]["system"]);
    assert_eq!(sent[0]["system"][0]["cache_control"]["type"], "ephemeral");
    let (first, second) = (messages(&sent[0]), messages(&sent[1]));
    for (a, b) in first.iter().zip(second) {
        assert_eq!(as_blocks(a), as_blocks(b));
    }
    let marks = |body: &Value| body.to_string().matches("\"cache_control\"").count();
    assert_eq!(marks(&sent[0]), 3, "system, history and the prompt");
    assert_eq!(marks(&sent[1]), 3);
    let last = second.last().unwrap()["content"].as_array().unwrap();
    assert!(last.last().unwrap()["cache_control"].is_object());
    // The history boundary is the same message in both requests.
    let stable = first.len() - 2;
    assert!(first[stable].to_string().contains("cache_control"));
    assert!(second[stable].to_string().contains("cache_control"));
}

#[tokio::test]
async fn gateways_are_marked_their_own_way_and_local_servers_not_at_all() {
    for (provider, on_message, on_block) in [
        ("vercel_gateway", true, false),
        ("openrouter", false, true),
        ("ollama", false, false),
    ] {
        let server = mock(|_, _| edit(vec![can("can")], true)).await;
        let (routing, store) = planner(provider, &server.url);
        run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
        let body = &server.requests()[0];
        for message in messages(body) {
            assert_eq!(
                message["cache_control"].is_object(),
                on_message,
                "{provider}"
            );
            let block = &message["content"][0]["cache_control"];
            assert_eq!(block.is_object(), on_block, "{provider}");
        }
    }
}

// ---- reasoning effort ----

fn ask(effort: Option<&str>) -> ChatRequest {
    ChatRequest {
        messages: vec![Message::user("u")],
        model: "any/model".into(),
        max_tokens: 100,
        tools: vec![ToolSpec {
            name: "t".into(),
            description: "d".into(),
            schema: json!({"type": "object"}),
        }],
        effort: effort.map(str::to_string),
        ..ChatRequest::default()
    }
}

async fn body_for(provider: &str, effort: Option<&str>) -> Value {
    let server = mock(|_, _| ok(String::new())).await;
    let (routing, _) = planner(provider, &server.url);
    let _ = HttpProvider::new(routing.provider(provider).unwrap(), None)
        .unwrap()
        .complete(&ask(effort), &|_| {})
        .await;
    server.requests().remove(0)
}

#[tokio::test]
async fn effort_is_sent_the_way_each_endpoint_takes_it() {
    let body = body_for("anthropic", Some("max")).await;
    assert_eq!(body["output_config"], json!({"effort": "max"}));
    let body = body_for("openai", Some("max")).await;
    assert_eq!(body["reasoning_effort"], "xhigh");
    let body = body_for("xai", Some("low")).await;
    assert_eq!(body["reasoning_effort"], "low");
    for gateway in ["vercel_gateway", "openrouter"] {
        let body = body_for(gateway, Some("high")).await;
        assert_eq!(body["reasoning"], json!({"effort": "high"}), "{gateway}");
    }
    let body = body_for("google", Some("medium")).await;
    assert_eq!(
        body["generationConfig"]["thinkingConfig"],
        json!({"thinkingLevel": "medium", "includeThoughts": true})
    );

    let fields = ["output_config", "reasoning_effort", "reasoning"];
    for provider in ["ollama", "featherless", "anthropic", "google", "openai"] {
        let effort = matches!(provider, "ollama" | "featherless").then_some("high");
        let body = body_for(provider, effort).await;
        assert!(fields.iter().all(|f| body.get(f).is_none()), "{provider}");
        assert!(body["generationConfig"].get("thinkingConfig").is_none());
    }
}

#[tokio::test]
async fn effort_comes_from_the_role_and_is_dropped_when_refused() {
    let shipped = Routing::default();
    assert_eq!(
        shipped.effort("claude-opus-5-6", "high").as_deref(),
        Some("high")
    );
    assert_eq!(shipped.effort("claude-opus-5-6", " "), None);
    let mut skipping = shipped.clone();
    skipping
        .models_without_effort
        .push("claude-opus-5-6".into());
    assert_eq!(skipping.effort("claude-opus-5-6", "high"), None);
    let anthropic = shipped.provider("anthropic").unwrap();
    assert_eq!(anthropic.effort_style, Some(EffortStyle::OutputConfig));
    assert_eq!(anthropic.prompt_cache, Some(PromptCache::ContentBlock));

    let server = mock(|body, _| {
        if body.get("reasoning").is_some() {
            status(400, "reasoning effort is not supported by this model")
        } else {
            edit(vec![can("can")], true)
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "a can").await;
    let sent = server.requests();
    assert_eq!(sent[0]["reasoning"], json!({"effort": "high"}));
    assert!(sent[1].get("reasoning").is_none());
    assert_eq!(proposal.commands.len(), 1);
}

// ---- project notes ----

#[tokio::test]
async fn notes_are_saved_scrubbed_and_read_in_later_sessions() {
    let token = format!("sk-{}", "a1B2c3D4e5F6g7H8i9J0");
    let content = format!("Brand: warm light, brass #c9a86a. Key {token}");
    let server = mock(move |_, i| match i {
        0 => calls(&[("write_notes", json!({"content": content}))]),
        1 => calls(&[("read_notes", json!({}))]),
        _ => said("Saved your brand rules."),
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let dir = scratch("notes");
    let notes = Notes::open(&dir, &routing.harness.notes).unwrap();
    let host = SceneHost::new(&empty_studio()).with_notes(notes);
    let proposal = run(&routing, &store, &host, "Remember: warm light only").await;
    assert_eq!(proposal.reply, "Saved your brand rules.");
    assert!(proposal.commands.is_empty());

    let saved = std::fs::read_to_string(dir.join(".motion/notes.md")).unwrap();
    assert!(saved.contains("warm light") && saved.contains("#c9a86a"));
    assert!(!saved.contains(&token) && saved.contains("[redacted]"));
    let sent = server.requests();
    assert!(tool_names(&sent[0]).contains(&"write_notes"));
    assert!(all_text(&sent[1]).contains("1 secrets were removed"));
    assert!(all_text(&sent[2]).contains("Brand: warm light"));

    // A new session, a new thread: the notes are in the system prompt.
    let server = mock(|_, _| edit(vec![can("can")], true)).await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    let notes = Notes::open(&dir, &routing.harness.notes).unwrap();
    let host = SceneHost::new(&empty_studio()).with_notes(notes);
    run(&routing, &store, &host, "add a can").await;
    let system = text_of(&messages(&server.requests()[0])[0]);
    assert!(system.contains("Project notes") && system.contains("brass #c9a86a"));

    let mut outside = Routing::default();
    outside.harness.notes.path = "../notes.md".into();
    assert!(outside.validate().is_err());
    std::fs::remove_dir_all(dir).unwrap();
}

#[tokio::test]
async fn a_text_only_model_uses_tags_for_notes_and_inspection() {
    let server = mock(|_, i| match i {
        0 => said(
            "<motion_notes>{\"content\": \"Matte only.\"}</motion_notes>\
             <motion_inspect>{\"target\": \"objects\", \"ids\": [\"cyc\"]}</motion_inspect>",
        ),
        _ => said("Noted."),
    })
    .await;
    let (mut routing, store) = planner("vercel_gateway", &server.url);
    routing.roles.get_mut(&Role::Planner).unwrap().tool_mode = ToolMode::XmlFallback;
    let dir = scratch("tags");
    let notes = Notes::open(&dir, &routing.harness.notes).unwrap();
    let host = SceneHost::new(&empty_studio()).with_notes(notes);
    let proposal = run(&routing, &store, &host, "remember matte").await;
    assert_eq!(proposal.reply, "Noted.");
    let follow_up = all_text(&server.requests()[1]);
    assert!(follow_up.contains("write_notes: Saved."), "{follow_up}");
    assert!(follow_up.contains("cyclorama"), "{follow_up}");
    std::fs::remove_dir_all(dir).unwrap();
}

// ---- native tool replay ----

#[tokio::test]
async fn openai_replay_keeps_calls_arguments_and_reasoning_whole() {
    let long = "brushed aluminium, ".repeat(500);
    let args = json!({"reply": long, "ops": [can("can")]});
    let first = sse(&[
        json!({"choices": [{"delta": {"reasoning_details": [
            {"type": "reasoning.text", "index": 0, "text": "think "}]}}]}),
        json!({"choices": [{"delta": {"reasoning_details": [
            {"type": "reasoning.text", "index": 0, "text": "more", "signature": "sig"}]}}]}),
        json!({"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call_abc",
            "extra_content": {"google": {"thought_signature": "ts"}},
            "function": {"name": "apply_scene_ops", "arguments": args.to_string()}}]},
            "finish_reason": "tool_calls"}]}),
    ]);
    let server = mock(move |_, i| {
        if i == 0 {
            ok(first.clone())
        } else {
            said("Done.")
        }
    })
    .await;
    let (routing, store) = planner("vercel_gateway", &server.url);
    run(&routing, &store, &SceneHost::new(&empty_studio()), "a box").await;

    let second = &server.requests()[1];
    let replayed = messages(second)
        .iter()
        .find(|m| m["role"] == "assistant")
        .unwrap();
    let call = &replayed["tool_calls"][0];
    assert_eq!(call["id"], "call_abc");
    assert_eq!(call["extra_content"]["google"]["thought_signature"], "ts");
    let sent: Value =
        serde_json::from_str(call["function"]["arguments"].as_str().unwrap()).unwrap();
    assert_eq!(sent, args, "nothing is cut or flattened");
    assert_eq!(
        replayed["reasoning_details"],
        json!([{"type": "reasoning.text", "index": 0, "text": "think more", "signature": "sig"}])
    );
    let result = messages(second)
        .iter()
        .find(|m| m["role"] == "tool")
        .unwrap();
    assert_eq!(result["tool_call_id"], "call_abc");
    assert!(text_of(result).contains("Applied 1 edits."));
}

#[tokio::test]
async fn anthropic_replay_sends_thinking_tool_use_and_tool_result_blocks() {
    let server = mock(|_, i| anthropic_edit(&format!("can_{i}"), i == 1)).await;
    let (routing, store) = planner("anthropic", &server.url);
    run(&routing, &store, &SceneHost::new(&empty_studio()), "cans").await;
    let second = &server.requests()[1];
    let replayed = messages(second)
        .iter()
        .find(|m| m["role"] == "assistant")
        .unwrap();
    let blocks = replayed["content"].as_array().unwrap();
    assert_eq!(blocks[0]["type"], "thinking");
    assert_eq!(blocks[0]["thinking"], "plan");
    assert_eq!(blocks[0]["signature"], "sig-abc");
    assert_eq!(blocks[1]["type"], "tool_use");
    assert_eq!(blocks[1]["id"], "toolu_can_0");
    assert_eq!(blocks[1]["input"]["ops"][0]["id"], "can_0");
    let answer = &messages(second).last().unwrap()["content"];
    assert_eq!(answer[0]["type"], "tool_result");
    assert_eq!(answer[0]["tool_use_id"], "toolu_can_0");
    assert_eq!(answer[0]["is_error"], false);
}

#[tokio::test]
async fn gemini_replay_keeps_thought_signatures_and_answers_by_function() {
    let server = mock(|_, i| {
        let args = json!({"reply": "Added.", "done": i == 1, "ops": [can(&format!("can_{i}"))]});
        ok(sse(&[json!({
            "candidates": [{"content": {"parts": [{
                "functionCall": {"name": "apply_scene_ops", "args": args},
                "thoughtSignature": "gem-sig"
            }]}, "finishReason": "STOP"}],
            "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5}
        })]))
    })
    .await;
    let (routing, store) = planner("google", &server.url);
    let proposal = run(&routing, &store, &SceneHost::new(&empty_studio()), "cans").await;
    assert_eq!(proposal.commands.len(), 2);
    let contents = server.requests()[1]["contents"].clone();
    let model = &contents[1];
    assert_eq!(model["role"], "model");
    assert_eq!(model["parts"][0]["thoughtSignature"], "gem-sig");
    assert_eq!(
        model["parts"][0]["functionCall"]["args"]["ops"][0]["id"],
        "can_0"
    );
    let answer = &contents[2]["parts"][0]["functionResponse"];
    assert_eq!(answer["name"], "apply_scene_ops");
    assert!(
        answer["response"]["output"]
            .as_str()
            .unwrap()
            .contains("Applied")
    );
    assert!(answer.get("id").is_none(), "the model sent no id");
}

#[tokio::test]
async fn a_stream_overload_error_counts_as_a_rate_limit() {
    let server = mock(|_, _| {
        ok(sse(&[
            json!({"type": "error", "error": {"type": "overloaded_error", "message": "busy"}}),
        ]))
    })
    .await;
    let (routing, _) = planner("anthropic", &server.url);
    let error = HttpProvider::new(routing.provider("anthropic").unwrap(), None)
        .unwrap()
        .complete(&ChatRequest::default(), &|_| {})
        .await
        .unwrap_err();
    assert!(
        matches!(error, ProviderError::Status { status: 529, .. }),
        "{error}"
    );
}
