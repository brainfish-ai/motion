//! Cold CLI per edit versus the warm worker, on generated scenes.
//!
//! ```text
//! cargo build --release -p motion-sdk-cli
//! cargo run --release -p motion-sdk-worker --example warm_bench -- \
//!     [--bin target/release/motion-sdk] [--sizes 10,100,500,1000] \
//!     [--cold 15] [--warm 60] [--preview 256 (0: skip)] [--out target/warm-bench]
//! ```
//!
//! For each scene size it measures three operations an agent repeats after
//! every edit: **build** (load, validate and build the scene), **verify**
//! (motion checks over the timeline) and **preview** (one PNG frame), in
//! three ways:
//!
//! - **cold**: a new `motion-sdk` process per edit (`validate --final`,
//!   `verify --json`, `render --t`), the scene written to a file each time;
//! - **warm full**: the worker after `clear` (no sessions, no cached
//!   geometry; device and pipelines stay warm), then `open`, `verify` and
//!   `render`;
//! - **warm incremental**: one small edit per iteration as a JSON patch (a
//!   node's transform, the camera, a material, a node's geometry) or as the
//!   whole document resent, then `verify` and `render`.
//!
//! Every edit uses a value not seen before, so neither the verify memo nor
//! the geometry cache can answer from an earlier iteration. Times are
//! client round trips over the pipe (JSON encode, write, parse included);
//! the worker's own `elapsed_ms` is recorded next to them. Also measured: the
//! process floor (`motion-sdk --version`). Results go to `<out>/results.md`
//! and `<out>/results.json`.

use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::Instant;

use serde_json::{json, Value};

struct Args {
    bin: PathBuf,
    sizes: Vec<usize>,
    cold: usize,
    warm: usize,
    preview: u32,
    out: PathBuf,
}

fn args() -> Args {
    let mut a = Args {
        bin: PathBuf::from("target/release/motion-sdk"),
        sizes: vec![10, 100, 500, 1000],
        cold: 15,
        warm: 60,
        preview: 256,
        out: PathBuf::from("target/warm-bench"),
    };
    let mut it = std::env::args().skip(1);
    while let Some(flag) = it.next() {
        let mut value = || it.next().unwrap_or_else(|| panic!("{flag} needs a value"));
        match flag.as_str() {
            "--bin" => a.bin = value().into(),
            "--sizes" => a.sizes = value().split(',').map(|s| s.parse().unwrap()).collect(),
            "--cold" => a.cold = value().parse().unwrap(),
            "--warm" => a.warm = value().parse().unwrap(),
            "--preview" => a.preview = value().parse().unwrap(),
            "--out" => a.out = value().into(),
            _ => panic!("unknown flag {flag}"),
        }
    }
    a
}

const SHAPES: usize = 9;

/// `i`-th procedural geometry: nine kinds, each with a few parameter sets,
/// so a scene has many distinct geometries and many shared ones.
fn geometry(i: usize) -> Value {
    let v = (i / SHAPES % 4) as f64;
    match i % SHAPES {
        0 => json!({"box": {"size": [0.6 + 0.1 * v, 0.6, 0.6]}}),
        1 => json!({"rounded_box": {"size": [0.7, 0.5 + 0.1 * v, 0.7], "radius": 0.08}}),
        2 => json!({"sphere": {"radius": 0.35 + 0.05 * v, "segments": 32}}),
        3 => json!({"cylinder": {"radius": 0.3, "height": 0.8 + 0.1 * v}}),
        4 => json!({"cone": {"radius": 0.35, "height": 0.8 + 0.1 * v}}),
        5 => json!({"capsule": {"radius": 0.2, "length": 0.5 + 0.1 * v}}),
        6 => json!({"torus": {"radius": 0.35 + 0.05 * v, "tube": 0.12}}),
        7 => json!({"torus_knot": {"radius": 0.3 + 0.03 * v, "tube": 0.08}}),
        _ => json!({"icosahedron": {"radius": 0.4, "detail": (v as u32) % 3}}),
    }
}

/// `n` mesh nodes under groups of 10, laid out on a grid facing the camera,
/// with 8 materials, a light rig, a floor and every tenth node animated.
fn scene(n: usize) -> Value {
    let side = (n as f64).sqrt().ceil() as usize;
    let spacing = 1.4;
    let half = side as f64 * spacing / 2.0;
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        "floor".into(),
        json!({"transform": {"position": [0, -0.6, 0], "rotation": [-90, 0, 0]},
               "mesh": {"geometry": {"plane": {"size": [half * 2.0 + 4.0, half * 2.0 + 4.0]}}, "material": "floor"}}),
    );
    for g in 0..n.div_ceil(10) {
        nodes.insert(
            format!("g{g}"),
            json!({"transform": {"position": [0, 0, 0]}}),
        );
    }
    let mut tracks = serde_json::Map::new();
    for i in 0..n {
        let (x, z) = ((i % side) as f64, (i / side) as f64);
        let pos = [x * spacing - half, 0.0, -z * spacing];
        nodes.insert(
            format!("n{i}"),
            json!({
                "parent": format!("g{}", i / 10),
                "transform": {"position": pos, "rotation": [0, (i * 37 % 360) as f64, 0]},
                "mesh": {"geometry": geometry(i), "material": format!("m{}", i % 8)},
            }),
        );
        if i % 10 == 3 {
            tracks.insert(
                format!("bob{i}"),
                json!({"target": format!("n{i}"), "property": "position", "keyframes": [
                    {"t": 0, "value": pos, "easing": "ease_in_out_sine"},
                    {"t": 2, "value": [pos[0], 1.0, pos[2]]},
                ]}),
            );
        }
        if i % 10 == 7 {
            tracks.insert(
                format!("spin{i}"),
                json!({"target": format!("n{i}"), "property": "rotation", "keyframes": [
                    {"t": 0, "value": [0, 0, 0], "easing": "linear"},
                    {"t": 2, "value": [0, 180, 0]},
                ]}),
            );
        }
    }
    let colors = [
        "#e8623a", "#3a8be8", "#f2f0ea", "#2fbf71", "#f5c542", "#9b5de5", "#222831", "#ff6b9a",
    ];
    let mut materials = serde_json::Map::new();
    for (i, c) in colors.iter().enumerate() {
        materials.insert(
            format!("m{i}"),
            json!({"color": c, "roughness": 0.25 + 0.08 * i as f64, "metalness": if i % 3 == 2 { 1.0 } else { 0.0 }}),
        );
    }
    materials.insert(
        "floor".into(),
        json!({"color": "#3b3f46", "roughness": 0.9}),
    );
    let depth = (n / side.max(1)) as f64 * spacing;
    json!({
        "canvas": {"width": 640, "height": 360, "fps": 30},
        "camera": {"position": [0, half.max(3.0) * 0.9 + 2.0, half.max(3.0) * 1.6 + 3.0], "target": [0, 0, -depth / 2.0], "fov": 45},
        "lighting": {"rig": "studio_soft"},
        "materials": materials,
        "nodes": nodes,
        "timeline": {"duration": 2, "tracks": tracks},
    })
}

/// Checks that pass on [`scene`]: they touch animated, static and
/// screen-space properties.
fn checks(n: usize) -> Value {
    let mut c = vec![
        json!({"moves": {"node": "n3", "direction": "up"}}),
        json!({"stays_still": {"node": "n0"}}),
        json!({"stays_in_frame": {"node": "n0"}}),
    ];
    if n > 7 {
        c.push(json!({"rotates": {"node": "n7", "degrees": 180, "axis": "y"}}));
    }
    json!({"fps": 30, "checks": c})
}

struct Worker {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    id: u64,
}

struct Reply {
    result: Value,
    round_trip_ms: f64,
}

impl Worker {
    fn start(bin: &Path) -> Self {
        let mut child = Command::new(bin)
            .arg("worker")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .expect("start motion-sdk worker");
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Self {
            child,
            stdin,
            stdout,
            id: 0,
        }
    }

    fn call(&mut self, method: &str, params: Value) -> Reply {
        self.id += 1;
        let line = json!({"jsonrpc": "2.0", "id": self.id, "method": method, "params": params})
            .to_string();
        let t0 = Instant::now();
        self.stdin.write_all(line.as_bytes()).unwrap();
        self.stdin.write_all(b"\n").unwrap();
        self.stdin.flush().unwrap();
        let mut reply = String::new();
        self.stdout.read_line(&mut reply).unwrap();
        let round_trip_ms = t0.elapsed().as_secs_f64() * 1e3;
        let v: Value = serde_json::from_str(&reply).expect("a JSON reply");
        if let Some(e) = v.get("error") {
            panic!("{method}: {e}");
        }
        Reply {
            result: v["result"].clone(),
            round_trip_ms,
        }
    }
}

/// One measured series: round trips, the worker's own times and the last
/// result's cache stats.
#[derive(Default)]
struct Series {
    ms: Vec<f64>,
    worker_ms: Vec<f64>,
    last: Value,
}

impl Series {
    fn push(&mut self, r: Reply) {
        self.ms.push(r.round_trip_ms);
        if let Some(e) = r.result["stats"]["elapsed_ms"].as_f64() {
            self.worker_ms.push(e);
        }
        self.last = r.result["stats"].clone();
    }

    fn time(&mut self, ms: f64) {
        self.ms.push(ms);
    }

    fn json(&self) -> Value {
        json!({
            "median_ms": median(&self.ms), "p95_ms": p95(&self.ms), "samples": self.ms.len(),
            "worker_median_ms": (!self.worker_ms.is_empty()).then(|| median(&self.worker_ms)),
            "cache_hits": self.last.get("cache_hits"), "cache_misses": self.last.get("cache_misses"),
            "dirty_nodes": self.last.get("dirty_nodes"),
            "last_stats": self.last,
        })
    }
}

fn sorted(v: &[f64]) -> Vec<f64> {
    let mut s = v.to_vec();
    s.sort_by(f64::total_cmp);
    s
}

fn median(v: &[f64]) -> f64 {
    let s = sorted(v);
    if s.is_empty() {
        return f64::NAN;
    }
    let m = s.len() / 2;
    if s.len() % 2 == 0 {
        (s[m - 1] + s[m]) / 2.0
    } else {
        s[m]
    }
}

fn p95(v: &[f64]) -> f64 {
    let s = sorted(v);
    if s.is_empty() {
        return f64::NAN;
    }
    s[((s.len() as f64 * 0.95).ceil() as usize).clamp(1, s.len()) - 1]
}

fn run(bin: &Path, args: &[&str]) -> f64 {
    let t0 = Instant::now();
    let o = Command::new(bin)
        .args(args)
        .output()
        .expect("run motion-sdk");
    let ms = t0.elapsed().as_secs_f64() * 1e3;
    // verify exits non-zero only when checks fail; they pass here.
    assert!(
        o.status.success(),
        "motion-sdk {args:?}: {}",
        String::from_utf8_lossy(&o.stderr)
    );
    ms
}

/// The edit kinds, as a patch for iteration `i` (unique per iteration).
fn edit(kind: &str, n: usize, i: usize) -> Value {
    let k = n / 2;
    let d = i as f64 * 1e-3;
    match kind {
        "transform" => {
            json!([{"op": "replace", "path": format!("/nodes/n{k}/transform/position"), "value": [d, 0.1, -d]}])
        }
        "camera" => json!([{"op": "replace", "path": "/camera/fov", "value": 45.0 - 5.0 * d}]),
        "material" => {
            json!([{"op": "replace", "path": "/materials/m1/color", "value": format!("#{:06x}", 0x3a8be8 + i)}])
        }
        "geometry" => {
            json!([{"op": "replace", "path": format!("/nodes/n{k}/mesh/geometry"), "value": {"torus": {"radius": 0.5 + d, "tube": 0.12}}}])
        }
        _ => unreachable!(),
    }
}

const EDITS: [&str; 4] = ["transform", "camera", "material", "geometry"];

fn cpu() -> String {
    std::fs::read_to_string("/proc/cpuinfo")
        .ok()
        .and_then(|s| {
            s.lines()
                .find(|l| l.starts_with("model name"))
                .and_then(|l| l.split(':').nth(1))
                .map(|m| m.trim().to_string())
        })
        .unwrap_or_else(|| std::env::consts::ARCH.to_string())
}

fn main() {
    let a = args();
    let bin = std::fs::canonicalize(&a.bin).unwrap_or_else(|_| {
        panic!(
            "no motion-sdk at {}: cargo build --release -p motion-sdk-cli",
            a.bin.display()
        )
    });
    std::fs::create_dir_all(&a.out).unwrap();
    let tmp = a.out.join("scratch");
    std::fs::create_dir_all(&tmp).unwrap();
    let size = a.preview.to_string();

    let mut floor = Series::default();
    for _ in 0..a.warm.max(20) {
        floor.time(run(&bin, &["--version"]));
    }
    eprintln!("process floor: median {:.2} ms", median(&floor.ms));

    let t_start = Instant::now();
    let mut w = Worker::start(&bin);
    let hello = w.call("hello", json!({}));
    let startup_ms = t_start.elapsed().as_secs_f64() * 1e3;
    let adapter = hello.result["gpu"]
        .as_str()
        .unwrap_or("none (CPU-only)")
        .to_string();
    let gpu = hello.result["mode"] == "gpu" && a.preview > 0;
    eprintln!("worker: {adapter}, ready in {startup_ms:.0} ms");

    let mut results = Vec::new();
    for &n in &a.sizes {
        let doc = scene(n);
        let checks = checks(n);
        let checks_text = checks.to_string();
        let scene_path = tmp.join(format!("scene-{n}.json"));
        let checks_path = tmp.join(format!("checks-{n}.json"));
        let png = tmp.join(format!("still-{n}.png"));
        std::fs::write(&checks_path, &checks_text).unwrap();
        let (sp, cp, pp) = (
            scene_path.to_str().unwrap(),
            checks_path.to_str().unwrap(),
            png.to_str().unwrap(),
        );
        let bytes = doc.to_string().len();

        // Cold: a process per edit, the edited scene written to a file.
        let (mut cold_build, mut cold_verify, mut cold_preview) =
            (Series::default(), Series::default(), Series::default());
        let mut edited = doc.clone();
        for i in 0..a.cold {
            let ops: motion_sdk_spec::Patch =
                serde_json::from_value(edit("transform", n, i + 1)).unwrap();
            motion_sdk_spec::patch::apply_patch(&mut edited, &ops).unwrap();
            std::fs::write(&scene_path, edited.to_string()).unwrap();
            cold_build.time(run(&bin, &["validate", sp, "--final"]));
            cold_verify.time(run(&bin, &["verify", sp, cp, "--json"]));
            if gpu {
                cold_preview.time(run(
                    &bin,
                    &[
                        "render", sp, "--t", "1", "--width", &size, "--height", &size, "-o", pp,
                    ],
                ));
            }
        }
        eprintln!(
            "{n} nodes cold: build {:.1} verify {:.1} preview {:.1} ms",
            median(&cold_build.ms),
            median(&cold_verify.ms),
            median(&cold_preview.ms)
        );

        // Warm, full rebuild: nothing cached but the device and pipelines.
        std::fs::write(&scene_path, doc.to_string()).unwrap();
        let (mut full_build, mut full_verify, mut full_preview) =
            (Series::default(), Series::default(), Series::default());
        let render = |w: &mut Worker, session: &str| {
            w.call(
                "render",
                json!({"session": session, "t": 1, "width": a.preview, "height": a.preview, "out": pp}),
            )
        };
        let full_iters = (a.warm / 3).max(10);
        for _ in 0..full_iters {
            w.call("clear", json!({}));
            let r = w.call("open", json!({"session": "full", "path": sp}));
            assert_eq!(r.result["ok"], true, "{}", r.result);
            full_build.push(r);
            let r = w.call("verify", json!({"session": "full", "checks": checks}));
            assert_eq!(r.result["ok"], true, "checks fail: {}", r.result["report"]);
            full_verify.push(r);
            if gpu {
                full_preview.push(render(&mut w, "full"));
            }
        }

        // Warm, incremental: one edit per iteration.
        w.call("clear", json!({}));
        let mut inc = serde_json::Map::new();
        for kind in EDITS {
            let session = format!("inc-{kind}");
            w.call(
                "open",
                json!({"session": session, "scene": doc, "base": "."}),
            );
            if gpu {
                render(&mut w, &session);
            }
            let (mut b, mut v, mut p) = (Series::default(), Series::default(), Series::default());
            for i in 0..a.warm {
                let r = w.call(
                    "patch",
                    json!({"session": session, "patch": edit(kind, n, i + 1)}),
                );
                assert_eq!(r.result["ok"], true, "{kind}: {}", r.result);
                b.push(r);
                let r = w.call("verify", json!({"session": session, "checks": checks}));
                assert_eq!(r.result["stats"]["memo"], false);
                v.push(r);
                if gpu {
                    p.push(render(&mut w, &session));
                }
            }
            inc.insert(
                kind.into(),
                json!({"build": b.json(), "verify": v.json(), "preview": p.json()}),
            );
        }

        // Warm, the whole document resent with one transform edit (what an
        // MCP client that only holds the JSON sends).
        let session = "inc-resend";
        w.call(
            "open",
            json!({"session": session, "scene": doc, "base": "."}),
        );
        if gpu {
            render(&mut w, session);
        }
        let (mut b, mut v, mut p) = (Series::default(), Series::default(), Series::default());
        let mut edited = doc.clone();
        for i in 0..a.warm {
            let ops: motion_sdk_spec::Patch =
                serde_json::from_value(edit("transform", n, i + 1)).unwrap();
            motion_sdk_spec::patch::apply_patch(&mut edited, &ops).unwrap();
            let r = w.call(
                "open",
                json!({"session": session, "scene": edited, "base": "."}),
            );
            assert_eq!(r.result["changes"]["dirty"], json!(["transform"]));
            b.push(r);
            v.push(w.call("verify", json!({"session": session, "checks": checks})));
            if gpu {
                p.push(render(&mut w, session));
            }
        }
        inc.insert(
            "resend".into(),
            json!({"build": b.json(), "verify": v.json(), "preview": p.json()}),
        );

        eprintln!(
            "{n} nodes warm: full build {:.2} ms, incremental transform build {:.2} verify {:.2} preview {:.2} ms",
            median(&full_build.ms),
            inc["transform"]["build"]["median_ms"].as_f64().unwrap(),
            inc["transform"]["verify"]["median_ms"].as_f64().unwrap(),
            inc["transform"]["preview"]["median_ms"].as_f64().unwrap_or(f64::NAN),
        );
        let stats = w.call("stats", json!({})).result;
        results.push(json!({
            "nodes": n,
            "scene_bytes": bytes,
            "geometries": full_build.last.get("geometries"),
            "cold": {"build": cold_build.json(), "verify": cold_verify.json(), "preview": cold_preview.json()},
            "warm_full": {"build": full_build.json(), "verify": full_verify.json(), "preview": full_preview.json()},
            "warm_incremental": inc,
            "cache": stats["cache"],
        }));
        w.call("clear", json!({}));
    }
    w.call("shutdown", json!({}));
    let _ = w.child.wait();

    let threads = std::thread::available_parallelism().map_or(0, |n| n.get());
    let env = json!({
        "cpu": cpu(),
        "threads": threads,
        "os": format!("{} {}", std::env::consts::OS, std::env::consts::ARCH),
        "adapter": adapter,
        "preview": format!("{0}x{0}", a.preview),
        "cold_iterations": a.cold,
        "warm_iterations": a.warm,
        "worker_startup_ms": startup_ms,
        "process_floor": floor.json(),
    });
    let report = json!({"environment": env, "results": results});
    std::fs::write(
        a.out.join("results.json"),
        serde_json::to_string_pretty(&report).unwrap(),
    )
    .unwrap();
    let md = markdown(&report);
    std::fs::write(a.out.join("results.md"), &md).unwrap();
    println!("{md}");
    let _ = std::fs::remove_dir_all(&tmp);
}

fn f(v: &Value) -> String {
    match v.as_f64() {
        Some(x) if x.is_finite() && x < 10.0 => format!("{x:.2}"),
        Some(x) if x.is_finite() => format!("{x:.1}"),
        _ => "-".into(),
    }
}

fn speedup(cold: &Value, warm: &Value) -> String {
    match (cold.as_f64(), warm.as_f64()) {
        (Some(c), Some(w)) if c.is_finite() && w > 0.0 => format!("{:.0}x", c / w),
        _ => "-".into(),
    }
}

fn markdown(r: &Value) -> String {
    let env = &r["environment"];
    let floor = &env["process_floor"];
    let mut s = String::new();
    s += &format!(
        "CPU: {} ({} threads), {}. GPU adapter: {}. Preview {}. Cold: {} iterations, warm: {}.\n\
         Process floor (`motion-sdk --version`): median {} ms, p95 {} ms. Worker start (spawn, device, warm-up render): {:.0} ms, once.\n\n",
        env["cpu"].as_str().unwrap_or("?"),
        env["threads"],
        env["os"].as_str().unwrap_or("?"),
        env["adapter"].as_str().unwrap_or("?"),
        env["preview"].as_str().unwrap_or("?"),
        env["cold_iterations"],
        env["warm_iterations"],
        f(&floor["median_ms"]),
        f(&floor["p95_ms"]),
        env["worker_startup_ms"].as_f64().unwrap_or(f64::NAN),
    );
    s += "Median / p95 round trip in ms. Speedup is cold median over warm incremental median.\n\n";
    s += "| Nodes | Step | Cold CLI per edit | Warm full rebuild | Warm incremental (one node moved) | Speedup |\n";
    s += "| ---: | --- | ---: | ---: | ---: | ---: |\n";
    for res in r["results"].as_array().unwrap() {
        for step in ["build", "verify", "preview"] {
            let c = &res["cold"][step];
            let full = &res["warm_full"][step];
            let inc = &res["warm_incremental"]["transform"][step];
            s += &format!(
                "| {} | {} | {} / {} | {} / {} | {} / {} | {} |\n",
                res["nodes"],
                step,
                f(&c["median_ms"]),
                f(&c["p95_ms"]),
                f(&full["median_ms"]),
                f(&full["p95_ms"]),
                f(&inc["median_ms"]),
                f(&inc["p95_ms"]),
                speedup(&c["median_ms"], &inc["median_ms"]),
            );
        }
    }
    s += "\nWarm incremental by edit, median round trip in ms (build / verify / preview), with the build's \
          dirty nodes and geometry cache hits / misses.\n\n";
    s += "| Nodes | Transform | Camera | Material | Geometry | Whole document resent |\n";
    s += "| ---: | --- | --- | --- | --- | --- |\n";
    for res in r["results"].as_array().unwrap() {
        let mut row = format!("| {} ", res["nodes"]);
        for kind in ["transform", "camera", "material", "geometry", "resend"] {
            let e = &res["warm_incremental"][kind];
            row += &format!(
                "| {} / {} / {} ({} dirty, {}/{}) ",
                f(&e["build"]["median_ms"]),
                f(&e["verify"]["median_ms"]),
                f(&e["preview"]["median_ms"]),
                e["build"]["dirty_nodes"],
                e["build"]["cache_hits"],
                e["build"]["cache_misses"],
            );
        }
        s += &row;
        s += "|\n";
    }
    s
}
