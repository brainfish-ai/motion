//! The self-check report: per-part geometry facts, camera framing and a
//! list of diagnostics, each with a node, a JSON Pointer, a severity, a
//! stable code and a concrete fix.

use motion_sdk_spec::{Issue, Severity};
use schemars::JsonSchema;
use serde::{Deserialize, Serialize};
use serde_json::Value;

/// Result of self-checking a scene at one time. Deterministic: the same
/// scene gives the same report on any machine and thread count.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SelfCheckReport {
    /// No errors: the scene validates and nothing blocks the shot.
    /// Warnings may remain.
    pub ok: bool,
    /// Scene time the spatial and camera checks ran at, in seconds.
    pub t: f64,
    pub summary: SelfCheckSummary,
    /// The camera at `t` and what it sees (absent when the scene does not
    /// validate).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub camera: Option<CameraCheck>,
    /// One entry per mesh node, in node order.
    pub parts: Vec<PartCheck>,
    /// Geometry, placement, framing and lighting problems: errors first,
    /// then warnings, each in node order.
    pub diagnostics: Vec<Diagnostic>,
    /// Final-mode validation issues of the scene document.
    pub validation: Vec<Issue>,
}

/// Counts over the whole scene.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct SelfCheckSummary {
    /// Mesh nodes checked.
    pub parts: u32,
    /// Distinct geometries analysed (parts sharing a geometry share one).
    pub meshes: u32,
    /// Triangles over all distinct geometries.
    pub triangles: u64,
    /// Parts whose mesh is closed (every edge shared by exactly two
    /// consistently wound faces).
    pub watertight: u32,
    /// Parts whose mesh has holes or bad edges and is not a surface by
    /// design.
    pub open: u32,
    /// Visible parts at least partly inside the frame.
    pub in_frame: u32,
    pub errors: u32,
    pub warnings: u32,
}

/// One mesh node.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct PartCheck {
    pub node: String,
    /// JSON Pointer to the node, e.g. `/nodes/table_top`. Nodes generated
    /// by prefabs and repeats point at the node that made them.
    pub path: String,
    /// Geometry kind, e.g. `box` or `model`.
    pub geometry: String,
    /// Copies drawn by `mesh.instances` (spatial checks skip instanced
    /// nodes).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub instances: Option<u32>,
    /// Drawn at `t` (visible, not fully transparent).
    pub visible: bool,
    /// Animated around `t` (position, rotation or scale change), so
    /// resting checks and position fixes are skipped.
    pub moving: bool,
    /// Topology of the mesh in its own space (absent when the geometry
    /// could not be built, e.g. a missing model file).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub mesh: Option<MeshCheck>,
    /// Placement in the world at `t`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub world: Option<WorldCheck>,
    /// Where it lands in the frame at `t`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub framing: Option<FramingCheck>,
}

/// Tier 1: topology from a welded edge map.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct MeshCheck {
    /// Vertices after welding equal positions.
    pub vertices: u32,
    /// Triangles kept (finite and with area).
    pub triangles: u32,
    /// Closed: no boundary, non-manifold or inconsistently wound edges.
    pub watertight: bool,
    /// Open by design (plane, terrain, blade, 2D shape, hair): holes and
    /// volume are not reported as problems.
    pub surface: bool,
    /// Edges used by one triangle: the rims of holes.
    pub boundary_edges: u32,
    /// Edges used by three or more triangles.
    pub non_manifold_edges: u32,
    /// Edges whose two faces wind the same way along them (one is flipped).
    pub inconsistent_edges: u32,
    /// Triangles dropped for repeated vertices, no area or bad indices.
    pub degenerate_triangles: u32,
    /// Vertices with NaN or infinite coordinates.
    pub non_finite_vertices: u32,
    /// Separate connected pieces.
    pub components: u32,
    /// Handles of a closed mesh (0 for a sphere or box, 1 for a torus).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub genus: Option<i64>,
    /// Signed volume in the geometry's own units (closed meshes only;
    /// negative when the faces point inward).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume: Option<f64>,
    /// Surface area in the geometry's own units.
    pub surface_area: f64,
}

/// Placement in world space.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct WorldCheck {
    /// World axis-aligned bounds of the mesh.
    pub bbox_min: [f64; 3],
    pub bbox_max: [f64; 3],
    /// `bbox_max - bbox_min`: width, height and depth in metres.
    pub size: [f64; 3],
    /// Signed volume in cubic metres, for closed meshes (negative means
    /// the faces point inward).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub volume: Option<f64>,
    /// Surface area in square metres.
    pub surface_area: f64,
    /// A point on the first hole's rim, for open meshes that should be
    /// closed.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub open_at: Option<[f64; 3]>,
    /// Distance from the bottom of the part's object down to what holds it
    /// up, when it rests on something within reach.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub floating_gap: Option<f64>,
}

/// Where a part lands in the frame.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct FramingCheck {
    /// Share of the part's screen bounds inside the frame, 0..1.
    pub in_frame_pct: f64,
    /// Share of the frame the part's screen bounds cover, 0..1 (rough: the
    /// projected box, not the silhouette).
    pub coverage: f64,
    /// Frame edges the part crosses: `left`, `right`, `top`, `bottom`, and
    /// `near` / `far` when the camera's clipping planes cut it.
    pub clipped_edges: Vec<FrameEdge>,
    /// Entirely behind the camera.
    pub behind_camera: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum FrameEdge {
    Left,
    Right,
    Top,
    Bottom,
    Near,
    Far,
}

/// The camera at `t`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct CameraCheck {
    pub position: [f64; 3],
    pub target: [f64; 3],
    /// Vertical field of view in degrees (perspective).
    pub fov: f64,
    pub near: f64,
    pub far: f64,
    /// Visible parts at least partly in frame.
    pub parts_in_frame: u32,
    /// The part the ray through the centre of the frame hits first.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub center_hit: Option<String>,
    /// Distance to that hit, in metres.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub center_distance: Option<f64>,
    /// A closed part the camera sits inside.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub inside: Option<String>,
}

/// One problem, written for an agent to act on.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
pub struct Diagnostic {
    pub severity: Severity,
    pub code: SelfCheckCode,
    /// JSON Pointer to what to change (`/nodes/<id>`, `/camera`,
    /// `/lighting`).
    pub path: String,
    /// The node it is about.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub node: Option<String>,
    /// The other node involved (clipping, gaps, occlusion, support).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub other: Option<String>,
    pub message: String,
    /// A concrete correction.
    pub suggested_fix: String,
    /// World point where it happens (a hole's rim, a crossing, a gap).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub at: Option<[f64; 3]>,
    /// The fix as RFC 6902 operations, when it is a plain edit.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub patch: Option<Vec<Value>>,
}

/// Stable diagnostic codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case")]
pub enum SelfCheckCode {
    /// The scene does not validate, so nothing else was checked.
    InvalidScene,
    /// A `focus` id is not a node of the scene.
    UnknownFocus,
    /// A transform evaluates to NaN or infinity.
    NonFiniteTransform,
    /// A scale of zero (or a flattening rotation) collapses the mesh.
    DegenerateTransform,
    /// The geometry could not be built (e.g. a model file is missing).
    MissingMesh,
    /// A model has holes: boundary edges where it should be closed.
    OpenMesh,
    /// Edges shared by three or more faces.
    NonManifoldMesh,
    /// Neighbouring faces wind in opposite directions.
    InconsistentWinding,
    /// A closed mesh's faces point inward (negative volume).
    InsideOut,
    /// Triangles with no area, repeated vertices or non-finite positions.
    DegenerateTriangles,
    /// An object hovers just above the surface below it.
    Floating,
    /// An object sinks into the ground.
    BelowGround,
    /// Two separate objects pass through each other, or one is hidden
    /// inside the other.
    Clipping,
    /// Two separate objects almost touch: a sliver of light shows between
    /// them.
    NearGap,
    /// No visible part is in frame.
    NothingInFrame,
    /// A focus node is entirely out of frame.
    OutOfFrame,
    /// A focus node is cut by a frame edge.
    Cropped,
    /// A focus node covers a tiny share of the frame.
    SubjectTooSmall,
    /// Another part blocks the camera's view of a focus node.
    SubjectOccluded,
    /// The camera's near plane cuts into a part.
    NearClipped,
    /// The camera sits inside a closed part.
    CameraInsideMesh,
    /// Nothing lights the scene: no lights or rig, no sky, no emissive
    /// material.
    Unlit,
}

impl SelfCheckCode {
    /// The code as written in JSON.
    pub fn as_str(self) -> String {
        serde_json::to_value(self)
            .ok()
            .and_then(|v| v.as_str().map(str::to_owned))
            .unwrap_or_default()
    }
}

impl SelfCheckReport {
    /// Human-readable lines: one per diagnostic, then a summary.
    pub fn to_text(&self) -> String {
        let mut out = String::new();
        for i in &self.validation {
            out.push_str(&format!("{i}\n"));
        }
        for d in &self.diagnostics {
            let sev = match d.severity {
                Severity::Error => "error",
                Severity::Warning => "warning",
            };
            let who = match (&d.node, &d.other) {
                (Some(n), Some(o)) => format!(" {n} / {o}"),
                (Some(n), None) => format!(" {n}"),
                _ => String::new(),
            };
            out.push_str(&format!(
                "{sev}[{}]{who} at `{}`: {}\n  fix: {}\n",
                d.code.as_str(),
                d.path,
                d.message,
                d.suggested_fix
            ));
        }
        let s = &self.summary;
        out.push_str(&format!(
            "{}: {} part(s), {} mesh(es), {} triangle(s), {} watertight, {} open, {} in frame; {} error(s), {} warning(s)\n",
            if self.ok { "ok" } else { "failed" },
            s.parts,
            s.meshes,
            s.triangles,
            s.watertight,
            s.open,
            s.in_frame,
            s.errors,
            s.warnings
        ));
        out
    }
}
