//! # motion-sdk-worker
//!
//! A long-lived Motion SDK process for agents that edit a scene many times:
//! `motion-sdk worker` starts it once, and every tool call after that is a
//! line of JSON-RPC 2.0 on its stdin answered by a line on its stdout.
//!
//! What stays warm between calls:
//!
//! - **The GPU.** One `wgpu` device and queue for the process, and one
//!   renderer per session whose compiled pipelines and geometry buffers
//!   survive every edit. A warm-up render at start compiles the common
//!   pipelines before the first request; a closed session's renderer is
//!   recycled for the next one. Without an adapter the worker runs CPU-only
//!   (everything but `render`).
//! - **The scene.** Each session keeps its document, typed scene, final
//!   validation report and evaluator. Patches apply in place, parsing and
//!   re-serializing only the parts they touch; a resent document is diffed
//!   against the previous one and applied as the same kind of patch, so
//!   only what changed is parsed, rehashed and synced to the renderer.
//!   Verify samples on the session's evaluator.
//! - **The content-addressed DAG cache** ([`dag`], [`cache`]). Nodes hash
//!   their own parameters plus their children's hashes; procedural geometry
//!   is keyed by its parameters alone. An edit rehashes only dirty nodes.
//!   Triangles and BVHs ([`bvh`]) are built the first time a raycast needs
//!   them and reused across edits, undos and sessions while the geometry's
//!   hash is unchanged. Every response reports `cache_hits`,
//!   `cache_misses`, `dirty_nodes` and `elapsed_ms`, with a per-stage
//!   breakdown (`load_ms`, `validate_ms`, `apply_ms`, `dag_ms`).
//!
//! ## Protocol
//!
//! Newline-delimited JSON-RPC 2.0 over stdio; logs go to stderr. Requests
//! are answered in order. Methods (params are objects; `session` defaults
//! to `"default"`, and `scene` (object or JSON text) or `path` opens or
//! updates the session first wherever a session is read):
//!
//! | Method | Params | Result |
//! | --- | --- | --- |
//! | `hello` | | protocol, version, `mode` (`gpu`/`cpu`), adapter |
//! | `open` | `scene` \| `path`, `base`? | `ok`, `issues`, `changes`, `stats` |
//! | `patch` | `patch` (RFC 6902 ops or text) | `ok`, `issues`, `changes`, `stats` |
//! | `verify` | `checks`, `fps`? | `report` (as `motion-sdk verify --json`), `stats` |
//! | `render` | `t`?, `width`?, `height`?, `out`? | PNG at `out` or `png_base64`, `stats` |
//! | `raycast` | `t`?, `x`+`y` (canvas 0..1) \| `origin`+`direction` | nearest `hit` node |
//! | `stats` | | sessions, cache size and counters |
//! | `close` | `session` | |
//! | `clear` | | drops every session and unused cache entry |
//! | `shutdown` | | answers, then the worker exits |
//!
//! The worker also exits when its stdin closes, so it never outlives the
//! process that started it.

#![forbid(unsafe_code)]

pub mod bvh;
pub mod cache;
pub mod dag;
pub mod hash;
mod session;

use std::collections::HashMap;
use std::io::{self, BufRead, Write};
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::time::Instant;

use glam::Vec3;
use motion_sdk_export::FrameRenderer;
use motion_sdk_render::{Gpu, Output, Renderer};
use motion_sdk_spec::{
    parse_patch, ChangeSet, Dirty, ExportTarget, Issue, Mode, Patch, PatchOp, SceneStream, Severity,
};
use serde_json::{json, Map, Value};

use cache::{ArtifactCache, Counts};
use dag::{Touched, Update};
use hash::Builder;
use session::{all_changed, Ray, Session};

/// Bumped when a method or result changes incompatibly.
pub const PROTOCOL: u32 = 1;

pub const METHODS: [&str; 10] = [
    "hello", "open", "patch", "verify", "render", "raycast", "stats", "close", "clear", "shutdown",
];

/// Rewrites a parsed document before validation (inlining `svg.src` files,
/// resolving library assets) relative to a base directory; returns the
/// issues it found. Errors are I/O problems the caller should see.
pub type Loader = Box<dyn FnMut(&mut Value, &Path) -> Result<Vec<Issue>, String>>;

/// A loader that leaves documents as they are.
pub fn plain_loader() -> Loader {
    Box::new(|_, _| Ok(Vec::new()))
}

#[derive(Debug, Clone)]
pub struct Options {
    /// Try to open a GPU device (else CPU-only).
    pub gpu: bool,
    /// Render a small scene at start so pipelines are compiled before the
    /// first request.
    pub warmup: bool,
    /// Budget for cached geometry and BVHs no node uses any more.
    pub cache_bytes: usize,
    /// Sessions kept at once; the least recently used is closed beyond it.
    pub max_sessions: usize,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            gpu: true,
            warmup: true,
            cache_bytes: 512 << 20,
            max_sessions: 16,
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct RpcError {
    pub code: i64,
    pub message: String,
}

impl RpcError {
    pub const INVALID_PARAMS: i64 = -32602;
    pub const UNKNOWN_SESSION: i64 = -32001;
    pub const NO_GPU: i64 = -32002;

    fn new(code: i64, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    fn params(message: impl Into<String>) -> Self {
        Self::new(Self::INVALID_PARAMS, message)
    }
}

impl std::fmt::Display for RpcError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} ({})", self.message, self.code)
    }
}

impl std::error::Error for RpcError {}

/// Timing and cache counters for one request.
struct Stats {
    t0: Instant,
    counts: Counts,
    dirty: Vec<String>,
    removed: usize,
    full: bool,
    unchanged: bool,
    changes: Option<ChangeSet>,
    extra: Map<String, Value>,
}

impl Stats {
    fn new() -> Self {
        Self {
            t0: Instant::now(),
            counts: Counts::default(),
            dirty: Vec::new(),
            removed: 0,
            full: false,
            unchanged: false,
            changes: None,
            extra: Map::new(),
        }
    }

    fn add(&mut self, up: Update) {
        self.counts.hits += up.counts.hits;
        self.counts.misses += up.counts.misses;
        self.dirty.extend(up.dirty);
        self.removed += up.removed;
        self.full |= up.full;
    }

    fn ms(&mut self, key: &str, since: Instant) {
        self.extra.insert(key.into(), json!(ms(since)));
    }

    fn json(&self, s: Option<&Session>, cache: &ArtifactCache) -> Value {
        let mut o = Map::new();
        o.insert("elapsed_ms".into(), json!(ms(self.t0)));
        o.insert("cache_hits".into(), json!(self.counts.hits));
        o.insert("cache_misses".into(), json!(self.counts.misses));
        o.insert("dirty_nodes".into(), json!(self.dirty.len()));
        if !self.dirty.is_empty() {
            let shown: Vec<&String> = self.dirty.iter().take(16).collect();
            o.insert("dirty_ids".into(), json!(shown));
        }
        o.insert("removed_nodes".into(), json!(self.removed));
        o.insert("full_rehash".into(), json!(self.full));
        o.insert("unchanged".into(), json!(self.unchanged));
        if let Some(s) = s {
            o.insert("revision".into(), json!(s.revision));
            o.insert("nodes".into(), json!(s.dag.node_count()));
            o.insert("mesh_nodes".into(), json!(s.dag.mesh_nodes()));
            o.insert("geometries".into(), json!(s.dag.geometries()));
            o.insert("scene_hash".into(), json!(hash::short(s.dag.root())));
        }
        o.insert("cache_entries".into(), json!(cache.len()));
        o.insert("cache_bytes".into(), json!(cache.bytes()));
        for (k, v) in &self.extra {
            o.insert(k.clone(), v.clone());
        }
        Value::Object(o)
    }
}

fn ms(since: Instant) -> f64 {
    (since.elapsed().as_secs_f64() * 1e6).round() / 1e3
}

fn dirty_names(d: Dirty) -> Vec<&'static str> {
    if d == Dirty::ALL {
        return vec!["all"];
    }
    const NAMES: [(Dirty, &str); 11] = [
        (Dirty::TRANSFORM, "transform"),
        (Dirty::MATERIAL, "material"),
        (Dirty::GEOMETRY, "geometry"),
        (Dirty::STRUCTURE, "structure"),
        (Dirty::CAMERA, "camera"),
        (Dirty::LIGHTING, "lighting"),
        (Dirty::ENVIRONMENT, "environment"),
        (Dirty::TIMELINE, "timeline"),
        (Dirty::STATE_MACHINE, "state_machine"),
        (Dirty::EXPORT, "export"),
        (Dirty::CANVAS, "canvas"),
    ];
    NAMES
        .iter()
        .filter(|(f, _)| d.contains(*f))
        .map(|(_, n)| *n)
        .collect()
}

fn changes_json(c: &ChangeSet) -> Value {
    json!({
        "dirty": dirty_names(c.dirty),
        "nodes": c.nodes.iter().take(32).collect::<Vec<_>>(),
        "materials": c.materials.iter().take(32).collect::<Vec<_>>(),
    })
}

/// A small scene whose render compiles the common pipelines.
const WARMUP: &str = r##"{
  "canvas": {"width": 64, "height": 64},
  "materials": {"m": {"color": "#8090a0", "roughness": 0.5}, "glass": {"color": "#ffffff", "opacity": 0.5}},
  "nodes": {
    "floor": {"mesh": {"geometry": {"box": {"size": [4, 0.1, 4]}}, "material": "m"}},
    "ball": {"transform": {"position": [0, 0.6, 0]}, "mesh": {"geometry": {"sphere": {}}, "material": "m"}},
    "pane": {"transform": {"position": [0.8, 0.6, 0.5]}, "mesh": {"geometry": {"box": {"size": [0.5, 0.5, 0.05]}}, "material": "glass"}}
  }
}"##;

enum Opened {
    Ready(String),
    /// The scene could not be opened: the result to answer with.
    Failed(Value),
}

pub struct Worker {
    opts: Options,
    loader: Loader,
    gpu: Option<Gpu>,
    gpu_note: String,
    /// A renderer with compiled pipelines no session holds.
    spare: Option<Renderer>,
    sessions: HashMap<String, Session>,
    cache: ArtifactCache,
    clock: u64,
    init_ms: f64,
    served: u64,
    started: Instant,
    stop: bool,
}

impl Worker {
    pub fn new(opts: Options, loader: Loader) -> Self {
        let started = Instant::now();
        let (gpu, gpu_note) = if opts.gpu {
            match Gpu::shared() {
                Ok(g) => {
                    let d = g.describe();
                    (Some(g), d)
                }
                Err(e) => (None, e.to_string()),
            }
        } else {
            (None, "CPU-only (GPU disabled)".to_string())
        };
        let mut w = Self {
            cache: ArtifactCache::new(opts.cache_bytes),
            opts,
            loader,
            gpu,
            gpu_note,
            spare: None,
            sessions: HashMap::new(),
            clock: 0,
            init_ms: 0.0,
            served: 0,
            started,
            stop: false,
        };
        if w.opts.warmup {
            w.warm_up();
        }
        w.init_ms = ms(started);
        w
    }

    fn warm_up(&mut self) {
        let Some(gpu) = self.gpu.clone() else {
            return;
        };
        let v = motion_sdk_spec::validate_str(WARMUP, Mode::Final);
        let Some(scene) = v.renderable() else {
            return;
        };
        let warmed = catch_unwind(AssertUnwindSafe(|| {
            let mut r = Renderer::with_gpu(gpu, scene, Output::Headless);
            let target = ExportTarget::default().resolve(&scene.canvas, scene.timeline.duration);
            FrameRenderer::new(&mut r, target).at(0.0).map(|_| r)
        }));
        match warmed {
            Ok(Ok(r)) => self.spare = Some(r),
            Ok(Err(e)) => eprintln!("motion-sdk worker: warm-up render failed: {e}"),
            Err(_) => eprintln!("motion-sdk worker: warm-up render panicked"),
        }
    }

    /// Whether `shutdown` was called.
    pub fn stopped(&self) -> bool {
        self.stop
    }

    pub fn info(&self) -> Value {
        json!({
            "protocol": PROTOCOL,
            "version": env!("CARGO_PKG_VERSION"),
            "mode": if self.gpu.is_some() { "gpu" } else { "cpu" },
            "gpu": self.gpu.as_ref().map(|_| self.gpu_note.clone()),
            "note": if self.gpu.is_some() { Value::Null } else { json!(self.gpu_note) },
            "warm": self.spare.is_some(),
            "init_ms": self.init_ms,
            "pid": std::process::id(),
            "methods": METHODS,
        })
    }

    /// Answer one line of JSON-RPC; `None` for notifications and blank lines.
    pub fn handle_line(&mut self, line: &str) -> Option<String> {
        let line = line.trim();
        if line.is_empty() {
            return None;
        }
        let req: Value = match serde_json::from_str(line) {
            Ok(v) => v,
            Err(e) => {
                return Some(reply(
                    Value::Null,
                    Err(RpcError::new(-32700, format!("not valid JSON: {e}"))),
                ))
            }
        };
        let id = req.get("id").cloned();
        let Some(method) = req.get("method").and_then(Value::as_str) else {
            return Some(reply(
                id.unwrap_or(Value::Null),
                Err(RpcError::new(-32600, "a request needs a `method`")),
            ));
        };
        let params = req.get("params").cloned().unwrap_or_else(|| json!({}));
        let session = session_name(&params);
        let result = match catch_unwind(AssertUnwindSafe(|| self.call(method, params))) {
            Ok(r) => r,
            Err(panic) => {
                let msg = panic
                    .downcast_ref::<String>()
                    .map(String::as_str)
                    .or_else(|| panic.downcast_ref::<&str>().copied())
                    .unwrap_or("panic");
                // Its renderer or evaluator may be half updated: start over.
                if let Some(mut s) = self.sessions.remove(&session) {
                    s.dag.release(&mut self.cache);
                }
                Err(RpcError::new(
                    -32603,
                    format!("internal error: {msg} (session {session:?} was reset)"),
                ))
            }
        };
        id.map(|id| reply(id, result))
    }

    pub fn call(&mut self, method: &str, params: Value) -> Result<Value, RpcError> {
        if !params.is_object() {
            return Err(RpcError::params("params must be an object"));
        }
        self.served += 1;
        self.clock += 1;
        match method {
            "hello" | "info" => Ok(self.info()),
            "open" => self.open(&params),
            "patch" => self.patch(&params),
            "verify" => self.verify(&params),
            "render" => self.render(&params),
            "raycast" => self.raycast(&params),
            "stats" => Ok(self.stats()),
            "close" => {
                let name = session_name(&params);
                let closed = self.close(&name);
                Ok(json!({ "closed": closed }))
            }
            "clear" => {
                let names: Vec<String> = self.sessions.keys().cloned().collect();
                for n in &names {
                    self.close(n);
                }
                self.cache.clear_unused();
                Ok(json!({ "closed": names.len(), "cache": self.cache.stats() }))
            }
            "shutdown" => {
                self.stop = true;
                Ok(json!({ "ok": true }))
            }
            _ => Err(RpcError::new(
                -32601,
                format!("unknown method {method:?} (one of {})", METHODS.join(", ")),
            )),
        }
    }

    fn close(&mut self, name: &str) -> bool {
        let Some(mut s) = self.sessions.remove(name) else {
            return false;
        };
        s.dag.release(&mut self.cache);
        if self.spare.is_none() {
            self.spare = s.renderer.take();
        }
        self.cache.trim();
        true
    }

    fn stats(&self) -> Value {
        let mut sessions: Vec<Value> = self
            .sessions
            .iter()
            .map(|(name, s)| {
                json!({
                    "session": name,
                    "revision": s.revision,
                    "nodes": s.dag.node_count(),
                    "renderer": s.renderer.is_some(),
                    "scene_hash": hash::short(s.dag.root()),
                })
            })
            .collect();
        sessions.sort_by(|a, b| a["session"].as_str().cmp(&b["session"].as_str()));
        json!({
            "mode": if self.gpu.is_some() { "gpu" } else { "cpu" },
            "sessions": sessions,
            "cache": self.cache.stats(),
            "spare_renderer": self.spare.is_some(),
            "requests": self.served,
            "uptime_ms": ms(self.started),
        })
    }

    fn session(&mut self, name: &str) -> Result<&mut Session, RpcError> {
        let clock = self.clock;
        let s = self.sessions.get_mut(name).ok_or_else(|| {
            RpcError::new(
                RpcError::UNKNOWN_SESSION,
                format!("no session {name:?}: open it first (pass `scene` or `path`)"),
            )
        })?;
        s.last_used = clock;
        Ok(s)
    }

    /// Open (or update) the session when the request carries a scene.
    fn ensure(&mut self, p: &Value, stats: &mut Stats) -> Result<Opened, RpcError> {
        if p.get("scene").is_some() || p.get("path").is_some() {
            return self.open_into(p, stats);
        }
        let name = session_name(p);
        self.session(&name)?;
        Ok(Opened::Ready(name))
    }

    fn failure(&self, name: &str, issues: Vec<Issue>, stats: &Stats) -> Value {
        let s = self.sessions.get(name);
        json!({
            "session": name,
            "ok": false,
            "revision": s.map_or(0, |s| s.revision),
            "issues": issues,
            "stats": stats.json(s, &self.cache),
        })
    }

    fn open_into(&mut self, p: &Value, stats: &mut Stats) -> Result<Opened, RpcError> {
        let name = session_name(p);
        let explicit_base = p.get("base").and_then(Value::as_str).map(PathBuf::from);
        let (mut doc, base) = if let Some(path) = p.get("path").and_then(Value::as_str) {
            let path = PathBuf::from(path);
            let text = std::fs::read_to_string(&path)
                .map_err(|e| RpcError::params(format!("scene file {}: {e}", path.display())))?;
            let base = explicit_base.unwrap_or_else(|| {
                path.parent()
                    .map(Path::to_path_buf)
                    .unwrap_or_else(|| PathBuf::from("."))
            });
            match serde_json::from_str::<Value>(&text) {
                Ok(v) => (v, base),
                Err(_) => {
                    let v = motion_sdk_spec::validate_str(&text, Mode::Streaming);
                    return Ok(Opened::Failed(self.failure(&name, v.report.issues, stats)));
                }
            }
        } else {
            let base = explicit_base.unwrap_or_else(|| PathBuf::from("."));
            match p.get("scene") {
                Some(Value::String(text)) => match serde_json::from_str::<Value>(text) {
                    Ok(v) => (v, base),
                    Err(_) => {
                        let v = motion_sdk_spec::validate_str(text, Mode::Streaming);
                        return Ok(Opened::Failed(self.failure(&name, v.report.issues, stats)));
                    }
                },
                Some(v) => (v.clone(), base),
                None => {
                    return Err(RpcError::params(
                        "pass `scene` (a JSON object or text) or `path`",
                    ))
                }
            }
        };
        let input = Builder::new("input")
            .bytes(base.to_string_lossy().as_bytes())
            .hash(&hash::of("doc", &doc))
            .finish();
        if let Some(s) = self.sessions.get_mut(&name) {
            if s.input == Some(input) {
                s.last_used = self.clock;
                stats.unchanged = true;
                return Ok(Opened::Ready(name));
            }
        }
        let mut issues = (self.loader)(&mut doc, &base).map_err(RpcError::params)?;
        stats.ms("load_ms", stats.t0);
        let clock = self.clock;
        if let Some(s) = self.sessions.get_mut(&name) {
            // A resend of a document opened before: apply the difference
            // as a patch, so only what changed is parsed and rehashed. If
            // that fails for any reason, open it whole as below, which
            // reports exactly what a fresh open would.
            let ops = match &s.raw {
                Some(raw) if s.base == base => resend_ops(raw, &doc),
                _ => None,
            };
            if let Some(ops) = ops.filter(|o| !o.is_empty()) {
                let t_apply = Instant::now();
                if let Ok(applied) = s.stream.apply(&ops) {
                    stats.ms("apply_ms", t_apply);
                    let t_dag = Instant::now();
                    let up = s.dag.update(
                        s.stream.document(),
                        s.stream.scene(),
                        &Touched::from_patch(&ops),
                        &mut self.cache,
                    );
                    stats.ms("dag_ms", t_dag);
                    s.after_patch(&ops, &applied.changes);
                    s.input = Some(input);
                    s.raw = Some(doc);
                    s.open_issues = issues;
                    s.last_used = clock;
                    stats.add(up);
                    stats.extra.insert("diff_ops".into(), json!(ops.len()));
                    stats.changes = Some(applied.changes);
                    return Ok(Opened::Ready(name));
                }
            }
        }
        let t_validate = Instant::now();
        let stream = match SceneStream::from_value(&doc) {
            Ok(s) => s,
            Err(report) => {
                issues.extend(report.issues);
                return Ok(Opened::Failed(self.failure(&name, issues, stats)));
            }
        };
        stats.ms("validate_ms", t_validate);
        let t_dag = Instant::now();
        let changes = match self.sessions.get_mut(&name) {
            Some(s) => {
                let before = s.dag.snapshot();
                let old = std::mem::replace(&mut s.stream, stream);
                let up = s.dag.update(
                    s.stream.document(),
                    s.stream.scene(),
                    &Touched::everything(),
                    &mut self.cache,
                );
                let mut changes = before.diff(&s.dag, old.document(), s.stream.document());
                if s.base != base {
                    changes = all_changed();
                    s.base = base;
                }
                s.changed(&changes, false);
                s.input = Some(input);
                s.raw = Some(doc);
                s.open_issues = issues;
                s.last_used = clock;
                stats.add(up);
                changes
            }
            None => {
                self.make_room();
                let mut s = Session::new(stream, base);
                let up = s.dag.update(
                    s.stream.document(),
                    s.stream.scene(),
                    &Touched::everything(),
                    &mut self.cache,
                );
                let changes = all_changed();
                s.changed(&changes, false);
                s.input = Some(input);
                s.raw = Some(doc);
                s.open_issues = issues;
                s.last_used = clock;
                stats.add(up);
                self.sessions.insert(name.clone(), s);
                changes
            }
        };
        stats.ms("dag_ms", t_dag);
        stats.changes = Some(changes);
        Ok(Opened::Ready(name))
    }

    fn make_room(&mut self) {
        while self.sessions.len() >= self.opts.max_sessions.max(1) {
            let Some(oldest) = self
                .sessions
                .iter()
                .min_by_key(|(_, s)| s.last_used)
                .map(|(n, _)| n.clone())
            else {
                return;
            };
            self.close(&oldest);
        }
    }

    /// The `ok`/`issues`/`changes`/`stats` part of a result.
    fn summary(&self, name: &str, stats: &Stats, issues: &[Issue]) -> Map<String, Value> {
        let s = self.sessions.get(name);
        let mut o = Map::new();
        o.insert("session".into(), json!(name));
        o.insert("ok".into(), json!(true));
        o.insert("revision".into(), json!(s.map_or(0, |s| s.revision)));
        o.insert("issues".into(), json!(issues));
        if let Some(c) = &stats.changes {
            o.insert("changes".into(), changes_json(c));
        }
        o.insert("stats".into(), stats.json(s, &self.cache));
        o
    }

    fn open(&mut self, p: &Value) -> Result<Value, RpcError> {
        let mut stats = Stats::new();
        match self.open_into(p, &mut stats)? {
            Opened::Failed(v) => Ok(v),
            Opened::Ready(name) => {
                let issues = self.sessions[&name].open_issues.clone();
                Ok(Value::Object(self.summary(&name, &stats, &issues)))
            }
        }
    }

    fn patch(&mut self, p: &Value) -> Result<Value, RpcError> {
        let mut stats = Stats::new();
        let name = match self.ensure(p, &mut stats)? {
            Opened::Failed(v) => return Ok(v),
            Opened::Ready(n) => n,
        };
        let ops: Patch = match p.get("patch") {
            Some(Value::String(text)) => match parse_patch(text) {
                Ok(ops) => ops,
                Err(e) => return Ok(self.failure(&name, vec![e.to_issue()], &stats)),
            },
            Some(v @ Value::Array(_)) => match serde_json::from_value(v.clone()) {
                Ok(ops) => ops,
                Err(e) => return Ok(self.failure(&name, vec![bad_patch(e)], &stats)),
            },
            Some(v @ Value::Object(_)) => match serde_json::from_value(v.clone()) {
                Ok(op) => vec![op],
                Err(e) => return Ok(self.failure(&name, vec![bad_patch(e)], &stats)),
            },
            _ => {
                return Err(RpcError::params(
                    "pass `patch`: an RFC 6902 operation, an array of them, or their JSON text",
                ))
            }
        };
        let s = self.sessions.get_mut(&name).expect("ensured");
        let t_apply = Instant::now();
        let applied = match s.stream.apply(&ops) {
            Ok(a) => a,
            Err(report) => return Ok(self.failure(&name, report.issues, &stats)),
        };
        stats.ms("apply_ms", t_apply);
        let t_dag = Instant::now();
        let up = s.dag.update(
            s.stream.document(),
            s.stream.scene(),
            &Touched::from_patch(&ops),
            &mut self.cache,
        );
        stats.ms("dag_ms", t_dag);
        s.after_patch(&ops, &applied.changes);
        stats.add(up);
        stats.changes = Some(applied.changes);
        Ok(Value::Object(self.summary(
            &name,
            &stats,
            &applied.report.issues,
        )))
    }

    fn verify(&mut self, p: &Value) -> Result<Value, RpcError> {
        let mut stats = Stats::new();
        let name = match self.ensure(p, &mut stats)? {
            Opened::Failed(v) => return Ok(v),
            Opened::Ready(n) => n,
        };
        let mut checks = match p.get("checks") {
            Some(Value::String(t)) => t.clone(),
            Some(v @ Value::Object(_)) => v.to_string(),
            Some(Value::Array(a)) => json!({ "checks": a }).to_string(),
            _ => {
                return Err(RpcError::params(
                    "pass `checks`: {\"checks\": [...]} (object or JSON text)",
                ))
            }
        };
        if let Some(fps) = p.get("fps") {
            let fps = fps
                .as_u64()
                .filter(|f| (1..=1000).contains(f))
                .ok_or_else(|| RpcError::params("`fps` takes 1 to 1000 samples per second"))?;
            if let Ok(Value::Object(mut doc)) = serde_json::from_str::<Value>(&checks) {
                doc.insert("fps".into(), fps.into());
                checks = Value::Object(doc).to_string();
            }
        }
        let s = self.sessions.get_mut(&name).expect("ensured");
        let key = Builder::new("verify")
            .hash(s.dag.root())
            .bytes(checks.as_bytes())
            .finish();
        let memo = s.memo(&key).cloned();
        stats.extra.insert("memo".into(), json!(memo.is_some()));
        let report = match memo {
            Some(r) => r,
            None => {
                let ok = s.final_report().is_ok();
                let report = match (ok, motion_sdk_verify::parse_checks(&checks)) {
                    (true, Ok(c)) => {
                        let (scene, eval) = s.scene_and_evaluator();
                        motion_sdk_verify::verify_with(scene, &c, Some(eval))
                    }
                    // Same report the CLI gives for bad checks or an invalid scene.
                    _ => motion_sdk_verify::verify_str(&s.stream.document().to_string(), &checks),
                };
                s.remember(key, report.clone());
                report
            }
        };
        let mut o = self.summary(&name, &stats, &[]);
        o.remove("issues");
        o.insert("ok".into(), json!(report.ok));
        o.insert(
            "report".into(),
            serde_json::to_value(&report).unwrap_or(Value::Null),
        );
        Ok(Value::Object(o))
    }

    fn render(&mut self, p: &Value) -> Result<Value, RpcError> {
        let mut stats = Stats::new();
        let Some(gpu) = self.gpu.clone() else {
            return Err(RpcError::new(
                RpcError::NO_GPU,
                format!("this worker is CPU-only: {}", self.gpu_note),
            ));
        };
        let name = match self.ensure(p, &mut stats)? {
            Opened::Failed(v) => return Ok(v),
            Opened::Ready(n) => n,
        };
        let dim = |k: &str| -> Result<Option<u32>, RpcError> {
            match p.get(k) {
                None | Some(Value::Null) => Ok(None),
                Some(v) => v
                    .as_u64()
                    .filter(|x| (1..=8192).contains(x))
                    .map(|x| Some(x as u32))
                    .ok_or_else(|| RpcError::params(format!("`{k}` takes 1 to 8192 pixels"))),
            }
        };
        let (w, h) = (dim("width")?, dim("height")?);
        let t = match p.get("t") {
            None | Some(Value::Null) => None,
            Some(v) => Some(
                v.as_f64()
                    .filter(|t| t.is_finite())
                    .ok_or_else(|| RpcError::params("`t` is a time in seconds"))?,
            ),
        };
        let out = p.get("out").and_then(Value::as_str).map(PathBuf::from);

        let s = self.sessions.get_mut(&name).expect("ensured");
        let errors: Vec<Issue> = s.final_report().errors().cloned().collect();
        if !errors.is_empty() {
            return Ok(self.failure(&name, errors, &stats));
        }
        let t_sync = Instant::now();
        let scene = s.stream.scene();
        let (mut renderer, how) = match s.renderer.take() {
            Some(mut r) => {
                if !s.render_pending.dirty.is_empty() {
                    r.sync(scene, &s.render_pending);
                }
                (r, "warm")
            }
            None => match self.spare.take() {
                Some(mut r) => {
                    r.sync(scene, &all_changed());
                    (r, "recycled")
                }
                None => (Renderer::with_gpu(gpu, scene, Output::Headless), "new"),
            },
        };
        s.render_pending = ChangeSet::default();
        let mut warnings: Vec<String> = Vec::new();
        for e in renderer.load_textures(scene, &s.base) {
            warnings.push(format!("{e} (drawing it as plain colour)"));
        }
        for e in renderer.load_models(scene, &s.base) {
            warnings.push(format!("{e} (not drawn)"));
        }
        for e in renderer.load_splats(scene, &s.base) {
            warnings.push(format!("{e} (not drawn)"));
        }
        stats.ms("sync_ms", t_sync);
        stats.extra.insert("renderer".into(), json!(how));

        let mut target = ExportTarget::default();
        let base = target.resolve(&scene.canvas, scene.timeline.duration);
        match (w, h) {
            (Some(w), None) => target.height = Some(scale_side(w, base.height, base.width)),
            (None, Some(h)) => target.width = Some(scale_side(h, base.width, base.height)),
            _ => {}
        }
        target.width = w.or(target.width);
        target.height = h.or(target.height);
        let mut resolved = target.resolve(&scene.canvas, scene.timeline.duration);
        let (rw, rh) = (resolved.width, resolved.height);
        if rw == 0 || rh == 0 || rw > 8192 || rh > 8192 {
            s.renderer = Some(renderer);
            return Err(RpcError::params(format!(
                "size {rw}x{rh} out of range (1..=8192)"
            )));
        }
        let time = t.or(target.frame_time).unwrap_or(resolved.start);
        resolved.motion_blur = target.motion_blur;
        let t_draw = Instant::now();
        let image = FrameRenderer::new(&mut renderer, resolved)
            .with_captions(&target.captions)
            .at(time);
        let frame = renderer.stats();
        s.renderer = Some(renderer);
        let image = image.map_err(|e| RpcError::new(-32603, format!("render failed: {e}")))?;
        stats.ms("draw_ms", t_draw);
        let t_enc = Instant::now();
        let png = image.encode_png();
        let mut o = Map::new();
        if let Some(out) = &out {
            if let Some(dir) = out.parent().filter(|d| !d.as_os_str().is_empty()) {
                std::fs::create_dir_all(dir)
                    .map_err(|e| RpcError::params(format!("{}: {e}", dir.display())))?;
            }
            std::fs::write(out, &png)
                .map_err(|e| RpcError::params(format!("{}: {e}", out.display())))?;
            o.insert("path".into(), json!(out));
        } else {
            o.insert("png_base64".into(), json!(base64(&png)));
        }
        stats.ms("encode_ms", t_enc);
        o.insert("bytes".into(), json!(png.len()));
        o.insert("width".into(), json!(rw));
        o.insert("height".into(), json!(rh));
        o.insert("t".into(), json!(time));
        o.insert(
            "pixels_hash".into(),
            json!(hash::short(
                &Builder::new("pixels").bytes(&image.data).finish()
            )),
        );
        o.insert(
            "frame".into(),
            json!({"draw_calls": frame.draw_calls, "instances": frame.instances, "culled": frame.culled}),
        );
        o.insert("adapter".into(), json!(self.gpu_note));
        o.insert("warnings".into(), json!(warnings));
        let mut summary = self.summary(&name, &stats, &[]);
        summary.remove("issues");
        o.extend(summary);
        Ok(Value::Object(o))
    }

    fn raycast(&mut self, p: &Value) -> Result<Value, RpcError> {
        let mut stats = Stats::new();
        let name = match self.ensure(p, &mut stats)? {
            Opened::Failed(v) => return Ok(v),
            Opened::Ready(n) => n,
        };
        let vec3 = |k: &str| -> Option<Vec3> {
            let a = p.get(k)?.as_array()?;
            (a.len() == 3).then(|| {
                Vec3::new(
                    a[0].as_f64().unwrap_or(f64::NAN) as f32,
                    a[1].as_f64().unwrap_or(f64::NAN) as f32,
                    a[2].as_f64().unwrap_or(f64::NAN) as f32,
                )
            })
        };
        let canvas = |k: &str| p.get(k).and_then(Value::as_f64).map(|v| v as f32);
        let ray = if let (Some(origin), Some(direction)) = (vec3("origin"), vec3("direction")) {
            Ray::World { origin, direction }
        } else if let (Some(x), Some(y)) = (canvas("x"), canvas("y")) {
            Ray::Canvas { x, y }
        } else {
            return Err(RpcError::params(
                "pass `x` and `y` (canvas fractions from the top left) \
                 or `origin` and `direction` (world space)",
            ));
        };
        let t = p.get("t").and_then(Value::as_f64).unwrap_or(0.0);
        let s = self.sessions.get_mut(&name).expect("ensured");
        let mut o = match s.raycast(t, ray).map_err(RpcError::params)? {
            Value::Object(o) => o,
            _ => Map::new(),
        };
        o.extend(self.summary(&name, &stats, &[]));
        o.remove("issues");
        Ok(Value::Object(o))
    }
}

fn bad_patch(e: serde_json::Error) -> Issue {
    Issue {
        severity: Severity::Error,
        code: "patch_failed".into(),
        path: String::new(),
        message: format!("not a patch: {e}"),
        suggested_fix: "send {\"op\":\"add\"|\"remove\"|\"replace\"|\"move\"|\"copy\"|\"test\",\"path\":\"/...\",...} or an array of them".into(),
    }
}

/// Top-level objects diffed field by field on a resend (the rest are
/// replaced whole when they change).
const FIELDWISE: [&str; 6] = [
    "camera",
    "lighting",
    "environment",
    "post",
    "canvas",
    "timeline",
];

/// The patch that turns document `old` into `new`: changed nodes and
/// materials field by field, the sections in [`FIELDWISE`] field by field,
/// anything else whole. `None` unless both are objects.
fn resend_ops(old: &Value, new: &Value) -> Option<Vec<PatchOp>> {
    fn esc(k: &str) -> String {
        k.replace('~', "~0").replace('/', "~1")
    }
    /// `add` sets a member whether or not it exists (RFC 6902).
    fn set(ops: &mut Vec<PatchOp>, path: String, v: &Value) {
        ops.push(PatchOp::Add {
            path,
            value: v.clone(),
        });
    }
    fn fields(ops: &mut Vec<PatchOp>, at: &str, a: &Value, b: &Value) {
        let (Some(a), Some(b)) = (a.as_object(), b.as_object()) else {
            set(ops, at.to_string(), b);
            return;
        };
        for (k, v) in b {
            if a.get(k) != Some(v) {
                set(ops, format!("{at}/{}", esc(k)), v);
            }
        }
        for k in a.keys().filter(|k| !b.contains_key(*k)) {
            ops.push(PatchOp::Remove {
                path: format!("{at}/{}", esc(k)),
            });
        }
    }
    let (a, b) = (old.as_object()?, new.as_object()?);
    let mut ops = Vec::new();
    for (key, bv) in b {
        let at = format!("/{}", esc(key));
        match a.get(key) {
            Some(av) if av == bv => {}
            Some(av) if FIELDWISE.contains(&key.as_str()) => fields(&mut ops, &at, av, bv),
            Some(av) if key == "nodes" || key == "materials" => {
                let (Some(am), Some(bm)) = (av.as_object(), bv.as_object()) else {
                    set(&mut ops, at, bv);
                    continue;
                };
                for (id, v) in bm {
                    let path = format!("{at}/{}", esc(id));
                    match am.get(id) {
                        Some(old) if old == v => {}
                        Some(old) => fields(&mut ops, &path, old, v),
                        None => set(&mut ops, path, v),
                    }
                }
                for id in am.keys().filter(|id| !bm.contains_key(*id)) {
                    ops.push(PatchOp::Remove {
                        path: format!("{at}/{}", esc(id)),
                    });
                }
            }
            _ => set(&mut ops, at, bv),
        }
    }
    for key in a.keys().filter(|k| !b.contains_key(*k)) {
        ops.push(PatchOp::Remove {
            path: format!("/{}", esc(key)),
        });
    }
    Some(ops)
}

fn session_name(p: &Value) -> String {
    p.get("session")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .unwrap_or("default")
        .to_string()
}

/// `given * num / den` rounded, at least 1 (as the CLI sizes a still).
fn scale_side(given: u32, num: u32, den: u32) -> u32 {
    let exact = f64::from(given) * f64::from(num) / f64::from(den.max(1));
    (exact.round() as u32).max(1)
}

fn reply(id: Value, result: Result<Value, RpcError>) -> String {
    let v = match result {
        Ok(r) => json!({"jsonrpc": "2.0", "id": id, "result": r}),
        Err(e) => {
            json!({"jsonrpc": "2.0", "id": id, "error": {"code": e.code, "message": e.message}})
        }
    };
    v.to_string()
}

fn base64(bytes: &[u8]) -> String {
    const A: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for c in bytes.chunks(3) {
        let n = (u32::from(c[0]) << 16)
            | (u32::from(*c.get(1).unwrap_or(&0)) << 8)
            | u32::from(*c.get(2).unwrap_or(&0));
        for (i, shift) in [18, 12, 6, 0].into_iter().enumerate() {
            if i <= c.len() {
                out.push(A[(n >> shift & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// Answer requests from `input` until it closes or `shutdown` is called.
pub fn serve(worker: &mut Worker, input: impl BufRead, mut output: impl Write) -> io::Result<()> {
    for line in input.lines() {
        let line = line?;
        if let Some(reply) = worker.handle_line(&line) {
            output.write_all(reply.as_bytes())?;
            output.write_all(b"\n")?;
            output.flush()?;
        }
        if worker.stopped() {
            break;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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

    /// Resending edited documents lands on the state a fresh open of each
    /// one gives, whether the difference applies as a patch or not.
    #[test]
    fn resends_match_a_fresh_open() {
        let mut doc = json!({
            "materials": {"red": {"color": "#ff0000"}, "blue": {"color": "#0000ff"}},
            "camera": {"position": [0, 2, 8]},
            "nodes": {
                "a": {"mesh": {"geometry": {"box": {}}, "material": "red"}},
                "b": {"parent": "a", "opacity": 0.5, "mesh": {"geometry": {"sphere": {}}}},
                "c": {"transform": {"position": [1, 0, 0]}}
            },
            "timeline": {"duration": 2}
        });
        type Edit = (&'static str, fn(&mut Value));
        let edits: [Edit; 9] = [
            ("node field", |d| {
                d["nodes"]["a"]["mesh"]["geometry"] = json!({"torus": {}})
            }),
            ("camera", |d| d["camera"]["fov"] = json!(30)),
            ("material", |d| {
                d["materials"]["blue"]["roughness"] = json!(0.2)
            }),
            ("add node", |d| d["nodes"]["d"] = json!({"parent": "c"})),
            ("remove node", |d| {
                d["nodes"].as_object_mut().unwrap().remove("b");
            }),
            ("remove field", |d| {
                d["nodes"]["c"].as_object_mut().unwrap().remove("transform");
            }),
            ("new section", |d| {
                d["lighting"] = json!({"rig": "studio_soft"})
            }),
            ("drop section", |d| {
                d.as_object_mut().unwrap().remove("camera");
            }),
            ("several", |d| {
                d["nodes"]["a"]["opacity"] = json!(0.25);
                d["timeline"]["duration"] = json!(3);
                d["seed"] = json!(9);
            }),
        ];
        let mut w = cpu();
        w.open(&json!({"scene": doc.clone()})).unwrap();
        for (what, edit) in edits {
            edit(&mut doc);
            let r = w.open(&json!({"scene": doc.clone()})).unwrap();
            assert_eq!(r["ok"], true, "{what}: {r}");
            assert!(r["stats"]["diff_ops"].as_u64().is_some(), "{what}: {r}");
            let mut fresh = cpu();
            fresh.open(&json!({"scene": doc.clone()})).unwrap();
            let (a, b) = (&w.sessions["default"], &fresh.sessions["default"]);
            assert_eq!(a.stream.document(), b.stream.document(), "{what}");
            assert_eq!(a.stream.scene(), b.stream.scene(), "{what}");
            assert_eq!(a.dag.root(), b.dag.root(), "{what}");
        }
        // A resend that cannot apply as a patch opens whole and still ends
        // up the same.
        doc["nodes"]["a"]["opacity"] = json!(7);
        let bad = w.open(&json!({"scene": doc.clone()})).unwrap();
        assert_eq!(bad["ok"], false, "{bad}");
    }

    #[test]
    fn base64_matches_rfc4648() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn dirty_names_cover_all() {
        assert_eq!(dirty_names(Dirty::ALL), vec!["all"]);
        assert_eq!(
            dirty_names(Dirty::TRANSFORM | Dirty::CAMERA),
            vec!["transform", "camera"]
        );
        assert!(dirty_names(Dirty::NONE).is_empty());
    }
}
