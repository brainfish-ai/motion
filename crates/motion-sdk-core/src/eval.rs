//! Deterministic evaluation of a scene at time `t`.

use glam::{Mat4, Vec3};
use motion_sdk_spec::{
    shot_at, AnimValue, Camera, ChangeSet, Color, Dirty, Property, Scene, Shot, Timeline, Track,
    CAMERA_TARGET,
};

use std::collections::BTreeMap;

use motion_sdk_spec::InputEvent;

use crate::camera::CameraState;
use crate::follow::Traffic;
use crate::graph::{trs, NodeIndex, SceneGraph};
use crate::runtime::Overrides;
use crate::state_machine::{compile_clips, Clip, Inputs, MachineRuntime};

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
    /// 2D stacking offset along +Z (node `layer` x [`LAYER_DEPTH`]).
    #[cfg(feature = "layers")]
    pub layer: f32,
    /// Shape morph position (the `morph` property; 0 = the shape's points).
    #[cfg(feature = "layers")]
    pub morph: f32,
    /// Animated shape stroke trim `[start, end]` (the `trim_start` and
    /// `trim_end` properties); `None` keeps the shape's own.
    #[cfg(feature = "layers")]
    pub trim: [Option<f32>; 2],
    /// Animated `ik_mix` (overrides the node's `ik.mix`).
    #[cfg(feature = "rig")]
    pub ik_mix: Option<f32>,
}

/// World units between consecutive 2D layers.
pub const LAYER_DEPTH: f32 = 0.01;

impl Default for NodeAnim {
    fn default() -> Self {
        Self {
            position: Vec3::ZERO,
            rotation: Vec3::ZERO,
            scale: Vec3::ONE,
            opacity: 1.0,
            color: None,
            emissive_intensity: None,
            #[cfg(feature = "layers")]
            layer: 0.0,
            #[cfg(feature = "layers")]
            morph: 0.0,
            #[cfg(feature = "layers")]
            trim: [None; 2],
            #[cfg(feature = "rig")]
            ik_mix: None,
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
            #[cfg(feature = "layers")]
            layer: self.layer + (other.layer - self.layer) * k,
            #[cfg(feature = "layers")]
            morph: self.morph + (other.morph - self.morph) * k,
            #[cfg(feature = "layers")]
            trim: [
                pick(self.trim[0], other.trim[0]),
                pick(self.trim[1], other.trim[1]),
            ],
            #[cfg(feature = "rig")]
            ik_mix: pick(self.ik_mix, other.ik_mix),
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
        #[cfg(feature = "layers")]
        (Property::Morph, AnimValue::Scalar(v)) => anim.morph = v.max(0.0),
        #[cfg(feature = "layers")]
        (Property::TrimStart, AnimValue::Scalar(v)) => anim.trim[0] = Some(v.clamp(0.0, 1.0)),
        #[cfg(feature = "layers")]
        (Property::TrimEnd, AnimValue::Scalar(v)) => anim.trim[1] = Some(v.clamp(0.0, 1.0)),
        #[cfg(feature = "rig")]
        (Property::IkMix, AnimValue::Scalar(v)) => anim.ik_mix = Some(v.clamp(0.0, 1.0)),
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
    /// Per-copy local transforms of path-instanced nodes, sorted by node.
    pub paths: Vec<(NodeIndex, Vec<Mat4>)>,
    /// Water surfaces of `flood` nodes (with the `physics` feature).
    pub floods: Vec<FloodFrame>,
    /// Deformed vertex positions of `cloth` nodes (with the `physics` feature).
    pub cloths: Vec<ClothFrame>,
    /// Deformed vertex positions of `soft` tissue pads (with the `physics` feature).
    pub softs: Vec<SoftFrame>,
    /// Morph target weights from lipsync and `face` (with the `face`
    /// feature): `(model node, target name, weight)`, sorted by node then
    /// name. Look one up with [`FrameState::morph`]; models add them to
    /// their own `morph` weights.
    #[cfg(feature = "face")]
    pub morphs: Vec<(NodeIndex, std::sync::Arc<str>, f32)>,
    /// Which compile of the faces `morphs` is laid out for; a new compile
    /// rebuilds the list.
    #[cfg(feature = "face")]
    pub(crate) morph_generation: u64,
}

/// A `cloth` node's deformed mesh vertices this frame, in the node's local
/// space, ordered row-by-row (`(cols + 1) * (rows + 1)` vertices).
#[derive(Debug, Clone, Default)]
pub struct ClothFrame {
    pub node: NodeIndex,
    pub cols: u32,
    pub rows: u32,
    pub positions: Vec<[f32; 3]>,
}

/// A `flood` node's water surface this frame: a grid of heights centred on
/// the node, `cell` apart.
#[derive(Debug, Clone, Default)]
pub struct FloodFrame {
    pub node: NodeIndex,
    pub nx: u32,
    pub nz: u32,
    pub cell: f32,
    /// Mean height of the wet surface, relative to the node.
    pub level: f32,
    /// Surface height per grid point (row by row along x), relative to the
    /// node. Dry points sit just under whatever is there.
    pub heights: Vec<f32>,
    pub wet: Vec<bool>,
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

    /// This frame's copy transforms for a path-instanced node.
    pub fn path_instances(&self, node: NodeIndex) -> Option<&[Mat4]> {
        self.paths
            .binary_search_by_key(&node, |(n, _)| *n)
            .ok()
            .map(|i| self.paths[i].1.as_slice())
    }
}

/// Compiled, incrementally updatable evaluator for one scene.
#[derive(Debug, Clone)]
pub struct Evaluator {
    graph: std::sync::Arc<SceneGraph>,
    base: Vec<NodeAnim>,
    visible: Vec<bool>,
    tracks: Vec<CompiledTrack>,
    timeline: Timeline,
    camera: Camera,
    seed: u64,
    clips: BTreeMap<String, Clip>,
    machines: Vec<MachineRuntime>,
    inputs: Inputs,
    scratch_a: Vec<NodeAnim>,
    scratch_b: Vec<NodeAnim>,
    traffic: Traffic,
    scratch_vis: Vec<bool>,
    shots: Vec<Shot>,
    shot_follow: Vec<Option<NodeIndex>>,
    overrides: Overrides,
    /// Baked rigid-body motion (empty without bodies).
    #[cfg(feature = "physics")]
    physics: std::sync::Arc<crate::physics::Baked>,
    /// Externally parsed `.glb`/`.gltf` meshes keyed by `Model.src` for
    /// `body.collider` baking.
    #[cfg(feature = "physics")]
    collider_meshes: std::sync::Arc<crate::physics::ExternalMeshes>,
    /// IK chains and constraints (empty without `ik` or `constrain`).
    #[cfg(feature = "rig")]
    rig: crate::rig::Rig,
    /// Time remaps and shot-owned nodes.
    #[cfg(feature = "film")]
    film: crate::film::Film,
}

fn base_anim(n: &motion_sdk_spec::Node) -> NodeAnim {
    NodeAnim {
        position: n.transform.position.into(),
        rotation: n.transform.rotation.into(),
        scale: n.transform.scale.into(),
        opacity: n.opacity,
        color: n.color,
        emissive_intensity: None,
        #[cfg(feature = "layers")]
        layer: n.layer as f32 * LAYER_DEPTH,
        #[cfg(feature = "layers")]
        morph: 0.0,
        #[cfg(feature = "layers")]
        trim: [None; 2],
        #[cfg(feature = "rig")]
        ik_mix: None,
    }
}

impl Evaluator {
    pub fn new(scene: &Scene) -> Self {
        let mut e = Self {
            graph: std::sync::Arc::new(SceneGraph::default()),
            base: Vec::new(),
            visible: Vec::new(),
            tracks: Vec::new(),
            timeline: Timeline::default(),
            camera: Camera::default(),
            seed: 0,
            clips: BTreeMap::new(),
            machines: Vec::new(),
            inputs: Inputs::default(),
            scratch_a: Vec::new(),
            scratch_b: Vec::new(),
            traffic: Traffic::default(),
            scratch_vis: Vec::new(),
            shots: Vec::new(),
            shot_follow: Vec::new(),
            overrides: Overrides::default(),
            #[cfg(feature = "physics")]
            physics: Default::default(),
            #[cfg(feature = "physics")]
            collider_meshes: Default::default(),
            #[cfg(feature = "rig")]
            rig: Default::default(),
            #[cfg(feature = "film")]
            film: Default::default(),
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
        // Prefabs and repeats are evaluated as the plain nodes they expand to.
        let changes = changes.for_expanded(scene);
        let scene = &*scene.expanded();
        let d = changes.dirty;
        if d.contains(Dirty::STRUCTURE) {
            self.graph = std::sync::Arc::new(SceneGraph::build(scene));
            self.overrides.reset(self.graph.len());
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
        if d.contains(Dirty::STRUCTURE) || d.contains(Dirty::TIMELINE) {
            self.clips = compile_clips(&self.graph, &scene.clips);
        }
        if d.contains(Dirty::STRUCTURE) || d.contains(Dirty::STATE_MACHINE) {
            self.machines = scene
                .state_machines
                .iter()
                .filter_map(|(name, sm)| MachineRuntime::new(name, sm, &self.graph, scene))
                .collect();
        }
        // Collision triggers read mesh shapes: refresh them on geometry edits
        // without resetting the machines' states.
        #[cfg(feature = "contact")]
        if d.contains(Dirty::GEOMETRY) {
            for m in &mut self.machines {
                if let Some(sm) = scene.state_machines.get(&m.name) {
                    m.recompile_probes(sm, &self.graph, scene);
                }
            }
        }
        if d.intersects(Dirty::STRUCTURE | Dirty::TIMELINE | Dirty::GEOMETRY) {
            self.traffic = Traffic::compile(scene, &self.graph);
        }
        if d.contains(Dirty::CAMERA) {
            self.camera = scene.camera.clone();
            self.shots = scene.shots.clone();
        }
        if d.intersects(Dirty::CAMERA | Dirty::STRUCTURE) {
            self.shot_follow = self
                .shots
                .iter()
                .map(|s| s.follow.as_deref().and_then(|id| self.graph.index_of(id)))
                .collect();
            #[cfg(feature = "film")]
            {
                let forced = self.film.forced;
                self.film = crate::film::Film::compile(&self.shots, &self.graph);
                self.film.forced = forced;
            }
        }
        self.seed = scene.seed;
        let n = self.graph.len();
        self.scratch_a.resize(n, NodeAnim::default());
        self.scratch_b.resize(n, NodeAnim::default());
        self.overrides.resize(n);
        #[cfg(feature = "rig")]
        if d.intersects(crate::rig::DIRTY) {
            self.rig = crate::rig::Rig::compile(scene, &self.graph, &self.base);
        }
        #[cfg(feature = "physics")]
        if d.intersects(Dirty::STRUCTURE | Dirty::TIMELINE | Dirty::TRANSFORM | Dirty::GEOMETRY) {
            self.bake_physics(scene);
        }
    }

    /// Supply a parsed external model's triangles for `body.collider` and
    /// rebake physics if any node uses it.
    #[cfg(feature = "physics")]
    pub fn insert_collider_mesh(
        &mut self,
        scene: &Scene,
        src: &str,
        mesh: crate::physics::ColliderMesh,
    ) {
        std::sync::Arc::make_mut(&mut self.collider_meshes).insert(src.to_string(), mesh);
        let expanded = scene.expanded();
        self.bake_physics(&expanded);
    }

    /// [`Evaluator::insert_collider_mesh`] for several models at once, baking
    /// the simulation once.
    #[cfg(feature = "physics")]
    pub fn insert_collider_meshes(
        &mut self,
        scene: &Scene,
        meshes: impl IntoIterator<Item = (String, crate::physics::ColliderMesh)>,
    ) {
        let known = std::sync::Arc::make_mut(&mut self.collider_meshes);
        for (src, mesh) in meshes {
            known.insert(src, mesh);
        }
        let expanded = scene.expanded();
        self.bake_physics(&expanded);
    }

    /// Access the baked rigid-body poses (for profiling / inspection).
    #[cfg(feature = "physics")]
    pub fn physics_baked(&self) -> &crate::physics::Baked {
        &self.physics
    }

    /// Simulate the scene's rigid bodies from their keyed poses.
    #[cfg(feature = "physics")]
    fn bake_physics(&mut self, scene: &Scene) {
        self.physics = Default::default();
        if !scene
            .nodes
            .values()
            .any(|n| n.body.is_some() || n.flood.is_some() || n.cloth.is_some() || n.soft.is_some())
        {
            return;
        }
        let graph = std::sync::Arc::clone(&self.graph);
        let config = crate::physics::BakeConfig {
            external_meshes: (!self.collider_meshes.is_empty())
                .then(|| std::sync::Arc::clone(&self.collider_meshes)),
            ..Default::default()
        };
        let mut frame = FrameState::default();
        let duration = self.timeline.duration;
        let (baked, _) =
            crate::physics::bake_with_config(scene, &graph, duration, &config, &mut |t| {
                self.evaluate_past_into(t, &mut frame);
                frame.world.clone()
            });
        self.physics = std::sync::Arc::new(baked);
    }

    /// Host-set transforms and camera that win over the scene (see
    /// [`crate::runtime`]).
    pub fn overrides(&self) -> &Overrides {
        &self.overrides
    }

    pub fn overrides_mut(&mut self) -> &mut Overrides {
        &mut self.overrides
    }

    /// State machine runtimes, in name order.
    pub fn machines(&self) -> &[MachineRuntime] {
        &self.machines
    }

    pub fn inputs(&self) -> Inputs {
        self.inputs
    }

    /// Deliver an input event at time `at` to every machine. Scroll and
    /// pointer events also update the scrub inputs.
    pub fn send(&mut self, event: &InputEvent<'_>, at: f64) {
        if let InputEvent::Scroll(p) = event {
            self.inputs.scroll = *p;
        }
        for m in &mut self.machines {
            m.advance(at, &self.clips);
            m.send(event, at);
        }
    }

    pub fn set_pointer(&mut self, x: f32, y: f32) {
        self.inputs.pointer = (x, y);
    }

    /// Length of the main timeline's loop, when it loops (`"loop": "loop"`).
    /// Ambient motion (particles, grain, animated materials) repeats with it.
    pub fn loop_period(&self) -> Option<f64> {
        (self.timeline.loop_mode == motion_sdk_spec::LoopMode::Loop && self.timeline.duration > 0.0)
            .then_some(self.timeline.duration)
    }

    /// Evaluate at `t` seconds into `out`. Allocation-free once `out` has the
    /// right size.
    pub fn evaluate_into(&mut self, t: f64, out: &mut FrameState) {
        #[cfg(feature = "film")]
        let t = if self.shots.is_empty() {
            t
        } else {
            let lt = self.timeline.local_time(t);
            // Action past the timeline's end holds its last moment rather
            // than wrapping to the first.
            let end = (self.timeline.duration - 1e-6).max(0.0);
            t + self.film.enter(&self.shots, lt).clamp(0.0, end) - lt
        };
        self.evaluate_inner(t, out, Pass::Now);
    }

    /// Evaluate shot `shot` whatever the time (each side of a dissolve is
    /// rendered this way); `None` follows the edit again.
    #[cfg(feature = "film")]
    pub fn set_film_shot(&mut self, shot: Option<usize>) {
        self.film.forced = shot;
    }

    /// The shot the last [`Evaluator::evaluate_into`] played.
    #[cfg(feature = "film")]
    pub fn film_active(&self) -> Option<crate::film::Active> {
        self.film.active
    }

    /// Node transforms at an earlier time `t`, for particle trails. State
    /// machines are left alone (they only move forward), so nodes they drive
    /// fall back to their timeline pose; the camera is not evaluated.
    pub fn evaluate_past_into(&mut self, t: f64, out: &mut FrameState) {
        self.evaluate_inner(t, out, Pass::Past);
    }

    /// The whole frame (camera, shots, state machine poses) a moment before
    /// the last [`Evaluator::evaluate_into`], for motion vectors: `t` is on
    /// that frame's clock (`FrameState::time`), and nothing advances, so
    /// the same `t` always gives the same pose.
    pub fn evaluate_shutter_into(&mut self, t: f64, out: &mut FrameState) {
        self.evaluate_inner(t, out, Pass::Shutter);
    }

    fn evaluate_inner(&mut self, t: f64, out: &mut FrameState, pass: Pass) {
        let now = pass == Pass::Now;
        let n = self.graph.len();
        out.ensure_len(n);
        out.time = t;
        out.local.copy_from_slice(&self.base);
        let mut cam = CameraState::from_spec(&self.camera);
        let lt = self.timeline.local_time(t);
        apply_tracks(&self.tracks, lt, &mut out.local, &mut cam);
        if now {
            for m in &mut self.machines {
                m.advance(t, &self.clips);
            }
        }
        for m in self.machines.iter().filter(|_| pass != Pass::Past) {
            m.apply(
                t,
                &self.inputs,
                &self.clips,
                &mut out.local,
                &mut cam,
                &mut self.scratch_a,
                &mut self.scratch_b,
            );
        }
        cam.apply_move(&self.camera, self.timeline.duration, self.seed, t);
        out.camera = Some(cam);
        self.scratch_vis.clone_from(&self.visible);
        #[cfg(feature = "film")]
        self.film.hide(&mut self.scratch_vis);
        if !self.traffic.is_empty() {
            let shape_ok = out.paths.len() == self.traffic.instanced_nodes().count()
                && out
                    .paths
                    .iter()
                    .zip(self.traffic.instanced_nodes())
                    .all(|((a, v), (b, c))| *a == b && v.len() == c);
            if !shape_ok {
                out.paths = self
                    .traffic
                    .instanced_nodes()
                    .map(|(n, c)| (n, vec![Mat4::IDENTITY; c]))
                    .collect();
            }
            self.traffic
                .apply(lt, &mut out.local, &mut self.scratch_vis, &mut out.paths);
        } else {
            out.paths.clear();
        }
        self.overrides.apply_nodes(&mut out.local);
        #[cfg(feature = "face")]
        self.rig.faces.apply_local(t, lt, &mut out.local);
        self.compose_world(out, lt);
        #[cfg(feature = "rig")]
        self.rig
            .apply(&mut out.world, &out.local, &self.graph.parents);
        if pass == Pass::Past {
            #[cfg(feature = "face")]
            self.rig.faces.apply_world(lt, out);
            return;
        }
        #[cfg(feature = "contact")]
        for m in self.machines.iter_mut().filter(|_| now) {
            m.collide(t, out);
        }
        #[cfg(feature = "physics")]
        self.physics_frame(lt, out);
        if let Some(cam) = self.shot_camera(lt, out) {
            out.camera = Some(cam);
        }
        if let Some(cam) = out.camera.as_mut() {
            self.overrides.apply_camera(cam);
        }
        #[cfg(feature = "face")]
        if now {
            self.rig.faces.finish(lt, out);
        } else {
            self.rig.faces.apply_world(lt, out);
        }
    }

    /// The shot list's camera at timeline time `lt`, if there are shots.
    fn shot_camera(&self, lt: f64, out: &FrameState) -> Option<CameraState> {
        #[cfg(feature = "film")]
        let (lt, (k, u)) = match self.film.active {
            Some(a) if a.shot < self.shots.len() => (a.record, (a.shot, a.camera)),
            _ => (lt, shot_at(&self.shots, lt)?),
        };
        #[cfg(not(feature = "film"))]
        let (k, u) = shot_at(&self.shots, lt)?;
        let shot = &self.shots[k];
        let a = shot.camera.resolve(&self.camera);
        let mut cam = CameraState::from_spec(&a);
        if shot.to.is_some() || !shot.via.is_empty() {
            let e = shot
                .easing
                .eval((u / shot.duration.max(1e-9)).clamp(0.0, 1.0) as f32);
            let (p, t, fov, oh) = camera_path(shot, &a, e);
            cam.position = p;
            cam.target = t;
            cam.fov = fov;
            cam.ortho_height = oh;
        }
        if let Some(n) = self.shot_follow.get(k).copied().flatten() {
            let p = out.world[n as usize].w_axis.truncate();
            cam.position += p;
            cam.target += p;
        }
        if let Some(m) = &shot.camera_move {
            cam.apply_preset(m, shot.duration, self.seed, u);
        }
        #[cfg(feature = "layers")]
        if let Some((off, angle)) = motion_sdk_spec::shot::whip_at(&self.shots, lt) {
            // Truck across the view plane by `off` frame heights.
            let fwd = (cam.target - cam.position).normalize_or_zero();
            let right = fwd.cross(cam.up).normalize_or_zero();
            let up = right.cross(fwd);
            let height = match cam.projection {
                motion_sdk_spec::Projection::Orthographic => cam.ortho_height,
                _ => {
                    let d = cam.position.distance(cam.target);
                    2.0 * d * (cam.fov.to_radians() * 0.5).tan()
                }
            };
            let shift = (right * angle.cos() - up * angle.sin()) * off * height;
            cam.position += shift;
            cam.target += shift;
        }
        Some(cam)
    }

    #[cfg_attr(not(feature = "physics"), allow(unused_variables))]
    fn compose_world(&self, out: &mut FrameState, lt: f64) {
        for i in 0..self.graph.len() {
            let a = &out.local[i];
            #[cfg_attr(not(feature = "layers"), allow(unused_mut))]
            let mut local = trs(a.position, a.rotation, a.scale);
            #[cfg(feature = "layers")]
            {
                local.w_axis.z += a.layer;
            }
            match self.graph.parents[i] {
                Some(p) => {
                    let p = p as usize;
                    out.world[i] = out.world[p] * local;
                    #[cfg(feature = "physics")]
                    if let Some(m) = self.physics.pose(i as NodeIndex, lt) {
                        out.world[i] = m;
                    }
                    out.world_opacity[i] = out.world_opacity[p] * a.opacity;
                    out.world_visible[i] = out.world_visible[p] && self.scratch_vis[i];
                }
                None => {
                    out.world[i] = local;
                    #[cfg(feature = "physics")]
                    if let Some(m) = self.physics.pose(i as NodeIndex, lt) {
                        out.world[i] = m;
                    }
                    out.world_opacity[i] = a.opacity;
                    out.world_visible[i] = self.scratch_vis[i];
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

/// A shot's camera at eased progress `e` along `camera` → `via`... → `to`:
/// position and target on Catmull-Rom curves through the points, spaced by
/// distance so the speed is even; lens values blend per leg. Allocation
/// free (points are resolved on demand).
fn camera_path(shot: &Shot, start: &Camera, e: f32) -> (Vec3, Vec3, f32, f32) {
    let n = shot.via.len() + usize::from(shot.to.is_some());
    // Point `j` (0 = start), resolved through the ones before it.
    let point = |j: usize| -> Camera {
        let mut c = start.clone();
        for k in 0..j.min(n) {
            let next = shot.via.get(k).or(shot.to.as_ref());
            if let Some(next) = next {
                c = next.resolve(&c);
            }
        }
        c
    };
    let leg = |j: usize| -> f32 {
        let (a, b) = (point(j), point(j + 1));
        let d = Vec3::from(a.position).distance(b.position.into());
        if d > 1e-4 {
            d
        } else {
            Vec3::from(a.target).distance(b.target.into()).max(1e-3)
        }
    };
    let total: f32 = (0..n).map(leg).sum();
    let mut along = e * total;
    let mut i = 0;
    while i + 1 < n && along > leg(i) {
        along -= leg(i);
        i += 1;
    }
    let li = leg(i);
    let f = along / li;
    let (a, b) = (point(i), point(i + 1));
    // Tangents in units per metre of path: through neighbours, straight at
    // the ends.
    let tangent = |j: usize, pick: &dyn Fn(&Camera) -> Vec3| -> Vec3 {
        let prev = if j > 0 { j - 1 } else { j };
        let next = if j < n { j + 1 } else { j };
        let span: f32 = (prev..next).map(leg).sum();
        (pick(&point(next)) - pick(&point(prev))) / span.max(1e-4)
    };
    let hermite = |pick: &dyn Fn(&Camera) -> Vec3| -> Vec3 {
        let (p0, p1) = (pick(&a), pick(&b));
        let (m0, m1) = (tangent(i, pick) * li, tangent(i + 1, pick) * li);
        let (f2, f3) = (f * f, f * f * f);
        p0 * (2.0 * f3 - 3.0 * f2 + 1.0)
            + m0 * (f3 - 2.0 * f2 + f)
            + p1 * (-2.0 * f3 + 3.0 * f2)
            + m1 * (f3 - f2)
    };
    let pos = hermite(&|c: &Camera| Vec3::from(c.position));
    let target = hermite(&|c: &Camera| Vec3::from(c.target));
    (
        pos,
        target,
        a.fov + (b.fov - a.fov) * f,
        a.ortho_height + (b.ortho_height - a.ortho_height) * f,
    )
}

/// A `soft` tissue pad's deformed surface vertices this frame, in the node's
/// local space (`(rings + 1) * (sectors + 1)` vertices).
#[derive(Debug, Clone, Default)]
pub struct SoftFrame {
    pub node: NodeIndex,
    pub rings: u32,
    pub sectors: u32,
    pub positions: Vec<[f32; 3]>,
}

impl Evaluator {
    #[cfg(feature = "physics")]
    fn physics_frame(&self, lt: f64, out: &mut FrameState) {
        self.physics.floods_at(lt, &mut out.floods);
        self.physics.cloths_at(lt, &mut out.cloths);
        self.physics.softs_at(lt, &mut out.softs);
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Pass {
    Now,
    Past,
    Shutter,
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
    fn shutter_pass_matches_now_and_rewinds_without_advancing() {
        let s = scene(SPIN);
        let mut e = Evaluator::new(&s);
        let now = e.evaluate(1.0);
        let root = e.graph().index_of("root").unwrap() as usize;
        let mut at = FrameState::default();
        e.evaluate_shutter_into(1.0, &mut at);
        assert_eq!(at.world, now.world);
        assert_eq!(at.camera.unwrap().fov, 30.0);
        e.evaluate_shutter_into(0.5, &mut at);
        assert_eq!(at.world[root].w_axis.truncate(), Vec3::new(1.0, 0.0, 0.0));
        assert_eq!(e.evaluate(1.0).world, now.world);
    }

    #[test]
    fn overrides_win_over_tracks_and_reset_on_structure() {
        use crate::runtime::{CameraOverride, NodeOverride};
        let mut stream = SceneStream::from_value(&serde_json::from_str(SPIN).unwrap()).unwrap();
        let mut e = Evaluator::new(stream.scene());
        let root = e.graph().index_of("root").unwrap();
        let child = e.graph().index_of("child").unwrap() as usize;
        e.overrides_mut().set(
            root,
            Some(NodeOverride {
                position: Vec3::new(10.0, 0.0, 0.0),
                rotation: Vec3::ZERO,
                scale: Vec3::ONE,
            }),
        );
        e.overrides_mut().set_camera(Some(CameraOverride {
            position: Vec3::new(0.0, 50.0, 1.0),
            target: Vec3::ZERO,
            fov: 40.0,
        }));
        let f = e.evaluate(1.0);
        assert_eq!(f.world[child].w_axis.truncate(), Vec3::new(10.0, 2.0, 0.0));
        let cam = f.camera.unwrap();
        assert_eq!((cam.position.y, cam.fov), (50.0, 40.0));
        // Transform patches leave overrides in place; structure changes drop them.
        let applied = stream
            .apply_str(
                r#"{"op":"replace","path":"/nodes/child/transform/position","value":[0,3,0]}"#,
            )
            .unwrap();
        e.sync(stream.scene(), &applied.changes);
        assert!(e.overrides().get(root).is_some());
        let applied = stream
            .apply_str(r#"{"op":"add","path":"/nodes/extra","value":{}}"#)
            .unwrap();
        e.sync(stream.scene(), &applied.changes);
        assert!(e.overrides().get(root).is_none());
        e.overrides_mut().set(root, None);
        assert_eq!(
            e.evaluate(1.0).world[e.graph().index_of("root").unwrap() as usize]
                .w_axis
                .x,
            2.0
        );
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

    const BUTTON: &str = r#"{
        "nodes": {"btn": {}},
        "clips": {
            "pulse": {"duration": 1, "loop": "once", "tracks": {"s": {"target": "btn", "property": "scale",
                "keyframes": [{"t": 0, "value": [2, 2, 2], "easing": "linear"}, {"t": 1, "value": [1, 1, 1]}]}}},
            "scroll": {"duration": 1, "loop": "once", "tracks": {"y": {"target": "btn", "property": "position",
                "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 1, "value": [0, 10, 0]}]}}}
        },
        "state_machines": {
            "ui": {"initial": "idle", "states": {
                "idle": {},
                "hover": {"set": [{"target": "btn", "property": "opacity", "value": 0.5}]},
                "pressed": {"clip": "pulse"}
            }, "transitions": [
                {"from": "idle", "to": "hover", "trigger": {"hover_enter": {"node": "btn"}}, "duration": 1, "easing": "linear"},
                {"from": "hover", "to": "pressed", "trigger": {"click": {"node": "btn"}}, "duration": 0},
                {"from": "pressed", "to": "idle", "trigger": "clip_end", "duration": 0},
                {"from": "idle", "to": "hover", "trigger": {"after": {"seconds": 10}}, "duration": 0}
            ]},
            "page": {"initial": "track", "states": {"track": {"clip": "scroll", "scrub": "scroll"}}}
        }
    }"#;

    #[test]
    fn state_machine_blends_and_fires_time_triggers() {
        let s = scene(BUTTON);
        let mut e = Evaluator::new(&s);
        let btn = e.graph().index_of("btn").unwrap() as usize;
        assert_eq!(e.evaluate(0.5).local[btn].opacity, 1.0);
        e.send(&InputEvent::HoverEnter("btn"), 1.0);
        assert!((e.evaluate(1.5).local[btn].opacity - 0.75).abs() < 1e-6);
        assert_eq!(e.evaluate(2.5).local[btn].opacity, 0.5);
        e.send(&InputEvent::Click("btn"), 3.0);
        assert_eq!(e.machines()[1].current_state(), "pressed");
        assert!((e.evaluate(3.5).local[btn].scale.x - 1.5).abs() < 1e-6);
        // clip_end fires exactly at 4.0, back to idle; `after 10s` then fires at 14.0.
        e.evaluate(5.0);
        assert_eq!(e.machines()[1].current_state(), "idle");
        e.evaluate(14.0);
        assert_eq!(e.machines()[1].current_state(), "hover");
    }

    #[test]
    fn scroll_scrubs_clips() {
        let s = scene(BUTTON);
        let mut e = Evaluator::new(&s);
        let btn = e.graph().index_of("btn").unwrap() as usize;
        e.send(&InputEvent::Scroll(0.25), 0.0);
        assert!((e.evaluate(0.0).local[btn].position.y - 2.5).abs() < 1e-5);
    }

    #[test]
    fn replaying_events_is_deterministic() {
        let s = scene(BUTTON);
        let run = || {
            let mut e = Evaluator::new(&s);
            e.send(&InputEvent::HoverEnter("btn"), 0.2);
            e.send(&InputEvent::Click("btn"), 0.9);
            (0..30)
                .map(|i| e.evaluate(i as f64 / 10.0).world)
                .collect::<Vec<_>>()
        };
        assert_eq!(run(), run());
    }

    #[test]
    fn node_color_seeds_the_animated_color() {
        let s = scene(
            r##"{"nodes": {"a": {"color": "#ff0000"}, "b": {}},
                "timeline": {"tracks": {"c": {"target": "b", "property": "color",
                    "keyframes": [{"t": 0, "value": "#00ff00"}]}}}}"##,
        );
        let mut e = Evaluator::new(&s);
        let f = e.evaluate(0.0);
        let (a, b) = (
            e.graph().index_of("a").unwrap(),
            e.graph().index_of("b").unwrap(),
        );
        assert_eq!(f.local[a as usize].color, Some(Color::from_rgb8(255, 0, 0)));
        assert_eq!(f.local[b as usize].color, Some(Color::from_rgb8(0, 255, 0)));
    }

    #[test]
    fn followers_and_signals_drive_the_frame() {
        let mut e = Evaluator::new(&scene(
            r#"{
              "timeline": {"duration": 10, "loop": "loop"},
              "paths": {"p": {"polyline": {"points": [[0,0,0],[10,0,0]], "closed": true}}},
              "signals": {"s": {"phases": [{"state": "go", "duration": 5}, {"state": "stop", "duration": 5}]}},
              "nodes": {
                "car": {"transform": {"position": [0, 1, 0]}, "follow": {"path": "p", "speed": 2}},
                "wheel": {"parent": "car", "transform": {"position": [0, 0, 1]}},
                "lamp": {"show_when": {"signal": "s", "states": ["stop"]}},
                "row": {"mesh": {"geometry": {"box": {}}, "instances": {"path": {"path": "p", "count": 2}}}}
              }
            }"#,
        ));
        let g = e.graph().clone();
        let f = e.evaluate(1.0);
        let car = g.index_of("car").unwrap() as usize;
        // Path point plus the node's own offset; heading +X is yaw -90.
        assert!((f.world[car].w_axis.truncate() - Vec3::new(2.0, 1.0, 0.0)).length() < 1e-4);
        assert!((f.local[car].rotation.y + 90.0).abs() < 1e-4);
        let wheel = g.index_of("wheel").unwrap() as usize;
        // Children ride along, turned with the parent (yaw -90 maps local
        // +Z to world -X).
        let off = f.world[wheel].w_axis.truncate() - f.world[car].w_axis.truncate();
        assert!((off - Vec3::new(-1.0, 0.0, 0.0)).length() < 1e-4, "{off}");
        let lamp = g.index_of("lamp").unwrap();
        assert!(!f.world_visible[lamp as usize]);
        assert!(e.evaluate(6.0).world_visible[lamp as usize]);
        let row = g.index_of("row").unwrap();
        assert_eq!(f.path_instances(row).map(<[Mat4]>::len), Some(2));
        // Loops with the timeline.
        assert_eq!(e.evaluate(11.0).world[car], f.world[car]);
    }

    #[test]
    fn shots_cut_hard_and_track_nodes() {
        let mut e = Evaluator::new(&scene(
            r#"{
              "canvas": {"fps": 24},
              "camera": {"position": [0, 0, 10], "fov": 40},
              "nodes": {"bus": {"transform": {"position": [5, 0, 0]}}},
              "timeline": {"duration": 4, "tracks": {
                "drive": {"target": "bus", "property": "position", "keyframes": [
                  {"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 4, "value": [8, 0, 0]}]}}},
              "shots": [
                {"duration": 1.0, "camera": {"position": [0, 10, 0.01]}, "to": {"position": [0, 20, 0.01]}},
                {"duration": 3.0, "follow": "bus", "camera": {"position": [0, 2, 6], "target": [0, 0, 0], "focal_length": 50}}
              ]
            }"#,
        ));
        let cam = |e: &mut Evaluator, t: f64| e.evaluate(t).camera.unwrap();
        // Shot A eases from y 10 to y 20 (linear), with the scene fov.
        assert!((cam(&mut e, 0.5).position.y - 15.0).abs() < 1e-4);
        assert_eq!(cam(&mut e, 0.5).fov, 40.0);
        // The last frame of A is still A; the cut frame is B, no blend.
        let before = cam(&mut e, 23.0 / 24.0);
        assert!(before.position.y > 19.0);
        let after = cam(&mut e, 1.0);
        assert!(
            (after.position - Vec3::new(2.0, 2.0, 6.0)).length() < 1e-4,
            "{after:?}"
        );
        // B tracks the bus and uses a 50 mm lens.
        let b = cam(&mut e, 3.0);
        assert!((b.target - Vec3::new(6.0, 0.0, 0.0)).length() < 1e-4);
        assert!((b.fov - 26.991).abs() < 1e-2, "{}", b.fov);
    }

    #[test]
    fn shot_flies_through_waypoints_smoothly() {
        // A square flight: (10,2,0) -> (0,2,10) -> (-10,2,0), 20 s, linear.
        let mut e = Evaluator::new(&scene(
            r#"{
              "camera": {"position": [0, 0, 10]},
              "timeline": {"duration": 20, "loop": "once"},
              "shots": [{"duration": 20, "camera": {"position": [10, 2, 0]},
                "via": [{"position": [0, 2, 10], "fov": 60}], "to": {"position": [-10, 2, 0]}}]
            }"#,
        ));
        let cam = |e: &mut Evaluator, t: f64| e.evaluate(t).camera.unwrap();
        // Equal legs: half way is the waypoint, with its lens.
        let mid = cam(&mut e, 10.0);
        assert!(
            (mid.position - Vec3::new(0.0, 2.0, 10.0)).length() < 1e-3,
            "{mid:?}"
        );
        assert!((mid.fov - 60.0).abs() < 1e-3);
        assert!((cam(&mut e, 20.0).position - Vec3::new(-10.0, 2.0, 0.0)).length() < 1e-3);
        // No corner at the waypoint: the direction of travel is continuous
        // (along -x there, the tangent from start to end).
        let d1 = (cam(&mut e, 10.0).position - cam(&mut e, 9.9).position).normalize();
        let d2 = (cam(&mut e, 10.1).position - cam(&mut e, 10.0).position).normalize();
        assert!(d1.dot(d2) > 0.999, "{d1} {d2}");
        assert!(d1.dot(Vec3::NEG_X) > 0.99, "{d1}");
        // It curves out past the straight chord between the points.
        assert!(cam(&mut e, 5.0).position.length() > 7.08);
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
