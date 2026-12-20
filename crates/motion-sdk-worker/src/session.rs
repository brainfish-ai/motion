//! One scene being edited: its document, DAG, warm renderer and evaluator,
//! and what changed since each of them last caught up.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::time::Instant;

use glam::{Mat4, Vec3, Vec4};
use motion_sdk_core::Evaluator;
use motion_sdk_render::Renderer;
use motion_sdk_spec::{ChangeSet, Dirty, Mode, PatchOp, Report, SceneStream};
use motion_sdk_verify::VerifyReport;
use serde_json::Value;

use crate::dag::Dag;
use crate::hash::Hash;

/// Verify reports kept per session, keyed by scene and checks hashes.
const VERIFY_MEMO: usize = 32;

pub struct Session {
    pub stream: SceneStream,
    /// Where relative asset paths resolve.
    pub base: PathBuf,
    pub dag: Dag,
    pub revision: u64,
    /// Hash of the last document opened as is (no patch since), to answer a
    /// resend of the same document without validating it again.
    pub input: Option<Hash>,
    /// That document as loaded (before defaults are filled in), so a resend
    /// can be diffed against it and applied as a patch.
    pub raw: Option<Value>,
    /// Issues from opening (asset resolution and streaming validation).
    pub open_issues: Vec<motion_sdk_spec::Issue>,
    /// Final-mode report for `revision`.
    final_report: Option<(u64, Report)>,
    pub renderer: Option<Renderer>,
    /// Changes the renderer has not seen.
    pub render_pending: ChangeSet,
    evaluator: Option<Evaluator>,
    eval_pending: ChangeSet,
    verify_memo: VecDeque<(Hash, VerifyReport)>,
    pub last_used: u64,
}

pub fn merge(into: &mut ChangeSet, more: &ChangeSet) {
    into.dirty |= more.dirty;
    into.nodes.extend(more.nodes.iter().cloned());
    into.materials.extend(more.materials.iter().cloned());
}

pub fn all_changed() -> ChangeSet {
    ChangeSet {
        dirty: Dirty::ALL,
        ..ChangeSet::default()
    }
}

/// Patches that only move, turn or scale nodes by non-zero amounts: they
/// cannot change any validation report (the stream's own fast path rule).
fn transform_only(patch: &[PatchOp]) -> bool {
    !patch.is_empty()
        && patch.iter().all(|op| {
            let (path, value) = match op {
                PatchOp::Replace { path, value } | PatchOp::Add { path, value } => (path, value),
                _ => return false,
            };
            let Some(rest) = path.strip_prefix("/nodes/") else {
                return false;
            };
            let Some((_, field)) = rest.split_once("/transform/") else {
                return false;
            };
            let field = field.split('/').next().unwrap_or("");
            let nums = |v: &Value| match v {
                Value::Array(a) => a.iter().all(|x| {
                    x.as_f64().is_some_and(|f| {
                        f.is_finite() && f.abs() < 1e30 && (field != "scale" || f != 0.0)
                    })
                }),
                x => x.as_f64().is_some_and(|f| {
                    f.is_finite() && f.abs() < 1e30 && (field != "scale" || f != 0.0)
                }),
            };
            matches!(field, "position" | "rotation" | "scale") && nums(value)
        })
}

impl Session {
    pub fn new(stream: SceneStream, base: PathBuf) -> Self {
        Self {
            stream,
            base,
            dag: Dag::default(),
            revision: 0,
            input: None,
            raw: None,
            open_issues: Vec::new(),
            final_report: None,
            renderer: None,
            render_pending: all_changed(),
            evaluator: None,
            eval_pending: ChangeSet::default(),
            verify_memo: VecDeque::new(),
            last_used: 0,
        }
    }

    /// Record a committed change for the renderer and evaluator.
    pub fn changed(&mut self, changes: &ChangeSet, keep_report: bool) {
        self.revision += 1;
        merge(&mut self.render_pending, changes);
        merge(&mut self.eval_pending, changes);
        match (&mut self.final_report, keep_report) {
            (Some((rev, _)), true) => *rev = self.revision,
            _ => self.final_report = None,
        }
    }

    pub fn after_patch(&mut self, patch: &[PatchOp], changes: &ChangeSet) {
        self.input = None;
        self.raw = None;
        self.changed(changes, transform_only(patch));
    }

    /// Strict validation of the current scene, computed once per revision.
    pub fn final_report(&mut self) -> &Report {
        if self
            .final_report
            .as_ref()
            .is_none_or(|(r, _)| *r != self.revision)
        {
            let report = motion_sdk_spec::validate_scene(self.stream.scene(), Mode::Final);
            self.final_report = Some((self.revision, report));
        }
        &self.final_report.as_ref().expect("set above").1
    }

    pub fn memo(&self, key: &Hash) -> Option<&VerifyReport> {
        self.verify_memo
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, r)| r)
    }

    pub fn remember(&mut self, key: Hash, report: VerifyReport) {
        if self.verify_memo.len() == VERIFY_MEMO {
            self.verify_memo.pop_front();
        }
        self.verify_memo.push_back((key, report));
    }

    /// The evaluator, caught up with every change.
    pub fn evaluator(&mut self) -> &mut Evaluator {
        let scene = self.stream.scene();
        match &mut self.evaluator {
            Some(e) => {
                if !self.eval_pending.dirty.is_empty() {
                    e.sync(scene, &self.eval_pending);
                }
            }
            None => self.evaluator = Some(Evaluator::new(scene)),
        }
        self.eval_pending = ChangeSet::default();
        self.evaluator.as_mut().expect("set above")
    }

    /// The scene and its evaluator, caught up with every change.
    pub fn scene_and_evaluator(&mut self) -> (&motion_sdk_spec::Scene, &Evaluator) {
        self.evaluator();
        let e = self.evaluator.as_ref().expect("set by evaluator()");
        (self.stream.scene(), e)
    }

    /// The nearest node hit by a ray at time `t`. The ray is either
    /// `origin` + `direction` in world space or a point on the canvas
    /// (`x`, `y` in 0..1 from the top left) through the camera.
    pub fn raycast(&mut self, t: f64, ray: Ray) -> Result<Value, String> {
        let canvas = &self.stream.scene().canvas;
        let aspect = canvas.width.max(1) as f32 / canvas.height.max(1) as f32;
        let frame = self.evaluator().evaluate(t);
        let (origin, dir) = match ray {
            Ray::World { origin, direction } => (origin, direction),
            Ray::Canvas { x, y } => {
                let cam = frame
                    .camera
                    .as_ref()
                    .ok_or("the scene has no camera at this time")?;
                let inv = (cam.projection(aspect) * cam.view()).inverse();
                let (nx, ny) = (x * 2.0 - 1.0, 1.0 - y * 2.0);
                let unproject = |z: f32| {
                    let p = inv * Vec4::new(nx, ny, z, 1.0);
                    p.truncate() / p.w
                };
                let (near, far) = (unproject(0.0), unproject(1.0));
                (near, far - near)
            }
        };
        let dir = dir.normalize_or_zero();
        if dir == Vec3::ZERO || !origin.is_finite() {
            return Err("the ray needs a finite origin and a non-zero direction".into());
        }
        let graph = self.evaluator.as_ref().expect("evaluated above").graph();
        let scene = self.stream.scene();
        let expanded = scene.expanded();
        let mut best: Option<(f32, usize, u32)> = None;
        let (mut tested, mut built, mut build_ms) = (0u32, 0u32, 0.0f64);
        let mut scratch = Vec::new();
        for (i, id) in graph.ids.iter().enumerate() {
            if !frame.world_visible.get(i).copied().unwrap_or(false) {
                continue;
            }
            let Some(art) = self.dag.artifact(id) else {
                continue;
            };
            let world = frame.world[i];
            let instances: Vec<Mat4> = match expanded
                .nodes
                .get(id)
                .and_then(|n| n.mesh.as_ref())
                .and_then(|m| m.instances.as_ref())
            {
                Some(inst) => {
                    let terrain =
                        |tid: &str| match &expanded.nodes.get(tid)?.mesh.as_ref()?.geometry {
                            motion_sdk_spec::Geometry::Terrain(t) => Some(t),
                            _ => None,
                        };
                    inst.expand_with(scene.seed, terrain, &mut scratch);
                    scratch
                        .iter()
                        .map(|it| {
                            world
                                * motion_sdk_core::graph::trs(
                                    it.position.into(),
                                    it.rotation.into(),
                                    it.scale.into(),
                                )
                        })
                        .collect()
                }
                None => vec![world],
            };
            for m in instances {
                let inv = m.inverse();
                if !inv.is_finite() {
                    continue;
                }
                // An unnormalized local direction keeps `t` in world units.
                let (lo, ld) = (inv.transform_point3(origin), inv.transform_vector3(dir));
                let limit = best.map_or(f32::INFINITY, |b| b.0);
                let (t0, before) = (Instant::now(), art.built());
                let mesh = art.mesh();
                let hit = if mesh.bounds.hit(lo, ld.recip(), limit).is_some() {
                    tested += 1;
                    art.bvh()
                        .raycast(&mesh.positions, &mesh.triangles, lo, ld, limit)
                } else {
                    None
                };
                if art.built() != before {
                    built += 1;
                    build_ms += t0.elapsed().as_secs_f64() * 1e3;
                }
                if let Some(h) = hit {
                    if best.is_none_or(|b| h.t < b.0) {
                        best = Some((h.t, i, h.triangle));
                    }
                }
            }
        }
        let hit = best.map(|(d, i, tri)| {
            let p = origin + dir * d;
            serde_json::json!({
                "node": graph.ids[i],
                "distance": round(d),
                "point": v3(p),
                "triangle": tri,
            })
        });
        Ok(serde_json::json!({
            "hit": hit,
            "ray": {"origin": v3(origin), "direction": v3(dir)},
            "tested": tested,
            "builds": built,
            "build_ms": (build_ms * 1e3).round() / 1e3,
        }))
    }
}

pub enum Ray {
    World { origin: Vec3, direction: Vec3 },
    Canvas { x: f32, y: f32 },
}

fn round(x: f32) -> f64 {
    (f64::from(x) * 1e4).round() / 1e4
}

fn v3(v: Vec3) -> [f64; 3] {
    [round(v.x), round(v.y), round(v.z)]
}
