//! Film tools for long edits: dissolves and dips between shots, per-shot
//! time remaps (speed ramps, freeze frames, reverse), per-shot and
//! per-sequence post, shot-owned nodes (only the playing shot's nodes and
//! textures are drawn and resident), weather presets and glowing materials.
//!
//! Native tools (CLI, export, verify) have the `film` feature; the browser
//! bundles do not, so none of this reaches the wasm players.

use std::collections::{BTreeMap, BTreeSet};

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::{
    AnimValue, Color, Dof, Easing, Emitter, Grade, Keyframe, Material, Node, ParticlePreset,
    Particles, PostFx, Property, Scene, Shot, ShotTransition, Track, Transform, Vec3,
};

/// Which moment of a shot's action plays at each moment of the cut. Times
/// are shot seconds: 0 is the shot's first frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct TimeRemap {
    /// Constant playback rate: 0.25 is quarter-speed slow motion, 2 is
    /// double speed. Ignored when `keys` are given.
    #[serde(skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 100.0))]
    pub speed: f64,
    /// A speed ramp: each key plays action time `source` at shot time `t`,
    /// with its `easing` shaping the way to the next key. Before the first
    /// and after the last key the nearest segment's speed carries on.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub keys: Vec<RemapKey>,
    /// Freeze frame: from this shot time on, the picture holds (camera,
    /// animation and particles stop; grain keeps running).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0))]
    pub freeze: Option<f64>,
    /// Play the shot backwards: its last moment first.
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub reverse: bool,
}

impl Default for TimeRemap {
    fn default() -> Self {
        Self {
            speed: 1.0,
            keys: Vec::new(),
            freeze: None,
            reverse: false,
        }
    }
}

fn is_one(v: &f64) -> bool {
    *v == 1.0
}

/// One key of a speed ramp.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct RemapKey {
    /// Shot time in seconds.
    pub t: f64,
    /// Action time in seconds shown at `t`.
    pub source: f64,
    /// Curve from this key to the next (linear by default: constant speed).
    #[serde(default = "linear", skip_serializing_if = "is_linear")]
    pub easing: Easing,
}

fn linear() -> Easing {
    Easing::Linear
}
fn is_linear(e: &Easing) -> bool {
    *e == Easing::Linear
}

impl TimeRemap {
    /// Action time for shot time `u` in a shot `duration` seconds long.
    pub fn source(&self, u: f64, duration: f64) -> f64 {
        let u = self.freeze.map_or(u, |f| u.min(f.max(0.0)));
        let s = if self.keys.is_empty() {
            u * self.speed.max(0.0)
        } else {
            keyed(&self.keys, u)
        };
        if self.reverse {
            duration - s
        } else {
            s
        }
    }
}

fn keyed(keys: &[RemapKey], u: f64) -> f64 {
    let slope = |a: &RemapKey, b: &RemapKey| {
        let dt = b.t - a.t;
        if dt.abs() < 1e-9 {
            1.0
        } else {
            (b.source - a.source) / dt
        }
    };
    let first = &keys[0];
    if keys.len() == 1 {
        return first.source + (u - first.t);
    }
    if u <= first.t {
        return first.source + (u - first.t) * slope(first, &keys[1]);
    }
    for w in keys.windows(2) {
        let (a, b) = (&w[0], &w[1]);
        if u < b.t {
            let k = ((u - a.t) / (b.t - a.t).max(1e-9)).clamp(0.0, 1.0);
            return a.source + (b.source - a.source) * f64::from(a.easing.eval(k as f32));
        }
    }
    let n = keys.len();
    let (a, b) = (&keys[n - 2], &keys[n - 1]);
    b.source + (u - b.t) * slope(a, b)
}

/// Post settings a shot or sequence changes; anything left out keeps the
/// scene's `post`. Blends across transitions (a dissolve renders each side
/// with its own).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct PostOverride {
    /// Exposure in stops.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = -8.0, max = 8.0))]
    pub exposure: Option<f32>,
    /// Colour grade (replaces the scene's).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grade: Option<Grade>,
    /// Bloom strength, 0..2.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 2.0))]
    pub bloom: Option<f32>,
    /// Brightness above which bloom starts.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 16.0))]
    pub bloom_threshold: Option<f32>,
    /// How far bloom spreads, 0..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub bloom_radius: Option<f32>,
    /// Diffusion mist, 0..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub mist: Option<f32>,
    /// Depth of field (replaces the scene's); `{"max_blur": 0}` turns it off.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dof: Option<Dof>,
    /// Edge darkening, 0..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub vignette: Option<f32>,
    /// Film grain, 0..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub grain: Option<f32>,
    /// Colour fringing toward the frame edges, 0..1.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub chromatic_aberration: Option<f32>,
}

impl PostOverride {
    pub fn apply(&self, p: &mut PostFx) {
        if let Some(v) = self.exposure {
            p.exposure = v;
        }
        if let Some(g) = self.grade {
            p.grade = Some(g);
        }
        if let Some(v) = self.bloom {
            p.bloom = v;
        }
        if let Some(v) = self.bloom_threshold {
            p.bloom_threshold = v;
        }
        if let Some(v) = self.bloom_radius {
            p.bloom_radius = v;
        }
        if let Some(v) = self.mist {
            p.mist = v;
        }
        if let Some(d) = &self.dof {
            p.dof = Some(d.clone());
        }
        if let Some(v) = self.vignette {
            p.vignette = v;
        }
        if let Some(v) = self.grain {
            p.grain = v;
        }
        if let Some(v) = self.chromatic_aberration {
            p.chromatic_aberration = v;
        }
    }
}

/// A run of shots that share a look (`shots[].sequence` names it).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Sequence {
    /// Post for every shot in the sequence (a shot's own `post` wins).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub post: Option<PostOverride>,
}

/// Each shot's post: the scene's, then its sequence's, then its own.
pub fn shot_posts(scene: &Scene) -> Vec<PostFx> {
    scene
        .shots
        .iter()
        .map(|s| {
            let mut p = scene.post.clone();
            if let Some(o) = s
                .sequence
                .as_ref()
                .and_then(|q| scene.sequences.get(q))
                .and_then(|q| q.post.as_ref())
            {
                o.apply(&mut p);
            }
            if let Some(o) = &s.post {
                o.apply(&mut p);
            }
            p
        })
        .collect()
}

/// Whether any shot changes post (directly or through its sequence).
pub fn posts_vary(scene: &Scene) -> bool {
    scene.shots.iter().any(|s| {
        s.post.is_some()
            || s.sequence
                .as_ref()
                .and_then(|q| scene.sequences.get(q))
                .is_some_and(|q| q.post.is_some())
    })
}

fn mix(a: f32, b: f32, k: f32) -> f32 {
    a + (b - a) * k
}

fn mix_grade(a: Option<Grade>, b: Option<Grade>, k: f32) -> Option<Grade> {
    if a.is_none() && b.is_none() {
        return None;
    }
    let (ga, gb) = (a.unwrap_or_default(), b.unwrap_or_default());
    // A side without split toning blends its strength from zero.
    let split = |g: &Grade| {
        if g.shadows.is_some() || g.highlights.is_some() {
            g.split
        } else {
            0.0
        }
    };
    let hue = |x: Option<Color>, y: Option<Color>| match (x, y) {
        (Some(x), Some(y)) => Some(x.lerp(y, k)),
        (x, y) => x.or(y),
    };
    Some(Grade {
        contrast: mix(ga.contrast, gb.contrast, k),
        saturation: mix(ga.saturation, gb.saturation, k),
        temperature: mix(ga.temperature, gb.temperature, k),
        tint: mix(ga.tint, gb.tint, k),
        shadows: hue(ga.shadows, gb.shadows),
        highlights: hue(ga.highlights, gb.highlights),
        split: mix(split(&ga), split(&gb), k),
        #[cfg(feature = "print")]
        lift: [
            mix(ga.lift[0], gb.lift[0], k),
            mix(ga.lift[1], gb.lift[1], k),
            mix(ga.lift[2], gb.lift[2], k),
        ],
        #[cfg(feature = "print")]
        gamma: [
            mix(ga.gamma[0], gb.gamma[0], k),
            mix(ga.gamma[1], gb.gamma[1], k),
            mix(ga.gamma[2], gb.gamma[2], k),
        ],
        #[cfg(feature = "print")]
        gain: [
            mix(ga.gain[0], gb.gain[0], k),
            mix(ga.gain[1], gb.gain[1], k),
            mix(ga.gain[2], gb.gain[2], k),
        ],
        #[cfg(feature = "print")]
        split_balance: mix(ga.split_balance, gb.split_balance, k),
        #[cfg(feature = "print")]
        lut: if k < 0.5 { ga.lut } else { gb.lut },
        #[cfg(feature = "print")]
        lut_strength: mix(ga.lut_strength, gb.lut_strength, k),
    })
}

fn mix_dof(a: &Option<Dof>, b: &Option<Dof>, k: f32) -> Option<Dof> {
    let off = |d: &Dof| Dof {
        max_blur: 0.0,
        ..d.clone()
    };
    let (da, db) = match (a, b) {
        (None, None) => return None,
        (Some(x), None) => (x.clone(), off(x)),
        (None, Some(y)) => (off(y), y.clone()),
        (Some(x), Some(y)) => (x.clone(), y.clone()),
    };
    Some(Dof {
        focus: if k < 0.5 { da.focus } else { db.focus },
        distance: mix(da.distance, db.distance, k),
        aperture: mix(da.aperture, db.aperture, k),
        max_blur: mix(da.max_blur, db.max_blur, k),
        range: mix(da.range, db.range, k),
        #[cfg(feature = "print")]
        tilt: [
            mix(da.tilt[0], db.tilt[0], k),
            mix(da.tilt[1], db.tilt[1], k),
        ],
        #[cfg(feature = "print")]
        tilt_center: [
            mix(da.tilt_center[0], db.tilt_center[0], k),
            mix(da.tilt_center[1], db.tilt_center[1], k),
        ],
        #[cfg(feature = "print")]
        plane_normal: if k < 0.5 {
            da.plane_normal
        } else {
            db.plane_normal
        },
    })
}

/// Post blended `k` of the way from `a` to `b` (tone mapping, MSAA and
/// stylise come from `a`).
pub fn mix_post(a: &PostFx, b: &PostFx, k: f32) -> PostFx {
    let k = k.clamp(0.0, 1.0);
    PostFx {
        bloom: mix(a.bloom, b.bloom, k),
        bloom_threshold: mix(a.bloom_threshold, b.bloom_threshold, k),
        bloom_radius: mix(a.bloom_radius, b.bloom_radius, k),
        mist: mix(a.mist, b.mist, k),
        exposure: mix(a.exposure, b.exposure, k),
        grade: mix_grade(a.grade, b.grade, k),
        dof: mix_dof(&a.dof, &b.dof, k),
        vignette: mix(a.vignette, b.vignette, k),
        grain: mix(a.grain, b.grain, k),
        chromatic_aberration: mix(a.chromatic_aberration, b.chromatic_aberration, k),
        ..a.clone()
    }
}

/// A transition window around a cut: `mix` runs 0..1 from the outgoing
/// shot `from` to the incoming `to`. Dissolves render both shots and blend
/// the pictures; other transitions only blend the two shots' post.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Blend {
    pub from: usize,
    pub to: usize,
    pub mix: f32,
    pub dissolve: bool,
}

/// Seconds a transition spans, centred on its cut.
pub fn transition_span(tr: &ShotTransition) -> f64 {
    match tr {
        ShotTransition::Flash { duration, .. }
        | ShotTransition::Fade { duration, .. }
        | ShotTransition::Wipe { duration, .. }
        | ShotTransition::Whip { duration, .. }
        | ShotTransition::Dissolve { duration }
        | ShotTransition::Dip { duration, .. } => duration.max(1e-3),
    }
}

/// The transition window timeline time `t` is in, if any.
pub fn blend_at(shots: &[Shot], t: f64) -> Option<Blend> {
    let mut cut = 0.0;
    for (k, s) in shots.iter().enumerate() {
        if let (Some(tr), true) = (&s.transition, k > 0) {
            let half = transition_span(tr) * 0.5;
            if (t - cut).abs() < half {
                return Some(Blend {
                    from: k - 1,
                    to: k,
                    mix: ((t - (cut - half)) / (2.0 * half)).clamp(0.0, 1.0) as f32,
                    dissolve: matches!(tr, ShotTransition::Dissolve { .. }),
                });
            }
        }
        cut += s.duration.max(0.0);
    }
    None
}

/// Start time of every shot.
pub fn shot_starts(shots: &[Shot]) -> Vec<f64> {
    let mut t = 0.0;
    shots
        .iter()
        .map(|s| {
            let at = t;
            t += s.duration.max(0.0);
            at
        })
        .collect()
}

/// Whether the scene uses anything that needs film rendering (two-pass
/// dissolves, per-shot post, shot-owned nodes or time remaps).
pub fn needs_film(scene: &Scene) -> bool {
    posts_vary(scene)
        || scene.shots.iter().any(|s| {
            !s.nodes.is_empty()
                || s.remap.is_some()
                || matches!(s.transition, Some(ShotTransition::Dissolve { .. }))
        })
}

/// Nodes that are not drawn while only `active` shots play: those with an
/// ancestor (or themselves) listed in some shot's `nodes` but in none of
/// the active shots'.
pub fn hidden_nodes(scene: &Scene, active: &[usize]) -> BTreeSet<String> {
    let mut listed: BTreeMap<&str, bool> = BTreeMap::new();
    for (k, s) in scene.shots.iter().enumerate() {
        for id in &s.nodes {
            let here = listed.entry(id.as_str()).or_insert(false);
            *here |= active.contains(&k);
        }
    }
    let mut out = BTreeSet::new();
    if listed.is_empty() {
        return out;
    }
    for id in scene.nodes.keys() {
        let mut at = Some(id.as_str());
        for _ in 0..256 {
            let Some(cur) = at else { break };
            if listed.get(cur) == Some(&false) {
                out.insert(id.clone());
                break;
            }
            at = scene.nodes.get(cur).and_then(|n| n.parent.as_deref());
        }
    }
    out
}

fn strings<'a>(v: &'a Value, out: &mut BTreeSet<&'a str>) {
    match v {
        Value::String(s) => {
            out.insert(s);
        }
        Value::Array(a) => a.iter().for_each(|x| strings(x, out)),
        Value::Object(o) => o.values().for_each(|x| strings(x, out)),
        _ => {}
    }
}

/// The scene as drawn while only `active` shots play: other shots' nodes
/// removed, and only the materials and textures the rest use (what must be
/// resident on the GPU).
pub fn view(scene: &Scene, active: &[usize]) -> Scene {
    let hidden = hidden_nodes(scene, active);
    let mut out = scene.clone();
    out.nodes.retain(|id, _| !hidden.contains(id));
    let nodes = serde_json::to_value(&out.nodes).unwrap_or(Value::Null);
    let mut used = BTreeSet::new();
    strings(&nodes, &mut used);
    out.materials.retain(|k, _| used.contains(k.as_str()));
    let materials = serde_json::to_value(&out.materials).unwrap_or(Value::Null);
    let mut maps = BTreeSet::new();
    strings(&materials, &mut maps);
    out.textures
        .retain(|k, _| maps.contains(k.as_str()) || used.contains(k.as_str()));
    out.lighting.lights.retain(|_, l| match l {
        crate::Light::Point { parent, .. } | crate::Light::Spot { parent, .. } => {
            parent.as_ref().is_none_or(|p| !hidden.contains(p))
        }
        _ => true,
    });
    out
}

/// Texture maps (material x map with a texture) and materials a scene
/// draws, as the renderer's material table counts them.
pub fn table_use(scene: &Scene) -> (usize, usize) {
    let maps = scene
        .materials
        .values()
        .flat_map(|m| {
            [
                &m.map,
                &m.emissive_map,
                &m.occlusion_map,
                &m.alpha_map,
                &m.normal_map,
                &m.metallic_roughness_map,
            ]
        })
        .flatten()
        .filter(|m| scene.textures.contains_key(&m.texture))
        .count();
    #[cfg(feature = "face")]
    let maps = maps
        + scene
            .materials
            .values()
            .filter_map(|m| m.skin.as_ref())
            .flat_map(|s| s.maps())
            .filter(|m| scene.textures.contains_key(&m.texture))
            .count();
    let finishes = scene
        .materials
        .values()
        .filter(|m| m.map.is_none())
        .filter(|m| {
            m.finish
                .as_ref()
                .is_some_and(|f| !matches!(f, crate::Finish::Water(_)))
        })
        .count();
    (maps + 3 * finishes, scene.materials.len())
}

/// Texture maps the renderer holds for one frame.
pub const MAX_MAPS: usize = 64;
/// Named materials the renderer holds for one frame (its table of 128
/// keeps the default and every preset too).
pub const MAX_MATERIALS: usize = 128 - 1 - crate::MaterialPreset::ALL.len();

/// Weather over an area around a node: falling rain or snow, or drifting
/// ground mist. Expands into particle systems under the node (and, for
/// `wet`, rain-darkened copies of nearby materials).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Weather {
    /// Falling rain with splashes, and optionally wet surfaces.
    Rain(Rain),
    /// Drifting snowflakes.
    Snow(Snow),
    /// Ground mist: soft banks hugging the ground.
    Fog(Mist),
}

/// Rain: streaks falling through a box `area` wide and `height` tall,
/// blown by `wind`, with splashes on the ground (the node's y).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Rain {
    /// 0 is a drizzle, 1 a downpour, 2 a storm.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub intensity: f32,
    /// Wind in metres per second `[x, y, z]`: slants the streaks.
    pub wind: Vec3,
    /// Width and depth of the rain box in metres `[x, z]`.
    pub area: [f32; 2],
    /// Height drops fall from, in metres.
    #[schemars(range(min = 0.5, max = 100.0))]
    pub height: f32,
    /// Falling speed in metres per second.
    #[schemars(range(min = 1.0, max = 40.0))]
    pub speed: f32,
    /// Splashes where drops hit the ground.
    pub splashes: bool,
    /// How wet the meshes around the weather node get, 0..1 (its parent's
    /// subtree, or every mesh for a root node; see `wet_target`): their
    /// materials get `wet`, so ground and other up-facing surfaces darken
    /// and turn glossy while walls stay dry.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub wet: f32,
    /// Which surfaces `wet` reaches: `up` (default: those facing the sky)
    /// or `all` (every surface gets a darker, glossy clear lacquer over
    /// softened bumps, the old look; the street looks varnished).
    #[serde(skip_serializing_if = "WetSurfaces::is_up")]
    pub wet_surfaces: WetSurfaces,
    /// Wet only this node's subtree (a `street_ground` group) instead of
    /// the weather node's parent's.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wet_target: Option<String>,
    /// Colour of the streaks and splashes.
    pub color: Color,
    /// Overrides the scene seed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
}

impl Default for Rain {
    fn default() -> Self {
        Self {
            intensity: 0.6,
            wind: [0.0; 3],
            area: [16.0, 16.0],
            height: 8.0,
            speed: 9.0,
            splashes: true,
            wet: 0.0,
            wet_surfaces: WetSurfaces::Up,
            wet_target: None,
            color: Color::from_rgb8(0xc8, 0xd4, 0xe2),
            seed: None,
        }
    }
}

/// Which surfaces rain wets.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum WetSurfaces {
    /// Surfaces facing up (the material `wet` field).
    #[default]
    Up,
    /// Every surface, with a clear lacquer.
    All,
}

impl WetSurfaces {
    fn is_up(&self) -> bool {
        *self == WetSurfaces::Up
    }
}

/// Snow: soft flakes drifting down through a box, blown by `wind`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Snow {
    /// 0 is a few flakes, 1 steady snow, 2 a blizzard.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub intensity: f32,
    /// Wind in metres per second `[x, y, z]`: carries the flakes sideways.
    pub wind: Vec3,
    /// Width and depth of the snow box in metres `[x, z]`.
    pub area: [f32; 2],
    /// Height flakes fall from, in metres.
    #[schemars(range(min = 0.5, max = 100.0))]
    pub height: f32,
    /// Falling speed in metres per second.
    #[schemars(range(min = 0.05, max = 10.0))]
    pub speed: f32,
    /// Flake size in metres.
    #[schemars(range(min = 0.001, max = 1.0))]
    pub size: f32,
    /// Flake colour.
    pub color: Color,
    /// Overrides the scene seed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
}

impl Default for Snow {
    fn default() -> Self {
        Self {
            intensity: 0.6,
            wind: [0.0; 3],
            area: [16.0, 16.0],
            height: 6.0,
            speed: 0.8,
            size: 0.035,
            color: Color::WHITE,
            seed: None,
        }
    }
}

/// Ground mist: large soft banks drifting with `wind`, `height` deep.
/// Pair with `environment.fog` for distance haze.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Mist {
    /// 0 is a faint wisp, 1 a thick bank, 2 a pea-souper.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub intensity: f32,
    /// Wind in metres per second `[x, y, z]`: how the banks drift.
    pub wind: Vec3,
    /// Width and depth of the misty area in metres `[x, z]`.
    pub area: [f32; 2],
    /// Depth of the mist layer in metres.
    #[schemars(range(min = 0.1, max = 50.0))]
    pub height: f32,
    /// Size of each bank in metres.
    #[schemars(range(min = 0.2, max = 50.0))]
    pub size: f32,
    /// Mist colour: match it to the scene's light (warm at dawn, blue at night).
    pub color: Color,
    /// Overrides the scene seed.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
}

impl Default for Mist {
    fn default() -> Self {
        Self {
            intensity: 0.5,
            wind: [0.3, 0.0, 0.0],
            area: [20.0, 20.0],
            height: 1.5,
            size: 4.0,
            color: Color::from_rgb8(0xdf, 0xe6, 0xee),
            seed: None,
        }
    }
}

/// Soft glow on an emissive material: a rim of the emissive colour toward
/// the silhouette (bloom haloes it), and an optional pulse.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Glow {
    /// Rim strength, 0..4 (0 turns the rim off).
    #[schemars(range(min = 0.0, max = 4.0))]
    pub rim: f32,
    /// How tight the rim hugs the silhouette: 1 is broad, 8 a thin edge.
    #[schemars(range(min = 0.5, max = 8.0))]
    pub power: f32,
    /// Pulse the emission on a beat (a heartbeat, a kick, or a slow
    /// breath). For hand-keyed glow, animate the nodes' `emissive_intensity`
    /// instead (a keyed track wins over the pulse).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pulse: Option<GlowPulse>,
}

impl Default for Glow {
    fn default() -> Self {
        Self {
            rim: 1.5,
            power: 2.5,
            pulse: None,
        }
    }
}

/// The beat a glow pulses on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct GlowPulse {
    /// Tempo in beats per minute. Leave it out to follow the music's beat
    /// grid (`timeline.beats`), or 72 without one.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1.0, max = 400.0))]
    pub bpm: Option<f64>,
    /// Pulse every this many beats.
    #[schemars(range(min = 1, max = 64))]
    pub every: u32,
    /// How far the glow falls between pulses, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub depth: f32,
    /// The pulse's envelope.
    pub shape: PulseShape,
}

impl Default for GlowPulse {
    fn default() -> Self {
        Self {
            bpm: None,
            every: 1,
            depth: 0.6,
            shape: PulseShape::Heartbeat,
        }
    }
}

/// How the glow rises and falls on each beat.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum PulseShape {
    /// A double thump (lub-dub) and a slow fade.
    #[default]
    Heartbeat,
    /// A kick on the beat that decays.
    Beat,
    /// A smooth swell and fall.
    Breathe,
}

/// Whether expansion has film work to do.
pub(crate) fn has_work(scene: &Scene) -> bool {
    scene.nodes.values().any(|n| n.weather.is_some())
        || scene
            .materials
            .values()
            .any(|m| m.glow.as_ref().is_some_and(|g| g.pulse.is_some()) || m.finish.is_some())
        || crate::staging::has_work(scene)
}

/// Expand staging helpers, weather nodes, glow pulses and finishes into
/// plain nodes, particles, lights, materials, textures and tracks.
pub(crate) fn expand(scene: &mut Scene) {
    crate::staging::expand(scene);
    let weather: Vec<(String, Weather)> = scene
        .nodes
        .iter()
        .filter_map(|(id, n)| n.weather.clone().map(|w| (id.clone(), w)))
        .collect();
    for (id, w) in weather {
        for (part, node) in weather_nodes(&id, &w) {
            scene.nodes.insert(format!("{id}#{part}"), node);
        }
        if let Weather::Rain(r) = &w {
            if r.wet > 0.0 {
                let root = match &r.wet_target {
                    Some(t) => Some(t.clone()),
                    None => scene.nodes.get(&id).and_then(|n| n.parent.clone()),
                };
                wet(scene, &id, root, r.wet, r.wet_surfaces);
            }
        }
    }
    pulses(scene);
    crate::finish::expand(scene);
}

fn particles(at: Vec3, parent: &str, p: Particles) -> Node {
    Node {
        parent: Some(parent.to_string()),
        transform: Transform {
            position: at,
            ..Default::default()
        },
        particles: Some(p),
        visible: true,
        opacity: 1.0,
        ..Default::default()
    }
}

fn blank() -> Particles {
    Particles {
        preset: None,
        count: 1,
        emitter: Emitter::Point,
        lifetime: 1.0,
        speed: 1.0,
        size: 0.03,
        colors: Vec::new(),
        gravity: [0.0; 3],
        seed: None,
        direction: None,
        spread: None,
        drag: None,
        grow: None,
        glow: None,
        stretch: None,
        trail: false,
        lit: false,
        burst: false,
        start: 0.0,
    }
}

fn faded(c: Color, a: f32) -> Color {
    Color { a, ..c }
}

fn weather_nodes(id: &str, w: &Weather) -> Vec<(&'static str, Node)> {
    let area = |a: [f32; 2]| (a[0].abs().max(0.1), a[1].abs().max(0.1));
    match w {
        Weather::Rain(r) => {
            let (ax, az) = area(r.area);
            let h = r.height.max(0.5);
            let fall = [r.wind[0], r.wind[1] - r.speed.max(1.0), r.wind[2]];
            let speed = (fall[0] * fall[0] + fall[1] * fall[1] + fall[2] * fall[2]).sqrt();
            let life = f64::from(h / speed.max(1.0));
            let k = r.intensity.max(0.0);
            // Start upwind so the slanted streaks cover the area.
            let drift = |v: f32| -v * life as f32 * 0.5;
            let mut out = vec![(
                "rain",
                particles(
                    [drift(r.wind[0]), h * 0.5, drift(r.wind[2])],
                    id,
                    Particles {
                        count: ((k * ax * az * 10.0) as u32).clamp(1, 30_000),
                        emitter: Emitter::Box { size: [ax, h, az] },
                        lifetime: life,
                        speed,
                        size: 0.012,
                        colors: vec![faded(r.color, 0.55), faded(r.color, 0.4)],
                        direction: Some(fall),
                        spread: Some(1.5),
                        stretch: Some(0.03),
                        glow: Some(0.9),
                        seed: r.seed,
                        ..blank()
                    },
                ),
            )];
            if r.splashes && k > 0.0 {
                out.push((
                    "splashes",
                    particles(
                        [0.0, 0.02, 0.0],
                        id,
                        Particles {
                            preset: Some(ParticlePreset::Spray),
                            count: ((k * ax * az * 2.5) as u32).clamp(1, 8_000),
                            emitter: Emitter::Box {
                                size: [ax, 0.01, az],
                            },
                            lifetime: 0.28,
                            speed: 0.9,
                            size: 0.025,
                            colors: vec![faded(r.color, 0.7), faded(r.color, 0.0)],
                            gravity: [0.0, -9.8, 0.0],
                            direction: Some([0.0, 1.0, 0.0]),
                            spread: Some(60.0),
                            grow: Some(1.6),
                            drag: Some(1.5),
                            seed: r.seed.map(|s| s ^ 0x5a17),
                            ..blank()
                        },
                    ),
                ));
            }
            out
        }
        Weather::Snow(s) => {
            let (ax, az) = area(s.area);
            let h = s.height.max(0.5);
            let fall = [s.wind[0], s.wind[1] - s.speed.max(0.05), s.wind[2]];
            let speed = (fall[0] * fall[0] + fall[1] * fall[1] + fall[2] * fall[2]).sqrt();
            let life = f64::from(h / speed.max(0.05));
            let drift = |v: f32| -v * life as f32 * 0.5;
            vec![(
                "snow",
                particles(
                    [drift(s.wind[0]), h * 0.5, drift(s.wind[2])],
                    id,
                    Particles {
                        preset: Some(ParticlePreset::Snow),
                        count: ((s.intensity.max(0.0) * ax * az * 3.0) as u32).clamp(1, 30_000),
                        emitter: Emitter::Box { size: [ax, h, az] },
                        lifetime: life,
                        speed,
                        size: s.size,
                        colors: vec![faded(s.color, 0.95)],
                        direction: Some(fall),
                        spread: Some(25.0),
                        seed: s.seed,
                        ..blank()
                    },
                ),
            )]
        }
        Weather::Fog(m) => {
            let (ax, az) = area(m.area);
            let h = m.height.max(0.1);
            let wind =
                (m.wind[0] * m.wind[0] + m.wind[1] * m.wind[1] + m.wind[2] * m.wind[2]).sqrt();
            let dir = if wind > 1e-4 {
                [m.wind[0] / wind, m.wind[1] / wind, m.wind[2] / wind]
            } else {
                [1.0, 0.0, 0.0]
            };
            let k = m.intensity.max(0.0);
            let size = m.size.max(0.2);
            let count = (k * ax * az / (size * size) * 6.0).clamp(4.0, 600.0) as u32;
            vec![(
                "mist",
                particles(
                    [0.0, h * 0.5, 0.0],
                    id,
                    Particles {
                        preset: Some(ParticlePreset::Smoke),
                        count,
                        emitter: Emitter::Box { size: [ax, h, az] },
                        lifetime: 16.0,
                        speed: wind.max(0.12),
                        size,
                        grow: Some(1.4),
                        colors: vec![
                            faded(m.color, 0.0),
                            faded(m.color, (0.08 + 0.1 * k).min(0.5)),
                            faded(m.color, 0.0),
                        ],
                        direction: Some(dir),
                        spread: Some(25.0),
                        seed: m.seed,
                        ..blank()
                    },
                ),
            )]
        }
    }
}

/// How wet a rain-darkened copy (`<name>_wet<pct>`) is, 0 to 1; 0 for any
/// other material.
pub(crate) fn wet_amount(material: &str) -> f32 {
    match wet_source(material) {
        Some(name) => material[name.len() + 4..]
            .parse::<f32>()
            .map_or(0.0, |p| (p / 100.0).min(1.0)),
        None => 0.0,
    }
}

/// The material a rain-darkened copy (`<name>_wet<pct>`) was made from.
pub(crate) fn wet_source(material: &str) -> Option<&str> {
    let (name, pct) = material.rsplit_once("_wet")?;
    (!pct.is_empty() && pct.bytes().all(|b| b.is_ascii_digit())).then_some(name)
}

/// Wet copies of the materials of meshes in `root`'s subtree (every mesh
/// without one): with `wet` set, or for `All` darker and glossier with a
/// clear lacquer.
fn wet(scene: &mut Scene, id: &str, root: Option<String>, amount: f32, on: WetSurfaces) {
    let w = amount.clamp(0.0, 1.0);
    let inside = |scene: &Scene, node: &str| {
        let Some(root) = &root else { return true };
        let mut at = Some(node);
        for _ in 0..256 {
            match at {
                Some(cur) if cur == root => return true,
                Some(cur) => at = scene.nodes.get(cur).and_then(|n| n.parent.as_deref()),
                None => return false,
            }
        }
        false
    };
    let pct = (w * 100.0).round() as u32;
    let targets: Vec<String> = scene
        .nodes
        .iter()
        .filter(|(nid, n)| n.mesh.is_some() && nid.as_str() != id && inside(scene, nid))
        .map(|(nid, _)| nid.clone())
        .collect();
    for nid in targets {
        let Some(mesh) = scene.nodes.get(&nid).and_then(|n| n.mesh.as_ref()) else {
            continue;
        };
        let name = mesh.material.clone();
        if name.as_deref().is_some_and(|n| wet_source(n).is_some()) {
            continue;
        }
        let (key, base) = match name.as_deref() {
            None => ("default".to_string(), Material::default()),
            Some(n) => match n.strip_prefix(crate::PRESET_REF_PREFIX) {
                Some(p) => match crate::MaterialPreset::ALL.iter().find(|x| x.name() == p) {
                    Some(preset) => (
                        p.to_string(),
                        Material {
                            preset: Some(*preset),
                            ..Default::default()
                        },
                    ),
                    None => continue,
                },
                None => match scene.materials.get(n) {
                    Some(m) => (n.to_string(), m.clone()),
                    None => continue,
                },
            },
        };
        let r = base.resolve();
        if r.unlit || base.water.is_some() || r.transmission > 0.5 {
            continue;
        }
        let wet_name = format!("{key}_wet{pct}");
        if !scene.materials.contains_key(&wet_name) && on == WetSurfaces::Up {
            let mut m = base;
            m.wet = Some(m.wet.unwrap_or(0.0).max(w));
            scene.materials.insert(wet_name.clone(), m);
        } else if !scene.materials.contains_key(&wet_name) {
            let dark = 1.0 - 0.4 * w;
            let mut m = base;
            m.color = Some(Color {
                r: r.color.r * dark,
                g: r.color.g * dark,
                b: r.color.b * dark,
                a: r.color.a,
            });
            m.roughness = Some((r.roughness * (1.0 - 0.75 * w)).max(0.06));
            m.clearcoat = Some(r.clearcoat.max(0.8 * w));
            m.clearcoat_roughness = Some(0.06);
            // Water fills the bumps; a glossy coat over the full relief
            // breaks into fireflies.
            m.normal_scale = Some(m.normal_scale.unwrap_or(1.0) * (1.0 - 0.9 * w));
            scene.materials.insert(wet_name.clone(), m);
        }
        if let Some(mesh) = scene.nodes.get_mut(&nid).and_then(|n| n.mesh.as_mut()) {
            mesh.material = Some(wet_name);
        }
    }
}

/// The beats a pulse lands on within `[0, end]`, with each one's period.
fn pulse_beats(p: &GlowPulse, grid: Option<&crate::Beats>, end: f64) -> Vec<(f64, f64)> {
    let every = f64::from(p.every.max(1));
    let at = |i: f64| -> f64 {
        match (p.bpm, grid) {
            (Some(bpm), _) => i * every * 60.0 / bpm.max(1.0),
            (None, Some(g)) => g.time(i * every),
            (None, None) => i * every * 60.0 / 72.0,
        }
    };
    let mut out = Vec::new();
    let mut i = 0.0;
    while out.len() < 20_000 {
        let (b, next) = (at(i), at(i + 1.0));
        if b > end + 1e-9 {
            break;
        }
        let period = (next - b).max(0.05);
        if b >= -period {
            out.push((b, period));
        }
        i += 1.0;
    }
    out
}

fn key(t: f64, v: f32, easing: Easing) -> Keyframe {
    Keyframe {
        t: t.max(0.0),
        value: AnimValue::Scalar(v),
        easing,
    }
}

/// Emissive-intensity keyframes for every node drawn with a pulsing glow
/// material (nodes with a keyed `emissive_intensity` keep theirs).
fn pulses(scene: &mut Scene) {
    let end = if scene.timeline.duration > 0.0 {
        scene.timeline.duration
    } else {
        10.0
    };
    let grid = scene.timeline.beats.clone().filter(crate::Beats::is_valid);
    let keyed: BTreeSet<String> = scene
        .timeline
        .tracks
        .values()
        .filter(|t| t.property == Property::EmissiveIntensity)
        .map(|t| t.target.clone())
        .collect();
    let mut add = Vec::new();
    for (name, m) in &scene.materials {
        let Some(p) = m.glow.as_ref().and_then(|g| g.pulse.as_ref()) else {
            continue;
        };
        let peak = m.resolve().emissive_intensity;
        let rest = peak * (1.0 - p.depth.clamp(0.0, 1.0));
        let lift = |f: f32| rest + (peak - rest) * f;
        let mut keys = Vec::new();
        for (b, per) in pulse_beats(p, grid.as_ref(), end) {
            let pre = (b - 0.04 * per).max(keys.last().map_or(0.0, |k: &Keyframe| k.t));
            match p.shape {
                PulseShape::Heartbeat => {
                    keys.push(key(pre, rest, Easing::EaseOutQuad));
                    keys.push(key(b, peak, Easing::EaseInOutSine));
                    keys.push(key(b + 0.13 * per, lift(0.35), Easing::EaseOutQuad));
                    keys.push(key(b + 0.24 * per, lift(0.8), Easing::EaseOutCubic));
                    keys.push(key(b + 0.7 * per, rest, Easing::Linear));
                }
                PulseShape::Beat => {
                    keys.push(key(pre, rest, Easing::EaseOutQuad));
                    keys.push(key(b, peak, Easing::EaseOutCubic));
                    keys.push(key(b + 0.6 * per, rest, Easing::Linear));
                }
                PulseShape::Breathe => {
                    keys.push(key(b, rest, Easing::EaseInOutSine));
                    keys.push(key(b + 0.5 * per, peak, Easing::EaseInOutSine));
                }
            }
        }
        keys.retain(|k| k.t <= end + 1.0);
        keys.dedup_by(|b, a| b.t <= a.t);
        if keys.is_empty() {
            continue;
        }
        for (id, n) in &scene.nodes {
            if n.mesh.as_ref().and_then(|m| m.material.as_deref()) == Some(name.as_str())
                && !keyed.contains(id)
            {
                add.push((id.clone(), keys.clone()));
            }
        }
    }
    for (id, keyframes) in add {
        scene.timeline.tracks.insert(
            format!("{id}#glow"),
            Track {
                target: id,
                property: Property::EmissiveIntensity,
                keyframes,
                in_beats: false,
                pulse: None,
                #[cfg(feature = "stylise")]
                wiggle: None,
                curve: Default::default(),
                spring: None,
                #[cfg(feature = "print")]
                hold_fps: None,
            },
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn remap_speed_freeze_reverse() {
        let r = TimeRemap {
            speed: 0.5,
            ..Default::default()
        };
        assert_eq!(r.source(2.0, 4.0), 1.0);
        let r = TimeRemap {
            freeze: Some(1.5),
            ..Default::default()
        };
        assert_eq!(r.source(3.0, 4.0), 1.5);
        assert_eq!(r.source(1.0, 4.0), 1.0);
        let r = TimeRemap {
            reverse: true,
            ..Default::default()
        };
        assert_eq!(r.source(0.0, 4.0), 4.0);
        assert_eq!(r.source(4.0, 4.0), 0.0);
    }

    #[test]
    fn remap_keys_ramp_and_extrapolate() {
        let k = |t: f64, source: f64| RemapKey {
            t,
            source,
            easing: Easing::Linear,
        };
        // Real time, then a quarter-speed stretch, then real time again.
        let r = TimeRemap {
            keys: vec![k(0.0, 0.0), k(1.0, 1.0), k(3.0, 1.5), k(4.0, 2.5)],
            ..Default::default()
        };
        assert_eq!(r.source(0.5, 4.0), 0.5);
        assert!((r.source(2.0, 4.0) - 1.25).abs() < 1e-9);
        assert!((r.source(5.0, 4.0) - 3.5).abs() < 1e-9);
        assert!((r.source(-1.0, 4.0) + 1.0).abs() < 1e-9);
    }

    #[test]
    fn post_blends_through_missing_fields() {
        let a = PostFx::default();
        let b = PostFx {
            exposure: 2.0,
            grade: Some(Grade {
                saturation: 0.0,
                ..Default::default()
            }),
            dof: Some(Dof {
                max_blur: 0.02,
                ..Default::default()
            }),
            ..Default::default()
        };
        let m = mix_post(&a, &b, 0.5);
        assert_eq!(m.exposure, 1.0);
        assert_eq!(m.grade.unwrap().saturation, 0.5);
        assert!((m.dof.unwrap().max_blur - 0.01).abs() < 1e-6);
        assert!(mix_post(&a, &a, 0.5).dof.is_none());
    }
}
