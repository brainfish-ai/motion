//! Film lint: editing and staging mistakes in a film, found on the
//! evaluated timeline without a GPU. Each issue names the shot, a JSON
//! Pointer and a concrete fix, like validation issues.
//!
//! Subjects are the takes the film helpers make (`<actor>__<scene>_<shot>`
//! root nodes; the actor is the part before `__`), the glowing parts inside
//! them, and nodes shots `follow`. The checks:
//!
//! - `screen_direction_flip`: an actor crosses the frame one way, then the
//!   other way right after the cut.
//! - `freeze_frame`, `reverse_action`: remaps that read as a stalled or
//!   rewound film.
//! - `ramp_inside_dip`: a speed ramp spends its fastest motion while a dip
//!   hides the frame.
//! - `rushed_ending`: a film of three shots or more ends on a shot under
//!   3.5 s.
//! - `dissolve_same_subject`: a dissolve between two shots of the same
//!   actor (or set) shows two heads, or two suns, at once.
//! - `landmark_jump`: a glowing landmark (sun, lamp) jumps across the frame
//!   at a cut although the camera looks the same way.
//! - `continuity_pop`, `pose_pop`: an actor jumps place or pose at a hard
//!   cut inside one set.
//! - `jump_cut`: a hard cut inside one set that turns the view of an actor
//!   by under 30° and changes its size by under 2x.
//! - `void_in_frame`: camera rays that hit no geometry against a dark
//!   background (the black void past the set).
//! - `dof_misses_subject`: depth of field focuses far from the subject.
//! - `glide`: an actor travels with nothing in it moving like a walk.
//! - `subject_cropped`: an actor cut by the left, right or top edge.
//! - `headroom`: the top of an actor (its head) cut off short of an
//!   extreme close-up.
//! - `static_shot`: a near-static shot (no camera or subject motion).
//! - `parts_intersect`: rim-glowing parts of one rigid shape cut through each
//!   other, so the seam shows.
//! - `tinted_reflections`: the neon `night` reflection map tints grazing
//!   surfaces magenta and cyan.
//! - `no_shadow_key`: a shot no light shadows (no direction, floating
//!   subjects).
//!
//! Validation issues (light and texture limits, wet surfaces, ...) are
//! included too. `motion-sdk film lint --render` adds measured checks from
//! low-resolution renders (void, sparkles, occlusion, motion).

use std::collections::{BTreeMap, BTreeSet};

use glam::{Mat4, Vec2, Vec3, Vec4};
use motion_sdk_core::{CameraState, Evaluator, FrameState, NodeIndex};
use motion_sdk_spec::film::{shot_posts, shot_starts, transition_span};
use motion_sdk_spec::{Background, Color, Light, Scene, ShotTransition};
use serde::{Deserialize, Serialize};

use crate::sample::local_bounds;

/// Lint result for a film.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FilmLint {
    pub shots: Vec<ShotLint>,
    pub issues: Vec<LintIssue>,
}

/// What the lint saw in one shot.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ShotLint {
    pub index: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    pub start: f64,
    pub duration: f64,
    /// Subjects on screen at some point of the shot.
    pub subjects: Vec<String>,
    /// Largest share of the frame (start, middle, end) where camera rays
    /// hit no geometry against a dark background. `None` when models
    /// (no bounds) are on screen.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub void: Option<f32>,
    /// Measured on renders (`film lint --render`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub render: Option<ShotRender>,
}

/// Measurements from low-resolution renders of a shot.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ShotRender {
    /// Frames measured.
    pub frames: u32,
    /// Largest share of a frame showing no geometry over a dark background.
    pub void: f32,
    /// Isolated bright specks per frame (mean), and the most in one frame.
    pub sparkles: f32,
    pub sparkles_max: u32,
    /// Mean luma (0..1) and its standard deviation (contrast).
    pub mean: f32,
    pub contrast: f32,
    /// Mean absolute luma change between frames, per second.
    pub motion: f32,
    /// Per subject: the largest share hidden behind other geometry.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub occluded: BTreeMap<String, f32>,
}

/// One finding.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct LintIssue {
    pub code: String,
    /// `warning` or `error`.
    pub severity: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shot: Option<usize>,
    /// Record (timeline) time, seconds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub t: Option<f64>,
    pub path: String,
    pub message: String,
    pub fix: String,
}

impl LintIssue {
    pub fn warn(
        code: &str,
        shot: Option<usize>,
        path: String,
        message: String,
        fix: String,
    ) -> Self {
        Self {
            code: code.into(),
            severity: "warning".into(),
            shot,
            t: None,
            path,
            message,
            fix,
        }
    }
}

impl std::fmt::Display for LintIssue {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let at = self.shot.map(|k| format!(" shot {k}")).unwrap_or_default();
        write!(
            f,
            "{}[{}]{at} {}: {} (fix: {})",
            self.severity, self.code, self.path, self.message, self.fix
        )
    }
}

/// A subject: a take root, a glowing part of a take, or a followed node.
#[derive(Debug, Clone, PartialEq)]
pub struct Subject {
    pub id: String,
    /// Same across takes: the actor (`moss`) or actor and part (`moss/heart`).
    pub actor: String,
    /// The node and its descendants that have a size.
    pub parts: Vec<String>,
    /// A whole take (not a part of one).
    pub take: bool,
    /// Every part has a known size (glTF models have none until loaded).
    pub sized: bool,
}

/// Subjects of a scene, from its expanded nodes.
pub fn subjects(scene: &Scene) -> Vec<Subject> {
    let s = scene.expanded().into_owned();
    let mut kids: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
    for (id, n) in &s.nodes {
        if let Some(p) = &n.parent {
            kids.entry(p.as_str()).or_default().push(id.as_str());
        }
    }
    let parts = |root: &str| -> Vec<String> {
        let mut out = Vec::new();
        let mut stack = vec![root];
        while let Some(id) = stack.pop() {
            if let Some(n) = s.nodes.get(id) {
                let model = n
                    .mesh
                    .as_ref()
                    .is_some_and(|m| matches!(m.geometry, motion_sdk_spec::Geometry::Model(_)));
                if (model || local_bounds(n).is_some())
                    && n.particles.is_none()
                    && !motion_sdk_spec::staging::is_staging_node(id)
                {
                    out.push(id.to_string());
                }
            }
            stack.extend(kids.get(id).into_iter().flatten().copied());
        }
        out
    };
    let mut out = Vec::new();
    for id in s.nodes.keys() {
        if id.matches("__").count() != 1 {
            continue;
        }
        let actor = id.split("__").next().unwrap_or(id).to_string();
        out.push(Subject {
            id: id.clone(),
            actor: actor.clone(),
            parts: parts(id),
            take: true,
            sized: true,
        });
        let mut glowing: BTreeMap<String, Vec<String>> = BTreeMap::new();
        for p in parts(id) {
            let glows = s
                .nodes
                .get(&p)
                .and_then(|n| n.material())
                .and_then(|m| s.materials.get(m))
                .is_some_and(|m| {
                    let r = m.resolve();
                    r.emissive_intensity > 0.0 && lum(r.emissive) > 0.05
                });
            if glows && p != *id {
                let part = p.rsplit("__").next().unwrap_or(&p);
                let stem = part.split(['_', '.']).next().unwrap_or(part);
                let stem = stem.trim_end_matches(|c: char| c.is_ascii_digit());
                let stem = if stem.is_empty() { part } else { stem }.to_string();
                glowing.entry(stem).or_default().push(p.clone());
            }
        }
        for (stem, parts) in glowing {
            out.push(Subject {
                id: format!("{id}__{stem}"),
                actor: format!("{actor}/{stem}"),
                parts,
                take: false,
                sized: true,
            });
        }
    }
    if out.is_empty() {
        let followed: BTreeSet<&str> = s.shots.iter().filter_map(|x| x.follow.as_deref()).collect();
        for id in followed {
            if s.nodes.contains_key(id) {
                out.push(Subject {
                    id: id.to_string(),
                    actor: id.to_string(),
                    parts: parts(id),
                    take: true,
                    sized: true,
                });
            }
        }
    }
    for sub in &mut out {
        sub.sized = !sub.parts.is_empty()
            && sub
                .parts
                .iter()
                .all(|p| s.nodes.get(p).and_then(local_bounds).is_some());
    }
    out
}

fn lum(c: Color) -> f32 {
    0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
}

struct Snap {
    t: f64,
    u: f64,
    cam: CameraState,
    vp: Mat4,
    world: Vec<Mat4>,
    visible: Vec<bool>,
    local: Vec<(Vec3, Vec3)>,
}

struct Ctx<'a> {
    scene: &'a Scene,
    expanded: Scene,
    index: BTreeMap<String, NodeIndex>,
    bounds: Vec<Option<[Vec3; 2]>>,
    model: Vec<bool>,
    parents: Vec<Option<NodeIndex>>,
    subjects: Vec<Subject>,
    shots: Vec<Vec<Snap>>,
    aspect: f32,
}

/// Samples per second of shot time.
const RATE: f64 = 8.0;

fn project(vp: &Mat4, p: Vec3) -> (Vec2, bool) {
    let c = *vp * Vec4::new(p.x, p.y, p.z, 1.0);
    let behind = c.w <= 1e-6;
    let w = if behind { 1e-6 } else { c.w };
    (
        Vec2::new((c.x / w + 1.0) * 0.5, (1.0 - c.y / w) * 0.5),
        behind,
    )
}

impl Ctx<'_> {
    fn sample(scene: &Scene) -> Ctx<'_> {
        let expanded = scene.expanded().into_owned();
        let mut eval = Evaluator::new(scene);
        let graph = eval.graph().clone();
        let index: BTreeMap<String, NodeIndex> = graph
            .ids
            .iter()
            .enumerate()
            .map(|(i, id)| (id.clone(), i as NodeIndex))
            .collect();
        let node = |i: usize| graph.node(&expanded, i as NodeIndex);
        let bounds: Vec<Option<[Vec3; 2]>> = (0..graph.len())
            .map(|i| {
                node(i)
                    .filter(|n| n.particles.is_none())
                    .and_then(local_bounds)
            })
            .collect();
        // Models whose size is unknown until loaded.
        let model = (0..graph.len())
            .map(|i| {
                node(i)
                    .and_then(|n| n.mesh.as_ref())
                    .is_some_and(|m| matches!(m.geometry, motion_sdk_spec::Geometry::Model(_)))
                    && bounds[i].is_none()
            })
            .collect();
        let aspect = scene.canvas.width.max(1) as f32 / scene.canvas.height.max(1) as f32;
        let starts = shot_starts(&scene.shots);
        let mut frame = FrameState::default();
        let mut shots = Vec::new();
        for (k, shot) in scene.shots.iter().enumerate() {
            eval.set_film_shot(Some(k));
            let d = shot.duration.max(0.0);
            let n = (d * RATE).ceil().max(1.0) as usize;
            let mut snaps = Vec::with_capacity(n + 1);
            for i in 0..=n {
                let u = (i as f64 / RATE).min((d - 1e-3).max(0.0));
                let t = starts[k] + u;
                eval.evaluate_into(t, &mut frame);
                let cam = frame
                    .camera
                    .unwrap_or_else(|| CameraState::from_spec(&expanded.camera));
                let vp = cam.projection(aspect) * cam.view();
                snaps.push(Snap {
                    t,
                    u,
                    cam,
                    vp,
                    world: frame.world.clone(),
                    visible: frame
                        .world_visible
                        .iter()
                        .zip(&frame.world_opacity)
                        .zip(&frame.world)
                        .map(|((v, o), m)| *v && *o > 0.01 && m.determinant().abs() > 1e-9)
                        .collect(),
                    local: frame
                        .local
                        .iter()
                        .map(|l| (l.position, l.rotation))
                        .collect(),
                });
            }
            shots.push(snaps);
        }
        eval.set_film_shot(None);
        Ctx {
            parents: graph.parents.clone(),
            subjects: subjects(scene),
            scene,
            expanded,
            index,
            bounds,
            model,
            shots,
            aspect,
        }
    }

    /// Screen rect of a subject in a snap (frame fractions), if shown.
    fn rect(&self, s: &Subject, snap: &Snap) -> Option<(Vec2, Vec2)> {
        let mut r: Option<(Vec2, Vec2)> = None;
        for p in &s.parts {
            let Some(&i) = self.index.get(p) else {
                continue;
            };
            let i = i as usize;
            if !snap.visible[i] {
                continue;
            }
            let Some([lo, hi]) = self.bounds[i] else {
                continue;
            };
            for c in 0..8 {
                let corner = Vec3::new(
                    if c & 1 == 0 { lo.x } else { hi.x },
                    if c & 2 == 0 { lo.y } else { hi.y },
                    if c & 4 == 0 { lo.z } else { hi.z },
                );
                let (q, behind) = project(&snap.vp, snap.world[i].transform_point3(corner));
                if behind {
                    continue;
                }
                r = Some(match r {
                    None => (q, q),
                    Some((a, b)) => (a.min(q), b.max(q)),
                });
            }
        }
        r
    }

    fn on_screen(&self, s: &Subject, snap: &Snap) -> bool {
        self.rect(s, snap)
            .is_some_and(|(a, b)| a.x < 1.0 && b.x > 0.0 && a.y < 1.0 && b.y > 0.0)
    }

    fn pos(&self, id: &str, snap: &Snap) -> Option<Vec3> {
        let i = *self.index.get(id)? as usize;
        Some(snap.world[i].w_axis.truncate())
    }

    /// Subjects on screen anywhere in `snaps`.
    fn seen<'s>(&'s self, snaps: &[Snap]) -> Vec<&'s Subject> {
        self.subjects
            .iter()
            .filter(|s| snaps.iter().any(|x| self.on_screen(s, x)))
            .collect()
    }

    fn tail(&self, k: usize, secs: f64) -> &[Snap] {
        let v = &self.shots[k];
        let d = self.scene.shots[k].duration;
        let from = v.partition_point(|s| s.u < d - secs);
        &v[from.min(v.len().saturating_sub(1))..]
    }

    fn head(&self, k: usize, secs: f64) -> &[Snap] {
        let v = &self.shots[k];
        let to = v.partition_point(|s| s.u <= secs);
        &v[..to.max(1).min(v.len())]
    }

    /// Ids of the non-take nodes a shot owns (its set).
    fn set_of(&self, k: usize) -> BTreeSet<&str> {
        self.scene.shots[k]
            .nodes
            .iter()
            .filter(|id| !id.contains("__"))
            .map(String::as_str)
            .collect()
    }

    fn dark_background(&self) -> bool {
        dark_background(self.scene)
    }

    /// Share of a grid of camera rays that hit nothing.
    fn void(&self, snap: &Snap) -> Option<f32> {
        let inv = snap.vp.inverse();
        let drawn: Vec<usize> = (0..self.bounds.len())
            .filter(|&i| snap.visible[i] && (self.bounds[i].is_some() || self.model[i]))
            .collect();
        if drawn.iter().any(|&i| self.model[i]) {
            return None;
        }
        let boxes: Vec<(Mat4, Vec3, Vec3)> = drawn
            .iter()
            .filter_map(|&i| {
                let [lo, hi] = self.bounds[i]?;
                let pad = Vec3::splat(1e-3);
                Some((snap.world[i].inverse(), lo - pad, hi + pad))
            })
            .collect();
        let (cols, rows) = (24, 14);
        let mut empty = 0;
        for y in 0..rows {
            for x in 0..cols {
                let ndc = Vec2::new(
                    (x as f32 + 0.5) / cols as f32 * 2.0 - 1.0,
                    1.0 - (y as f32 + 0.5) / rows as f32 * 2.0,
                );
                let near = inv.project_point3(ndc.extend(0.0));
                let far = inv.project_point3(ndc.extend(1.0));
                let hit = boxes.iter().any(|(m, lo, hi)| {
                    let o = m.transform_point3(near);
                    let d = m.transform_point3(far) - o;
                    slab(o, d, *lo, *hi)
                });
                if !hit {
                    empty += 1;
                }
            }
        }
        Some(empty as f32 / (cols * rows) as f32)
    }
}

/// Whether empty frame shows as a void: a dark (or transparent) flat
/// background rather than a sky.
pub fn dark_background(scene: &Scene) -> bool {
    match &scene.environment.background {
        Background::Solid(c) => lum(*c) < 0.25,
        Background::LinearGradient { from, to, .. } => lum(*from).max(lum(*to)) < 0.25,
        Background::RadialGradient { inner, outer } => lum(*inner).max(lum(*outer)) < 0.25,
        Background::Transparent => true,
        Background::Sky(_) => false,
    }
}

/// Specks per megapixel per frame above which a shot sparkles.
pub const SPARKLES_PER_MEGAPIXEL: f32 = 250.0;
/// Mean luma change per second below which a rendered shot is static.
pub const STATIC_MOTION: f32 = 0.0008;

/// Issues from the measured `render` of each shot: void, sparkles,
/// occluded subjects and static shots (when the static check missed them).
pub fn render_issues(lint: &mut FilmLint, pixels: u32) {
    let mp = pixels.max(1) as f32 / 1e6;
    for s in &lint.shots {
        let Some(r) = &s.render else { continue };
        let k = s.index;
        let has = |code: &str| {
            lint.issues
                .iter()
                .any(|i| i.code == code && i.shot == Some(k))
        };
        let mut add = Vec::new();
        if r.void > 0.1 && !has("void_in_frame") {
            add.push(void_issue(k, r.void, "of the frame shows no geometry"));
        }
        if r.sparkles / mp > SPARKLES_PER_MEGAPIXEL {
            add.push(LintIssue::warn(
                "sparkles",
                Some(k),
                format!("/shots/{k}"),
                format!("{:.0} isolated bright specks per frame (up to {}): sharp highlights on bumpy surfaces alias into fireflies", r.sparkles, r.sparkles_max),
                "raise roughness or lower `bump`/normal strength on the sparkling surfaces; keep rain `wet` on up-facing surfaces (the default) instead of `wet_surfaces: \"all\"`".into(),
            ));
        }
        for (id, occ) in &r.occluded {
            if *occ > 0.5 {
                add.push(LintIssue::warn(
                    "subject_occluded",
                    Some(k),
                    format!("/shots/{k}/camera"),
                    format!("`{id}` is {:.0}% hidden behind other geometry on average", occ * 100.0),
                    format!("move the camera or the blocking geometry so `{id}` reads, or cut to an angle that shows it"),
                ));
            }
        }
        if r.frames >= 2 && r.motion < STATIC_MOTION && s.duration >= 1.5 && !has("static_shot") {
            add.push(LintIssue::warn(
                "static_shot",
                Some(k),
                format!("/shots/{k}"),
                format!("the rendered frames barely change ({:.4} luma per second) over {:.1}s", r.motion, s.duration),
                format!("add a slow push-in (`\"to\"` on /shots/{k}) or give the subject an action, or shorten the shot"),
            ));
        }
        lint.issues.extend(add);
    }
}

/// Does the segment `o + s d` (s in 0..1) cross the box?
fn slab(o: Vec3, d: Vec3, lo: Vec3, hi: Vec3) -> bool {
    let (mut t0, mut t1) = (0.0f32, 1.0f32);
    for k in 0..3 {
        if d[k].abs() < 1e-9 {
            if o[k] < lo[k] || o[k] > hi[k] {
                return false;
            }
            continue;
        }
        let (a, b) = ((lo[k] - o[k]) / d[k], (hi[k] - o[k]) / d[k]);
        t0 = t0.max(a.min(b));
        t1 = t1.min(a.max(b));
        if t0 > t1 {
            return false;
        }
    }
    true
}

fn wrap(a: f32) -> f32 {
    (a + 180.0).rem_euclid(360.0) - 180.0
}

/// Lint a film. Scenes without shots get only validation issues.
pub fn lint(scene: &Scene) -> FilmLint {
    let mut issues: Vec<LintIssue> = Vec::new();
    if let Ok(v) = serde_json::to_value(scene) {
        let report = motion_sdk_spec::validate_value(&v, motion_sdk_spec::Mode::Final).report;
        for i in report.issues {
            if i.code == "unused" {
                continue;
            }
            issues.push(LintIssue {
                severity: if i.severity == motion_sdk_spec::Severity::Error {
                    "error".into()
                } else {
                    "warning".into()
                },
                code: i.code,
                shot: None,
                t: None,
                path: i.path,
                message: i.message,
                fix: i.suggested_fix,
            });
        }
    }
    let cx = Ctx::sample(scene);
    let mut shots = Vec::new();
    let starts = shot_starts(&scene.shots);
    for (k, shot) in scene.shots.iter().enumerate() {
        let snaps = &cx.shots[k];
        let mid = snaps.len() / 2;
        let void = [0, mid, snaps.len() - 1]
            .iter()
            .map(|&i| cx.void(&snaps[i]))
            .try_fold(0.0f32, |m, v| v.map(|v| m.max(v)));
        let void = void.map(|v| if cx.dark_background() { v } else { 0.0 });
        shots.push(ShotLint {
            index: k,
            name: shot.name.clone(),
            start: starts[k],
            duration: shot.duration,
            subjects: cx.seen(snaps).iter().map(|s| s.id.clone()).collect(),
            void,
            render: None,
        });
    }
    remaps(&cx, &mut issues);
    cuts(&cx, &mut issues);
    for (k, s) in shots.iter().enumerate() {
        if let Some(v) = s.void.filter(|v| *v > 0.1) {
            issues.push(void_issue(k, v, "of camera rays hit no geometry"));
        }
    }
    within(&cx, &mut issues);
    clearance(&cx, &mut issues);
    lighting(scene, &mut issues);
    ending(scene, &mut issues);
    FilmLint { shots, issues }
}

/// Shortest final shot that lets a film's last image land.
const FINAL_HOLD: f64 = 3.5;

/// A film (three shots or more) that ends on a short shot.
fn ending(scene: &Scene, issues: &mut Vec<LintIssue>) {
    let n = scene.shots.len();
    let Some(last) = scene
        .shots
        .last()
        .filter(|s| n >= 3 && s.duration < FINAL_HOLD)
    else {
        return;
    };
    issues.push(LintIssue::warn(
        "rushed_ending",
        Some(n - 1),
        format!("/shots/{}/duration", n - 1),
        format!(
            "the film ends on a {:.1}s shot: the last image goes by before it lands",
            last.duration
        ),
        format!(
            "hold the final shot for {FINAL_HOLD}s or more with a slow push or drift, let its action settle before the end, and give the climax its own beats before it: {{\"op\":\"replace\",\"path\":\"/shots/{}/duration\",\"value\":{FINAL_HOLD}}}",
            n - 1
        ),
    ));
}

/// The neon reflection map and shots that no light shadows.
fn lighting(scene: &Scene, issues: &mut Vec<LintIssue>) {
    if scene.shots.is_empty() {
        return;
    }
    if scene.environment.reflections == motion_sdk_spec::EnvironmentMap::Night {
        issues.push(LintIssue::warn(
            "tinted_reflections",
            None,
            "/environment/reflections".into(),
            "the `night` reflection map is neon city light: every surface seen at a grazing angle turns magenta and cyan".into(),
            "{\"op\":\"replace\",\"path\":\"/environment/reflections\",\"value\":\"sky\"} with a `sky` in the set's colours".into(),
        ));
    }
    let owned = scene.shots.iter().any(|s| !s.nodes.is_empty());
    let casts = |s: &Scene| {
        let rig = s
            .lighting
            .effective_rig()
            .map(|r| r.lights())
            .unwrap_or_default();
        rig.iter().chain(s.lighting.lights.values()).any(|l| {
            matches!(
                l,
                Light::Directional {
                    cast_shadows: true,
                    ..
                } | Light::Spot {
                    cast_shadows: true,
                    ..
                }
            )
        })
    };
    if !owned {
        if !casts(scene) {
            issues.push(no_shadow_key(None, "/lighting/lights".into()));
        }
        return;
    }
    for k in 0..scene.shots.len() {
        if !casts(&motion_sdk_spec::film::view(scene, &[k])) {
            issues.push(no_shadow_key(Some(k), format!("/shots/{k}")));
        }
    }
}

fn no_shadow_key(shot: Option<usize>, path: String) -> LintIssue {
    let what = shot.map_or("the film".to_string(), |k| format!("shot {k}"));
    LintIssue::warn(
        "no_shadow_key",
        shot,
        path,
        format!("no light casts shadows in {what}: subjects float and the light has no direction"),
        "give the set one key with `cast_shadows: true`: a low directional sun at dawn or dusk for long shadows (direction y around -0.2), moonlight at night, plus a rim behind the subject".into(),
    )
}

/// Issue for a frame showing the dark background past the set.
pub fn void_issue(k: usize, share: f32, what: &str) -> LintIssue {
    LintIssue::warn(
        "void_in_frame",
        Some(k),
        format!("/shots/{k}/camera"),
        format!("{:.0}% {what}: the dark background shows past the set", share * 100.0),
        "close the set off: a `dome` on the set's root node (`{\"dome\": {}}`), a backdrop wall, or aim the camera at the set".into(),
    )
}

fn remaps(cx: &Ctx, issues: &mut Vec<LintIssue>) {
    let scene = cx.scene;
    for (k, shot) in scene.shots.iter().enumerate() {
        let Some(r) = &shot.remap else { continue };
        let path = format!("/shots/{k}/remap");
        if r.freeze.is_some() {
            issues.push(LintIssue::warn(
                "freeze_frame",
                Some(k),
                format!("{path}/freeze"),
                "a freeze frame holds the action still; in a film it reads as a stall".into(),
                format!("let the action play: {{\"op\":\"remove\",\"path\":\"{path}/freeze\"}}, and hold on a slow push-in or a reaction instead"),
            ));
        }
        if r.reverse {
            issues.push(LintIssue::warn(
                "reverse_action",
                Some(k),
                format!("{path}/reverse"),
                "the action plays backwards; viewers read it as a rewind or a glitch".into(),
                format!("{{\"op\":\"remove\",\"path\":\"{path}/reverse\"}} and animate the motion the way it should go"),
            ));
        }
        let d = shot.duration;
        if d <= 0.0 || (r.keys.is_empty() && (r.speed - 1.0).abs() < 1e-6) {
            continue;
        }
        let dips = [
            (shot.transition.as_ref(), 0.0, true),
            (
                scene.shots.get(k + 1).and_then(|s| s.transition.as_ref()),
                d,
                false,
            ),
        ];
        for (tr, at, head) in dips {
            let Some(tr @ ShotTransition::Dip { .. }) = tr else {
                continue;
            };
            let half = (transition_span(tr) * 0.5).min(d);
            let (a, b) = if head { (0.0, half) } else { (at - half, at) };
            let total = (r.source(d, d) - r.source(0.0, d)).abs();
            let inside = (r.source(b, d) - r.source(a, d)).abs();
            if total <= 1e-6 {
                continue;
            }
            let share = inside / total;
            let time = half / d;
            if share > 0.25 && share > 1.75 * time {
                issues.push(LintIssue::warn(
                    "ramp_inside_dip",
                    Some(k),
                    format!("{path}/keys"),
                    format!("{:.0}% of the shot's action plays in the {:.2}s the dip hides ({:.0}% of the shot)", share * 100.0, half, time * 100.0),
                    format!("put the fast part of the ramp after the dip clears (from {:.2}s), or shorten the dip", half),
                ));
            }
        }
    }
}

/// Screen-space speed (frame widths per second) of a subject across the
/// background: each step projected with one camera, so a camera that
/// follows the subject still shows which way it travels.
fn screen_x(cx: &Ctx, s: &Subject, snaps: &[Snap]) -> Option<f32> {
    let mut v = 0.0f32;
    let mut dt = 0.0f32;
    for w in snaps.windows(2) {
        let (Some(p), Some(q)) = (cx.pos(&s.id, &w[0]), cx.pos(&s.id, &w[1])) else {
            continue;
        };
        if !cx.on_screen(s, &w[0]) {
            continue;
        }
        let ((a, ba), (b, bb)) = (project(&w[0].vp, p), project(&w[0].vp, q));
        if ba || bb {
            continue;
        }
        v += b.x - a.x;
        dt += (w[1].t - w[0].t) as f32;
    }
    (dt > 0.2).then(|| v / dt)
}

/// Which way a subject faces on screen (-1 left .. 1 right), from its
/// local +z axis, when it faces mostly sideways.
fn facing_x(cx: &Ctx, s: &Subject, snaps: &[Snap]) -> Option<f32> {
    let i = *cx.index.get(&s.id)? as usize;
    let mut sum = 0.0f32;
    let mut n = 0;
    for x in snaps.iter().filter(|x| cx.on_screen(s, x)) {
        let m = x.world[i];
        let p = m.w_axis.truncate();
        let f = m.z_axis.truncate().normalize_or_zero() * 0.5;
        let ((a, ba), (b, bb)) = (project(&x.vp, p), project(&x.vp, p + f));
        let d = (b - a) * Vec2::new(cx.aspect, 1.0);
        if ba || bb || d.length() < 1e-4 {
            continue;
        }
        sum += d.x / d.length();
        n += 1;
    }
    (n > 0).then(|| sum / n as f32).filter(|v| v.abs() > 0.5)
}

/// Whether an actor travels along its own +z in some shot, so +z is
/// the way it faces.
fn walks_forward(cx: &Ctx, actor: &str) -> bool {
    cx.subjects
        .iter()
        .filter(|s| s.take && s.actor == actor)
        .any(|s| {
            let Some(&i) = cx.index.get(&s.id) else {
                return false;
            };
            let i = i as usize;
            cx.shots.iter().any(|snaps| {
                let (mut along, mut path) = (0.0f32, 0.0f32);
                for w in snaps.windows(2).filter(|w| w[0].visible[i]) {
                    let d = (w[1].world[i].w_axis - w[0].world[i].w_axis).truncate();
                    let d = Vec2::new(d.x, d.z);
                    let f = w[0].world[i].z_axis.truncate();
                    let f = Vec2::new(f.x, f.z).normalize_or_zero();
                    along += d.dot(f);
                    path += d.length();
                }
                path > 0.5 && along > 0.7 * path
            })
        })
}

fn cuts(cx: &Ctx, issues: &mut Vec<LintIssue>) {
    let scene = cx.scene;
    for k in 1..scene.shots.len() {
        let tr = scene.shots[k].transition.as_ref();
        let dissolve = matches!(tr, Some(ShotTransition::Dissolve { .. }));
        let dip = matches!(tr, Some(ShotTransition::Dip { .. }));
        let (a, b) = (cx.tail(k - 1, 0.6), cx.head(k, 0.6));
        let (sa, sb) = (cx.seen(a), cx.seen(b));
        let both: Vec<(&Subject, &Subject)> = sa
            .iter()
            .flat_map(|x| {
                sb.iter()
                    .filter(move |y| y.actor == x.actor)
                    .map(move |y| (*x, *y))
            })
            .collect();
        let at = format!("/shots/{k}/transition");
        if dissolve {
            let same_set = !cx.set_of(k - 1).is_disjoint(&cx.set_of(k));
            let actors: BTreeSet<&str> = both
                .iter()
                .filter(|(x, _)| x.take)
                .map(|(x, _)| x.actor.as_str())
                .collect();
            if !actors.is_empty() || same_set {
                let what = if actors.is_empty() {
                    "the same set".to_string()
                } else {
                    format!("`{}`", actors.into_iter().collect::<Vec<_>>().join("`, `"))
                };
                issues.push(LintIssue::warn(
                    "dissolve_same_subject",
                    Some(k),
                    at.clone(),
                    format!("the dissolve into shot {k} blends two shots of {what}: both copies show at once (two heads, two suns)"),
                    format!("cut instead: {{\"op\":\"remove\",\"path\":\"{at}\"}}, or dissolve only between different places or times of day"),
                ));
            }
        }
        for (x, y) in both.iter().filter(|(x, _)| x.take) {
            let dir = |v: f32| if v > 0.0 { "right" } else { "left" };
            let travel = (
                screen_x(cx, x, &cx.shots[k - 1]),
                screen_x(cx, y, &cx.shots[k]),
            );
            let facing = if walks_forward(cx, &x.actor) {
                (facing_x(cx, x, a), facing_x(cx, y, b))
            } else {
                (None, None)
            };
            let what = match (travel, facing) {
                ((Some(va), Some(vb)), _) if va.abs() > 0.03 && vb.abs() > 0.03 && va.signum() != vb.signum() => {
                    Some(format!("travels screen {} in shot {}, then screen {} in shot {k}", dir(va), k - 1, dir(vb)))
                }
                (_, (Some(fa), Some(fb))) if fa.signum() != fb.signum() => {
                    Some(format!("faces screen {} at the end of shot {}, then screen {} at the start of shot {k}", dir(fa), k - 1, dir(fb)))
                }
                _ => None,
            };
            if let Some(what) = what {
                issues.push(LintIssue::warn(
                    "screen_direction_flip",
                    Some(k),
                    format!("/shots/{k}/camera"),
                    format!("`{}` {what}: the camera crossed the line of action", x.actor),
                    "keep every camera on one side of the line the subject travels or faces along: mirror this shot's camera across it".into(),
                ));
            }
        }
        let hard = !dissolve && !dip;
        let same_set = !cx.set_of(k - 1).is_disjoint(&cx.set_of(k));
        if hard && same_set {
            let (ea, sb) = (a.last(), b.first());
            if let (Some(ea), Some(sb)) = (ea, sb) {
                for (x, y) in both.iter().filter(|(x, _)| x.take) {
                    if let (Some(p), Some(q)) = (cx.pos(&x.id, ea), cx.pos(&y.id, sb)) {
                        let jump = p.distance(q);
                        if jump > 0.2 {
                            issues.push(LintIssue::warn(
                                "continuity_pop",
                                Some(k),
                                format!("/shots/{k}"),
                                format!("`{}` jumps {jump:.2} m at the cut into shot {k} (same set)", x.actor),
                                format!("start take `{}` where take `{}` ends ({:.2}, {:.2}, {:.2}), or dip if time passes", y.id, x.id, p.x, p.y, p.z),
                            ));
                        }
                    }
                    let mut diffs = Vec::new();
                    let prefix = format!("{}__", x.id);
                    for (part, &i) in cx.index.range(prefix.clone()..) {
                        let Some(suffix) = part.strip_prefix(&prefix) else {
                            break;
                        };
                        if let Some(&j) = cx.index.get(&format!("{}__{suffix}", y.id)) {
                            let (ra, rb) = (ea.local[i as usize].1, sb.local[j as usize].1);
                            let d = (0..3)
                                .map(|c| wrap(ra[c] - rb[c]).abs())
                                .fold(0.0f32, f32::max);
                            diffs.push(d);
                        }
                    }
                    if let (Some(&i), Some(&j)) = (cx.index.get(&x.id), cx.index.get(&y.id)) {
                        let fa = ea.world[i as usize].z_axis.truncate();
                        let fb = sb.world[j as usize].z_axis.truncate();
                        let turn =
                            wrap(fb.x.atan2(fb.z).to_degrees() - fa.x.atan2(fa.z).to_degrees())
                                .abs();
                        diffs.push(turn);
                    }
                    let most = diffs.iter().copied().fold(0.0f32, f32::max);
                    if most > 10.0 {
                        issues.push(LintIssue::warn(
                            "pose_pop",
                            Some(k),
                            format!("/shots/{k}"),
                            format!("`{}` changes pose at the cut into shot {k}: a part turns {most:.0}° between the last frame and the next", x.actor),
                            format!("start take `{}` in the pose and facing take `{}` ends in, and turn it during the shot", y.id, x.id),
                        ));
                    }
                }
            }
        }
        if hard && same_set {
            jump(cx, k, &both, a, b, issues);
        }
        if !dip {
            landmarks(cx, k, a, b, issues);
        }
    }
}

/// A hard cut that changes the angle on a subject by under 30° and its
/// size by under 2x: too little to read as a new shot, so the picture
/// jumps.
fn jump(
    cx: &Ctx,
    k: usize,
    both: &[(&Subject, &Subject)],
    a: &[Snap],
    b: &[Snap],
    issues: &mut Vec<LintIssue>,
) {
    let (Some(ea), Some(sb)) = (a.last(), b.first()) else {
        return;
    };
    for (x, y) in both.iter().filter(|(x, _)| x.take) {
        let (Some(p), Some(q)) = (centre(cx, x, ea), centre(cx, y, sb)) else {
            continue;
        };
        let (Some((a0, a1)), Some((b0, b1))) = (cx.rect(x, ea), cx.rect(y, sb)) else {
            continue;
        };
        let va = (ea.cam.position - p).normalize_or_zero();
        let vb = (sb.cam.position - q).normalize_or_zero();
        let angle = va.dot(vb).clamp(-1.0, 1.0).acos().to_degrees();
        let size = ((b1.y - b0.y) / (a1.y - a0.y).max(1e-4)).max(1e-4);
        let size = size.max(1.0 / size);
        if angle < 30.0 && size < 2.0 {
            issues.push(LintIssue::warn(
                "jump_cut",
                Some(k),
                format!("/shots/{k}/camera"),
                format!(
                    "the cut into shot {k} turns the view of `{}` by only {angle:.0}° and changes its size {size:.1}x: \
                     too little to read as a new shot, so the picture jumps",
                    x.actor
                ),
                "move the camera 30° or more around the subject, change the size at least 2x (a wide to a \
                 close-up), cut on an action, or put a cutaway to something else between the two shots"
                    .into(),
            ));
        }
    }
}

/// Glowing nodes outside takes (suns, lamps, signs).
fn landmark_ids(cx: &Ctx) -> Vec<String> {
    cx.expanded
        .nodes
        .iter()
        .filter(|(id, n)| {
            !id.contains("__")
                && n.mesh.is_some()
                && n.material()
                    .and_then(|m| cx.expanded.materials.get(m))
                    .is_some_and(|m| {
                        let r = m.resolve();
                        r.emissive_intensity >= 1.0 && lum(r.emissive) > 0.2
                    })
        })
        .map(|(id, _)| id.clone())
        .collect()
}

fn landmarks(cx: &Ctx, k: usize, a: &[Snap], b: &[Snap], issues: &mut Vec<LintIssue>) {
    let (Some(ea), Some(sb)) = (a.last(), b.first()) else {
        return;
    };
    let fa = (ea.cam.target - ea.cam.position).normalize_or_zero();
    let fb = (sb.cam.target - sb.cam.position).normalize_or_zero();
    if fa.dot(fb) < 35f32.to_radians().cos() {
        return;
    }
    for id in landmark_ids(cx) {
        let Some(&i) = cx.index.get(&id) else {
            continue;
        };
        let i = i as usize;
        if !ea.visible[i] || !sb.visible[i] {
            continue;
        }
        let p = ea.world[i].w_axis.truncate();
        let q = sb.world[i].w_axis.truncate();
        let far = |c: &CameraState, x: Vec3| {
            let d = x.distance(c.position);
            d > 10.0 && d > 2.0 * c.position.distance(c.target)
        };
        if !far(&ea.cam, p) || !far(&sb.cam, q) {
            continue;
        }
        let ((pa, ba), (pb, bb)) = (project(&ea.vp, p), project(&sb.vp, q));
        let inside = |v: Vec2| (0.0..=1.0).contains(&v.x) && (0.0..=1.0).contains(&v.y);
        if ba || bb || !inside(pa) || !inside(pb) {
            continue;
        }
        let jump = pa.distance(pb);
        if jump > 0.2 {
            issues.push(LintIssue::warn(
                "landmark_jump",
                Some(k),
                format!("/shots/{k}"),
                format!("`{id}` jumps {:.0}% of the frame at the cut into shot {k} while the camera looks the same way", jump * 100.0),
                "keep it where the last shot left it (match its position across the cut), or turn the camera so the change reads as a new angle".into(),
            ));
        }
    }
}

fn within(cx: &Ctx, issues: &mut Vec<LintIssue>) {
    let posts = shot_posts(cx.scene);
    for (k, snaps) in cx.shots.iter().enumerate() {
        let seen = cx.seen(snaps);
        let takes: Vec<&Subject> = seen.iter().copied().filter(|s| s.take).collect();
        if let Some(d) = posts[k].dof.as_ref().filter(|d| d.max_blur > 0.0) {
            dof(cx, k, d, &takes, snaps, issues);
        }
        for s in &takes {
            glide(cx, k, s, snaps, issues);
            cropped(cx, k, s, snaps, issues);
        }
        still(cx, k, snaps, issues);
    }
}

/// Rim-glowing parts of one rigid shape (siblings in one `glow` material
/// that keep their places) whose surfaces cut through each other. A lit
/// crease reads as a joint and flat emission hides it, but each part's rim
/// brightens toward its own outline, so the seam lights up.
fn clearance(cx: &Ctx, issues: &mut Vec<LintIssue>) {
    let glows = |m: &str| {
        cx.expanded
            .materials
            .get(m)
            .and_then(|m| m.glow.as_ref())
            .is_some_and(|g| g.rim > 0.0)
    };
    type Part<'a> = (usize, &'a str, &'a motion_sdk_spec::Geometry);
    let mut groups: BTreeMap<(Option<NodeIndex>, &str), Vec<Part>> = BTreeMap::new();
    for (id, n) in &cx.expanded.nodes {
        let (Some(&i), Some(mesh), Some(m)) = (cx.index.get(id), &n.mesh, n.material()) else {
            continue;
        };
        let i = i as usize;
        if glows(m)
            && mesh.instances.is_none()
            && cx.bounds[i].is_some()
            && crate::sdf::distance(&mesh.geometry).is_some()
        {
            groups
                .entry((cx.parents[i], m))
                .or_default()
                .push((i, id, &mesh.geometry));
        }
    }
    for parts in groups.values() {
        for (x, &(i, a_id, a)) in parts.iter().enumerate() {
            for &(j, b_id, b) in &parts[x + 1..] {
                // The first shot that shows both.
                let Some((k, shown)) = cx.shots.iter().enumerate().find_map(|(k, snaps)| {
                    let shown: Vec<&Snap> = snaps
                        .iter()
                        .filter(|s| s.visible[i] && s.visible[j])
                        .collect();
                    (!shown.is_empty()).then_some((k, shown))
                }) else {
                    continue;
                };
                let rel = |s: &Snap| s.world[j].inverse() * s.world[i];
                let r0 = rel(shown[0]);
                if !shown.iter().all(|s| rel(s).abs_diff_eq(r0, 1e-3)) {
                    continue;
                }
                let (Some(da), Some(db)) = (crate::sdf::distance(a), crate::sdf::distance(b))
                else {
                    continue;
                };
                let (Some(ba), Some(bb)) = (cx.bounds[i], cx.bounds[j]) else {
                    continue;
                };
                if crate::sdf::crosses(&da, ba, &db, r0)
                    || crate::sdf::crosses(&db, bb, &da, r0.inverse())
                {
                    issues.push(LintIssue::warn(
                        "parts_intersect",
                        Some(k),
                        format!("/nodes/{a_id}"),
                        format!(
                            "`{a_id}` and `{b_id}` share a rim-glowing material and cut through \
                             each other: the seam where their surfaces cross shows, lit by \
                             each part's rim"
                        ),
                        "model them as one surface (`sdUnion` and `surfaceNets` in \
                         @motion-sdk/scene/model, then `modelGeometry`), or move them apart \
                         so they only touch"
                            .into(),
                    ));
                }
            }
        }
    }
}

/// Centre of a subject's shown parts.
fn centre(cx: &Ctx, s: &Subject, snap: &Snap) -> Option<Vec3> {
    let mut sum = Vec3::ZERO;
    let mut n = 0.0;
    for p in &s.parts {
        let Some(&i) = cx.index.get(p) else { continue };
        let i = i as usize;
        let Some([lo, hi]) = cx.bounds[i].filter(|_| snap.visible[i]) else {
            continue;
        };
        sum += snap.world[i].transform_point3((lo + hi) * 0.5);
        n += 1.0;
    }
    (n > 0.0).then(|| sum / n)
}

fn dof(
    cx: &Ctx,
    k: usize,
    d: &motion_sdk_spec::Dof,
    takes: &[&Subject],
    snaps: &[Snap],
    issues: &mut Vec<LintIssue>,
) {
    let mut misses = 0;
    let mut total = 0;
    let mut worst: Option<(f32, f32, &Subject)> = None;
    for x in snaps {
        let fwd = (x.cam.target - x.cam.position).normalize_or_zero();
        let depth = |p: Vec3| (p - x.cam.position).dot(fwd);
        let main = takes
            .iter()
            .filter_map(|s| {
                cx.rect(s, x)
                    .map(|(a, b)| (s, (b.min(Vec2::ONE) - a.max(Vec2::ZERO)).max(Vec2::ZERO)))
            })
            .map(|(s, e)| (s, e.x * e.y))
            .filter(|(_, area)| *area > 0.0)
            .max_by(|a, b| a.1.total_cmp(&b.1))
            .map(|(s, _)| *s);
        let focus = match &d.focus {
            Some(f) => cx.pos(f, x).map(depth),
            None => Some(d.distance),
        };
        let blind = cx.subjects.iter().any(|s| {
            s.take && !s.sized && cx.index.get(&s.id).is_some_and(|&i| x.visible[i as usize])
        });
        let (Some(s), Some(f)) = (main, focus) else {
            continue;
        };
        let Some(sd) = centre(cx, s, x).map(depth).filter(|_| !blind) else {
            continue;
        };
        total += 1;
        let off = (f - sd).abs();
        if off > (0.3 * sd.abs()).max(0.75) {
            misses += 1;
            if worst.is_none_or(|w| (w.0 - w.1).abs() < off) {
                worst = Some((f, sd, s));
            }
        }
    }
    if let Some((f, sd, s)) = worst.filter(|_| misses * 10 > total * 3) {
        issues.push(LintIssue::warn(
            "dof_misses_subject",
            Some(k),
            format!("/shots/{k}/post/dof"),
            format!("depth of field focuses {f:.2} m from the camera while `{}` is at {sd:.2} m in {misses} of {total} samples: the subject is soft", s.actor),
            format!("focus on the subject: {{\"op\":\"add\",\"path\":\"/shots/{k}/post/dof/focus\",\"value\":\"{}\"}}", s.id),
        ));
    }
}

fn glide(cx: &Ctx, k: usize, s: &Subject, snaps: &[Snap], issues: &mut Vec<LintIssue>) {
    let Some(&root) = cx.index.get(&s.id) else {
        return;
    };
    let shown: Vec<&Snap> = snaps.iter().filter(|x| x.visible[root as usize]).collect();
    if shown.len() < 3 {
        return;
    }
    let path: f32 = shown
        .windows(2)
        .map(|w| {
            let (a, b) = (
                w[0].world[root as usize].w_axis,
                w[1].world[root as usize].w_axis,
            );
            Vec2::new(b.x - a.x, b.z - a.z).length()
        })
        .sum();
    let climb: f32 = shown
        .windows(2)
        .map(|w| (w[1].world[root as usize].w_axis.y - w[0].world[root as usize].w_axis.y).abs())
        .sum();
    let dt = (shown[shown.len() - 1].t - shown[0].t) as f32;
    // Flying and falling subjects don't walk.
    if path < 0.6 || dt <= 0.0 || path / dt < 0.25 || climb > 0.25 * path {
        return;
    }
    let under = |mut i: usize| {
        while let Some(p) = cx.parents[i] {
            if p == root {
                return true;
            }
            i = p as usize;
        }
        false
    };
    // Limbs swing (rotation) or step (sideways position); a vertical bob
    // alone still reads as gliding.
    for i in (0..cx.parents.len()).filter(|&i| under(i)) {
        for c in [0, 2, 3, 4, 5] {
            let series: Vec<f32> = shown
                .iter()
                .map(|x| {
                    if c < 3 {
                        x.local[i].0[c]
                    } else {
                        x.local[i].1[c - 3]
                    }
                })
                .collect();
            let (step, amp) = if c < 3 { (0.003, 0.03) } else { (0.5, 4.0) };
            let mut turns = 0;
            let mut dir = 0.0f32;
            for w in series.windows(2) {
                let d = w[1] - w[0];
                if d.abs() < step {
                    continue;
                }
                if dir != 0.0 && d.signum() != dir {
                    turns += 1;
                }
                dir = d.signum();
            }
            let (lo, hi) = series
                .iter()
                .fold((f32::MAX, f32::MIN), |(l, h), v| (l.min(*v), h.max(*v)));
            if turns >= 2 && hi - lo > amp {
                return;
            }
        }
    }
    issues.push(LintIssue::warn(
        "glide",
        Some(k),
        format!("/shots/{k}"),
        format!("`{}` travels {path:.1} m in shot {k} with no limb swinging or stepping: it glides", s.actor),
        "give the take a walk cycle: legs or feet that swing and plant in time with the travel, arms that counter-swing, a bob on top; or keep it still".into(),
    ));
}

fn cropped(cx: &Ctx, k: usize, s: &Subject, snaps: &[Snap], issues: &mut Vec<LintIssue>) {
    let mut hits = 0;
    let mut total = 0;
    let mut worst = 0.0f32;
    let (mut tops, mut worst_top, mut gone) = (0, 0.0f32, false);
    for x in snaps {
        let Some((a, b)) = cx.rect(s, x) else {
            gone = true;
            continue;
        };
        if !(a.x < 1.0 && b.x > 0.0 && a.y < 1.0 && b.y > 0.0) {
            gone = true;
            continue;
        }
        total += 1;
        let (w, h) = ((b.x - a.x).max(1e-4), (b.y - a.y).max(1e-4));
        let inside = (b.min(Vec2::ONE) - a.max(Vec2::ZERO)).max(Vec2::ZERO);
        let outside = 1.0 - (inside.x * inside.y) / (w * h);
        // Close-ups may run off any edge; a figure may run off the bottom,
        // but not mostly out of frame.
        let edge = if w > 0.9 || h > 1.1 {
            0.0
        } else {
            (((-a.x).max(0.0) + (b.x - 1.0).max(0.0)) / w).max((-a.y).max(0.0) / h)
        };
        let cut = if outside > 0.5 && h < 2.5 {
            outside
        } else {
            edge
        };
        if cut > 0.15 {
            hits += 1;
            worst = worst.max(cut);
        }
        gone |= outside > 0.5;
        // Short of an extreme close-up, the top of a figure is its head.
        let top = (-a.y).max(0.0) / h;
        if h < 2.5 && top > 0.03 {
            tops += 1;
            worst_top = worst_top.max(top);
        }
    }
    // A subject that leaves the frame is entering or exiting, not framed.
    if total > 0 && !gone && hits * 10 <= total * 3 && tops * 10 > total * 3 {
        issues.push(LintIssue::warn(
            "headroom",
            Some(k),
            format!("/shots/{k}/camera"),
            format!(
                "the top edge cuts off the top of `{}` (its head) in {tops} of {total} samples, up to {:.0}% of its height",
                s.actor,
                worst_top * 100.0
            ),
            "tilt up or raise the camera so the head stays in frame with a little room above it, or go in much tighter on purpose (an extreme close-up)".into(),
        ));
    }
    if total > 0 && hits * 10 > total * 3 {
        issues.push(LintIssue::warn(
            "subject_cropped",
            Some(k),
            format!("/shots/{k}/camera"),
            format!("`{}` is cut by the frame edge in {hits} of {total} samples (up to {:.0}% of it outside)", s.actor, worst * 100.0),
            "reframe: pull the camera back, widen the lens or pan so the subject stays inside the frame".into(),
        ));
    }
}

fn still(cx: &Ctx, k: usize, snaps: &[Snap], issues: &mut Vec<LintIssue>) {
    let d = cx.scene.shots[k].duration;
    let (Some(first), Some(last)) = (snaps.first(), snaps.last()) else {
        return;
    };
    if d < 1.5 {
        return;
    }
    let dist = first.cam.position.distance(first.cam.target).max(1e-3);
    let cam_moved = snaps.iter().any(|x| {
        x.cam.position.distance(first.cam.position) > 0.02 * dist
            || x.cam.target.distance(first.cam.target) > 0.02 * dist
            || (x.cam.fov - first.cam.fov).abs() > 1.0
    });
    // Animated glTF models move without a static trace; the render
    // check (`--render`) measures those shots.
    let models = (0..cx.model.len()).any(|i| cx.model[i] && first.visible[i]);
    if cam_moved || models {
        return;
    }
    let mut motion = 0.0f32;
    for i in 0..cx.bounds.len() {
        if cx.bounds[i].is_none() || !first.visible[i] {
            continue;
        }
        let (p0, b0) = project(&first.vp, first.world[i].w_axis.truncate());
        if b0 || !(0.0..=1.0).contains(&p0.x) || !(0.0..=1.0).contains(&p0.y) {
            continue;
        }
        for x in snaps {
            if !x.visible[i] {
                motion = motion.max(1.0);
                continue;
            }
            let (p, _) = project(&x.vp, x.world[i].w_axis.truncate());
            motion = motion.max(p.distance(p0));
        }
    }
    let _ = last;
    if motion < 0.015 {
        issues.push(LintIssue::warn(
            "static_shot",
            Some(k),
            format!("/shots/{k}"),
            format!("nothing moves more than {:.1}% of the frame in shot {k} ({d:.1}s) and the camera holds still", motion * 100.0),
            format!("add a slow push-in (`\"to\"` on /shots/{k}) or give the subject an action, or shorten the shot"),
        ));
    }
    let _ = cx.aspect;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn codes(json: serde_json::Value) -> Vec<String> {
        let scene: Scene = serde_json::from_value(json).unwrap();
        lint(&scene).issues.into_iter().map(|i| i.code).collect()
    }

    fn walker(name: &str, x0: f32, x1: f32, extra: serde_json::Value) -> serde_json::Value {
        let mut nodes = serde_json::json!({
            name: {"transform": {"position": [x0, 0, 0]}},
            format!("{name}__body"): {"parent": name, "transform": {"position": [0, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [0.5, 1, 0.5]}}}}
        });
        if let Some(o) = extra.as_object() {
            for (k, v) in o {
                nodes[k] = v.clone();
            }
        }
        let _ = x1;
        nodes
    }

    /// The lantern film's first heart: two lobes and a diamond, glowing,
    /// `gap` apart (0: the lobes sit on the diamond's upper edges).
    fn heart(gap: f32, material: serde_json::Value) -> Vec<String> {
        let o = 0.0707 + gap;
        let part = |p: [f32; 3], g: serde_json::Value, r: f32| {
            serde_json::json!({"parent": "heart__a_1", "transform": {"position": p, "rotation": [0, 0, r]},
                "mesh": {"geometry": g, "material": "heart"}})
        };
        codes(serde_json::json!({
            "timeline": {"duration": 1},
            "materials": {"heart": material},
            "nodes": {
                "heart__a_1": {"transform": {"position": [0, 1, 0], "scale": [1, 1, 0.78]}},
                "heart__a_1__l": part([-o, o, 0.0], serde_json::json!({"sphere": {"radius": 0.1}}), 0.0),
                "heart__a_1__r": part([o, o, 0.0], serde_json::json!({"sphere": {"radius": 0.1}}), 0.0),
                "heart__a_1__tip": part([0.0, 0.0, 0.0],
                    serde_json::json!({"rounded_box": {"size": [0.2, 0.2, 0.17], "radius": 0.06}}), 45.0)
            },
            "shots": [{"duration": 1, "camera": {"position": [0, 1, 1.5], "target": [0, 1, 0]}, "nodes": ["heart__a_1"]}]
        }))
    }

    #[test]
    fn crossing_glowing_parts_are_flagged() {
        let glow = serde_json::json!({"emissive": "#ff2d55", "emissive_intensity": 6, "glow": {"rim": 3, "power": 2.6}});
        let n = |c: &[String]| c.iter().filter(|c| *c == "parts_intersect").count();
        assert_eq!(
            n(&heart(0.0, glow.clone())),
            3,
            "lobes cross each other and the diamond"
        );
        assert_eq!(n(&heart(0.2, glow)), 0, "apart");
        let lit = serde_json::json!({"color": "#8c9186"});
        assert_eq!(n(&heart(0.0, lit)), 0, "a lit crease reads as a joint");
    }

    #[test]
    fn remaps_and_dissolves_are_flagged() {
        let nodes = walker(
            "moss__a_1",
            0.0,
            0.0,
            serde_json::json!({
                "set_a": {"mesh": {"geometry": {"box": {"size": [20, 0.1, 20]}}}}
            }),
        );
        let got = codes(serde_json::json!({
            "timeline": {"duration": 4},
            "nodes": nodes,
            "shots": [
                {"duration": 2, "camera": {"position": [0, 1, 5], "target": [0, 0.5, 0]}, "nodes": ["set_a", "moss__a_1"], "remap": {"freeze": 0.5}},
                {"duration": 2, "camera": {"position": [1, 1, 4], "target": [0, 0.5, 0]}, "nodes": ["set_a", "moss__a_1"], "remap": {"reverse": true},
                 "transition": {"dissolve": {"duration": 0.5}}}
            ]
        }));
        for c in ["freeze_frame", "reverse_action", "dissolve_same_subject"] {
            assert!(got.iter().any(|g| g == c), "{c} in {got:?}");
        }
    }

    #[test]
    fn gliding_and_direction_flips_are_flagged() {
        let nodes = walker("moss__a_1", -2.0, 2.0, serde_json::json!({}));
        let track = |id: &str, from: f32, to: f32| {
            serde_json::json!({
                "target": id, "property": "position",
                "keyframes": [{"t": 0, "value": [from, 0, 0]}, {"t": 4, "value": [to, 0, 0]}]
            })
        };
        let got = codes(serde_json::json!({
            "timeline": {"duration": 4, "tracks": {"m": track("moss__a_1", -2.0, 2.0)}},
            "nodes": nodes,
            "environment": {"background": {"solid": "#000000"}},
            "shots": [
                {"duration": 2, "camera": {"position": [0, 1, 6], "target": [0, 0.5, 0]}},
                {"duration": 2, "camera": {"position": [0, 1, -6], "target": [0, 0.5, 0]}}
            ]
        }));
        for c in ["glide", "screen_direction_flip", "void_in_frame"] {
            assert!(got.iter().any(|g| g == c), "{c} in {got:?}");
        }
    }

    fn walk(extra: serde_json::Value) -> Vec<String> {
        let nodes = walker("moss__a_1", -2.0, 2.0, serde_json::json!({}));
        let mut tracks = serde_json::json!({
            "m": {"target": "moss__a_1", "property": "position",
                  "keyframes": [{"t": 0, "value": [-2, 0, 0]}, {"t": 4, "value": [2, 0, 0]}]}
        });
        tracks["x"] = extra;
        codes(serde_json::json!({
            "timeline": {"duration": 4, "tracks": tracks},
            "nodes": nodes,
            "shots": [{"duration": 4, "camera": {"position": [0, 1, 8], "target": [0, 0.5, 0]}}]
        }))
    }

    fn swing(property: &str, a: serde_json::Value, b: serde_json::Value) -> serde_json::Value {
        let keys: Vec<_> = (0..=16)
            .map(|i| serde_json::json!({"t": i as f64 * 0.25, "value": if i % 2 == 0 { a.clone() } else { b.clone() }}))
            .collect();
        serde_json::json!({"target": "moss__a_1__body", "property": property, "keyframes": keys})
    }

    #[test]
    fn a_bob_alone_glides_but_a_swing_walks() {
        let bob = walk(swing(
            "position",
            serde_json::json!([0, 0.5, 0]),
            serde_json::json!([0, 0.56, 0]),
        ));
        assert!(bob.iter().any(|g| g == "glide"), "{bob:?}");
        let legs = walk(swing(
            "rotation",
            serde_json::json!([20, 0, 0]),
            serde_json::json!([-20, 0, 0]),
        ));
        assert!(!legs.iter().any(|g| g == "glide"), "{legs:?}");
    }

    #[test]
    fn a_short_last_shot_is_a_rushed_ending() {
        let film = |last: f32| {
            codes(serde_json::json!({
                "timeline": {"duration": 4.0 + last},
                "nodes": {"a": {"mesh": {"geometry": {"box": {}}}}},
                "shots": [
                    {"duration": 2, "camera": {"position": [0, 1, 5], "target": [0, 0, 0]}},
                    {"duration": 2, "camera": {"position": [4, 1, 3], "target": [0, 0, 0]}},
                    {"duration": last, "camera": {"position": [-4, 1, 3], "target": [0, 0, 0]}}
                ]
            }))
        };
        assert!(film(2.0).iter().any(|c| c == "rushed_ending"));
        assert!(!film(4.0).iter().any(|c| c == "rushed_ending"));
    }

    #[test]
    fn a_ramp_spent_inside_a_dip_is_flagged() {
        let got = codes(serde_json::json!({
            "timeline": {"duration": 6},
            "nodes": {"a": {"mesh": {"geometry": {"box": {}}}}},
            "shots": [
                {"duration": 2},
                {"duration": 4, "transition": {"dip": {"duration": 1.4}},
                 "remap": {"keys": [{"t": 0, "source": 0}, {"t": 0.7, "source": 3.5}, {"t": 4, "source": 4}]}}
            ]
        }));
        assert!(got.iter().any(|g| g == "ramp_inside_dip"), "{got:?}");
    }

    #[test]
    fn soft_focus_crops_and_pops_are_flagged() {
        let nodes = walker(
            "moss__a_1",
            0.0,
            0.0,
            serde_json::json!({
                "moss__a_2": {"transform": {"position": [1.5, 0, 0], "rotation": [0, 40, 0]}},
                "moss__a_2__body": {"parent": "moss__a_2", "transform": {"position": [0, 0.5, 0]},
                    "mesh": {"geometry": {"box": {"size": [0.5, 1, 0.5]}}}},
                "set_a": {"mesh": {"geometry": {"box": {"size": [40, 0.1, 40]}}}}
            }),
        );
        let got = codes(serde_json::json!({
            "timeline": {"duration": 4},
            "nodes": nodes,
            "post": {"dof": {"distance": 12, "max_blur": 0.02}},
            "shots": [
                {"duration": 2, "camera": {"position": [0, 0.6, 3], "target": [2.3, 0.6, 0]},
                 "nodes": ["set_a", "moss__a_1"]},
                {"duration": 2, "camera": {"position": [0, 0.6, 3], "target": [0, 0.6, 0]},
                 "nodes": ["set_a", "moss__a_2"]}
            ]
        }));
        for c in [
            "dof_misses_subject",
            "subject_cropped",
            "continuity_pop",
            "pose_pop",
        ] {
            assert!(got.iter().any(|g| g == c), "{c} in {got:?}");
        }
    }

    #[test]
    fn small_changes_at_a_cut_are_jump_cuts() {
        let cut = |second: [f32; 3]| {
            let nodes = walker(
                "moss__a_1",
                0.0,
                0.0,
                serde_json::json!({"set_a": {"mesh": {"geometry": {"box": {"size": [40, 0.1, 40]}}}}}),
            );
            let got = codes(serde_json::json!({
                "timeline": {"duration": 4},
                "nodes": nodes,
                "shots": [
                    {"duration": 2, "camera": {"position": [0, 1, 5], "target": [0, 0.5, 0]}, "nodes": ["set_a", "moss__a_1"]},
                    {"duration": 2, "camera": {"position": second, "target": [0, 0.5, 0]}, "nodes": ["set_a", "moss__a_1"]}
                ]
            }));
            got.iter().any(|c| c == "jump_cut")
        };
        assert!(cut([0.4, 1.0, 4.6]), "a nudge");
        assert!(cut([0.0, 0.9, 3.0]), "a 1.7x punch-in on the axis");
        assert!(!cut([3.6, 1.0, 3.6]), "45° around");
        assert!(!cut([0.0, 0.7, 1.6]), "a wide to a close-up");
    }

    #[test]
    fn a_close_up_that_cuts_off_the_head_is_flagged() {
        let shot = |target_y: f32| {
            let got = codes(serde_json::json!({
                "timeline": {"duration": 2},
                "nodes": walker("moss__a_1", 0.0, 0.0, serde_json::json!({})),
                "shots": [{"duration": 2, "camera": {"position": [0, 0.5, 1.4], "target": [0, target_y, 0]}}]
            }));
            got.iter().any(|c| c == "headroom")
        };
        assert!(shot(0.3), "head out of frame");
        assert!(!shot(0.62), "head in frame, feet cut");
    }

    #[test]
    fn neon_reflections_and_shadowless_shots_are_flagged() {
        let film = |reflections: &str, cast: bool| {
            codes(serde_json::json!({
                "environment": {"reflections": reflections},
                "lighting": {"rig": null, "lights": {"sun": {"directional": {"direction": [0, -1, 0], "cast_shadows": cast}}}},
                "nodes": {"floor": {"mesh": {"geometry": {"box": {"size": [20, 0.1, 20]}}}}},
                "timeline": {"duration": 2},
                "shots": [{"duration": 2, "camera": {"position": [0, 1, 5], "target": [0, 0, 0]}}]
            }))
        };
        let bad = film("night", false);
        assert!(bad.iter().any(|c| c == "tinted_reflections"), "{bad:?}");
        assert!(bad.iter().any(|c| c == "no_shadow_key"), "{bad:?}");
        let good = film("sky", true);
        assert!(
            !good
                .iter()
                .any(|c| c == "tinted_reflections" || c == "no_shadow_key"),
            "{good:?}"
        );
    }
}
