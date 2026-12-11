//! The recipe: which head mesh, which views from which cameras, which
//! expressions with which ARKit weights, and the bake parameters. JSON,
//! with a default for every optional field; `motion-sdk photogrammetry
//! validate` reports issues with JSON Pointer paths and suggested fixes.

use std::collections::BTreeMap;

use motion_sdk_spec::{Issue, Severity};
use schemars::{JsonSchema, Schema, SchemaGenerator};
use serde::{Deserialize, Deserializer, Serialize, Serializer};

use crate::arkit;
use crate::regions::{Region, OPTIONAL_LANDMARKS, REQUIRED_LANDMARKS};

/// A virtual-photogrammetry recipe.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Recipe {
    /// Pack name: the outputs are `<name>.pack.json`, `<name>.scene.json`,
    /// `<name>.glb` and so on. Lowercase letters, digits, `-` and `_`.
    #[serde(default = "default_name")]
    pub name: String,
    /// Seed for the procedural pore detail. Same recipe, same seed, same
    /// bytes.
    #[serde(default)]
    pub seed: u64,
    /// Edge of every baked map in texels: a power of two from 64 to 8192,
    /// or `"1k"`, `"2k"`, `"4k"`, `"8k"`. Default 2048.
    #[serde(default)]
    pub resolution: Resolution,
    /// The base head mesh the views are projected onto.
    pub mesh: MeshSource,
    /// Where the view images come from. Default: files next to the recipe.
    #[serde(default)]
    pub provider: Provider,
    /// The neutral, delighted turnaround. At least one view; a front view
    /// plus three-quarters and profiles covers the face.
    pub views: Vec<ViewSpec>,
    /// Peak expressions, each photographed from one or more of the views'
    /// cameras, turned into wrinkle maps driven by ARKit blendshapes.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub expressions: Vec<ExpressionSpec>,
    /// Multi-view projection and blending.
    #[serde(default)]
    pub bake: BakeParams,
    /// Detail normal, roughness, thickness and lip maps.
    #[serde(default)]
    pub maps: MapParams,
    /// Expression wrinkle deltas.
    #[serde(default)]
    pub wrinkles: WrinkleParams,
    /// Where and what to write.
    #[serde(default)]
    pub output: OutputSpec,
    /// Thresholds of the quality checks every run writes to
    /// `eval/report.json`.
    #[serde(default)]
    pub eval: EvalParams,
    /// The evaluate, decide, correct loop of `motion-sdk photogrammetry
    /// refine`.
    #[serde(default)]
    pub refine: RefineParams,
}

fn default_name() -> String {
    "head".into()
}

/// Edge length of the baked maps in texels.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Resolution(pub u32);

impl Default for Resolution {
    fn default() -> Self {
        Resolution(2048)
    }
}

impl Serialize for Resolution {
    fn serialize<S: Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        s.serialize_u32(self.0)
    }
}

impl<'de> Deserialize<'de> for Resolution {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            Px(u64),
            Named(String),
        }
        match Raw::deserialize(d)? {
            Raw::Px(v) => Ok(Resolution(v.min(u32::MAX as u64) as u32)),
            Raw::Named(s) => match s.to_ascii_lowercase().as_str() {
                "1k" => Ok(Resolution(1024)),
                "2k" => Ok(Resolution(2048)),
                "4k" => Ok(Resolution(4096)),
                "8k" => Ok(Resolution(8192)),
                _ => Err(serde::de::Error::custom(format!(
                    "unknown resolution {s:?}: use 1k, 2k, 4k, 8k or a power of two"
                ))),
            },
        }
    }
}

impl JsonSchema for Resolution {
    fn schema_name() -> std::borrow::Cow<'static, str> {
        "Resolution".into()
    }

    fn json_schema(_: &mut SchemaGenerator) -> Schema {
        schemars::json_schema!({
            "description": "Map edge in texels: a power of two from 64 to 8192, or a name.",
            "oneOf": [
                { "type": "integer", "minimum": 64, "maximum": 8192 },
                { "type": "string", "enum": ["1k", "2k", "4k", "8k"] }
            ],
            "default": 2048
        })
    }
}

/// The base head mesh.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MeshSource {
    /// glTF or GLB head with UVs (`TEXCOORD_0`), relative to the recipe.
    /// Model space: +Y up, the face looking along +Z. ARKit-named morph
    /// targets, when present, pose the mesh for each expression.
    pub src: String,
    /// Mesh or node to bake (default: every mesh, merged).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mesh: Option<String>,
    /// Facial landmarks on the mesh, as a vertex index or a model-space
    /// point: `eye_left`, `eye_right` (pupil centres), `nose_tip`,
    /// `mouth_left`, `mouth_right` (corners), `chin`, and optionally
    /// `ear_left`, `ear_right`. "Left" is the subject's left (+X). Missing
    /// ones are estimated from the mesh bounds, which only suits a
    /// head-only mesh; name them for a production head.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub landmarks: BTreeMap<String, LandmarkRef>,
}

/// A landmark: a vertex index or a model-space point.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(untagged)]
pub enum LandmarkRef {
    Vertex(u32),
    Point([f64; 3]),
}

/// Where view images come from.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Provider {
    /// Pre-generated images in a local directory: each view's `image` is
    /// relative to `dir`, which is relative to the recipe.
    Local {
        /// Directory of the images, relative to the recipe.
        #[serde(default = "dot")]
        dir: String,
    },
    /// An external generator (an image model's CLI, a capture rig's
    /// exporter) run once for each view or expression without an `image`.
    /// Arguments may use `{id}`, `{angle}`, `{yaw}`, `{pitch}`, `{roll}`,
    /// `{expression}`, `{weights}` (JSON), `{prompt}`, `{seed}`, `{out}`
    /// (the PNG to write) and `{reference}` (the front view's image, for
    /// identity). The pipeline passes no keys and needs no network; the
    /// program reads its own credentials. Outputs are cached in the
    /// manifest and reused until the command, prompt or view changes.
    Command {
        /// The executable: a name on `PATH` or a path.
        program: String,
        /// Arguments, with the placeholders above substituted.
        #[serde(default, skip_serializing_if = "Vec::is_empty")]
        args: Vec<String>,
        /// Description of the subject passed as `{prompt}`.
        #[serde(default, skip_serializing_if = "String::is_empty")]
        prompt: String,
        /// Where generated images go, relative to the output directory.
        #[serde(default = "views_dir")]
        dir: String,
    },
}

fn dot() -> String {
    ".".into()
}

fn views_dir() -> String {
    "views".into()
}

impl Default for Provider {
    fn default() -> Self {
        Provider::Local { dir: dot() }
    }
}

/// A standard turnaround angle.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum Angle {
    /// Yaw 0, pitch 0.
    Front,
    /// Yaw 45: the subject's left cheek toward the camera.
    ThreeQuarterLeft,
    /// Yaw -45.
    ThreeQuarterRight,
    /// Yaw 90: the subject's left side.
    ProfileLeft,
    /// Yaw -90.
    ProfileRight,
    /// Camera below, looking up under the chin (pitch -20).
    ChinUp,
    /// Camera above, looking down (pitch 20).
    ChinDown,
}

impl Angle {
    pub fn name(self) -> &'static str {
        match self {
            Angle::Front => "front",
            Angle::ThreeQuarterLeft => "three_quarter_left",
            Angle::ThreeQuarterRight => "three_quarter_right",
            Angle::ProfileLeft => "profile_left",
            Angle::ProfileRight => "profile_right",
            Angle::ChinUp => "chin_up",
            Angle::ChinDown => "chin_down",
        }
    }

    /// `(yaw, pitch)` in degrees.
    pub fn yaw_pitch(self) -> (f64, f64) {
        match self {
            Angle::Front => (0.0, 0.0),
            Angle::ThreeQuarterLeft => (45.0, 0.0),
            Angle::ThreeQuarterRight => (-45.0, 0.0),
            Angle::ProfileLeft => (90.0, 0.0),
            Angle::ProfileRight => (-90.0, 0.0),
            Angle::ChinUp => (0.0, -20.0),
            Angle::ChinDown => (0.0, 20.0),
        }
    }
}

/// Camera projection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum ProjectionKind {
    #[default]
    Perspective,
    Orthographic,
}

/// One neutral view and its camera. The camera orbits `target` at `yaw`
/// and `pitch` (from `angle`, or given), `distance` away.
#[derive(Debug, Clone, PartialEq, Default, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ViewSpec {
    /// Unique id (default: the angle's name).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub id: Option<String>,
    /// A standard angle; `yaw` and `pitch` override it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub angle: Option<Angle>,
    /// The image (PNG, JPEG or WebP), relative to the provider's `dir`.
    /// Leave it out with a `command` provider to generate it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// Degrees; positive turns the camera toward the subject's left.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub yaw: Option<f64>,
    /// Degrees; positive raises the camera.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pitch: Option<f64>,
    /// Degrees of image rotation (default 0).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub roll: Option<f64>,
    /// Camera distance from `target` in model units (default: frames the
    /// mesh's height times `frame`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distance: Option<f64>,
    /// Point the camera orbits and looks at (default: between the eyes and
    /// the mouth).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target: Option<[f64; 3]>,
    /// How much taller than the mesh the frame is, for the default
    /// distance (default 1.3).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub frame: Option<f64>,
    /// `perspective` (default) or `orthographic`.
    #[serde(default)]
    pub projection: ProjectionKind,
    /// Vertical field of view in degrees (default 20, a portrait lens).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fov: Option<f64>,
    /// Focal length in millimetres, with `sensor_mm`, instead of `fov`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub focal_mm: Option<f64>,
    /// Sensor height in millimetres (default 24, full frame).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sensor_mm: Option<f64>,
    /// Visible height in model units for `orthographic`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ortho_height: Option<f64>,
    /// 2D landmarks in this image (pixels, origin top-left), named like
    /// the mesh's. Four or more refine the camera pose.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub landmarks: BTreeMap<String, [f64; 2]>,
    /// Weight multiplier for this view (default 1).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub weight: Option<f64>,
}

impl ViewSpec {
    /// The view's id: `id`, else the angle's name.
    pub fn key(&self) -> String {
        self.id
            .clone()
            .or_else(|| self.angle.map(|a| a.name().to_string()))
            .unwrap_or_default()
    }

    pub fn yaw_pitch(&self) -> (f64, f64) {
        let (y, p) = self.angle.map(Angle::yaw_pitch).unwrap_or((0.0, 0.0));
        (self.yaw.unwrap_or(y), self.pitch.unwrap_or(p))
    }

    /// Visible height for an orthographic view.
    pub fn ortho(&self) -> Option<f64> {
        (self.projection == ProjectionKind::Orthographic).then(|| self.ortho_height.unwrap_or(0.3))
    }

    /// The nominal camera orbit: `default_target` is between the eyes and
    /// the mouth, `mesh_height` the head's height for the default distance.
    pub fn orbit(&self, default_target: glam::DVec3, mesh_height: f64) -> crate::camera::Orbit {
        let (yaw, pitch) = self.yaw_pitch();
        let half = (self.fov() * 0.5).to_radians();
        let distance = self
            .distance
            .unwrap_or_else(|| 0.5 * mesh_height * self.frame.unwrap_or(1.3) / libm::tan(half));
        crate::camera::Orbit {
            yaw,
            pitch,
            roll: self.roll.unwrap_or(0.0),
            distance,
            target: self
                .target
                .map(glam::DVec3::from_array)
                .unwrap_or(default_target),
        }
    }

    /// Vertical field of view in degrees.
    pub fn fov(&self) -> f64 {
        match (self.fov, self.focal_mm) {
            (Some(f), _) => f,
            (None, Some(mm)) => {
                let sensor = self.sensor_mm.unwrap_or(24.0);
                2.0 * libm::atan(sensor * 0.5 / mm.max(1e-6)).to_degrees()
            }
            _ => 20.0,
        }
    }
}

/// A peak expression.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExpressionSpec {
    /// Name: `smile`, `brow_raise`, `frown`, ... (lowercase, `_`, `-`).
    pub name: String,
    /// The ARKit blendshape weights (0 to 1) this expression shows. They
    /// pose the mesh when it has those morph targets, pick the regions the
    /// wrinkle map keeps, and drive the map at runtime.
    pub weights: BTreeMap<String, f32>,
    /// Shorthand for one view: the image, shot from `view`'s camera.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// The neutral view whose camera `image` was shot from (default
    /// `front`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub view: Option<String>,
    /// 2D landmarks in `image`, to refit its camera. Name only points the
    /// expression doesn't move (eyes, nose tip, ears).
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub landmarks: BTreeMap<String, [f64; 2]>,
    /// More views of the same expression.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub views: Vec<ExpressionView>,
    /// Regions to keep, overriding the ones the weights imply.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub regions: Option<Vec<Region>>,
}

/// One image of an expression and the neutral view it matches.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct ExpressionView {
    /// The neutral view whose camera this was shot from.
    pub view: String,
    /// Relative to the provider's `dir`; generated when left out with a
    /// `command` provider.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub image: Option<String>,
    /// 2D landmarks in `image`, to refit its camera.
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub landmarks: BTreeMap<String, [f64; 2]>,
}

impl ExpressionSpec {
    /// Every `(view id, image, landmarks)` of this expression.
    pub fn all_views(&self) -> Vec<ExpressionView> {
        let mut v = Vec::new();
        if self.image.is_some() || self.views.is_empty() {
            v.push(ExpressionView {
                view: self.view.clone().unwrap_or_else(|| "front".into()),
                image: self.image.clone(),
                landmarks: self.landmarks.clone(),
            });
        }
        v.extend(self.views.iter().cloned());
        v
    }
}

/// How views are weighted and stitched into the albedo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct BakeParams {
    /// `p` in the view weight `max(dot(N, V), 0)^p`: higher trusts
    /// head-on views more. Default 3.
    #[schemars(range(min = 0.5, max = 32.0))]
    pub falloff_power: f64,
    /// Feather width near silhouettes, occlusion edges and image borders,
    /// as a fraction of the image height. Default 0.03.
    #[schemars(range(min = 0.0, max = 0.25))]
    pub feather: f64,
    /// `poisson` (default) keeps the sharpest view's detail and stitches
    /// seams in the gradient domain; `feather` is the plain weighted blend.
    pub blend: BlendMode,
    /// Gauss-Seidel iterations for `poisson`. Default 64.
    #[schemars(range(min = 1, max = 2000))]
    pub poisson_iterations: u32,
    /// Pull toward the feathered blend in the Poisson solve. Default 0.05.
    #[schemars(range(min = 0.0001, max = 10.0))]
    pub poisson_screen: f32,
    /// Match every view's exposure to the reference view. Default true.
    pub exposure_match: bool,
    /// The view others are exposure matched to (default `front`, else the
    /// first view).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reference: Option<String>,
    /// Depth test tolerance in inter-ocular distances. Default 0.05.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub depth_bias: f64,
}

impl Default for BakeParams {
    fn default() -> Self {
        Self {
            falloff_power: 3.0,
            feather: 0.03,
            blend: BlendMode::Poisson,
            poisson_iterations: 64,
            poisson_screen: 0.05,
            exposure_match: true,
            reference: None,
            depth_bias: 0.05,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum BlendMode {
    Poisson,
    Feather,
}

/// Detail, roughness and thickness maps.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct MapParams {
    /// Scales the relief taken from the albedo's luminance. Default 1.
    #[schemars(range(min = 0.0, max = 10.0))]
    pub detail_strength: f32,
    /// Normal map tilt per unit of relief gradient. Default 6.
    #[schemars(range(min = 0.0, max = 100.0))]
    pub normal_strength: f32,
    /// Depth of the procedural pores (0 turns them off). Default 0.6.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub pore_strength: f32,
    /// Pore size multiplier. Default 1.
    #[schemars(range(min = 0.25, max = 4.0))]
    pub pore_size: f32,
    /// Depth of the vertical lip creases (0 turns them off). Default 0.5.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub lip_creases: f32,
    /// How much pores and creases roughen the surface. Default 0.5.
    #[schemars(range(min = 0.0, max = 4.0))]
    pub micro_roughness: f32,
    /// Roughness per region, over the defaults (`t_zone` 0.36, `nose`
    /// 0.33, `forehead` 0.4, cheeks 0.56, `chin` 0.45, `lips` 0.28, ...).
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub roughness: BTreeMap<Region, f32>,
    /// Ray length for the thickness map, in inter-ocular distances:
    /// anything thicker reads as fully thick. Default 0.6.
    #[schemars(range(min = 0.05, max = 4.0))]
    pub thickness_depth: f64,
}

impl Default for MapParams {
    fn default() -> Self {
        Self {
            detail_strength: 1.0,
            normal_strength: 6.0,
            pore_strength: 0.6,
            pore_size: 1.0,
            lip_creases: 0.5,
            micro_roughness: 0.5,
            roughness: BTreeMap::new(),
            thickness_depth: 0.6,
        }
    }
}

/// Wrinkle delta extraction.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct WrinkleParams {
    /// Normal tilt per unit of relief change. Default 8.
    #[schemars(range(min = 0.0, max = 100.0))]
    pub normal_strength: f32,
    /// Relief changes below this are noise and dropped. Default 0.004.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub noise_floor: f32,
    /// Linear albedo change that maps to full scale in the albedo delta
    /// (`128 +- 127`). Default 0.25.
    #[schemars(range(min = 0.01, max = 1.0))]
    pub albedo_range: f32,
    /// Albedo changes below this are dropped. Default 0.004.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub albedo_floor: f32,
    /// Scales the region masks the deltas are kept in (clamped to 1), so
    /// values above 1 keep more of each region's soft edge. Default 1.
    #[schemars(range(min = 0.25, max = 4.0))]
    pub mask_gain: f32,
}

impl Default for WrinkleParams {
    fn default() -> Self {
        Self {
            normal_strength: 8.0,
            noise_floor: 0.004,
            albedo_range: 0.25,
            albedo_floor: 0.004,
            mask_gain: 1.0,
        }
    }
}

/// Quality check thresholds. Each check in `eval/report.json` names the
/// value it measured and the threshold below.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct EvalParams {
    /// Most of a view's visible skin that may be clipped white or crushed
    /// black. Default 0.02.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub max_clipped: f64,
    /// Largest exposure difference from the reference view, in stops.
    /// Default 0.25 (times `matched_tolerance` while `bake.exposure_match`
    /// is on).
    #[schemars(range(min = 0.0, max = 8.0))]
    pub max_exposure_stops: f64,
    /// Largest red/green or blue/green difference from the reference
    /// view, in stops. Default 0.12 (times `matched_tolerance` while
    /// `bake.exposure_match` is on).
    #[schemars(range(min = 0.0, max = 8.0))]
    pub max_white_balance_stops: f64,
    /// How much exposure matching relaxes the two limits above. Default 4.
    #[schemars(range(min = 1.0, max = 16.0))]
    pub matched_tolerance: f64,
    /// Largest directional shading on the skin: stops of brightness per
    /// unit of surface normal, from a least-squares fit. Delit views are
    /// near 0. Default 0.5.
    #[schemars(range(min = 0.0, max = 8.0))]
    pub max_shading_stops: f64,
    /// Most of a view's skin that may sit a stop or more below the
    /// shading fit (cast shadows). Default 0.05.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub max_shadowed: f64,
    /// Least sharpness (mean Laplacian over mean luminance) relative to the
    /// median neutral view; an expression image is compared to its neutral
    /// view. Default 0.5.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min_relative_sharpness: f64,
    /// Least image pixels per map texel across the face. Default 0.2.
    #[schemars(range(min = 0.0, max = 16.0))]
    pub min_pixels_per_texel: f64,
    /// Least mean change of luminance (relative) between an expression
    /// image and its neutral view inside the expression's regions.
    /// Default 0.01.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min_expression_delta: f64,
    /// Least share of the front of the face some view sees. Default 0.99.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min_face_coverage: f64,
    /// Least share of the whole UV layout some view sees. Default 0.5.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min_coverage: f64,
    /// Most black texels inside the UV layout (plus non-finite bake
    /// statistics). Default 0.
    pub max_holes: u64,
    /// Largest ratio of the albedo's mean luminance step across a view
    /// boundary to its step inside one view. Default 1.6.
    #[schemars(range(min = 1.0, max = 100.0))]
    pub max_seam_ratio: f64,
    /// Least high-frequency energy (RMS of the high-passed normal tilt) in
    /// the detail normal over cheeks, forehead, nose and chin.
    /// Default 0.004.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min_pore_energy: f64,
    /// Least overlap (intersection over union) of the lip mask with the
    /// landmark lip prior. Default 0.3.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub min_lip_overlap: f64,
    /// Least ratio of the raw relief change inside an expression's regions
    /// to the change outside them. Default 1.5.
    #[schemars(range(min = 0.0, max = 1000.0))]
    pub min_wrinkle_snr: f64,
}

impl Default for EvalParams {
    fn default() -> Self {
        Self {
            max_clipped: 0.02,
            max_exposure_stops: 0.25,
            max_white_balance_stops: 0.12,
            matched_tolerance: 4.0,
            max_shading_stops: 0.5,
            max_shadowed: 0.05,
            min_relative_sharpness: 0.5,
            min_pixels_per_texel: 0.2,
            min_expression_delta: 0.01,
            min_face_coverage: 0.99,
            min_coverage: 0.5,
            max_holes: 0,
            max_seam_ratio: 1.6,
            min_pore_energy: 0.004,
            min_lip_overlap: 0.3,
            min_wrinkle_snr: 1.5,
        }
    }
}

/// The bounded refine loop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct RefineParams {
    /// Most evaluate, decide, correct iterations before the loop stops
    /// unaccepted. Default 4.
    #[schemars(range(min = 1, max = 32))]
    pub max_iterations: u32,
}

impl Default for RefineParams {
    fn default() -> Self {
        Self { max_iterations: 4 }
    }
}

/// Where and what to write.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct OutputSpec {
    /// Output directory, relative to the recipe (`-o` overrides). Default
    /// `out`.
    pub dir: String,
    /// Also write each expression's albedo and normal with its wrinkles
    /// applied at full weight, and a preview scene showing them. Default
    /// true.
    pub preview: bool,
}

impl Default for OutputSpec {
    fn default() -> Self {
        Self {
            dir: "out".into(),
            preview: true,
        }
    }
}

/// Parse a recipe; syntax and type errors come back as issues with paths.
pub fn parse(text: &str) -> Result<Recipe, Vec<Issue>> {
    let de = &mut serde_json::Deserializer::from_str(text);
    serde_path_to_error::deserialize::<_, Recipe>(de).map_err(|e| {
        let path = pointer(&e.path().to_string());
        vec![issue(
            Severity::Error,
            "parse",
            path,
            e.inner().to_string(),
            "fix the value to match schema/photogrammetry-recipe.schema.json".into(),
        )]
    })
}

/// `serde_path_to_error`'s `a.b[2].c` as a JSON Pointer.
fn pointer(path: &str) -> String {
    if path == "." || path.is_empty() {
        return String::new();
    }
    let mut out = String::new();
    for part in path.split('.') {
        let mut rest = part;
        while let Some(open) = rest.find('[') {
            let (key, tail) = rest.split_at(open);
            if !key.is_empty() {
                out.push('/');
                out.push_str(key);
            }
            let close = tail.find(']').unwrap_or(tail.len());
            out.push('/');
            out.push_str(&tail[1..close]);
            rest = &tail[(close + 1).min(tail.len())..];
        }
        if !rest.is_empty() {
            out.push('/');
            out.push_str(rest);
        }
    }
    out
}

fn issue(sev: Severity, code: &str, path: String, message: String, fix: String) -> Issue {
    Issue {
        severity: sev,
        code: code.into(),
        path,
        message,
        suggested_fix: fix,
    }
}

fn replace(path: &str, value: serde_json::Value) -> String {
    serde_json::json!([{ "op": "replace", "path": path, "value": value }]).to_string()
}

fn remove(path: &str) -> String {
    serde_json::json!([{ "op": "remove", "path": path }]).to_string()
}

/// Escape a key for a JSON Pointer.
fn esc(k: &str) -> String {
    k.replace('~', "~0").replace('/', "~1")
}

/// The closest of `options` to `s` within an edit distance of 3.
fn did_you_mean<'a>(s: &str, options: impl IntoIterator<Item = &'a str>) -> Option<&'a str> {
    let lower = s.to_ascii_lowercase();
    options
        .into_iter()
        .map(|o| (edit_distance(&lower, &o.to_ascii_lowercase()), o))
        .filter(|(d, _)| *d <= 3)
        .min_by_key(|(d, o)| (*d, *o))
        .map(|(_, o)| o)
}

fn edit_distance(a: &str, b: &str) -> usize {
    let b: Vec<char> = b.chars().collect();
    let mut prev: Vec<usize> = (0..=b.len()).collect();
    for (i, ca) in a.chars().enumerate() {
        let mut cur = vec![i + 1; b.len() + 1];
        for (j, cb) in b.iter().enumerate() {
            let sub = prev[j] + usize::from(ca != *cb);
            cur[j + 1] = sub.min(prev[j + 1] + 1).min(cur[j] + 1);
        }
        prev = cur;
    }
    prev[b.len()]
}

fn valid_name(s: &str) -> bool {
    !s.is_empty()
        && s.chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-' || c == '_')
}

fn slug(s: &str) -> String {
    let out: String = s
        .to_ascii_lowercase()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    if out.is_empty() {
        "head".into()
    } else {
        out
    }
}

impl Recipe {
    /// Semantic checks beyond the schema. Errors stop a run; warnings
    /// don't.
    pub fn check(&self) -> Vec<Issue> {
        let mut out = Vec::new();
        let err = |out: &mut Vec<Issue>, code: &str, path: String, msg: String, fix: String| {
            out.push(issue(Severity::Error, code, path, msg, fix))
        };
        if !valid_name(&self.name) {
            err(
                &mut out,
                "bad_name",
                "/name".into(),
                format!(
                    "pack name {:?} must be lowercase letters, digits, - or _",
                    self.name
                ),
                replace("/name", slug(&self.name).into()),
            );
        }
        let r = self.resolution.0;
        if !(64..=8192).contains(&r) || !r.is_power_of_two() {
            let near = r.clamp(64, 8192).next_power_of_two().min(8192);
            err(
                &mut out,
                "bad_resolution",
                "/resolution".into(),
                format!("resolution {r} must be a power of two from 64 to 8192"),
                replace("/resolution", near.into()),
            );
        }
        if self.mesh.src.trim().is_empty() {
            err(
                &mut out,
                "missing_mesh",
                "/mesh/src".into(),
                "the head mesh path is empty".into(),
                replace("/mesh/src", "head.glb".into()),
            );
        }
        let known_lm: Vec<&str> = REQUIRED_LANDMARKS
            .iter()
            .chain(OPTIONAL_LANDMARKS.iter())
            .copied()
            .collect();
        for k in self.mesh.landmarks.keys() {
            if !known_lm.contains(&k.as_str()) {
                let path = format!("/mesh/landmarks/{}", esc(k));
                let fix = match did_you_mean(k, known_lm.iter().copied()) {
                    Some(n) => serde_json::json!([
                        { "op": "move", "from": path, "path": format!("/mesh/landmarks/{n}") }
                    ])
                    .to_string(),
                    None => remove(&path),
                };
                err(
                    &mut out,
                    "unknown_landmark",
                    path,
                    format!("unknown landmark {k:?} (known: {})", known_lm.join(", ")),
                    fix,
                );
            }
        }
        if self.views.is_empty() {
            err(
                &mut out,
                "no_views",
                "/views".into(),
                "the recipe needs at least one view".into(),
                replace(
                    "/views",
                    serde_json::json!([{ "angle": "front", "image": "front.png" }]),
                ),
            );
        }
        let command = matches!(self.provider, Provider::Command { .. });
        let mut ids: Vec<String> = Vec::new();
        for (i, v) in self.views.iter().enumerate() {
            let base = format!("/views/{i}");
            let id = v.key();
            if id.is_empty() {
                err(
                    &mut out,
                    "view_without_id",
                    base.clone(),
                    "a view needs an `angle` or an `id`".into(),
                    serde_json::json!([{ "op": "add", "path": format!("{base}/angle"), "value": "front" }])
                        .to_string(),
                );
            } else if ids.contains(&id) {
                err(
                    &mut out,
                    "duplicate_view",
                    base.clone(),
                    format!("two views are called {id:?}"),
                    serde_json::json!([{ "op": "add", "path": format!("{base}/id"), "value": format!("{id}_{i}") }])
                        .to_string(),
                );
            } else if !valid_name(&id) {
                err(
                    &mut out,
                    "bad_view_id",
                    format!("{base}/id"),
                    format!("view id {id:?} must be lowercase letters, digits, - or _"),
                    replace(&format!("{base}/id"), slug(&id).into()),
                );
            }
            ids.push(id);
            if v.image.is_none() && !command {
                err(
                    &mut out,
                    "missing_image",
                    format!("{base}/image"),
                    "this view has no image, and the provider is `local`".into(),
                    serde_json::json!([{ "op": "add", "path": format!("{base}/image"), "value": format!("{}.png", v.key()) }])
                        .to_string(),
                );
            }
            let fov = v.fov();
            if v.projection == ProjectionKind::Perspective && !(1.0..=120.0).contains(&fov) {
                err(
                    &mut out,
                    "bad_fov",
                    format!("{base}/fov"),
                    format!("field of view {fov} degrees is outside 1 to 120"),
                    replace(&format!("{base}/fov"), 20.0.into()),
                );
            }
            if v.projection == ProjectionKind::Orthographic
                && v.ortho_height.is_none_or(|h| h <= 0.0)
            {
                err(
                    &mut out,
                    "missing_ortho_height",
                    format!("{base}/ortho_height"),
                    "an orthographic view needs a positive `ortho_height`".into(),
                    serde_json::json!([{ "op": "add", "path": format!("{base}/ortho_height"), "value": 0.32 }])
                        .to_string(),
                );
            }
            if v.distance.is_some_and(|d| d <= 0.0) {
                err(
                    &mut out,
                    "bad_distance",
                    format!("{base}/distance"),
                    "camera distance must be positive".into(),
                    remove(&format!("{base}/distance")),
                );
            }
            for k in v.landmarks.keys() {
                if !known_lm.contains(&k.as_str()) {
                    let path = format!("{base}/landmarks/{}", esc(k));
                    err(
                        &mut out,
                        "unknown_landmark",
                        path.clone(),
                        format!("unknown landmark {k:?} (known: {})", known_lm.join(", ")),
                        remove(&path),
                    );
                }
            }
            if !v.landmarks.is_empty() && v.landmarks.len() < 4 {
                out.push(issue(
                    Severity::Warning,
                    "few_landmarks",
                    format!("{base}/landmarks"),
                    format!(
                        "{} landmarks can't refine the camera (4 or more needed); the nominal pose is used",
                        v.landmarks.len()
                    ),
                    remove(&format!("{base}/landmarks")),
                ));
            }
        }
        if let Some(r) = &self.bake.reference {
            if !ids.contains(r) {
                let fix = match did_you_mean(r, ids.iter().map(String::as_str)) {
                    Some(n) => replace("/bake/reference", n.into()),
                    None => remove("/bake/reference"),
                };
                err(
                    &mut out,
                    "unknown_view",
                    "/bake/reference".into(),
                    format!("no view called {r:?}"),
                    fix,
                );
            }
        }
        let mut names: Vec<&str> = Vec::new();
        for (i, e) in self.expressions.iter().enumerate() {
            let base = format!("/expressions/{i}");
            if !valid_name(&e.name) {
                err(
                    &mut out,
                    "bad_expression_name",
                    format!("{base}/name"),
                    format!(
                        "expression name {:?} must be lowercase letters, digits, - or _",
                        e.name
                    ),
                    replace(&format!("{base}/name"), slug(&e.name).into()),
                );
            } else if names.contains(&e.name.as_str()) {
                err(
                    &mut out,
                    "duplicate_expression",
                    format!("{base}/name"),
                    format!("two expressions are called {:?}", e.name),
                    replace(&format!("{base}/name"), format!("{}_{i}", e.name).into()),
                );
            }
            names.push(&e.name);
            if e.weights.is_empty() {
                err(
                    &mut out,
                    "no_weights",
                    format!("{base}/weights"),
                    "an expression needs the ARKit weights it shows".into(),
                    replace(
                        &format!("{base}/weights"),
                        serde_json::json!({ "mouthSmileLeft": 1, "mouthSmileRight": 1 }),
                    ),
                );
            }
            for (k, w) in &e.weights {
                let path = format!("{base}/weights/{}", esc(k));
                if !arkit::is_blendshape(k) {
                    let fix = match did_you_mean(k, arkit::BLENDSHAPES) {
                        Some(n) => serde_json::json!([
                            { "op": "move", "from": path, "path": format!("{base}/weights/{n}") }
                        ])
                        .to_string(),
                        None => remove(&path),
                    };
                    err(
                        &mut out,
                        "unknown_blendshape",
                        path,
                        format!("{k:?} is not an ARKit blendshape name"),
                        fix,
                    );
                } else if !(0.0..=1.0).contains(w) {
                    err(
                        &mut out,
                        "bad_weight",
                        path.clone(),
                        format!("weight {w} is outside 0 to 1"),
                        replace(&path, w.clamp(0.0, 1.0).into()),
                    );
                }
            }
            let has_regions = e.regions.as_ref().map_or_else(
                || e.weights.keys().any(|k| !arkit::regions(k).is_empty()),
                |r| !r.is_empty(),
            );
            if !has_regions && !e.weights.is_empty() {
                out.push(issue(
                    Severity::Warning,
                    "no_wrinkle_regions",
                    format!("{base}/weights"),
                    "none of these blendshapes crease the skin, so the wrinkle maps stay flat".into(),
                    serde_json::json!([{ "op": "add", "path": format!("{base}/regions"), "value": ["forehead"] }])
                        .to_string(),
                ));
            }
            for (j, ev) in e.all_views().iter().enumerate() {
                let vpath = if e.image.is_some() || e.views.is_empty() {
                    if j == 0 {
                        format!("{base}/view")
                    } else {
                        format!("{base}/views/{}/view", j - 1)
                    }
                } else {
                    format!("{base}/views/{j}/view")
                };
                if !ids.contains(&ev.view) {
                    let fix = match did_you_mean(&ev.view, ids.iter().map(String::as_str)) {
                        Some(n) => replace(&vpath, n.into()),
                        None => replace(&vpath, ids.first().cloned().unwrap_or_default().into()),
                    };
                    err(
                        &mut out,
                        "unknown_view",
                        vpath.clone(),
                        format!(
                            "no neutral view called {:?} to match this expression image to",
                            ev.view
                        ),
                        fix,
                    );
                }
                if ev.image.is_none() && !command {
                    let ipath = vpath.trim_end_matches("/view").to_string() + "/image";
                    err(
                        &mut out,
                        "missing_image",
                        ipath.clone(),
                        "this expression view has no image, and the provider is `local`".into(),
                        serde_json::json!([{ "op": "add", "path": ipath, "value": format!("{}_{}.png", e.name, ev.view) }])
                            .to_string(),
                    );
                }
            }
        }
        for (path, v, lo, hi) in self.ranges() {
            if !v.is_finite() || v < lo || v > hi {
                let fixed = if v.is_finite() { v.clamp(lo, hi) } else { lo };
                let value = if path.ends_with("_iterations") {
                    serde_json::json!(fixed as u64)
                } else {
                    serde_json::json!(fixed)
                };
                err(
                    &mut out,
                    "out_of_range",
                    path.into(),
                    format!("{v} is outside {lo} to {hi}"),
                    replace(path, value),
                );
            }
        }
        out
    }

    /// Every bounded number: `(pointer, value, min, max)`.
    fn ranges(&self) -> Vec<(&'static str, f64, f64, f64)> {
        let (b, m, w, e) = (&self.bake, &self.maps, &self.wrinkles, &self.eval);
        vec![
            ("/bake/falloff_power", b.falloff_power, 0.5, 32.0),
            ("/bake/feather", b.feather, 0.0, 0.25),
            (
                "/bake/poisson_iterations",
                b.poisson_iterations as f64,
                1.0,
                2000.0,
            ),
            (
                "/bake/poisson_screen",
                b.poisson_screen as f64,
                0.0001,
                10.0,
            ),
            ("/bake/depth_bias", b.depth_bias, 0.0, 1.0),
            ("/maps/detail_strength", m.detail_strength as f64, 0.0, 10.0),
            (
                "/maps/normal_strength",
                m.normal_strength as f64,
                0.0,
                100.0,
            ),
            ("/maps/pore_strength", m.pore_strength as f64, 0.0, 4.0),
            ("/maps/pore_size", m.pore_size as f64, 0.25, 4.0),
            ("/maps/lip_creases", m.lip_creases as f64, 0.0, 4.0),
            ("/maps/micro_roughness", m.micro_roughness as f64, 0.0, 4.0),
            ("/maps/thickness_depth", m.thickness_depth, 0.05, 4.0),
            (
                "/wrinkles/normal_strength",
                w.normal_strength as f64,
                0.0,
                100.0,
            ),
            ("/wrinkles/noise_floor", w.noise_floor as f64, 0.0, 1.0),
            ("/wrinkles/albedo_range", w.albedo_range as f64, 0.01, 1.0),
            ("/wrinkles/albedo_floor", w.albedo_floor as f64, 0.0, 1.0),
            ("/wrinkles/mask_gain", w.mask_gain as f64, 0.25, 4.0),
            ("/eval/max_clipped", e.max_clipped, 0.0, 1.0),
            ("/eval/max_exposure_stops", e.max_exposure_stops, 0.0, 8.0),
            (
                "/eval/max_white_balance_stops",
                e.max_white_balance_stops,
                0.0,
                8.0,
            ),
            ("/eval/matched_tolerance", e.matched_tolerance, 1.0, 16.0),
            ("/eval/max_shading_stops", e.max_shading_stops, 0.0, 8.0),
            ("/eval/max_shadowed", e.max_shadowed, 0.0, 1.0),
            (
                "/eval/min_relative_sharpness",
                e.min_relative_sharpness,
                0.0,
                1.0,
            ),
            (
                "/eval/min_pixels_per_texel",
                e.min_pixels_per_texel,
                0.0,
                16.0,
            ),
            (
                "/eval/min_expression_delta",
                e.min_expression_delta,
                0.0,
                1.0,
            ),
            ("/eval/min_face_coverage", e.min_face_coverage, 0.0, 1.0),
            ("/eval/min_coverage", e.min_coverage, 0.0, 1.0),
            ("/eval/max_seam_ratio", e.max_seam_ratio, 1.0, 100.0),
            ("/eval/min_pore_energy", e.min_pore_energy, 0.0, 1.0),
            ("/eval/min_lip_overlap", e.min_lip_overlap, 0.0, 1.0),
            ("/eval/min_wrinkle_snr", e.min_wrinkle_snr, 0.0, 1000.0),
            (
                "/refine/max_iterations",
                self.refine.max_iterations as f64,
                1.0,
                32.0,
            ),
        ]
    }

    /// The index of the exposure reference view.
    pub fn reference_view(&self) -> usize {
        let want = self
            .bake
            .reference
            .clone()
            .unwrap_or_else(|| "front".into());
        self.views.iter().position(|v| v.key() == want).unwrap_or(0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn minimal() -> &'static str {
        r#"{ "mesh": { "src": "head.glb" }, "views": [ { "angle": "front", "image": "front.png" } ] }"#
    }

    #[test]
    fn minimal_recipe_is_clean() {
        let r = parse(minimal()).unwrap();
        assert!(r.check().is_empty(), "{:?}", r.check());
        assert_eq!(r.resolution, Resolution(2048));
        assert_eq!(r.views[0].key(), "front");
    }

    #[test]
    fn named_resolutions_parse() {
        let text = minimal().replacen('{', r#"{ "resolution": "4k","#, 1);
        assert_eq!(parse(&text).unwrap().resolution, Resolution(4096));
    }

    #[test]
    fn parse_errors_carry_a_pointer() {
        let e = parse(r#"{ "mesh": { "src": "a.glb" }, "views": [ { "angle": "frnt" } ] }"#)
            .unwrap_err();
        assert_eq!(e[0].path, "/views/0/angle");
    }

    #[test]
    fn typos_get_a_ready_patch() {
        let text = r#"{
          "resolution": 3000,
          "mesh": { "src": "head.glb" },
          "views": [ { "angle": "front", "image": "f.png" } ],
          "expressions": [ { "name": "smile", "image": "s.png", "view": "frnt",
                             "weights": { "mouthSmileLeftt": 1 } } ]
        }"#;
        let issues = parse(text).unwrap().check();
        let find = |code: &str| issues.iter().find(|i| i.code == code).unwrap();
        assert_eq!(
            find("bad_resolution").suggested_fix,
            r#"[{"op":"replace","path":"/resolution","value":4096}]"#
        );
        assert!(find("unknown_blendshape")
            .suggested_fix
            .contains("/expressions/0/weights/mouthSmileLeft\""));
        let v = find("unknown_view");
        assert_eq!(v.path, "/expressions/0/view");
        assert!(v.suggested_fix.contains("\"front\""));
    }

    #[test]
    fn out_of_range_numbers_get_clamped() {
        let text = minimal().replacen(
            '{',
            r#"{ "bake": { "feather": 0.9 }, "refine": { "max_iterations": 0 },"#,
            1,
        );
        let issues = parse(&text).unwrap().check();
        let find = |path: &str| issues.iter().find(|i| i.path == path).unwrap();
        assert_eq!(find("/bake/feather").code, "out_of_range");
        assert_eq!(
            find("/bake/feather").suggested_fix,
            r#"[{"op":"replace","path":"/bake/feather","value":0.25}]"#
        );
        assert!(find("/refine/max_iterations")
            .suggested_fix
            .contains(r#""value":1}"#));
    }

    #[test]
    fn focal_length_gives_the_fov() {
        let v = ViewSpec {
            focal_mm: Some(85.0),
            ..Default::default()
        };
        assert!((v.fov() - 16.07).abs() < 0.01, "{}", v.fov());
    }
}
