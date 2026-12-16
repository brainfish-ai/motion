//! PBR materials with beautiful-by-default presets.

use std::collections::BTreeMap;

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
    /// Roughness of the clearcoat layer, 0..1 (default 0.05, a mirror-like
    /// lacquer; glTF `clearcoatRoughnessFactor`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub clearcoat_roughness: Option<f32>,
    /// Soft sheen on top, 0..1: the bright rim that velvet, felt, suede and
    /// peach fuzz catch at grazing angles (glTF `KHR_materials_sheen`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub sheen: Option<f32>,
    /// Colour of the sheen (default white).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sheen_color: Option<Color>,
    /// How far the sheen spreads from the rim, 0..1 (default 0.5).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub sheen_roughness: Option<f32>,
    /// Strength of a non-metal's reflections, 0..1 (glTF
    /// `KHR_materials_specular`). Default 0.5: 2% head-on (F0 0.02, the low
    /// end of real dielectrics, like water), so dark floors grey less at
    /// grazing angles. Material presets and imported glTF materials use 1
    /// (F0 0.04, IOR 1.5). 1 for glossy plastic and lacquer, 0.1 to 0.2 for
    /// an ink-black floor, 0 for chalk and dust. Metals ignore it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub specular: Option<f32>,
    /// Tint of a non-metal's reflections head-on (default white; glTF
    /// `specularColorFactor`). Grazing reflections stay white.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub specular_color: Option<Color>,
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
    /// Detailed cel/toon controls: explicit diffuse thresholds or tone ramp,
    /// hard specular cutoff, and rim lighting (opt-in `print` feature).
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cel: Option<Cel>,
    /// Hidden-line wireframe / engineering blueprint shading (opt-in `print` feature).
    #[cfg(feature = "print")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hidden_line: Option<HiddenLine>,
    /// Multi-layer shell / silhouette fin fur with procedural strand tapering,
    /// root-to-tip gradient, backlit rim sheen and wind sway (opt-in `fur` feature).
    #[cfg(feature = "fur")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fur: Option<FurMaterial>,
    /// Draw a solid silhouette outline around meshes using this material.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub outline: Option<Outline>,
    /// Procedural surface detail: noise-driven colour, roughness and bump
    /// (gravel, rock, rust, stucco). Solid 3D noise, so no UVs or seams.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub surface: Option<Surface>,
    /// Image multiplied into `color` (sRGB; its alpha multiplies opacity).
    /// Mapped with the geometry's UVs.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub map: Option<TextureMap>,
    /// Image multiplied into `emissive` (signs, screens, lit windows).
    /// Set `emissive` (white is fine) for it to glow.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive_map: Option<TextureMap>,
    /// Baked ambient occlusion (red channel; white = open, black = fully
    /// occluded), read with the geometry's second UV set (glTF
    /// `TEXCOORD_1`, falling back to the first). Dims only indirect light
    /// (environment and ambient), like glTF `occlusionTexture`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub occlusion_map: Option<TextureMap>,
    /// Tangent-space normal map (glTF `normalTexture`, OpenGL/+Y green like
    /// Blender and glTF): bumps, grooves and fabric weave lit per pixel
    /// without extra geometry. Read as linear data with the first UV set;
    /// tangents come from the model's `TANGENT`, or are derived per pixel
    /// from the UVs. Not used on `water`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal_map: Option<TextureMap>,
    /// Strength of `normal_map` (glTF `normalTexture.scale`): scales the
    /// map's X and Y. 1 = as baked, 0 = flat. Default 1.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 10.0))]
    pub normal_scale: Option<f32>,
    /// Packed metal/rough map (glTF `metallicRoughnessTexture`): green
    /// multiplies `roughness`, blue multiplies `metalness` (read as linear
    /// data). Set `metalness` to 1 for the blue channel to show metal. Not
    /// used on `water`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metallic_roughness_map: Option<TextureMap>,
    /// Greyscale transparency mask, separate from the colour image: its red
    /// channel multiplies opacity (white opaque, black see-through), with
    /// its own repeat, offset and flipbook. With `alpha_cutoff` it cuts
    /// holes (leaves, lace, chain-link); without, it blends (soft smoke,
    /// vignettes, fading decals).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alpha_map: Option<TextureMap>,
    /// Cut-out transparency, like glTF `alphaMode: MASK`: pixels whose
    /// alpha (`map` alpha times `opacity`) is below this are dropped and
    /// the rest draw fully opaque. Cut-outs write depth, need no sorting
    /// and cast shadows with their holes (leaves, wires, fences, signs).
    /// Without it, a `map` with alpha blends (glTF `BLEND`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub alpha_cutoff: Option<f32>,
    /// Draw the back of each triangle too (glTF `doubleSided`), for
    /// single-sheet geometry such as leaf cards, flags and signs. Opaque
    /// surfaces otherwise skip back faces; see-through ones always draw
    /// both sides.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub double_sided: Option<bool>,
    /// Water: moving waves and a mirror reflection of the scene above it.
    /// Put it on a flat, horizontal plane (one water level per scene);
    /// `color` is the deep water colour.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub water: Option<Water>,
    /// How the surface combines with what is behind it: `normal` (default)
    /// or `add` (light: glows, flames, shafts and sparks brighten what they
    /// cover and never darken it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub blend: Option<Blend>,
    /// Soft glow for emissive materials: a rim of the emissive colour
    /// toward the silhouette, optionally pulsing on a beat (see `Glow`).
    /// Needs `emissive`. Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub glow: Option<crate::Glow>,
    /// A built-in surface (`{"brick": {}}`, stucco, stone, planks, bark,
    /// asphalt, snow, grass, water): generated colour, normal and
    /// roughness maps tiled in world metres (maps set here win over the
    /// generated ones). Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub finish: Option<crate::Finish>,
    /// Rain-wet, 0 to 1: surfaces facing up darken, turn glossy and lose
    /// their bumps as water fills them; walls and undersides stay dry.
    /// Film builds.
    #[cfg(feature = "film")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub wet: Option<f32>,
    /// Skin: light scattered under it (softer shadow edges with a red
    /// fringe, light through thin ears), pores and fine lines, oily and
    /// matte areas, wet creased lips, teeth and the mouth's depth, and
    /// expression wrinkles that follow the mesh's blend shapes (see
    /// `SkinMaterial`). Lit, physically based materials; native renders.
    #[cfg(feature = "face")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skin: Option<crate::SkinMaterial>,
    /// An eyeball: a glossy cornea over a recessed iris seen through it
    /// (parallax, light on the far side of the iris), a soft limbal ring
    /// and the upper lid's shade (see `EyeMaterial`). Native renders.
    #[cfg(feature = "face")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub eye: Option<crate::EyeMaterial>,
    /// A wet film with only a sharp reflection, faded at its edges and
    /// casting no shadow: the tear line along the lower lid (see
    /// `TearFilm`). Native renders.
    #[cfg(feature = "face")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub tear: Option<crate::TearFilm>,
    /// Hair fibre shading from melanin, with the primary, transmitted and
    /// secondary highlights and light scattered between fibres (see
    /// `HairMaterial`). For `hair` strand geometry and hair cards; drawn
    /// with soft, sorted-free edges (`alpha_to_coverage`). Native renders.
    #[cfg(feature = "face")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub hair: Option<crate::HairMaterial>,
    /// Soft cut-out edges: like `alpha_cutoff` (which sets where the edge
    /// sits, default 0.5) but feathered across a pixel through MSAA
    /// coverage, or a stable dither without MSAA, so hair cards, lashes and
    /// brows meet the skin without stair steps or dark fringes. Still
    /// depth-written and unsorted. Native renders.
    #[cfg(feature = "face")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alpha_to_coverage: Option<bool>,
    /// Procedural shader node graph that generates material properties
    /// at runtime. Overrides color, roughness, metalness, emissive and
    /// alpha when connected.
    // Kept as JSON (no graph serde visitors in the wasm) and read by
    // `shader_graph_compiler::read_graph` when compiled or validated.
    #[cfg(feature = "shader-graph")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "Option<ShaderGraph>")]
    pub shader_graph: Option<serde_json::Value>,
    /// Raw WGSL hook slots for three.js TSL-style ports (`displace`,
    /// `color`, `normal`, `emissive`, `transmission`, `alpha`). The engine
    /// keeps lighting, shadows, fog and tonemap. Authoring / outdoor /
    /// WebGL bundles only — see `custom_shader` / `@motion-sdk/shader`.
    #[cfg(feature = "shader-graph")]
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(with = "Option<CustomShaderSchema>")]
    pub custom_shader: Option<serde_json::Value>,
}

/// Schema stand-in for `custom_shader` WGSL slots (stored as JSON at runtime).
#[cfg(feature = "shader-graph")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CustomShaderSchema {
    /// Vertex: WGSL that assigns `disp` (`vec3`) in local space before the model matrix.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub displace: Option<String>,
    /// Fragment: WGSL that assigns `base` (`vec3`) after maps / tint.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<String>,
    /// Fragment: WGSL that assigns `n` (`vec3`, world space).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub normal: Option<String>,
    /// Fragment: WGSL that assigns `emissive` (`vec3`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub emissive: Option<String>,
    /// Fragment: WGSL that assigns `sg_t` (`f32`, 0..1) for transmission / thin lighting.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub transmission: Option<String>,
    /// Fragment: WGSL that assigns `opacity` (`f32`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub alpha: Option<String>,
}

/// Blend mode of a material.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Blend {
    #[default]
    Normal,
    Add,
}

/// Waves and reflections for a water (or wet, mirror-like) surface.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Water {
    /// Wave strength: 0 is a still mirror (wet tarmac, a calm pond), 1 is choppy.
    #[schemars(range(min = 0.0, max = 2.0))]
    pub waves: f32,
    /// Wavelength of the biggest waves, in world units.
    #[schemars(range(min = 0.01))]
    pub scale: f32,
    /// How fast the waves move (1 is a gentle swell).
    #[schemars(range(min = 0.0, max = 20.0))]
    pub speed: f32,
    /// Reflection strength (0 to 1).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub reflect: f32,
    /// Vertical anisotropic stretch on planar reflections (0..4), giving wet
    /// asphalt / night rain streets elongated neon light columns.
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 4.0))]
    pub roughness_stretch: f32,
    /// Concentric animated raindrop ripple normals on the wet surface (0..2).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 2.0))]
    pub ripples: f32,
    /// World-space wet puddle mask (0 = uniform wet sheet, 1 = glossy puddles
    /// surrounded by damp coarse tarmac).
    #[cfg(feature = "print")]
    #[serde(skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub puddles: f32,
}

impl Default for Water {
    fn default() -> Self {
        Self {
            waves: 0.35,
            scale: 3.0,
            speed: 1.0,
            reflect: 1.0,
            #[cfg(feature = "print")]
            roughness_stretch: 0.0,
            #[cfg(feature = "print")]
            ripples: 0.0,
            #[cfg(feature = "print")]
            puddles: 0.0,
        }
    }
}

/// An image the scene loads once and materials map by name.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Texture {
    /// PNG or JPEG: a `data:image/...;base64,` URI, an `https://` URL
    /// (browser only; the CLI reads data URIs and files), or a file path
    /// relative to the scene.
    /// Or a CSS-style gradient the renderer generates (no file):
    /// `linear-gradient(90deg, #0a84ff, #ffffff00 80%)`,
    /// `radial-gradient(at 50% 40%, #ffffff, #0a84ff)`.
    pub src: String,
    /// Edge in pixels the renderer stores images at: 1024 (default), 2048
    /// or 4096 (capped by the GPU). Every texture in the scene shares the
    /// largest size asked for, so raise it only for detailed maps seen up
    /// close (a 4096 atlas on an orbitable model); it costs GPU memory.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 256, max = 4096))]
    pub size: Option<u32>,
}

/// Where a texture lands on a surface: `uv' = rotate(uv * repeat) + offset`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct TextureMap {
    /// Name in the scene's `textures`.
    pub texture: String,
    /// Tiles across U and V (images wrap).
    #[serde(default = "one2", skip_serializing_if = "is_one2")]
    pub repeat: [f32; 2],
    /// Shift in UV units, applied after repeat and rotation.
    #[serde(default, skip_serializing_if = "is_zero2")]
    pub offset: [f32; 2],
    /// Rotation in degrees, counter-clockwise around UV (0, 0).
    #[serde(default, skip_serializing_if = "is_zero")]
    pub rotation: f32,
    /// Treat the image as a grid of frames (a sprite sheet or impostor
    /// atlas) and show one at a time. The frame fills the surface's UVs;
    /// `repeat` and `rotation` are ignored, `offset` still shifts it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub flipbook: Option<Flipbook>,
}

/// A texture atlas shown one frame at a time: frames run left to right,
/// then top to bottom.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Flipbook {
    /// Frames across the image.
    #[schemars(range(min = 1, max = 64))]
    pub columns: u32,
    /// Frames down the image.
    #[schemars(range(min = 1, max = 64))]
    pub rows: u32,
    /// Frames in use (default every cell, `columns * rows`), for a sheet
    /// whose last row is not full.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1, max = 4096))]
    pub frames: Option<u32>,
    /// What picks the frame: `time` (default) plays them at `fps` and
    /// loops; `angle` picks by the camera's direction around the object
    /// (frame 0 seen from the front, +z, going counter-clockwise seen from
    /// above, for turntable impostors and 8-way sprites); `index` shows
    /// `frame` (switch it with a patch, e.g. on a click).
    #[serde(default, skip_serializing_if = "is_default_key")]
    pub by: FlipbookKey,
    /// Frames per second for `time` (default 12).
    #[serde(default = "default_fps", skip_serializing_if = "is_default_fps")]
    #[schemars(range(min = 0.0, max = 240.0))]
    pub fps: f32,
    /// The frame shown for `index`, and the first frame for `time`.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0))]
    pub frame: f32,
}

/// What picks a flipbook's frame.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FlipbookKey {
    #[default]
    Time,
    Angle,
    Index,
}

fn default_fps() -> f32 {
    12.0
}
fn is_default_fps(v: &f32) -> bool {
    *v == 12.0
}
fn is_default_key(v: &FlipbookKey) -> bool {
    *v == FlipbookKey::Time
}

impl Flipbook {
    /// Frames in use, clamped to the grid.
    pub fn frame_count(&self) -> u32 {
        let cells = self.columns.clamp(1, 64) * self.rows.clamp(1, 64);
        self.frames.unwrap_or(cells).clamp(1, cells)
    }
}

fn one2() -> [f32; 2] {
    [1.0, 1.0]
}
fn is_one2(v: &[f32; 2]) -> bool {
    *v == [1.0, 1.0]
}
fn is_zero2(v: &[f32; 2]) -> bool {
    *v == [0.0, 0.0]
}
fn is_zero(v: &f32) -> bool {
    *v == 0.0
}

impl TextureMap {
    pub fn new(texture: impl Into<String>) -> Self {
        Self {
            texture: texture.into(),
            repeat: one2(),
            offset: [0.0; 2],
            rotation: 0.0,
            flipbook: None,
        }
    }

    /// The UV transform as two rows of a 2x3 matrix: `u' = r0 . (u, v, 1)`.
    pub fn uv_rows(&self) -> [[f32; 3]; 2] {
        let (s, c) = self.rotation.to_radians().sin_cos();
        let [ru, rv] = self.repeat;
        [
            [c * ru, -s * rv, self.offset[0]],
            [s * ru, c * rv, self.offset[1]],
        ]
    }
}

/// Procedural surface detail on top of a PBR material. `color` is the
/// second colour the pattern mixes in (stones, rust, stains).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Surface {
    pub pattern: SurfacePattern,
    /// Second colour (defaults to a darker, warmer take on the base colour).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    /// Feature size in world units (default per pattern).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.001, max = 1000.0))]
    pub scale: Option<f32>,
    /// How sharply the two colours separate, 0..1.
    #[serde(default = "half")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub contrast: f32,
    /// Bump strength, 0..2.
    #[serde(default = "half")]
    #[schemars(range(min = 0.0, max = 2.0))]
    pub bump: f32,
    /// How much roughness varies with the pattern, 0..1.
    #[serde(default = "rough_var")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub roughness_variation: f32,
    #[serde(default)]
    pub seed: u32,
}

fn half() -> f32 {
    0.5
}
fn rough_var() -> f32 {
    0.3
}

impl Surface {
    pub fn new(pattern: SurfacePattern) -> Self {
        Self {
            pattern,
            color: None,
            scale: None,
            contrast: 0.5,
            bump: 0.5,
            roughness_variation: 0.3,
            seed: 0,
        }
    }

    /// Feature size, falling back to the pattern's default.
    pub fn scale(&self) -> f32 {
        self.scale.unwrap_or(match self.pattern {
            SurfacePattern::Noise => 1.0,
            SurfacePattern::Gravel => 0.12,
            SurfacePattern::Rock => 1.5,
            SurfacePattern::Rust => 0.6,
            SurfacePattern::Stucco => 0.08,
        })
    }

    /// Second colour, falling back to a darker, warmer version of `base`.
    pub fn second_color(&self, base: Color) -> Color {
        self.color.unwrap_or(match self.pattern {
            SurfacePattern::Rust => Color::from_rgb8(0x8a, 0x3b, 0x1c),
            _ => Color::rgb(base.r * 0.55, base.g * 0.5, base.b * 0.45),
        })
    }
}

/// Built-in procedural patterns.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SurfacePattern {
    /// Soft fbm blotches: dirt, stains, sand.
    Noise,
    /// Packed pebbles with dark gaps (voronoi): gravel lots, desert floor.
    Gravel,
    /// Layered, ridged stone with strata: cliffs, boulders.
    Rock,
    /// Rust patches and streaks eating through paint: weathered metal.
    Rust,
    /// Fine bumpy plaster: walls.
    Stucco,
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

/// Explicit cel/toon shading controls: hard diffuse band thresholds, custom
/// colour ramp or shadow tint, sharp specular cutoff, and rim highlight.
#[cfg(feature = "print")]
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Cel {
    /// Explicit diffuse light cutoffs in `[0, 1]` (up to 3, ascending, e.g.
    /// `[0.184, 0.689]` for a 3-band anime/duel look). Empty uses `bands`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub thresholds: Vec<f32>,
    /// Explicit band colours from shadow to highlight (2 to 4 colours). When
    /// set, each band takes its exact colour instead of darkening `color`.
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub ramp: Vec<Color>,
    /// Shadow band tint when `ramp` is empty (defaults to a darker `color`).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shadow_color: Option<Color>,
    /// Hard-edged Blinn-Phong specular cutoff in `(0, 1]` (0 = off, e.g. `0.588`).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub specular_cutoff: f32,
    /// Brightness of the cel specular spot (0..2, default 0.35).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub specular_strength: f32,
    /// Blinn-Phong exponent for the cel specular lobe (2..256, default 32).
    #[schemars(range(min = 2.0, max = 256.0))]
    pub specular_power: f32,
    /// Rim highlight strength at grazing view angles (0..2, default 0).
    #[schemars(range(min = 0.0, max = 2.0))]
    pub rim: f32,
    /// Grazing threshold `(1 - N·V)` where the rim band kicks in (0..1, default 0.65).
    #[schemars(range(min = 0.0, max = 1.0))]
    pub rim_threshold: f32,
    /// Rim highlight colour (defaults to white).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub rim_color: Option<Color>,
    /// Band edge feather width for anti-aliasing (0 = razor sharp, default 0.02).
    #[schemars(range(min = 0.0, max = 0.25))]
    pub softness: f32,
    /// Smooth geometric normals before cel band quantization (`0..=1`, default `0`).
    ///
    /// Blends high-frequency surface micro-facets toward a locally smoothed
    /// normal so dense sculpted or high-poly meshes hold clean anime cel planes.
    #[serde(default, skip_serializing_if = "is_zero")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub normal_smooth: f32,
}

#[cfg(feature = "print")]
impl Default for Cel {
    fn default() -> Self {
        Self {
            thresholds: Vec::new(),
            ramp: Vec::new(),
            shadow_color: None,
            specular_cutoff: 0.0,
            specular_strength: 0.35,
            specular_power: 32.0,
            rim: 0.0,
            rim_threshold: 0.65,
            rim_color: None,
            softness: 0.02,
            normal_smooth: 0.0,
        }
    }
}

/// Line pattern for hidden-line / blueprint materials.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum HiddenLineMode {
    /// Depth-tested meridian/parallel grid lines on opaque dark fill.
    #[default]
    Grid,
    /// Feature silhouette and crease edge lines on opaque fill.
    Edges,
    /// Engineering blueprint: bright visible outlines + fainter dashed occluded bores.
    Blueprint,
}

/// Depth-tested hidden-line wireframe or engineering blueprint material.
#[cfg(feature = "print")]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct HiddenLine {
    /// Line pattern (`grid`, `edges`, or `blueprint`).
    pub mode: HiddenLineMode,
    /// Visible line colour (e.g. luminous mint `#7ef0d6` or crisp white `#ffffff`).
    pub color: Color,
    /// Opaque interior fill colour that occludes rear geometry.
    pub fill: Color,
    /// `[u_divisions, v_divisions]` for `grid` meridians and parallels.
    pub divisions: [f32; 2],
    /// Line thickness in pixels (0.3..8, default 1.2).
    #[schemars(range(min = 0.3, max = 8.0))]
    pub width: f32,
    /// Emissive intensity boost for the lines (0..6, default 1.2).
    #[schemars(range(min = 0.0, max = 6.0))]
    pub glow: f32,
    /// Optional colour for depth-occluded hidden lines (rendered dashed behind
    /// front geometry, ideal for engineering blueprints).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub back_color: Option<Color>,
    /// `[dash_px, gap_px]` screen-space dash cadence for occluded `back_color` lines.
    pub dash: [f32; 2],
}

#[cfg(feature = "print")]
impl Default for HiddenLine {
    fn default() -> Self {
        Self {
            mode: HiddenLineMode::Grid,
            color: Color::from_rgb8(0x7e, 0xf0, 0xd6),
            fill: Color::from_rgb8(0x03, 0x0b, 0x0e),
            divisions: [24.0, 12.0],
            width: 1.2,
            glow: 1.2,
            back_color: None,
            dash: [6.0, 4.0],
        }
    }
}

/// Multi-layer shell / silhouette fin fur parameters (opt-in `fur` feature).
///
/// Expects `TEXCOORD_1.x` (`uv1.x`) to encode normalised height along each hair
/// strand (`0` at root, `1` at wispy tip) and `TEXCOORD_1.y` (`uv1.y`) as a
/// per-strand wind phase.
#[cfg(feature = "fur")]
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct FurMaterial {
    /// Deep undercoat / root colour (default dark charcoal-brown `#1c1816`).
    pub root_color: Color,
    /// Frosted guard-hair tip colour (default cool silver-grey `#dcdde2`).
    pub tip_color: Color,
    /// Procedural strand density across `TEXCOORD_0` (4..128, default 44).
    #[schemars(range(min = 4.0, max = 128.0))]
    pub density: f32,
    /// Backlit grazing rim sheen strength (0..3, default 0.85).
    #[schemars(range(min = 0.0, max = 3.0))]
    pub rim_sheen: f32,
    /// Blizzard wind gust tip displacement in world units (0..0.25, default 0.022).
    #[schemars(range(min = 0.0, max = 0.25))]
    pub wind_strength: f32,
    /// Wind gust oscillation speed (0..12, default 2.8).
    #[schemars(range(min = 0.0, max = 12.0))]
    pub wind_speed: f32,
    /// Wind direction vector in world space (default `[0.92, -0.15, 0.36]`).
    pub wind_dir: [f32; 3],
    /// When `true`, renders silhouette fin cards using `map` alpha instead of
    /// procedural shell strand cutout, keeping wind sway and fur lighting.
    pub fin: bool,
}

#[cfg(feature = "fur")]
impl Default for FurMaterial {
    fn default() -> Self {
        Self {
            root_color: Color::from_rgb8(0x1c, 0x18, 0x16),
            tip_color: Color::from_rgb8(0xdc, 0xdd, 0xe2),
            density: 44.0,
            rim_sheen: 0.85,
            wind_strength: 0.022,
            wind_speed: 2.8,
            wind_dir: [0.92, -0.15, 0.36],
            fin: false,
        }
    }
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
    Gravel,
    Rock,
    WeatheredPaint,
    Stucco,
}

impl MaterialPreset {
    pub const ALL: [MaterialPreset; 16] = [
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
        MaterialPreset::Gravel,
        MaterialPreset::Rock,
        MaterialPreset::WeatheredPaint,
        MaterialPreset::Stucco,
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
            MaterialPreset::Gravel => "gravel",
            MaterialPreset::Rock => "rock",
            MaterialPreset::WeatheredPaint => "weathered_paint",
            MaterialPreset::Stucco => "stucco",
        }
    }

    pub fn from_name(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|p| p.name() == name)
    }

    /// Fully resolved parameters for this preset.
    pub fn params(self) -> ResolvedMaterial {
        // Presets are tuned at the full IOR 1.5 reflectance.
        let base = ResolvedMaterial {
            specular: 1.0,
            ..ResolvedMaterial::default()
        };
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
            MaterialPreset::Gravel => ResolvedMaterial {
                color: Color::from_rgb8(0xb8, 0x9a, 0x7e),
                roughness: 0.95,
                surface: Some(Surface::new(SurfacePattern::Gravel)),
                ..base
            },
            MaterialPreset::Rock => ResolvedMaterial {
                color: Color::from_rgb8(0x9a, 0x7c, 0x6a),
                roughness: 0.9,
                surface: Some(Surface {
                    bump: 0.8,
                    ..Surface::new(SurfacePattern::Rock)
                }),
                ..base
            },
            MaterialPreset::WeatheredPaint => ResolvedMaterial {
                color: Color::from_rgb8(0xd8, 0xd0, 0xc0),
                roughness: 0.55,
                surface: Some(Surface::new(SurfacePattern::Rust)),
                ..base
            },
            MaterialPreset::Stucco => ResolvedMaterial {
                color: Color::from_rgb8(0xe9, 0xdc, 0xc6),
                roughness: 0.92,
                surface: Some(Surface {
                    contrast: 0.2,
                    ..Surface::new(SurfacePattern::Stucco)
                }),
                ..base
            },
        }
    }
}

/// Reflection strength of a plain non-metal (`specular` unset, no preset):
/// half of glTF's 1, so F0 is 0.02 instead of 0.04 and grazing reflections
/// are halved too. Bright studio reflections otherwise turn dark floors grey
/// at low camera angles.
pub const DEFAULT_SPECULAR: f32 = 0.5;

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
    pub clearcoat_roughness: f32,
    pub sheen: f32,
    pub sheen_color: Color,
    pub sheen_roughness: f32,
    pub specular: f32,
    pub specular_color: Color,
    pub iridescence: f32,
    pub opacity: f32,
    pub wireframe: bool,
    pub unlit: bool,
    pub shading: Shading,
    pub bands: u32,
    pub outline: Option<Outline>,
    pub surface: Option<Surface>,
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
            clearcoat_roughness: 0.05,
            sheen: 0.0,
            sheen_color: Color::WHITE,
            sheen_roughness: 0.5,
            specular: DEFAULT_SPECULAR,
            specular_color: Color::WHITE,
            iridescence: 0.0,
            opacity: 1.0,
            wireframe: false,
            unlit: false,
            shading: Shading::Pbr,
            bands: 3,
            outline: None,
            surface: None,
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
        if let Some(v) = self.clearcoat_roughness {
            m.clearcoat_roughness = v;
        }
        if let Some(v) = self.sheen {
            m.sheen = v;
        }
        if let Some(v) = self.sheen_color {
            m.sheen_color = v;
        }
        if let Some(v) = self.sheen_roughness {
            m.sheen_roughness = v;
        }
        if let Some(v) = self.specular {
            m.specular = v;
        }
        if let Some(v) = self.specular_color {
            m.specular_color = v;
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
        if self.surface.is_some() {
            m.surface = self.surface;
        }
        m
    }
}

/// A procedural shader node graph that generates material properties.
/// Nodes are id-keyed: a minimal graph is `{"nodes": {"out": {"output": {"base_color": "in"}}}}`,
/// where `"in"` refers to a node id.
#[derive(Debug, Clone, PartialEq, JsonSchema, Default)]
#[serde(deny_unknown_fields, default)]
pub struct ShaderGraph {
    /// Nodes keyed by id (letters, digits and `_`). At least `"out"` with
    /// an `output` node is required.
    pub nodes: BTreeMap<String, ShaderNode>,
}

/// A single node in the shader graph.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, untagged)]
pub enum ShaderNode {
    Input(ShaderInput),
    Math(ShaderMath),
    Noise(ShaderNoise),
    Color(ShaderColor),
    Texture(ShaderTexture),
    Fresnel(ShaderFresnel),
    Output(ShaderOutput),
}

/// Built-in inputs available to shaders.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ShaderInput {
    /// Built-in input source (uv, position, normal, time, view_dir, vertex_color).
    pub input: InputKind,
}

/// Built-in input types.
#[derive(Debug, Clone, Copy, PartialEq, Eq, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum InputKind {
    /// UV coordinates (vec2).
    Uv,
    /// World position (vec3).
    Position,
    /// Surface normal in world space (vec3).
    Normal,
    /// Time in seconds (float).
    Time,
    /// Normalized view direction (vec3).
    ViewDir,
    /// Vertex color from geometry (vec4: rgba).
    VertexColor,
}

/// Math operations.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ShaderMath {
    /// Math operation (add, mul, mix, sin, etc.).
    pub math: MathOp,
}

/// Math operation variants.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub enum MathOp {
    /// Add two values.
    Add {
        /// First input (node id).
        a: String,
        /// Second input (node id).
        b: String,
    },
    /// Multiply two values.
    Mul {
        /// First input (node id).
        a: String,
        /// Second input (node id).
        b: String,
    },
    /// Linear interpolation between a and b.
    Mix {
        /// Start value (node id).
        a: String,
        /// End value (node id).
        b: String,
        /// Blend factor 0..1 (node id).
        t: String,
    },
    /// Clamp a value between min and max.
    Clamp {
        /// Input value (node id).
        value: String,
        /// Minimum value.
        #[serde(default)]
        min: f32,
        /// Maximum value.
        #[serde(default = "one")]
        max: f32,
    },
    /// Smooth hermite interpolation.
    Smoothstep {
        /// Lower edge (node id).
        edge0: String,
        /// Upper edge (node id).
        edge1: String,
        /// Input value (node id).
        x: String,
    },
    /// Remap from one range to another.
    Remap {
        /// Input value (node id).
        value: String,
        /// Source range minimum.
        #[serde(default)]
        from_min: f32,
        /// Source range maximum.
        #[serde(default = "one")]
        from_max: f32,
        /// Target range minimum.
        #[serde(default)]
        to_min: f32,
        /// Target range maximum.
        #[serde(default = "one")]
        to_max: f32,
    },
    /// Sine function.
    Sin {
        /// Input angle (node id).
        value: String,
    },
    /// One component of a vector as a float, e.g. the height (`y`) of
    /// `position`.
    Component {
        /// Input vector (node id).
        value: String,
        /// Component to take.
        axis: VectorAxis,
    },
}

/// A vector component.
#[derive(Debug, Clone, Copy, PartialEq, Eq, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum VectorAxis {
    X,
    Y,
    Z,
    W,
}

fn one() -> f32 {
    1.0
}

/// Noise functions.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ShaderNoise {
    /// Noise function variant (value, perlin, voronoi, or fbm).
    pub noise: NoiseKind,
}

/// Noise function variants.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub enum NoiseKind {
    /// Fast blocky value noise.
    Value {
        /// Coordinate input (vec2 or vec3 node id).
        coord: String,
        /// Noise frequency multiplier.
        #[serde(default = "noise_scale")]
        scale: f32,
        /// Random seed for variation.
        #[serde(default)]
        seed: u32,
    },
    /// Smooth gradient Perlin noise.
    Perlin {
        /// Coordinate input (vec2 or vec3 node id).
        coord: String,
        /// Noise frequency multiplier.
        #[serde(default = "noise_scale")]
        scale: f32,
        /// Random seed for variation.
        #[serde(default)]
        seed: u32,
    },
    /// Cellular Voronoi patterns.
    Voronoi {
        /// Coordinate input (vec2 or vec3 node id).
        coord: String,
        /// Pattern frequency multiplier.
        #[serde(default = "noise_scale")]
        scale: f32,
        /// Random seed for variation.
        #[serde(default)]
        seed: u32,
    },
    /// Fractal Brownian Motion (layered detail).
    Fbm {
        /// Coordinate input (vec2 or vec3 node id).
        coord: String,
        /// Noise frequency multiplier.
        #[serde(default = "noise_scale")]
        scale: f32,
        /// Number of noise layers (more = more detail).
        #[serde(default = "fbm_octaves")]
        octaves: u32,
        /// Random seed for variation.
        #[serde(default)]
        seed: u32,
    },
}

fn noise_scale() -> f32 {
    1.0
}

fn fbm_octaves() -> u32 {
    4
}

/// Color operations.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub struct ShaderColor {
    /// Color operation (ramp or hsv).
    pub color: ColorOp,
}

/// Color operation variants.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "snake_case")]
pub enum ColorOp {
    /// Gradient lookup: sample a color from an array.
    Ramp {
        /// Position in the gradient 0..1 (float node id).
        t: String,
        /// Color stops to interpolate between.
        colors: Vec<Color>,
    },
    /// Convert HSV to RGB.
    Hsv {
        /// Hue 0..1 (float node id).
        h: String,
        /// Saturation 0..1 (float node id).
        s: String,
        /// Value/brightness 0..1 (float node id).
        v: String,
    },
}

/// Sample a texture.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShaderTexture {
    /// Scene texture name to sample from.
    pub texture: String,
    /// UV coordinate input node id (vec2).
    pub uv: String,
}

/// Fresnel effect (view-dependent rim).
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShaderFresnel {
    /// Fresnel parameters (normal, view_dir, power).
    pub fresnel: FresnelParams,
}

/// Fresnel effect parameters.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FresnelParams {
    /// Surface normal (vec3 node id).
    pub normal: String,
    /// View direction (vec3 node id).
    pub view_dir: String,
    /// Edge sharpness (higher = sharper rim).
    #[serde(default = "fresnel_power")]
    pub power: f32,
}

fn fresnel_power() -> f32 {
    5.0
}

/// Output connections: what the graph produces.
#[derive(Debug, Clone, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ShaderOutput {
    /// Material property connections (base_color, roughness, metalness, emissive, normal, alpha).
    pub output: OutputConnections,
}

/// Material property connections for shader graph output node.
#[derive(Debug, Clone, Default, PartialEq, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct OutputConnections {
    /// Base color / albedo (vec3 or vec4 node id).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub base_color: Option<String>,
    /// Surface roughness, 0..1 (float node id).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub roughness: Option<String>,
    /// Metalness, 0..1 (float node id).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metalness: Option<String>,
    /// Emissive glow color (vec3 or vec4 node id).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub emissive: Option<String>,
    /// Perturbed surface normal (vec3 node id, not yet implemented).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub normal: Option<String>,
    /// Opacity, 0..1 (float node id).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub alpha: Option<String>,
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
    fn plain_dielectrics_reflect_less_than_presets() {
        let plain: Material = serde_json::from_str(r##"{"color":"#0e0e0c"}"##).unwrap();
        assert_eq!(plain.resolve().specular, DEFAULT_SPECULAR);
        for p in MaterialPreset::ALL {
            assert_eq!(p.params().specular, 1.0, "{}", p.name());
        }
        let set: Material = serde_json::from_str(r#"{"specular":1}"#).unwrap();
        assert_eq!(set.resolve().specular, 1.0);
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
    fn surface_presets_and_overrides() {
        let r = MaterialPreset::Gravel.params();
        let s = r.surface.unwrap();
        assert_eq!(s.pattern, SurfacePattern::Gravel);
        assert!(s.scale() > 0.0);
        let m: Material = serde_json::from_str(
            r##"{"preset":"gravel","surface":{"pattern":"rust","color":"#ff0000","scale":2}}"##,
        )
        .unwrap();
        let s = m.resolve().surface.unwrap();
        assert_eq!(
            (s.pattern, s.scale(), s.bump),
            (SurfacePattern::Rust, 2.0, 0.5)
        );
        assert_eq!(s.second_color(Color::WHITE), Color::rgb(1.0, 0.0, 0.0));
    }

    #[test]
    fn emissive_color_implies_some_intensity() {
        let m: Material = serde_json::from_str(r##"{"emissive":"#00ffff"}"##).unwrap();
        assert_eq!(m.resolve().emissive_intensity, 1.0);
    }
}
