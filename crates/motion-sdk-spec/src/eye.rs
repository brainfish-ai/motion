//! Eyes (`materials.<id>.eye`) and the wet film along the lids
//! (`materials.<id>.tear`): a glossy cornea over a recessed iris seen
//! through it, a soft limbal ring, and the shade the upper lid and lashes
//! cast over the eyeball. Native renders and exports; no browser bundle
//! has it.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::Color;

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
    /// Light scattered inside the white, so it reads as living tissue
    /// rather than flat chalk. Without it the white keeps a fixed soft
    /// wrap and no tint.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub sclera: Option<Sclera>,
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
    /// Roughness of the cornea's own highlight over the iris, 0.005..0.1
    /// (0.01–0.02 for a healthy wet cornea): a separate, sharper lobe on
    /// top of the tear film over the white (`roughness`). Without it the
    /// whole eye uses `roughness`.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.005, max = 0.1))]
    pub coat_roughness: Option<f32>,
    /// Shape of the catchlights: `"rect"` mirrors a softbox, `"round"` a
    /// round source or beauty dish. Without it they are soft highlights
    /// widened by `light_size`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub catchlight_shape: Option<CatchlightShape>,
    /// Size of the key and fill sources in metres, `[width, height]`:
    /// point and spot lights are mirrored as large as they look from the
    /// eye (a softbox close by gives a big catchlight, far away a small
    /// one). Directional lights keep `light_size`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub light_extent: Option<[f32; 2]>,
}

impl Default for Cornea {
    fn default() -> Self {
        Self {
            ior: 1.376,
            roughness: 0.03,
            bulge: 0.25,
            light_size: 0.12,
            coat_roughness: None,
            catchlight_shape: None,
            light_extent: None,
        }
    }
}

/// The outline of a light mirrored in the cornea.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum CatchlightShape {
    /// A disc: a round source or beauty dish.
    Round,
    /// A rectangle, `light_extent` wide and high: a softbox or window.
    Rect,
}

/// Light scattered inside the white of the eye (`eye.sclera`): it wraps
/// a little past the terminator and picks up a faint warm tint from the
/// vessels and tissue under the surface, strongest in the soft edge.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Sclera {
    /// How much light spreads under the white, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub scatter: f32,
    /// Scattering distance in millimetres (about 0.5 for a human eye).
    #[schemars(range(min = 0.05, max = 5.0))]
    pub radius: f32,
    /// Tint the scattered light takes on: a faint pink-red.
    pub color: Color,
}

impl Default for Sclera {
    fn default() -> Self {
        Self {
            scatter: 0.5,
            radius: 0.5,
            color: Color::from_rgb8(0xff, 0xb4, 0xa4),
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
    /// Extra shade the lashes cast in a band just under the lid's edge,
    /// 0..0.8 (0.15–0.3 is natural). It slides down the eye as the light
    /// rises, so a high key throws the lash shadow further onto the iris.
    #[schemars(range(min = 0.0, max = 0.8))]
    pub lash: f32,
    /// How far the lashes and lid margin stand off the eyeball, in
    /// millimetres: the further, the wider and softer the lash band.
    #[schemars(range(min = 0.1, max = 10.0))]
    pub lash_distance: f32,
}

impl Default for LidShade {
    fn default() -> Self {
        Self {
            occlusion: 0.3,
            from: 0.0,
            to: 0.5,
            lower: 0.1,
            lash: 0.0,
            lash_distance: 2.0,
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

    #[test]
    fn new_eye_fields_are_optional_and_round_trip() {
        let e = EyeMaterial::default();
        assert!(e.sclera.is_none());
        assert!(e.cornea.coat_roughness.is_none());
        assert!(e.cornea.catchlight_shape.is_none());
        assert!(e.cornea.light_extent.is_none());
        assert_eq!(e.lid.lash, 0.0);
        // Omitted options stay out of the JSON, so older scenes round-trip.
        let v = serde_json::to_value(e).unwrap();
        assert!(v.get("sclera").is_none());
        assert!(v["cornea"].get("coat_roughness").is_none());
        let full: EyeMaterial = serde_json::from_value(serde_json::json!({
            "cornea": {"coat_roughness": 0.015, "catchlight_shape": "rect", "light_extent": [0.6, 0.9]},
            "lid": {"lash": 0.25, "lash_distance": 3},
            "sclera": {}
        }))
        .unwrap();
        assert_eq!(full.cornea.catchlight_shape, Some(CatchlightShape::Rect));
        assert_eq!(full.cornea.light_extent, Some([0.6, 0.9]));
        assert_eq!(full.sclera, Some(Sclera::default()));
        assert!((full.sclera.unwrap().radius - 0.5).abs() < 1e-6);
        let back: EyeMaterial =
            serde_json::from_value(serde_json::to_value(full).unwrap()).unwrap();
        assert_eq!(back, full);
        assert!(
            serde_json::from_str::<EyeMaterial>(r#"{"cornea": {"catchlight_shape": "star"}}"#)
                .is_err()
        );
    }
}
