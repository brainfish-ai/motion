//! Eyes (`materials.<id>.eye`) and the wet film along the lids
//! (`materials.<id>.tear`): a glossy cornea over a recessed iris seen
//! through it, a soft limbal ring, and the shade the upper lid and lashes
//! cast over the eyeball. Native renders and exports; no browser bundle
//! has it.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// An eyeball (`materials.<id>.eye`): the material's colour map is the
/// sclera and iris as painted; the iris disc (`iris.center`, `iris.radius`
/// in the mesh's UVs) is seen through a clear cornea, so it shifts with
/// the view (parallax), is lit from the side opposite the light, and fades
/// into the white through a soft limbal ring. Every field has a default,
/// so `"eye": {}` already shades a centred iris.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct EyeMaterial {
    /// The iris, where it sits in the UVs and how deep.
    pub iris: Iris,
    /// The clear, wet dome over the iris (and the tear film over the
    /// white).
    pub cornea: Cornea,
    /// Shade from the lids and lashes.
    pub lid: LidShade,
}

/// The iris disc in the eyeball's UVs.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Iris {
    /// Centre of the iris in the mesh's UVs.
    pub center: [f32; 2],
    /// Radius of the iris (out to the limbus) in UV units.
    #[schemars(range(min = 0.01, max = 0.5))]
    pub radius: f32,
    /// How far the iris sits behind the cornea, in the same UV units:
    /// the parallax as the view or the eye turns. 0.08–0.12 suits an iris
    /// of radius 0.15.
    #[schemars(range(min = 0.0, max = 0.5))]
    pub depth: f32,
    /// How much the iris dishes in, 0..1: light entering the cornea
    /// brightens the side of the iris away from the light.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub concavity: f32,
    /// Width of the limbal ring, as a fraction of the iris radius: the
    /// iris fades into the white over it.
    #[schemars(range(min = 0.0, max = 0.5))]
    pub limbus: f32,
    /// How dark the limbal ring is, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub limbus_darkness: f32,
}

impl Default for Iris {
    fn default() -> Self {
        Self {
            center: [0.5, 0.5],
            radius: 0.15,
            depth: 0.1,
            concavity: 0.5,
            limbus: 0.15,
            limbus_darkness: 0.4,
        }
    }
}

/// The cornea: a clear, glossy layer over the whole eye.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Cornea {
    /// Index of refraction (1.376 for a human cornea): its reflectance
    /// and how much it bends the view of the iris.
    #[schemars(range(min = 1.0, max = 2.0))]
    pub ior: f32,
    /// Roughness of the wet surface, 0.02–0.04 for crisp catchlights.
    #[schemars(range(min = 0.01, max = 0.5))]
    pub roughness: f32,
    /// Height of the cornea's dome over the iris, as a fraction of the
    /// iris radius, for eyeballs modelled as plain spheres (0 when the
    /// mesh already bulges).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub bulge: f32,
    /// Angular size of the lights the cornea mirrors (radians across):
    /// studio softboxes read as broad catchlights instead of pinpricks.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub light_size: f32,
}

impl Default for Cornea {
    fn default() -> Self {
        Self {
            ior: 1.376,
            roughness: 0.03,
            bulge: 0.25,
            light_size: 0.12,
        }
    }
}

/// Soft shade over the eyeball from the upper lid and lashes (and a little
/// from the lower lid). It follows the height of the eyeball's surface
/// along the world's up axis (the up component of its normal), so it stays
/// put while the eye turns.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct LidShade {
    /// How much the upper lid darkens the eye under it, 0..0.8 (0.25–0.35
    /// is natural). Multiplies the light, so it never clips to black.
    #[schemars(range(min = 0.0, max = 0.8))]
    pub occlusion: f32,
    /// Height on the eyeball where the shade starts (-1 its bottom, 0 the
    /// centre of an iris looking ahead, 1 its top).
    #[schemars(range(min = -1.0, max = 1.0))]
    pub from: f32,
    /// Height where the shade is full.
    #[schemars(range(min = -1.0, max = 1.0))]
    pub to: f32,
    /// The lower lid's lighter shade, 0..0.8.
    #[schemars(range(min = 0.0, max = 0.8))]
    pub lower: f32,
}

impl Default for LidShade {
    fn default() -> Self {
        Self {
            occlusion: 0.3,
            from: 0.0,
            to: 0.5,
            lower: 0.1,
        }
    }
}

/// The wet strip along the lower lid where it meets the eye (the tear
/// meniscus), or any thin wet layer (`materials.<id>.tear`): only a sharp
/// reflection, faded toward the strip's edges, with no colour of its own.
/// It never casts a shadow, so no dark outline falls on the white.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct TearFilm {
    /// Roughness of the film, about 0.03.
    #[schemars(range(min = 0.01, max = 0.5))]
    pub roughness: f32,
    /// Reflectance facing the camera, about 0.035.
    #[schemars(range(min = 0.0, max = 0.2))]
    pub f0: f32,
    /// Fade toward both edges of the strip across its UV `v`, 0..0.5.
    #[schemars(range(min = 0.0, max = 0.5))]
    pub fade: f32,
}

impl Default for TearFilm {
    fn default() -> Self {
        Self {
            roughness: 0.03,
            f0: 0.035,
            fade: 0.35,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_eye_and_tear_are_the_defaults() {
        let e: EyeMaterial = serde_json::from_str("{}").unwrap();
        assert_eq!(e, EyeMaterial::default());
        assert!((e.cornea.ior - 1.376).abs() < 1e-6);
        let t: TearFilm = serde_json::from_str("{}").unwrap();
        assert_eq!(t, TearFilm::default());
    }
}
