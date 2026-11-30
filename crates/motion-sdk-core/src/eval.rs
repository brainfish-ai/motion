//! Deterministic evaluation of a scene at time `t`.

use glam::{Mat4, Vec3};
use motion_sdk_spec::{
    AnimValue, Camera, ChangeSet, Color, Dirty, Property, Scene, Timeline, Track, CAMERA_TARGET,
};

use crate::camera::CameraState;
use crate::graph::{trs, NodeIndex, SceneGraph};

/// Animated local properties of one node.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct NodeAnim {
    pub position: Vec3,
    /// Euler XYZ, degrees.
    pub rotation: Vec3,
    pub scale: Vec3,
    pub opacity: f32,
    /// Overrides the material base color.
    pub color: Option<Color>,
    /// Overrides the material emissive intensity.
    pub emissive_intensity: Option<f32>,
}

impl Default for NodeAnim {
    fn default() -> Self {
        Self {
            position: Vec3::ZERO,
            rotation: Vec3::ZERO,
            scale: Vec3::ONE,
            opacity: 1.0,
            color: None,
            emissive_intensity: None,
        }
    }
}

impl NodeAnim {
    /// Blend toward `other` by `k`. Optional overrides switch at the midpoint
    /// unless both sides have a value.
    pub fn lerp(&self, other: &NodeAnim, k: f32) -> NodeAnim {
        let pick = |a: Option<f32>, b: Option<f32>| match (a, b) {
            (Some(a), Some(b)) => Some(a + (b - a) * k),
            _ if k < 0.5 => a,
            _ => b,
        };
        NodeAnim {
            position: self.position.lerp(other.position, k),
            rotation: self.rotation.lerp(other.rotation, k),
            scale: self.scale.lerp(other.scale, k),
            opacity: self.opacity + (other.opacity - self.opacity) * k,
            color: match (self.color, other.color) {
                (Some(a), Some(b)) => Some(a.lerp(b, k)),
                (a, b) => {
                    if k < 0.5 {
                        a
                    } else {
                        b
                    }
                }
            },
            emissive_intensity: pick(self.emissive_intensity, other.emissive_intensity),
        }
    }
}

/// Apply one animated value to a node. Mismatched kinds are ignored
/// (validation reports them).
pub fn apply_node(anim: &mut NodeAnim, property: Property, value: &AnimValue) {
    match (property, value) {
        (Property::Position, AnimValue::Vec3(v)) => anim.position = (*v).into(),
        (Property::Rotation, AnimValue::Vec3(v)) => anim.rotation = (*v).into(),
        (Property::Scale, AnimValue::Vec3(v)) => anim.scale = (*v).into(),
        (Property::Opacity, AnimValue::Scalar(v)) => anim.opacity = v.clamp(0.0, 1.0),
        (Property::Color, AnimValue::Color(c)) => anim.color = Some(*c),
        (Property::EmissiveIntensity, AnimValue::Scalar(v)) => {
            anim.emissive_intensity = Some(v.max(0.0))
        }
        _ => {}
    }
}

pub fn apply_camera(cam: &mut CameraState, property: Property, value: &AnimValue) {
    match (property, value) {
        (Property::Position, AnimValue::Vec3(v)) => cam.position = (*v).into(),
        (Property::LookAt, AnimValue::Vec3(v)) => cam.target = (*v).into(),
        (Property::Fov, AnimValue::Scalar(v)) => cam.fov = v.clamp(1.0, 179.0),
        _ => {}
    }
}

/// What a compiled track animates.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    Node(NodeIndex),
    Camera,
}

#[derive(Debug, Clone)]
pub struct CompiledTrack {
    pub target: Target,
    pub track: Track,
}

/// Resolve track targets to indices; unknown targets are dropped.
pub fn compile_tracks(graph: &SceneGraph, timeline: &Timeline) -> Vec<CompiledTrack> {
    timeline
        .tracks
        .values()
        .filter_map(|track| {
            let target = if track.target == CAMERA_TARGET {
                Target::Camera
            } else {
                Target::Node(graph.index_of(&track.target)?)
            };
            Some(CompiledTrack {
                target,
                track: track.clone(),
            })
        })
        .collect()
}

pub fn apply_tracks(
    tracks: &[CompiledTrack],
    t: f64,
    locals: &mut [NodeAnim],
    camera: &mut CameraState,
) {
    for ct in tracks {
        let Some(v) = ct.track.sample(t) else {
            continue;
        };
        match ct.target {
            Target::Node(i) => apply_node(&mut locals[i as usize], ct.track.property, &v),
            Target::Camera => apply_camera(camera, ct.track.property, &v),
        }
    }
}

/// Everything the renderer needs for one frame, indexed by [`NodeIndex`].
#[derive(Debug, Clone, Default)]
pub struct FrameState {
    /// Time in seconds this frame was evaluated at.
    pub time: f64,
    pub local: Vec<NodeAnim>,
    pub world: Vec<Mat4>,
    /// Opacity multiplied down the hierarchy.
    pub world_opacity: Vec<f32>,
    /// False if the node or any ancestor is hidden.
    pub world_visible: Vec<bool>,
    pub camera: Option<CameraState>,
}

impl FrameState {
    fn ensure_len(&mut self, n: usize) {
        if self.local.len() != n {
            self.local.resize(n, NodeAnim::default());
            self.world.resize(n, Mat4::IDENTITY);
            self.world_opacity.resize(n, 1.0);
            self.world_visible.resize(n, true);
        }
    }
}

/// Compiled, incrementally updatable evaluator for one scene.
#[derive(Debug, Clone)]
pub struct Evaluator {
    graph: SceneGraph,
    base: Vec<NodeAnim>,
    visible: Vec<bool>,
    tracks: Vec<CompiledTrack>,
    timeline: Timeline,
    camera: Camera,
    seed: u64,
}

fn base_anim(n: &motion_sdk_spec::Node) -> NodeAnim {
    NodeAnim {
        position: n.transform.position.into(),
        rotation: n.transform.rotation.into(),
        scale: n.transform.scale.into(),
        opacity: n.opacity,
        color: None,
        emissive_intensity: None,
    }
}

impl Evaluator {
    pub fn new(scene: &Scene) -> Self {
        let mut e = Self {
            graph: SceneGraph::default(),
            base: Vec::new(),
            visible: Vec::new(),
            tracks: Vec::new(),
            timeline: Timeline::default(),
            camera: Camera::default(),
            seed: 0,
        };
        e.sync(
            scene,
            &ChangeSet {
                dirty: Dirty::ALL,
                ..ChangeSet::default()
            },
        );
        e
    }

    pub fn graph(&self) -> &SceneGraph {
        &self.graph
    }

    /// Bring the evaluator up to date after a committed patch, doing only the
    /// work its change set requires.
    pub fn sync(&mut self, scene: &Scene, changes: &ChangeSet) {
        let d = changes.dirty;
        if d.contains(Dirty::STRUCTURE) {
            self.graph = SceneGraph::build(scene);
            self.base.clear();
            self.visible.clear();
            for id in &self.graph.ids {
                let n = &scene.nodes[id];
                self.base.push(base_anim(n));
                self.visible.push(n.visible);
            }
        } else if d.contains(Dirty::TRANSFORM) {
            for id in &changes.nodes {
                if let (Some(i), Some(n)) = (self.graph.index_of(id), scene.nodes.get(id)) {
                    self.base[i as usize] = base_anim(n);
                    self.visible[i as usize] = n.visible;
                }
            }
        }
        if d.contains(Dirty::STRUCTURE) || d.contains(Dirty::TIMELINE) {
            self.timeline = Timeline {
                tracks: Default::default(),
                ..scene.timeline.clone()
            };
            self.tracks = compile_tracks(&self.graph, &scene.timeline);
        }
        if d.contains(Dirty::CAMERA) {
            self.camera = scene.camera.clone();
        }
        self.seed = scene.seed;
    }

    /// Evaluate at `t` seconds into `out`. Allocation-free once `out` has the
    /// right size.
    pub fn evaluate_into(&mut self, t: f64, out: &mut FrameState) {
        let n = self.graph.len();
        out.ensure_len(n);
        out.time = t;
        out.local.copy_from_slice(&self.base);
        let mut cam = CameraState::from_spec(&self.camera);
        let lt = self.timeline.local_time(t);
        apply_tracks(&self.tracks, lt, &mut out.local, &mut cam);
        cam.apply_move(&self.camera, self.timeline.duration, self.seed, t);
        out.camera = Some(cam);
        self.compose_world(out);
    }

    fn compose_world(&self, out: &mut FrameState) {
        for i in 0..self.graph.len() {
            let a = &out.local[i];
            let local = trs(a.position, a.rotation, a.scale);
            match self.graph.parents[i] {
                Some(p) => {
                    let p = p as usize;
                    out.world[i] = out.world[p] * local;
                    out.world_opacity[i] = out.world_opacity[p] * a.opacity;
                    out.world_visible[i] = out.world_visible[p] && self.visible[i];
                }
                None => {
                    out.world[i] = local;
                    out.world_opacity[i] = a.opacity;
                    out.world_visible[i] = self.visible[i];
                }
            }
        }
    }

    /// Convenience: evaluate into a fresh [`FrameState`].
    pub fn evaluate(&mut self, t: f64) -> FrameState {
        let mut f = FrameState::default();
        self.evaluate_into(t, &mut f);
        f
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use motion_sdk_spec::SceneStream;

    fn scene(json: &str) -> Scene {
        serde_json::from_str(json).unwrap()
    }

    const SPIN: &str = r#"{
        "nodes": {"root": {"transform": {"position": [1, 0, 0]}}, "child": {"parent": "root", "opacity": 0.5, "transform": {"position": [0, 2, 0]}}},
        "timeline": {"duration": 2, "tracks": {
            "move": {"target": "root", "property": "position", "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 2, "value": [4, 0, 0]}]},
            "fade": {"target": "root", "property": "opacity", "keyframes": [{"t": 0, "value": 1, "easing": "linear"}, {"t": 2, "value": 0}]},
            "cam": {"target": "$camera", "property": "fov", "keyframes": [{"t": 0, "value": 30}]}
        }}
    }"#;

    #[test]
    fn evaluates_tracks_hierarchy_and_camera() {
        let s = scene(SPIN);
        let mut e = Evaluator::new(&s);
        let f = e.evaluate(1.0);
        let root = e.graph().index_of("root").unwrap() as usize;
        let child = e.graph().index_of("child").unwrap() as usize;
        assert_eq!(f.world[root].w_axis.truncate(), Vec3::new(2.0, 0.0, 0.0));
        assert_eq!(f.world[child].w_axis.truncate(), Vec3::new(2.0, 2.0, 0.0));
        assert!((f.world_opacity[child] - 0.25).abs() < 1e-6);
        assert_eq!(f.camera.unwrap().fov, 30.0);
    }

    #[test]
    fn deterministic_and_loops() {
        let s = scene(SPIN);
        let mut a = Evaluator::new(&s);
        let mut b = Evaluator::new(&s);
        let (fa, fb) = (a.evaluate(0.7), b.evaluate(2.7));
        assert_eq!(fa.world, fb.world);
    }

    #[test]
    fn incremental_sync_matches_full_rebuild() {
        let mut stream = SceneStream::from_value(&serde_json::from_str(SPIN).unwrap()).unwrap();
        let mut inc = Evaluator::new(stream.scene());
        for patch in [
            r#"{"op":"replace","path":"/nodes/child/transform/position","value":[0,3,0]}"#,
            r#"{"op":"add","path":"/nodes/extra","value":{"parent":"child"}}"#,
            r#"{"op":"replace","path":"/timeline/tracks/move/keyframes/1/value","value":[8,0,0]}"#,
            r#"{"op":"replace","path":"/camera/position","value":[0,0,9]}"#,
        ] {
            let applied = stream.apply_str(patch).unwrap();
            inc.sync(stream.scene(), &applied.changes);
            let mut full = Evaluator::new(stream.scene());
            assert_eq!(
                inc.evaluate(1.3).world,
                full.evaluate(1.3).world,
                "after {patch}"
            );
            assert_eq!(
                inc.evaluate(1.3).camera,
                full.evaluate(1.3).camera,
                "after {patch}"
            );
        }
    }

    #[test]
    fn evaluate_into_reuses_buffers() {
        let s = scene(SPIN);
        let mut e = Evaluator::new(&s);
        let mut f = FrameState::default();
        e.evaluate_into(0.0, &mut f);
        let ptr = f.world.as_ptr();
        for i in 0..10 {
            e.evaluate_into(i as f64 * 0.1, &mut f);
        }
        assert_eq!(ptr, f.world.as_ptr());
    }
}
