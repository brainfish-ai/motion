//! GPU-instancing-friendly repetition of a mesh, plus scene statistics used
//! for performance budgets.
//!
//! A mesh with `instances` is drawn as **one instanced draw call** no matter
//! how many copies it has, instead of one node (and one draw) per copy. The
//! procedural layouts (`grid`, `ring`, `scatter`) also keep agent output tiny:
//! "500 floating cubes" is a few bytes of JSON, not 500 nodes.

use std::collections::BTreeSet;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{Color, Scene, Terrain, Vec3};

/// Hard cap on instances per mesh.
pub const MAX_INSTANCES: u32 = 1_000_000;

/// Copies of a mesh, drawn with a single instanced draw call.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Instances {
    /// Explicit per-instance transforms (relative to the node).
    List(Vec<Instance>),
    /// Regular 3D grid centered on the node.
    Grid {
        /// Copies along x, y, z.
        count: [u32; 3],
        #[serde(default = "unit3")]
        spacing: Vec3,
    },
    /// A straight row of copies: copy `k` sits at `start + k * step` and is
    /// rotated by `k * rotate` (degrees). Lane dashes, fence posts, windows.
    Array {
        count: u32,
        #[serde(default = "unit_x")]
        step: Vec3,
        #[serde(default)]
        start: Vec3,
        #[serde(default)]
        rotate: Vec3,
    },
    /// Copies riding a path (crowds, traffic); placed every frame.
    Path(crate::PathInstances),
    /// Copies evenly spaced on a circle in the XZ plane.
    Ring {
        count: u32,
        #[serde(default = "two")]
        radius: f32,
        /// Rotate each copy to face the center.
        #[serde(default = "yes")]
        face_center: bool,
    },
    /// Seeded placement on a `terrain` mesh node: rocks, pebbles, brush.
    /// Make this node a child of the terrain node (or give it the same
    /// transform) so copies sit on the ground.
    OnTerrain(TerrainScatter),
    /// Seeded random placement inside a sphere.
    Scatter {
        count: u32,
        #[serde(default = "two")]
        radius: f32,
        /// Random scale variation 0..1.
        #[serde(default)]
        scale_jitter: f32,
        /// Random rotation per copy.
        #[serde(default = "yes")]
        random_rotation: bool,
        /// Overrides the scene seed.
        #[serde(default, skip_serializing_if = "Option::is_none")]
        seed: Option<u64>,
    },
}

fn unit3() -> Vec3 {
    [1.0; 3]
}
fn unit_x() -> Vec3 {
    [1.0, 0.0, 0.0]
}
fn two() -> f32 {
    2.0
}
fn yes() -> bool {
    true
}

/// One instance's transform (and optional tint).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Instance {
    #[serde(default)]
    pub position: Vec3,
    /// Euler degrees.
    #[serde(default)]
    pub rotation: Vec3,
    #[serde(default = "unit3")]
    pub scale: Vec3,
    /// Per-instance color multiplier.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
}

impl Default for Instance {
    fn default() -> Self {
        Self {
            position: [0.0; 3],
            rotation: [0.0; 3],
            scale: [1.0; 3],
            color: None,
        }
    }
}

impl Instances {
    /// Number of instances (saturating).
    pub fn count(&self) -> u64 {
        match self {
            Instances::List(v) => v.len() as u64,
            Instances::Grid { count, .. } => count.iter().map(|c| *c as u64).product(),
            Instances::Ring { count, .. }
            | Instances::Scatter { count, .. }
            | Instances::Array { count, .. } => *count as u64,
            Instances::Path(p) => p.count as u64,
            Instances::OnTerrain(t) => t.count as u64,
        }
    }

    /// Expand into concrete instances, appending to `out` (callers can reuse
    /// the buffer across frames/patches to avoid allocation). Deterministic
    /// for a given `scene_seed`.
    pub fn expand_into(&self, scene_seed: u64, out: &mut Vec<Instance>) {
        self.expand_with(scene_seed, |_| None, out)
    }

    /// [`Instances::expand_into`] with a lookup for the terrain an
    /// `on_terrain` layout names (a missing terrain scatters on flat ground).
    pub fn expand_with<'a>(
        &self,
        scene_seed: u64,
        terrain: impl Fn(&str) -> Option<&'a Terrain>,
        out: &mut Vec<Instance>,
    ) {
        out.clear();
        if self.count() > MAX_INSTANCES as u64 {
            return;
        }
        out.reserve(self.count() as usize);
        match self {
            Instances::List(v) => out.extend(v.iter().cloned()),
            // Positions come from the path each frame; only colors are static.
            Instances::Path(p) => out.extend((0..p.count as usize).map(|k| Instance {
                color: (!p.colors.is_empty()).then(|| p.colors[k % p.colors.len()]),
                ..Instance::default()
            })),
            Instances::Grid { count, spacing } => {
                let half = |n: u32, s: f32| (n.saturating_sub(1)) as f32 * s / 2.0;
                for z in 0..count[2] {
                    for y in 0..count[1] {
                        for x in 0..count[0] {
                            out.push(Instance {
                                position: [
                                    x as f32 * spacing[0] - half(count[0], spacing[0]),
                                    y as f32 * spacing[1] - half(count[1], spacing[1]),
                                    z as f32 * spacing[2] - half(count[2], spacing[2]),
                                ],
                                ..Instance::default()
                            });
                        }
                    }
                }
            }
            Instances::Array {
                count,
                step,
                start,
                rotate,
            } => {
                for k in 0..*count {
                    let k = k as f32;
                    out.push(Instance {
                        position: [0, 1, 2].map(|a| start[a] + step[a] * k),
                        rotation: rotate.map(|r| r * k),
                        ..Instance::default()
                    });
                }
            }
            Instances::Ring {
                count,
                radius,
                face_center,
            } => {
                for i in 0..*count {
                    let a = i as f32 / *count as f32 * std::f32::consts::TAU;
                    out.push(Instance {
                        position: [a.cos() * radius, 0.0, a.sin() * radius],
                        rotation: if *face_center {
                            [0.0, -a.to_degrees() - 90.0, 0.0]
                        } else {
                            [0.0; 3]
                        },
                        ..Instance::default()
                    });
                }
            }
            Instances::OnTerrain(t) => t.expand(scene_seed, terrain(&t.terrain), out),
            Instances::Scatter {
                count,
                radius,
                scale_jitter,
                random_rotation,
                seed,
            } => {
                let mut rng = SplitMix64(seed.unwrap_or(scene_seed) ^ 0x5CE9_E417);
                for _ in 0..*count {
                    // Rejection-free uniform point in a sphere.
                    let u = rng.next_f32();
                    let v = rng.next_f32();
                    let w = rng.next_f32();
                    let theta = u * std::f32::consts::TAU;
                    let phi = (2.0 * v - 1.0).acos();
                    let r = radius * w.cbrt();
                    let s = 1.0 + (rng.next_f32() * 2.0 - 1.0) * scale_jitter;
                    let rot = if *random_rotation {
                        [
                            rng.next_f32() * 360.0,
                            rng.next_f32() * 360.0,
                            rng.next_f32() * 360.0,
                        ]
                    } else {
                        [0.0; 3]
                    };
                    out.push(Instance {
                        position: [
                            r * phi.sin() * theta.cos(),
                            r * phi.cos(),
                            r * phi.sin() * theta.sin(),
                        ],
                        rotation: rot,
                        scale: [s; 3],
                        color: None,
                    });
                }
            }
        }
    }
}

/// Seeded scatter on a terrain node (see [`Instances::OnTerrain`]).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TerrainScatter {
    /// Id of a node whose mesh geometry is a `terrain`.
    pub terrain: String,
    /// Copies to place (fewer when masks reject spots).
    pub count: u32,
    /// `[width, depth]` of the area to fill, centred on the terrain.
    /// Defaults to the whole terrain.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub area: Option<[f32; 2]>,
    /// Uniform scale range `[min, max]`.
    #[serde(default = "scale_range")]
    pub scale: [f32; 2],
    /// Extra random vertical squash/stretch, 0..1 (flat pebbles, tall brush).
    #[serde(default)]
    pub squash: f32,
    /// Skip spots steeper than this many degrees.
    #[serde(default = "ninety")]
    pub max_slope: f32,
    /// Keep-out circles (the road, the lot, the building).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub exclude: Vec<Exclusion>,
    /// Clumping 0..1: copies gather in noise-driven patches instead of
    /// spreading evenly.
    #[serde(default)]
    pub clump: f32,
    /// Random tilt in degrees (rocks lean, brush sways).
    #[serde(default)]
    pub tilt: f32,
    /// Lean copies along the ground's slope.
    #[serde(default)]
    pub align: bool,
    /// Push copies this far into the ground (half-buried rocks).
    #[serde(default)]
    pub sink: f32,
    /// Random per-copy tint, picked from this list.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub colors: Vec<Color>,
    /// Skip spots whose terrain height is below this (keep grass above a
    /// lake). Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub min_y: Option<f32>,
    /// Skip spots whose terrain height is above this (tree line, snow cap).
    /// Authoring builds.
    #[cfg(feature = "authoring")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_y: Option<f32>,
    /// Overrides the scene seed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub seed: Option<u64>,
}

/// A circle on the ground (`[x, z]` in the terrain's local space).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Exclusion {
    pub center: [f32; 2],
    pub radius: f32,
}

fn scale_range() -> [f32; 2] {
    [0.7, 1.3]
}
fn ninety() -> f32 {
    90.0
}

impl TerrainScatter {
    fn expand(&self, scene_seed: u64, terrain: Option<&Terrain>, out: &mut Vec<Instance>) {
        let flat = Terrain {
            height: 0.0,
            ..Terrain::default()
        };
        let t = terrain.unwrap_or(&flat);
        let [w, d] = self.area.unwrap_or(t.size);
        let seed = self.seed.unwrap_or(scene_seed);
        let mut rng = SplitMix64(seed ^ 0x7E44_A1A5);
        let clump_seed = (seed as u32) ^ 0x51_7c_c1;
        let min_up = self.max_slope.clamp(0.0, 90.0).to_radians().cos() - 1e-4;
        // Rejection sampling with a fixed attempt budget: deterministic and
        // bounded even when the masks reject almost everything.
        let attempts = self.count.saturating_mul(12);
        for _ in 0..attempts {
            if out.len() >= self.count as usize {
                break;
            }
            let x = (rng.next_f32() - 0.5) * w;
            let z = (rng.next_f32() - 0.5) * d;
            let keep = rng.next_f32();
            let (s01, sq, yaw) = (rng.next_f32(), rng.next_f32(), rng.next_f32());
            let (tx, tz, pick) = (rng.next_f32(), rng.next_f32(), rng.next_f32());
            if self.exclude.iter().any(|e| {
                (x - e.center[0]).powi(2) + (z - e.center[1]).powi(2) < e.radius * e.radius
            }) {
                continue;
            }
            if self.clump > 0.0 {
                let n = crate::noise::fbm(x / 8.0, z / 8.0, 3, clump_seed);
                let p = (1.0 - self.clump) + self.clump * ((n - 0.35) * 3.0).clamp(0.0, 1.0);
                if keep > p {
                    continue;
                }
            }
            let n = t.normal_at(x, z);
            if n[1] < min_up {
                continue;
            }
            let y = t.height_at(x, z);
            #[cfg(feature = "authoring")]
            if self.min_y.is_some_and(|m| y < m) || self.max_y.is_some_and(|m| y > m) {
                continue;
            }
            let s = self.scale[0] + (self.scale[1] - self.scale[0]) * s01;
            let sy = s * (1.0 + (sq * 2.0 - 1.0) * self.squash.clamp(0.0, 1.0));
            let mut rot = [
                (tx * 2.0 - 1.0) * self.tilt,
                yaw * 360.0,
                (tz * 2.0 - 1.0) * self.tilt,
            ];
            if self.align {
                // Lean into the slope: pitch from the z component, roll from x.
                rot[0] += n[2].atan2(n[1]).to_degrees();
                rot[2] -= n[0].atan2(n[1]).to_degrees();
            }
            out.push(Instance {
                position: [x, y - self.sink, z],
                rotation: rot,
                scale: [s, sy, s],
                color: (!self.colors.is_empty()).then(|| {
                    self.colors
                        [((pick * self.colors.len() as f32) as usize).min(self.colors.len() - 1)]
                }),
            });
        }
    }
}

/// Small, fast, portable PRNG (SplitMix64). Identical output on every
/// platform, used for all seeded effects.
#[derive(Debug, Clone)]
pub struct SplitMix64(pub u64);

impl SplitMix64 {
    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// Uniform in `[0, 1)`.
    pub fn next_f32(&mut self) -> f32 {
        (self.next_u64() >> 40) as f32 / (1u64 << 24) as f32
    }
}

/// Cheap, renderer-independent cost estimate of a scene. Used by validation
/// budgets, the self-review tool and the benchmark harness.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
pub struct SceneStats {
    pub nodes: u64,
    pub meshes: u64,
    pub text_nodes: u64,
    pub particle_systems: u64,
    /// Total mesh copies including instances.
    pub mesh_instances: u64,
    pub particles: u64,
    /// Estimated draw calls for opaque/transparent geometry: one per distinct
    /// (geometry, material) batch, plus one per text node and particle system.
    pub estimated_draw_calls: u64,
    pub lights: u64,
    pub tracks: u64,
    pub keyframes: u64,
}

impl Scene {
    /// Compute [`SceneStats`].
    pub fn stats(&self) -> SceneStats {
        let mut s = SceneStats {
            nodes: self.nodes.len() as u64,
            lights: self.lighting.all_lights().len() as u64,
            ..SceneStats::default()
        };
        let mut batches: BTreeSet<(String, &str)> = BTreeSet::new();
        for node in self.nodes.values() {
            if let Some(m) = &node.mesh {
                s.meshes += 1;
                s.mesh_instances += m.instances.as_ref().map_or(1, Instances::count);
                let geo = serde_json::to_string(&m.geometry).unwrap_or_default();
                batches.insert((geo, m.material.as_deref().unwrap_or("")));
            }
            #[cfg(feature = "authoring")]
            if let Some(f) = &node.flood {
                batches.insert(("flood".into(), f.material.as_deref().unwrap_or("")));
            }
            #[cfg(feature = "authoring")]
            if let Some(c) = &node.cloth {
                batches.insert(("cloth".into(), c.material.as_deref().unwrap_or("")));
            }
            #[cfg(feature = "authoring")]
            if let Some(sf) = &node.soft {
                let mat = sf
                    .material
                    .as_deref()
                    .or_else(|| node.mesh.as_ref().and_then(|m| m.material.as_deref()))
                    .unwrap_or("");
                batches.insert(("soft".into(), mat));
            }
            if node.text.is_some() {
                s.text_nodes += 1;
            }
            if let Some(p) = &node.particles {
                s.particle_systems += 1;
                s.particles += p.count as u64;
            }
        }
        s.estimated_draw_calls = batches.len() as u64 + s.text_nodes + s.particle_systems;
        for tl in std::iter::once(&self.timeline).chain(self.clips.values()) {
            s.tracks += tl.tracks.len() as u64;
            s.keyframes += tl
                .tracks
                .values()
                .map(|t| t.keyframes.len() as u64)
                .sum::<u64>();
        }
        s
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layouts_expand_to_count() {
        let mut buf = Vec::new();
        let g: Instances = serde_json::from_str(r#"{"grid":{"count":[4,3,2]}}"#).unwrap();
        g.expand_into(0, &mut buf);
        assert_eq!(buf.len(), 24);
        assert_eq!(g.count(), 24);
        // Centered: first and last mirror each other.
        assert_eq!(buf[0].position[0], -buf[23].position[0]);
        let r: Instances = serde_json::from_str(r#"{"ring":{"count":12,"radius":3}}"#).unwrap();
        r.expand_into(0, &mut buf);
        assert_eq!(buf.len(), 12);
        assert!((buf[0].position[0] - 3.0).abs() < 1e-5);
        let a: Instances = serde_json::from_str(
            r#"{"array":{"count":4,"step":[0,0,6],"start":[1,0,-9],"rotate":[0,90,0]}}"#,
        )
        .unwrap();
        a.expand_into(0, &mut buf);
        assert_eq!(a.count(), 4);
        assert_eq!(buf[3].position, [1.0, 0.0, 9.0]);
        assert_eq!(buf[2].rotation, [0.0, 180.0, 0.0]);
    }

    #[test]
    fn terrain_scatter_sits_on_the_ground_and_respects_masks() {
        let t = Terrain {
            height: 6.0,
            ..Terrain::default()
        };
        let inst: Instances = serde_json::from_str(
            r##"{"on_terrain": {"terrain": "ground", "count": 300, "exclude": [{"center": [0, 0], "radius": 15}], "max_slope": 40, "sink": 0.1, "colors": ["#ff0000", "#00ff00"]}}"##,
        )
        .unwrap();
        let mut a = Vec::new();
        inst.expand_with(1, |id| (id == "ground").then_some(&t), &mut a);
        assert!(a.len() > 150 && a.len() <= 300, "{}", a.len());
        let min_up = 40f32.to_radians().cos() - 1e-3;
        for i in &a {
            let [x, y, z] = i.position;
            assert!(x * x + z * z >= 15.0 * 15.0);
            assert!((y - (t.height_at(x, z) - 0.1)).abs() < 1e-5);
            assert!(t.normal_at(x, z)[1] >= min_up);
            assert!(i.color.is_some());
        }
        let mut b = Vec::new();
        inst.expand_with(1, |id| (id == "ground").then_some(&t), &mut b);
        assert_eq!(a, b);
        // Unknown terrain: flat ground.
        inst.expand_into(1, &mut b);
        assert!(b.iter().all(|i| (i.position[1] + 0.1).abs() < 1e-6));
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn terrain_scatter_min_y_skips_the_bowl() {
        let t = Terrain {
            height: 0.0,
            bowl: Some(crate::TerrainBowl {
                center: [0.0, 0.0],
                radius: 8.0,
                depth: 4.0,
                falloff: 2.0,
            }),
            ..Terrain::default()
        };
        let inst: Instances = serde_json::from_str(
            r#"{"on_terrain":{"terrain":"ground","count":80,"min_y":-0.5,"area":[30,30]}}"#,
        )
        .unwrap();
        let mut a = Vec::new();
        inst.expand_with(3, |id| (id == "ground").then_some(&t), &mut a);
        assert!(!a.is_empty());
        for i in &a {
            assert!(i.position[1] >= -0.5 - 1e-5, "{}", i.position[1]);
        }
    }

    #[test]
    fn scatter_is_deterministic_and_bounded() {
        let s: Instances =
            serde_json::from_str(r#"{"scatter":{"count":200,"radius":5,"scale_jitter":0.3}}"#)
                .unwrap();
        let (mut a, mut b, mut c) = (Vec::new(), Vec::new(), Vec::new());
        s.expand_into(42, &mut a);
        s.expand_into(42, &mut b);
        s.expand_into(7, &mut c);
        assert_eq!(a, b);
        assert_ne!(a, c);
        for i in &a {
            let r = i.position.iter().map(|v| v * v).sum::<f32>().sqrt();
            assert!(r <= 5.0 + 1e-4);
            assert!(i.scale[0] >= 0.7 - 1e-6 && i.scale[0] <= 1.3 + 1e-6);
        }
    }

    #[test]
    fn stats_batch_shared_geometry_and_material() {
        let scene = Scene::from_json(
            r#"{"nodes":{
                "a":{"mesh":{"geometry":{"box":{}},"material":"preset:chrome"}},
                "b":{"mesh":{"geometry":{"box":{}},"material":"preset:chrome"}},
                "field":{"mesh":{"geometry":{"sphere":{}},"instances":{"grid":{"count":[10,10,10]}}}},
                "title":{"text":{"content":"Hi"}},
                "fx":{"particles":{"count":1000}}
            }}"#,
        )
        .unwrap();
        let s = scene.stats();
        assert_eq!(s.meshes, 3);
        assert_eq!(s.mesh_instances, 1002);
        assert_eq!(s.particles, 1000);
        assert_eq!(s.estimated_draw_calls, 4);
    }
}
