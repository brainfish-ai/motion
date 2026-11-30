//! Lighting: curated light rigs, individual lights, environment and post FX.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, Vec3};

/// Scene lighting: start from a `rig` and add or override named `lights`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Lighting {
    /// Curated multi-light setup. Defaults to `studio_soft`; `null` for
    /// none (kept as `null` when serialized, so it doesn't revert to the
    /// default on a round trip).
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
}

impl Default for Shadows {
    fn default() -> Self {
        Self {
            softness: 1.0,
            strength: 1.0,
        }
    }
}

impl Default for Lighting {
    fn default() -> Self {
        Self {
            rig: Some(LightRig::StudioSoft),
            rig_intensity: 1.0,
            lights: BTreeMap::new(),
            shadows: Shadows::default(),
        }
    }
}

impl Lighting {
    /// Every light in the scene: rig lights (scaled) followed by custom lights.
    pub fn all_lights(&self) -> Vec<Light> {
        let mut out: Vec<Light> = self
            .rig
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

impl Light {
    pub fn intensity(&self) -> f32 {
        match self {
            Light::Ambient { intensity, .. }
            | Light::Directional { intensity, .. }
            | Light::Point { intensity, .. }
            | Light::Spot { intensity, .. } => *intensity,
        }
    }

    fn scaled(mut self, k: f32) -> Self {
        match &mut self {
            Light::Ambient { intensity, .. }
            | Light::Directional { intensity, .. }
            | Light::Point { intensity, .. }
            | Light::Spot { intensity, .. } => *intensity *= k,
        }
        self
    }
}

/// Curated light setups tuned to look good with the material presets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum LightRig {
    /// Soft key + fill + rim; flattering product look (default).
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
            LightRig::StudioSoft => vec![
                Ambient { color: c(0xdd, 0xe4, 0xff), intensity: 0.35 },
                Directional { color: Color::WHITE, intensity: 2.2, direction: [-0.5, -1.0, -0.7], cast_shadows: true },
                Directional { color: c(0xc7, 0xd2, 0xff), intensity: 0.8, direction: [0.8, -0.3, -0.4], cast_shadows: false },
                Directional { color: Color::WHITE, intensity: 1.4, direction: [0.0, -0.4, 1.0], cast_shadows: false },
            ],
            LightRig::ThreePoint => vec![
                Ambient { color: Color::WHITE, intensity: 0.15 },
                Spot { color: Color::WHITE, intensity: 3.0, position: [-4.0, 4.0, 4.0], target: [0.0; 3], angle: 35.0, penumbra: 0.3, cast_shadows: true },
                Point { color: c(0xbf, 0xd4, 0xff), intensity: 1.0, position: [4.0, 2.0, 3.0], range: 0.0 },
                Spot { color: Color::WHITE, intensity: 2.0, position: [0.0, 3.0, -5.0], target: [0.0; 3], angle: 40.0, penumbra: 0.5, cast_shadows: false },
            ],
            LightRig::DramaticNoir => vec![
                Ambient { color: c(0x40, 0x48, 0x60), intensity: 0.05 },
                Spot { color: c(0xff, 0xf1, 0xdc), intensity: 5.0, position: [-3.0, 5.0, 2.0], target: [0.0; 3], angle: 22.0, penumbra: 0.15, cast_shadows: true },
            ],
            LightRig::GoldenHour => vec![
                Ambient { color: c(0x9f, 0xb8, 0xff), intensity: 0.3 },
                Directional { color: c(0xff, 0xb3, 0x6b), intensity: 2.8, direction: [-1.0, -0.35, -0.3], cast_shadows: true },
                Directional { color: c(0x8f, 0xa8, 0xff), intensity: 0.6, direction: [0.7, -0.6, 0.2], cast_shadows: false },
            ],
            LightRig::NeonRim => vec![
                Ambient { color: c(0x1a, 0x10, 0x33), intensity: 0.2 },
                Point { color: c(0xff, 0x2e, 0xc4), intensity: 4.0, position: [-3.0, 1.5, -2.0], range: 12.0 },
                Point { color: c(0x00, 0xe5, 0xff), intensity: 4.0, position: [3.0, -1.0, -2.0], range: 12.0 },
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
                Point { color: c(0xff, 0xa0, 0x50), intensity: 2.0, position: [1.5, 0.5, 2.0], range: 6.0 },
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
}

impl Default for Environment {
    fn default() -> Self {
        Self {
            background: Background::Solid(Color::from_rgb8(0x0b, 0x0f, 0x1a)),
            fog: None,
            reflections: EnvironmentMap::Studio,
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
}

/// Squared-exponential distance fog that starts at the camera's target
/// distance: the subject stays crisp while the background and horizon fade
/// into `color`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Fog {
    pub color: Color,
    #[schemars(range(min = 0.0, max = 1.0))]
    pub density: f32,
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
}

/// Post-processing. Defaults are subtle and cinematic.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct PostFx {
    /// Glow around emissive/bright areas, 0..2.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub bloom: f32,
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
            vignette: 0.2,
            grain: 0.0,
            chromatic_aberration: 0.0,
            tone_mapping: ToneMapping::Neutral,
            msaa: 4,
            color_management: ColorManagement::Linear,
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
    fn every_rig_expands_to_lights() {
        for rig in [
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
    }
}
