//! Built-in surface finishes: a material's `finish` expands into tiling
//! colour, normal and roughness maps generated from a seed (no image
//! files), mapped in world metres so neighbouring walls line up and a
//! bigger box shows more bricks, not bigger ones.
//!
//! The textures are named `finish_<kind>_<hash>_<channel>` and their `src`
//! is `finish:<channel>:<the finish as JSON>`; the native renderer
//! generates them like the CSS gradients. Film builds.

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::pattern::{fbm, hash, smoothstep, tile};
use crate::{Color, Scene, Texture, TextureMap, Water};

/// A ready-made surface for set dressing. Every option has a default:
/// `{"brick": {}}` is a good brick wall.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Finish {
    /// Running-bond brick courses with recessed mortar.
    Brick(FinishOptions),
    /// Rendered plaster with trowel bumps, sandy grit, pits and faint
    /// stains.
    Stucco(FinishOptions),
    /// Irregular flagstones or setts with dark joints.
    Stone(FinishOptions),
    /// Wooden boards with grain, gaps and staggered butt joints.
    Planks(FinishOptions),
    /// Ridged tree bark running along the surface's V.
    Bark(FinishOptions),
    /// Road tarmac with aggregate grains and hairline cracks; `puddles`
    /// adds smooth dark patches that break up reflections.
    Asphalt(FinishOptions),
    /// Soft drifted snow with cool shadows in the hollows.
    Snow(FinishOptions),
    /// Short turf: fine blades over tufts of varied shade, with dry
    /// patches.
    Grass(FinishOptions),
    /// Open water: sets the material's `water` waves and deep colour.
    Water(FinishOptions),
}

/// Options shared by every finish.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct FinishOptions {
    /// Main colour: bricks, plaster, stones, boards, bark, tar, snow,
    /// blades or deep water. Default per finish.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    /// Second colour: mortar, stains, joints, grain, cracks, aggregate,
    /// shadowed snow or dry grass. Default per finish.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub accent: Option<Color>,
    /// World metres one tile of the pattern covers (default per finish:
    /// brick 1.2, stucco 2, stone 1.6, planks 2.4, asphalt 4, snow 3,
    /// grass 2).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.05, max = 100.0))]
    pub scale: Option<f32>,
    /// Map with the geometry's own UVs, tiling this many times across U
    /// and V, instead of by world position. Use it on curved shapes
    /// (trunks, rocks) and moving props. Bark defaults to `[3, 2]`.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub repeat: Option<[f32; 2]>,
    /// Relief strength, 0 (flat) to 2 (default 1).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 2.0))]
    pub bump: Option<f32>,
    /// Share of the surface under standing water, 0 to 1 (asphalt and
    /// stone): smooth, dark patches that reflect in broken pieces once
    /// the material is wet (rain `wet`), and faint damp patches while
    /// it is dry.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub puddles: Option<f32>,
    /// Variation seed: same seed, same pattern.
    #[serde(skip_serializing_if = "is_zero")]
    pub seed: u32,
}

fn is_zero(v: &u32) -> bool {
    *v == 0
}

/// One of the generated maps.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    Albedo,
    Normal,
    Rough,
}

impl Channel {
    pub const ALL: [Channel; 3] = [Channel::Albedo, Channel::Normal, Channel::Rough];

    fn name(self) -> &'static str {
        match self {
            Channel::Albedo => "albedo",
            Channel::Normal => "normal",
            Channel::Rough => "rough",
        }
    }
}

/// The three maps of a finish, RGBA8, `size` x `size`: sRGB colour, a
/// tangent-space normal map (green up) and roughness in green.
pub struct FinishMaps {
    pub size: u32,
    pub albedo: Vec<u8>,
    pub normal: Vec<u8>,
    pub rough: Vec<u8>,
}

impl FinishMaps {
    pub fn channel(&self, c: Channel) -> &[u8] {
        match c {
            Channel::Albedo => &self.albedo,
            Channel::Normal => &self.normal,
            Channel::Rough => &self.rough,
        }
    }
}

/// Edge of the generated maps in pixels.
pub const MAP_SIZE: u32 = 512;

struct Look {
    color: Color,
    accent: Color,
    scale: f32,
    /// Height-to-normal strength at bump 1.
    relief: f32,
}

impl Finish {
    pub fn options(&self) -> &FinishOptions {
        match self {
            Finish::Brick(o)
            | Finish::Stucco(o)
            | Finish::Stone(o)
            | Finish::Planks(o)
            | Finish::Bark(o)
            | Finish::Asphalt(o)
            | Finish::Snow(o)
            | Finish::Grass(o)
            | Finish::Water(o) => o,
        }
    }

    pub fn name(&self) -> &'static str {
        match self {
            Finish::Brick(_) => "brick",
            Finish::Stucco(_) => "stucco",
            Finish::Stone(_) => "stone",
            Finish::Planks(_) => "planks",
            Finish::Bark(_) => "bark",
            Finish::Asphalt(_) => "asphalt",
            Finish::Snow(_) => "snow",
            Finish::Grass(_) => "grass",
            Finish::Water(_) => "water",
        }
    }

    fn look(&self) -> Look {
        let (color, accent, scale, relief) = match self {
            Finish::Brick(_) => ("#8e4b38", "#b9ad9c", 1.2, 5.0),
            Finish::Stucco(_) => ("#cdbfa8", "#8f8472", 2.0, 4.0),
            Finish::Stone(_) => ("#8a8680", "#3b3936", 1.6, 4.0),
            Finish::Planks(_) => ("#8a5f3c", "#3e2a1a", 2.4, 3.0),
            Finish::Bark(_) => ("#5a4636", "#241a13", 1.0, 6.0),
            Finish::Asphalt(_) => ("#2f2f31", "#75726d", 4.0, 1.5),
            Finish::Snow(_) => ("#f3f5f8", "#b8c7dc", 3.0, 1.5),
            Finish::Grass(_) => ("#4f7a32", "#a59a52", 2.0, 2.5),
            Finish::Water(_) => ("#14303a", "#2f6070", 3.0, 0.0),
        };
        let o = self.options();
        let hex = |s: &str| Color::from_hex(s).unwrap_or(Color::WHITE);
        Look {
            color: o.color.unwrap_or_else(|| hex(color)),
            accent: o.accent.unwrap_or_else(|| hex(accent)),
            scale: o.scale.filter(|s| *s > 0.0).unwrap_or(scale),
            relief,
        }
    }

    /// World metres per tile, or `None` when mapped with the geometry's UVs.
    pub fn world_scale(&self) -> Option<f32> {
        if self.uv_repeat().is_some() {
            None
        } else {
            Some(self.look().scale)
        }
    }

    fn uv_repeat(&self) -> Option<[f32; 2]> {
        match (self, self.options().repeat) {
            (_, Some(r)) => Some(r),
            (Finish::Bark(_), None) => Some([3.0, 2.0]),
            _ => None,
        }
    }

    /// How wet the maps of a material this wet are drawn, in percent:
    /// only puddles change with it, between 10% (dry) and 60% (standing
    /// water), in steps of 5 so near-equal wetness shares maps.
    fn wet_pct(&self, wet: f32) -> u32 {
        let puddles = self.options().puddles.unwrap_or(0.0) > 0.0
            && matches!(self, Finish::Asphalt(_) | Finish::Stone(_));
        if !puddles || wet <= 0.1 {
            return 0;
        }
        ((wet.min(0.6) * 20.0).round() * 5.0) as u32
    }

    /// The `src` of one generated map for a material `wet` (0 to 1) wet.
    pub fn src(&self, c: Channel, wet: f32) -> String {
        let json = serde_json::to_string(self).unwrap_or_default();
        match self.wet_pct(wet) {
            0 => format!("finish:{}:{json}", c.name()),
            pct => format!("finish:{}:wet{pct}:{json}", c.name()),
        }
    }

    /// Scene texture name of one map (shared by identical finishes).
    pub fn texture_name(&self, c: Channel, wet: f32) -> String {
        let json = serde_json::to_string(self).unwrap_or_default();
        let mut h: u32 = 0x811c_9dc5;
        for b in json.bytes() {
            h = (h ^ b as u32).wrapping_mul(0x0100_0193);
        }
        let wet = match self.wet_pct(wet) {
            0 => String::new(),
            pct => format!("_wet{pct}"),
        };
        format!("finish_{}_{h:08x}{wet}_{}", self.name(), c.name())
    }

    /// `None` when `src` is not a finish map; `Some(Err)` explains a bad
    /// one. Returns the finish, the map and how wet it is drawn (0 to 1).
    pub fn parse_src(src: &str) -> Option<Result<(Finish, Channel, f32), String>> {
        let rest = src.trim().strip_prefix("finish:")?;
        let (c, mut json) = rest.split_once(':')?;
        let c = match c {
            "albedo" => Channel::Albedo,
            "normal" => Channel::Normal,
            "rough" => Channel::Rough,
            other => return Some(Err(format!("unknown finish map `{other}`"))),
        };
        let mut wet = 0.0;
        if let Some((pct, rest)) = json.strip_prefix("wet").and_then(|r| r.split_once(':')) {
            match pct.parse::<u32>() {
                Ok(p) if p <= 100 => wet = p as f32 / 100.0,
                _ => return Some(Err(format!("bad finish wetness `wet{pct}`"))),
            }
            json = rest;
        }
        Some(
            serde_json::from_str::<Finish>(json)
                .map(|f| (f, c, wet))
                .map_err(|e| format!("bad finish: {e}")),
        )
    }

    /// Generate the maps for a material `wet` (0 to 1) wet; `None` for
    /// water, which needs none.
    pub fn maps(&self, size: u32, wet: f32) -> Option<FinishMaps> {
        if matches!(self, Finish::Water(_)) {
            return None;
        }
        let n = size.max(8) as usize;
        let look = self.look();
        let seed = self.options().seed.wrapping_mul(7919);
        let mut height = vec![0.0f32; n * n];
        let mut color = vec![[0.0f32; 3]; n * n];
        let mut rough = vec![0.0f32; n * n];
        for y in 0..n {
            for x in 0..n {
                let (u, v) = ((x as f32 + 0.5) / n as f32, (y as f32 + 0.5) / n as f32);
                let s = self.sample(&look, u, v, seed);
                let i = y * n + x;
                height[i] = s.height;
                color[i] = s.color;
                rough[i] = s.rough;
            }
        }
        if let Some(p) = self.options().puddles.filter(|p| *p > 0.0) {
            if matches!(self, Finish::Asphalt(_) | Finish::Stone(_)) {
                let wet = self.wet_pct(wet) as f32 / 100.0;
                flood(
                    n,
                    p.min(1.0),
                    wet,
                    seed,
                    &mut height,
                    &mut color,
                    &mut rough,
                );
            }
        }
        let strength = look.relief * self.options().bump.unwrap_or(1.0).clamp(0.0, 2.0);
        let mut maps = FinishMaps {
            size: n as u32,
            albedo: Vec::with_capacity(n * n * 4),
            normal: Vec::with_capacity(n * n * 4),
            rough: Vec::with_capacity(n * n * 4),
        };
        let byte = |v: f32| (v.clamp(0.0, 1.0) * 255.0).round() as u8;
        for y in 0..n {
            for x in 0..n {
                let i = y * n + x;
                let h = |dx: isize, dy: isize| {
                    let xx = (x as isize + dx).rem_euclid(n as isize) as usize;
                    let yy = (y as isize + dy).rem_euclid(n as isize) as usize;
                    height[yy * n + xx]
                };
                let dx = (h(1, 0) - h(-1, 0)) * 0.5 * strength;
                let dy = (h(0, 1) - h(0, -1)) * 0.5 * strength;
                let len = (dx * dx + dy * dy + 1.0).sqrt();
                let c = color[i];
                maps.albedo
                    .extend_from_slice(&[byte(c[0]), byte(c[1]), byte(c[2]), 255]);
                maps.normal.extend_from_slice(&[
                    byte(-dx / len * 0.5 + 0.5),
                    byte(dy / len * 0.5 + 0.5),
                    byte(1.0 / len * 0.5 + 0.5),
                    255,
                ]);
                maps.rough.extend_from_slice(&[255, byte(rough[i]), 0, 255]);
            }
        }
        Some(maps)
    }

    fn sample(&self, look: &Look, u: f32, v: f32, seed: u32) -> Sample {
        let (c, a) = (look.color, look.accent);
        match self {
            Finish::Brick(_) => {
                let (across, courses) = (4.0, 12.0);
                let row = (v * courses).floor().rem_euclid(courses);
                let shift = if (row as i32) % 2 == 1 { 0.5 } else { 0.0 };
                let bu = u * across + shift;
                let (col, fu, fv) = (bu.floor(), bu.fract(), (v * courses).fract());
                let edge = (fu.min(1.0 - fu) / across).min(fv.min(1.0 - fv) / courses);
                let brick = smoothstep(0.003, 0.007, edge);
                let col = (col as i32).rem_euclid(across as i32);
                let id = hash(col, row as i32, seed);
                let speck = fbm(u, v, 24, 24, 4, seed + 11);
                let burnt = smoothstep(0.82, 0.95, hash(row as i32, col, seed + 3));
                let tone = 0.82 + 0.3 * id - 0.35 * burnt + 0.18 * (speck - 0.5);
                let face = scale(c, tone);
                let mortar = scale(a, 0.9 + 0.2 * speck);
                Sample {
                    height: brick * (0.75 + 0.25 * speck),
                    color: mix(mortar, face, brick),
                    rough: 0.95 - 0.12 * brick,
                }
            }
            Finish::Stucco(_) => {
                let bumps = fbm(u, v, 10, 10, 5, seed);
                let fine = fbm(u, v, 48, 48, 3, seed + 5);
                let grit = fbm(u, v, 160, 160, 2, seed + 7);
                let (gx, gy) = ((u * 192.0) as i32, (v * 192.0) as i32);
                let pit = smoothstep(0.985, 0.998, hash(gx % 192, gy % 192, seed + 8));
                let stain = smoothstep(0.55, 0.75, fbm(u, v, 3, 3, 4, seed + 9));
                let h = 0.5 * bumps + 0.3 * fine + 0.2 * grit - 0.15 * pit;
                Sample {
                    height: h,
                    color: mix(scale(c, 0.82 + 0.32 * h - 0.06 * pit), a, 0.35 * stain),
                    rough: 0.92,
                }
            }
            Finish::Stone(_) => {
                let (d1, d2, id) = cells(u, v, 5, seed);
                let joint = smoothstep(0.03, 0.1, d2 - d1);
                let grain = fbm(u, v, 32, 32, 4, seed + 4);
                let dome = (1.0 - d1).clamp(0.0, 1.0);
                let tone = 0.8 + 0.35 * id + 0.15 * (grain - 0.5);
                Sample {
                    height: joint * (0.6 + 0.25 * dome + 0.15 * grain),
                    color: mix(a, scale(c, tone), joint),
                    rough: 0.95 - 0.2 * joint,
                }
            }
            Finish::Planks(_) => {
                let boards = 12.0;
                let row = (v * boards).floor().rem_euclid(boards);
                let fv = (v * boards).fract();
                let off = hash(row as i32, 0, seed);
                let pu = u * 2.0 + off;
                let fu = pu.fract();
                let id = hash(row as i32, pu.floor().rem_euclid(2.0) as i32, seed + 1);
                let gap = smoothstep(0.002, 0.005, fv.min(1.0 - fv) / boards)
                    * smoothstep(0.002, 0.004, fu.min(1.0 - fu) / 2.0);
                let streak = fbm(u, v, 4, 192, 3, seed + 2 + row as u32);
                let rings = (streak * 9.0).fract();
                let grain = smoothstep(0.0, 0.5, rings) * smoothstep(1.0, 0.6, rings);
                let tone = 0.8 + 0.35 * id;
                Sample {
                    height: gap * (0.85 + 0.15 * grain),
                    color: mix(a, mix(scale(c, tone * 0.82), scale(c, tone), grain), gap),
                    rough: 0.8 - 0.1 * grain,
                }
            }
            Finish::Bark(_) => {
                let ridge = fbm(u, v, 18, 3, 4, seed);
                let r = 1.0 - (2.0 * ridge - 1.0).abs();
                let crack = smoothstep(0.55, 0.85, r);
                let moss = smoothstep(0.6, 0.8, fbm(u, v, 4, 4, 3, seed + 6));
                let h = crack.powf(1.4);
                let bark = mix(a, c, h);
                Sample {
                    height: h,
                    color: mix(bark, [0.29, 0.36, 0.2], 0.25 * moss),
                    rough: 0.95,
                }
            }
            Finish::Asphalt(_) => {
                let wear = fbm(u, v, 6, 6, 4, seed);
                let fine = fbm(u, v, 96, 96, 2, seed + 1);
                let (gx, gy) = ((u * 384.0) as i32, (v * 384.0) as i32);
                let stone = smoothstep(0.86, 0.97, hash(gx % 384, gy % 384, seed + 2));
                let line = (fbm(u, v, 5, 5, 4, seed + 3) - 0.5).abs();
                let crack = 1.0 - smoothstep(0.002, 0.006, line);
                let tar = scale(c, 0.85 + 0.3 * wear);
                Sample {
                    height: 0.5 * fine + 0.12 * stone - 0.25 * crack,
                    color: scale(mix(tar, a, 0.35 * stone), 1.0 - 0.45 * crack),
                    rough: 0.9 - 0.15 * stone,
                }
            }
            Finish::Snow(_) => {
                let drift = fbm(u, v, 4, 4, 5, seed);
                let fine = fbm(u, v, 40, 40, 3, seed + 1);
                let h = 0.8 * drift + 0.2 * fine;
                Sample {
                    height: h,
                    color: mix(a, c, smoothstep(0.3, 0.7, h)),
                    rough: 0.7,
                }
            }
            Finish::Grass(_) => {
                // Fine blades over uneven tufts, each with its own shade,
                // rising toward its middle.
                let (wu, wv) = (fbm(u, v, 6, 6, 2, seed + 5), fbm(u, v, 6, 6, 2, seed + 6));
                let (d1, _, id) = cells(u + 0.04 * (wu - 0.5), v + 0.04 * (wv - 0.5), 20, seed + 4);
                let blades = smoothstep(0.35, 0.75, fbm(u, v, 192, 192, 2, seed));
                let tuft = (1.0 - 1.2 * d1).clamp(0.0, 1.0);
                let clumps = fbm(u, v, 8, 8, 4, seed + 1);
                let dry = smoothstep(0.58, 0.75, fbm(u, v, 3, 3, 4, seed + 2));
                let h = 0.45 * blades + 0.3 * tuft + 0.25 * clumps;
                let green = scale(c, (0.45 + 0.75 * h) * (0.8 + 0.35 * id));
                let tips = mix(green, scale(mix(c, a, 0.45), 1.15), 0.4 * blades * tuft);
                Sample {
                    height: h,
                    color: mix(tips, scale(a, 0.7 + 0.4 * blades), 0.7 * dry),
                    rough: 0.92,
                }
            }
            Finish::Water(_) => Sample {
                height: 0.0,
                color: [c.r, c.g, c.b],
                rough: 0.05,
            },
        }
    }
}

struct Sample {
    height: f32,
    color: [f32; 3],
    rough: f32,
}

fn scale(c: impl Into<Rgb>, k: f32) -> [f32; 3] {
    c.into().0.map(|v| v * k)
}

fn mix(a: impl Into<Rgb>, b: impl Into<Rgb>, t: f32) -> [f32; 3] {
    let (a, b) = (a.into().0, b.into().0);
    std::array::from_fn(|i| a[i] + (b[i] - a[i]) * t)
}

struct Rgb([f32; 3]);

impl From<[f32; 3]> for Rgb {
    fn from(v: [f32; 3]) -> Self {
        Rgb(v)
    }
}

impl From<Color> for Rgb {
    fn from(c: Color) -> Self {
        Rgb([c.r, c.g, c.b])
    }
}

/// Tiling cell noise over `g` x `g` jittered points: distance to the
/// nearest and second nearest point (in cells) and the nearest cell's
/// random value.
fn cells(u: f32, v: f32, g: i32, seed: u32) -> (f32, f32, f32) {
    let (x, y) = (u * g as f32, v * g as f32);
    let (cx, cy) = (x.floor() as i32, y.floor() as i32);
    let (mut d1, mut d2, mut id) = (f32::MAX, f32::MAX, 0.0);
    for j in -1..=1 {
        for i in -1..=1 {
            let (px, py) = (cx + i, cy + j);
            let (wx, wy) = (px.rem_euclid(g), py.rem_euclid(g));
            let fx = px as f32 + 0.15 + 0.7 * hash(wx, wy, seed);
            let fy = py as f32 + 0.15 + 0.7 * hash(wx, wy, seed + 1);
            let d = ((fx - x).powi(2) + (fy - y).powi(2)).sqrt();
            if d < d1 {
                d2 = d1;
                d1 = d;
                id = hash(wx, wy, seed + 2);
            } else if d < d2 {
                d2 = d;
            }
        }
    }
    (d1, d2, id)
}

/// Water over the lowest-lying `share` of a low-frequency field. Wet, it
/// stands in flat, darker, near-mirror patches with soft shores; dry, the
/// hollows are only a little darker, keeping their grain and roughness,
/// so a dry road shows damp stains rather than smooth blotches.
fn flood(
    n: usize,
    share: f32,
    wet: f32,
    seed: u32,
    height: &mut [f32],
    color: &mut [[f32; 3]],
    rough: &mut [f32],
) {
    let field: Vec<f32> = (0..n * n)
        .map(|i| {
            let (u, v) = (
                ((i % n) as f32 + 0.5) / n as f32,
                ((i / n) as f32 + 0.5) / n as f32,
            );
            fbm(u, v, 3, 3, 3, seed + 21) + 0.015 * tile(u * 24.0, v * 24.0, 24, 24, seed + 22)
        })
        .collect();
    let mut sorted = field.clone();
    sorted.sort_by(f32::total_cmp);
    let level = sorted[((share * (n * n - 1) as f32) as usize).min(n * n - 1)];
    let mean = height.iter().sum::<f32>() / height.len() as f32;
    let surface = mean - 0.05;
    // Water levels the hollows before it shines: a glossy patch that still
    // has its grain sparkles.
    let level_off = smoothstep(0.1, 0.4, wet);
    let standing = smoothstep(0.25, 0.6, wet);
    let dark = 0.06 + 0.39 * standing;
    let gloss = 1.0 + (0.04 - 1.0) * standing;
    let shore = 0.02 + 0.08 * (1.0 - standing);
    for i in 0..n * n {
        let w = smoothstep(level + shore, level - 0.01, field[i]);
        if w <= 0.0 {
            continue;
        }
        height[i] += (surface - height[i]) * w * level_off;
        color[i] = color[i].map(|c| c * (1.0 - dark * w));
        rough[i] += (gloss.min(rough[i]) - rough[i]) * w;
    }
}

/// Expand every material `finish` into generated maps for the map slots
/// it leaves empty (maps set by hand win). Identical finishes share their
/// textures; a name an authored texture holds gets a `_2`... suffix.
/// Idempotent.
pub fn expand(scene: &mut Scene) {
    let Scene {
        materials,
        textures,
        ..
    } = scene;
    for (name, m) in materials.iter_mut() {
        let Some(f) = m.finish.clone() else { continue };
        let wet = crate::film::wet_amount(name).max(m.wet.unwrap_or(0.0));
        if let Finish::Water(_) = f {
            let look = f.look();
            m.water.get_or_insert_with(|| Water {
                scale: look.scale,
                ..Water::default()
            });
            m.color.get_or_insert(look.color);
            continue;
        }
        for (slot, c) in [
            (&mut m.map, Channel::Albedo),
            (&mut m.normal_map, Channel::Normal),
            (&mut m.metallic_roughness_map, Channel::Rough),
        ] {
            if slot.is_none() {
                let texture = crate::staging::place(
                    textures,
                    &f.texture_name(c, wet),
                    Texture {
                        src: f.src(c, wet),
                        size: None,
                    },
                );
                *slot = Some(TextureMap {
                    texture,
                    repeat: f.uv_repeat().unwrap_or([1.0, 1.0]),
                    offset: [0.0, 0.0],
                    rotation: 0.0,
                    flipbook: None,
                });
            }
        }
        m.color.get_or_insert(Color::WHITE);
        m.roughness.get_or_insert(1.0);
        m.metalness.get_or_insert(0.0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn finish(json: &str) -> Finish {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn every_finish_generates_tiling_maps() {
        for k in [
            "brick", "stucco", "stone", "planks", "bark", "asphalt", "snow", "grass",
        ] {
            let f = finish(&format!("{{\"{k}\": {{}}}}"));
            let m = f.maps(64, 0.0).unwrap();
            assert_eq!(m.albedo.len(), 64 * 64 * 4, "{k}");
            assert!(
                m.normal.chunks(4).all(|p| p[2] > 128),
                "{k} normals face out"
            );
            let look = f.look();
            for (u, v) in [(0.013, 0.31), (0.47, 0.902), (0.731, 0.077)] {
                let a = f.sample(&look, u, v, 5);
                let b = f.sample(&look, u + 1.0, v + 1.0, 5);
                assert!(
                    (a.height - b.height).abs() < 1e-3,
                    "{k} tiles at ({u}, {v})"
                );
                assert!(
                    (a.color[0] - b.color[0]).abs() < 1e-3,
                    "{k} tiles at ({u}, {v})"
                );
            }
        }
        assert!(finish(r#"{"water": {}}"#).maps(64, 0.0).is_none());
    }

    #[test]
    fn same_seed_same_pixels_and_seed_changes_them() {
        let a = finish(r#"{"stone": {"seed": 3}}"#).maps(32, 0.0).unwrap();
        let b = finish(r#"{"stone": {"seed": 3}}"#).maps(32, 0.0).unwrap();
        let c = finish(r#"{"stone": {"seed": 4}}"#).maps(32, 0.0).unwrap();
        assert_eq!(a.albedo, b.albedo);
        assert_ne!(a.albedo, c.albedo);
    }

    #[test]
    fn puddles_cover_about_the_share_asked_for() {
        let f = finish(r#"{"asphalt": {"puddles": 0.3}}"#);
        let m = f.maps(128, 0.8).unwrap();
        let wet = m.rough.chunks(4).filter(|p| p[1] < 40).count() as f32 / (128.0 * 128.0);
        assert!((0.2..0.4).contains(&wet), "{wet}");
        let none = finish(r#"{"asphalt": {}}"#).maps(128, 0.8).unwrap();
        assert!(none.rough.chunks(4).all(|p| p[1] > 100));
    }

    #[test]
    fn dry_puddles_are_only_damp() {
        let f = finish(r#"{"asphalt": {"puddles": 0.3}}"#);
        let plain = finish(r#"{"asphalt": {}}"#).maps(128, 0.0).unwrap();
        let dry = f.maps(128, 0.0).unwrap();
        let wet = f.maps(128, 0.8).unwrap();
        assert!(
            dry.rough.chunks(4).all(|p| p[1] >= 170),
            "no mirror patches"
        );
        let darkest = |m: &FinishMaps| {
            m.albedo
                .chunks(4)
                .zip(plain.albedo.chunks(4))
                .map(|(a, b)| b[1] as f32 / a[1].max(1) as f32)
                .fold(0.0f32, f32::max)
        };
        assert!(darkest(&dry) < 1.2, "dry {}", darkest(&dry));
        assert!(darkest(&wet) > 1.6, "wet {}", darkest(&wet));
        let pools: Vec<usize> = (0..128 * 128)
            .filter(|i| wet.rough[i * 4 + 1] < 40)
            .collect();
        let tilt = |m: &FinishMaps| {
            let t = |v: u8| (v as f32 - 127.5).abs();
            pools
                .iter()
                .map(|i| t(m.normal[i * 4]) + t(m.normal[i * 4 + 1]))
                .sum::<f32>()
        };
        assert!(
            tilt(&wet) * 2.0 < tilt(&dry),
            "{} {}",
            tilt(&wet),
            tilt(&dry)
        );
        assert_eq!(
            f.texture_name(Channel::Rough, 0.0),
            f.texture_name(Channel::Rough, 0.04)
        );
        assert_ne!(
            f.texture_name(Channel::Rough, 0.0),
            f.texture_name(Channel::Rough, 0.8)
        );
        let plain = finish(r#"{"brick": {}}"#);
        assert_eq!(
            plain.src(Channel::Albedo, 0.8),
            plain.src(Channel::Albedo, 0.0)
        );
    }

    #[test]
    fn src_round_trips() {
        let f = finish(r##"{"brick": {"color": "#aa5533", "seed": 2}}"##);
        let src = f.src(Channel::Normal, 0.0);
        assert_eq!(
            Finish::parse_src(&src).unwrap().unwrap(),
            (f, Channel::Normal, 0.0)
        );
        let f = finish(r#"{"asphalt": {"puddles": 0.25}}"#);
        let src = f.src(Channel::Rough, 0.6);
        assert!(src.starts_with("finish:rough:wet60:{"), "{src}");
        assert_eq!(f.src(Channel::Rough, 0.9), src);
        assert_eq!(
            Finish::parse_src(&src).unwrap().unwrap(),
            (f, Channel::Rough, 0.6)
        );
        assert!(Finish::parse_src("finish:rough:wet300:{\"asphalt\":{}}")
            .unwrap()
            .is_err());
        assert!(Finish::parse_src("paper(0.2)").is_none());
        assert!(Finish::parse_src("finish:albedo:{\"tiles\":{}}")
            .unwrap()
            .is_err());
    }

    #[test]
    fn expand_is_idempotent_and_shares_textures() {
        let mut s: Scene = serde_json::from_str(
            r#"{"materials": {"a": {"finish": {"brick": {}}}, "b": {"finish": {"brick": {}}},
                "w": {"finish": {"water": {}}}}}"#,
        )
        .unwrap();
        expand(&mut s);
        let once = s.clone();
        expand(&mut s);
        assert_eq!(s, once);
        assert_eq!(s.textures.len(), 3);
        assert!(s.materials["w"].water.is_some());
        assert_eq!(s.materials["a"].map, s.materials["b"].map);
    }
}
