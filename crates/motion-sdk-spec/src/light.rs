//! Lighting: curated light rigs, individual lights, environment and post FX.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, Vec3};

/// Scene lighting: a curated `rig`, named `lights`, or both.
///
/// The default rig is `auto`: `studio_soft` when the scene has no `lights`
/// of its own, nothing once it does, so custom lighting is never mixed
/// with stray rig lights. Name a rig to add it to custom lights on purpose.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Lighting {
    /// Curated multi-light setup. Defaults to `auto` (`studio_soft` only
    /// while `lights` is empty). A named rig is always added, even next to
    /// custom lights; `null` for none (kept as `null` when serialized, so
    /// it doesn't revert to the default on a round trip).
    pub rig: Option<LightRig>,
    /// Multiplier applied to every rig light.
    #[schemars(range(min = 0.0, max = 10.0))]
    pub rig_intensity: f32,
    /// Extra lights keyed by id (patch-friendly: `/lighting/lights/<id>`).
    pub lights: BTreeMap<String, Light>,
    /// Shadow look for the shadow-casting light.
    pub shadows: Shadows,
}

/// Shadow softness and darkness.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Shadows {
    /// Blur radius multiplier (1 = default, 0 = hard, up to 8 = very soft;
    /// above 2.5 a denser, slower kernel is used).
    #[schemars(range(min = 0.0, max = 8.0))]
    pub softness: f32,
    /// How dark shadows get, 0..1 (1 = fully blocks the light).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub strength: f32,
    /// Sun shadow detail over distance. 1 fits one map around everything
    /// (best for one subject); 2 to 4 split the view into that many
    /// cascades, crisp up close and still reaching the far end (streets,
    /// cities, landscapes). 0 picks: cascades once the casters span more
    /// than about 50 units.
    #[serde(skip_serializing_if = "is_zero_u32")]
    #[schemars(range(min = 0, max = 4))]
    pub cascades: u32,
    /// How far from the camera cascaded shadows reach, world units (0: to
    /// the farthest caster).
    #[serde(skip_serializing_if = "is_zero_f32")]
    pub distance: f32,
    /// Area-light radius for Percentage-Closer Soft Shadows (PCSS) under
    /// `print` builds: contact shadows stay crisp while distant penumbras
    /// widen with caster-to-receiver distance. 0 = standard PCF.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0, max = 16.0))]
    pub light_size: f32,
}

fn is_zero_u32(v: &u32) -> bool {
    *v == 0
}
fn is_zero_f32(v: &f32) -> bool {
    *v == 0.0
}

impl Default for Shadows {
    fn default() -> Self {
        Self {
            softness: 1.0,
            strength: 1.0,
            cascades: 0,
            distance: 0.0,
            #[cfg(feature = "print")]
            light_size: 0.0,
        }
    }
}

impl Default for Lighting {
    fn default() -> Self {
        Self {
            rig: Some(LightRig::Auto),
            rig_intensity: 1.0,
            lights: BTreeMap::new(),
            shadows: Shadows::default(),
        }
    }
}

impl Lighting {
    /// The rig that actually lights the scene: `auto` resolves to
    /// `studio_soft` without custom lights and to none with them.
    pub fn effective_rig(&self) -> Option<LightRig> {
        match self.rig {
            Some(LightRig::Auto) if !self.lights.is_empty() => None,
            Some(LightRig::Auto) => Some(LightRig::StudioSoft),
            r => r,
        }
    }

    /// Every light in the scene: rig lights (scaled) followed by custom lights.
    pub fn all_lights(&self) -> Vec<Light> {
        let mut out: Vec<Light> = self
            .effective_rig()
            .map(|r| r.lights())
            .unwrap_or_default()
            .into_iter()
            .map(|l| l.scaled(self.rig_intensity))
            .collect();
        out.extend(self.lights.values().cloned());
        out
    }
}

/// A single light. Written as `{"directional": {...}}`, `{"point": {...}}`, ...
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Light {
    /// Uniform fill light.
    Ambient {
        #[serde(default = "white")]
        color: Color,
        #[serde(default = "one")]
        intensity: f32,
    },
    /// Sun-like parallel light shining along `direction`.
    Directional {
        #[serde(default = "white")]
        color: Color,
        #[serde(default = "one")]
        intensity: f32,
        #[serde(default = "down_forward")]
        direction: Vec3,
        #[serde(default)]
        cast_shadows: bool,
    },
    /// Omni light at `position`.
    Point {
        #[serde(default = "white")]
        color: Color,
        #[serde(default = "one")]
        intensity: f32,
        position: Vec3,
        /// Distance where the light fades out (0 = infinite).
        #[serde(default)]
        range: f32,
        /// Node the light rides on: `position` is then in that node's
        /// space and moves with it (headlights, beacons, a torch).
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent: Option<String>,
    },
    /// Cone light at `position` aimed at `target`.
    Spot {
        #[serde(default = "white")]
        color: Color,
        #[serde(default = "one")]
        intensity: f32,
        position: Vec3,
        #[serde(default)]
        target: Vec3,
        /// Cone half-angle in degrees.
        #[serde(default = "spot_angle")]
        angle: f32,
        /// Edge softness 0..1.
        #[serde(default = "half")]
        penumbra: f32,
        #[serde(default)]
        cast_shadows: bool,
        /// Node the light rides on: `position` and `target` are then in
        /// that node's space and move with it.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        parent: Option<String>,
    },
    /// Sky/ground fill (three.js `HemisphereLight`): upward faces take
    /// `sky`, downward faces take `ground`, mixed by the world normal.
    /// Authoring builds.
    #[cfg(feature = "authoring")]
    Hemisphere {
        /// Colour from above (upward-facing surfaces).
        #[serde(default = "hemi_sky")]
        sky: Color,
        /// Colour from below (downward-facing surfaces).
        #[serde(default = "hemi_ground")]
        ground: Color,
        /// Scales both `sky` and `ground`.
        #[serde(default = "hemi_intensity")]
        intensity: f32,
    },
}

fn white() -> Color {
    Color::WHITE
}
fn one() -> f32 {
    1.0
}
fn half() -> f32 {
    0.5
}
fn spot_angle() -> f32 {
    30.0
}
fn down_forward() -> Vec3 {
    [-0.4, -1.0, -0.6]
}
#[cfg(feature = "authoring")]
fn hemi_sky() -> Color {
    Color::from_rgb8(0xa3, 0xc3, 0xe6)
}
#[cfg(feature = "authoring")]
fn hemi_ground() -> Color {
    Color::from_rgb8(0x6b, 0x5a, 0x3a)
}
#[cfg(feature = "authoring")]
fn hemi_intensity() -> f32 {
    0.55
}

impl Light {
    pub fn intensity(&self) -> f32 {
        match self {
            Light::Ambient { intensity, .. }
            | Light::Directional { intensity, .. }
            | Light::Point { intensity, .. }
            | Light::Spot { intensity, .. } => *intensity,
            #[cfg(feature = "authoring")]
            Light::Hemisphere { intensity, .. } => *intensity,
        }
    }

    fn scaled(mut self, k: f32) -> Self {
        match &mut self {
            Light::Ambient { intensity, .. }
            | Light::Directional { intensity, .. }
            | Light::Point { intensity, .. }
            | Light::Spot { intensity, .. } => *intensity *= k,
            #[cfg(feature = "authoring")]
            Light::Hemisphere { intensity, .. } => *intensity *= k,
        }
        self
    }
}

/// Curated light setups tuned to look good with the material presets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LightRig {
    /// The default: `studio_soft` while the scene has no `lights` of its
    /// own, no rig once it does.
    Auto,
    /// Soft key + fill + rim; flattering product look (what `auto` uses).
    StudioSoft,
    /// Classic three-point lighting with crisp shadows.
    ThreePoint,
    /// Hard single key, deep shadows.
    DramaticNoir,
    /// Warm low sun with cool sky fill.
    GoldenHour,
    /// Magenta/cyan rim lights for neon looks.
    NeonRim,
    /// Bright, even, high-key lighting for slides and UI.
    HighKey,
    /// Cool moonlight with a single warm accent.
    Moonlight,
}

impl LightRig {
    /// Expand the rig into concrete lights.
    #[rustfmt::skip]
    pub fn lights(self) -> Vec<Light> {
        use Light::*;
        let c = Color::from_rgb8;
        match self {
            LightRig::Auto | LightRig::StudioSoft => vec![
                Ambient { color: c(0xdd, 0xe4, 0xff), intensity: 0.35 },
                Directional { color: Color::WHITE, intensity: 2.2, direction: [-0.5, -1.0, -0.7], cast_shadows: true },
                Directional { color: c(0xc7, 0xd2, 0xff), intensity: 0.8, direction: [0.8, -0.3, -0.4], cast_shadows: false },
                Directional { color: Color::WHITE, intensity: 1.4, direction: [0.0, -0.4, 1.0], cast_shadows: false },
            ],
            LightRig::ThreePoint => vec![
                Ambient { color: Color::WHITE, intensity: 0.15 },
                Spot { color: Color::WHITE, intensity: 3.0, position: [-4.0, 4.0, 4.0], target: [0.0; 3], angle: 35.0, penumbra: 0.3, cast_shadows: true, parent: None },
                Point { color: c(0xbf, 0xd4, 0xff), intensity: 1.0, position: [4.0, 2.0, 3.0], range: 0.0, parent: None },
                Spot { color: Color::WHITE, intensity: 2.0, position: [0.0, 3.0, -5.0], target: [0.0; 3], angle: 40.0, penumbra: 0.5, cast_shadows: false, parent: None },
            ],
            LightRig::DramaticNoir => vec![
                Ambient { color: c(0x40, 0x48, 0x60), intensity: 0.05 },
                Spot { color: c(0xff, 0xf1, 0xdc), intensity: 5.0, position: [-3.0, 5.0, 2.0], target: [0.0; 3], angle: 22.0, penumbra: 0.15, cast_shadows: true, parent: None },
            ],
            LightRig::GoldenHour => vec![
                Ambient { color: c(0x9f, 0xb8, 0xff), intensity: 0.3 },
                Directional { color: c(0xff, 0xb3, 0x6b), intensity: 2.8, direction: [-1.0, -0.35, -0.3], cast_shadows: true },
                Directional { color: c(0x8f, 0xa8, 0xff), intensity: 0.6, direction: [0.7, -0.6, 0.2], cast_shadows: false },
            ],
            LightRig::NeonRim => vec![
                Ambient { color: c(0x1a, 0x10, 0x33), intensity: 0.2 },
                Point { color: c(0xff, 0x2e, 0xc4), intensity: 4.0, position: [-3.0, 1.5, -2.0], range: 12.0, parent: None },
                Point { color: c(0x00, 0xe5, 0xff), intensity: 4.0, position: [3.0, -1.0, -2.0], range: 12.0, parent: None },
                Directional { color: Color::WHITE, intensity: 0.5, direction: [0.0, -0.5, -1.0], cast_shadows: false },
            ],
            LightRig::HighKey => vec![
                Ambient { color: Color::WHITE, intensity: 0.8 },
                Directional { color: Color::WHITE, intensity: 1.6, direction: [-0.3, -1.0, -0.8], cast_shadows: false },
                Directional { color: Color::WHITE, intensity: 1.0, direction: [0.6, -0.4, -0.6], cast_shadows: false },
            ],
            LightRig::Moonlight => vec![
                Ambient { color: c(0x30, 0x40, 0x70), intensity: 0.25 },
                Directional { color: c(0xa8, 0xc0, 0xff), intensity: 1.5, direction: [0.4, -1.0, -0.5], cast_shadows: true },
                Point { color: c(0xff, 0xa0, 0x50), intensity: 2.0, position: [1.5, 0.5, 2.0], range: 6.0, parent: None },
            ],
        }
    }
}

/// Background, fog and image-based lighting.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Environment {
    pub background: Background,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub fog: Option<Fog>,
    /// Built-in environment map for reflections.
    pub reflections: EnvironmentMap,
    /// The sky that `reflections: "sky"` lights with when the background
    /// isn't a sky itself (like three.js lighting a model from an
    /// off-screen `Sky` through PMREM). Default: the background's sky, or
    /// a golden-hour sky.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sky: Option<Sky>,
    /// Global wind that bends meshes with `mesh.wind`. Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wind: Option<Wind>,
}

impl Default for Environment {
    fn default() -> Self {
        Self {
            background: Background::Solid(Color::from_rgb8(0x0b, 0x0f, 0x1a)),
            fog: None,
            reflections: EnvironmentMap::Studio,
            sky: None,
            #[cfg(feature = "authoring")]
            wind: None,
        }
    }
}

/// Global wind for `mesh.wind` blades and cards.
#[cfg(feature = "authoring")]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Wind {
    /// How far a metre-tall blade tips at the top (metres). Default 0.35.
    #[serde(default = "wind_amount")]
    #[schemars(range(min = 0.0, max = 4.0))]
    pub amount: f32,
    /// Oscillation rate (cycles per second). Default 1.1.
    #[serde(default = "wind_speed")]
    #[schemars(range(min = 0.0, max = 8.0))]
    pub speed: f32,
}

#[cfg(feature = "authoring")]
fn wind_amount() -> f32 {
    0.35
}
#[cfg(feature = "authoring")]
fn wind_speed() -> f32 {
    1.1
}

#[cfg(feature = "authoring")]
impl Default for Wind {
    fn default() -> Self {
        Self {
            amount: 0.35,
            speed: 1.1,
        }
    }
}

impl Environment {
    /// The sky `reflections: "sky"` uses: `sky`, else a sky background,
    /// else the default sky.
    pub fn light_sky(&self) -> Sky {
        match (&self.sky, &self.background) {
            (Some(s), _) | (None, Background::Sky(s)) => s.clone(),
            _ => Sky::default(),
        }
    }
}

/// Scene background. `{"solid": "#000"}`, `{"linear_gradient": {...}}`, ...
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Background {
    Solid(Color),
    /// Vertical-ish gradient from `from` to `to`, rotated by `angle` degrees.
    LinearGradient {
        from: Color,
        to: Color,
        #[serde(default)]
        angle: f32,
    },
    /// Radial gradient from the center (`inner`) to the edges (`outer`).
    RadialGradient {
        inner: Color,
        outer: Color,
    },
    /// Fully transparent (for web embeds and overlays).
    Transparent,
    /// Procedural sky dome seen through the camera: gradient, sun disc,
    /// sunset scattering, layered clouds and horizon haze.
    Sky(Sky),
}

impl Background {
    /// Colour the fog takes when the scene doesn't set one: the sky's
    /// horizon, or the background colour nearest the horizon.
    pub fn horizon(&self) -> Color {
        match self {
            Background::Solid(c) => *c,
            Background::LinearGradient { from, to, .. } => from.lerp(*to, 0.5),
            Background::RadialGradient { outer, .. } => *outer,
            Background::Transparent => Color::BLACK,
            Background::Sky(s) => s.horizon,
        }
    }
}

/// Procedural sky. Every field has a sunset-friendly default, so
/// `{"sky": {}}` is a valid golden-hour sky.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Sky {
    /// Colour straight up.
    pub zenith: Color,
    /// Colour at the horizon.
    pub horizon: Color,
    /// Colour below the horizon.
    pub ground: Color,
    /// Sun disc and the warm scattering around it. `null` for no sun.
    pub sun: Option<Sun>,
    /// Layered procedural clouds. `null` for a clear sky.
    pub clouds: Option<Clouds>,
    /// Horizon haze, 0..1: a bright band that also softens the clouds.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub haze: f32,
    /// A glowing band on the horizon: a city's light dome, a distant fire.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub glow: Option<HorizonGlow>,
}

/// Emissive light hugging the horizon, brightest at `azimuth`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct HorizonGlow {
    pub color: Color,
    /// Brightness; above about 1 it blooms.
    #[schemars(range(min = 0.0, max = 50.0))]
    pub intensity: f32,
    /// Degrees clockwise from -z where the glow is centred (like the sun's).
    pub azimuth: f32,
    /// How far round the horizon it spreads, in degrees (360: all the way).
    #[schemars(range(min = 1.0, max = 360.0))]
    pub width: f32,
    /// How high it climbs, in degrees.
    #[schemars(range(min = 0.5, max = 60.0))]
    pub height: f32,
}

impl Default for HorizonGlow {
    fn default() -> Self {
        Self {
            color: Color::from_rgb8(0xff, 0x9a, 0x4a),
            intensity: 1.5,
            azimuth: 0.0,
            width: 120.0,
            height: 8.0,
        }
    }
}

impl Default for Sky {
    fn default() -> Self {
        Self {
            zenith: Color::from_rgb8(0x3a, 0x3d, 0x8f),
            horizon: Color::from_rgb8(0xff, 0x9e, 0x6b),
            ground: Color::from_rgb8(0x3b, 0x2c, 0x3a),
            sun: Some(Sun::default()),
            clouds: Some(Clouds::default()),
            haze: 0.4,
            glow: None,
        }
    }
}

/// The sun on the sky dome.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Sun {
    /// Degrees clockwise from straight ahead (-z, the default view
    /// direction): 90 is +x, 180 is behind the camera.
    pub azimuth: f32,
    /// Degrees above the horizon (negative sets it below).
    #[schemars(range(min = -90.0, max = 90.0))]
    pub elevation: f32,
    pub color: Color,
    /// Disc diameter in degrees.
    #[schemars(range(min = 0.0, max = 20.0))]
    pub size: f32,
    /// Strength of the warm glow scattered around the sun, 0..2.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub glow: f32,
    /// HDR brightness of the disc (bloom picks it up above ~1).
    #[schemars(range(min = 0.0, max = 50.0))]
    pub intensity: f32,
}

impl Sun {
    /// Unit vector pointing at the sun.
    pub fn direction(&self) -> [f32; 3] {
        let (az, el) = (self.azimuth.to_radians(), self.elevation.to_radians());
        [az.sin() * el.cos(), el.sin(), -az.cos() * el.cos()]
    }
}

impl Default for Sun {
    fn default() -> Self {
        Self {
            azimuth: 0.0,
            elevation: 6.0,
            color: Color::from_rgb8(0xff, 0xd2, 0x8a),
            size: 2.5,
            glow: 0.8,
            intensity: 6.0,
        }
    }
}

/// Procedural cloud layers, seeded by the scene seed.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Clouds {
    /// Fraction of the sky covered, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub coverage: f32,
    /// Lit cloud tops.
    pub color: Color,
    /// Cloud undersides away from the sun.
    pub shade: Color,
    /// Warm light on the undersides near a low sun.
    pub underlight: Color,
    /// Feature size: larger is smaller, busier clouds.
    #[schemars(range(min = 0.1, max = 10.0))]
    pub scale: f32,
    /// Drift speed (sky units per second).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub speed: f32,
    /// Number of layers, 1..3 (higher layers are thinner and wispier).
    #[schemars(range(min = 1, max = 3))]
    pub layers: u32,
}

impl Default for Clouds {
    fn default() -> Self {
        Self {
            coverage: 0.45,
            color: Color::from_rgb8(0xff, 0xe6, 0xd2),
            shade: Color::from_rgb8(0x7a, 0x5a, 0x8a),
            underlight: Color::from_rgb8(0xff, 0x8a, 0x4c),
            scale: 1.0,
            speed: 0.02,
            layers: 2,
        }
    }
}

/// Squared-exponential distance fog that starts at the camera's target
/// distance: the subject stays crisp while the background and horizon fade
/// into `color`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Fog {
    /// Defaults to the background's horizon colour (the sky's `horizon`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    #[schemars(range(min = 0.0, max = 1.0))]
    pub density: f32,
    /// Light scattered by the fog: point and spot lights glow through it
    /// and spots show their beams (headlights in snow, torches in mist).
    /// 0 is off; 1 is a clear beam. Drawn by the authoring and WebGL
    /// bundles and native renders; the lean WebGPU player skips it.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 10.0))]
    pub scatter: f32,
    /// World y where height fog is at full `density`. It fades out over
    /// `height_falloff` metres above (valley mist). Omit for uniform
    /// distance fog. Authoring and print builds.
    #[cfg(any(feature = "authoring", feature = "print"))]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub height: Option<f32>,
    /// Metres above `height` over which valley fog fades. 0 (default) is off.
    /// Authoring and print builds.
    #[cfg(any(feature = "authoring", feature = "print"))]
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 500.0))]
    pub height_falloff: f32,
    /// Distance from the camera (metres) where atmospheric/height fog begins
    /// (overrides the camera focus-distance default). Print builds.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 500.0))]
    pub start: Option<f32>,
    /// Maximum fog opacity 0..1 (default 1.0). Print builds.
    #[cfg(feature = "print")]
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub max_opacity: f32,
    /// Volumetric directional light shafts and Mie forward in-scattering
    /// strength (0 = off, 1 = clear sunlit/headlight shafts). Print builds.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 5.0))]
    pub shafts: f32,
    /// Tint for volumetric directional light shafts (defaults to primary
    /// directional light colour). Print builds.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shaft_color: Option<Color>,
    /// Henyey-Greenstein Mie forward-scattering anisotropy (-0.9..0.95,
    /// default 0.65). Film and print builds.
    #[cfg(any(feature = "film", feature = "print"))]
    #[serde(
        default = "default_anisotropy",
        skip_serializing_if = "is_default_anisotropy"
    )]
    #[schemars(range(min = -0.9, max = 0.95))]
    pub anisotropy: f32,
}

/// Built-in environment maps (no external assets, fully deterministic).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum EnvironmentMap {
    None,
    Studio,
    Sunset,
    City,
    Night,
    /// Lit and reflected by a procedural sky (`sky`, or the background's):
    /// blue from above, the horizon's colour from the sides and warm light
    /// around the sun. Pairs with a directional light along the sun.
    Sky,
}

/// Post-processing. Defaults are subtle and cinematic.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct PostFx {
    /// Glow around emissive/bright areas, 0..2.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub bloom: f32,
    /// Linear brightness above which pixels bloom (default 1.2: only
    /// emissives and hot highlights). Lower it for a dreamier glow.
    #[serde(skip_serializing_if = "is_default_threshold")]
    #[schemars(range(min = 0.0, max = 16.0))]
    pub bloom_threshold: f32,
    /// How far bloom spreads: 0 is a tight halo, 1 a wide haze (default
    /// 0.5). Neon tubes look best around 0.6-0.8.
    #[serde(skip_serializing_if = "is_default_radius")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub bloom_radius: f32,
    /// Diffusion-filter mist, 0..1: a soft glow of the whole image that
    /// lifts shadows and haloes lights (painterly, dreamy).
    #[serde(skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub mist: f32,
    /// Exposure in stops applied to the scene before tone mapping (the
    /// background colour is left exact).
    #[serde(skip_serializing_if = "is_zero")]
    #[schemars(range(min = -8.0, max = 8.0))]
    pub exposure: f32,
    /// Colour grade after tone mapping.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub grade: Option<Grade>,
    /// Depth of field from a physical lens (36x24 mm sensor).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub dof: Option<Dof>,
    /// Real-time motion blur in the live view from camera and object motion.
    #[cfg(feature = "motion-blur")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub motion_blur: Option<RealTimeMotionBlur>,
    /// Edge darkening, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub vignette: f32,
    /// Deterministic film grain (seeded), 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub grain: f32,
    /// Chromatic aberration, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub chromatic_aberration: f32,
    pub tone_mapping: ToneMapping,
    /// Multisample anti-aliasing sample count (1, 2, 4 or 8).
    pub msaa: u8,
    /// `linear` (default): colors are sRGB and lighting is done in linear
    /// light. `legacy`: colors are used as-is and output without decoding,
    /// like three.js before r152 (washed-out, flat look); pair with
    /// `"tone_mapping": "none"` to match it.
    pub color_management: ColorManagement,
    /// Hand-drawn look: hatching, ink outlines, paper, halftone, posterize
    /// and line boil, applied to the whole frame.
    #[cfg(feature = "stylise")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stylise: Option<crate::Stylise>,
    /// Light shafts (god rays) from a point on screen.
    #[cfg(feature = "stylise")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rays: Option<crate::Rays>,
    /// Pixel-art look: low-resolution rendering drawn as crisp squares,
    /// with palette snapping, ordered dither and outlines.
    #[cfg(feature = "stylise")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pixel_art: Option<crate::PixelArt>,
    /// Opt-in full-screen WGSL passes (authoring / outdoor / WebGL), sorted
    /// by `order`, run after bloom and before the final composite. Each
    /// entry is `{ name?, order?, wgsl }` where `wgsl` assigns `color`.
    #[cfg(feature = "shader-graph")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub passes: Vec<CustomPostPassSchema>,
    /// Screen-space ambient occlusion (GTAO) and screen-space contact shadows
    /// computed from the G-buffer before tone mapping and stylisation.
    #[cfg(feature = "ao")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ao: Option<Ao>,
}

/// Screen-space ambient occlusion (GTAO) and contact shadows: native renders,
/// every WebGL2 browser bundle and the WebGPU print bundle.
#[cfg(feature = "ao")]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Ao {
    /// Occlusion darkening strength, 0..2 (default 0.75).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub strength: f32,
    /// World-space sampling radius in metres (default 0.6).
    #[schemars(range(min = 0.05, max = 8.0))]
    pub radius: f32,
    /// Normal-plane bias to prevent flat-surface self-occlusion (default 0.04).
    #[schemars(range(min = 0.0, max = 0.5))]
    pub bias: f32,
    /// Occlusion falloff exponent (default 1.5).
    #[schemars(range(min = 0.5, max = 4.0))]
    pub power: f32,
    /// Screen-space contact shadow strength toward the primary key light, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub contact_shadows: f32,
    /// World-space contact shadow march length in metres (default 0.45).
    #[schemars(range(min = 0.05, max = 4.0))]
    pub contact_length: f32,
}

#[cfg(feature = "ao")]
impl Default for Ao {
    fn default() -> Self {
        Self {
            strength: 0.75,
            radius: 0.6,
            bias: 0.04,
            power: 1.5,
            contact_shadows: 0.5,
            contact_length: 0.45,
        }
    }
}

/// Stage in the post-processing pipeline where a `post.passes[]` shader runs.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CustomPostStage {
    /// Before tone-mapping and composite, reading the linear HDR buffer (default).
    #[default]
    Hdr,
    /// After composite and tone-mapping, reading the final display-referred frame.
    Post,
}

#[cfg(all(feature = "print", feature = "shader-graph"))]
fn is_default_post_stage(v: &CustomPostStage) -> bool {
    *v == CustomPostStage::Hdr
}
#[cfg(all(feature = "print", feature = "shader-graph"))]
fn is_false(v: &bool) -> bool {
    !*v
}
#[cfg(feature = "print")]
fn is_zero2(v: &[f32; 2]) -> bool {
    *v == [0.0, 0.0]
}
#[cfg(feature = "print")]
fn default_tilt_center() -> [f32; 2] {
    [0.5, 0.5]
}
#[cfg(feature = "print")]
fn is_default_tilt_center(v: &[f32; 2]) -> bool {
    (*v)[0] == 0.5 && (*v)[1] == 0.5
}

/// Schema for `post.passes[]` (WGSL full-screen bodies).
#[cfg(feature = "shader-graph")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CustomPostPassSchema {
    /// Optional debug label for the pass.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub name: Option<String>,
    /// Sort key; lower runs earlier.
    #[serde(default)]
    pub order: i32,
    /// Full-screen WGSL body that assigns `color` from the previous buffer.
    pub wgsl: String,
    /// Pipeline stage: `hdr` (default, before composite) or `post` (after
    /// tone-mapping and composite, including background).
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_default_post_stage")]
    pub stage: CustomPostStage,
    /// Up to 8 user parameters passed to the shader as `post_u.p0` and `post_u.p1`.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub params: Vec<f32>,
    /// Optional texture name from `scene.textures` bound as `extra_tex`.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub texture: Option<String>,
    /// Request the G-buffer (`gbuf_norm`: world normal + object ID,
    /// `gbuf_local`: local position + linear depth) for this pass.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_false")]
    pub needs_gbuf: bool,
}

fn is_zero(v: &f32) -> bool {
    *v == 0.0
}
#[cfg(feature = "print")]
fn is_one(v: &f32) -> bool {
    *v == 1.0
}
#[cfg(any(feature = "film", feature = "print"))]
fn default_anisotropy() -> f32 {
    0.65
}
#[cfg(any(feature = "film", feature = "print"))]
fn is_default_anisotropy(v: &f32) -> bool {
    (*v - 0.65).abs() < 1e-6
}
#[cfg(feature = "print")]
fn is_zero3(v: &[f32; 3]) -> bool {
    *v == [0.0, 0.0, 0.0]
}
#[cfg(feature = "print")]
fn one3() -> [f32; 3] {
    [1.0, 1.0, 1.0]
}
#[cfg(feature = "print")]
fn is_one3(v: &[f32; 3]) -> bool {
    *v == [1.0, 1.0, 1.0]
}
fn is_default_threshold(v: &f32) -> bool {
    *v == 1.2
}
fn is_default_radius(v: &f32) -> bool {
    *v == 0.5
}

/// Built-in 3D colour-grading LUT transforms (`print` builds).
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LutPreset {
    /// Cool midnight teal-cyan shadows with restrained desaturated amber highlights.
    TealNoir,
    /// Warm photographic miniature film look with creamy highlight rolloff.
    KodakWarm,
    /// Crisp cool shadows with clean natural highlights for clay and cel scenes.
    FujiCool,
    /// Warm rice-paper highlights and cool charcoal sumi ink shadows.
    XuanInk,
    /// Warm ivory newsprint highlights with punchy carbon ink and crimson preservation.
    Newsprint,
    /// High-contrast tonal S-curve preparing midtones for 1-bit ordered dithering.
    HighContrastMono,
}

/// A colour grade, applied after tone mapping.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Grade {
    /// Contrast around mid grey, 0.5..2 (1 = unchanged).
    #[schemars(range(min = 0.5, max = 2.0))]
    pub contrast: f32,
    /// 0 is greyscale, 1 unchanged, 2 vivid.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub saturation: f32,
    /// White balance: -1 cool (blue) .. 1 warm (orange).
    #[schemars(range(min = -1.0, max = 1.0))]
    pub temperature: f32,
    /// -1 green .. 1 magenta.
    #[schemars(range(min = -1.0, max = 1.0))]
    pub tint: f32,
    /// Split toning: the hue pushed into the shadows (e.g. teal).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shadows: Option<Color>,
    /// Split toning: the hue pushed into the highlights (e.g. orange).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub highlights: Option<Color>,
    /// Strength of the split toning, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub split: f32,
    /// ASC-CDL per-channel shadow offset (`[-0.5..0.5]`, default `[0, 0, 0]`).
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_zero3")]
    pub lift: [f32; 3],
    /// ASC-CDL per-channel midtone gamma (`[0.2..3.0]`, default `[1, 1, 1]`).
    #[cfg(feature = "print")]
    #[serde(default = "one3", skip_serializing_if = "is_one3")]
    pub gamma: [f32; 3],
    /// ASC-CDL per-channel highlight gain (`[0.2..3.0]`, default `[1, 1, 1]`).
    #[cfg(feature = "print")]
    #[serde(default = "one3", skip_serializing_if = "is_one3")]
    pub gain: [f32; 3],
    /// Split-toning balance shifting shadow/highlight crossover (`-1..1`).
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = -1.0, max = 1.0))]
    pub split_balance: f32,
    /// Built-in 3D filmic/stylised colour-grading LUT preset.
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub lut: Option<LutPreset>,
    /// Blend strength of `lut`, 0..1 (default 1.0).
    #[cfg(feature = "print")]
    #[serde(default = "one", skip_serializing_if = "is_one")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub lut_strength: f32,
}

impl Default for Grade {
    fn default() -> Self {
        Self {
            contrast: 1.0,
            saturation: 1.0,
            temperature: 0.0,
            tint: 0.0,
            shadows: None,
            highlights: None,
            split: 0.3,
            #[cfg(feature = "print")]
            lift: [0.0; 3],
            #[cfg(feature = "print")]
            gamma: [1.0; 3],
            #[cfg(feature = "print")]
            gain: [1.0; 3],
            #[cfg(feature = "print")]
            split_balance: 0.0,
            #[cfg(feature = "print")]
            lut: None,
            #[cfg(feature = "print")]
            lut_strength: 1.0,
        }
    }
}

/// Depth of field. Blur grows with distance from the focus plane, with a
/// longer lens (narrower `fov`) and a wider aperture (smaller f-number).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Dof {
    /// Keep this node in focus (follows it as it moves). Overrides
    /// `distance`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub focus: Option<String>,
    /// Focus distance from the camera in world units (metres).
    #[schemars(range(min = 0.01))]
    pub distance: f32,
    /// Aperture as an f-number: 1.4 is very shallow, 2.8 cinematic, 8 deep.
    #[schemars(range(min = 0.5, max = 32.0))]
    pub aperture: f32,
    /// Largest blur radius as a fraction of the frame height.
    #[schemars(range(min = 0.0, max = 0.05))]
    pub max_blur: f32,
    /// Depth around the focus that stays fully sharp, in world units. For
    /// 2D (orthographic) scenes: a drawing's layers stack up to 10 units
    /// toward the camera, so focus on the drawing with a `range` that covers
    /// it and push the background back (`transform.position` z) to blur it.
    #[serde(skip_serializing_if = "is_zero_f32")]
    #[schemars(range(min = 0.0))]
    pub range: f32,
    /// Tilt-shift focus plane gradient `[tx, ty]` in screen space: blur grows
    /// with distance from the tilted sharp band passing through `tilt_center`
    /// (e.g. `[0.08, 0.6]` for miniature dioramas). `[0, 0]` = standard depth DOF.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero2")]
    pub tilt: [f32; 2],
    /// UV point on the sharp focus band for screen-space `tilt` (default `[0.5, 0.5]`).
    #[cfg(feature = "print")]
    #[serde(
        default = "default_tilt_center",
        skip_serializing_if = "is_default_tilt_center"
    )]
    pub tilt_center: [f32; 2],
    /// World-space normal of a tilted Scheimpflug focus plane passing through
    /// the focus point (overrides screen-space `tilt` with true 3D plane distance).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plane_normal: Option<crate::Vec3>,
}

impl Default for Dof {
    fn default() -> Self {
        Self {
            focus: None,
            distance: 10.0,
            aperture: 2.8,
            max_blur: 0.015,
            range: 0.0,
            #[cfg(feature = "print")]
            tilt: [0.0, 0.0],
            #[cfg(feature = "print")]
            tilt_center: [0.5, 0.5],
            #[cfg(feature = "print")]
            plane_normal: None,
        }
    }
}

/// Real-time motion blur in the live view, reconstructed from per-pixel
/// velocity (camera and animated nodes). Exported frames use subframe
/// averaging instead ([`crate::MotionBlur`]).
#[cfg(feature = "motion-blur")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct RealTimeMotionBlur {
    /// How many times the frame interval a fully-smeared pixel has moved
    /// (1 = blur a moving pixel across its full distance; 0.5 = 180° shutter).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub shutter: f32,
    /// Quality: the most samples the blur gathers per pixel (5..40, WebGL2 12).
    #[schemars(range(min = 5, max = 40))]
    pub samples: u32,
}

#[cfg(feature = "motion-blur")]
impl Default for RealTimeMotionBlur {
    fn default() -> Self {
        Self {
            shutter: 0.5,
            samples: 16,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ColorManagement {
    #[default]
    Linear,
    Legacy,
}

impl Default for PostFx {
    fn default() -> Self {
        Self {
            bloom: 0.4,
            bloom_threshold: 1.2,
            bloom_radius: 0.5,
            mist: 0.0,
            exposure: 0.0,
            grade: None,
            dof: None,
            #[cfg(feature = "motion-blur")]
            motion_blur: None,
            vignette: 0.2,
            grain: 0.0,
            chromatic_aberration: 0.0,
            tone_mapping: ToneMapping::Neutral,
            msaa: 4,
            color_management: ColorManagement::Linear,
            #[cfg(feature = "stylise")]
            stylise: None,
            #[cfg(feature = "stylise")]
            rays: None,
            #[cfg(feature = "stylise")]
            pixel_art: None,
            #[cfg(feature = "shader-graph")]
            passes: Vec::new(),
            #[cfg(feature = "ao")]
            ao: None,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ToneMapping {
    /// No tone mapping (values above 1 clip).
    None,
    /// Khronos PBR Neutral: leaves colors below ~0.76 untouched so brand and
    /// UI colors render exactly, and only rolls off highlights (default).
    Neutral,
    /// ACES filmic (contrasty, saturated highlights shift).
    Aces,
    /// AgX: filmic with graceful desaturation of very bright colors (neon).
    Agx,
    /// Hable / Uncharted 2 filmic toe and shoulder curve (`print` builds).
    #[cfg(feature = "print")]
    Filmic,
    /// Luminance-preserving Reinhard-Jodie rolloff (`print` builds).
    #[cfg(feature = "print")]
    Reinhard,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_rig_survives_a_round_trip() {
        let l: Lighting = serde_json::from_str(r#"{"rig": null}"#).unwrap();
        let back: Lighting = serde_json::from_value(serde_json::to_value(&l).unwrap()).unwrap();
        assert_eq!(back.rig, None);
    }

    #[test]
    fn auto_rig_steps_aside_for_custom_lights() {
        let l = Lighting::default();
        assert_eq!(l.rig, Some(LightRig::Auto));
        assert_eq!(l.effective_rig(), Some(LightRig::StudioSoft));
        assert_eq!(l.all_lights(), LightRig::StudioSoft.lights());

        let l: Lighting = serde_json::from_str(r#"{"lights":{"key":{"directional":{}}}}"#).unwrap();
        assert_eq!(l.effective_rig(), None);
        assert_eq!(l.all_lights().len(), 1);

        // A named rig is an explicit opt-in and still adds to custom lights.
        let l: Lighting =
            serde_json::from_str(r#"{"rig":"studio_soft","lights":{"key":{"directional":{}}}}"#)
                .unwrap();
        assert_eq!(
            l.all_lights().len(),
            LightRig::StudioSoft.lights().len() + 1
        );
        let back: Lighting = serde_json::from_value(serde_json::to_value(&l).unwrap()).unwrap();
        assert_eq!(back.rig, Some(LightRig::StudioSoft));
    }

    #[test]
    fn every_rig_expands_to_lights() {
        for rig in [
            LightRig::Auto,
            LightRig::StudioSoft,
            LightRig::ThreePoint,
            LightRig::DramaticNoir,
            LightRig::GoldenHour,
            LightRig::NeonRim,
            LightRig::HighKey,
            LightRig::Moonlight,
        ] {
            let lights = rig.lights();
            assert!(!lights.is_empty());
            assert!(lights.iter().all(|l| l.intensity() > 0.0));
        }
    }

    #[test]
    fn rig_intensity_scales_rig_but_not_custom_lights() {
        let l: Lighting = serde_json::from_str(
            r#"{"rig":"dramatic_noir","rig_intensity":2.0,
                "lights":{"accent":{"point":{"position":[0,1,0],"intensity":3}}}}"#,
        )
        .unwrap();
        let all = l.all_lights();
        assert_eq!(all.len(), 3);
        assert_eq!(all[1].intensity(), 10.0);
        assert_eq!(all[2].intensity(), 3.0);
    }

    #[test]
    fn background_forms() {
        let b: Background = serde_json::from_str(r##"{"solid":"#000"}"##).unwrap();
        assert_eq!(b, Background::Solid(Color::BLACK));
        let b: Background = serde_json::from_str(r#""transparent""#).unwrap();
        assert_eq!(b, Background::Transparent);
        let b: Background = serde_json::from_str(r#"{"sky":{}}"#).unwrap();
        assert_eq!(b, Background::Sky(Sky::default()));
        assert_eq!(b.horizon(), Sky::default().horizon);
    }

    #[test]
    fn sky_round_trips_and_sun_points_where_asked() {
        let b: Background = serde_json::from_str(
            r##"{"sky":{"sun":{"azimuth":90,"elevation":0},"clouds":null,"haze":0.2}}"##,
        )
        .unwrap();
        let Background::Sky(s) = &b else { panic!() };
        assert!(s.clouds.is_none());
        let d = s.sun.as_ref().unwrap().direction();
        assert!((d[0] - 1.0).abs() < 1e-5 && d[1].abs() < 1e-5 && d[2].abs() < 1e-5);
        let back: Background = serde_json::from_str(&serde_json::to_string(&b).unwrap()).unwrap();
        assert_eq!(back, b);
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn hemisphere_and_height_fog_round_trip() {
        let l: Light = serde_json::from_str(
            r##"{"hemisphere":{"sky":"#a3c3e6","ground":"#6b5a3a","intensity":0.55}}"##,
        )
        .unwrap();
        assert!(
            matches!(l, Light::Hemisphere { intensity, .. } if (intensity - 0.55).abs() < 1e-6)
        );
        assert!((l.intensity() - 0.55).abs() < 1e-6);
        let e: Environment = serde_json::from_str(
            r##"{"fog":{"density":0.004,"height":-8,"height_falloff":22},"wind":{"amount":0.3,"speed":1.1}}"##,
        )
        .unwrap();
        let fog = e.fog.unwrap();
        assert_eq!(fog.height, Some(-8.0));
        assert!((fog.height_falloff - 22.0).abs() < 1e-6);
        assert_eq!(e.wind.unwrap().amount, 0.3);
    }

    #[test]
    fn fog_color_is_optional() {
        let f: Fog = serde_json::from_str(r#"{"density":0.1}"#).unwrap();
        assert!(f.color.is_none());
    }
}
