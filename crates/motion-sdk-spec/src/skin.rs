//! Skin shading: light scattered under the skin, pores, oily and matte
//! areas, wet lips, the mouth's teeth, gums and tongue, and expression
//! wrinkles that deepen with the face's blend shapes. Native renders and
//! exports; no browser bundle has it.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, TextureMap};

/// Skin on a material (`materials.<id>.skin`). Every field has a default,
/// so `"skin": {}` already shades a face as skin; the maps add the regions
/// a single colour map can't tell apart (lips, teeth, the mouth's depth).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct SkinMaterial {
    /// How much light spreads under the skin, 0..1: softer light-to-shadow
    /// edges with a red fringe, and red light in fine creases. 0 is plain
    /// diffuse.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub scatter: f32,
    /// Scale of the scattering distance; 1 is human skin (millimetres).
    /// Raise it for a small or stylised head, so the softening reads.
    #[schemars(range(min = 0.1, max = 20.0))]
    pub radius: f32,
    /// Light passing through thin parts (ears, nostrils, fingers) from
    /// behind, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub translucency: f32,
    /// Colour of that light after it has passed through flesh.
    pub color: Color,
    /// Flesh thickness in millimetres where `shape` holds 1 (or everywhere
    /// without it). Ears are 3 to 5 mm, a cheek 20 or more.
    #[schemars(range(min = 0.5, max = 200.0))]
    pub thickness: f32,
    /// Weight of a second, sharper highlight (the skin's oil film) over the
    /// broad one, 0..1 (0.15–0.3 is natural skin sheen).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub gloss: f32,
    /// Roughness of that oil highlight, 0.05..0.6 (0.12–0.18 for sebum
    /// sheen). Without it the oil lobe is a third as rough as the broad
    /// one, wherever that is.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.05, max = 0.6))]
    pub gloss_roughness: Option<f32>,
    /// How much the oily areas (`regions` green) drive the oil highlight,
    /// 0..1: at 1 it shows only on the forehead, nose, cheekbones and chin
    /// the map marks; at 0 everywhere alike.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub gloss_mask: f32,
    /// Light passing straight through thin parts (ear cartilage, nostril
    /// wings, eyelids), 0..1 (0.35–0.5 for ears): the side away from a
    /// light, and the studio behind, glow warm through flesh thinner than
    /// a few millimetres (`shape` red and `thickness`).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub thin_transmission: f32,
    /// Roughness multiplier on the oiliest areas (the forehead, nose and
    /// chin, where `regions` green is 1).
    #[schemars(range(min = 0.1, max = 2.0))]
    pub oil: f32,
    /// Roughness multiplier elsewhere (cheeks, where `regions` green is 0).
    #[schemars(range(min = 0.1, max = 2.0))]
    pub matte: f32,
    /// Where things are, in the mesh's UVs: red the lips, green oily skin,
    /// blue tooth enamel, alpha how deep inside the mouth (1 the back of the
    /// throat). `skinMaps` in `@motion-sdk/scene/kits` bakes it from a head.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub regions: Option<TextureMap>,
    /// Shape of the flesh: red thickness (1 is `thickness`), green
    /// curvature (1 a 1 cm radius; without it the renderer estimates it),
    /// blue where light scatters (0 on eyes and hair), alpha where pores
    /// show.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shape: Option<TextureMap>,
    /// Pores and fine lines: a tiling micro-detail layer over the normal map.
    pub pores: Pores,
    /// The lips (`regions` red).
    pub lips: Lips,
    /// The inside of the mouth: teeth, gums and tongue (`regions` blue and
    /// alpha).
    pub mouth: Mouth,
    /// Expression wrinkles that deepen with blend shapes.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub wrinkles: Option<Wrinkles>,
    /// Nostrils and other narrow cavities: no highlight, deeper ambient
    /// shade, and no rim light leaking in along their edges.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cavity: Option<Cavity>,
    /// Facial zones that carry more (or less) of the oil highlight than
    /// the rest of the face: the T-zone, the nose tip and the lower lids.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zones: Option<SkinZones>,
    /// Warm light scattered back through thin flesh from lights behind
    /// it, 0..1 (0.3–0.6 for ears): red reaches through a few millimetres,
    /// green and blue much less, so ears and nostril wings glow red-orange
    /// against a rim or back light. Follows `thickness` (and `shape` red),
    /// weighted by `zones` alpha when that map is set.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub back_scatter: f32,
    /// Fine texture over the whole skin, beyond `pores`: two scales of
    /// fine pores and a faint diagonal crosshatch, kept at every viewing
    /// angle instead of blurring flat toward the silhouette.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub micro: Option<SkinMicro>,
    /// Warms the baked occlusion (`occlusion_map`), 0..1: red light keeps
    /// more of it than blue, as light bounced inside a crease passes
    /// through flesh, so creases and crevices shade warm instead of
    /// grey-brown.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub warm_occlusion: f32,
    /// Light glowing through the edges of thin flesh (the sides of
    /// fingers, the webbing between them), 0..1: toward the silhouette,
    /// light that entered elsewhere comes out tinted by `color`. Follows
    /// `thickness` (and `shape` red).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub edge_translucency: f32,
}

impl Default for SkinMaterial {
    fn default() -> Self {
        Self {
            scatter: 1.0,
            radius: 1.0,
            translucency: 0.6,
            color: Color::from_rgb8(0xff, 0x40, 0x26),
            thickness: 20.0,
            gloss: 0.25,
            gloss_roughness: None,
            gloss_mask: 0.0,
            thin_transmission: 0.0,
            oil: 0.72,
            matte: 1.12,
            regions: None,
            shape: None,
            pores: Pores::default(),
            lips: Lips::default(),
            mouth: Mouth::default(),
            wrinkles: None,
            cavity: None,
            zones: None,
            back_scatter: 0.0,
            micro: None,
            warm_occlusion: 0.0,
            edge_translucency: 0.0,
        }
    }
}

/// Fine skin texture (`skin.micro`): a layer of fine pores, a second one
/// finer still and turned against the first so no tiling lines up, and a
/// faint diagonal crosshatch of skin lines. Its filtering follows the
/// sharper axis of each pixel's footprint, so it stays as crisp toward the
/// silhouette as face on.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct SkinMicro {
    /// Depth, 0..2 (keep it low: 0.2–0.4 reads as skin, more as stucco).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub strength: f32,
    /// Tiles per UV unit of the coarser pore layer (each holds 32 by 32
    /// pores); the finer one is 2.7 times as dense.
    #[schemars(range(min = 1.0, max = 1000.0))]
    pub scale: f32,
    /// Depth of the crosshatch, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub hatch: f32,
    /// Crosshatch lines per UV unit (in each direction).
    #[schemars(range(min = 10.0, max = 10000.0))]
    pub hatch_scale: f32,
}

impl Default for SkinMicro {
    fn default() -> Self {
        Self {
            strength: 0.3,
            scale: 40.0,
            hatch: 0.3,
            hatch_scale: 900.0,
        }
    }
}

/// Narrow cavities (`skin.cavity`): the inside of the nostrils, the deep
/// corners of the mouth and eyes. Light reaches them only from straight
/// in front, so their highlight goes, their ambient light drops, and the
/// shadow lookup hugs the surface so the key's shadow doesn't leak in
/// along the nostril's bottom edge and the columella.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Cavity {
    /// Where the cavities are, in the mesh's UVs: red 1 inside a nostril
    /// or crease, 0 on open skin.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map: Option<TextureMap>,
    /// Treat the darkest parts of the material's `occlusion_map` as
    /// cavities too: baked occlusion at or below this level counts fully,
    /// fading out by twice it, 0..1 (0 off; 0.35 picks out nostrils).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub from_occlusion: f32,
    /// Share of the highlight a cavity loses, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub specular: f32,
    /// Share of the ambient and environment light a cavity loses, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub ambient: f32,
    /// How much light from grazing directions (rim and side lights) a
    /// cavity blocks, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub rim: f32,
    /// The shadow lookup's offset along the normal inside a cavity, as a
    /// share of the usual one, 0..1: smaller keeps the lookup inside the
    /// cavity instead of out in the light.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub shadow_offset: f32,
}

impl Default for Cavity {
    fn default() -> Self {
        Self {
            map: None,
            from_occlusion: 0.0,
            specular: 1.0,
            ambient: 0.6,
            rim: 1.0,
            shadow_offset: 0.25,
        }
    }
}

/// Facial zones (`skin.zones`) that scale the oil highlight (`gloss`):
/// the T-zone and nose tip shine more, the lower lids carry a thin wet
/// sheen. Multipliers of 1 leave a zone as the rest of the face.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct SkinZones {
    /// The zones, in the mesh's UVs: red the T-zone (forehead and nose
    /// bridge), green the nose tip, blue the lower lids, alpha thin flesh
    /// that back-scatters (ears, nostril wings; see `back_scatter`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map: Option<TextureMap>,
    /// Oil highlight weight in the T-zone, 0..4.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub t_zone: f32,
    /// Oil highlight weight on the nose tip, 0..4.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub nose_tip: f32,
    /// Oil highlight weight on the lower lids, 0..4.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub lower_lids: f32,
}

impl Default for SkinZones {
    fn default() -> Self {
        Self {
            map: None,
            t_zone: 1.5,
            nose_tip: 2.0,
            lower_lids: 1.3,
        }
    }
}

/// Tiling pores and fine lines.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Pores {
    /// Depth, 0..2 (0 turns them off).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub strength: f32,
    /// Tiles per UV unit. Each tile holds 32 by 32 pores, so on a head
    /// whose face spans a fifth of its UVs, 40 puts them about 0.7 mm apart.
    #[schemars(range(min = 1.0, max = 1000.0))]
    pub scale: f32,
}

impl Default for Pores {
    fn default() -> Self {
        Self {
            strength: 0.6,
            scale: 40.0,
        }
    }
}

/// The lips: gloss, a wet layer, vertical creases and a rolled edge.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Lips {
    /// Roughness of the lips (and the gums and tongue).
    #[schemars(range(min = 0.03, max = 1.0))]
    pub roughness: f32,
    /// A thin wet layer with its own sharp highlight, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub wet: f32,
    /// Depth of the fine vertical creases, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub creases: f32,
    /// Creases per UV unit across the mouth.
    #[schemars(range(min = 10.0, max = 10000.0))]
    pub crease_scale: f32,
    /// Direction of the mouth line in UV space, degrees counter-clockwise
    /// from +U (creases run across it).
    #[schemars(range(min = -180.0, max = 180.0))]
    pub angle: f32,
    /// The raised rim where lip meets skin, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub edge: f32,
}

impl Default for Lips {
    fn default() -> Self {
        Self {
            roughness: 0.32,
            wet: 0.6,
            creases: 0.5,
            crease_scale: 900.0,
            angle: 0.0,
            edge: 0.5,
        }
    }
}

/// Teeth, gums and tongue.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Mouth {
    /// How dark the mouth gets toward the throat, 0..2. The darkening
    /// follows `regions` alpha, so it deepens gradually instead of a flat
    /// black.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub depth: f32,
    /// Blend shapes that open the mouth and their weights: the wider open,
    /// the more light reaches inside.
    pub open: BTreeMap<String, f32>,
    /// Light through the teeth's thin enamel edges, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub enamel: f32,
    /// Light scattered inside the teeth, 0..1 (0.3–0.5 is natural): a
    /// softer light-to-shadow edge that warms toward the dentin's ivory,
    /// so teeth stop reading as flat white plastic.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub teeth_scatter: f32,
    /// Roughness of the wet gums, tongue and inner cheeks, 0.05..0.6
    /// (0.10–0.15 for healthy mucosa). Without it they share the lips'
    /// roughness.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.05, max = 0.6))]
    pub mucosa_roughness: Option<f32>,
    /// How strongly the inside darkens as the mouth closes, 0..1: barely
    /// parted lips show a near-black gap that opens up and lightens as
    /// the jaw drops (`open`).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub aperture: f32,
}

impl Default for Mouth {
    fn default() -> Self {
        Self {
            depth: 1.0,
            open: BTreeMap::from([("jawOpen".to_string(), 1.0)]),
            enamel: 0.6,
            teeth_scatter: 0.0,
            mucosa_roughness: None,
            aperture: 0.0,
        }
    }
}

/// Wrinkles in three groups, each a channel of `mask` and driven by the
/// mesh's blend shapes: red the forehead (brows raised), green crow's feet
/// (squint), blue the folds from nose to mouth (smile).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Wrinkles {
    /// Normal map of the creases, same convention as `normal_map`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub map: Option<TextureMap>,
    /// Where each group shows (red, green, blue). Without it every crease
    /// in `map` follows the strongest group.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub mask: Option<TextureMap>,
    /// Overall depth, 0..2.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub strength: f32,
    /// Blend shapes (and weights) that raise the brows.
    pub brow: BTreeMap<String, f32>,
    /// Blend shapes that squint.
    pub squint: BTreeMap<String, f32>,
    /// Blend shapes that smile.
    pub smile: BTreeMap<String, f32>,
}

impl SkinMaterial {
    /// The texture maps it reads.
    pub fn maps(&self) -> impl Iterator<Item = &TextureMap> {
        let w = self.wrinkles.as_ref();
        [
            self.regions.as_ref(),
            self.shape.as_ref(),
            w.and_then(|w| w.map.as_ref()),
            w.and_then(|w| w.mask.as_ref()),
            self.cavity.as_ref().and_then(|c| c.map.as_ref()),
            self.zones.as_ref().and_then(|z| z.map.as_ref()),
        ]
        .into_iter()
        .flatten()
    }
}

fn shapes(list: &[(&str, f32)]) -> BTreeMap<String, f32> {
    list.iter().map(|&(k, w)| (k.to_string(), w)).collect()
}

impl Default for Wrinkles {
    fn default() -> Self {
        Self {
            map: None,
            mask: None,
            strength: 1.0,
            brow: shapes(&[
                ("browInnerUp", 0.6),
                ("browOuterUpLeft", 0.2),
                ("browOuterUpRight", 0.2),
            ]),
            squint: shapes(&[
                ("eyeSquintLeft", 0.3),
                ("eyeSquintRight", 0.3),
                ("cheekSquintLeft", 0.2),
                ("cheekSquintRight", 0.2),
            ]),
            smile: shapes(&[("mouthSmileLeft", 0.5), ("mouthSmileRight", 0.5)]),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn empty_skin_is_the_defaults() {
        let s: SkinMaterial = serde_json::from_str("{}").unwrap();
        assert_eq!(s, SkinMaterial::default());
        let w: Wrinkles = serde_json::from_str("{}").unwrap();
        assert_eq!(w.smile.len(), 2);
        assert_eq!(
            serde_json::to_value(SkinMaterial::default()).unwrap()["mouth"]["open"]["jawOpen"],
            1.0
        );
    }

    #[test]
    fn new_skin_fields_default_to_off() {
        let s = SkinMaterial::default();
        assert!(s.cavity.is_none() && s.zones.is_none());
        assert_eq!(s.back_scatter, 0.0);
        assert_eq!(s.mouth.teeth_scatter, 0.0);
        assert_eq!(s.mouth.aperture, 0.0);
        assert!(s.mouth.mucosa_roughness.is_none());
        let v = serde_json::to_value(&s).unwrap();
        assert!(v.get("cavity").is_none() && v.get("zones").is_none());
        assert!(v["mouth"].get("mucosa_roughness").is_none());
        assert!(s.micro.is_none() && v.get("micro").is_none());
        assert_eq!((s.warm_occlusion, s.edge_translucency), (0.0, 0.0));
        let m: SkinMicro = serde_json::from_str("{}").unwrap();
        assert_eq!(m, SkinMicro::default());
        let c: Cavity = serde_json::from_str("{}").unwrap();
        assert_eq!(c, Cavity::default());
        let z: SkinZones = serde_json::from_str("{}").unwrap();
        assert_eq!(z, SkinZones::default());
        let full: SkinMaterial = serde_json::from_value(serde_json::json!({
            "cavity": {"map": {"texture": "cav"}, "from_occlusion": 0.35},
            "zones": {"map": {"texture": "zones"}, "nose_tip": 2.5},
            "back_scatter": 0.4,
            "mouth": {"teeth_scatter": 0.4, "mucosa_roughness": 0.12, "aperture": 0.7}
        }))
        .unwrap();
        assert_eq!(full.maps().count(), 2);
        assert_eq!(full.mouth.mucosa_roughness, Some(0.12));
        assert!((full.zones.as_ref().unwrap().nose_tip - 2.5).abs() < 1e-6);
    }
}
