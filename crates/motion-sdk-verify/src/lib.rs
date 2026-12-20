//! # motion-sdk-verify
//!
//! Checks an agent's scene against what the brief asked for: "the ball
//! moves right during the first second", "the title appears before the
//! subtitle", "the logo ends at the centre", "nothing leaves the frame".
//! Checks are evaluated on the sampled timeline with the same evaluator the
//! renderer uses (transforms, opacity, color and camera-projected bounds),
//! natively and without a GPU. Each failure carries the node, the predicate,
//! expected versus actual, the time window and a concrete fix hint, so an
//! agent can loop: author, verify, fix, verify again.
//!
//! ```
//! let scene = r#"{"timeline": {"duration": 1, "tracks": {"roll": {"target": "ball",
//!   "property": "position", "keyframes": [{"t": 0, "value": [0, 0, 0]},
//!   {"t": 1, "value": [-2, 0, 0]}]}}},
//!   "nodes": {"ball": {"mesh": {"geometry": {"sphere": {"radius": 0.3}}}}}}"#;
//! let checks = r#"{"checks": [{"moves": {"node": "ball", "direction": "right"}}]}"#;
//! let report = motion_sdk_verify::verify_str(scene, checks);
//! assert!(!report.ok);
//! assert_eq!(report.failures[0].code.as_str(), "moved_wrong_way");
//! ```

pub mod checks;
pub mod film_lint;
pub mod report;
mod sample;
pub mod selfcheck;
pub mod trace;

pub use checks::*;
pub use film_lint::{lint as film_lint, render_issues, FilmLint, LintIssue, ShotLint, ShotRender};
pub use report::*;
pub use selfcheck::{
    analyze_meshes, self_check, self_check_str, self_check_with, MeshAnalysis, MeshSource,
    SelfCheckOptions, SelfCheckReport, TriangleMesh,
};
pub use trace::{trace, trace_str, NodeTraceData, TraceData};

use glam::{Vec2, Vec3};
use motion_sdk_spec::{validate_str, Mode, Scene};
use sample::{r3, Rect, Sample, Timeline};
use serde_json::{json, Value};

/// Parse a checks document, with a JSON Pointer to the first problem.
pub fn parse_checks(json: &str) -> Result<Checks, Box<VerifyFailure>> {
    let de = &mut serde_json::Deserializer::from_str(json);
    serde_path_to_error::deserialize::<_, Checks>(de).map_err(|e| {
        let path = e.path().to_string();
        let pointer = if path == "." {
            String::new()
        } else {
            format!(
                "/{}",
                path.replace(['.', '['], "/").replace(']', "")
            )
        };
        Box::new(doc_failure(
            FailureCode::InvalidChecks,
            json!("a checks document: {\"checks\": [{\"<predicate>\": {\"node\": \"...\"}}]}"),
            json!({ "path": pointer, "error": e.inner().to_string() }),
            format!("the checks document is invalid at `{pointer}`: {}", e.inner()),
            "each check is a single-key object such as {\"moves\": {\"node\": \"ball\", \"direction\": \"right\"}}; see the predicates in the verify docs".into(),
        ))
    })
}

/// Validate the scene (final mode), parse the checks and verify.
pub fn verify_str(scene_json: &str, checks_json: &str) -> VerifyReport {
    let checks = match parse_checks(checks_json) {
        Ok(c) => c,
        Err(f) => return doc_report(0, *f),
    };
    let n = checks.checks.len() as u32;
    let v = validate_str(scene_json, Mode::Final);
    let Some(scene) = v.renderable() else {
        let errors: Vec<_> = v.report.errors().take(5).collect();
        let count = v.report.errors().count();
        let first = errors
            .first()
            .map(|i| format!(": {} at `{}`", i.message, i.path))
            .unwrap_or_default();
        return doc_report(
            n,
            doc_failure(
                FailureCode::InvalidScene,
                json!("a scene with no validation errors"),
                serde_json::to_value(&errors).unwrap_or(Value::Null),
                format!("the scene has {count} validation error(s){first}"),
                "run `motion-sdk validate --final` and apply each suggested_fix, then verify again"
                    .into(),
            ),
        );
    };
    verify(scene, &checks)
}

/// Verify a parsed, valid scene.
pub fn verify(scene: &Scene, checks: &Checks) -> VerifyReport {
    verify_with(scene, checks, None)
}

/// [`verify`] reusing `warm`, an evaluator compiled from `scene` and kept up
/// to date with it, so a long-lived host skips compiling one per call.
/// The report is the one [`verify`] gives.
pub fn verify_with(
    scene: &Scene,
    checks: &Checks,
    warm: Option<&motion_sdk_core::Evaluator>,
) -> VerifyReport {
    let mut ids: Vec<&str> = Vec::new();
    let mut extra: Vec<f64> = Vec::new();
    for c in &checks.checks {
        ids.push(c.node());
        ids.extend(c.other());
        if let Some(w) = c.during() {
            extra.extend(w);
        }
        extra.extend(c.at());
    }
    let tl = match warm {
        Some(e) => Timeline::sample_warm(scene, &ids, checks.fps, &extra, e),
        None => Timeline::sample(scene, &ids, checks.fps, &extra),
    };
    let mut report = VerifyReport {
        checks: checks.checks.len() as u32,
        ..VerifyReport::default()
    };
    for (i, c) in checks.checks.iter().enumerate() {
        match run(&tl, c) {
            None => report.passed += 1,
            Some(mut f) => {
                f.index = Some(i as u32);
                report.failures.push(f);
            }
        }
    }
    report.ok = report.failures.is_empty();
    report
}

fn doc_report(checks: u32, f: VerifyFailure) -> VerifyReport {
    VerifyReport {
        ok: false,
        checks,
        passed: 0,
        failures: vec![f],
    }
}

fn doc_failure(
    code: FailureCode,
    expected: Value,
    actual: Value,
    message: String,
    hint: String,
) -> VerifyFailure {
    VerifyFailure {
        index: None,
        name: None,
        code,
        check: String::new(),
        node: None,
        other: None,
        window: None,
        at: None,
        expected,
        actual,
        message,
        hint,
    }
}

/// A failure for check `c`, filled in by the caller.
struct Out<'a> {
    c: &'a Check,
    window: Option<[f64; 2]>,
}

impl Out<'_> {
    fn fail(
        &self,
        code: FailureCode,
        at: Option<f64>,
        expected: Value,
        actual: Value,
        message: String,
        hint: String,
    ) -> Option<VerifyFailure> {
        Some(VerifyFailure {
            index: None,
            name: None,
            code,
            check: self.c.name().into(),
            node: Some(self.c.node().into()),
            other: self.c.other().map(Into::into),
            window: self.window.map(|w| [r3(w[0]), r3(w[1])]),
            at: at.map(r3),
            expected,
            actual,
            message,
            hint,
        })
    }
}

fn f2(v: f32) -> String {
    let s = format!("{v:.2}");
    if s == "-0.00" {
        "0.00".into()
    } else {
        s
    }
}
fn ft(v: f64) -> String {
    let s = format!("{v:.3}");
    let s = s.trim_end_matches('0').trim_end_matches('.');
    if s.is_empty() || s == "-0" {
        "0".into()
    } else {
        s.into()
    }
}
fn v3(v: Vec3) -> Value {
    json!([r3(v.x as f64), r3(v.y as f64), r3(v.z as f64)])
}
fn fv(v: Vec3) -> String {
    format!("[{}, {}, {}]", f2(v.x), f2(v.y), f2(v.z))
}
fn n(v: f32) -> Value {
    json!(r3(v as f64))
}
fn win(w: [f64; 2]) -> String {
    if (w[1] - w[0]).abs() < 1e-9 {
        format!("at {} s", ft(w[0]))
    } else {
        format!("during [{}, {}] s", ft(w[0]), ft(w[1]))
    }
}

/// Name of the world axis a direction lies along, if it does.
fn axis_name(d: Vec3) -> Option<&'static str> {
    let names = [
        (Vec3::X, "+x"),
        (-Vec3::X, "-x"),
        (Vec3::Y, "+y"),
        (-Vec3::Y, "-y"),
        (Vec3::Z, "+z"),
        (-Vec3::Z, "-z"),
    ];
    names
        .iter()
        .find(|(a, _)| a.dot(d) > 0.99)
        .map(|(_, name)| *name)
}

fn dir_vec(s: &Sample, d: MoveDirection) -> Vec3 {
    match d {
        MoveDirection::Right => s.right,
        MoveDirection::Left => -s.right,
        MoveDirection::Up => s.up,
        MoveDirection::Down => -s.up,
        MoveDirection::Toward => s.toward,
        MoveDirection::Away => -s.toward,
    }
}

fn dir_name(d: MoveDirection) -> &'static str {
    match d {
        MoveDirection::Right => "right",
        MoveDirection::Left => "left",
        MoveDirection::Up => "up",
        MoveDirection::Down => "down",
        MoveDirection::Toward => "toward the camera",
        MoveDirection::Away => "away from the camera",
    }
}

fn opposite(d: MoveDirection) -> MoveDirection {
    match d {
        MoveDirection::Right => MoveDirection::Left,
        MoveDirection::Left => MoveDirection::Right,
        MoveDirection::Up => MoveDirection::Down,
        MoveDirection::Down => MoveDirection::Up,
        MoveDirection::Toward => MoveDirection::Away,
        MoveDirection::Away => MoveDirection::Toward,
    }
}

fn mean(v: Vec3) -> f32 {
    (v.x + v.y + v.z) / 3.0
}

fn hex(c: motion_sdk_spec::Color) -> String {
    motion_sdk_spec::Color { a: 1.0, ..c }.to_hex()
}

/// Smallest gap between two rects in frame fractions (0 when touching).
fn gap(a: &Rect, b: &Rect) -> f32 {
    let dx = (b.min.x - a.max.x).max(a.min.x - b.max.x).max(0.0);
    let dy = (b.min.y - a.max.y).max(a.min.y - b.max.y).max(0.0);
    Vec2::new(dx, dy).length()
}

fn changed(a: &Sample, b: &Sample) -> bool {
    let eps = 1e-5 * a.frame_h.abs().max(1.0);
    (a.pos - b.pos).abs().max_element() > eps
        || (a.rot - b.rot).abs().max_element() > 1e-3
        || (a.scale - b.scale).abs().max_element() > 1e-5
        || (a.opacity - b.opacity).abs() > 1e-4
}

/// `(start, end)` of the time the node animates, if it ever does.
fn motion_span(tl: &Timeline, s: &[Sample]) -> Option<(f64, f64)> {
    let mut span: Option<(f64, f64)> = None;
    for i in 1..s.len() {
        if changed(&s[i - 1], &s[i]) {
            let (t0, t1) = (tl.times[i - 1], tl.times[i]);
            span = Some(span.map_or((t0, t1), |(a, _)| (a, t1)));
        }
    }
    span
}

fn first_shown(tl: &Timeline, s: &[Sample]) -> Option<f64> {
    s.iter().position(Sample::shown).map(|i| tl.times[i])
}

fn run(tl: &Timeline, c: &Check) -> Option<VerifyFailure> {
    let mut out = Out { c, window: None };
    for id in std::iter::once(c.node()).chain(c.other()) {
        if !tl.has(id) {
            let similar = tl.similar(id, 3);
            let hint = if similar.is_empty() {
                format!("use an id from the scene's `nodes` (or a generated one such as `prefab.part` or `svg#part`); `{id}` does not exist")
            } else {
                format!("did you mean `{}`?", similar.join("`, `"))
            };
            return out.fail(
                FailureCode::UnknownNode,
                None,
                json!(id),
                json!(similar),
                format!("node `{id}` is not in the scene"),
                hint,
            );
        }
    }
    let w = c.during().unwrap_or([0.0, tl.duration]);
    if !(w[0].is_finite() && w[1].is_finite()) || w[0] < 0.0 || w[1] < w[0] {
        out.window = Some(w);
        return out.fail(
            FailureCode::EmptyWindow,
            None,
            json!("`during` as [start, end] with 0 <= start <= end"),
            json!(w),
            format!("the window [{}, {}] is empty or negative", w[0], w[1]),
            format!(
                "write `during` as [start, end] seconds within the timeline (0 to {})",
                ft(tl.duration)
            ),
        );
    }
    if c.during().is_some()
        || !matches!(
            c,
            Check::Position(_) | Check::AppearsBefore(_) | Check::Before(_)
        )
    {
        out.window = Some(w);
    }
    let r = tl.window(w);
    let id = c.node();
    let s = tl.samples(id);
    let first = s[r.start];
    let last = s[r.end - 1];
    let (t0, t1) = (tl.times[r.start], tl.times[r.end - 1]);

    match c {
        Check::Moves(m) => {
            let dir = dir_vec(&first, m.direction);
            let d = last.pos - first.pos;
            let along = d.dot(dir);
            let min = m.min_distance.unwrap_or(0.02 * first.frame_h).max(1e-6);
            if along >= min {
                return None;
            }
            let wrong = along < -1e-4 * first.frame_h.max(1.0);
            let did = if d.length() < 1e-6 {
                "did not move".to_string()
            } else if wrong {
                format!(
                    "moved {} by {}",
                    dir_name(opposite(m.direction)),
                    f2(-along)
                )
            } else {
                format!("moved {} by only {}", dir_name(m.direction), f2(along))
            };
            let axis = axis_name(dir)
                .map(|a| {
                    let (sign, ax) = a.split_at(1);
                    let target = first.pos + dir * min;
                    let value = match ax {
                        "x" => target.x,
                        "y" => target.y,
                        _ => target.z,
                    };
                    let cmp = if sign == "+" { "at least" } else { "at most" };
                    format!(
                        " ({} is world {a} here): its world {ax} at {} s must be {cmp} {}",
                        dir_name(m.direction),
                        ft(t1),
                        f2(value)
                    )
                })
                .unwrap_or_default();
            let hint = if d.length() < 1e-6 {
                format!(
                    "`{id}` has no motion {}: add a `position` track on `{id}` (or a parent) with keys at {} and {} s that travel {}{axis}",
                    win(w), ft(t0), ft(t1), dir_name(m.direction)
                )
            } else {
                format!(
                    "change `{id}`'s `position` keys so it travels {} by at least {}{axis}",
                    dir_name(m.direction),
                    f2(min)
                )
            };
            out.fail(
                if wrong {
                    FailureCode::MovedWrongWay
                } else {
                    FailureCode::MovedTooLittle
                },
                None,
                json!({ "direction": m.direction, "min_distance": n(min) }),
                json!({ "distance": n(along), "from": v3(first.pos), "to": v3(last.pos) }),
                format!(
                    "`{id}` should move {} by at least {} {}; it {did} (from {} to {})",
                    dir_name(m.direction),
                    f2(min),
                    win(w),
                    fv(first.pos),
                    fv(last.pos)
                ),
                hint,
            )
        }
        Check::StaysStill(m) => {
            let tol = m.tol.unwrap_or(0.005 * first.frame_h);
            let i = r.clone().find(|&i| (s[i].pos - first.pos).length() > tol)?;
            let drift = (s[i].pos - first.pos).length();
            out.fail(
                FailureCode::NotStill,
                Some(tl.times[i]),
                json!({ "max_drift": n(tol) }),
                json!({ "drift": n(drift), "from": v3(first.pos), "to": v3(s[i].pos) }),
                format!(
                    "`{id}` should stay still {}; by {} s it has moved {} (from {} to {})",
                    win(w),
                    ft(tl.times[i]),
                    f2(drift),
                    fv(first.pos),
                    fv(s[i].pos)
                ),
                format!(
                    "hold `{id}`'s position {}: give its `position` track (and any parent's) equal keys at {} and {} s, or move the motion outside the window",
                    win(w),
                    ft(t0),
                    ft(t1)
                ),
            )
        }
        Check::Planted(p) => {
            let tol = p.tol_px.unwrap_or(4.0);
            let slide = |i: usize| s[i].px(s[i].pos - first.pos, tl.height_px);
            let i = r.clone().find(|&i| slide(i) > tol)?;
            let worst = r.clone().map(slide).fold(0.0, f32::max);
            out.fail(
                FailureCode::FootSlid,
                Some(tl.times[i]),
                json!({ "max_slide_px": n(tol) }),
                json!({ "slide_px": n(worst), "from": v3(first.pos), "to": v3(s[i].pos) }),
                format!(
                    "`{id}` should stay planted {}; by {} s it has slid {} px (up to {} px)",
                    win(w),
                    ft(tl.times[i]),
                    f2(slide(i)),
                    f2(worst)
                ),
                format!(
                    "drive `{id}` with `ik` toward a root-level goal node and give the goal `\"plant\": [[{}, {}]]`, or move the slide outside the window",
                    ft(w[0]),
                    ft(w[1])
                ),
            )
        }
        Check::Reaches(p) => {
            let g = tl.samples(&p.target);
            let tol = p.tol_px.unwrap_or(2.0);
            let gap = |i: usize| s[i].px(g[i].pos - s[i].pos, tl.height_px);
            let i = r.clone().find(|&i| gap(i) > tol)?;
            let worst = r.clone().map(gap).fold(0.0, f32::max);
            out.fail(
                FailureCode::IkUnreached,
                Some(tl.times[i]),
                json!({ "max_gap_px": n(tol) }),
                json!({ "gap_px": n(worst), "end": v3(s[i].pos), "target": v3(g[i].pos) }),
                format!(
                    "`{id}` should reach `{}` {}; at {} s it is {} px short (up to {} px)",
                    p.target,
                    win(w),
                    ft(tl.times[i]),
                    f2(gap(i)),
                    f2(worst)
                ),
                format!(
                    "keep `{}` within the chain's length of its root at {} s (move the goal's keys closer, or lengthen `ik.chain`), and give `{id}` an `ik` with `target` `{}` and no `soft` if it must touch",
                    p.target,
                    ft(tl.times[i]),
                    p.target
                ),
            )
        }
        Check::Attached(p) => {
            let o = tl.samples(&p.to);
            let tol = p.tol_px.unwrap_or(2.0);
            let base = o[r.start].world;
            if base.determinant().abs() < 1e-12 {
                return None;
            }
            let local = base.inverse().transform_point3(first.pos);
            let drift =
                |i: usize| s[i].px(s[i].pos - o[i].world.transform_point3(local), tl.height_px);
            let i = r.clone().find(|&i| drift(i) > tol)?;
            let worst = r.clone().map(drift).fold(0.0, f32::max);
            out.fail(
                FailureCode::Drifted,
                Some(tl.times[i]),
                json!({ "max_drift_px": n(tol) }),
                json!({ "drift_px": n(worst) }),
                format!(
                    "`{id}` should stay attached to `{}` {}; at {} s it has drifted {} px (up to {} px)",
                    p.to,
                    win(w),
                    ft(tl.times[i]),
                    f2(drift(i)),
                    f2(worst)
                ),
                format!(
                    "add `\"constrain\": [{{\"attach\": {{\"to\": \"{}\"}}}}]` to `{id}`, or parent it to `{}`",
                    p.to, p.to
                ),
            )
        }
        Check::Lifts(p) => {
            let min = p.min.unwrap_or(0.02);
            // Height on screen as a fraction of the frame, measured along
            // the camera's up from the start position.
            let h = |i: usize| (s[i].pos - first.pos).dot(s[i].up) / s[i].frame_h.max(1e-6);
            let base = h(r.start).max(h(r.end - 1));
            let (top, peak) = r
                .clone()
                .map(|i| (i, h(i)))
                .fold((r.start, f32::MIN), |a, b| if b.1 > a.1 { b } else { a });
            let rise = peak - base;
            if rise >= min {
                return None;
            }
            let px = |f: f32| f * tl.height_px;
            out.fail(
                FailureCode::LowLift,
                Some(tl.times[top]),
                json!({ "min": n(min), "min_px": n(px(min)) }),
                json!({ "rise": n(rise), "rise_px": n(px(rise)) }),
                format!(
                    "`{id}` should lift at least {} px on screen {}; it rises {} px (highest at {} s)",
                    f2(px(min)),
                    win(w),
                    f2(px(rise)),
                    ft(tl.times[top])
                ),
                format!(
                    "raise the swing: a bigger `lift` in `walk()` (or higher mid-swing keys on `{id}`'s goal), or a later step toward the camera in front views"
                ),
            )
        }
        Check::Position(p) => {
            let at = p.at.unwrap_or(tl.duration);
            let i = tl.at(at);
            let got = s[i].pos;
            let want = Vec3::new(
                p.value.first().copied().unwrap_or(0.0),
                p.value.get(1).copied().unwrap_or(0.0),
                p.value.get(2).copied().unwrap_or(got.z),
            );
            if p.value.len() < 2 || p.value.len() > 3 {
                return out.fail(
                    FailureCode::InvalidChecks,
                    None,
                    json!("`value` as [x, y] or [x, y, z]"),
                    json!(p.value),
                    format!("`position.value` has {} numbers", p.value.len()),
                    "write the position as [x, y] or [x, y, z]".into(),
                );
            }
            let tol = p.tol.unwrap_or(0.01 * s[i].frame_h);
            let off = got - want;
            if off.length() <= tol {
                return None;
            }
            let shown = if p.value.len() == 2 {
                format!("[{}, {}]", f2(got.x), f2(got.y))
            } else {
                fv(got)
            };
            out.fail(
                FailureCode::WrongPosition,
                Some(tl.times[i]),
                json!({ "position": p.value.iter().map(|v| r3(*v as f64)).collect::<Vec<_>>(), "tol": n(tol) }),
                json!({ "position": v3(got), "off_by": v3(off) }),
                format!(
                    "`{id}` should be at [{}] at {} s (within {}); it is at {shown}, off by {}",
                    p.value.iter().map(|v| f2(*v)).collect::<Vec<_>>().join(", "),
                    ft(tl.times[i]),
                    f2(tol),
                    f2(off.length())
                ),
                format!(
                    "move `{id}` by {} at {} s: edit its `position` key at (or last before) that time, or `transform.position` if it has no track; positions here are world, so subtract any parent offset",
                    fv(-off),
                    ft(tl.times[i])
                ),
            )
        }
        Check::Rotates(rt) => {
            let k = match rt.axis {
                RotationAxis::X => 0,
                RotationAxis::Y => 1,
                RotationAxis::Z => 2,
            };
            let delta = last.rot[k] - first.rot[k];
            let tol = rt.tol.unwrap_or(2.0);
            if (delta - rt.degrees).abs() <= tol {
                return None;
            }
            let a0 = first.rot[k];
            out.fail(
                FailureCode::WrongRotation,
                None,
                json!({ "degrees": n(rt.degrees), "axis": rt.axis, "tol": n(tol) }),
                json!({ "degrees": n(delta), "from": n(a0), "to": n(last.rot[k]) }),
                format!(
                    "`{id}` should turn {} degrees about {} {}; it turned {}",
                    f2(rt.degrees),
                    ["x", "y", "z"][k],
                    win(w),
                    f2(delta)
                ),
                format!(
                    "give `{id}` a `rotation` track whose component {k} goes from {} at {} s to {} at {} s",
                    f2(a0),
                    ft(t0),
                    f2(a0 + rt.degrees),
                    ft(t1)
                ),
            )
        }
        Check::Scales(sc) => {
            let (m0, m1) = (mean(first.scale), mean(last.scale));
            let tol = sc.tol.unwrap_or(0.02);
            let (want, got, what) = match (sc.factor, sc.to) {
                (Some(f), None) => {
                    if m0.abs() < 1e-6 {
                        return out.fail(
                            FailureCode::WrongScale,
                            None,
                            json!({ "factor": n(f) }),
                            json!({ "from": n(m0), "to": n(m1) }),
                            format!("`{id}` starts {} at scale 0, so a factor is undefined", win(w)),
                            format!("check the end scale instead: {{\"scales\": {{\"node\": \"{id}\", \"to\": {}}}}}", f2(m1)),
                        );
                    }
                    (f, m1 / m0, "factor")
                }
                (None, Some(t)) => (t, m1, "to"),
                _ => {
                    return out.fail(
                        FailureCode::InvalidChecks,
                        None,
                        json!("exactly one of `factor` or `to`"),
                        json!({ "factor": sc.factor, "to": sc.to }),
                        "`scales` needs exactly one of `factor` or `to`".into(),
                        "use `factor` for a relative change (2 doubles) or `to` for the end scale"
                            .into(),
                    )
                }
            };
            if (got - want).abs() <= tol * want.abs().max(1e-3) {
                return None;
            }
            out.fail(
                FailureCode::WrongScale,
                None,
                json!({ what: n(want), "tol": n(tol) }),
                json!({ what: n(got), "from": n(m0), "to": n(m1) }),
                format!(
                    "`{id}`'s scale should change {} {} {}; it went from {} to {}",
                    if what == "factor" {
                        "by a factor of"
                    } else {
                        "to"
                    },
                    f2(want),
                    win(w),
                    f2(m0),
                    f2(m1)
                ),
                format!(
                    "set `{id}`'s `scale` key at {} s to {} (uniform), with the start key at {} s",
                    ft(t1),
                    f2(if what == "factor" { m0 * want } else { want }),
                    ft(t0)
                ),
            )
        }
        Check::Visible(_) => {
            let i = r.clone().find(|&i| !s[i].shown())?;
            out.fail(
                FailureCode::NotVisible,
                Some(tl.times[i]),
                json!({ "shown": true }),
                json!({ "opacity": n(s[i].opacity) }),
                format!(
                    "`{id}` should be shown {}; at {} s its opacity is {}",
                    win(w),
                    ft(tl.times[i]),
                    f2(s[i].opacity)
                ),
                format!(
                    "keep `{id}` shown {}: check `visible`, `show_when`, its `opacity` keys and its parents' opacity",
                    win(w)
                ),
            )
        }
        Check::Hidden(_) => {
            let i = r.clone().find(|&i| s[i].shown())?;
            out.fail(
                FailureCode::NotHidden,
                Some(tl.times[i]),
                json!({ "shown": false }),
                json!({ "opacity": n(s[i].opacity) }),
                format!(
                    "`{id}` should be hidden {}; at {} s its opacity is {}",
                    win(w),
                    ft(tl.times[i]),
                    f2(s[i].opacity)
                ),
                format!(
                    "hide `{id}` {}: an `opacity` key of 0 (hold it with a second key), or `visible: false` with a later key revealing it",
                    win(w)
                ),
            )
        }
        Check::FadesIn(_) | Check::FadesOut(_) => {
            let fade_in = matches!(c, Check::FadesIn(_));
            let (o0, o1) = (first.opacity, last.opacity);
            let ok = if fade_in {
                o0 <= 0.1 && o1 >= 0.9
            } else {
                o0 >= 0.9 && o1 <= 0.1
            };
            if ok {
                return None;
            }
            let (a, b) = if fade_in { (0, 1) } else { (1, 0) };
            out.fail(
                if fade_in {
                    FailureCode::NotFadingIn
                } else {
                    FailureCode::NotFadingOut
                },
                None,
                json!({ "from": a, "to": b }),
                json!({ "from": n(o0), "to": n(o1) }),
                format!(
                    "`{id}` should fade {} {}; its opacity goes from {} to {}",
                    if fade_in { "in" } else { "out" },
                    win(w),
                    f2(o0),
                    f2(o1)
                ),
                format!(
                    "add an `opacity` track on `{id}` with {{\"t\": {}, \"value\": {a}}} and {{\"t\": {}, \"value\": {b}}} (and check parents' opacity)",
                    ft(t0),
                    ft(t1)
                ),
            )
        }
        Check::AppearsBefore(p) => {
            let o = tl.samples(&p.other);
            let Some(ta) = first_shown(tl, s) else {
                return out.fail(
                    FailureCode::NeverAppears,
                    None,
                    json!({ "appears": true }),
                    json!({ "appears": false }),
                    format!("`{id}` is never shown, so it cannot appear before `{}`", p.other),
                    format!("show `{id}` at some point: check `visible`, its opacity keys and its parents"),
                );
            };
            let tb = first_shown(tl, o)?;
            if ta < tb && ta + p.gap <= tb + 1e-9 {
                return None;
            }
            out.fail(
                FailureCode::AppearsTooLate,
                Some(ta),
                json!({ "appears_by": r3(tb - p.gap) }),
                json!({ "appears_at": r3(ta), "other_appears_at": r3(tb) }),
                format!(
                    "`{id}` should appear before `{}`{}; it appears at {} s and `{}` at {} s",
                    p.other,
                    if p.gap > 0.0 { format!(" by {} s", ft(p.gap)) } else { String::new() },
                    ft(ta),
                    p.other,
                    ft(tb)
                ),
                format!(
                    "reveal `{id}` before {} s (opacity or visibility keys), or hold `{}` hidden until after {} s",
                    ft((tb - p.gap).max(0.0)),
                    p.other,
                    ft(ta + p.gap.max(1.0 / 60.0))
                ),
            )
        }
        Check::Before(p) => {
            let o = tl.samples(&p.other);
            let (Some(a), Some(b)) = (motion_span(tl, s), motion_span(tl, o)) else {
                let still = if motion_span(tl, s).is_none() {
                    id
                } else {
                    p.other.as_str()
                };
                return out.fail(
                    FailureCode::NoMotion,
                    None,
                    json!("both nodes animate"),
                    json!({ "still": still }),
                    format!("`{still}` never animates, so there is no order to check"),
                    format!("add a track on `{still}` (position, rotation, scale or opacity)"),
                );
            };
            if a.1 + p.gap <= b.0 + 1e-9 {
                return None;
            }
            out.fail(
                FailureCode::MotionOutOfOrder,
                Some(b.0),
                json!({ "ends_by": r3(b.0 - p.gap) }),
                json!({ "node_animates": [r3(a.0), r3(a.1)], "other_animates": [r3(b.0), r3(b.1)] }),
                format!(
                    "`{id}` should finish animating before `{}` starts{}; `{id}` animates [{}, {}] s and `{}` [{}, {}] s",
                    p.other,
                    if p.gap > 0.0 { format!(" (gap {} s)", ft(p.gap)) } else { String::new() },
                    ft(a.0), ft(a.1), p.other, ft(b.0), ft(b.1)
                ),
                format!(
                    "shift `{}`'s keys to start at or after {} s, or make `{id}`'s keys end by {} s",
                    p.other,
                    ft(a.1 + p.gap),
                    ft(b.0 - p.gap)
                ),
            )
        }
        Check::Overlaps(ov) | Check::DoesNotOverlap(ov) => {
            let o = tl.samples(&ov.other);
            let touch =
                |i: usize| s[i].shown() && o[i].shown() && s[i].bounds().touches(&o[i].bounds());
            let rects =
                |i: usize| json!({ "node": s[i].bounds().round(), "other": o[i].bounds().round() });
            if matches!(c, Check::DoesNotOverlap(_)) {
                let i = r.clone().find(|&i| touch(i))?;
                let (a, b) = (s[i].bounds(), o[i].bounds());
                let dx = a.max.x.min(b.max.x) - a.min.x.max(b.min.x);
                let dy = a.max.y.min(b.max.y) - a.min.y.max(b.min.y);
                return out.fail(
                    FailureCode::UnexpectedOverlap,
                    Some(tl.times[i]),
                    json!({ "overlap": false }),
                    json!({ "bounds": rects(i), "overlap_frac": [r3(dx as f64), r3(dy as f64)] }),
                    format!(
                        "`{id}` and `{}` should not touch {}; at {} s their on-screen bounds overlap by {} x {} of the frame",
                        ov.other, win(w), ft(tl.times[i]), f2(dx), f2(dy)
                    ),
                    format!(
                        "separate them at {} s: move `{id}` or `{}` apart by at least {} world units, shrink one, or move one's motion to another time",
                        ft(tl.times[i]),
                        ov.other,
                        f2(dx.min(dy) * s[i].frame_h * if dx < dy { tl.aspect } else { 1.0 })
                    ),
                );
            }
            let fail_at = if ov.throughout {
                r.clone().find(|&i| !touch(i))
            } else if r.clone().any(touch) {
                None
            } else {
                Some(r.start)
            };
            let i = fail_at?;
            let closest = r
                .clone()
                .min_by(|&a, &b| {
                    gap(&s[a].bounds(), &o[a].bounds())
                        .total_cmp(&gap(&s[b].bounds(), &o[b].bounds()))
                })
                .unwrap_or(i);
            let at = if ov.throughout { i } else { closest };
            let g = gap(&s[at].bounds(), &o[at].bounds());
            let hidden = !s[at].shown() || !o[at].shown();
            out.fail(
                FailureCode::NoOverlap,
                Some(tl.times[at]),
                json!({ "overlap": if ov.throughout { "throughout" } else { "at least once" } }),
                json!({ "bounds": rects(at), "gap_frac": r3(g as f64), "both_shown": !hidden }),
                format!(
                    "`{id}` and `{}` should touch {} {}; {} at {} s {}",
                    ov.other,
                    if ov.throughout { "throughout" } else { "at some point" },
                    win(w),
                    if ov.throughout { "they don't" } else { "they never do; the closest is" },
                    ft(tl.times[at]),
                    if hidden { "(one of them is hidden)".to_string() } else { format!("with a gap of {} of the frame", f2(g)) }
                ),
                format!(
                    "move `{id}` toward `{}` by about {} world units at {} s (bounds as frame fractions [x0, y0, x1, y1] are in `actual`)",
                    ov.other,
                    f2(g * s[at].frame_h * tl.aspect.max(1.0)),
                    ft(tl.times[at])
                ),
            )
        }
        Check::Relative(rel) => {
            let o = tl.samples(&rel.other);
            let ok = |i: usize| {
                let (a, b) = (s[i].bounds().center(), o[i].bounds().center());
                match rel.side {
                    SideOf::RightOf => a.x > b.x,
                    SideOf::LeftOf => a.x < b.x,
                    SideOf::Above => a.y < b.y,
                    SideOf::Below => a.y > b.y,
                    SideOf::InFront => s[i].depth < o[i].depth,
                    SideOf::Behind => s[i].depth > o[i].depth,
                }
            };
            let i = r.clone().find(|&i| !ok(i))?;
            let (a, b) = (s[i].bounds().center(), o[i].bounds().center());
            let side = serde_json::to_value(rel.side)
                .ok()
                .and_then(|v| v.as_str().map(str::to_owned))
                .unwrap_or_default()
                .replace('_', " ");
            let (actual, hint) = match rel.side {
                SideOf::RightOf | SideOf::LeftOf => (
                    json!({ "x": r3(a.x as f64), "other_x": r3(b.x as f64) }),
                    format!(
                        "move `{id}` {} past `{}` by more than {} world units at {} s (screen x as frame fractions: {} vs {})",
                        if rel.side == SideOf::RightOf { "right" } else { "left" },
                        rel.other,
                        f2((a.x - b.x).abs() * s[i].frame_h * tl.aspect),
                        ft(tl.times[i]), f2(a.x), f2(b.x)
                    ),
                ),
                SideOf::Above | SideOf::Below => (
                    json!({ "y": r3(a.y as f64), "other_y": r3(b.y as f64) }),
                    format!(
                        "move `{id}` {} `{}` by more than {} world units at {} s (screen y from the top as frame fractions: {} vs {})",
                        if rel.side == SideOf::Above { "above" } else { "below" },
                        rel.other,
                        f2((a.y - b.y).abs() * s[i].frame_h),
                        ft(tl.times[i]), f2(a.y), f2(b.y)
                    ),
                ),
                SideOf::InFront | SideOf::Behind => (
                    json!({ "depth": n(s[i].depth), "other_depth": n(o[i].depth) }),
                    format!(
                        "move `{id}` {} the camera than `{}` (depths {} vs {}); in 2D raise or lower its `layer`",
                        if rel.side == SideOf::InFront { "closer to" } else { "further from" },
                        rel.other, f2(s[i].depth), f2(o[i].depth)
                    ),
                ),
            };
            out.fail(
                FailureCode::WrongSide,
                Some(tl.times[i]),
                json!({ "side": rel.side }),
                actual,
                format!(
                    "`{id}` should be {side} `{}` {}; at {} s it is not",
                    rel.other,
                    win(w),
                    ft(tl.times[i])
                ),
                hint,
            )
        }
        Check::StaysInFrame(f) => {
            let m = f.margin;
            let out_by = |r: &Rect| {
                [
                    ("left", m - r.min.x),
                    ("top", m - r.min.y),
                    ("right", r.max.x - (1.0 - m)),
                    ("bottom", r.max.y - (1.0 - m)),
                ]
            };
            let i = r.clone().find(|&i| {
                s[i].shown()
                    && (s[i].behind || out_by(&s[i].bounds()).iter().any(|(_, d)| *d > 1e-4))
            })?;
            let b = s[i].bounds();
            if s[i].behind {
                return out.fail(
                    FailureCode::OutOfFrame,
                    Some(tl.times[i]),
                    json!({ "in_frame": true, "margin": n(m) }),
                    json!({ "behind_camera": true }),
                    format!(
                        "`{id}` is partly behind the camera at {} s",
                        ft(tl.times[i])
                    ),
                    format!(
                        "move `{id}` in front of the camera at {} s, or move the camera back",
                        ft(tl.times[i])
                    ),
                );
            }
            let edges: Vec<_> = out_by(&b).into_iter().filter(|(_, d)| *d > 1e-4).collect();
            let worst = edges.iter().map(|(_, d)| *d).fold(0.0, f32::max);
            let names: Vec<_> = edges.iter().map(|(e, _)| *e).collect();
            out.fail(
                FailureCode::OutOfFrame,
                Some(tl.times[i]),
                json!({ "in_frame": true, "margin": n(m) }),
                json!({ "bounds": b.round(), "edges": names }),
                format!(
                    "`{id}` should stay in frame {}; at {} s it crosses the {} edge by {} of the frame",
                    win(w), ft(tl.times[i]), names.join(" and "), f2(worst)
                ),
                format!(
                    "move `{id}` about {} world units away from the {} edge at {} s, scale it down, or widen the camera (bounds as frame fractions [x0, y0, x1, y1] are in `actual`)",
                    f2(worst * s[i].frame_h * if names.iter().any(|e| *e == "left" || *e == "right") { tl.aspect } else { 1.0 }),
                    names.join(" and "),
                    ft(tl.times[i])
                ),
            )
        }
        Check::Color(cc) => {
            let tol = cc.tol.unwrap_or(0.06);
            let diff = |x: &Sample| {
                (x.color.r - cc.value.r)
                    .abs()
                    .max((x.color.g - cc.value.g).abs())
                    .max((x.color.b - cc.value.b).abs())
            };
            let i = match cc.at {
                Some(at) => {
                    out.window = None;
                    Some(tl.at(at)).filter(|&i| diff(&s[i]) > tol)
                }
                None => r.clone().find(|&i| diff(&s[i]) > tol),
            }?;
            out.fail(
                FailureCode::WrongColor,
                Some(tl.times[i]),
                json!({ "color": hex(cc.value), "tol": n(tol) }),
                json!({ "color": hex(s[i].color) }),
                format!(
                    "`{id}` should be {} at {} s; it is {}",
                    hex(cc.value), ft(tl.times[i]), hex(s[i].color)
                ),
                format!(
                    "set `{id}`'s color to {}: its `color` field, a `color` track key at {} s, or its material's `color`",
                    hex(cc.value), ft(tl.times[i])
                ),
            )
        }
    }
}

/// JSON Schemas for the checks document and the report, `(file, schema)`.
pub fn schemas() -> Vec<(&'static str, Value)> {
    fn generate<T: schemars::JsonSchema>(file: &str, title: &str, description: &str) -> Value {
        let generator = schemars::generate::SchemaSettings::draft2020_12().into_generator();
        let mut v = generator.into_root_schema_for::<T>().to_value();
        if let Value::Object(map) = &mut v {
            map.insert(
                "$id".into(),
                Value::String(format!("{}/{file}", motion_sdk_spec::schema::SCHEMA_BASE)),
            );
            map.insert("title".into(), Value::String(title.into()));
            map.insert("description".into(), Value::String(description.into()));
        }
        v
    }
    vec![
        (
            "checks.schema.json",
            generate::<Checks>(
                "checks.schema.json",
                "Motion SDK Checks",
                "Expectations about a scene's motion, checked by `motion-sdk verify`",
            ),
        ),
        (
            "self-check.schema.json",
            generate::<SelfCheckReport>(
                "self-check.schema.json",
                "Motion SDK Self-Check Report",
                "Mesh topology, placement and camera diagnostics with fixes, from `motion-sdk check --json`",
            ),
        ),
        (
            "trace.schema.json",
            generate::<TraceData>(
                "trace.schema.json",
                "Motion SDK Verify Trace",
                "The sampled timeline for custom checks, from `motion-sdk verify --trace`",
            ),
        ),
        (
            "verify-report.schema.json",
            generate::<VerifyReport>(
                "verify-report.schema.json",
                "Motion SDK Verify Report",
                "Failed checks with expected versus actual, time window and a fix hint",
            ),
        ),
    ]
}
