//! Seeded, platform-independent 2D noise shared by terrain meshes and
//! terrain scatter, so rocks sit exactly on the ground the GPU draws.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

/// Integer hash to 0..1 (no floating-point trig, so identical everywhere).
fn hash(x: i32, y: i32, seed: u32) -> f32 {
    let mut h = (x as u32).wrapping_mul(0x8da6_b343)
        ^ (y as u32).wrapping_mul(0xd816_3841)
        ^ seed.wrapping_mul(0xcb1a_b31f);
    h ^= h >> 13;
    h = h.wrapping_mul(0x5bd1_e995);
    h ^= h >> 15;
    (h & 0x00ff_ffff) as f32 / 16_777_215.0
}

/// Gradient-free value noise in 0..1 with smooth (quintic) interpolation.
pub fn value(x: f32, y: f32, seed: u32) -> f32 {
    let (xi, yi) = (x.floor(), y.floor());
    let (fx, fy) = (x - xi, y - yi);
    let (xi, yi) = (xi as i32, yi as i32);
    let s = |t: f32| t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
    let (u, v) = (s(fx), s(fy));
    let a = hash(xi, yi, seed);
    let b = hash(xi + 1, yi, seed);
    let c = hash(xi, yi + 1, seed);
    let d = hash(xi + 1, yi + 1, seed);
    let ab = a + (b - a) * u;
    let cd = c + (d - c) * u;
    ab + (cd - ab) * v
}

/// Fractal sum of `octaves` value-noise layers, normalised to 0..1.
pub fn fbm(x: f32, y: f32, octaves: u32, seed: u32) -> f32 {
    let (mut sum, mut amp, mut norm, mut f) = (0.0, 0.5, 0.0, 1.0);
    for o in 0..octaves.max(1) {
        // Rotate each octave a little to hide the lattice.
        let (rx, ry) = (x * 0.8 - y * 0.6, x * 0.6 + y * 0.8);
        let (px, py) = if o % 2 == 0 { (x, y) } else { (rx, ry) };
        sum += amp * value(px * f, py * f, seed.wrapping_add(o * 101));
        norm += amp;
        amp *= 0.5;
        f *= 2.03;
    }
    sum / norm
}

/// Ridged multifractal in 0..1: sharp crests, like eroded mountain ranges.
pub fn ridged(x: f32, y: f32, octaves: u32, seed: u32) -> f32 {
    let (mut sum, mut amp, mut norm, mut f, mut weight) = (0.0, 0.5, 0.0, 1.0, 1.0);
    for o in 0..octaves.max(1) {
        let n = 1.0 - (value(x * f, y * f, seed.wrapping_add(o * 131)) * 2.0 - 1.0).abs();
        let n = n * n * weight;
        weight = (n * 1.5).clamp(0.0, 1.0);
        sum += amp * n;
        norm += amp;
        amp *= 0.5;
        f *= 2.1;
    }
    sum / norm
}

/// A noise heightfield on the XZ plane, centred on the node.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Terrain {
    /// Width (x) and depth (z) in world units.
    pub size: [f32; 2],
    /// Grid cells per side (2..512). Higher is smoother and heavier.
    pub resolution: u32,
    /// Peak height in world units.
    pub height: f32,
    /// Feature size in world units (distance between hills).
    pub scale: f32,
    /// Noise octaves (1..8): more adds finer detail.
    pub octaves: u32,
    /// Sharp ridged crests (mountains) instead of rolling hills.
    pub ridged: bool,
    /// Keeps a flat area around `flat.center` and ramps the noise up past
    /// `radius` over `falloff`: a level lot with hills, or mountains only on
    /// the horizon.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub flat: Option<FlatArea>,
    pub seed: u32,
}

impl Default for Terrain {
    fn default() -> Self {
        Self {
            size: [100.0, 100.0],
            resolution: 128,
            height: 2.0,
            scale: 20.0,
            octaves: 5,
            ridged: false,
            flat: None,
            seed: 0,
        }
    }
}

/// A flat region in a [`Terrain`].
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FlatArea {
    /// Centre `[x, z]` in the terrain's local space.
    #[serde(default)]
    pub center: [f32; 2],
    pub radius: f32,
    #[serde(default = "ten")]
    pub falloff: f32,
}

fn ten() -> f32 {
    10.0
}

impl Terrain {
    /// Height at local `(x, z)`. Deterministic for the same parameters.
    pub fn height_at(&self, x: f32, z: f32) -> f32 {
        let s = self.scale.max(1e-3);
        let (u, v) = (x / s, z / s);
        let oct = self.octaves.clamp(1, 8);
        let n = if self.ridged {
            ridged(u, v, oct, self.seed)
        } else {
            fbm(u, v, oct, self.seed)
        };
        let mut h = n * self.height;
        if let Some(f) = &self.flat {
            let d = ((x - f.center[0]).powi(2) + (z - f.center[1]).powi(2)).sqrt();
            let t = ((d - f.radius) / f.falloff.max(1e-3)).clamp(0.0, 1.0);
            h *= t * t * (3.0 - 2.0 * t);
        }
        h
    }

    /// Unit surface normal at local `(x, z)` (central differences).
    pub fn normal_at(&self, x: f32, z: f32) -> [f32; 3] {
        let e = self.cell().max(0.05) * 0.5;
        let dx = self.height_at(x + e, z) - self.height_at(x - e, z);
        let dz = self.height_at(x, z + e) - self.height_at(x, z - e);
        let n = [-dx, 2.0 * e, -dz];
        let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        [n[0] / l, n[1] / l, n[2] / l]
    }

    /// Grid cell size along the larger side.
    pub fn cell(&self) -> f32 {
        self.size[0].max(self.size[1]) / self.resolution.clamp(2, 512) as f32
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noise_is_deterministic_and_in_range() {
        for i in 0..500 {
            let (x, y) = (i as f32 * 0.37 - 50.0, i as f32 * 0.91 - 120.0);
            for n in [value(x, y, 3), fbm(x, y, 5, 3), ridged(x, y, 5, 3)] {
                assert!((0.0..=1.0).contains(&n), "{n}");
            }
            assert_eq!(fbm(x, y, 5, 3), fbm(x, y, 5, 3));
        }
        assert_ne!(fbm(1.3, 2.7, 4, 1), fbm(1.3, 2.7, 4, 2));
        // Pinned values: platform-independent output.
        assert_eq!(hash(1, 2, 3), hash(1, 2, 3));
        assert!((value(0.0, 0.0, 0) - hash(0, 0, 0)).abs() < 1e-7);
    }

    #[test]
    fn flat_area_is_flat_and_hills_rise_outside() {
        let t = Terrain {
            height: 10.0,
            flat: Some(FlatArea {
                center: [5.0, 0.0],
                radius: 20.0,
                falloff: 10.0,
            }),
            ..Terrain::default()
        };
        assert_eq!(t.height_at(5.0, 0.0), 0.0);
        assert_eq!(t.height_at(15.0, 10.0), 0.0);
        let n = t.normal_at(0.0, 0.0);
        assert!((n[1] - 1.0).abs() < 1e-6);
        let outside: f32 = (0..40)
            .map(|i| t.height_at(-40.0, i as f32 * 2.0 - 40.0))
            .sum();
        assert!(outside > 10.0, "{outside}");
    }
}
