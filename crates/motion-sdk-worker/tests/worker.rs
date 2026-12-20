use std::path::{Path, PathBuf};

use motion_sdk_export::FrameRenderer;
use motion_sdk_render::{Gpu, Output, Renderer};
use motion_sdk_spec::{validate_str, ExportTarget, Mode};
use motion_sdk_worker::{plain_loader, serve, Options, Worker};
use serde_json::{json, Value};

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../..")
}

fn cpu() -> Worker {
    Worker::new(
        Options {
            gpu: false,
            warmup: false,
            ..Options::default()
        },
        plain_loader(),
    )
}

/// One request through the line protocol; the `result`, or panics on an error.
fn call(w: &mut Worker, method: &str, params: Value) -> Value {
    let line = json!({"jsonrpc": "2.0", "id": 7, "method": method, "params": params}).to_string();
    let reply: Value = serde_json::from_str(&w.handle_line(&line).expect("a reply")).unwrap();
    assert_eq!(reply["id"], 7);
    if let Some(e) = reply.get("error") {
        panic!("{method} failed: {e}");
    }
    reply["result"].clone()
}

fn error(w: &mut Worker, method: &str, params: Value) -> i64 {
    let line = json!({"jsonrpc": "2.0", "id": 1, "method": method, "params": params}).to_string();
    let reply: Value = serde_json::from_str(&w.handle_line(&line).unwrap()).unwrap();
    reply["error"]["code"].as_i64().expect("an error")
}

/// `n` mesh nodes in groups of ten, sharing a handful of geometries and
/// materials, with a timeline so verify has motion to sample.
fn grid(n: usize) -> Value {
    let shapes = [
        json!({"box": {"size": [1, 1, 1]}}),
        json!({"sphere": {"radius": 0.5}}),
        json!({"torus": {"radius": 0.5, "tube": 0.15}}),
        json!({"cylinder": {"radius": 0.4, "height": 1}}),
    ];
    let mut nodes = serde_json::Map::new();
    for g in 0..n.div_ceil(10) {
        nodes.insert(
            format!("g{g}"),
            json!({"transform": {"position": [g as f64 * 2.0 - n as f64 / 10.0, 0, 0]}}),
        );
    }
    for i in 0..n {
        nodes.insert(
            format!("n{i}"),
            json!({
                "parent": format!("g{}", i / 10),
                "transform": {"position": [0, (i % 10) as f64 * 1.2, 0]},
                "mesh": {"geometry": shapes[i % shapes.len()], "material": format!("m{}", i % 3)},
            }),
        );
    }
    json!({
        "canvas": {"width": 320, "height": 180, "fps": 30},
        "camera": {"position": [0, 6, 30], "target": [0, 5, 0], "fov": 40},
        "materials": {
            "m0": {"color": "#e8623a"},
            "m1": {"color": "#3a8be8", "roughness": 0.3},
            "m2": {"color": "#f2f0ea", "metalness": 1},
        },
        "nodes": nodes,
        "timeline": {"duration": 2, "tracks": {
            "rise": {"target": "n0", "property": "position", "keyframes": [{"t": 0, "value": [0, 0, 0]}, {"t": 2, "value": [0, 4, 0]}]},
        }},
    })
}

#[test]
fn cpu_protocol_and_incremental_stats() {
    let mut w = cpu();
    let hello = call(&mut w, "hello", json!({}));
    assert_eq!(hello["mode"], "cpu");
    assert_eq!(hello["protocol"], 1);

    let opened = call(&mut w, "open", json!({"scene": grid(30)}));
    assert_eq!(opened["ok"], true, "{opened}");
    let st = &opened["stats"];
    assert_eq!(st["nodes"], 33);
    assert_eq!(st["mesh_nodes"], 30);
    assert_eq!(st["geometries"], 4);
    assert_eq!(st["cache_misses"], 4, "one build per distinct geometry");
    assert_eq!(st["cache_hits"], 26);
    assert!(st["elapsed_ms"].as_f64().is_some());

    // A transform edit dirties one node and builds nothing.
    let r = call(
        &mut w,
        "patch",
        json!({"patch": [{"op": "replace", "path": "/nodes/n5/transform/position", "value": [1, 2, 3]}]}),
    );
    assert_eq!(r["ok"], true, "{r}");
    assert_eq!(r["stats"]["dirty_nodes"], 1);
    assert_eq!(r["stats"]["cache_misses"], 0);
    assert_eq!(r["changes"]["dirty"], json!(["transform"]));
    assert_eq!(r["changes"]["nodes"], json!(["n5"]));

    // A new geometry is one miss; the old one stays cached for an undo.
    let r = call(
        &mut w,
        "patch",
        json!({"patch": [{"op": "replace", "path": "/nodes/n5/mesh/geometry", "value": {"box": {"size": [2, 1, 1]}}}]}),
    );
    assert_eq!(r["stats"]["cache_misses"], 1);
    assert_eq!(r["stats"]["geometries"], 5);
    let r = call(
        &mut w,
        "patch",
        json!({"patch": [{"op": "replace", "path": "/nodes/n5/mesh/geometry", "value": {"cylinder": {"radius": 0.4, "height": 1}}}]}),
    );
    assert_eq!(r["stats"]["cache_misses"], 0, "undo hits the cache");

    // A material edit dirties exactly its users.
    let r = call(
        &mut w,
        "patch",
        json!({"patch": [{"op": "replace", "path": "/materials/m1/color", "value": "#00ff00"}]}),
    );
    assert_eq!(r["stats"]["dirty_nodes"], 10);
    assert_eq!(r["stats"]["cache_misses"], 0);

    // Resending the same document is free; a changed one is diffed.
    let mut doc = grid(30);
    let first = call(&mut w, "open", json!({"scene": doc.clone()}));
    assert_eq!(first["stats"]["unchanged"], false);
    assert_eq!(first["stats"]["cache_misses"], 0);
    let again = call(&mut w, "open", json!({"scene": doc.clone()}));
    assert_eq!(again["stats"]["unchanged"], true);
    doc["camera"]["fov"] = json!(30);
    let diffed = call(&mut w, "open", json!({"scene": doc}));
    assert_eq!(diffed["changes"]["dirty"], json!(["camera"]));
    assert_eq!(diffed["stats"]["dirty_nodes"], 0);

    // Everything but render works without a GPU.
    assert_eq!(error(&mut w, "render", json!({})), -32002);
    let hit = call(
        &mut w,
        "raycast",
        json!({"origin": [-3, 0, 10], "direction": [0, 0, -1]}),
    );
    assert_eq!(hit["hit"]["node"], "n0", "{hit}");
    // Triangles and BVHs are built by the first ray that needs them.
    assert!(hit["builds"].as_u64().unwrap() >= 1, "{hit}");
    let again = call(
        &mut w,
        "raycast",
        json!({"origin": [-3, 0, 10], "direction": [0, 0, -1]}),
    );
    assert_eq!(
        (again["hit"].clone(), again["builds"].clone()),
        (hit["hit"].clone(), json!(0))
    );

    // Errors an agent can act on, and a worker that survives them.
    let bad = call(
        &mut w,
        "patch",
        json!({"patch": [{"op": "replace", "path": "/nodes/missing/transform", "value": {}}]}),
    );
    assert_eq!(bad["ok"], false);
    assert!(!bad["issues"].as_array().unwrap().is_empty());
    assert_eq!(error(&mut w, "nope", json!({})), -32601);
    assert_eq!(
        error(&mut w, "patch", json!({"session": "other", "patch": []})),
        -32001
    );
    let line = w.handle_line("{not json").unwrap();
    assert!(line.contains("-32700"), "{line}");

    let stats = call(&mut w, "stats", json!({}));
    assert_eq!(stats["sessions"].as_array().unwrap().len(), 1);
    assert_eq!(call(&mut w, "close", json!({}))["closed"], true);
    let cleared = call(&mut w, "clear", json!({}));
    assert_eq!(cleared["cache"]["entries"], 0, "{cleared}");
}

#[test]
fn sessions_share_the_geometry_cache() {
    let mut w = cpu();
    call(&mut w, "open", json!({"session": "a", "scene": grid(20)}));
    let b = call(&mut w, "open", json!({"session": "b", "scene": grid(40)}));
    assert_eq!(b["stats"]["cache_misses"], 0);
    assert_eq!(b["stats"]["cache_hits"], 40);
    // Closing one session keeps what the other still uses.
    call(&mut w, "close", json!({"session": "a"}));
    let r = call(
        &mut w,
        "patch",
        json!({"session": "b", "patch": [{"op": "remove", "path": "/nodes/n0"}]}),
    );
    assert_eq!(r["stats"]["removed_nodes"], 1);
    assert_eq!(r["stats"]["cache_misses"], 0);
}

#[test]
fn verify_matches_the_standalone_verifier() {
    let dir = root().join("examples/verify");
    let mut w = cpu();
    let mut seen = 0;
    for entry in std::fs::read_dir(&dir).unwrap() {
        let case = entry.unwrap().path();
        let checks = case.join("checks.json");
        if !checks.exists() {
            continue;
        }
        let checks = std::fs::read_to_string(checks).unwrap();
        for scene in ["scene.json", "wrong.json"] {
            let path = case.join(scene);
            let Ok(text) = std::fs::read_to_string(&path) else {
                continue;
            };
            let want = serde_json::to_value(motion_sdk_verify::verify_str(&text, &checks)).unwrap();
            let got = call(
                &mut w,
                "verify",
                json!({"session": case.display().to_string(), "path": path, "checks": checks}),
            );
            assert_eq!(got["report"], want, "{}", path.display());
            assert_eq!(got["ok"], want["ok"]);
            let memo = call(
                &mut w,
                "verify",
                json!({"session": case.display().to_string(), "checks": checks}),
            );
            assert_eq!(memo["stats"]["memo"], true);
            assert_eq!(memo["report"], want);
            seen += 1;
        }
    }
    assert!(seen >= 20, "only {seen} cases");
}

#[test]
fn serve_answers_in_order_and_stops() {
    let mut w = cpu();
    let input = [
        r#"{"jsonrpc":"2.0","id":1,"method":"hello"}"#,
        "",
        r#"{"jsonrpc":"2.0","method":"stats"}"#,
        r#"{"jsonrpc":"2.0","id":2,"method":"shutdown"}"#,
        r#"{"jsonrpc":"2.0","id":3,"method":"hello"}"#,
    ]
    .join("\n");
    let mut out = Vec::new();
    serve(&mut w, input.as_bytes(), &mut out).unwrap();
    let lines: Vec<Value> = String::from_utf8(out)
        .unwrap()
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    assert_eq!(
        lines.len(),
        2,
        "notifications get no reply; nothing after shutdown"
    );
    assert_eq!(lines[0]["id"], 1);
    assert_eq!(lines[1]["id"], 2);
}

/// A cold render of `doc` the way `motion-sdk render --t` makes one.
fn cold_png(gpu: &Gpu, doc: &Value, t: f64, width: u32, height: u32) -> Vec<u8> {
    let v = validate_str(&doc.to_string(), Mode::Final);
    let scene = v.renderable().expect("renderable");
    let mut r = Renderer::with_gpu(gpu.clone(), scene, Output::Headless);
    let base = root().join("examples");
    let _ = r.load_textures(scene, &base);
    let _ = r.load_models(scene, &base);
    let target = ExportTarget {
        width: Some(width),
        height: Some(height),
        ..ExportTarget::default()
    };
    let resolved = target.resolve(&scene.canvas, scene.timeline.duration);
    FrameRenderer::new(&mut r, resolved)
        .with_captions(&target.captions)
        .at(t)
        .unwrap()
        .encode_png()
}

#[test]
fn warm_renders_match_cold_renders() {
    let gpu = match Gpu::shared() {
        Ok(g) => g,
        Err(e) => {
            eprintln!("skipping: no GPU adapter ({e})");
            return;
        }
    };
    let mut w = Worker::new(Options::default(), plain_loader());
    let tmp = std::env::temp_dir().join(format!("motion-worker-{}", std::process::id()));
    let (width, height) = (160, 160);
    let mut doc: Value = serde_json::from_str(
        &std::fs::read_to_string(root().join("examples/viral-x-loop.json")).unwrap(),
    )
    .unwrap();
    let base = root().join("examples");
    let mut n = 0;
    let mut check = |w: &mut Worker, doc: &Value, params: Value, how: &str| {
        n += 1;
        let out = tmp.join(format!("{n}.png"));
        let mut p = params;
        p["t"] = json!(1.25);
        p["width"] = json!(width);
        p["height"] = json!(height);
        p["out"] = json!(out);
        let r = call(w, "render", p);
        assert_eq!(r["ok"], true, "{r}");
        assert_eq!(r["stats"]["renderer"], how, "{r}");
        let warm = std::fs::read(&out).unwrap();
        assert!(
            warm == cold_png(&gpu, doc, 1.25, width, height),
            "render {n} ({how}) differs from a cold render; see {}",
            out.display()
        );
    };

    // First render recycles the warm-up renderer.
    call(&mut w, "open", json!({"scene": doc, "base": base}));
    check(&mut w, &doc, json!({}), "recycled");

    // Patches: transform, material, geometry, camera.
    let edits = [
        json!({"op": "replace", "path": "/camera/fov", "value": 30}),
        json!({"op": "add", "path": "/nodes/probe", "value": {"transform": {"position": [1.5, 0, 1]}, "mesh": {"geometry": {"sphere": {"radius": 0.4}}, "material": "mirror"}}}),
        json!({"op": "replace", "path": "/nodes/probe/transform/position", "value": [-1.5, 0.5, 1]}),
        json!({"op": "replace", "path": "/nodes/probe/mesh/geometry", "value": {"box": {"size": [0.6, 0.6, 0.6]}}}),
        json!({"op": "remove", "path": "/nodes/probe"}),
    ];
    for op in edits {
        let r = call(&mut w, "patch", json!({"patch": [op.clone()]}));
        assert_eq!(r["ok"], true, "{op}: {r}");
        let ops: motion_sdk_spec::Patch = serde_json::from_value(json!([op])).unwrap();
        motion_sdk_spec::patch::apply_patch(&mut doc, &ops).unwrap();
        check(&mut w, &doc, json!({}), "warm");
    }

    // A resent document is diffed into the same incremental sync.
    doc["camera"]["fov"] = json!(44);
    check(
        &mut w,
        &doc,
        json!({"scene": doc.clone(), "base": base}),
        "warm",
    );

    // A closed session hands its renderer to the next one.
    call(&mut w, "close", json!({}));
    check(
        &mut w,
        &doc,
        json!({"session": "next", "scene": doc.clone(), "base": base}),
        "recycled",
    );
    let _ = std::fs::remove_dir_all(&tmp);
}

/// Verify on the warm evaluator, kept in sync patch by patch, reports what
/// a fresh verify of the same document does.
#[test]
fn warm_verify_matches_a_fresh_one() {
    let mut w = cpu();
    let mut doc = grid(40);
    call(&mut w, "open", json!({"scene": doc.clone()}));
    let checks = json!({"checks": [
        {"moves": {"node": "n0", "direction": "up"}},
        {"stays_in_frame": {"node": "g1"}},
        {"stays_still": {"node": "n13"}},
        {"rotates": {"node": "n21", "degrees": 90, "axis": "y"}},
        {"visible": {"node": "n7"}},
    ]});
    let patches = [
        json!([{"op": "replace", "path": "/nodes/n13/transform/position", "value": [2, 1, 0]}]),
        json!([{"op": "add", "path": "/timeline/tracks/spin", "value": {"target": "n21", "property": "rotation",
            "keyframes": [{"t": 0, "value": [0, 0, 0]}, {"t": 2, "value": [0, 120, 0]}]}}]),
        json!([{"op": "replace", "path": "/camera/position", "value": [0, 4, 12]}]),
        json!([{"op": "replace", "path": "/nodes/n7/mesh/geometry", "value": {"sphere": {"radius": 3}}}]),
        json!([{"op": "add", "path": "/nodes/n7/visible", "value": false}]),
        json!([{"op": "add", "path": "/nodes/extra", "value": {"parent": "g1", "mesh": {"geometry": {"box": {}}}}}]),
        json!([{"op": "replace", "path": "/nodes/g1/transform/position", "value": [40, 0, 0]}]),
        json!([{"op": "remove", "path": "/nodes/n21/parent"}]),
    ];
    for p in patches {
        let r = call(&mut w, "patch", json!({"patch": p.clone()}));
        assert_eq!(r["ok"], true, "{p} {r}");
        let warm = call(&mut w, "verify", json!({"checks": checks.clone()}));
        assert_eq!(warm["stats"]["memo"], false);
        motion_sdk_spec::apply_patch(
            &mut doc,
            &serde_json::from_value::<Vec<_>>(p.clone()).unwrap(),
        )
        .unwrap();
        let cold = motion_sdk_verify::verify_str(&doc.to_string(), &checks.to_string());
        assert_eq!(warm["report"], serde_json::to_value(&cold).unwrap(), "{p}");
    }
}
