//! Faces that perform: `timeline.lipsync` mouths and `face` life (blinks,
//! saccades, eyes and head that look at something, breathing).
//!
//! Everything that depends on time alone is baked when the scene syncs:
//! each lipsync track becomes one weight curve per morph target, sampled at
//! [`RATE`] Hz, and blinks and saccades become seeded schedules. A frame
//! then only samples curves, binary-searches schedules and turns a few
//! subtrees, without allocating.

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;

use glam::{Mat4, Quat, Vec3};
use motion_sdk_spec::{LipSync, Scene, Viseme, CAMERA_TARGET};

use crate::eval::{FrameState, NodeAnim};
use crate::graph::{NodeIndex, SceneGraph};

/// Samples per second of the baked mouth curves.
pub const RATE: f64 = 100.0;

/// The ARKit eye-look targets, in [`Life::look`] order.
const EYE_LOOK: [&str; 8] = [
    "eyeLookOutLeft",
    "eyeLookInLeft",
    "eyeLookUpLeft",
    "eyeLookDownLeft",
    "eyeLookOutRight",
    "eyeLookInRight",
    "eyeLookUpRight",
    "eyeLookDownRight",
];

/// How much looking down lowers the upper lids.
const LID_FOLLOW: f32 = 0.3;

/// Seeded random numbers (SplitMix64): the same seed always gives the same
/// blinks and saccades.
struct Rng(u64);

impl Rng {
    fn next(&mut self) -> f32 {
        self.0 = self.0.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        z ^= z >> 31;
        (z >> 40) as f32 / (1u64 << 24) as f32
    }
}

fn hash(s: &str) -> u64 {
    s.bytes().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ b as u64).wrapping_mul(0x0100_0000_01b3)
    })
}

fn smooth(x: f32) -> f32 {
    let x = x.clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

/// Ease `x` into `±r` instead of stopping dead at the limit.
fn soft_clamp(x: f32, r: f32) -> f32 {
    if r <= 1e-4 {
        0.0
    } else {
        r * (x / r).tanh()
    }
}

/// One lipsync track baked to curves.
#[derive(Debug, Clone)]
struct Mouth {
    /// Model nodes under the target that get the weights.
    models: Vec<NodeIndex>,
    names: Vec<Arc<str>>,
    /// `names.len()` curves of `len` samples each, back to back.
    curves: Vec<f32>,
    len: usize,
    /// Sound-file time of sample 0.
    t0: f64,
    /// Timeline time the sound file's time 0 lands on (`start - offset`).
    origin: f64,
    /// Last sound-file time the clip plays, if it ends.
    end: Option<f64>,
    jaw: Option<(NodeIndex, Vec3)>,
    /// Index of `jawOpen` in `names`.
    jaw_open: Option<usize>,
}

/// A cue with the track's defaults filled in.
#[derive(Debug, Clone, Copy)]
struct Shaped {
    /// Sound-file time it starts to show (`t - lead`).
    at: f64,
    v: Viseme,
    w: f32,
    jaw: Option<f32>,
    attack: f32,
    release: f32,
}

/// How strongly a viseme holds the lips against its neighbours, and the
/// jaw. Dominance functions after Cohen and Massaro (1993), "Modeling
/// coarticulation in synthetic visual speech", in Models and Techniques in
/// Computer Animation, pp. 139-156: closures and labiodentals barely give
/// way, so lips still meet for M/B/P and touch the teeth for F/V, while
/// teeth-apart consonants and rest yield to the vowels around them.
fn dominance(v: Viseme) -> (f32, f32) {
    match v {
        Viseme::A => (1.0, 1.0),
        Viseme::G => (0.9, 0.7),
        Viseme::F => (0.8, 0.6),
        Viseme::E => (0.6, 0.7),
        Viseme::D => (0.5, 1.0),
        Viseme::C => (0.45, 0.8),
        Viseme::X => (0.4, 0.5),
        Viseme::H => (0.35, 0.4),
        Viseme::B => (0.3, 0.3),
    }
}

/// The jaw moves more slowly than the lips (JALI, Edwards et al. 2016).
const JAW_SLOW: f32 = 1.4;

/// One track's cues on their way to curves.
struct Bake<'a> {
    cues: &'a [Shaped],
    /// `n` channel targets per cue.
    targets: &'a [f32],
    n: usize,
    t0: f64,
    len: usize,
}

impl Bake<'_> {
    fn time(&self, i: usize) -> f64 {
        self.t0 + i as f64 / RATE
    }

    /// One cue at a time, blurred over `blend`, then eased by each cue's
    /// attack and release.
    fn crossfade(&self, l: &LipSync, curves: &mut [f32]) {
        let (cues, len, n) = (self.cues, self.len, self.n);
        let mut active: Vec<Option<usize>> = Vec::with_capacity(len);
        let mut k = 0;
        for i in 0..len {
            let at = self.time(i);
            while k < cues.len() && cues[k].at <= at {
                k += 1;
            }
            active.push(k.checked_sub(1));
        }
        let closed: Vec<bool> = active
            .iter()
            .map(|a| a.is_some_and(|k| cues[k].v == Viseme::A))
            .collect();
        let half = ((l.blend as f64 * RATE * 0.5).round() as usize).min(len);
        let kernel: Vec<f32> = (0..=2 * half)
            .map(|j| {
                let x = (j as f32 + 1.0) / (2 * half + 2) as f32;
                (std::f32::consts::PI * x).sin().powi(2)
            })
            .collect();
        let ksum: f32 = kernel.iter().sum();
        let alpha = |tau: f32| {
            if tau <= 1e-4 {
                1.0
            } else {
                1.0 - (-(1.0 / RATE as f32) / tau).exp()
            }
        };
        let rates: Vec<(f32, f32)> = cues
            .iter()
            .map(|c| (alpha(c.attack), alpha(c.release)))
            .collect();
        let rest = (alpha(l.attack), alpha(l.release));
        let mut step = vec![0.0f32; len];
        let mut blur = vec![0.0f32; len];
        for (c, curve) in curves.chunks_mut(len).enumerate() {
            for (s, a) in step.iter_mut().zip(&active) {
                *s = a.map_or(0.0, |k| self.targets[k * n + c]);
            }
            // Coarticulation: each shape bleeds into its neighbours, except
            // closed lips, which must still meet.
            for i in 0..len {
                blur[i] = if closed[i] {
                    step[i]
                } else {
                    let mut acc = 0.0;
                    for (j, kw) in kernel.iter().enumerate() {
                        let at = (i + j).saturating_sub(half).min(len - 1);
                        acc += step[at] * kw;
                    }
                    acc / ksum
                };
            }
            let mut y = blur[0];
            for i in 0..len {
                let (rise, fall) = active[i].map_or(rest, |k| rates[k]);
                let a = if blur[i] > y || closed[i] { rise } else { fall };
                y += (blur[i] - y) * a;
                curve[i] = (y * l.strength).clamp(-1.0, 1.0);
            }
        }
    }

    /// Every cue pulls the mouth toward its target with a dominance that is
    /// full over its own stretch and falls off as `exp(-d²)` before it (in
    /// units of its attack) and after it (of its release); the mouth is the
    /// dominance-weighted mean (Cohen and Massaro 1993). Rounding cues with
    /// a long attack therefore round the consonants before them, and lips
    /// shut early for a closure. The jaw mixes on its own, more slowly.
    fn dominate(&self, l: &LipSync, jaw_open: Option<usize>, curves: &mut [f32]) {
        let (cues, len, n) = (self.cues, self.len, self.n);
        let ends: Vec<f64> = (0..cues.len())
            .map(|k| cues.get(k + 1).map_or(f64::INFINITY, |c| c.at))
            .collect();
        let reach = |w: f32| (3.0 * JAW_SLOW * w) as f64;
        let pre = cues.iter().map(|c| reach(c.attack)).fold(0.0, f64::max);
        let post = cues.iter().map(|c| reach(c.release)).fold(0.0, f64::max);
        // Distance outside cue `k`'s stretch in units of its attack or
        // release (stretched by `slow`); `None` once a zero-width edge is
        // passed.
        let outside = |k: usize, s: f64, slow: f32| -> Option<f32> {
            let c = &cues[k];
            let (gap, width) = if s < c.at {
                (c.at - s, c.attack)
            } else if s > ends[k] {
                (s - ends[k], c.release)
            } else {
                return Some(0.0);
            };
            (width > 1e-4).then(|| gap as f32 / (width * slow))
        };
        let mut num = vec![0.0f32; n];
        let mut lo = 0;
        for i in 0..len {
            let s = self.time(i);
            while lo < cues.len() && ends[lo] + post < s {
                lo += 1;
            }
            let mut hi = lo;
            // Lips about to close crowd out every other shape, so they meet.
            let mut seal = 0.0f32;
            while hi < cues.len() && cues[hi].at - pre <= s {
                if cues[hi].v == Viseme::A {
                    if let Some(x) = outside(hi, s, 0.5) {
                        seal = seal.max((-x * x).exp());
                    }
                }
                hi += 1;
            }
            num.fill(0.0);
            let (mut den, mut jaw, mut jaw_den) = (0.0f32, 0.0f32, 0.0f32);
            for k in lo..hi {
                let (lips, chin) = dominance(cues[k].v);
                let give = if cues[k].v == Viseme::A {
                    1.0
                } else {
                    1.0 - 0.9 * seal
                };
                let row = &self.targets[k * n..(k + 1) * n];
                if let Some(x) = outside(k, s, 1.0) {
                    let d = lips * (-x * x).exp() * give;
                    den += d;
                    for (c, t) in row.iter().enumerate() {
                        num[c] += d * t;
                    }
                }
                if let (Some(j), Some(x)) = (jaw_open, outside(k, s, JAW_SLOW)) {
                    let d = chin * (-x * x).exp() * give;
                    jaw_den += d;
                    jaw += d * row[j];
                }
            }
            for c in 0..n {
                let v = if Some(c) == jaw_open {
                    if jaw_den > 1e-6 {
                        jaw / jaw_den
                    } else {
                        0.0
                    }
                } else if den > 1e-6 {
                    num[c] / den
                } else {
                    0.0
                };
                curves[c * len + i] = (v * l.strength).clamp(-1.0, 1.0);
            }
        }
    }
}

impl Mouth {
    fn compile(l: &LipSync, scene: &Scene, graph: &SceneGraph) -> Option<Mouth> {
        let target = graph.index_of(&l.target)?;
        let (_, clip) = l.audio.resolve(&scene.audio)?;
        let (start, length) = clip.span(scene.timeline.beats.as_ref());
        let mut raw: Vec<motion_sdk_spec::Cue> = l
            .visemes
            .iter()
            .filter(|c| c.t.is_finite())
            .copied()
            .collect();
        raw.sort_by(|a, b| a.t.total_cmp(&b.t));
        let end = length.map(|d| clip.offset + d);
        if let Some(e) = end {
            raw.retain(|c| c.t < e);
            raw.push(motion_sdk_spec::Cue::new(e, Viseme::X, 1.0));
        }
        let mut cues: Vec<Shaped> = Vec::with_capacity(raw.len());
        let mut max_lead = 0.0f32;
        for c in &raw {
            let lead = c.lead.unwrap_or(l.lead).max(0.0);
            max_lead = max_lead.max(lead);
            let prev = cues.last().map_or(f64::MIN, |p| p.at);
            cues.push(Shaped {
                at: (c.t - lead as f64).max(prev),
                v: c.v,
                w: c.w.clamp(0.0, 1.0),
                jaw: c.jaw.map(|j| j.clamp(0.0, 1.0)),
                attack: c.attack.unwrap_or(l.attack).max(0.0),
                release: c.release.unwrap_or(l.release).max(0.0),
            });
        }
        let mut names: Vec<Arc<str>> = Vec::new();
        let mut table: Vec<Vec<(usize, f32)>> = Vec::with_capacity(Viseme::ALL.len());
        for v in Viseme::ALL {
            let row = l
                .shape(v)
                .into_iter()
                .map(|(n, w)| {
                    let k = names.iter().position(|m| &**m == n).unwrap_or_else(|| {
                        names.push(n.into());
                        names.len() - 1
                    });
                    (k, w)
                })
                .collect();
            table.push(row);
        }
        if (l.jaw.is_some() || cues.iter().any(|c| c.jaw.is_some()))
            && !names.iter().any(|n| &**n == "jawOpen")
        {
            names.push("jawOpen".into());
        }
        let jaw_open = names.iter().position(|n| &**n == "jawOpen");
        let row = |v: Viseme| &table[Viseme::ALL.iter().position(|x| *x == v).unwrap_or(8)];
        // Each cue's target per channel: its own jaw, else the shape times `w`.
        let n = names.len();
        let mut targets = vec![0.0f32; cues.len() * n];
        for (k, c) in cues.iter().enumerate() {
            for &(j, x) in row(c.v) {
                targets[k * n + j] = x * c.w;
            }
            if let (Some(j), Some(v)) = (jaw_open, c.jaw) {
                targets[k * n + j] = v;
            }
        }
        let tail = cues
            .iter()
            .map(|c| c.attack.max(c.release))
            .fold(l.attack.max(l.release), f32::max);
        let pad = (l.blend + max_lead + 4.0 * JAW_SLOW * tail) as f64 + 0.1;
        let (first, last) = match (raw.first(), raw.last()) {
            (Some(a), Some(b)) => (a.t, b.t),
            _ => (0.0, 0.0),
        };
        let t0 = first - pad;
        let len = (((last - first) + 2.0 * pad) * RATE)
            .ceil()
            .clamp(2.0, 3.6e6) as usize;
        let mut curves = vec![0.0f32; n * len];
        let bake = Bake {
            cues: &cues,
            targets: &targets,
            n,
            t0,
            len,
        };
        match l.coarticulation {
            motion_sdk_spec::Coarticulation::Blend => bake.crossfade(l, &mut curves),
            motion_sdk_spec::Coarticulation::Dominance => bake.dominate(l, jaw_open, &mut curves),
        }
        let jaw = l.jaw.as_ref().and_then(|j| {
            let axis = Vec3::from(j.axis).try_normalize()?;
            Some((graph.index_of(&j.node)?, axis * j.angle))
        });
        Some(Mouth {
            models: models_under(scene, graph, target),
            names,
            curves,
            len,
            t0,
            origin: start - clip.offset,
            end,
            jaw,
            jaw_open,
        })
    }

    /// Channel `c` at timeline time `t`.
    fn sample(&self, c: usize, t: f64) -> f32 {
        let u = t - self.origin;
        let curve = &self.curves[c * self.len..(c + 1) * self.len];
        if self.end.is_some_and(|e| u > e + 1.0) {
            return 0.0;
        }
        let f = ((u - self.t0) * RATE).clamp(0.0, (self.len - 1) as f64);
        let i = (f as usize).min(self.len - 2);
        let k = (f - i as f64) as f32;
        curve[i] + (curve[i + 1] - curve[i]) * k
    }
}

/// `face` on one node: blinks, eyes, head, breathing.
#[derive(Debug, Clone)]
struct Life {
    owner: NodeIndex,
    models: Vec<NodeIndex>,
    blinks: Vec<f64>,
    blink_len: f32,
    blink_names: Vec<Arc<str>>,
    lids: Vec<NodeIndex>,
    lid_angle: f32,
    eyes: Option<Eyes>,
    head: Option<Head>,
    breathe: Option<Breathe>,
    /// This frame's gaze per side, `[yaw, pitch]` degrees (left, right),
    /// and the eye-look weights in [`EYE_LOOK`] order.
    gaze: [[f32; 2]; 2],
    look: [f32; 8],
}

#[derive(Debug, Clone)]
struct Eyes {
    nodes: Vec<(NodeIndex, Vec<u32>)>,
    look_at: Option<Look>,
    range: [f32; 2],
    /// `(time, yaw, pitch)` offsets, sorted by time.
    saccades: Vec<(f64, f32, f32)>,
    shapes: bool,
}

#[derive(Debug, Clone)]
struct Head {
    node: NodeIndex,
    sub: Vec<u32>,
    neck: Option<(NodeIndex, Vec<u32>)>,
    look_at: Look,
    range: [f32; 2],
    share: f32,
    influence: f32,
}

#[derive(Debug, Clone)]
struct Breathe {
    node: NodeIndex,
    period: f64,
    phase: f64,
    angle: f32,
    lift: f32,
}

#[derive(Debug, Clone, Copy)]
enum Look {
    Node(NodeIndex),
    Camera,
}

impl Look {
    fn resolve(r: &str, graph: &SceneGraph) -> Option<Look> {
        if r == CAMERA_TARGET {
            Some(Look::Camera)
        } else {
            graph.index_of(r).map(Look::Node)
        }
    }

    fn at(self, out: &FrameState) -> Option<Vec3> {
        match self {
            Look::Node(i) => out.world.get(i as usize).map(|m| m.w_axis.truncate()),
            Look::Camera => out.camera.as_ref().map(|c| c.position),
        }
    }
}

fn subtree(graph: &SceneGraph, r: NodeIndex) -> Vec<u32> {
    (r..graph.len() as u32)
        .filter(|&j| {
            let mut c = Some(j);
            while let Some(k) = c {
                if k == r {
                    return true;
                }
                c = graph.parents[k as usize];
            }
            false
        })
        .collect()
}

/// `r` and the nodes under it that show a glTF model.
fn models_under(scene: &Scene, graph: &SceneGraph, r: NodeIndex) -> Vec<NodeIndex> {
    subtree(graph, r)
        .into_iter()
        .filter(|&j| {
            scene.nodes[&graph.ids[j as usize]]
                .mesh
                .as_ref()
                .is_some_and(|m| matches!(m.geometry, motion_sdk_spec::Geometry::Model(_)))
        })
        .collect()
}

/// Seconds a schedule covers: the timeline, or a minute without one.
fn horizon(scene: &Scene) -> f64 {
    let d = scene.timeline.duration;
    if d > 0.0 {
        d
    } else {
        60.0
    }
}

impl Life {
    fn compile(
        owner: NodeIndex,
        f: &motion_sdk_spec::Face,
        scene: &Scene,
        graph: &SceneGraph,
    ) -> Life {
        let seed = f
            .seed
            .unwrap_or_else(|| scene.seed ^ hash(&graph.ids[owner as usize]));
        let span = horizon(scene);
        let looped = scene.timeline.loop_mode == motion_sdk_spec::LoopMode::Loop
            && scene.timeline.duration > 0.0;
        let mut blinks = Vec::new();
        let mut blink_len = 0.2;
        let mut blink_names = Vec::new();
        let mut lids = Vec::new();
        let mut lid_angle = 0.0;
        if let Some(b) = &f.blink {
            blink_len = b.duration.max(0.05);
            let mut rng = Rng(seed ^ 0xb1ed);
            if b.every > 0.0 {
                let every = b.every as f64;
                let mut t = rng.next() as f64 * every;
                // A looping timeline never blinks across its seam.
                let last = if looped {
                    span - blink_len as f64
                } else {
                    span
                };
                while t < last && blinks.len() < 100_000 {
                    blinks.push(t);
                    if rng.next() < 0.12 {
                        blinks.push(t + blink_len as f64 * 1.3);
                    }
                    let k = 1.0 + b.jitter as f64 * (2.0 * rng.next() as f64 - 1.0);
                    t += every * k.max(0.25);
                }
            }
            blinks.extend(b.at.iter().filter(|t| t.is_finite()));
            blinks.sort_by(f64::total_cmp);
            blink_names = b.shapes.iter().map(|s| Arc::from(s.as_str())).collect();
            lids = b.lids.iter().filter_map(|l| graph.index_of(l)).collect();
            lid_angle = b.lid_angle;
        }
        let eyes = f.eyes.as_ref().map(|e| {
            let mut rng = Rng(seed ^ 0x5acc);
            let mut saccades = Vec::new();
            let s = &e.saccade;
            if s.size > 0.0 {
                let every = s.every.max(0.05) as f64;
                let mut t = rng.next() as f64 * every;
                while t < span && saccades.len() < 100_000 {
                    let (yaw, pitch) = if rng.next() < 0.3 {
                        (0.0, 0.0)
                    } else {
                        let a = rng.next() * std::f32::consts::TAU;
                        let r = s.size * (0.35 + 0.65 * rng.next());
                        // Gaze wanders more sideways than up and down.
                        (r * a.cos(), 0.6 * r * a.sin())
                    };
                    saccades.push((t, yaw, pitch));
                    t += every * (0.4 + 1.2 * rng.next() as f64);
                }
                if looped {
                    saccades.retain(|x| x.0 < span - 0.3);
                    saccades.push((span - 0.3, 0.0, 0.0));
                }
            }
            Eyes {
                nodes: e
                    .nodes
                    .iter()
                    .filter_map(|n| graph.index_of(n))
                    .map(|i| (i, subtree(graph, i)))
                    .collect(),
                look_at: e.look_at.as_deref().and_then(|r| Look::resolve(r, graph)),
                range: e.range,
                saccades,
                shapes: e.shapes,
            }
        });
        let head = f.head.as_ref().and_then(|h| {
            let node = graph.index_of(&h.node)?;
            Some(Head {
                node,
                sub: subtree(graph, node),
                neck: h
                    .neck
                    .as_deref()
                    .and_then(|n| graph.index_of(n))
                    .map(|i| (i, subtree(graph, i))),
                look_at: Look::resolve(&h.look_at, graph)?,
                range: h.range,
                share: h.share.clamp(0.0, 1.0),
                influence: h.influence.clamp(0.0, 1.0),
            })
        });
        let breathe = f.breathe.as_ref().and_then(|b| {
            let node = match &b.node {
                Some(n) => graph.index_of(n)?,
                None => owner,
            };
            let mut period = 60.0 / b.rate.max(1.0) as f64;
            if looped {
                // Whole breaths per loop, so it never hitches at the seam.
                period = span / (span / period).round().max(1.0);
            }
            let mut rng = Rng(seed ^ 0xb7ea);
            Some(Breathe {
                node,
                period,
                phase: if looped { 0.0 } else { rng.next() as f64 },
                angle: b.angle,
                lift: b.lift,
            })
        });
        Life {
            owner,
            models: models_under(scene, graph, owner),
            blinks,
            blink_len,
            blink_names,
            lids,
            lid_angle,
            eyes,
            head,
            breathe,
            gaze: [[0.0; 2]; 2],
            look: [0.0; 8],
        }
    }

    /// Eyelid closure at timeline time `t`, 0 open to 1 shut.
    fn blink(&self, t: f64) -> f32 {
        let k = self.blinks.partition_point(|b| *b <= t);
        let d = self.blink_len as f64;
        self.blinks[k.saturating_sub(2)..k]
            .iter()
            .map(|b| {
                let s = ((t - b) / d) as f32;
                // Shut fast, hold a beat, open slower.
                if s >= 1.0 {
                    0.0
                } else if s < 0.35 {
                    smooth(s / 0.35)
                } else if s < 0.45 {
                    1.0
                } else {
                    1.0 - smooth((s - 0.45) / 0.55)
                }
            })
            .fold(0.0, f32::max)
    }

    /// Breath at timeline time `t`, 0 out to 1 in.
    fn breath(b: &Breathe, t: f64) -> f32 {
        let p = (t / b.period + b.phase).rem_euclid(1.0) as f32;
        if p < 0.4 {
            smooth(p / 0.4)
        } else {
            1.0 - smooth((p - 0.4) / 0.6)
        }
    }

    /// Saccade offset `[yaw, pitch]` at timeline time `t`.
    fn saccade(e: &Eyes, t: f64) -> [f32; 2] {
        let k = e.saccades.partition_point(|s| s.0 <= t);
        let Some(&(at, y, p)) = k.checked_sub(1).map(|i| &e.saccades[i]) else {
            return [0.0; 2];
        };
        let (py, pp) = k
            .checked_sub(2)
            .map_or((0.0, 0.0), |i| (e.saccades[i].1, e.saccades[i].2));
        // A saccade takes about 40 ms.
        let m = smooth(((t - at) / 0.04) as f32);
        [py + (y - py) * m, pp + (p - pp) * m]
    }
}

fn rotation(m: &Mat4) -> Quat {
    let (_, r, _) = m.to_scale_rotation_translation();
    r.normalize()
}

/// Yaw and pitch (degrees) of world direction `dir` in the frame `r`,
/// whose forward is +Z and up +Y.
fn yaw_pitch(r: Quat, dir: Vec3) -> Option<[f32; 2]> {
    let d = (r.inverse() * dir).try_normalize()?;
    Some([
        d.x.atan2(d.z).to_degrees(),
        d.y.atan2(d.x.hypot(d.z)).to_degrees(),
    ])
}

/// The world turn that adds `[yaw, pitch]` degrees to a frame `r`.
fn gaze_turn(r: Quat, yp: [f32; 2]) -> Quat {
    let q = Quat::from_rotation_y(yp[0].to_radians()) * Quat::from_rotation_x(-yp[1].to_radians());
    (r * q * r.inverse()).normalize()
}

fn turn(w: &mut [Mat4], nodes: &[u32], p: Vec3, q: Quat) {
    if q.is_near_identity() {
        return;
    }
    let d = Mat4::from_translation(p) * Mat4::from_quat(q) * Mat4::from_translation(-p);
    for &j in nodes {
        w[j as usize] = d * w[j as usize];
    }
}

/// Where one morph weight comes from.
#[derive(Debug, Clone, Copy)]
enum Feed {
    /// An index into [`Faces::values`].
    Mouth(u32),
    Blink {
        l: u32,
    },
    Look {
        l: u32,
        k: u8,
    },
}

/// Every lipsync track and `face` of a scene.
#[derive(Debug, Clone, Default)]
pub struct Faces {
    mouths: Vec<Mouth>,
    lives: Vec<Life>,
    /// Morph weights a frame writes, sorted by `(node, name)`.
    slots: Vec<(NodeIndex, Arc<str>)>,
    /// `(slot, feed)` pairs; a slot's weight is the sum of its feeds.
    feeds: Vec<(u32, Feed)>,
    /// Mouth channel values this frame, back to back per mouth.
    values: Vec<f32>,
    /// Bumped on every compile so frames rebuild their morph list.
    generation: u64,
}

/// Compiles so far, across evaluators: each compile takes a new number.
static GENERATION: AtomicU64 = AtomicU64::new(1);

impl Faces {
    pub fn compile(scene: &Scene, graph: &SceneGraph) -> Faces {
        let generation = GENERATION.fetch_add(1, Ordering::Relaxed);
        let mouths: Vec<Mouth> = scene
            .timeline
            .lipsync
            .values()
            .filter_map(|l| Mouth::compile(l, scene, graph))
            .collect();
        let lives: Vec<Life> = graph
            .ids
            .iter()
            .enumerate()
            .filter_map(|(i, id)| {
                let f = scene.nodes[id].face.as_ref()?;
                Some(Life::compile(i as NodeIndex, f, scene, graph))
            })
            .collect();
        let mut pairs: Vec<((NodeIndex, Arc<str>), Feed)> = Vec::new();
        let mut base = 0;
        for mouth in &mouths {
            for &node in &mouth.models {
                for (c, name) in mouth.names.iter().enumerate() {
                    pairs.push(((node, name.clone()), Feed::Mouth((base + c) as u32)));
                }
            }
            base += mouth.names.len();
        }
        for (l, life) in lives.iter().enumerate() {
            let l = l as u32;
            for &node in &life.models {
                for name in &life.blink_names {
                    pairs.push(((node, name.clone()), Feed::Blink { l }));
                }
                if life.eyes.as_ref().is_some_and(|e| e.shapes) {
                    for (k, name) in EYE_LOOK.iter().enumerate() {
                        let feed = Feed::Look { l, k: k as u8 };
                        pairs.push(((node, Arc::from(*name)), feed));
                    }
                }
            }
        }
        pairs.sort_by(|a, b| a.0.cmp(&b.0));
        let mut slots: Vec<(NodeIndex, Arc<str>)> = Vec::new();
        let mut feeds = Vec::with_capacity(pairs.len());
        for (key, feed) in pairs {
            if slots.last() != Some(&key) {
                slots.push(key);
            }
            feeds.push((slots.len() as u32 - 1, feed));
        }
        let values = vec![0.0; mouths.iter().map(|m| m.names.len()).sum()];
        Faces {
            mouths,
            lives,
            slots,
            feeds,
            values,
            generation,
        }
    }

    pub fn is_empty(&self) -> bool {
        self.mouths.is_empty() && self.lives.is_empty()
    }

    /// Local-space motion before the world is composed: jaw bones,
    /// breathing and eyelid bones. `t` is timeline time, `lt` the looped
    /// local time.
    pub fn apply_local(&mut self, t: f64, lt: f64, local: &mut [NodeAnim]) {
        let mut at = 0;
        for m in &self.mouths {
            for c in 0..m.names.len() {
                self.values[at + c] = m.sample(c, t);
            }
            if let (Some((node, turn)), Some(j)) = (m.jaw, m.jaw_open) {
                local[node as usize].rotation += turn * self.values[at + j];
            }
            at += m.names.len();
        }
        for life in &self.lives {
            if let Some(b) = &life.breathe {
                let k = Life::breath(b, lt);
                let a = &mut local[b.node as usize];
                a.rotation.x -= b.angle * k;
                a.position.y += b.lift * k;
            }
            if !life.lids.is_empty() {
                let k = life.blink(lt);
                for &n in &life.lids {
                    local[n as usize].rotation.x += life.lid_angle * k;
                }
            }
        }
    }

    /// World-space looks after IK: the head (and neck) turn toward their
    /// target within limits, then the eyes, with saccades on top.
    pub fn apply_world(&mut self, lt: f64, out: &mut FrameState) {
        for life in &mut self.lives {
            if let Some(h) = &life.head {
                let hw = out.world[h.node as usize];
                let r = rotation(&hw);
                // Aim the eyes, not the neck joint, so a target at eye
                // height doesn't tip the head back.
                let p = match life.eyes.as_ref().map(|e| &e.nodes[..]) {
                    Some(n) if !n.is_empty() => {
                        n.iter()
                            .map(|(i, _)| out.world[*i as usize].w_axis.truncate())
                            .sum::<Vec3>()
                            / n.len() as f32
                    }
                    _ => hw.w_axis.truncate(),
                };
                if let Some(yp) = h.look_at.at(out).and_then(|t| yaw_pitch(r, t - p)) {
                    let yp = [
                        soft_clamp(yp[0], h.range[0]) * h.influence,
                        soft_clamp(yp[1], h.range[1]) * h.influence,
                    ];
                    let q = gaze_turn(r, yp);
                    let mut rest = q;
                    if let Some((neck, sub)) = &h.neck {
                        let part = Quat::IDENTITY.slerp(q, h.share);
                        let pivot = out.world[*neck as usize].w_axis.truncate();
                        turn(&mut out.world, sub, pivot, part);
                        rest = Quat::IDENTITY.slerp(q, 1.0 - h.share);
                    }
                    let pivot = out.world[h.node as usize].w_axis.truncate();
                    turn(&mut out.world, &h.sub, pivot, rest);
                }
            }
            life.gaze = [[0.0; 2]; 2];
            let Some(e) = &life.eyes else {
                continue;
            };
            let off = Life::saccade(e, lt);
            let target = e.look_at.and_then(|l| l.at(out));
            let range = e.range;
            let aim = |r: Quat, p: Vec3| -> [f32; 2] {
                let yp = target.and_then(|t| yaw_pitch(r, t - p)).unwrap_or([0.0; 2]);
                [
                    soft_clamp(yp[0] + off[0], range[0]),
                    soft_clamp(yp[1] + off[1], range[1]),
                ]
            };
            if e.nodes.is_empty() {
                // Eyes that move by morph targets only: aim from the head.
                let from = life.head.as_ref().map_or(life.owner, |h| h.node);
                let m = out.world[from as usize];
                let g = aim(rotation(&m), m.w_axis.truncate());
                life.gaze = [g, g];
            } else {
                for (k, (node, sub)) in e.nodes.iter().enumerate() {
                    let m = out.world[*node as usize];
                    let r = rotation(&m);
                    let p = m.w_axis.truncate();
                    let g = aim(r, p);
                    turn(&mut out.world, sub, p, gaze_turn(r, g));
                    if k < 2 {
                        life.gaze[k] = g;
                    }
                }
                if e.nodes.len() == 1 {
                    life.gaze[1] = life.gaze[0];
                }
            }
            let [l, r] = life.gaze;
            let (ry, rp) = (range[0].max(1e-3), range[1].max(1e-3));
            life.look = [
                (l[0] / ry).clamp(0.0, 1.0),
                (-l[0] / ry).clamp(0.0, 1.0),
                (l[1] / rp).clamp(0.0, 1.0),
                (-l[1] / rp).clamp(0.0, 1.0),
                (-r[0] / ry).clamp(0.0, 1.0),
                (r[0] / ry).clamp(0.0, 1.0),
                (r[1] / rp).clamp(0.0, 1.0),
                (-r[1] / rp).clamp(0.0, 1.0),
            ];
        }
    }

    /// The world-space looks, then this frame's morph weights.
    pub fn finish(&mut self, lt: f64, out: &mut FrameState) {
        self.apply_world(lt, out);
        self.write_morphs(lt, out);
    }

    /// This frame's morph weights into `out.morphs`.
    pub fn write_morphs(&self, lt: f64, out: &mut FrameState) {
        if out.morph_generation != self.generation || out.morphs.len() != self.slots.len() {
            out.morphs.clear();
            out.morphs
                .extend(self.slots.iter().map(|(n, s)| (*n, s.clone(), 0.0)));
            out.morph_generation = self.generation;
        }
        for m in &mut out.morphs {
            m.2 = 0.0;
        }
        for &(slot, feed) in &self.feeds {
            let w = match feed {
                Feed::Mouth(v) => self.values[v as usize],
                Feed::Blink { l } => {
                    let life = &self.lives[l as usize];
                    let down = life.look[3].max(life.look[7]);
                    (life.blink(lt) + LID_FOLLOW * down).min(1.0)
                }
                Feed::Look { l, k } => self.lives[l as usize].look[k as usize],
            };
            out.morphs[slot as usize].2 += w;
        }
        for m in &mut out.morphs {
            m.2 = m.2.clamp(-1.0, 1.0);
        }
    }
}

impl FrameState {
    /// This frame's lipsync / `face` weight for a model node's morph target.
    pub fn morph(&self, node: NodeIndex, name: &str) -> Option<f32> {
        self.morphs
            .binary_search_by(|(n, s, _)| n.cmp(&node).then_with(|| (**s).cmp(name)))
            .ok()
            .map(|i| self.morphs[i].2)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Evaluator;

    fn scene(json: &str) -> Scene {
        serde_json::from_str(json).unwrap()
    }

    fn morph(out: &FrameState, node: &str, e: &Evaluator, name: &str) -> f32 {
        let i = e.graph().index_of(node).unwrap();
        out.morph(i, name).unwrap_or(0.0)
    }

    const SINGER: &str = r#"{
        "audio": [{"src": "line.wav", "start": 1}],
        "nodes": {
            "hero": {"mesh": {"geometry": {"model": {"src": "hero.glb"}}}},
            "jaw": {"parent": "hero"}
        },
        "timeline": {"duration": 6, "lipsync": {"sing": {"target": "hero", "audio": 0,
            "jaw": {"node": "jaw"},
            "visemes": [{"t": 0, "v": "X"}, {"t": 0.5, "v": "D"}, {"t": 2.5, "v": "A"},
                        {"t": 2.58, "v": "D"}, {"t": 3, "v": "X"}]}}}
    }"#;

    #[test]
    fn mouth_follows_the_clip_start_and_holds_sung_vowels() {
        let s = scene(SINGER);
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        e.evaluate_into(1.2, &mut out);
        assert!(
            morph(&out, "hero", &e, "jawOpen") < 0.01,
            "rest before the vowel"
        );
        e.evaluate_into(2.5, &mut out);
        let held = morph(&out, "hero", &e, "jawOpen");
        assert!((held - 0.75).abs() < 0.02, "held vowel stays open: {held}");
        // The jaw bone turns with it.
        let jaw = out.local[e.graph().index_of("jaw").unwrap() as usize]
            .rotation
            .x;
        assert!((jaw - 20.0 * held).abs() < 1e-3);
        e.evaluate_into(5.5, &mut out);
        assert!(morph(&out, "hero", &e, "jawOpen") < 0.01, "rest after");
    }

    #[test]
    fn short_closures_still_shut_the_lips() {
        let s = scene(SINGER);
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        // The 80 ms `A` at 2.5 s (timeline 3.5 s, lead 40 ms).
        let lowest = (0..12)
            .map(|k| {
                e.evaluate_into(3.46 + k as f64 * 0.01, &mut out);
                morph(&out, "hero", &e, "jawOpen")
            })
            .fold(1.0, f32::min);
        assert!(lowest < 0.2, "the jaw nearly closes for M/B/P: {lowest}");
        let press = (0..12)
            .map(|k| {
                e.evaluate_into(3.46 + k as f64 * 0.01, &mut out);
                morph(&out, "hero", &e, "mouthPressLeft")
            })
            .fold(0.0, f32::max);
        assert!(press > 0.4, "lips press: {press}");
    }

    #[test]
    fn quick_cues_blend_instead_of_chattering() {
        let s = scene(
            r#"{"audio": [{"src": "a.wav"}], "nodes": {"m": {"mesh": {"geometry": {"model": {"src": "m.glb"}}}}},
            "timeline": {"duration": 3, "lipsync": {"l": {"target": "m", "audio": 0,
              "visemes": [{"t": 0, "v": "D"}, {"t": 1, "v": "C"}, {"t": 1.03, "v": "D"}, {"t": 2, "v": "X"}]}}}}"#,
        );
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        let dip = (95..110)
            .map(|k| {
                e.evaluate_into(k as f64 * 0.01, &mut out);
                morph(&out, "m", &e, "jawOpen")
            })
            .fold(1.0, f32::min);
        assert!(dip > 0.6, "a 30 ms C barely dents a D: {dip}");
    }

    #[test]
    fn blinks_are_seeded_and_cued() {
        let s = scene(
            r#"{"nodes": {"hero": {"mesh": {"geometry": {"model": {"src": "h.glb"}}},
                "face": {"blink": {"every": 2, "at": [5]}}}}, "timeline": {"duration": 10}}"#,
        );
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        let mut shut = 0;
        let mut trace = Vec::new();
        for k in 0..1000 {
            e.evaluate_into(k as f64 * 0.01, &mut out);
            let w = morph(&out, "hero", &e, "eyeBlinkLeft");
            trace.push(w);
            if w > 0.99 {
                shut += 1;
            }
        }
        assert!(shut > 3, "blinks happen: {shut}");
        assert!(trace[508] > 0.99, "the cue at 5 s blinks");
        let mut e2 = Evaluator::new(&s);
        e2.evaluate_into(3.21, &mut out);
        assert_eq!(morph(&out, "hero", &e2, "eyeBlinkLeft"), trace[321]);
        let mut other = s.clone();
        other
            .nodes
            .get_mut("hero")
            .unwrap()
            .face
            .as_mut()
            .unwrap()
            .seed = Some(7);
        let mut e3 = Evaluator::new(&other);
        let differs = (0..1000).any(|k| {
            e3.evaluate_into(k as f64 * 0.01, &mut out);
            (morph(&out, "hero", &e3, "eyeBlinkLeft") - trace[k]).abs() > 0.5
        });
        assert!(differs, "another seed blinks at other times");
    }

    #[test]
    fn head_and_eyes_look_within_limits() {
        let s = scene(
            r#"{"nodes": {
                "neck": {"transform": {"position": [0, 1.5, 0]}},
                "head": {"parent": "neck", "transform": {"position": [0, 0.2, 0]},
                    "face": {"head": {"node": "head", "look_at": "fly", "neck": "neck", "range": [40, 20]},
                             "eyes": {"nodes": ["eye"], "look_at": "fly", "saccade": {"size": 0}}}},
                "eye": {"parent": "head", "transform": {"position": [0.03, 0.25, 0.1]}},
                "fly": {"transform": {"position": [5, 1.95, 5]}}
            }, "timeline": {"duration": 2}}"#,
        );
        let mut e = Evaluator::new(&s);
        let out = e.evaluate(0.5);
        let head = e.graph().index_of("head").unwrap() as usize;
        let fwd = out.world[head].transform_vector3(Vec3::Z);
        let yaw = fwd.x.atan2(fwd.z).to_degrees();
        // 45 degrees away, eased into a 40 degree range.
        assert!(yaw > 25.0 && yaw < 40.0, "head yaw {yaw}");
        // The fly is at eye height, above the head's pivot: the head stays level.
        assert!(fwd.y.abs() < 0.01, "head pitch {}", fwd.y);
        let eye = e.graph().index_of("eye").unwrap() as usize;
        let p = out.world[eye].w_axis.truncate();
        let look = out.world[eye].transform_vector3(Vec3::Z).normalize();
        let want = (Vec3::new(5.0, 1.95, 5.0) - p).normalize();
        assert!(
            look.dot(want) > 0.999,
            "the eye finds what the head can't: {look} {want}"
        );
        // The neck took part of the turn.
        let neck = e.graph().index_of("neck").unwrap() as usize;
        let nf = out.world[neck].transform_vector3(Vec3::Z);
        let neck_yaw = nf.x.atan2(nf.z).to_degrees();
        assert!(neck_yaw > 5.0 && neck_yaw < yaw, "neck yaw {neck_yaw}");
    }

    #[test]
    fn breathing_lifts_and_loops_seamlessly() {
        let s = scene(
            r#"{"nodes": {"chest": {"face": {"breathe": {"lift": 0.02, "rate": 13}}}},
                "timeline": {"duration": 7, "loop": "loop"}}"#,
        );
        let mut e = Evaluator::new(&s);
        let y = |e: &mut Evaluator, t: f64| e.evaluate(t).local[0].position.y;
        let top = (0..700)
            .map(|k| y(&mut e, k as f64 * 0.01))
            .fold(0.0, f32::max);
        assert!((top - 0.02).abs() < 1e-3, "rises by lift: {top}");
        assert!(
            (y(&mut e, 0.0) - y(&mut e, 6.9999)).abs() < 1e-3,
            "loops cleanly"
        );
    }
}
