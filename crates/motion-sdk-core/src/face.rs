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
    /// A standard normal sample (Box-Muller).
    fn normal(&mut self) -> f32 {
        let u = self.next().max(1e-6);
        let v = self.next();
        (-2.0 * u.ln()).sqrt() * (std::f32::consts::TAU * v).cos()
    }

    /// A log-normal sample with mean `mean` and log-spread `sigma`.
    fn log_normal(&mut self, mean: f32, sigma: f32) -> f32 {
        mean * (sigma * self.normal() - 0.5 * sigma * sigma).exp()
    }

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

/// How strongly a viseme holds the lips against its neighbours. Dominance
/// functions after Cohen and Massaro (1993), "Modeling coarticulation in
/// synthetic visual speech", in Models and Techniques in Computer
/// Animation, pp. 139-156: closures and labiodentals barely give way, so
/// lips still meet for M/B/P and touch the teeth for F/V, while teeth-apart
/// consonants and rest yield to the vowels around them.
fn dominance(v: Viseme) -> f32 {
    match v {
        Viseme::A => 1.0,
        Viseme::G => 0.9,
        Viseme::F => 0.8,
        Viseme::E => 0.6,
        Viseme::D => 0.5,
        Viseme::C => 0.45,
        Viseme::X => 0.4,
        Viseme::H => 0.35,
        Viseme::B => 0.3,
    }
}

/// How much a viseme crowds out the others as it comes near: the lips must
/// meet for M/B/P and touch the teeth for F/V however short the sound.
fn crowd(v: Viseme) -> f32 {
    match v {
        Viseme::A => 0.9,
        Viseme::G => 0.75,
        _ => 0.0,
    }
}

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
    fn crossfade(&self, l: &LipSync, only: Option<usize>, curves: &mut [f32]) {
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
            if only.is_some_and(|o| o != c) {
                continue;
            }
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

    /// Every cue pulls the lips toward its target with a dominance that is
    /// full over its own stretch and falls off as `exp(-d)` before it (in
    /// units of its attack) and after it (of its release); the lips are the
    /// dominance-weighted mean (Cohen and Massaro 1993). Rounding cues with
    /// a long attack therefore round the consonants before them, and lips
    /// shut early for a closure. The jaw follows each sound more closely,
    /// as [`Bake::crossfade`] mixes it, because long dominance tails would
    /// smear it across the loudness of the syllables (JALI, Edwards et al.
    /// 2016, drives the jaw apart from the lips); closures and F/V still
    /// pull it to their own opening as the lips get there.
    fn dominate(&self, l: &LipSync, jaw_open: Option<usize>, curves: &mut [f32]) {
        let (cues, len, n) = (self.cues, self.len, self.n);
        if jaw_open.is_some() {
            self.crossfade(l, jaw_open, curves);
        }
        let ends: Vec<f64> = (0..cues.len())
            .map(|k| cues.get(k + 1).map_or(f64::INFINITY, |c| c.at))
            .collect();
        let reach = |w: f32| (6.0 * w) as f64;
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
            (width > 1e-4).then_some(gap as f32 / (width * slow))
        };
        let mut num = vec![0.0f32; n];
        let mut lo = 0;
        for i in 0..len {
            let s = self.time(i);
            while lo < cues.len() && ends[lo] + post < s {
                lo += 1;
            }
            let mut hi = lo;
            // Lips about to close (or touch the teeth) crowd out the other
            // shapes, so they get there.
            let (mut seal, mut sealer) = (0.0f32, 0);
            while hi < cues.len() && cues[hi].at - pre <= s {
                let c = crowd(cues[hi].v);
                if c > 0.0 {
                    if let Some(x) = outside(hi, s, 0.5) {
                        let v = c * (-x * x).exp();
                        if v > seal {
                            (seal, sealer) = (v, hi);
                        }
                    }
                }
                hi += 1;
            }
            num.fill(0.0);
            let mut den = 0.0f32;
            for k in lo..hi {
                let give = if crowd(cues[k].v) > 0.0 {
                    1.0
                } else {
                    1.0 - seal
                };
                let row = &self.targets[k * n..(k + 1) * n];
                if let Some(x) = outside(k, s, 1.0) {
                    let d = dominance(cues[k].v) * (-x).exp() * give;
                    den += d;
                    for (c, t) in row.iter().enumerate() {
                        num[c] += d * t;
                    }
                }
            }
            for c in 0..n {
                let at = c * len + i;
                curves[at] = if Some(c) == jaw_open {
                    let to = self.targets[sealer * n + c] * l.strength;
                    (curves[at] * (1.0 - seal) + to * seal).clamp(-1.0, 1.0)
                } else if den > 1e-6 {
                    (num[c] / den * l.strength).clamp(-1.0, 1.0)
                } else {
                    0.0
                };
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
        let pad = (l.blend + max_lead + 6.0 * tail) as f64 + 0.1;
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
            motion_sdk_spec::Coarticulation::Blend => bake.crossfade(l, None, &mut curves),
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
    /// `(time, seconds)` per blink, sorted by time.
    blinks: Vec<(f64, f32)>,
    blink_names: Vec<Arc<str>>,
    lids: Vec<NodeIndex>,
    lid_angle: f32,
    eyes: Option<Eyes>,
    head: Option<Head>,
    breathe: Option<Breathe>,
    talk: Option<Talk>,
    /// `face.correctives`: target, the shapes multiplied, weight.
    correctives: Vec<(Arc<str>, Vec<Arc<str>>, f32)>,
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
    /// Looking away from the listener and back: `(time, yaw, pitch)`.
    averts: Vec<(f64, f32, f32)>,
    shapes: bool,
}

/// What the voice of the lipsync tracks on a node does, in timeline time.
#[derive(Debug, Clone, Default)]
struct Voice {
    /// `(start, end)` of each run of speech between pauses.
    phrases: Vec<(f64, f64)>,
    /// `(time, stress, pitch rise)`.
    accents: Vec<(f64, f32, f32)>,
}

/// Pauses shorter than this stay inside a phrase.
const PHRASE_GAP: f64 = 0.3;

impl Voice {
    /// The voice of every lipsync track on `owner`, above it or under it.
    fn of(scene: &Scene, graph: &SceneGraph, owner: NodeIndex) -> Voice {
        let under = |a: NodeIndex, b: NodeIndex| {
            let mut c = Some(a);
            while let Some(k) = c {
                if k == b {
                    return true;
                }
                c = graph.parents[k as usize];
            }
            false
        };
        let mut v = Voice::default();
        let tracks = scene.timeline.lipsync.values().filter(|l| {
            graph
                .index_of(&l.target)
                .is_some_and(|t| under(owner, t) || under(t, owner))
        });
        for l in tracks {
            let Some((_, clip)) = l.audio.resolve(&scene.audio) else {
                continue;
            };
            let (start, length) = clip.span(scene.timeline.beats.as_ref());
            let origin = start - clip.offset;
            let end = length.map_or(f64::INFINITY, |d| clip.offset + d);
            let mut cues: Vec<&motion_sdk_spec::Cue> = l
                .visemes
                .iter()
                .filter(|c| c.t.is_finite() && c.t < end)
                .collect();
            cues.sort_by(|a, b| a.t.total_cmp(&b.t));
            let before = v.phrases.len();
            let mut open: Option<(f64, f64)> = None;
            for (k, c) in cues.iter().enumerate() {
                if c.v == Viseme::X {
                    continue;
                }
                let next = cues.get(k + 1).map_or((c.t + 0.3).min(end), |n| n.t);
                match &mut open {
                    Some(p) if c.t - p.1 < PHRASE_GAP => p.1 = next,
                    _ => {
                        v.phrases.extend(open.take());
                        open = Some((c.t, next));
                    }
                }
            }
            v.phrases.extend(open);
            for p in &mut v.phrases[before..] {
                p.0 += origin;
                p.1 += origin;
            }
            if l.accents.is_empty() {
                // No stress marks: open vowels stand in for stressed ones.
                let mut last = f64::MIN;
                for c in &cues {
                    let open = matches!(c.v, Viseme::C | Viseme::D | Viseme::E | Viseme::F);
                    if open && c.w >= 0.7 && c.t - last >= 0.35 {
                        v.accents.push((origin + c.t, 0.6 * c.w, 0.0));
                        last = c.t;
                    }
                }
            } else {
                v.accents.extend(
                    l.accents
                        .iter()
                        .filter(|a| a.t.is_finite() && a.t < end)
                        .map(|a| (origin + a.t, a.w.clamp(0.0, 1.0), a.rise.clamp(0.0, 1.0))),
                );
            }
        }
        v.phrases.sort_by(|a, b| a.0.total_cmp(&b.0));
        v.accents.sort_by(|a, b| a.0.total_cmp(&b.0));
        v
    }
}

/// Speech-driven head and brows (`face.speech`).
#[derive(Debug, Clone)]
struct Talk {
    /// `(time, nod degrees, brow lift, side, cheek raise)`, sorted by time.
    beats: Vec<(f64, f32, f32, f32, f32)>,
    /// Per axis (yaw, pitch, roll): two `(Hz, phase, degrees)` waves.
    drift: [[(f32, f32, f32); 2]; 3],
    /// The head's share of looking away: `(time, yaw, pitch)`.
    averts: Vec<(f64, f32, f32)>,
    nod: f32,
    brow_names: Vec<Arc<str>>,
    cheek_names: Vec<Arc<str>>,
}

/// How a nod moves around its stressed syllable, 0..1: the head starts
/// down just before the vowel and comes back up over the next ~0.4 s.
fn nod_shape(tau: f32) -> f32 {
    if tau < -0.1 {
        0.0
    } else if tau < 0.08 {
        smooth((tau + 0.1) / 0.18)
    } else {
        1.0 - smooth((tau - 0.08) / 0.42)
    }
}

/// Brows rise into a pitch rise and settle more slowly.
fn brow_shape(tau: f32) -> f32 {
    if tau < -0.15 {
        0.0
    } else if tau < 0.0 {
        smooth((tau + 0.15) / 0.15)
    } else if tau < 0.3 {
        1.0
    } else {
        1.0 - smooth((tau - 0.3) / 0.6)
    }
}

/// Seconds a saccade of `deg` degrees takes: the main sequence, about
/// 2.2 ms per degree plus 21 ms (Bahill, Clark and Stark 1975, "The main
/// sequence, a tool for studying human eye movements", Mathematical
/// Biosciences 24:191-204).
fn saccade_time(deg: f32) -> f64 {
    (0.021 + 0.0022 * deg.abs()) as f64
}

/// The offset a `(time, yaw, pitch)` schedule holds at `t`, moving from
/// the previous entry over `ease(jump)` seconds.
fn hop(list: &[(f64, f32, f32)], t: f64, ease: impl Fn(f32) -> f64) -> [f32; 2] {
    let k = list.partition_point(|s| s.0 <= t);
    let Some(&(at, y, p)) = k.checked_sub(1).map(|i| &list[i]) else {
        return [0.0; 2];
    };
    let (py, pp) = k
        .checked_sub(2)
        .map_or((0.0, 0.0), |i| (list[i].1, list[i].2));
    let d = ease((y - py).hypot(p - pp)).max(1e-3);
    let m = smooth(((t - at) / d) as f32);
    [py + (y - py) * m, pp + (p - pp) * m]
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
        let voice = match &f.speech {
            Some(_) => Voice::of(scene, graph, owner),
            None => Voice::default(),
        };
        // Looking away as a phrase starts and back to the listener before
        // it ends: speakers avert their gaze at the start of long
        // utterances and look back toward their end (Kendon 1967, "Some
        // functions of gaze-direction in social interaction", Acta
        // Psychologica 26:22-63).
        let mut averts: Vec<(f64, f32, f32)> = Vec::new();
        if let (Some(sp), Some(_)) = (&f.speech, &f.eyes) {
            let mut rng = Rng(seed ^ 0xa7e7);
            let side = if rng.next() < 0.5 { -1.0 } else { 1.0 };
            for &(a, b) in &voice.phrases {
                let at = a - 0.12;
                if b - a < 0.5 || sp.look_away <= 0.0 || rng.next() > 0.7 {
                    continue;
                }
                if averts.last().is_some_and(|l| at < l.0 + 0.3) {
                    continue;
                }
                let s = if rng.next() < 0.7 { side } else { -side };
                let yaw = s * sp.look_away * (0.6 + 0.6 * rng.next());
                let pitch = -sp.look_away * (0.1 + 0.4 * rng.next());
                let back = (a + (0.4 * (b - a)).clamp(0.6, 2.0)).min(b - 0.2);
                averts.push((at, yaw, pitch));
                averts.push((back.max(at + 0.4), 0.0, 0.0));
            }
        }
        let mut blinks: Vec<(f64, f32)> = Vec::new();
        let mut blink_names = Vec::new();
        let mut lids = Vec::new();
        let mut lid_angle = 0.0;
        if let Some(b) = &f.blink {
            let mean = b.duration.max(0.05);
            let mut rng = Rng(seed ^ 0xb1ed);
            // Blink lengths spread around the mean, mostly within 100-400 ms
            // for spontaneous blinks (Caffier, Erdmann and Ullsperger 2003,
            // "Experimental evaluation of eye-blink parameters as a
            // drowsiness measure", Eur J Appl Physiol 89:319-325).
            let len = |rng: &mut Rng| {
                rng.log_normal(mean, 0.45 * b.jitter)
                    .clamp(0.5 * mean, 2.2 * mean)
                    .max(0.05)
            };
            // A looping timeline never blinks across its seam.
            let last = if looped {
                span - 2.2 * mean as f64
            } else {
                span
            };
            // Blinks that come with speech: with a gaze shift (Evinger et
            // al. 1994, "Not looking while leaping: the linkage of blinking
            // and saccadic gaze shifts", Exp Brain Res 100:337-344) and at
            // the ends of phrases.
            let mut cued: Vec<f64> = Vec::new();
            if f.speech.is_some() {
                let mut rng = Rng(seed ^ 0x5be7);
                for a in averts.iter().filter(|a| a.1 != 0.0) {
                    if rng.next() < 0.6 {
                        cued.push(a.0 + 0.01);
                    }
                }
                for p in &voice.phrases {
                    if rng.next() < 0.5 {
                        cued.push(p.1 + 0.05 + 0.15 * rng.next() as f64);
                    }
                }
                cued.retain(|t| *t >= 0.0 && *t < last);
                cued.sort_by(f64::total_cmp);
                cued.dedup_by(|a, b| *a - *b < 0.5);
            }
            if b.every > 0.0 {
                // Spontaneous blinks come about 17 a minute at rest and 26
                // in conversation (Bentivoglio et al. 1997, "Analysis of
                // blink rate patterns in normal subjects", Movement
                // Disorders 12(6):1028-1034), at irregular, right-skewed
                // intervals, modelled here as log-normal around `every`.
                let every = b.every;
                let sigma = 0.8 * b.jitter;
                let mut t = rng.next() as f64 * every as f64;
                while t < last && blinks.len() < 100_000 {
                    let near = cued.partition_point(|c| *c < t - 0.6);
                    if cued.get(near).is_none_or(|c| *c > t + 0.6) {
                        let d = len(&mut rng);
                        blinks.push((t, d));
                        if rng.next() < 0.12 {
                            blinks.push((t + d as f64 * 1.3, len(&mut rng)));
                        }
                    }
                    t += rng.log_normal(every, sigma).max(0.25 * every) as f64;
                }
            }
            for t in cued {
                blinks.push((t, len(&mut rng)));
            }
            for t in b.at.iter().filter(|t| t.is_finite()) {
                blinks.push((*t, mean));
            }
            blinks.sort_by(|a, b| a.0.total_cmp(&b.0));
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
                averts: averts.clone(),
                shapes: e.shapes,
            }
        });
        let talk = f.speech.as_ref().map(|sp| {
            let mut rng = Rng(seed ^ 0x7a1c);
            let beats = voice
                .accents
                .iter()
                .map(|&(t, w, rise)| {
                    let side = 2.0 * rng.next() - 1.0;
                    // Brows mark the most prominent words a little even
                    // on flat pitch (Granström and House 2005).
                    let lift = rise.max(if w >= 0.8 { 0.3 * w } else { 0.0 });
                    (t, sp.nod * w, sp.brows * lift, side, sp.cheeks * w)
                })
                .collect();
            // Slow drift: two waves per axis, whole cycles per loop when
            // the timeline loops.
            let wave = |rng: &mut Rng, lo: f32, hi: f32, amp: f32| {
                let mut hz = lo + (hi - lo) * rng.next();
                if looped {
                    hz = ((hz as f64 * span).round().max(1.0) / span) as f32;
                }
                (hz, rng.next() * std::f32::consts::TAU, amp)
            };
            let mut drift = [[(0.0, 0.0, 0.0); 2]; 3];
            for (axis, scale) in [1.0, 0.7, 0.5].into_iter().enumerate() {
                let a = sp.drift * scale;
                drift[axis] = [
                    wave(&mut rng, 0.05, 0.12, 0.65 * a),
                    wave(&mut rng, 0.15, 0.3, 0.35 * a),
                ];
            }
            Talk {
                beats,
                drift,
                // Large gaze shifts recruit the head too (Freedman and
                // Sparks 1997, "Eye-head coordination during head-
                // unrestrained gaze shifts in rhesus monkeys", J
                // Neurophysiol 77:2328-2348).
                averts: averts.iter().map(|a| (a.0, 0.3 * a.1, 0.3 * a.2)).collect(),
                nod: sp.nod,
                brow_names: sp
                    .brow_shapes
                    .iter()
                    .map(|s| Arc::from(s.as_str()))
                    .collect(),
                cheek_names: sp
                    .cheek_shapes
                    .iter()
                    .map(|s| Arc::from(s.as_str()))
                    .collect(),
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
            blink_names,
            lids,
            lid_angle,
            eyes,
            head,
            breathe,
            talk,
            correctives: f
                .correctives
                .iter()
                .filter(|c| !c.from.is_empty())
                .map(|c| {
                    let from = c.from.iter().map(|n| Arc::from(n.as_str())).collect();
                    (Arc::from(c.target.as_str()), from, c.weight)
                })
                .collect(),
            gaze: [[0.0; 2]; 2],
            look: [0.0; 8],
        }
    }

    /// Eyelid closure at timeline time `t`, 0 open to 1 shut.
    fn blink(&self, t: f64) -> f32 {
        let k = self.blinks.partition_point(|b| b.0 <= t);
        self.blinks[k.saturating_sub(3)..k]
            .iter()
            .map(|&(b, d)| {
                let s = ((t - b) / d as f64) as f32;
                // Shut fast, hold a beat, open slower (Evinger, Manning and
                // Sibony 1991, "Eyelid movements: mechanisms and normal
                // data", IOVS 32:387-400).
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

    /// Head offset `[yaw, pitch, roll]` degrees from speech at `t`.
    fn talk_head(k: &Talk, t: f64) -> [f32; 3] {
        let mut o = [0.0f32; 3];
        for (axis, waves) in k.drift.iter().enumerate() {
            for &(hz, ph, amp) in waves {
                o[axis] += amp * (std::f32::consts::TAU * hz * t as f32 + ph).sin();
            }
        }
        let lo = k.beats.partition_point(|b| b.0 < t - 0.5);
        let mut nod = 0.0;
        for &(at, deg, _, side, _) in &k.beats[lo..] {
            if at > t + 0.1 {
                break;
            }
            let g = deg * nod_shape((t - at) as f32);
            nod += g;
            o[0] += 0.15 * side * g;
            o[2] += 0.3 * side * g;
        }
        // A nod tips the head down; a run of them doesn't stack up.
        o[1] -= soft_clamp(nod, 1.5 * k.nod.max(1e-3));
        let a = hop(&k.averts, t, |_| 0.3);
        o[0] += a[0];
        o[1] += a[1];
        o
    }

    /// Brow lift from pitch rises at `t`, 0..1.
    fn brow(k: &Talk, t: f64) -> f32 {
        let lo = k.beats.partition_point(|b| b.0 < t - 0.9);
        let mut w = 0.0f32;
        for &(at, _, lift, _, _) in &k.beats[lo..] {
            if at > t + 0.15 {
                break;
            }
            w = w.max(lift * brow_shape((t - at) as f32));
        }
        w.min(1.0)
    }

    /// Cheek raise from stress at `t`, 0..1.
    fn cheek(k: &Talk, t: f64) -> f32 {
        let lo = k.beats.partition_point(|b| b.0 < t - 0.5);
        let mut w = 0.0f32;
        for &(at, _, _, _, raise) in &k.beats[lo..] {
            if at > t + 0.1 {
                break;
            }
            w = w.max(raise * nod_shape((t - at) as f32));
        }
        w.min(1.0)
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

    /// Gaze offset `[yaw, pitch]` at timeline time `t`: looking away
    /// plus saccades.
    fn saccade(e: &Eyes, t: f64) -> [f32; 2] {
        let a = hop(&e.averts, t, saccade_time);
        let s = hop(&e.saccades, t, saccade_time);
        [a[0] + s[0], a[1] + s[1]]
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
    Brow {
        l: u32,
    },
    Cheek {
        l: u32,
    },
    /// A corrective's target: nothing of its own, the slot exists so
    /// [`Faces::correctives`] can add to it.
    Corrective,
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
    /// `(target slot, source slots, weight)`, applied in order after the
    /// feeds, so a corrective may build on an earlier one.
    correctives: Vec<(u32, Vec<u32>, f32)>,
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
                for name in life.talk.iter().flat_map(|k| &k.brow_names) {
                    pairs.push(((node, name.clone()), Feed::Brow { l }));
                }
                for name in life.talk.iter().flat_map(|k| &k.cheek_names) {
                    pairs.push(((node, name.clone()), Feed::Cheek { l }));
                }
                if life.eyes.as_ref().is_some_and(|e| e.shapes) {
                    for (k, name) in EYE_LOOK.iter().enumerate() {
                        let feed = Feed::Look { l, k: k as u8 };
                        pairs.push(((node, Arc::from(*name)), feed));
                    }
                }
                for (target, _, _) in &life.correctives {
                    pairs.push(((node, target.clone()), Feed::Corrective));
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
        let slot_of = |node: NodeIndex, name: &Arc<str>| {
            slots
                .binary_search_by(|(n, s)| n.cmp(&node).then_with(|| (**s).cmp(&**name)))
                .ok()
                .map(|i| i as u32)
        };
        let mut correctives = Vec::new();
        for life in &lives {
            for &node in &life.models {
                for (target, from, w) in &life.correctives {
                    // A source nothing drives is always 0, and so is the product.
                    let src: Option<Vec<u32>> = from.iter().map(|n| slot_of(node, n)).collect();
                    if let (Some(t), Some(src)) = (slot_of(node, target), src) {
                        correctives.push((t, src, *w));
                    }
                }
            }
        }
        let values = vec![0.0; mouths.iter().map(|m| m.names.len()).sum()];
        Faces {
            mouths,
            lives,
            slots,
            feeds,
            correctives,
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
                let look = h.look_at.at(out).and_then(|t| yaw_pitch(r, t - p));
                if look.is_some() || life.talk.is_some() {
                    let yp = look.unwrap_or([0.0; 2]);
                    let mut yp = [
                        soft_clamp(yp[0], h.range[0]) * h.influence,
                        soft_clamp(yp[1], h.range[1]) * h.influence,
                    ];
                    let mut q = Quat::IDENTITY;
                    if let Some(k) = &life.talk {
                        let o = Life::talk_head(k, lt);
                        yp[0] += o[0];
                        yp[1] += o[1];
                        q = (r * Quat::from_rotation_z(o[2].to_radians()) * r.inverse())
                            .normalize();
                    }
                    let q = (gaze_turn(r, yp) * q).normalize();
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
                // Saccades go on top of the eased look, so a gaze near the
                // limit still jumps instead of being flattened by it.
                [
                    (soft_clamp(yp[0], range[0]) + off[0]).clamp(-1.25 * range[0], 1.25 * range[0]),
                    (soft_clamp(yp[1], range[1]) + off[1]).clamp(-1.25 * range[1], 1.25 * range[1]),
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
                Feed::Brow { l } => self.lives[l as usize]
                    .talk
                    .as_ref()
                    .map_or(0.0, |k| Life::brow(k, lt)),
                Feed::Cheek { l } => self.lives[l as usize]
                    .talk
                    .as_ref()
                    .map_or(0.0, |k| Life::cheek(k, lt)),
                Feed::Corrective => 0.0,
            };
            out.morphs[slot as usize].2 += w;
        }
        for (target, from, w) in &self.correctives {
            let p: f32 = from
                .iter()
                .map(|&s| out.morphs[s as usize].2.clamp(0.0, 1.0))
                .product();
            out.morphs[*target as usize].2 += w * p;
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
    fn correctives_follow_the_product_of_their_shapes() {
        let mut s = scene(SINGER);
        s.nodes.get_mut("hero").unwrap().face = Some(
            serde_json::from_value(serde_json::json!({"correctives": [
                {"target": "cheekPuff", "from": ["jawOpen"], "weight": 0.5},
                {"target": "mouthDimpleLeft", "from": ["cheekPuff", "jawOpen"]},
                {"target": "noseSneerLeft", "from": ["jawOpen", "notDriven"]}
            ]}))
            .unwrap(),
        );
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        e.evaluate_into(1.2, &mut out);
        assert!(morph(&out, "hero", &e, "cheekPuff") < 0.01, "rest");
        e.evaluate_into(2.5, &mut out);
        let jaw = morph(&out, "hero", &e, "jawOpen");
        assert!(jaw > 0.5, "{jaw}");
        let puff = morph(&out, "hero", &e, "cheekPuff");
        assert!((puff - 0.5 * jaw).abs() < 1e-4, "{puff} vs {jaw}");
        // A later corrective reads the earlier one's result.
        let dimple = morph(&out, "hero", &e, "mouthDimpleLeft");
        assert!((dimple - puff * jaw).abs() < 1e-4, "{dimple}");
        // A shape nothing drives makes the product 0.
        assert_eq!(morph(&out, "hero", &e, "noseSneerLeft"), 0.0);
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

    const TALKER: &str = r#"{
        "audio": [{"src": "line.wav"}],
        "nodes": {
            "hero": {"mesh": {"geometry": {"model": {"src": "hero.glb"}}},
                "face": {"blink": {"every": 2}, "speech": {"nod": 8, "drift": 0},
                    "head": {"node": "head", "look_at": "fly"},
                    "eyes": {"nodes": [], "look_at": "fly", "saccade": {"size": 0}}}},
            "head": {"parent": "hero", "transform": {"position": [0, 1.6, 0]}},
            "fly": {"transform": {"position": [0, 1.6, 5]}}
        },
        "timeline": {"duration": 6, "lipsync": {"talk": {"target": "hero", "audio": 0,
            "coarticulation": "dominance",
            "visemes": [{"t": 0, "v": "X"}, {"t": 0.5, "v": "B"}, {"t": 0.62, "v": "F", "attack": 0.15},
                        {"t": 0.9, "v": "A", "jaw": 0}, {"t": 1.0, "v": "D", "jaw": 0.4},
                        {"t": 1.3, "v": "C", "w": 0.6}, {"t": 2.6, "v": "X"},
                        {"t": 3.4, "v": "D"}, {"t": 4.4, "v": "X"}],
            "accents": [{"t": 1.0, "w": 1, "rise": 1}]}}}
    }"#;

    #[test]
    fn dominance_rounds_ahead_and_still_seals() {
        let s = scene(TALKER);
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        // Mid-way through the B before a rounded F, the lips already round.
        e.evaluate_into(0.56, &mut out);
        let pucker = morph(&out, "hero", &e, "mouthPucker");
        assert!(pucker > 0.3, "look-ahead rounding: {pucker}");
        // The closure seals and shuts the jaw.
        let press = (0..10)
            .map(|k| {
                e.evaluate_into(0.88 + k as f64 * 0.01, &mut out);
                morph(&out, "hero", &e, "mouthPressLeft")
            })
            .fold(0.0, f32::max);
        assert!(press > 0.4, "lips press: {press}");
        e.evaluate_into(0.95, &mut out);
        assert!(morph(&out, "hero", &e, "jawOpen") < 0.1);
        // The jaw follows the cue's own jaw, apart from the lips.
        e.evaluate_into(1.2, &mut out);
        let jaw = morph(&out, "hero", &e, "jawOpen");
        assert!((0.3..0.45).contains(&jaw), "cue jaw: {jaw}");
        let mut blend = s.clone();
        blend
            .timeline
            .lipsync
            .get_mut("talk")
            .unwrap()
            .coarticulation = motion_sdk_spec::Coarticulation::Blend;
        let mut b = Evaluator::new(&blend);
        b.evaluate_into(0.56, &mut out);
        assert!(morph(&out, "hero", &b, "mouthPucker") < pucker);
    }

    fn head_pitch(e: &mut Evaluator, out: &mut FrameState, t: f64) -> f32 {
        e.evaluate_into(t, out);
        let head = e.graph().index_of("head").unwrap() as usize;
        let f = out.world[head].transform_vector3(Vec3::Z);
        f.y.atan2(f.x.hypot(f.z)).to_degrees()
    }

    #[test]
    fn speech_nods_lifts_brows_and_looks_away() {
        let s = scene(TALKER);
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        let low = (90..130)
            .map(|k| head_pitch(&mut e, &mut out, k as f64 * 0.01))
            .fold(0.0, f32::min);
        assert!(low < -4.0 && low > -12.0, "nods down on the accent: {low}");
        let late = head_pitch(&mut e, &mut out, 5.5);
        assert!(late.abs() < 0.5, "comes back up: {late}");
        e.evaluate_into(1.1, &mut out);
        let brow = morph(&out, "hero", &e, "browInnerUp");
        assert!(brow > 0.3, "brows lift on the rise: {brow}");
        e.evaluate_into(5.5, &mut out);
        assert!(morph(&out, "hero", &e, "browInnerUp") < 0.01);
        e.evaluate_into(1.08, &mut out);
        let cheek = morph(&out, "hero", &e, "cheekSquintLeft");
        assert!(
            cheek > 0.1 && cheek <= 0.15,
            "cheeks rise on stress: {cheek}"
        );
        // Deterministic.
        let mut again = Evaluator::new(&s);
        assert_eq!(head_pitch(&mut again, &mut out, 1.05), {
            let mut e = Evaluator::new(&s);
            head_pitch(&mut e, &mut out, 1.05)
        });
        // Some seed looks away at a phrase start and back before its end.
        let averts = (0..8u64).any(|seed| {
            let mut s = s.clone();
            s.nodes.get_mut("hero").unwrap().face.as_mut().unwrap().seed = Some(seed);
            let mut e = Evaluator::new(&s);
            let side = |e: &mut Evaluator, out: &mut FrameState, t| {
                e.evaluate_into(t, out);
                morph(out, "hero", e, "eyeLookOutLeft") + morph(out, "hero", e, "eyeLookInLeft")
            };
            side(&mut e, &mut out, 0.6) > 0.2 && side(&mut e, &mut out, 2.55) < 0.05
        });
        assert!(averts, "eyes look away as a phrase starts");
    }

    #[test]
    fn blinks_vary_in_length() {
        let s = scene(
            r#"{"nodes": {"hero": {"mesh": {"geometry": {"model": {"src": "h.glb"}}},
                "face": {"blink": {"every": 1.5}}}}, "timeline": {"duration": 60}}"#,
        );
        let mut e = Evaluator::new(&s);
        let mut out = FrameState::default();
        let (mut lens, mut run) = (Vec::new(), 0);
        for k in 0..60_000 {
            e.evaluate_into(k as f64 * 0.001, &mut out);
            if morph(&out, "hero", &e, "eyeBlinkLeft") > 0.05 {
                run += 1;
            } else if run > 0 {
                lens.push(run as f32);
                run = 0;
            }
        }
        let mean = lens.iter().sum::<f32>() / lens.len() as f32;
        let sd = (lens.iter().map(|l| (l - mean).powi(2)).sum::<f32>() / lens.len() as f32).sqrt();
        assert!(lens.len() > 25, "{} blinks", lens.len());
        assert!(sd > 15.0, "lengths vary: mean {mean} ms, sd {sd} ms");
    }

    #[test]
    fn saccades_survive_the_eye_range_limit() {
        let eyes = |size: f32| {
            scene(&format!(
                r#"{{"nodes": {{
                "hero": {{"mesh": {{"geometry": {{"model": {{"src": "h.glb"}}}}}},
                    "face": {{"eyes": {{"nodes": [], "look_at": "fly", "range": [20, 15],
                        "saccade": {{"size": {size}, "every": 0.3}}}}}}}},
                "fly": {{"transform": {{"position": [5, 0, 5]}}}}
            }}, "timeline": {{"duration": 4}}}}"#
            ))
        };
        let spread = |s: &Scene| {
            let mut e = Evaluator::new(s);
            let mut out = FrameState::default();
            let v: Vec<f32> = (0..400)
                .map(|k| {
                    e.evaluate_into(k as f64 * 0.01, &mut out);
                    morph(&out, "hero", &e, "eyeLookOutLeft")
                        - morph(&out, "hero", &e, "eyeLookInLeft")
                })
                .collect();
            let lo = v.iter().cloned().fold(f32::MAX, f32::min);
            let hi = v.iter().cloned().fold(f32::MIN, f32::max);
            hi - lo
        };
        // Looking 45 degrees off to the side, past the 20 degree range: the
        // eye still jumps by most of a 4 degree saccade.
        assert!(spread(&eyes(4.0)) > 0.1, "{}", spread(&eyes(4.0)));
        assert!(spread(&eyes(0.0)) < 1e-4);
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
