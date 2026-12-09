//! State machine runtime.
//!
//! Machines are driven by timestamped input events and the evaluation time,
//! so a recorded event log replays to exactly the same frames.

use std::collections::BTreeMap;

use motion_sdk_spec::{
    AnimValue, Easing, InputEvent, LoopMode, Property, ScrubSource, StateMachine, Timeline,
    Trigger, ANY_STATE, CAMERA_TARGET,
};

use crate::camera::CameraState;
use crate::eval::{
    apply_camera, apply_node, apply_tracks, compile_tracks, CompiledTrack, NodeAnim, Target,
};
use crate::graph::SceneGraph;

/// Continuous inputs that scrub clips.
#[derive(Debug, Clone, Copy, PartialEq, Default)]
pub struct Inputs {
    /// Page scroll progress of the embed, 0..1.
    pub scroll: f32,
    /// Pointer position over the canvas, 0..1 each.
    pub pointer: (f32, f32),
}

#[derive(Debug, Clone)]
pub(crate) struct Clip {
    pub timeline: Timeline,
    pub tracks: Vec<CompiledTrack>,
}

pub(crate) fn compile_clips(
    graph: &SceneGraph,
    clips: &BTreeMap<String, Timeline>,
) -> BTreeMap<String, Clip> {
    clips
        .iter()
        .map(|(name, tl)| {
            (
                name.clone(),
                Clip {
                    timeline: Timeline {
                        tracks: Default::default(),
                        ..tl.clone()
                    },
                    tracks: compile_tracks(graph, tl),
                },
            )
        })
        .collect()
}

#[derive(Debug, Clone)]
struct StateRt {
    clip: Option<String>,
    scrub: Option<ScrubSource>,
    sets: Vec<(Target, Property, AnimValue)>,
}

#[derive(Debug, Clone)]
struct TransitionRt {
    from: Option<usize>,
    to: usize,
    trigger: Trigger,
    duration: f64,
    easing: Easing,
    /// Compiled collision test of an `overlap` / `contact` trigger.
    #[cfg(feature = "contact")]
    probe: Option<crate::contact::Probe>,
}

#[cfg(feature = "contact")]
fn probe(
    trigger: &Trigger,
    scene: &motion_sdk_spec::Scene,
    graph: &SceneGraph,
) -> Option<crate::contact::Probe> {
    let (a, b, gap) = trigger.collision()?;
    let touching = matches!(trigger, Trigger::Contact { .. });
    crate::contact::Probe::new(scene, graph, a, b, gap, touching)
}

#[derive(Debug, Clone, Copy)]
struct Blend {
    from: usize,
    from_entered_at: f64,
    start: f64,
    duration: f64,
    easing: Easing,
}

/// Runtime for one state machine.
#[derive(Debug, Clone)]
pub struct MachineRuntime {
    pub name: String,
    state_names: Vec<String>,
    states: Vec<StateRt>,
    transitions: Vec<TransitionRt>,
    current: usize,
    entered_at: f64,
    blend: Option<Blend>,
}

impl MachineRuntime {
    /// Compile a machine. Returns `None` if it has no valid initial state.
    #[cfg_attr(not(feature = "contact"), allow(unused_variables))]
    pub(crate) fn new(
        name: &str,
        sm: &StateMachine,
        graph: &SceneGraph,
        scene: &motion_sdk_spec::Scene,
    ) -> Option<Self> {
        let state_names: Vec<String> = sm.states.keys().cloned().collect();
        let idx = |s: &str| state_names.iter().position(|n| n == s);
        let current = idx(&sm.initial)?;
        let states = sm
            .states
            .values()
            .map(|st| StateRt {
                clip: st.clip.clone(),
                scrub: st.scrub,
                sets: st
                    .set
                    .iter()
                    .filter_map(|s| {
                        let target = if s.target == CAMERA_TARGET {
                            Target::Camera
                        } else {
                            Target::Node(graph.index_of(&s.target)?)
                        };
                        Some((target, s.property, s.value))
                    })
                    .collect(),
            })
            .collect();
        let transitions = sm
            .transitions
            .iter()
            .filter_map(|t| {
                let from = if t.from == ANY_STATE {
                    None
                } else {
                    Some(idx(&t.from)?)
                };
                Some(TransitionRt {
                    from,
                    to: idx(&t.to)?,
                    trigger: t.trigger.clone(),
                    duration: t.duration.max(0.0),
                    easing: t.easing,
                    #[cfg(feature = "contact")]
                    probe: probe(&t.trigger, scene, graph),
                })
            })
            .collect();
        Some(Self {
            name: name.to_string(),
            state_names,
            states,
            transitions,
            current,
            entered_at: 0.0,
            blend: None,
        })
    }

    pub fn current_state(&self) -> &str {
        &self.state_names[self.current]
    }

    /// Whether a transition blend is in progress at `t`.
    pub fn is_blending(&self, t: f64) -> bool {
        self.blend.is_some_and(|b| t < b.start + b.duration)
    }

    fn find(&self, event: &InputEvent<'_>) -> Option<usize> {
        self.transitions.iter().position(|tr| {
            let from_ok = match tr.from {
                Some(f) => f == self.current,
                None => tr.to != self.current,
            };
            from_ok && tr.trigger.matches(event)
        })
    }

    fn enter(&mut self, tr: usize, at: f64) {
        let tr = &self.transitions[tr];
        self.blend = (tr.duration > 0.0).then_some(Blend {
            from: self.current,
            from_entered_at: self.entered_at,
            start: at,
            duration: tr.duration,
            easing: tr.easing,
        });
        self.current = tr.to;
        self.entered_at = at;
    }

    /// Handle a discrete event at time `at`. Returns true if the state changed.
    pub fn send(&mut self, event: &InputEvent<'_>, at: f64) -> bool {
        match self.find(event) {
            Some(i) => {
                self.enter(i, at);
                true
            }
            None => false,
        }
    }

    /// Fire time-based triggers (`after`, `clip_end`) up to `t`, each at its
    /// exact due time.
    pub(crate) fn advance(&mut self, t: f64, clips: &BTreeMap<String, Clip>) {
        for _ in 0..64 {
            let mut due: Option<(f64, usize)> = None;
            for (i, tr) in self.transitions.iter().enumerate() {
                let from_ok = match tr.from {
                    Some(f) => f == self.current,
                    None => tr.to != self.current,
                };
                if !from_ok {
                    continue;
                }
                let at = match &tr.trigger {
                    Trigger::After { seconds } => Some(self.entered_at + seconds.max(0.0)),
                    Trigger::ClipEnd => self.clip_end(clips),
                    _ => None,
                };
                if let Some(at) = at.filter(|at| *at <= t) {
                    if due.is_none_or(|(d, _)| at < d) {
                        due = Some((at, i));
                    }
                }
            }
            match due {
                Some((at, i)) => self.enter(i, at),
                None => break,
            }
        }
    }

    /// Rebuild the collision tests after a geometry edit, keeping the state.
    #[cfg(feature = "contact")]
    pub(crate) fn recompile_probes(
        &mut self,
        sm: &StateMachine,
        graph: &SceneGraph,
        scene: &motion_sdk_spec::Scene,
    ) {
        let known = |s: &str| s == ANY_STATE || self.state_names.iter().any(|n| n == s);
        let triggers: Vec<&Trigger> = sm
            .transitions
            .iter()
            .filter(|t| known(&t.from) && t.to != ANY_STATE && known(&t.to))
            .map(|t| &t.trigger)
            .collect();
        if triggers.len() == self.transitions.len() {
            for (tr, trig) in self.transitions.iter_mut().zip(triggers) {
                tr.probe = probe(trig, scene, graph);
            }
        }
    }

    /// Fire the first `overlap` / `contact` transition out of the current
    /// state whose colliders meet in `frame` (evaluated at `t`). At most one
    /// per frame; the new state shows from the next evaluated frame.
    #[cfg(feature = "contact")]
    pub(crate) fn collide(&mut self, t: f64, frame: &crate::eval::FrameState) -> bool {
        let hit = self.transitions.iter().position(|tr| {
            let from_ok = match tr.from {
                Some(f) => f == self.current,
                None => tr.to != self.current,
            };
            from_ok && tr.probe.as_ref().is_some_and(|p| p.hit(frame))
        });
        match hit {
            Some(i) => {
                self.enter(i, t);
                true
            }
            None => false,
        }
    }

    fn clip_end(&self, clips: &BTreeMap<String, Clip>) -> Option<f64> {
        let st = &self.states[self.current];
        if st.scrub.is_some() {
            return None;
        }
        let clip = clips.get(st.clip.as_deref()?)?;
        match clip.timeline.loop_mode {
            LoopMode::Once => Some(self.entered_at + clip.timeline.duration),
            LoopMode::PingPong => Some(self.entered_at + 2.0 * clip.timeline.duration),
            LoopMode::Loop => None,
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn apply_state(
        &self,
        state: usize,
        entered_at: f64,
        t: f64,
        inputs: &Inputs,
        clips: &BTreeMap<String, Clip>,
        locals: &mut [NodeAnim],
        cam: &mut CameraState,
    ) {
        let st = &self.states[state];
        if let Some(clip) = st.clip.as_deref().and_then(|c| clips.get(c)) {
            let d = clip.timeline.duration;
            let local = match st.scrub {
                Some(ScrubSource::Scroll) => inputs.scroll.clamp(0.0, 1.0) as f64 * d,
                Some(ScrubSource::PointerX) => inputs.pointer.0.clamp(0.0, 1.0) as f64 * d,
                Some(ScrubSource::PointerY) => inputs.pointer.1.clamp(0.0, 1.0) as f64 * d,
                None if clip.timeline.autoplay => clip.timeline.local_time(t - entered_at),
                None => 0.0,
            };
            apply_tracks(&clip.tracks, local, locals, cam);
        }
        for (target, prop, value) in &st.sets {
            match target {
                Target::Node(i) => apply_node(&mut locals[*i as usize], *prop, value),
                Target::Camera => apply_camera(cam, *prop, value),
            }
        }
    }

    /// Apply this machine's contribution at `t`, blending from the previous
    /// state during a transition. `scratch_*` are caller-owned buffers the
    /// size of `locals`.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn apply(
        &self,
        t: f64,
        inputs: &Inputs,
        clips: &BTreeMap<String, Clip>,
        locals: &mut [NodeAnim],
        cam: &mut CameraState,
        scratch_a: &mut [NodeAnim],
        scratch_b: &mut [NodeAnim],
    ) {
        match self
            .blend
            .filter(|b| t < b.start + b.duration && t >= b.start)
        {
            None => self.apply_state(self.current, self.entered_at, t, inputs, clips, locals, cam),
            Some(b) => {
                let k = b.easing.eval(((t - b.start) / b.duration) as f32);
                scratch_a.copy_from_slice(locals);
                scratch_b.copy_from_slice(locals);
                let (mut cam_a, mut cam_b) = (*cam, *cam);
                self.apply_state(
                    b.from,
                    b.from_entered_at,
                    t,
                    inputs,
                    clips,
                    scratch_a,
                    &mut cam_a,
                );
                self.apply_state(
                    self.current,
                    self.entered_at,
                    t,
                    inputs,
                    clips,
                    scratch_b,
                    &mut cam_b,
                );
                for ((out, a), b2) in locals
                    .iter_mut()
                    .zip(scratch_a.iter())
                    .zip(scratch_b.iter())
                {
                    *out = a.lerp(b2, k);
                }
                cam.position = cam_a.position.lerp(cam_b.position, k);
                cam.target = cam_a.target.lerp(cam_b.target, k);
                cam.fov = cam_a.fov + (cam_b.fov - cam_a.fov) * k;
            }
        }
    }
}
