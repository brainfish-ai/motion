//! Prefabs (reusable node templates with parameters) and `repeat`.
//!
//! Prefabs keep scenes small: a car, a building or a traffic light is
//! written once under `prefabs`, then placed with
//! `{"use": "car", "params": {"color": "#d23a33"}}`. `repeat` stamps out
//! copies (`count`, `grid` or an explicit `each` list of parameters).
//!
//! Inside a prefab, any string starting with `=` is an expression (see
//! [`crate::expr`]) over the prefab's params and the copy variables `i`,
//! `n`, `ix`, `iy`, `iz`. Expansion is a pure function of the document
//! (seeded `rand`), so it is deterministic and every streamed patch simply
//! re-expands. Generated node ids join the placed node's id and the template
//! id with dots (`cars.3.body`), which can never clash with authored ids.

use std::borrow::Cow;
use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use crate::expr::{self, Env, Val};
use crate::validate::{did_you_mean, escape_pointer, pointer, structural_issue_at};
use crate::value_de::Objects;
use crate::{Issue, Node, Scene, Severity, Vec3};

/// Prefab nesting limit (a prefab placing another prefab).
pub const MAX_PREFAB_DEPTH: u32 = 8;
/// Copies one `repeat` may create.
pub const MAX_REPEAT: u32 = 10_000;
/// Nodes an expanded scene may contain.
pub const MAX_EXPANDED_NODES: usize = 100_000;
/// Copy variables every template can read.
pub const COPY_VARS: [&str; 5] = ["i", "n", "ix", "iy", "iz"];

/// A reusable group of nodes with parameters.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Prefab {
    /// Parameters with their default values. Templates read them in `=`
    /// expressions (`"size": "=[w, h, d]"`); placements override them in
    /// `params`. Defaults may use literals and `i`/`n`/`ix`/`iy`/`iz`.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    #[schemars(with = "BTreeMap<String, Value>")]
    pub params: BTreeMap<String, Value>,
    /// Fields for the placed node itself (e.g. a `follow` that reads
    /// params). The placement's own fields win; a root `transform` is added
    /// to the placement's (positions and rotations add, scales multiply).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub root: Option<Value>,
    /// Template nodes keyed by id, written like scene nodes (any field may be
    /// an `=` expression). Templates without `parent` hang under the placed
    /// node; `parent` may name another template node. A template may itself
    /// `use` a prefab.
    #[schemars(with = "BTreeMap<String, Value>")]
    pub nodes: BTreeMap<String, Value>,
}

/// Copies of a node or prefab placement. Use exactly one of `count`, `grid`
/// or `each`. Copy `k` gets the id `<id>.<k>`.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Repeat {
    /// Number of copies; copy `i` is offset by `i * step`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub count: Option<u32>,
    /// Copies along x, y, z, offset by `[ix, iy, iz] * spacing`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub grid: Option<[u32; 3]>,
    /// One copy per entry; each entry's keys override the prefab params for
    /// that copy (values may be `=` expressions).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    #[schemars(with = "Vec<BTreeMap<String, Value>>")]
    pub each: Vec<BTreeMap<String, Value>>,
    /// Position offset per copy for `count` and `each`.
    #[serde(default, skip_serializing_if = "is_zero3")]
    pub step: Vec3,
    /// Grid cell size for `grid`.
    #[serde(default = "unit3", skip_serializing_if = "is_unit3")]
    pub spacing: Vec3,
}

fn unit3() -> Vec3 {
    [1.0; 3]
}
fn is_unit3(v: &Vec3) -> bool {
    *v == [1.0; 3]
}
fn is_zero3(v: &Vec3) -> bool {
    *v == [0.0; 3]
}

impl Repeat {
    /// How many copies this creates.
    pub fn copies(&self) -> u64 {
        if !self.each.is_empty() {
            self.each.len() as u64
        } else if let Some(g) = self.grid {
            g.iter().map(|c| u64::from(*c)).product()
        } else {
            u64::from(self.count.unwrap_or(0))
        }
    }

    /// Number of layout fields set (exactly one is valid).
    pub fn layouts(&self) -> usize {
        usize::from(self.count.is_some())
            + usize::from(self.grid.is_some())
            + usize::from(!self.each.is_empty())
    }
}

/// Where an expanded node came from: the authored node or prefab template
/// it was generated from, and the top-level placement.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Origin {
    /// JSON Pointer of the authored node (`/nodes/cars`) or template
    /// (`/prefabs/car/nodes/body`).
    pub path: String,
}

/// A scene with prefabs and repeats flattened into plain nodes.
#[derive(Debug, Clone)]
pub struct Expansion<'a> {
    pub scene: Cow<'a, Scene>,
    /// Generated node id -> source. Authored nodes that expand to themselves
    /// are not listed.
    pub origins: BTreeMap<String, Origin>,
    pub issues: Vec<Issue>,
}

impl Scene {
    /// Whether any node uses a prefab or `repeat` (or, in authoring builds,
    /// any track is timed in beats).
    pub fn has_templates(&self) -> bool {
        #[cfg(feature = "authoring")]
        if self.timeline.uses_beats() || self.clips.values().any(crate::Timeline::uses_beats) {
            return true;
        }
        #[cfg(feature = "authoring")]
        if std::iter::once(&self.timeline)
            .chain(self.clips.values())
            .any(|tl| {
                tl.tracks
                    .values()
                    .any(|t| t.property == crate::Property::Bend)
            })
        {
            return true;
        }
        #[cfg(feature = "authoring")]
        if self.nodes.values().any(|n| !n.plant.is_empty()) {
            return true;
        }
        #[cfg(feature = "film")]
        if crate::film::has_work(self) {
            return true;
        }
        self.nodes.values().any(Node::templated)
    }

    /// The scene with prefabs and repeats expanded into plain nodes (borrowed
    /// unchanged when there is nothing to expand). This is what renderers
    /// and evaluators consume.
    pub fn expanded(&self) -> Cow<'_, Scene> {
        expand(self).scene
    }
}

impl crate::ChangeSet {
    /// The change set to apply to the *expanded* scene. Edits to a prefab
    /// placement or a repeated node touch generated nodes the patch did not
    /// name, so they rebuild the structure.
    pub fn for_expanded(&self, authored: &Scene) -> Cow<'_, crate::ChangeSet> {
        use crate::Dirty;
        let templated = self
            .nodes
            .iter()
            .any(|id| authored.nodes.get(id).is_some_and(Node::templated));
        if templated && !self.dirty.contains(Dirty::STRUCTURE) {
            let mut cs = self.clone();
            cs.dirty |= Dirty::STRUCTURE | Dirty::GEOMETRY | Dirty::MATERIAL | Dirty::TRANSFORM;
            Cow::Owned(cs)
        } else {
            Cow::Borrowed(self)
        }
    }
}

/// Expand prefabs and repeats. Problems are reported as issues pointing at
/// the authored JSON; the rest of the scene still expands.
pub fn expand(scene: &Scene) -> Expansion<'_> {
    if !scene.has_templates() {
        return Expansion {
            scene: Cow::Borrowed(scene),
            origins: BTreeMap::new(),
            issues: Vec::new(),
        };
    }
    #[cfg(not(feature = "authoring"))]
    {
        let id = scene
            .nodes
            .iter()
            .find(|(_, n)| n.templated())
            .map_or("", |(id, _)| id.as_str());
        Expansion {
            scene: Cow::Borrowed(scene),
            origins: BTreeMap::new(),
            issues: vec![Issue {
                severity: Severity::Error,
                code: "needs_authoring".into(),
                path: pointer(["nodes", id]),
                message: "this player build cannot expand prefabs, repeats or shatter".into(),
                suggested_fix: "load it with the authoring bundle (createPlayer(..., { authoring: true })), or expand it first: motion-sdk expand scene.json -o scene.player.json".into(),
            }],
        }
    }
    #[cfg(feature = "authoring")]
    expand_templates(scene)
}

#[cfg(feature = "authoring")]
fn expand_templates(scene: &Scene) -> Expansion<'_> {
    let mut ex = Expander {
        scene,
        out: BTreeMap::new(),
        origins: BTreeMap::new(),
        issues: Vec::new(),
        full: false,
    };
    for (id, node) in &scene.nodes {
        if node.use_prefab.is_none() && node.repeat.is_none() {
            ex.insert(id.clone(), node.clone(), None);
        } else {
            ex.place(id, node, node.parent.clone(), &pointer(["nodes", id]), 0);
        }
    }
    let shattered: Vec<(String, Node)> = ex
        .out
        .iter()
        .filter(|(_, n)| n.shatter.is_some())
        .map(|(id, n)| (id.clone(), n.clone()))
        .collect();
    for (id, node) in shattered {
        shatter(&mut ex, scene.seed, &id, node);
    }
    #[cfg(feature = "svg")]
    let drawn = svg(&mut ex);
    #[cfg(feature = "html")]
    let html_drawn = html(&mut ex);
    let mut issues = ex.issues;
    let mut seen = std::collections::BTreeSet::new();
    issues.retain(|i| seen.insert((i.code.clone(), i.path.clone(), i.message.clone())));
    let mut out = scene.clone();
    out.nodes = ex.out;
    #[cfg(feature = "svg")]
    for (materials, textures, morphed) in drawn {
        retarget_morphs(&mut out, &morphed);
        for (k, m) in materials {
            out.materials.entry(k).or_insert(m);
        }
        for (k, t) in textures {
            out.textures.entry(k).or_insert(t);
        }
    }
    #[cfg(feature = "html")]
    for (materials, textures) in html_drawn {
        for (k, m) in materials {
            out.materials.entry(k).or_insert(m);
        }
        for (k, t) in textures {
            out.textures.entry(k).or_insert(t);
        }
    }
    resolve_bends(&mut out, &mut issues);
    resolve_plants(&mut out);
    resolve_beats(&mut out, &mut issues);
    #[cfg(feature = "film")]
    crate::film::expand(&mut out);
    Expansion {
        scene: Cow::Owned(out),
        origins: ex.origins,
        issues,
    }
}

/// `bend` tracks become rotation tracks on the bones after the bent one in
/// a skin chain, each turning an equal share (the first joint keeps the
/// track, the rest get copies `<track>.bend.<k>`).
#[cfg(feature = "authoring")]
fn resolve_bends(scene: &mut Scene, issues: &mut Vec<Issue>) {
    let chains: Vec<&[String]> = scene
        .nodes
        .values()
        .filter_map(|n| Some(&n.mesh.as_ref()?.skin.as_ref()?.bones[..]))
        .collect();
    let mut bad = Vec::new();
    bend(&mut scene.timeline, &chains, &mut bad);
    for clip in scene.clips.values_mut() {
        bend(clip, &chains, &mut bad);
    }
    for target in bad {
        issues.push(Issue {
            severity: Severity::Error,
            code: "bend_without_joints".into(),
            path: pointer(["nodes", &target]),
            message: format!("a `bend` track targets `{target}`, which is not a bone with more bones after it in any mesh's skin.bones"),
            suggested_fix: "bend the first bone of a skin chain (e.g. the shoulder), or give the svg part `joints` in svg.bones".into(),
        });
    }
}

#[cfg(feature = "authoring")]
fn bend(tl: &mut crate::Timeline, chains: &[&[String]], bad: &mut Vec<String>) {
    use crate::{AnimValue, Property};
    let mut extra = Vec::new();
    for (key, track) in tl.tracks.iter_mut() {
        if track.property != Property::Bend {
            continue;
        }
        let joints = chains.iter().find_map(|c| {
            let i = c.iter().position(|b| *b == track.target)?;
            Some(&c[i + 1..]).filter(|j| !j.is_empty())
        });
        let Some(joints) = joints else {
            bad.push(track.target.clone());
            continue;
        };
        track.property = Property::Rotation;
        for kf in &mut track.keyframes {
            if let AnimValue::Scalar(v) = kf.value {
                kf.value = AnimValue::Vec3([0.0, 0.0, v / joints.len() as f32]);
            }
        }
        // The first joint takes over the track; the rest get copies.
        for (k, joint) in joints.iter().enumerate().skip(1) {
            let mut t = track.clone();
            t.target.clone_from(joint);
            extra.push((format!("{key}.bend.{k}"), t));
        }
        track.target.clone_from(&joints[0]);
    }
    tl.tracks.extend(extra);
}

/// Planted goals hold their keyed position inside each `plant` window, on
/// the main timeline (validation reports goals that are not root nodes).
#[cfg(feature = "authoring")]
fn resolve_plants(scene: &mut Scene) {
    let ground = scene.ground.as_ref().map(|g| g.y);
    for (id, node) in &scene.nodes {
        if node.plant.is_empty() || node.parent.is_some() {
            continue;
        }
        for track in scene.timeline.tracks.values_mut() {
            if track.target == *id && track.property == crate::Property::Position {
                crate::rig::plant_track(track, &node.plant, ground);
            }
        }
    }
}

/// Beat-timed and pulse tracks become plain keyframes on the main
/// timeline's beat grid (clips share it).
#[cfg(feature = "authoring")]
fn resolve_beats(scene: &mut Scene, issues: &mut Vec<Issue>) {
    let grid = scene.timeline.beats.clone().filter(crate::Beats::is_valid);
    let mut report = |path: String| {
        issues.push(Issue {
            severity: Severity::Error,
            code: "missing_beats".into(),
            path,
            message: "this track is timed in beats, but timeline.beats has no tempo (bpm) or at least two ascending times".into(),
            suggested_fix: "{\"op\":\"add\",\"path\":\"/timeline/beats\",\"value\":{\"bpm\":120}}".into(),
        });
    };
    let mut fix = |tl: &mut crate::Timeline, base: Vec<String>| {
        if !tl.uses_beats() {
            return;
        }
        match &grid {
            Some(g) => tl.resolve_beats(g),
            None => {
                for (id, t) in tl.tracks.iter_mut().filter(|(_, t)| t.uses_beats()) {
                    let mut p = base.clone();
                    p.extend(["tracks".to_string(), id.clone()]);
                    report(pointer(p));
                    // Leave a plain (empty) track so the rest still plays.
                    t.in_beats = false;
                    t.pulse = None;
                }
            }
        }
    };
    fix(&mut scene.timeline, vec!["timeline".into()]);
    for (id, clip) in scene.clips.iter_mut() {
        fix(clip, vec!["clips".into(), id.clone()]);
    }
    // Wiggles bake after beats so they ride on pulses too.
    #[cfg(feature = "stylise")]
    {
        scene.timeline.resolve_wiggles();
        for clip in scene.clips.values_mut() {
            clip.resolve_wiggles();
        }
    }
}

#[cfg(not(feature = "authoring"))]
fn resolve_beats(_: &mut Scene, _: &mut Vec<Issue>) {}

#[cfg(feature = "svg")]
type Drawn = Vec<(
    Vec<(String, crate::Material)>,
    Vec<(String, crate::Texture)>,
    Vec<(String, String)>,
)>;

/// `morph` tracks on an SVG morph source drive the shapes that carry its
/// targets: the track moves to the first and is copied to the rest
/// (`<track>.<k>`).
#[cfg(feature = "svg")]
fn retarget_morphs(scene: &mut Scene, morphed: &[(String, String)]) {
    if morphed.is_empty() {
        return;
    }
    let fan = |tl: &mut crate::Timeline| {
        let mut extra = Vec::new();
        for (key, track) in tl.tracks.iter_mut() {
            if track.property != crate::Property::Morph {
                continue;
            }
            let shapes: Vec<&String> = morphed
                .iter()
                .filter(|(src, _)| *src == track.target)
                .map(|(_, shape)| shape)
                .collect();
            if shapes.first().is_some_and(|s| **s == track.target) {
                continue;
            }
            for (k, shape) in shapes.iter().enumerate().skip(1) {
                let mut t = track.clone();
                t.target = (*shape).clone();
                extra.push((format!("{key}.{k}"), t));
            }
            if let Some(first) = shapes.first() {
                track.target = (*first).clone();
            }
        }
        tl.tracks.extend(extra);
    };
    fan(&mut scene.timeline);
    scene.clips.values_mut().for_each(fan);
}

/// Expand every `svg` node into shape nodes `<id>#<svg id>`.
#[cfg(feature = "svg")]
fn svg(ex: &mut Expander) -> Drawn {
    let drawings: Vec<(String, Node)> = ex
        .out
        .iter()
        .filter(|(_, n)| n.svg.is_some())
        .map(|(id, n)| (id.clone(), n.clone()))
        .collect();
    let mut drawn = Vec::new();
    for (id, mut node) in drawings {
        let Some(svg) = node.svg.take() else { continue };
        let path = pointer(["nodes", &id, "svg"]);
        let d = crate::svg::expand(&id, &svg, &node.with);
        node.with.clear();
        ex.out.insert(id.clone(), node);
        for (error, code, message, fix) in d.issues {
            let severity = if error {
                Severity::Error
            } else {
                Severity::Warning
            };
            ex.issue(severity, code, path.clone(), message, fix);
        }
        for (k, n) in d.nodes {
            ex.insert(k, n, Some(&path));
        }
        drawn.push((d.materials, d.textures, d.morphed));
    }
    drawn
}

/// Expand every `html` node into 3D `rounded_box` and `text` nodes `<id>#<element id>`.
#[cfg(feature = "html")]
fn html(
    ex: &mut Expander,
) -> Vec<(
    BTreeMap<String, crate::Material>,
    BTreeMap<String, crate::Texture>,
)> {
    let docs: Vec<(String, Node)> = ex
        .out
        .iter()
        .filter(|(_, n)| n.html.is_some())
        .map(|(id, n)| (id.clone(), n.clone()))
        .collect();
    let mut out = Vec::new();
    for (id, mut node) in docs {
        let Some(html) = node.html.take() else {
            continue;
        };
        let path = pointer(["nodes", &id, "html"]);
        let d = crate::html::expand(&id, &html, &node.with);
        node.with.clear();
        ex.out.insert(id.clone(), node);
        for (error, code, message, fix) in d.issues {
            let severity = if error {
                Severity::Error
            } else {
                Severity::Warning
            };
            ex.issue(severity, code, path.clone(), message, fix);
        }
        for (k, n) in d.nodes {
            ex.insert(k, n, Some(&path));
        }
        out.push((d.materials, d.textures));
    }
    out
}

/// Replace a shattering box with a group of chunk bodies (`<id>.chunk.<k>`).
#[cfg(feature = "authoring")]
fn shatter(ex: &mut Expander, seed: u64, id: &str, mut node: Node) {
    let Some(sh) = node.shatter.take() else {
        return;
    };
    let path = pointer(["nodes", id, "shatter"]);
    let size = match node.mesh.as_ref().map(|m| &m.geometry) {
        Some(crate::Geometry::Box { size }) | Some(crate::Geometry::RoundedBox { size, .. }) => {
            *size
        }
        _ => {
            ex.issue(
                Severity::Warning,
                "shatter_needs_box",
                path,
                format!("`{id}` shatters but its mesh is not a box, so it stays whole"),
                "give it a box mesh, e.g. {\"box\": {\"size\": [2, 1, 0.3]}}".into(),
            );
            ex.out.insert(id.to_string(), node);
            return;
        }
    };
    let Some(mesh) = node.mesh.take() else {
        return;
    };
    node.body = None;
    ex.out.insert(id.to_string(), node.clone());
    let n = sh.pieces.map(|p| p.clamp(1, 12));
    let piece = [0, 1, 2].map(|k| size[k] / n[k] as f32);
    // splitmix64: deterministic per scene seed, node and chunk.
    let mut state = seed
        ^ id.bytes().fold(0xcbf2_9ce4_8422_2325u64, |h, b| {
            (h ^ b as u64).wrapping_mul(0x100_0000_01b3)
        });
    let mut rand = move || {
        state = state.wrapping_add(0x9e37_79b9_7f4a_7c15);
        let mut z = state;
        z = (z ^ (z >> 30)).wrapping_mul(0xbf58_476d_1ce4_e5b9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94d0_49bb_1331_11eb);
        ((z ^ (z >> 31)) >> 40) as f32 / (1u64 << 24) as f32
    };
    let rot = node.transform.rotation.map(f32::to_radians);
    let q = |v: [f32; 3]| {
        // Same order as node transforms: rotations about x, then y, then z.
        let (sx, cx) = rot[0].sin_cos();
        let (sy, cy) = rot[1].sin_cos();
        let (sz, cz) = rot[2].sin_cos();
        let v = [v[0], v[1] * cx - v[2] * sx, v[1] * sx + v[2] * cx];
        let v = [v[0] * cy + v[2] * sy, v[1], -v[0] * sy + v[2] * cy];
        [v[0] * cz - v[1] * sz, v[0] * sz + v[1] * cz, v[2]]
    };
    let mut k = 0;
    for ix in 0..n[0] {
        for iy in 0..n[1] {
            for iz in 0..n[2] {
                let c = [
                    (ix as f32 + 0.5) * piece[0] - size[0] / 2.0,
                    (iy as f32 + 0.5) * piece[1] - size[1] / 2.0,
                    (iz as f32 + 0.5) * piece[2] - size[2] / 2.0,
                ];
                let away = [0, 1, 2].map(|a| c[a] - sh.from[a]);
                let len = away.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-3);
                let boost = sh.speed * (0.6 + 0.8 * rand());
                let mut v = q(away.map(|x| x / len * boost));
                v[1] += sh.speed * 0.25 * rand();
                let spin = [0; 3].map(|_| (rand() * 2.0 - 1.0) * sh.spin);
                let mut m = mesh.clone();
                // A hair smaller, so neighbours don't start out touching.
                m.geometry = crate::Geometry::Box {
                    size: piece.map(|p| p * 0.985),
                };
                m.skin = None;
                m.instances = None;
                let chunk = Node {
                    parent: Some(id.to_string()),
                    transform: crate::Transform {
                        position: c,
                        ..crate::Transform::default()
                    },
                    visible: true,
                    opacity: 1.0,
                    interactive: node.interactive,
                    color: node.color,
                    mesh: Some(m),
                    body: Some(crate::Body {
                        body_type: crate::BodyType::Dynamic,
                        shape: None,
                        collider: None,
                        mass: piece.iter().product::<f32>().max(1e-4) * 600.0,
                        bounce: 0.15,
                        friction: 0.7,
                        velocity: v,
                        spin,
                        start: sh.start,
                        // Rubble sinks unless the whole was set to float.
                        buoyancy: node.body.as_ref().map_or(0.3, |b| b.buoyancy),
                    }),
                    ..Node::default()
                };
                ex.insert(format!("{id}.chunk.{k}"), chunk, Some(&path));
                k += 1;
            }
        }
    }
}

struct Expander<'a> {
    scene: &'a Scene,
    out: BTreeMap<String, Node>,
    origins: BTreeMap<String, Origin>,
    issues: Vec<Issue>,
    full: bool,
}

struct Copy<'r> {
    id: String,
    vars: [(&'static str, f64); 5],
    offset: Vec3,
    each: Option<(usize, &'r BTreeMap<String, Value>)>,
}

impl Expander<'_> {
    fn issue(
        &mut self,
        severity: Severity,
        code: &str,
        path: String,
        message: String,
        fix: String,
    ) {
        self.issues.push(Issue {
            severity,
            code: code.into(),
            path,
            message,
            suggested_fix: fix,
        });
    }

    fn insert(&mut self, id: String, node: Node, origin: Option<&str>) {
        if self.out.len() >= MAX_EXPANDED_NODES {
            if !self.full {
                self.full = true;
                self.issue(
                    Severity::Error,
                    "too_many_nodes",
                    "/nodes".into(),
                    format!("prefabs and repeats expand to more than {MAX_EXPANDED_NODES} nodes"),
                    "lower repeat counts, or draw many copies of one mesh with `mesh.instances` instead".into(),
                );
            }
            return;
        }
        if let Some(path) = origin {
            self.origins.insert(
                id.clone(),
                Origin {
                    path: path.to_string(),
                },
            );
        }
        self.out.insert(id, node);
    }

    fn copies<'r>(&mut self, id: &str, node: &'r Node, path: &str) -> Vec<Copy<'r>> {
        let Some(r) = &node.repeat else {
            return vec![Copy {
                id: id.to_string(),
                vars: [
                    ("i", 0.0),
                    ("n", 1.0),
                    ("ix", 0.0),
                    ("iy", 0.0),
                    ("iz", 0.0),
                ],
                offset: [0.0; 3],
                each: None,
            }];
        };
        if r.copies() > u64::from(MAX_REPEAT) {
            self.issue(
                Severity::Error,
                "out_of_range",
                format!("{path}/repeat"),
                format!(
                    "repeat creates {} copies, at most {MAX_REPEAT} are allowed",
                    r.copies()
                ),
                "for many copies of one mesh use `mesh.instances` (one draw call) instead".into(),
            );
            return Vec::new();
        }
        let n = r.copies() as f64;
        let mut out = Vec::new();
        if !r.each.is_empty() {
            for (k, p) in r.each.iter().enumerate() {
                let kf = k as f64;
                out.push(Copy {
                    id: format!("{id}.{k}"),
                    vars: [("i", kf), ("n", n), ("ix", kf), ("iy", 0.0), ("iz", 0.0)],
                    offset: r.step.map(|s| s * k as f32),
                    each: Some((k, p)),
                });
            }
        } else if let Some([nx, ny, nz]) = r.grid {
            let mut k = 0usize;
            for z in 0..nz {
                for y in 0..ny {
                    for x in 0..nx {
                        out.push(Copy {
                            id: format!("{id}.{k}"),
                            vars: [
                                ("i", k as f64),
                                ("n", n),
                                ("ix", f64::from(x)),
                                ("iy", f64::from(y)),
                                ("iz", f64::from(z)),
                            ],
                            offset: [
                                x as f32 * r.spacing[0],
                                y as f32 * r.spacing[1],
                                z as f32 * r.spacing[2],
                            ],
                            each: None,
                        });
                        k += 1;
                    }
                }
            }
        } else {
            for k in 0..r.count.unwrap_or(0) {
                let kf = f64::from(k);
                out.push(Copy {
                    id: format!("{id}.{k}"),
                    vars: [("i", kf), ("n", n), ("ix", kf), ("iy", 0.0), ("iz", 0.0)],
                    offset: r.step.map(|s| s * k as f32),
                    each: None,
                });
            }
        }
        out
    }

    /// Place `node` (which uses a prefab and/or repeats) as `id`.
    fn place(&mut self, id: &str, node: &Node, parent: Option<String>, path: &str, depth: u32) {
        for copy in self.copies(id, node, path) {
            let mut env = Env {
                seed: expr::hash_str(self.scene.seed, &copy.id),
                ..Env::default()
            };
            for (k, v) in copy.vars {
                env.set(k, Val::Num(v));
            }
            let mut group = node.clone();
            group.use_prefab = None;
            group.params.clear();
            group.with.clear();
            group.repeat = None;
            group.parent = parent.clone();
            for (p, o) in group.transform.position.iter_mut().zip(copy.offset) {
                *p += o;
            }
            let Some(pname) = node.use_prefab.as_deref() else {
                self.insert(copy.id, group, Some(path));
                continue;
            };
            let Some(prefab) = self.scene.prefabs.get(pname) else {
                let fix = match did_you_mean(pname, self.scene.prefabs.keys().map(String::as_str)) {
                    Some(s) => format!("did you mean prefab `{s}`? {{\"op\":\"replace\",\"path\":\"{path}/use\",\"value\":\"{s}\"}}"),
                    None => format!("define it first: {{\"op\":\"add\",\"path\":\"/prefabs/{}\",\"value\":{{\"nodes\":{{}}}}}}", escape_pointer(pname)),
                };
                // Like other references: a warning while streaming (the
                // prefab may come in a later patch), an error when final.
                self.issue(
                    Severity::Warning,
                    "dangling_ref",
                    format!("{path}/use"),
                    format!("prefab `{pname}` is not defined (an empty group is placed meanwhile)"),
                    fix,
                );
                self.insert(copy.id, group, Some(path));
                continue;
            };
            if depth >= MAX_PREFAB_DEPTH {
                self.issue(
                    Severity::Error,
                    "prefab_cycle",
                    format!("{path}/use"),
                    format!("prefab `{pname}` nests more than {MAX_PREFAB_DEPTH} levels deep (a prefab probably uses itself)"),
                    "remove the template node that places this prefab inside itself".into(),
                );
                continue;
            }
            let ppath = pointer(["prefabs", pname]);
            // Parameters: defaults, then the placement's params, then `each`.
            for (k, v) in &prefab.params {
                match self.subst(
                    v,
                    &env,
                    &format!("{ppath}/params/{}", escape_pointer(k)),
                    &prefab.params,
                ) {
                    Some(val) => env.vars.insert(k.clone(), val_of(&val)),
                    None => continue,
                };
            }
            let mut overrides: Vec<(String, &String, &Value)> = node
                .params
                .iter()
                .map(|(k, v)| (format!("{path}/params/{}", escape_pointer(k)), k, v))
                .collect();
            if let Some((k, each)) = copy.each {
                for (key, v) in each {
                    overrides.push((
                        format!("{path}/repeat/each/{k}/{}", escape_pointer(key)),
                        key,
                        v,
                    ));
                }
            }
            for (opath, key, v) in overrides {
                if !prefab.params.contains_key(key) {
                    let fix = match did_you_mean(key, prefab.params.keys().map(String::as_str)) {
                        Some(s) => format!("did you mean `{s}`?"),
                        None if prefab.params.is_empty() => format!("declare it in the prefab: {{\"op\":\"add\",\"path\":\"{ppath}/params\",\"value\":{{\"{key}\":0}}}}"),
                        None => format!("declare it in the prefab's params ({}) first", prefab.params.keys().cloned().collect::<Vec<_>>().join(", ")),
                    };
                    self.issue(
                        Severity::Warning,
                        "unknown_param",
                        opath.clone(),
                        format!("prefab `{pname}` has no param `{key}` (ignored)"),
                        fix,
                    );
                    continue;
                }
                if let Some(val) = self.subst(v, &env, &opath, &prefab.params) {
                    env.vars.insert(key.clone(), val_of(&val));
                }
            }
            if let Some(root) = &prefab.root {
                if let Some(r) = self.subst(root, &env, &format!("{ppath}/root"), &prefab.params) {
                    self.merge_root(&mut group, r, &format!("{ppath}/root"));
                }
            }
            self.insert(copy.id.clone(), group, Some(path));
            for (tid, tmpl) in &prefab.nodes {
                let tpath = pointer(["prefabs", pname, "nodes", tid]);
                let mut v = tmpl.clone();
                if let Some(w) = node.with.get(tid) {
                    deep_merge(&mut v, w);
                }
                let Some(mut v) = self.subst(&v, &env, &tpath, &prefab.params) else {
                    continue;
                };
                let full = format!("{}.{tid}", copy.id);
                let tparent = v
                    .as_object_mut()
                    .and_then(|o| o.remove("parent"))
                    .and_then(|p| p.as_str().map(str::to_string));
                let child_parent = match tparent {
                    Some(p) if prefab.nodes.contains_key(&p) && p != *tid => {
                        format!("{}.{p}", copy.id)
                    }
                    Some(p) => {
                        let fix = match did_you_mean(&p, prefab.nodes.keys().map(String::as_str)) {
                            Some(s) => format!("did you mean `{s}`? {{\"op\":\"replace\",\"path\":\"{tpath}/parent\",\"value\":\"{s}\"}}"),
                            None => format!("template parents name another node of the same prefab; remove it to attach to the placed node: {{\"op\":\"remove\",\"path\":\"{tpath}/parent\"}}"),
                        };
                        self.issue(
                            Severity::Warning,
                            "dangling_ref",
                            format!("{tpath}/parent"),
                            format!("`{p}` is not another node of prefab `{pname}`"),
                            fix,
                        );
                        copy.id.clone()
                    }
                    None => copy.id.clone(),
                };
                let mut child: Node = match serde_path_to_error::deserialize(Objects(&v)) {
                    Ok(n) => n,
                    Err(e) => {
                        self.issues.push(structural_issue_at(&e, &tpath));
                        continue;
                    }
                };
                // Skin bones naming nodes of this prefab bend this copy's bones.
                if let Some(skin) = child.mesh.as_mut().and_then(|m| m.skin.as_mut()) {
                    for b in &mut skin.bones {
                        if prefab.nodes.contains_key(b.as_str()) {
                            *b = format!("{}.{b}", copy.id);
                        }
                    }
                }
                // So do IK goals and constraint targets.
                #[cfg(feature = "authoring")]
                child.rig_refs(|r| {
                    if prefab.nodes.contains_key(r.as_str()) {
                        *r = format!("{}.{r}", copy.id);
                    }
                });
                if child.use_prefab.is_some() || child.repeat.is_some() {
                    self.place(&full, &child, Some(child_parent), &tpath, depth + 1);
                } else {
                    child.parent = Some(child_parent);
                    self.insert(full, child, Some(&tpath));
                }
            }
            for k in node.with.keys() {
                if !prefab.nodes.contains_key(k) {
                    let fix = match did_you_mean(k, prefab.nodes.keys().map(String::as_str)) {
                        Some(s) => format!("did you mean `{s}`? rename the key: {{\"op\":\"move\",\"from\":\"{path}/with/{k}\",\"path\":\"{path}/with/{s}\"}}"),
                        None => format!("`with` keys name nodes of the prefab: {}", prefab.nodes.keys().cloned().collect::<Vec<_>>().join(", ")),
                    };
                    self.issue(
                        Severity::Error,
                        "unknown_override",
                        format!("{path}/with/{}", escape_pointer(k)),
                        format!("prefab `{pname}` has no node `{k}`"),
                        fix,
                    );
                }
            }
        }
    }

    /// Substitute `=` expressions in `v`. On error, reports it (pointing at
    /// the exact string) and returns `None`.
    fn subst(
        &mut self,
        v: &Value,
        env: &Env,
        path: &str,
        params: &BTreeMap<String, Value>,
    ) -> Option<Value> {
        match substitute(v, env) {
            Ok(v) => Some(v),
            Err((sub, src, msg)) => {
                let at = format!("{path}{sub}");
                let unknown = msg
                    .strip_prefix("unknown name `")
                    .and_then(|m| m.strip_suffix('`'));
                let names = params.keys().map(String::as_str).chain(COPY_VARS);
                let fix = match unknown {
                    Some(u) => match did_you_mean(u, names) {
                        Some(s) => format!("did you mean `{s}`? {{\"op\":\"replace\",\"path\":\"{at}\",\"value\":\"={}\"}}", replace_ident(&src, u, s)),
                        None => format!("declare `{u}` in the prefab's params, or use one of: {}", params.keys().map(String::as_str).chain(COPY_VARS).collect::<Vec<_>>().join(", ")),
                    },
                    None => "expressions support numbers, 'strings', [arrays], + - * / %, comparisons, && || !, and floor ceil round abs sqrt pow min max clamp lerp sin cos pick if len rand str; start with `==` for a literal string beginning with `=`".into(),
                };
                self.issue(
                    Severity::Error,
                    "bad_expression",
                    at,
                    format!("cannot evaluate `={src}`: {msg}"),
                    fix,
                );
                None
            }
        }
    }

    fn merge_root(&mut self, group: &mut Node, root: Value, path: &str) {
        let Value::Object(mut root) = root else {
            self.issue(
                Severity::Error,
                "invalid_type",
                path.into(),
                "prefab `root` must be an object of node fields".into(),
                format!("{{\"op\":\"replace\",\"path\":\"{path}\",\"value\":{{}}}}"),
            );
            return;
        };
        let transform = root.remove("transform");
        // Through text, not `to_value`: the authoring bundle already has the
        // text serializer, and a second (`Value`) one costs ~5 KB brotli.
        let text = serde_json::to_string(&*group).expect("node serializes");
        let mut g: Value = serde_json::from_str(&text).expect("serialized node parses");
        if let Value::Object(go) = &mut g {
            for (k, v) in root {
                if go.get(&k).is_none_or(Value::is_null) {
                    go.insert(k, v);
                }
            }
        }
        match serde_path_to_error::deserialize::<_, Node>(Objects(&g)) {
            Ok(n) => *group = n,
            Err(e) => {
                self.issues.push(structural_issue_at(&e, path));
                return;
            }
        }
        if let Some(t) = transform {
            match serde_path_to_error::deserialize::<_, crate::Transform>(Objects(&t)) {
                Ok(t) => {
                    let g = &mut group.transform;
                    for k in 0..3 {
                        g.position[k] += t.position[k];
                        g.rotation[k] += t.rotation[k];
                        g.scale[k] *= t.scale[k];
                    }
                }
                Err(e) => self
                    .issues
                    .push(structural_issue_at(&e, &format!("{path}/transform"))),
            }
        }
    }
}

fn val_of(v: &Value) -> Val {
    Val::from_json(v).unwrap_or(Val::Num(0.0))
}

fn replace_ident(src: &str, from: &str, to: &str) -> String {
    let mut out = String::new();
    let mut word = String::new();
    let flush = |word: &mut String, out: &mut String| {
        out.push_str(if word == from { to } else { word.as_str() });
        word.clear();
    };
    for c in src.chars() {
        if c.is_ascii_alphanumeric() || c == '_' {
            word.push(c);
        } else {
            flush(&mut word, &mut out);
            out.push(c);
        }
    }
    flush(&mut word, &mut out);
    out
}

/// Replace every `=` string in `v` by its value. Errors carry the JSON
/// Pointer (relative to `v`), the expression and the message.
pub fn substitute(v: &Value, env: &Env) -> Result<Value, (String, String, String)> {
    match v {
        Value::String(s) => {
            if let Some(rest) = s.strip_prefix("==") {
                Ok(Value::String(format!("={rest}")))
            } else if let Some(src) = s.strip_prefix('=') {
                expr::eval(src, env)
                    .map(|x| x.to_json())
                    .map_err(|m| (String::new(), src.to_string(), m))
            } else {
                Ok(v.clone())
            }
        }
        Value::Array(a) => a
            .iter()
            .enumerate()
            .map(|(i, x)| substitute(x, env).map_err(|(p, s, m)| (format!("/{i}{p}"), s, m)))
            .collect::<Result<Vec<_>, _>>()
            .map(Value::Array),
        Value::Object(o) => {
            let mut out = Map::new();
            for (k, x) in o {
                let x = substitute(x, env)
                    .map_err(|(p, s, m)| (format!("/{}{p}", escape_pointer(k)), s, m))?;
                out.insert(k.clone(), x);
            }
            Ok(Value::Object(out))
        }
        _ => Ok(v.clone()),
    }
}

/// RFC 7396-style merge: objects merge key by key, anything else replaces.
pub fn deep_merge(base: &mut Value, over: &Value) {
    match (base, over) {
        (Value::Object(b), Value::Object(o)) => {
            for (k, v) in o {
                match b.get_mut(k) {
                    Some(slot) => deep_merge(slot, v),
                    None => {
                        b.insert(k.clone(), v.clone());
                    }
                }
            }
        }
        (slot, v) => *slot = v.clone(),
    }
}

#[cfg(all(test, feature = "authoring"))]
mod tests {
    use super::*;
    use crate::{validate_value, Mode};
    use serde_json::json;

    fn scene(v: Value) -> Scene {
        serde_json::from_value(v).unwrap()
    }

    fn city() -> Value {
        json!({
            "materials": {"paint": {"color": "#ffffff"}},
            "prefabs": {
                "car": {
                    "params": {"color": "#f2c230", "len": 4},
                    "nodes": {
                        "body": {"mesh": {"geometry": {"box": {"size": "=[2, 0.9, len]"}}, "material": "paint"}, "color": "=color"},
                        "cab": {"parent": "body", "transform": {"position": [0, 0.8, "=len * 0.1"]}}
                    }
                }
            },
            "nodes": {
                "solo": {"use": "car", "transform": {"position": [5, 0, 0]}, "params": {"color": "#d23a33"}},
                "row": {"use": "car", "repeat": {"count": 3, "step": [0, 0, 6]}, "params": {"len": "=4 + i"}},
                "plain": {"repeat": {"grid": [2, 1, 2], "spacing": [3, 1, 3]}, "mesh": {"geometry": {"sphere": {}}}}
            }
        })
    }

    #[test]
    fn skin_bones_follow_each_copy() {
        let s = scene(json!({
            "prefabs": {"arm": {"nodes": {
                "shoulder": {},
                "elbow": {"parent": "shoulder", "transform": {"position": [1, 0, 0]}},
                "sleeve": {"mesh": {"geometry": {"box": {}}, "skin": {"bones": ["shoulder", "elbow", "torso"]}}}
            }}},
            "nodes": {"torso": {}, "left": {"use": "arm"}, "right": {"use": "arm"}}
        }));
        let ex = expand(&s);
        let bones = |id: &str| {
            ex.scene.nodes[id]
                .mesh
                .as_ref()
                .unwrap()
                .skin
                .as_ref()
                .unwrap()
                .bones
                .clone()
        };
        assert_eq!(
            bones("left.sleeve"),
            ["left.shoulder", "left.elbow", "torso"]
        );
        assert_eq!(
            bones("right.sleeve"),
            ["right.shoulder", "right.elbow", "torso"]
        );
    }

    #[test]
    fn expands_prefabs_repeats_and_params() {
        let s = scene(city());
        let ex = expand(&s);
        assert!(ex.issues.is_empty(), "{:?}", ex.issues);
        let n = &ex.scene.nodes;
        assert_eq!(n["solo"].transform.position, [5.0, 0.0, 0.0]);
        assert!(n["solo"].use_prefab.is_none());
        assert_eq!(n["solo.body"].parent.as_deref(), Some("solo"));
        assert_eq!(n["solo.cab"].parent.as_deref(), Some("solo.body"));
        assert_eq!(
            n["solo.body"].color,
            Some(crate::Color::from_rgb8(0xd2, 0x3a, 0x33))
        );
        assert_eq!(n["row.2"].transform.position, [0.0, 0.0, 12.0]);
        let size = |id: &str| match &n[id].mesh.as_ref().unwrap().geometry {
            crate::Geometry::Box { size } => *size,
            _ => panic!(),
        };
        assert_eq!(size("row.0.body"), [2.0, 0.9, 4.0]);
        assert_eq!(size("row.2.body"), [2.0, 0.9, 6.0]);
        assert_eq!(n["row.1.cab"].transform.position[2], 0.5);
        assert_eq!(n["plain.3"].transform.position, [3.0, 0.0, 3.0]);
        assert!(!n.contains_key("row") && !n.contains_key("plain"));
        assert_eq!(n.len(), 3 + 3 * 3 + 4);
        assert_eq!(ex.origins["row.1.cab"].path, "/prefabs/car/nodes/cab");
        // Deterministic and validates cleanly.
        assert_eq!(expand(&s).scene.nodes, ex.scene.nodes);
        let v = validate_value(&city(), Mode::Final);
        assert!(v.report.is_clean(), "{}", v.report);
    }

    #[test]
    fn each_with_root_nesting_and_rand() {
        let s = scene(json!({
            "seed": 3,
            "prefabs": {
                "window": {"nodes": {"pane": {"mesh": {"geometry": {"box": {}}}}}},
                "house": {
                    "params": {"x": 0, "h": 10, "jitter": "=rand()"},
                    "root": {"transform": {"position": "=[x, 0, 0]"}, "opacity": 0.5},
                    "nodes": {
                        "walls": {"mesh": {"geometry": {"box": {"size": "=[4, h, 4]"}}}},
                        "win": {"use": "window", "repeat": {"count": "=floor(h / 5)", "step": [0, 2, 0]}}
                    }
                }
            },
            "nodes": {"street": {"use": "house", "repeat": {"each": [{"x": -5}, {"x": 5, "h": 15}]}, "with": {"walls": {"visible": false}}}}
        }));
        let ex = expand(&s);
        // Template fields (including a nested repeat count) are expressions.
        assert!(ex.issues.is_empty(), "{:?}", ex.issues);
        assert!(ex.scene.nodes.contains_key("street.0.win.1.pane"));
        assert!(!ex.scene.nodes.contains_key("street.0.win.2"));
        assert!(ex.scene.nodes.contains_key("street.1.win.2.pane"));
        let s = scene(json!({
            "prefabs": {
                "window": {"nodes": {"pane": {"mesh": {"geometry": {"box": {}}}}}},
                "house": {
                    "params": {"x": 0, "h": 10},
                    "root": {"transform": {"position": "=[x, 0, 0]"}, "opacity": 0.5},
                    "nodes": {
                        "walls": {"mesh": {"geometry": {"box": {"size": "=[4, h, 4]"}}}},
                        "win": {"use": "window", "repeat": {"count": 2, "step": [0, 2, 0]}, "transform": {"position": "=[0, h / 2, 2]"}}
                    }
                }
            },
            "nodes": {"street": {"use": "house", "transform": {"position": [0, 0, 1]}, "repeat": {"each": [{"x": -5}, {"x": 5, "h": 15}]}, "with": {"walls": {"visible": false}}}}
        }));
        let ex = expand(&s);
        assert!(ex.issues.is_empty(), "{:?}", ex.issues);
        let n = &ex.scene.nodes;
        assert_eq!(n["street.1"].transform.position, [5.0, 0.0, 1.0]);
        assert_eq!(n["street.1"].opacity, 0.5);
        assert!(!n["street.0.walls"].visible);
        assert_eq!(n["street.1.win.1"].transform.position, [0.0, 9.5, 2.0]);
        assert_eq!(
            n["street.1.win.1.pane"].parent.as_deref(),
            Some("street.1.win.1")
        );
        assert_eq!(n["street.1.win.0"].parent.as_deref(), Some("street.1"));
    }

    #[test]
    fn rand_differs_per_copy_but_is_stable() {
        let v = json!({
            "prefabs": {"p": {"params": {"r": "=rand(0, 10)"}, "nodes": {"m": {"transform": {"position": "=[r, 0, 0]"}}}}},
            "nodes": {"a": {"use": "p", "repeat": {"count": 4}}}
        });
        let s = scene(v);
        let xs: Vec<f32> = (0..4)
            .map(|k| {
                expand(&s).scene.nodes[&format!("a.{k}.m")]
                    .transform
                    .position[0]
            })
            .collect();
        assert!(xs.windows(2).all(|w| w[0] != w[1]));
        assert!(xs.iter().all(|x| (0.0..10.0).contains(x)));
        let again: Vec<f32> = (0..4)
            .map(|k| {
                expand(&s).scene.nodes[&format!("a.{k}.m")]
                    .transform
                    .position[0]
            })
            .collect();
        assert_eq!(xs, again);
    }

    #[test]
    fn errors_point_at_authored_json_with_fixes() {
        let v = json!({
            "prefabs": {"car": {"params": {"color": "#fff"}, "nodes": {
                "body": {"color": "=colour"},
                "wheel": {"parent": "bdy"},
                "bad": {"transform": {"postion": [0, 0, 0]}}
            }}},
            "nodes": {
                "a": {"use": "car", "params": {"colr": "#000"}, "with": {"bodyy": {}}},
                "b": {"use": "cra"}
            }
        });
        let s = scene(v);
        let issues = expand(&s).issues;
        let find = |code: &str| {
            issues
                .iter()
                .find(|i| i.code == code)
                .unwrap_or_else(|| panic!("{code}: {issues:?}"))
        };
        let e = find("bad_expression");
        assert_eq!(e.path, "/prefabs/car/nodes/body/color");
        assert!(
            e.suggested_fix.contains("did you mean `color`"),
            "{}",
            e.suggested_fix
        );
        assert!(e.suggested_fix.contains("\"value\":\"=color\""));
        let dangling = |path: &str| {
            issues
                .iter()
                .any(|i| i.code == "dangling_ref" && i.path == path)
        };
        assert!(dangling("/prefabs/car/nodes/wheel/parent"));
        assert!(dangling("/nodes/b/use"));
        let u = find("unknown_field");
        assert_eq!(u.path, "/prefabs/car/nodes/bad/transform/postion");
        assert!(u
            .suggested_fix
            .contains("/prefabs/car/nodes/bad/transform/position"));
        assert_eq!(find("unknown_param").path, "/nodes/a/params/colr");
        assert!(find("unknown_override")
            .suggested_fix
            .contains("did you mean `body`"));
        assert!(issues
            .iter()
            .any(|i| i.suggested_fix.contains("did you mean prefab `car`")));
    }

    #[test]
    fn self_nesting_is_caught() {
        let v = json!({
            "prefabs": {"loop": {"nodes": {"again": {"use": "loop"}}}},
            "nodes": {"x": {"use": "loop"}}
        });
        let s = scene(v);
        let ex = expand(&s);
        assert!(ex.issues.iter().any(|i| i.code == "prefab_cycle"));
    }

    #[test]
    fn validator_maps_generated_issues_to_templates() {
        let v = json!({
            "prefabs": {
                "car": {"nodes": {"body": {"mesh": {"geometry": {"box": {}}, "material": "pain"}}}},
                "spare": {"nodes": {}}
            },
            "materials": {"paint": {}},
            "nodes": {
                "cars": {"use": "car", "repeat": {"count": 3}},
                "bad": {"repeat": {"count": 2, "grid": [1, 1, 1]}},
                "lonely": {"params": {"x": 1}}
            }
        });
        let r = validate_value(&v, Mode::Final).report;
        let dangling: Vec<_> = r
            .issues
            .iter()
            .filter(|i| i.code == "dangling_ref")
            .collect();
        assert_eq!(dangling.len(), 1, "{r}");
        assert_eq!(dangling[0].path, "/prefabs/car/nodes/body/mesh/material");
        assert!(dangling[0]
            .suggested_fix
            .contains("did you mean material `paint`"));
        let has =
            |code: &str, path: &str| r.issues.iter().any(|i| i.code == code && i.path == path);
        assert!(has("repeat_layout", "/nodes/bad/repeat"), "{r}");
        assert!(has("unused", "/prefabs/spare"), "{r}");
        assert!(has("unused", "/nodes/lonely/params"), "{r}");
    }

    #[test]
    fn prefab_scenes_stream_patch_by_patch() {
        use crate::{Dirty, SceneStream};
        let mut st = SceneStream::new();
        let steps = [
            r##"{"op":"add","path":"/nodes/cars","value":{"use":"car","repeat":{"count":2,"step":[4,0,0]}}}"##,
            r##"{"op":"add","path":"/prefabs/car","value":{"params":{"c":"#ff0000"},"nodes":{"body":{"mesh":{"geometry":{"box":{}}},"color":"=c"}}}}"##,
            r##"{"op":"replace","path":"/nodes/cars/repeat/count","value":3}"##,
            r##"{"op":"add","path":"/nodes/cars/params","value":{"c":"=pick(i, '#00ff00', '#0000ff')"}}"##,
        ];
        for (k, step) in steps.iter().enumerate() {
            let applied = st
                .apply_str(step)
                .unwrap_or_else(|r| panic!("step {k}: {r}"));
            let cs = applied.changes.for_expanded(st.scene());
            assert!(cs.dirty.contains(Dirty::STRUCTURE), "step {k}");
        }
        let ex = st.scene().expanded();
        assert_eq!(ex.nodes["cars.2"].transform.position, [8.0, 0.0, 0.0]);
        assert_eq!(
            ex.nodes["cars.1.body"].color,
            Some(crate::Color::from_rgb8(0, 0, 255))
        );
        // The document keeps the authored (unexpanded) form.
        assert!(st.document()["nodes"].get("cars.0").is_none());
        assert_eq!(st.document()["nodes"]["cars"]["use"], "car");
        assert!(st.finalize().is_clean(), "{}", st.finalize());
        // A bad expression is rejected and the last good scene stays live.
        let a = st
            .apply_str(r##"{"op":"replace","path":"/prefabs/car/nodes/body/color","value":"=cc"}"##)
            .unwrap_err();
        assert!(a.issues.iter().any(|i| i.code == "bad_expression"), "{a}");
        assert!(st.scene().prefabs["car"].nodes["body"]["color"] == "=c");
    }

    #[test]
    fn untemplated_scenes_are_borrowed() {
        let s = scene(json!({"nodes": {"a": {}}}));
        assert!(matches!(s.expanded(), Cow::Borrowed(_)));
    }
}
