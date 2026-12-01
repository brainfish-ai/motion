//! The sampled timeline as data, for checks an agent writes itself
//! (`motion-sdk verify --trace`, `custom()` in `@motion-sdk/scene`).

use std::collections::BTreeMap;

use motion_sdk_spec::Scene;
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::sample::{r3, Timeline};

/// The evaluated timeline, sample by sample: what custom checks read.
/// Arrays in a node line up with `times`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TraceData {
    /// Samples per second.
    pub fps: u32,
    /// Timeline duration in seconds.
    pub duration: f64,
    /// Canvas width over height (screen bounds are fractions of the frame).
    pub aspect: f32,
    /// Sample times in seconds, ascending, from 0 to `duration`.
    pub times: Vec<f64>,
    /// Per node id (generated ids included).
    pub nodes: BTreeMap<String, NodeTraceData>,
}

/// One node over the timeline.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct NodeTraceData {
    /// World position of the node's origin, world units.
    pub position: Vec<[f32; 3]>,
    /// Local Euler rotation in degrees, relative to the parent.
    pub rotation: Vec<[f32; 3]>,
    /// Local scale.
    pub scale: Vec<[f32; 3]>,
    /// Opacity multiplied down the hierarchy; 0 when hidden.
    pub opacity: Vec<f32>,
    /// Color as `[r, g, b]`, 0..1 (animated `color`, else node, else material).
    pub color: Vec<[f32; 3]>,
    /// On-screen bounds of the node and its shown descendants as frame
    /// fractions `[x0, y0, x1, y1]` (x from the left, y from the top);
    /// `null` when nothing with a size is shown.
    pub bounds: Vec<Option<[f32; 4]>>,
    /// Height of the frame in world units at the node's depth (to turn
    /// frame fractions into world units).
    pub frame_height: Vec<f32>,
}

fn q(v: f32) -> f32 {
    r3(v as f64) as f32
}
fn q3(v: glam::Vec3) -> [f32; 3] {
    [q(v.x), q(v.y), q(v.z)]
}

/// Sample `scene` at `fps` for `nodes` (default: every node after
/// expansion). Errors name an unknown node and the closest ids.
pub fn trace(scene: &Scene, fps: u32, nodes: Option<&[String]>) -> Result<TraceData, String> {
    let fps = fps.clamp(1, 1000);
    let all: Vec<String> = match nodes {
        Some(n) => n.to_vec(),
        None => scene.expanded().nodes.keys().cloned().collect(),
    };
    let ids: Vec<&str> = all.iter().map(String::as_str).collect();
    let tl = Timeline::sample(scene, &ids, fps, &[]);
    for id in &ids {
        if !tl.has(id) {
            let similar = tl.similar(id, 3);
            let hint = if similar.is_empty() {
                String::new()
            } else {
                format!(" (did you mean `{}`?)", similar.join("`, `"))
            };
            return Err(format!("node `{id}` is not in the scene{hint}"));
        }
    }
    let mut out = BTreeMap::new();
    for id in ids {
        let mut n = NodeTraceData::default();
        for s in tl.samples(id) {
            n.position.push(q3(s.pos));
            n.rotation.push(q3(s.rot));
            n.scale.push(q3(s.scale));
            n.opacity.push(q(s.opacity));
            n.color.push([q(s.color.r), q(s.color.g), q(s.color.b)]);
            n.bounds.push(
                s.rect
                    .map(|r| [q(r.min.x), q(r.min.y), q(r.max.x), q(r.max.y)]),
            );
            n.frame_height.push(q(s.frame_h));
        }
        out.insert(id.to_string(), n);
    }
    Ok(TraceData {
        fps,
        duration: tl.duration,
        aspect: q(tl.aspect),
        times: tl.times.iter().map(|t| r3(*t)).collect(),
        nodes: out,
    })
}

/// Validate the scene (final mode) and trace it.
pub fn trace_str(
    scene_json: &str,
    fps: u32,
    nodes: Option<&[String]>,
) -> Result<TraceData, String> {
    let v = motion_sdk_spec::validate_str(scene_json, motion_sdk_spec::Mode::Final);
    let Some(scene) = v.renderable() else {
        let first = v
            .report
            .errors()
            .next()
            .map(|i| format!(": {} at `{}`", i.message, i.path))
            .unwrap_or_default();
        return Err(format!(
            "the scene has {} validation error(s){first}; run `motion-sdk validate --final`",
            v.report.errors().count()
        ));
    };
    trace(scene, fps, nodes)
}
