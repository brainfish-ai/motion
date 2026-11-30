//! PBR materials with beautiful-by-default presets.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::Color;

/// Prefix used to reference a material preset directly from a node, e.g.
/// `"material": "preset:chrome"`, without declaring it under `materials`.
pub const PRESET_REF_PREFIX: &str = "preset:";

/// A physically based material. Start from a `preset` and override any field.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Material {
    /// Starting point; every other field overrides the preset value.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub preset: Option<MaterialPreset>,
    /// Base color (albedo).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    /// 0 = dielectric, 1 = metal.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub metalness: Option<f32>,
    /// 0 = mirror, 1 = fully diffuse.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub roughness: Option<f32>,
    /// Emitted light color (glows with bloom).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive: Option<Color>,
    /// Emission strength multiplier.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 100.0))]
    pub emissive_intensity: Option<f32>,
    /// Glass-like light transmission, 0..1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub transmission: Option<f32>,
    /// Index of refraction used with transmission.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1.0, max = 3.0))]
    pub ior: Option<f32>,
    /// Clear lacquer layer strength, 0..1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub clearcoat: Option<f32>,
    /// Thin-film iridescence strength, 0..1 (holographic looks).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub iridescence: Option<f32>,
    /// Overall opacity, 0..1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub opacity: Option<f32>,
    /// Render as wireframe.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub wireframe: Option<bool>,
    /// Unlit/flat shading (ignores lights).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub unlit: Option<bool>,
    /// Lighting model: `pbr` (default), `flat` (faceted matte, like
    /// three.js flatShading) or `toon` (banded matte).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shading: Option<Shading>,
    /// Number of light bands for `toon` shading (2-8, default 3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 2, max = 8))]
    pub bands: Option<u32>,
    /// Draw a solid silhouette outline around meshes using this material.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline: Option<Outline>,
}

/// How a material responds to light.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Shading {
    /// Physically based (metalness/roughness, reflections).
    #[default]
    Pbr,
    /// Matte, one normal per face: low-poly, faceted look.
    Flat,
    /// Matte with hard light bands (cel shading).
    Toon,
}

impl Shading {
    pub fn name(self) -> &'static str {
        match self {
            Shading::Pbr => "pbr",
            Shading::Flat => "flat",
            Shading::Toon => "toon",
        }
    }
}

/// A silhouette outline (inverted hull), in world units.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Outline {
    #[serde(default = "outline_color")]
    pub color: Color,
    /// Thickness in world units.
    #[serde(default = "outline_width")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub width: f32,
}

fn outline_color() -> Color {
    Color::from_rgb8(0x1a, 0x1a, 0x1a)
}
fn outline_width() -> f32 {
    0.03
}

/// Curated, tuned material looks.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum MaterialPreset {
    MatteClay,
    GlossyPlastic,
    Chrome,
    BrushedMetal,
    Gold,
    Glass,
    FrostedGlass,
    Ceramic,
    Velvet,
    Neon,
    Holographic,
    Toon,
}

impl MaterialPreset {
    pub const ALL: [MaterialPreset; 12] = [
        MaterialPreset::MatteClay,
        MaterialPreset::GlossyPlastic,
        MaterialPreset::Chrome,
        MaterialPreset::BrushedMetal,
        MaterialPreset::Gold,
        MaterialPreset::Glass,
        MaterialPreset::FrostedGlass,
        MaterialPreset::Ceramic,
        MaterialPreset::Velvet,
        MaterialPreset::Neon,
        MaterialPreset::Holographic,
        MaterialPreset::Toon,
    ];

    /// The snake_case name used in JSON.
    pub fn name(self) -> &'static str {
        match self {
            MaterialPreset::MatteClay => "matte_clay",
            MaterialPreset::GlossyPlastic => "glossy_plastic",
            MaterialPreset::Chrome => "chrome",
            MaterialPreset::BrushedMetal => "brushed_metal",
            MaterialPreset::Gold => "gold",
            MaterialPreset::Glass => "glass",
            MaterialPreset::FrostedGlass => "frosted_glass",
            MaterialPreset::Ceramic => "ceramic",
            MaterialPreset::Velvet => "velvet",
            MaterialPreset::Neon => "neon",
            MaterialPreset::Holographic => "holographic",
            MaterialPreset::Toon => "toon",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.name() == name)
    }

    /// Fully resolved parameters for this preset.
    pub fn params(self) -> ResolvedMaterial {
        let base = ResolvedMaterial::default();
        match self {
            MaterialPreset::MatteClay => ResolvedMaterial {
                color: Color::from_rgb8(0xe8, 0xe2, 0xd9),
                roughness: 0.9,
                ..base
            },
            MaterialPreset::GlossyPlastic => ResolvedMaterial {
                color: Color::from_rgb8(0xff, 0x4d, 0x6d),
                roughness: 0.25,
                clearcoat: 0.6,
                ..base
            },
            MaterialPreset::Chrome => ResolvedMaterial {
                color: Color::from_rgb8(0xf2, 0xf4, 0xf7),
                metalness: 1.0,
                roughness: 0.05,
                ..base
            },
            MaterialPreset::BrushedMetal => ResolvedMaterial {
                color: Color::from_rgb8(0xb8, 0xbc, 0xc4),
                metalness: 1.0,
                roughness: 0.4,
                ..base
            },
            MaterialPreset::Gold => ResolvedMaterial {
                color: Color::from_rgb8(0xff, 0xc8, 0x57),
                metalness: 1.0,
                roughness: 0.18,
                ..base
            },
            MaterialPreset::Glass => ResolvedMaterial {
                color: Color::WHITE,
                roughness: 0.02,
                transmission: 1.0,
                ior: 1.5,
                ..base
            },
            MaterialPreset::FrostedGlass => ResolvedMaterial {
                color: Color::WHITE,
                roughness: 0.45,
                transmission: 0.9,
                ior: 1.5,
                ..base
            },
            MaterialPreset::Ceramic => ResolvedMaterial {
                color: Color::from_rgb8(0xfa, 0xf7, 0xf2),
                roughness: 0.3,
                clearcoat: 1.0,
                ..base
            },
            MaterialPreset::Velvet => ResolvedMaterial {
                color: Color::from_rgb8(0x5b, 0x21, 0xb6),
                roughness: 1.0,
                ..base
            },
            MaterialPreset::Neon => ResolvedMaterial {
                color: Color::from_rgb8(0x00, 0xf5, 0xff),
                emissive: Color::from_rgb8(0x00, 0xf5, 0xff),
                emissive_intensity: 4.0,
                roughness: 0.4,
                ..base
            },
            MaterialPreset::Holographic => ResolvedMaterial {
                color: Color::from_rgb8(0xd9, 0xd4, 0xff),
                metalness: 0.6,
                roughness: 0.15,
                iridescence: 1.0,
                ..base
            },
            MaterialPreset::Toon => ResolvedMaterial {
                color: Color::from_rgb8(0xff, 0xb3, 0x47),
                roughness: 1.0,
                unlit: true,
                ..base
            },
        }
    }
}

/// A material with every parameter filled in, ready for the renderer.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ResolvedMaterial {
    pub color: Color,
    pub metalness: f32,
    pub roughness: f32,
    pub emissive: Color,
    pub emissive_intensity: f32,
    pub transmission: f32,
    pub ior: f32,
    pub clearcoat: f32,
    pub iridescence: f32,
    pub opacity: f32,
    pub wireframe: bool,
    pub unlit: bool,
    pub shading: Shading,
    pub bands: u32,
    pub outline: Option<Outline>,
}

impl Default for ResolvedMaterial {
    /// A neutral, slightly glossy off-white: looks good under any rig.
    fn default() -> Self {
        Self {
            color: Color::from_rgb8(0xf5, 0xf5, 0xf7),
            metalness: 0.0,
            roughness: 0.5,
            emissive: Color::BLACK,
            emissive_intensity: 0.0,
            transmission: 0.0,
            ior: 1.5,
            clearcoat: 0.0,
            iridescence: 0.0,
            opacity: 1.0,
            wireframe: false,
            unlit: false,
            shading: Shading::Pbr,
            bands: 3,
            outline: None,
        }
    }
}

impl Material {
    /// Apply the preset (if any) then every explicit override.
    pub fn resolve(&self) -> ResolvedMaterial {
        let mut m = self.preset.map(MaterialPreset::params).unwrap_or_default();
        if let Some(v) = self.color {
            m.color = v;
        }
        if let Some(v) = self.metalness {
            m.metalness = v;
        }
        if let Some(v) = self.roughness {
            m.roughness = v;
        }
        if let Some(v) = self.emissive {
            m.emissive = v;
            if self.emissive_intensity.is_none() && m.emissive_intensity == 0.0 {
                m.emissive_intensity = 1.0;
            }
        }
        if let Some(v) = self.emissive_intensity {
            m.emissive_intensity = v;
        }
        if let Some(v) = self.transmission {
            m.transmission = v;
        }
        if let Some(v) = self.ior {
            m.ior = v;
        }
        if let Some(v) = self.clearcoat {
            m.clearcoat = v;
        }
        if let Some(v) = self.iridescence {
            m.iridescence = v;
        }
        if let Some(v) = self.opacity {
            m.opacity = v;
        }
        if let Some(v) = self.wireframe {
            m.wireframe = v;
        }
        if let Some(v) = self.unlit {
            m.unlit = v;
        }
        if let Some(v) = self.shading {
            m.shading = v;
        }
        if let Some(v) = self.bands {
            m.bands = v.clamp(2, 8);
        }
        if self.outline.is_some() {
            m.outline = self.outline;
        }
        m
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preset_names_roundtrip() {
        for p in MaterialPreset::ALL {
            assert_eq!(MaterialPreset::from_name(p.name()), Some(p));
            let json = serde_json::to_string(&p).unwrap();
            assert_eq!(json, format!("\"{}\"", p.name()));
        }
    }

    #[test]
    fn overrides_apply_on_top_of_preset() {
        let m: Material =
            serde_json::from_str(r##"{"preset":"chrome","color":"#ff0000","roughness":0.3}"##)
                .unwrap();
        let r = m.resolve();
        assert_eq!(r.metalness, 1.0);
        assert_eq!(r.roughness, 0.3);
        assert_eq!(r.color, Color::rgb(1.0, 0.0, 0.0));
    }

    #[test]
    fn emissive_color_implies_some_intensity() {
        let m: Material = serde_json::from_str(r##"{"emissive":"#00ffff"}"##).unwrap();
        assert_eq!(m.resolve().emissive_intensity, 1.0);
    }
}
