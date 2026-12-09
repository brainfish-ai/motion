//! Paths, path following and cycling signals (traffic lights).
//!
//! `paths` are polylines (optionally with rounded corners) or cubic Bézier
//! chains. A node with `follow` rides a path at a speed (stopping at stop
//! lines while their signal says stop, queueing behind earlier arrivals) or
//! over a fixed duration with easing. `mesh.instances: {"path": ...}`
//! spreads many copies along a path (crowds, traffic) in one draw call.
//! Everything is a pure function of time, so frames can be rendered in any
//! order.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, Easing, Vec3};

/// A path shape. Written as `{"polyline": {...}}` or `{"bezier": {...}}`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Path {
    /// Straight segments through `points`; `corner_radius` rounds corners so
    /// followers turn smoothly.
    Polyline {
        points: Vec<Vec3>,
        #[serde(default)]
        closed: bool,
        #[serde(default)]
        corner_radius: f32,
    },
    /// Cubic Bézier chain: `[p0, c0, c1, p1, c2, c3, p2, ...]` (3k+1 points;
    /// 3k when `closed`, the last segment returning to `p0`).
    Bezier {
        points: Vec<Vec3>,
        #[serde(default)]
        closed: bool,
    },
}

impl Path {
    pub fn closed(&self) -> bool {
        match self {
            Path::Polyline { closed, .. } | Path::Bezier { closed, .. } => *closed,
        }
    }

    /// Why this path cannot be used, if it can't.
    pub fn problem(&self) -> Option<String> {
        match self {
            Path::Polyline { points, .. } if points.len() < 2 => {
                Some("a polyline needs at least 2 points".into())
            }
            Path::Bezier { points, closed } => {
                let n = points.len();
                let ok = if *closed {
                    n >= 3 && n % 3 == 0
                } else {
                    n >= 4 && n % 3 == 1
                };
                (!ok).then(|| {
                    format!(
                        "a{} Bézier chain needs {} points (got {n}): p0, c0, c1, p1, c2, c3, p2, ...",
                        if *closed { " closed" } else { "n open" },
                        if *closed { "3k" } else { "3k+1" }
                    )
                })
            }
            _ => None,
        }
    }

    /// Flatten into an arc-length parameterized polyline.
    pub fn flatten(&self) -> Polyline {
        let mut pts: Vec<Vec3> = Vec::new();
        match self {
            Path::Polyline {
                points,
                closed,
                corner_radius,
            } => {
                let n = points.len();
                if n < 2 {
                    return Polyline::new(points.clone(), false);
                }
                let r = corner_radius.max(0.0);
                for i in 0..n {
                    let p = points[i];
                    let interior = *closed || (i > 0 && i + 1 < n);
                    if r <= 0.0 || !interior {
                        pts.push(p);
                        continue;
                    }
                    let prev = points[(i + n - 1) % n];
                    let next = points[(i + 1) % n];
                    let (a, la) = toward(p, prev);
                    let (b, lb) = toward(p, next);
                    let k = r.min(la * 0.5).min(lb * 0.5);
                    let p0 = add(p, scale(a, k));
                    let p2 = add(p, scale(b, k));
                    // Quadratic Bézier through the corner: a smooth turn.
                    for s in 0..=8 {
                        let t = s as f32 / 8.0;
                        let u = 1.0 - t;
                        pts.push(add(
                            add(scale(p0, u * u), scale(p, 2.0 * u * t)),
                            scale(p2, t * t),
                        ));
                    }
                }
                Polyline::new(pts, *closed)
            }
            Path::Bezier { points, closed } => {
                let n = points.len();
                let segs = if *closed {
                    n / 3
                } else {
                    n.saturating_sub(1) / 3
                };
                for s in 0..segs {
                    let p = |k: usize| points[(3 * s + k) % n];
                    let (p0, c0, c1, p1) = (p(0), p(1), p(2), p(3));
                    for j in 0..24 {
                        if s > 0 && j == 0 {
                            continue;
                        }
                        let t = j as f32 / 24.0;
                        pts.push(cubic(p0, c0, c1, p1, t));
                    }
                }
                if !*closed && segs > 0 {
                    pts.push(points[3 * segs]);
                }
                Polyline::new(pts, *closed)
            }
        }
    }
}

fn add(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
}
fn sub(a: Vec3, b: Vec3) -> Vec3 {
    [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
}
fn scale(a: Vec3, k: f32) -> Vec3 {
    [a[0] * k, a[1] * k, a[2] * k]
}
fn len(a: Vec3) -> f32 {
    (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt()
}
fn toward(from: Vec3, to: Vec3) -> (Vec3, f32) {
    let d = sub(to, from);
    let l = len(d);
    if l > 0.0 {
        (scale(d, 1.0 / l), l)
    } else {
        ([0.0; 3], 0.0)
    }
}
fn cubic(p0: Vec3, c0: Vec3, c1: Vec3, p1: Vec3, t: f32) -> Vec3 {
    let u = 1.0 - t;
    add(
        add(scale(p0, u * u * u), scale(c0, 3.0 * u * u * t)),
        add(scale(c1, 3.0 * u * t * t), scale(p1, t * t * t)),
    )
}

/// A flattened path with cumulative arc lengths.
#[derive(Debug, Clone, PartialEq)]
pub struct Polyline {
    pts: Vec<Vec3>,
    cum: Vec<f32>,
    closed: bool,
}

impl Polyline {
    fn new(mut pts: Vec<Vec3>, closed: bool) -> Self {
        pts.dedup_by(|a, b| len(sub(*a, *b)) < 1e-6);
        if closed && pts.len() > 1 && len(sub(pts[0], pts[pts.len() - 1])) > 1e-6 {
            pts.push(pts[0]);
        }
        let mut cum = Vec::with_capacity(pts.len());
        let mut acc = 0.0;
        for i in 0..pts.len() {
            if i > 0 {
                acc += len(sub(pts[i], pts[i - 1]));
            }
            cum.push(acc);
        }
        Self { pts, cum, closed }
    }

    /// Total length.
    pub fn length(&self) -> f32 {
        self.cum.last().copied().unwrap_or(0.0)
    }

    pub fn closed(&self) -> bool {
        self.closed
    }

    /// Position and unit tangent at distance `s` (clamped to the ends).
    pub fn sample(&self, s: f32) -> (Vec3, Vec3) {
        match self.pts.len() {
            0 => ([0.0; 3], [0.0, 0.0, -1.0]),
            1 => (self.pts[0], [0.0, 0.0, -1.0]),
            n => {
                let s = s.clamp(0.0, self.length());
                let i = self.cum.partition_point(|c| *c <= s).clamp(1, n - 1);
                let (a, b) = (self.pts[i - 1], self.pts[i]);
                let seg = self.cum[i] - self.cum[i - 1];
                let t = if seg > 0.0 {
                    (s - self.cum[i - 1]) / seg
                } else {
                    0.0
                };
                let (dir, _) = toward(a, b);
                (add(a, scale(sub(b, a), t)), dir)
            }
        }
    }
}

/// What a signal currently shows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SignalState {
    /// Followers pass.
    Go,
    /// Followers that have not started braking stop (amber).
    Caution,
    /// Followers stop at the line.
    Stop,
}

/// One step of a signal cycle.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SignalPhase {
    pub state: SignalState,
    /// Seconds.
    pub duration: f64,
}

/// A cycling signal such as a traffic light. Followers stop for it at
/// `follow.stops`; nodes can show or hide with it (`show_when`).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Signal {
    /// The cycle, repeated forever.
    pub phases: Vec<SignalPhase>,
    /// Seconds into the cycle at t = 0 (use to offset crossing directions).
    #[serde(default)]
    pub offset: f64,
}

impl Signal {
    pub fn cycle(&self) -> f64 {
        self.phases.iter().map(|p| p.duration.max(0.0)).sum()
    }

    /// State at time `t`.
    pub fn state(&self, t: f64) -> SignalState {
        let c = self.cycle();
        if c <= 0.0 {
            return SignalState::Go;
        }
        let mut x = (t + self.offset).rem_euclid(c);
        for p in &self.phases {
            if x < p.duration {
                return p.state;
            }
            x -= p.duration.max(0.0);
        }
        self.phases.last().map_or(SignalState::Go, |p| p.state)
    }

    /// The first time `>= t` at which the state is `Go` (`t` if it never
    /// is, so followers never wait forever).
    pub fn next_go(&self, t: f64) -> f64 {
        let c = self.cycle();
        if c <= 0.0 || self.state(t) == SignalState::Go {
            return t;
        }
        let x = (t + self.offset).rem_euclid(c);
        let mut start = 0.0;
        let mut best: Option<f64> = None;
        for lap in 0..2 {
            for p in &self.phases {
                let at = start + lap as f64 * c;
                if p.state == SignalState::Go && at >= x && p.duration > 0.0 {
                    best = Some(best.map_or(at, |b: f64| b.min(at)));
                }
                start += p.duration.max(0.0);
            }
            start = 0.0;
        }
        best.map_or(t, |b| t + (b - x))
    }
}

/// A stop line on a path, honored while its signal is not `go`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Stop {
    /// Distance along the path (world units).
    pub at: f32,
    /// Id of an entry in `signals`.
    pub signal: String,
}

/// What a follower does at the end of an open path.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PathEnd {
    /// Start over from the beginning (closed paths always wrap).
    #[default]
    Wrap,
    /// Stay at the end.
    Hold,
}

/// Ride a path. The node sits at the path point, shifted `lateral` to the
/// right of travel, plus its own position; with `orient` it turns to face
/// along the path (models face -Z, like the camera).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Follow {
    /// Id of an entry in `paths`.
    pub path: String,
    /// World units per second (ignored when `duration` is set).
    #[serde(default = "one")]
    pub speed: f32,
    /// Travel the whole path in this many seconds with `easing`, instead of
    /// at a speed (stops are ignored then).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration: Option<f64>,
    #[serde(default = "linear")]
    pub easing: Easing,
    /// Seconds before moving (the follower waits at its start point).
    #[serde(default)]
    pub start: f64,
    /// Starting distance along the path.
    #[serde(default)]
    pub offset: f32,
    /// Starting point as a fraction of the path length (added to `offset`).
    #[serde(default)]
    pub phase: f32,
    /// Sideways shift, positive = right of the travel direction (lanes).
    #[serde(default)]
    pub lateral: f32,
    /// Face along the path.
    #[serde(default = "yes")]
    pub orient: bool,
    #[serde(default)]
    pub end: PathEnd,
    /// Stop lines (speed mode only).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stops: Vec<Stop>,
    /// Seconds to brake to a stop and to pull away again.
    #[serde(default = "one")]
    pub brake: f32,
    /// Queue spacing behind followers already waiting at the same stop.
    #[serde(default = "gap")]
    pub gap: f32,
}

/// Show a node only while a signal is in one of `states` (traffic light
/// lamps).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShowWhen {
    pub signal: String,
    pub states: Vec<SignalState>,
}

/// Copies spread along a path, each riding it (crowds, traffic). Copy `k`
/// starts `k * spacing` behind the first (default: evenly around the path).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PathInstances {
    pub path: String,
    pub count: u32,
    #[serde(default = "one")]
    pub speed: f32,
    /// Distance between consecutive copies (default: path length / count).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spacing: Option<f32>,
    #[serde(default)]
    pub offset: f32,
    /// Sideways shift of every copy.
    #[serde(default)]
    pub lateral: f32,
    /// Random sideways spread (+-), seeded per copy.
    #[serde(default)]
    pub spread: f32,
    /// Random speed variation as a fraction (0.2 = +-20%), seeded per copy.
    #[serde(default)]
    pub speed_jitter: f32,
    #[serde(default = "yes")]
    pub orient: bool,
    /// Per-copy colors, cycled.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<Color>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub stops: Vec<Stop>,
    #[serde(default = "one")]
    pub brake: f32,
    #[serde(default = "gap")]
    pub gap: f32,
    /// Collision shape of each copy, in the copy's local units, for
    /// `overlap` / `contact` triggers. Copies without one are never tested.
    /// Authoring builds only.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collider: Option<crate::BodyShape>,
}

impl PathInstances {
    /// The `follow` settings for copy `k` (deterministic per `seed`).
    pub fn follow(&self, k: u32, path_len: f32, seed: u64) -> Follow {
        let mut rng =
            crate::SplitMix64(seed ^ (u64::from(k) + 1).wrapping_mul(0xA24B_AED4_963E_E407));
        let mut r = || rng.next_f32() * 2.0 - 1.0;
        let spacing = self.spacing.unwrap_or(path_len / self.count.max(1) as f32);
        let lateral = self.lateral + r() * self.spread;
        let speed = self.speed * (1.0 + r() * self.speed_jitter);
        Follow {
            path: self.path.clone(),
            speed,
            duration: None,
            easing: Easing::Linear,
            start: 0.0,
            offset: self.offset - k as f32 * spacing,
            phase: 0.0,
            lateral,
            orient: self.orient,
            end: PathEnd::Wrap,
            stops: self.stops.clone(),
            brake: self.brake,
            gap: self.gap,
        }
    }
}

fn one() -> f32 {
    1.0
}
fn gap() -> f32 {
    6.0
}
fn yes() -> bool {
    true
}
fn linear() -> Easing {
    Easing::Linear
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: Vec3, b: Vec3) -> bool {
        len(sub(a, b)) < 1e-3
    }

    #[test]
    fn polyline_arc_length_and_rounded_corners() {
        let p = Path::Polyline {
            points: vec![[0.0, 0.0, 0.0], [10.0, 0.0, 0.0], [10.0, 0.0, 10.0]],
            closed: false,
            corner_radius: 0.0,
        }
        .flatten();
        assert_eq!(p.length(), 20.0);
        let (pos, tan) = p.sample(15.0);
        assert!(close(pos, [10.0, 0.0, 5.0]) && close(tan, [0.0, 0.0, 1.0]));
        let r = Path::Polyline {
            points: vec![[0.0, 0.0, 0.0], [10.0, 0.0, 0.0], [10.0, 0.0, 10.0]],
            closed: false,
            corner_radius: 3.0,
        }
        .flatten();
        // The rounded corner cuts the path short and the tangent turns
        // gradually through it.
        assert!(r.length() < 20.0 && r.length() > 18.0);
        let mid = r.length() / 2.0;
        let (_, t) = r.sample(mid);
        assert!(t[0] > 0.5 && t[2] > 0.5, "{t:?}");
    }

    #[test]
    fn closed_paths_and_bezier() {
        let sq = Path::Polyline {
            points: vec![[0.0; 3], [4.0, 0.0, 0.0], [4.0, 0.0, 4.0], [0.0, 0.0, 4.0]],
            closed: true,
            corner_radius: 0.0,
        }
        .flatten();
        assert_eq!(sq.length(), 16.0);
        assert!(close(sq.sample(15.0).0, [0.0, 0.0, 1.0]));
        let b = Path::Bezier {
            points: vec![
                [0.0; 3],
                [0.0, 0.0, -5.0],
                [5.0, 0.0, -10.0],
                [10.0, 0.0, -10.0],
            ],
            closed: false,
        };
        assert!(b.problem().is_none());
        let f = b.flatten();
        assert!(close(f.sample(0.0).0, [0.0; 3]));
        assert!(close(f.sample(f.length()).0, [10.0, 0.0, -10.0]));
        assert!(f.sample(0.0).1[2] < -0.99);
        assert!(Path::Bezier {
            points: vec![[0.0; 3]; 5],
            closed: false
        }
        .problem()
        .is_some());
    }

    #[test]
    fn signals_cycle_and_find_the_next_green() {
        let s = Signal {
            phases: vec![
                SignalPhase {
                    state: SignalState::Go,
                    duration: 4.0,
                },
                SignalPhase {
                    state: SignalState::Caution,
                    duration: 1.0,
                },
                SignalPhase {
                    state: SignalState::Stop,
                    duration: 5.0,
                },
            ],
            offset: 0.0,
        };
        assert_eq!(s.state(0.0), SignalState::Go);
        assert_eq!(s.state(4.5), SignalState::Caution);
        assert_eq!(s.state(7.0), SignalState::Stop);
        assert_eq!(s.state(12.0), SignalState::Go);
        assert_eq!(s.next_go(2.0), 2.0);
        assert!((s.next_go(6.0) - 10.0).abs() < 1e-9);
        let o = Signal {
            offset: 5.0,
            ..s.clone()
        };
        assert_eq!(o.state(0.0), SignalState::Stop);
        assert!((o.next_go(0.0) - 5.0).abs() < 1e-9);
    }
}
