//! Hair: strand grooms (`{"hair": {...}}` geometry, drawn as camera-facing
//! tapered ribbons) and the fibre shading for them and for hair cards
//! (`materials.<id>.hair`, after Marschner et al. 2003: a white primary
//! highlight, light passed through the fibre and a coloured secondary
//! highlight, plus light scattered between fibres). Native renders and
//! exports; no browser bundle has it.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::Color;

/// Hair fibre shading (`materials.<id>.hair`). Colour comes from melanin,
/// as in real hair, so one number moves it from platinum to black. Strand
/// geometry and alpha-mapped hair cards both use it; cards take the strand
/// direction from their UVs (`flow`). The material's `color` and its
/// map's colour are not used: the map's alpha (times `opacity`) is the
/// card's coverage. Every field has a default, so `"hair": {}` is warm
/// brown hair.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct HairMaterial {
    /// Melanin, 0 (white) to 1 (black). 0.65–0.72 is warm brown, 0.3 dark
    /// blond, 0.9 near black.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub melanin: f32,
    /// How much of the melanin is red (pheomelanin), 0..1: 0.35–0.45 for
    /// warm brown, 0.9 for ginger.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub redness: f32,
    /// Tint for dyed hair, multiplying the fibre's colour.
    pub dye: Color,
    /// Roughness of the primary highlight along the strand, 0.05..1
    /// (0.28–0.35 for healthy hair). The transmitted light is half as
    /// rough.
    #[schemars(range(min = 0.05, max = 1.0))]
    pub roughness: f32,
    /// Roughness of the coloured secondary highlight (default twice
    /// `roughness`, capped at 1).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.05, max = 1.0))]
    pub secondary_roughness: Option<f32>,
    /// How far round the fibre the highlights spread, 0.1..1.
    #[schemars(range(min = 0.1, max = 1.0))]
    pub radial_roughness: f32,
    /// Tilt of the cuticle scales in degrees (negative: toward the tip),
    /// -15..15. It shifts the primary highlight toward the root and the
    /// secondary one toward the tip.
    #[schemars(range(min = -15.0, max = 15.0))]
    pub shift: f32,
    /// Index of refraction of the fibre (keratin is 1.55).
    #[schemars(range(min = 1.2, max = 2.0))]
    pub ior: f32,
    /// Melanin at the tips (default the root's): lower for sun-lightened
    /// ends.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub tip_melanin: Option<f32>,
    /// Roughness at the tips (default the root's): higher for weathered
    /// ends.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.05, max = 1.0))]
    pub tip_roughness: Option<f32>,
    /// Random melanin change per strand, 0..0.5 (0.15 is ±15%).
    #[schemars(range(min = 0.0, max = 0.5))]
    pub jitter: f32,
    /// Light scattered between many fibres, 0..2: the soft, warm fill that
    /// keeps thick hair from going flat and dark.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub scatter: f32,
    /// Strength of the groom's shadows on itself, 0..2: light dims as it
    /// passes through the strands toward each light (strand geometry).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub self_shadow: f32,
    /// Narrowest a strand is drawn, in pixels, 0.25..4. Finer strands are
    /// drawn this wide and faded to their true coverage, so they never
    /// break into dashes.
    #[schemars(range(min = 0.25, max = 4.0))]
    pub min_width: f32,
    /// The UV axis that runs root to tip on hair cards.
    pub flow: HairFlow,
    /// Random roughness change per strand, 0..0.5 (0.15–0.25 is natural),
    /// hashed from each strand's own seeded random so it never flickers:
    /// some fibres glint and some stay dull, instead of one plastic sheen.
    #[schemars(range(min = 0.0, max = 0.5))]
    pub roughness_jitter: f32,
    /// Light bounced back and forth deep inside the groom, 0..2 (0.5–1
    /// for thick hair): it lifts the dark interior of a crown or bun,
    /// more for light hair than dark (a dual-scattering estimate on top
    /// of `scatter`).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub multiple_scatter: f32,
    /// Darkening at the roots where hair meets the scalp, 0..1 (0.3–0.5):
    /// a soft blend into the hairline instead of a hard edge.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub root_occlusion: f32,
    /// How far up the strand the root darkening fades out, as a share of
    /// its length, 0.01..1.
    #[schemars(range(min = 0.01, max = 1.0))]
    pub root_fade: f32,
}

impl Default for HairMaterial {
    fn default() -> Self {
        Self {
            melanin: 0.68,
            redness: 0.4,
            dye: Color::WHITE,
            roughness: 0.3,
            secondary_roughness: None,
            radial_roughness: 0.5,
            shift: -6.0,
            ior: 1.55,
            tip_melanin: None,
            tip_roughness: None,
            jitter: 0.15,
            scatter: 1.0,
            self_shadow: 1.0,
            min_width: 1.0,
            flow: HairFlow::V,
            roughness_jitter: 0.0,
            multiple_scatter: 0.0,
            root_occlusion: 0.0,
            root_fade: 0.15,
        }
    }
}

/// The UV axis along a hair card's strands, root to tip.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum HairFlow {
    /// Along +U.
    U,
    /// Along +V (glTF's down the texture).
    #[default]
    V,
}

/// A groom (`{"hair": {...}}` geometry): strands as polylines, root first,
/// in the node's space (metres), smoothed into Catmull-Rom curves and drawn
/// as tapered ribbons that face the camera. Shade it with a material that
/// has `hair`. Inline `strands` and a binary `data` groom add up.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct HairGeometry {
    /// The strands, each at least two points.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub strands: Vec<HairStrand>,
    /// A binary groom (`data:application/octet-stream;base64,...`) in the
    /// `MHG1` layout (see [`encode_groom`]); `groomData` in
    /// `@motion-sdk/scene/kits` writes it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub data: Option<String>,
    /// Radius of a strand at its root, in metres (scalp hair 0.00003–
    /// 0.00005, baby hair 0.00002, lashes 0.00005).
    #[schemars(range(min = 0.000001, max = 0.01))]
    pub radius: f32,
    /// Radius at the tip as a fraction of the root's, 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub tip: f32,
    /// Smoothing steps between points, 0..8 (Catmull-Rom).
    #[schemars(range(min = 0, max = 8))]
    pub smooth: u32,
    /// Seed of the per-strand variation.
    pub seed: u32,
}

impl Default for HairGeometry {
    fn default() -> Self {
        Self {
            strands: Vec::new(),
            data: None,
            radius: 0.00004,
            tip: 0.2,
            smooth: 2,
            seed: 0,
        }
    }
}

/// One strand: points root first, with optional overrides.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct HairStrand {
    /// Points from root to tip (node space, metres).
    pub points: Vec<[f32; 3]>,
    /// Root radius of this strand (default the groom's `radius`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.000001, max = 0.01))]
    pub radius: Option<f32>,
    /// Melanin of this strand (default the material's, with its jitter):
    /// grey hairs, lighter baby hair.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub melanin: Option<f32>,
}

/// A strand ready to draw: points root first, a radius per point and an
/// optional melanin.
#[derive(Debug, Clone, PartialEq)]
pub struct Strand {
    pub points: Vec<[f32; 3]>,
    pub radii: Vec<f32>,
    pub melanin: Option<f32>,
}

/// Most points a groom may hold (inline and binary together).
pub const MAX_GROOM_POINTS: usize = 4_000_000;

const MAGIC: &[u8; 4] = b"MHG1";

impl HairGeometry {
    /// Every strand with its radii: inline ones tapered from `radius` (or
    /// their own) to `tip`, then the binary groom's.
    pub fn resolve(&self) -> Result<Vec<Strand>, String> {
        let taper = |root: f32, n: usize| -> Vec<f32> {
            (0..n)
                .map(|i| {
                    let t = i as f32 / (n.max(2) - 1) as f32;
                    root * (1.0 + (self.tip - 1.0) * t)
                })
                .collect()
        };
        let mut out: Vec<Strand> = self
            .strands
            .iter()
            .map(|s| Strand {
                points: s.points.clone(),
                radii: taper(s.radius.unwrap_or(self.radius), s.points.len()),
                melanin: s.melanin,
            })
            .collect();
        if let Some(data) = &self.data {
            let bytes = data_uri_bytes(data).ok_or("groom data is not a base64 data: URI")?;
            out.extend(decode_groom(&bytes, |n| taper(self.radius, n))?);
        }
        let points: usize = out.iter().map(|s| s.points.len()).sum();
        if points > MAX_GROOM_POINTS {
            return Err(format!(
                "groom has {points} points, more than {MAX_GROOM_POINTS}"
            ));
        }
        Ok(out)
    }
}

/// The `MHG1` binary groom, little-endian: the magic `MHG1`; u32 strand
/// count, u32 point count, u32 flags (1: a radius per point, 2: a melanin
/// per strand); a u32 point count per strand; f32 x, y, z per point; then
/// the radii and melanins the flags name.
pub fn encode_groom(strands: &[Strand]) -> Vec<u8> {
    let points: usize = strands.iter().map(|s| s.points.len()).sum();
    let radii = strands.iter().any(|s| !s.radii.is_empty());
    let melanin = strands.iter().any(|s| s.melanin.is_some());
    let mut b = Vec::with_capacity(16 + strands.len() * 8 + points * 16);
    b.extend_from_slice(MAGIC);
    let flags = u32::from(radii) | u32::from(melanin) << 1;
    for v in [strands.len() as u32, points as u32, flags] {
        b.extend_from_slice(&v.to_le_bytes());
    }
    for s in strands {
        b.extend_from_slice(&(s.points.len() as u32).to_le_bytes());
    }
    for p in strands.iter().flat_map(|s| &s.points) {
        for c in p {
            b.extend_from_slice(&c.to_le_bytes());
        }
    }
    if radii {
        for s in strands {
            for i in 0..s.points.len() {
                let r = s.radii.get(i).or(s.radii.last()).copied().unwrap_or(0.0);
                b.extend_from_slice(&r.to_le_bytes());
            }
        }
    }
    if melanin {
        for s in strands {
            b.extend_from_slice(&s.melanin.unwrap_or(-1.0).to_le_bytes());
        }
    }
    b
}

/// Read an `MHG1` groom; `taper(n)` gives the radii of an `n`-point strand
/// when the file has none.
pub fn decode_groom(b: &[u8], taper: impl Fn(usize) -> Vec<f32>) -> Result<Vec<Strand>, String> {
    if b.len() < 16 || &b[..4] != MAGIC {
        return Err("groom data does not start with MHG1".into());
    }
    let mut at = 4;
    let u32_at = |at: &mut usize| -> Result<u32, String> {
        let v = b
            .get(*at..*at + 4)
            .ok_or("groom data ends early")?
            .try_into()
            .map(u32::from_le_bytes)
            .map_err(|_| "groom data ends early")?;
        *at += 4;
        Ok(v)
    };
    let strands = u32_at(&mut at)? as usize;
    let points = u32_at(&mut at)? as usize;
    let flags = u32_at(&mut at)?;
    if points > MAX_GROOM_POINTS || strands > points {
        return Err(format!(
            "groom has {strands} strands and {points} points (at most {MAX_GROOM_POINTS} points)"
        ));
    }
    let need = 16
        + strands * 4
        + points * 12
        + if flags & 1 != 0 { points * 4 } else { 0 }
        + if flags & 2 != 0 { strands * 4 } else { 0 };
    if b.len() < need {
        return Err(format!("groom data is {} bytes, needs {need}", b.len()));
    }
    let mut counts = Vec::with_capacity(strands);
    for _ in 0..strands {
        counts.push(u32_at(&mut at)? as usize);
    }
    if counts.iter().sum::<usize>() != points {
        return Err("groom strand counts do not add up to its point count".into());
    }
    let f = |i: usize| f32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let pos = at;
    let rad = pos + points * 12;
    let mel = rad + if flags & 1 != 0 { points * 4 } else { 0 };
    let mut out = Vec::with_capacity(strands);
    let mut first = 0;
    for (k, &n) in counts.iter().enumerate() {
        let points = (first..first + n)
            .map(|i| [f(pos + i * 12), f(pos + i * 12 + 4), f(pos + i * 12 + 8)])
            .collect();
        let radii = if flags & 1 != 0 {
            (first..first + n).map(|i| f(rad + i * 4)).collect()
        } else {
            taper(n)
        };
        let melanin = (flags & 2 != 0)
            .then(|| f(mel + k * 4))
            .filter(|m| (0.0..=1.0).contains(m));
        out.push(Strand {
            points,
            radii,
            melanin,
        });
        first += n;
    }
    Ok(out)
}

/// The bytes of a base64 `data:` URI.
fn data_uri_bytes(uri: &str) -> Option<Vec<u8>> {
    let rest = uri.strip_prefix("data:")?;
    let (head, body) = rest.split_once(',')?;
    if !head.ends_with(";base64") {
        return None;
    }
    let mut out = Vec::with_capacity(body.len() * 3 / 4);
    let (mut acc, mut bits) = (0u32, 0u32);
    for c in body.bytes() {
        let v = match c {
            b'A'..=b'Z' => c - b'A',
            b'a'..=b'z' => c - b'a' + 26,
            b'0'..=b'9' => c - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            b'=' | b' ' | b'\n' | b'\r' | b'\t' => continue,
            _ => return None,
        };
        acc = (acc << 6) | v as u32;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((acc >> bits) as u8);
        }
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn b64(b: &[u8]) -> String {
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::from("data:application/octet-stream;base64,");
        for c in b.chunks(3) {
            let n = (c[0] as u32) << 16
                | (*c.get(1).unwrap_or(&0) as u32) << 8
                | *c.get(2).unwrap_or(&0) as u32;
            for i in 0..4 {
                s.push(if i <= c.len() {
                    T[(n >> (18 - 6 * i) & 63) as usize] as char
                } else {
                    '='
                });
            }
        }
        s
    }

    #[test]
    fn empty_hair_is_the_defaults() {
        let m: HairMaterial = serde_json::from_str("{}").unwrap();
        assert_eq!(m, HairMaterial::default());
        let g: HairGeometry = serde_json::from_str("{}").unwrap();
        assert_eq!(g, HairGeometry::default());
        assert!(g.resolve().unwrap().is_empty());
        assert_eq!(m.roughness_jitter, 0.0);
        assert_eq!(m.multiple_scatter, 0.0);
        assert_eq!(m.root_occlusion, 0.0);
        let v: HairMaterial = serde_json::from_value(serde_json::json!({
            "roughness_jitter": 0.2, "multiple_scatter": 0.8, "root_occlusion": 0.4, "root_fade": 0.1
        }))
        .unwrap();
        assert!((v.multiple_scatter - 0.8).abs() < 1e-6 && (v.root_fade - 0.1).abs() < 1e-6);
    }

    #[test]
    fn inline_strands_taper_to_the_tip() {
        let g: HairGeometry = serde_json::from_value(serde_json::json!({
            "radius": 0.0001, "tip": 0.5,
            "strands": [{"points": [[0, 0, 0], [0, 0.01, 0], [0, 0.02, 0]], "melanin": 0.2}]
        }))
        .unwrap();
        let s = g.resolve().unwrap();
        assert_eq!(s[0].radii.len(), 3);
        assert!((s[0].radii[0] - 0.0001).abs() < 1e-9);
        assert!((s[0].radii[2] - 0.00005).abs() < 1e-9);
        assert_eq!(s[0].melanin, Some(0.2));
    }

    #[test]
    fn binary_grooms_round_trip() {
        let strands = vec![
            Strand {
                points: vec![[0.0, 0.0, 0.0], [0.0, 1.0, 0.0]],
                radii: vec![0.001, 0.0005],
                melanin: Some(0.3),
            },
            Strand {
                points: vec![[1.0, 0.0, 0.0], [1.0, 1.0, 0.0], [1.0, 2.0, 0.5]],
                radii: vec![0.002, 0.001, 0.0001],
                melanin: None,
            },
        ];
        let g = HairGeometry {
            data: Some(b64(&encode_groom(&strands))),
            ..Default::default()
        };
        assert_eq!(g.resolve().unwrap(), strands);
        let bad = HairGeometry {
            data: Some(b64(b"MHG1\x05\0\0\0")),
            ..Default::default()
        };
        assert!(bad.resolve().is_err());
    }
}
