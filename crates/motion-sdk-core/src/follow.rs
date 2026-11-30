//! Path followers: nodes and instanced copies riding `paths`, stopping at
//! stop lines while their signal is not `go` and queueing behind earlier
//! arrivals.
//!
//! Every follower's motion is simulated once, at sync time, into a short
//! list of segments (cruise, brake, wait, pull away). Sampling a frame is a
//! binary search, so evaluation stays a pure, allocation-free function of
//! time.

use std::collections::BTreeMap;

use glam::{Mat4, Vec3};
use motion_sdk_spec::{
    expr::hash_str, Follow, Instances, PathEnd, Polyline, Scene, Signal, SignalState,
};

use crate::eval::NodeAnim;
use crate::graph::{NodeIndex, SceneGraph};

/// How far ahead (seconds) motion is simulated when the timeline has no
/// duration. Followers keep cruising past the horizon.
const DEFAULT_HORIZON: f64 = 120.0;
/// Safety bound on simulated stops per follower.
const MAX_EVENTS: usize = 4096;

#[derive(Debug, Clone, Copy, PartialEq)]
enum Kind {
    Wait,
    Cruise,
    Brake,
    Accel,
}

#[derive(Debug, Clone, Copy, PartialEq)]
struct Seg {
    t0: f64,
    s0: f64,
    kind: Kind,
    /// Brake / pull-away duration.
    tau: f64,
}

#[derive(Debug, Clone, PartialEq)]
enum Motion {
    Speed {
        v: f64,
        segs: Vec<Seg>,
    },
    Eased {
        s0: f64,
        start: f64,
        duration: f64,
        easing: motion_sdk_spec::Easing,
    },
}

/// One simulated follower.
#[derive(Debug, Clone, PartialEq)]
pub struct Follower {
    path: usize,
    wrap: bool,
    lateral: f32,
    orient: bool,
    motion: Motion,
}

/// Compiled paths, signals and followers for one (expanded) scene.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Traffic {
    paths: Vec<Polyline>,
    signals: Vec<Signal>,
    followers: Vec<Follower>,
    nodes: Vec<(NodeIndex, usize)>,
    instanced: Vec<(NodeIndex, std::ops::Range<usize>)>,
    show: Vec<(NodeIndex, usize, [bool; 3])>,
}

fn state_index(s: SignalState) -> usize {
    match s {
        SignalState::Go => 0,
        SignalState::Caution => 1,
        SignalState::Stop => 2,
    }
}

/// Who has queued at a stop line, and until when.
#[derive(Default)]
struct Queues(BTreeMap<LineKey, Vec<Waiting>>);

/// A stop line: (path, stop, lap).
type LineKey = (usize, usize, i64);
/// (arrived, departs, queue slot).
type Waiting = (f64, f64, usize);

impl Queues {
    /// Queue slot for a follower arriving at `t`: one behind everyone still
    /// waiting then.
    fn slot(&self, key: LineKey, t: f64) -> usize {
        self.0.get(&key).map_or(0, |v| {
            v.iter()
                .filter(|(arr, go, _)| *arr <= t + 1e-9 && t < *go)
                .map(|(_, _, s)| s + 1)
                .max()
                .unwrap_or(0)
        })
    }
}

impl Traffic {
    pub fn is_empty(&self) -> bool {
        self.followers.is_empty() && self.show.is_empty()
    }

    /// Compile from an expanded scene.
    pub fn compile(scene: &Scene, graph: &SceneGraph) -> Self {
        let mut t = Traffic::default();
        let mut path_ix = BTreeMap::new();
        for (id, p) in &scene.paths {
            if p.problem().is_none() {
                path_ix.insert(id.as_str(), t.paths.len());
                t.paths.push(p.flatten());
            }
        }
        let mut sig_ix = BTreeMap::new();
        for (id, s) in &scene.signals {
            sig_ix.insert(id.as_str(), t.signals.len());
            t.signals.push(s.clone());
        }
        let horizon = if scene.timeline.duration > 0.0 {
            scene.timeline.duration
        } else {
            DEFAULT_HORIZON
        };
        // Gather followers, then simulate leaders (furthest along) first so
        // later arrivals queue behind them.
        let mut pending: Vec<(usize, Follow)> = Vec::new();
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(n) = scene.nodes.get(id) else {
                continue;
            };
            if let Some(f) = &n.follow {
                if let Some(&p) = path_ix.get(f.path.as_str()) {
                    t.nodes.push((i as NodeIndex, pending.len()));
                    pending.push((p, f.clone()));
                }
            }
            if let Some(Instances::Path(pi)) = n.mesh.as_ref().and_then(|m| m.instances.as_ref()) {
                if let Some(&p) = path_ix.get(pi.path.as_str()) {
                    let len = t.paths[p].length();
                    let seed = hash_str(scene.seed, id);
                    let first = pending.len();
                    for k in 0..pi.count.min(motion_sdk_spec::MAX_INSTANCES) {
                        pending.push((p, pi.follow(k, len, seed)));
                    }
                    t.instanced.push((i as NodeIndex, first..pending.len()));
                }
            }
            if let Some(sw) = &n.show_when {
                if let Some(&s) = sig_ix.get(sw.signal.as_str()) {
                    let mut mask = [false; 3];
                    for st in &sw.states {
                        mask[state_index(*st)] = true;
                    }
                    t.show.push((i as NodeIndex, s, mask));
                }
            }
        }
        let start_of = |p: usize, f: &Follow, paths: &[Polyline]| {
            let len = paths[p].length() as f64;
            let s = f.offset as f64 + f.phase as f64 * len;
            if len > 0.0 && (paths[p].closed() || f.end == PathEnd::Wrap) {
                s.rem_euclid(len)
            } else {
                s
            }
        };
        let mut order: Vec<usize> = (0..pending.len()).collect();
        order.sort_by(|&a, &b| {
            let (pa, fa) = &pending[a];
            let (pb, fb) = &pending[b];
            pa.cmp(pb)
                .then(start_of(*pb, fb, &t.paths).total_cmp(&start_of(*pa, fa, &t.paths)))
                .then(a.cmp(&b))
        });
        let mut out: Vec<Option<Follower>> = vec![None; pending.len()];
        let mut queues = Queues::default();
        for k in order {
            let (p, f) = &pending[k];
            let s0 = start_of(*p, f, &t.paths);
            out[k] = Some(simulate(
                *p,
                f,
                s0,
                &t.paths[*p],
                &t.signals,
                &sig_ix,
                horizon,
                &mut queues,
            ));
        }
        t.followers = out.into_iter().flatten().collect();
        t
    }

    /// Distance along the path, position (in the parent's space) and yaw
    /// (degrees) of follower `f` at time `t`.
    fn sample(&self, f: usize, t: f64) -> (Vec3, f32) {
        let fo = &self.followers[f];
        let line = &self.paths[fo.path];
        let len = line.length() as f64;
        let s = match &fo.motion {
            Motion::Speed { v, segs } => {
                let i = segs.partition_point(|s| s.t0 <= t).max(1) - 1;
                let sg = segs[i];
                let u = (t - sg.t0).max(0.0);
                match sg.kind {
                    Kind::Wait => sg.s0,
                    Kind::Cruise => sg.s0 + v * u,
                    Kind::Brake => {
                        let u = u.min(sg.tau);
                        sg.s0 + v * u - v * u * u / (2.0 * sg.tau.max(1e-9))
                    }
                    Kind::Accel => {
                        let u = u.min(sg.tau);
                        sg.s0 + v * u * u / (2.0 * sg.tau.max(1e-9))
                    }
                }
            }
            Motion::Eased {
                s0,
                start,
                duration,
                easing,
            } => {
                let u = ((t - start) / duration).max(0.0);
                let (lap, frac) = if fo.wrap {
                    (u.floor(), u - u.floor())
                } else {
                    (0.0, u.min(1.0))
                };
                s0 + (lap + easing.eval(frac as f32) as f64) * len
            }
        };
        let s = if fo.wrap && len > 0.0 {
            s.rem_euclid(len)
        } else {
            s.clamp(0.0, len)
        };
        let (p, tan) = line.sample(s as f32);
        let tan = Vec3::from(tan);
        let right = Vec3::new(-tan.z, 0.0, tan.x).normalize_or_zero();
        let pos = Vec3::from(p) + right * fo.lateral;
        let yaw = if fo.orient {
            (-tan.x).atan2(-tan.z).to_degrees()
        } else {
            0.0
        };
        (pos, yaw)
    }

    /// Number of path-instanced nodes ([`FrameState::paths`] entries).
    ///
    /// [`FrameState::paths`]: crate::FrameState::paths
    pub fn instanced_nodes(&self) -> impl Iterator<Item = (NodeIndex, usize)> + '_ {
        self.instanced.iter().map(|(n, r)| (*n, r.len()))
    }

    /// Move followers, toggle signal-driven visibility and place path
    /// instances for time `t` (timeline-local seconds).
    pub fn apply(
        &self,
        t: f64,
        locals: &mut [NodeAnim],
        visible: &mut [bool],
        paths: &mut [(NodeIndex, Vec<Mat4>)],
    ) {
        for &(n, f) in &self.nodes {
            let (p, yaw) = self.sample(f, t);
            let a = &mut locals[n as usize];
            a.position += p;
            a.rotation.y += yaw;
        }
        for &(n, s, mask) in &self.show {
            visible[n as usize] = mask[state_index(self.signals[s].state(t))];
        }
        for ((_, range), (_, out)) in self.instanced.iter().zip(paths.iter_mut()) {
            for (k, f) in range.clone().enumerate() {
                let (p, yaw) = self.sample(f, t);
                out[k] = Mat4::from_translation(p) * Mat4::from_rotation_y(yaw.to_radians());
            }
        }
    }
}

#[allow(clippy::too_many_arguments)]
fn simulate(
    path: usize,
    f: &Follow,
    s0: f64,
    line: &Polyline,
    signals: &[Signal],
    sig_ix: &BTreeMap<&str, usize>,
    horizon: f64,
    queues: &mut Queues,
) -> Follower {
    let len = line.length() as f64;
    let wrap = line.closed() || f.end == PathEnd::Wrap;
    let base = Follower {
        path,
        wrap,
        lateral: f.lateral,
        orient: f.orient,
        motion: Motion::Speed {
            v: 0.0,
            segs: Vec::new(),
        },
    };
    if let Some(d) = f.duration.filter(|d| *d > 0.0) {
        return Follower {
            motion: Motion::Eased {
                s0,
                start: f.start,
                duration: d,
                easing: f.easing,
            },
            ..base
        };
    }
    let v = f64::from(f.speed.max(0.0));
    let tau = f64::from(f.brake.max(0.0));
    let gap = f64::from(f.gap.max(0.0));
    let mut segs = vec![Seg {
        t0: f64::NEG_INFINITY,
        s0,
        kind: Kind::Wait,
        tau: 0.0,
    }];
    let mut stops: Vec<(f64, usize, usize)> = f
        .stops
        .iter()
        .enumerate()
        .filter_map(|(k, st)| {
            sig_ix
                .get(st.signal.as_str())
                .map(|s| (st.at as f64, k, *s))
        })
        .collect();
    stops.sort_by(|a, b| a.0.total_cmp(&b.0));
    if v <= 0.0 {
        return Follower {
            motion: Motion::Speed { v, segs },
            ..base
        };
    }
    let (mut t, mut s) = (f.start, s0);
    segs.push(Seg {
        t0: t,
        s0: s,
        kind: Kind::Cruise,
        tau: 0.0,
    });
    let mut search = s;
    // The next stop line strictly ahead of `search`: (distance, stop, lap).
    let next_line = |search: f64| -> Option<(f64, usize, i64)> {
        if stops.is_empty() || len <= 0.0 {
            return None;
        }
        let lap0 = if wrap {
            (search / len).floor() as i64
        } else {
            0
        };
        for lap in lap0..lap0 + 2 {
            for &(at, k, _) in &stops {
                let d = at + lap as f64 * len;
                if d > search + 1e-6 && (wrap || d <= len) {
                    return Some((d, k, lap));
                }
            }
            if !wrap {
                break;
            }
        }
        None
    };
    for _ in 0..MAX_EVENTS {
        if t > horizon {
            break;
        }
        let Some((d, k, lap)) = next_line(search) else {
            break;
        };
        let sig = &signals[stops.iter().find(|x| x.1 == k).map_or(0, |x| x.2)];
        let key = (path, k, lap);
        // Where to stop: the line, or the end of the queue there.
        let mut slot = 0usize;
        let mut plan = None;
        for _ in 0..4 {
            let line_at = d - slot as f64 * gap;
            let room = line_at - s;
            let (tau_e, sb) = if room >= v * tau / 2.0 {
                (tau, line_at - v * tau / 2.0)
            } else {
                // Too close for a gentle stop: brake harder from here.
                (2.0 * room / v, s)
            };
            if room <= 1e-3 && slot == 0 {
                plan = None;
                break;
            }
            let tb = t + (sb - s) / v;
            if sig.state(tb) == SignalState::Go {
                plan = None;
                break;
            }
            let tarr = tb + tau_e;
            let next = queues.slot(key, tarr);
            plan = Some((line_at, sb, tb, tau_e, tarr));
            if next == slot || room <= 1e-3 {
                break;
            }
            slot = next;
        }
        let Some((line_at, sb, tb, tau_e, tarr)) = plan else {
            search = d;
            continue;
        };
        let tg = sig.next_go(tarr);
        queues.0.entry(key).or_default().push((tarr, tg, slot));
        if tau_e > 0.0 {
            segs.push(Seg {
                t0: tb,
                s0: sb,
                kind: Kind::Brake,
                tau: tau_e,
            });
        }
        segs.push(Seg {
            t0: tarr,
            s0: line_at,
            kind: Kind::Wait,
            tau: 0.0,
        });
        segs.push(Seg {
            t0: tg,
            s0: line_at,
            kind: Kind::Accel,
            tau,
        });
        t = tg + tau;
        s = line_at + v * tau / 2.0;
        segs.push(Seg {
            t0: t,
            s0: s,
            kind: Kind::Cruise,
            tau: 0.0,
        });
        search = s;
    }
    segs.dedup_by(|b, a| a.t0 == b.t0 && a.kind == b.kind);
    Follower {
        motion: Motion::Speed { v, segs },
        ..base
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn traffic(json: &str) -> (Traffic, SceneGraph) {
        let scene: Scene = serde_json::from_str(json).unwrap();
        let scene = scene.expanded().into_owned();
        let g = SceneGraph::build(&scene);
        (Traffic::compile(&scene, &g), g)
    }

    fn at(t: &Traffic, g: &SceneGraph, id: &str, time: f64) -> NodeAnim {
        let mut locals = vec![NodeAnim::default(); g.len()];
        let mut vis = vec![true; g.len()];
        let mut paths: Vec<(NodeIndex, Vec<Mat4>)> = Vec::new();
        t.apply(time, &mut locals, &mut vis, &mut paths);
        locals[g.index_of(id).unwrap() as usize]
    }

    const ROAD: &str = r#"{
      "timeline": {"duration": 30},
      "paths": {"road": {"polyline": {"points": [[0,0,0],[0,0,-100]]}}},
      "signals": {"light": {"phases": [{"state": "stop", "duration": 10}, {"state": "go", "duration": 10}]}},
      "nodes": {
        "lead": {"follow": {"path": "road", "speed": 5, "brake": 2, "gap": 6, "end": "hold",
                 "stops": [{"at": 40, "signal": "light"}], "offset": 20}},
        "next": {"follow": {"path": "road", "speed": 5, "brake": 2, "gap": 6, "end": "hold",
                 "stops": [{"at": 40, "signal": "light"}], "offset": 10}}
      }
    }"#;

    #[test]
    fn followers_stop_at_red_queue_and_pull_away_on_green() {
        let (t, g) = traffic(ROAD);
        // Heading -Z: yaw 0. Before the line it cruises at 5 u/s.
        let a = at(&t, &g, "lead", 0.5);
        assert!(
            (a.position.z + 22.5).abs() < 1e-3 && a.rotation.y.abs() < 1e-3,
            "{a:?}"
        );
        // Waits at the line during red...
        for time in [6.0, 8.0, 9.9] {
            assert!((at(&t, &g, "lead", time).position.z + 40.0).abs() < 1e-3);
            // ...and the second car waits one gap behind it.
            assert!((at(&t, &g, "next", time).position.z + 34.0).abs() < 1e-3);
        }
        // Both pull away when it turns green at t = 10.
        assert!(at(&t, &g, "lead", 13.0).position.z < -45.0);
        assert!(at(&t, &g, "next", 13.0).position.z < -39.0);
        // Holds at the end of an open path.
        assert!((at(&t, &g, "lead", 29.0).position.z + 100.0).abs() < 1e-3);
    }

    #[test]
    fn green_lights_are_passed_and_eased_followers_turn() {
        let (t, g) = traffic(
            r#"{
          "paths": {"sq": {"polyline": {"points": [[0,0,0],[10,0,0],[10,0,10],[0,0,10]], "closed": true}}},
          "signals": {"g": {"phases": [{"state": "go", "duration": 5}]}},
          "nodes": {
            "a": {"follow": {"path": "sq", "speed": 2, "stops": [{"at": 5, "signal": "g"}]}},
            "b": {"follow": {"path": "sq", "duration": 8, "easing": "linear", "lateral": 1}}
          }
        }"#,
        );
        // Never stops on green: constant speed along +X (yaw -90).
        let a = at(&t, &g, "a", 3.0);
        assert!((a.position.x - 6.0).abs() < 1e-3 && (a.rotation.y + 90.0).abs() < 1e-3);
        // Duration mode: half way round at t = 4, wrapping at t = 8. Lateral
        // shifts to the right of travel (inside of this clockwise square).
        let b = at(&t, &g, "b", 4.0);
        assert!(
            (b.position - Vec3::new(10.0, 0.0, 10.0) - Vec3::new(0.0, 0.0, -1.0)).length() < 1e-3,
            "{b:?}"
        );
        let b8 = at(&t, &g, "b", 8.0);
        assert!(
            (b8.position - Vec3::new(0.0, 0.0, 1.0)).length() < 1e-3,
            "{b8:?}"
        );
    }

    #[test]
    fn show_when_and_path_instances() {
        let (t, g) = traffic(
            r#"{
          "paths": {"loop": {"polyline": {"points": [[0,0,0],[20,0,0]], "closed": true}}},
          "signals": {"l": {"phases": [{"state": "go", "duration": 1}, {"state": "stop", "duration": 1}]}},
          "nodes": {
            "red": {"show_when": {"signal": "l", "states": ["stop"]}},
            "crowd": {"mesh": {"geometry": {"box": {}},
                      "instances": {"path": {"path": "loop", "count": 4, "speed": 1}}}}
          }
        }"#,
        );
        let mut locals = vec![NodeAnim::default(); g.len()];
        let mut vis = vec![true; g.len()];
        let mut paths: Vec<(NodeIndex, Vec<Mat4>)> = t
            .instanced_nodes()
            .map(|(n, c)| (n, vec![Mat4::IDENTITY; c]))
            .collect();
        t.apply(0.5, &mut locals, &mut vis, &mut paths);
        let red = g.index_of("red").unwrap() as usize;
        assert!(!vis[red]);
        t.apply(1.5, &mut locals, &mut vis, &mut paths);
        assert!(vis[red]);
        // At t = 1.5: four copies spread evenly around the 40-unit loop, each
        // 10 behind the one before.
        let xs: Vec<f32> = paths[0].1.iter().map(|m| m.w_axis.x).collect();
        assert_eq!(paths[0].1.len(), 4);
        for (x, want) in xs.iter().zip([1.5, 8.5, 18.5, 11.5]) {
            assert!((x - want).abs() < 1e-3, "{xs:?}");
        }
    }
}
