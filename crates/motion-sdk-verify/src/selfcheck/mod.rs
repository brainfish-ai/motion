//! Agent self-check: a structured report on what a scene will actually
//! show, computed on the CPU without a GPU.
//!
//! - **Tier 1, topology** (per distinct geometry): welded vertex and
//!   triangle counts, watertightness, boundary, non-manifold and flipped
//!   edges with a point on the first hole, connected components, genus,
//!   signed volume, surface area and bounds.
//! - **Tier 2, placement and camera** (per part, at one time): world
//!   bounds, broken transforms, objects floating above or sunk below what
//!   should hold them (downward rays), separate objects passing through
//!   each other (triangle crossings found through per-mesh BVHs) or almost
//!   touching, framing per part (share in frame, coverage, cut edges), the
//!   centre ray, focus nodes that are out of frame, cropped, tiny or
//!   blocked, and scenes nothing lights.
//!
//! Every diagnostic names the node, a JSON Pointer, a severity, a stable
//! code and a fix, with an RFC 6902 patch when the fix is a plain edit.
//! Independent work (building and analysing geometries, per-part and
//! per-pair checks) runs on the thread pool; results are collected in a
//! fixed order, so the report does not depend on the thread count.
//!
//! Triangles come from a [`MeshSource`], so this crate stays free of the
//! renderer: the CLI passes the renderer's own geometry builder.

mod bvh;
mod report;
mod spatial;
mod topology;

pub use report::*;

use std::collections::BTreeMap;
use std::sync::Arc;

use glam::{Mat3, Mat4, Vec3};
use motion_sdk_core::{CameraState, Evaluator, FrameState};
use motion_sdk_spec::{validate_str, Geometry, Mode, Scene, Severity};
use serde_json::json;

use bvh::Aabb;
use topology::Topology;

/// Triangles of one geometry in its own space.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TriangleMesh {
    pub positions: Vec<[f32; 3]>,
    pub indices: Vec<u32>,
}

/// Builds the triangles of a geometry as the renderer would draw them.
/// Called once per distinct geometry, from several threads.
pub trait MeshSource: Sync {
    fn mesh(&self, geometry: &Geometry) -> Result<TriangleMesh, String>;
}

impl<F> MeshSource for F
where
    F: Fn(&Geometry) -> Result<TriangleMesh, String> + Sync,
{
    fn mesh(&self, geometry: &Geometry) -> Result<TriangleMesh, String> {
        self(geometry)
    }
}

/// What to check.
#[derive(Debug, Clone, Default)]
pub struct SelfCheckOptions {
    /// Scene time in seconds for placement and framing.
    pub t: f64,
    /// Nodes that must be well framed (with their children): warnings when
    /// they are out of frame, cropped, tiny or blocked.
    pub focus: Vec<String>,
}

/// Below this much work (in units of one cheap per-item check) a loop
/// stays on the calling thread: handing out tiny jobs costs more than it
/// saves on small scenes.
const PAR_MIN_WORK: usize = 512;

/// `items.map(f)` in order, on the thread pool when there is enough work
/// (`cost` is the estimated work per item, in cheap-check units).
fn map_ordered<T, R>(items: &[T], cost: usize, f: impl Fn(&T) -> R + Sync + Send) -> Vec<R>
where
    T: Sync,
    R: Send,
{
    use rayon::prelude::*;
    if items.len() > 1 && items.len().saturating_mul(cost) >= PAR_MIN_WORK {
        items.par_iter().map(f).collect()
    } else {
        items.iter().map(f).collect()
    }
}

/// Validate `json` (final mode) and self-check it.
pub fn self_check_str(
    json: &str,
    meshes: &dyn MeshSource,
    opts: &SelfCheckOptions,
) -> SelfCheckReport {
    let v = validate_str(json, Mode::Final);
    let validation = v.report.issues.clone();
    let mut report = match v.renderable() {
        Some(scene) => self_check(scene, meshes, opts),
        None => {
            let first = v
                .report
                .errors()
                .next()
                .map(|i| format!(": {} at `{}`", i.message, i.path))
                .unwrap_or_default();
            SelfCheckReport {
                ok: false,
                t: opts.t,
                summary: SelfCheckSummary::default(),
                camera: None,
                parts: Vec::new(),
                diagnostics: vec![Diagnostic {
                    severity: Severity::Error,
                    code: SelfCheckCode::InvalidScene,
                    path: String::new(),
                    node: None,
                    other: None,
                    message: format!("the scene does not validate{first}"),
                    suggested_fix: "fix the validation errors listed in `validation` first".into(),
                    at: None,
                    patch: None,
                }],
                validation: Vec::new(),
            }
        }
    };
    report.validation = validation;
    finish(&mut report);
    report
}

/// Self-check an already validated scene: [`analyze_meshes`] then
/// [`self_check_with`].
pub fn self_check(
    scene: &Scene,
    meshes: &dyn MeshSource,
    opts: &SelfCheckOptions,
) -> SelfCheckReport {
    self_check_with(scene, &analyze_meshes(scene, meshes), opts)
}

/// Tier 1 for every distinct geometry of a scene, built and analysed on the
/// thread pool. Reuse it to check the same scene at several times.
pub struct MeshAnalysis {
    topo: BTreeMap<String, Result<Arc<Topology>, String>>,
}

impl MeshAnalysis {
    /// Distinct geometries analysed (including ones that failed to build).
    pub fn len(&self) -> usize {
        self.topo.len()
    }

    pub fn is_empty(&self) -> bool {
        self.topo.is_empty()
    }
}

fn geometry_key(g: &Geometry) -> String {
    serde_json::to_string(g).unwrap_or_default()
}

/// Build and analyse (Tier 1) each distinct geometry of `scene`'s mesh nodes.
pub fn analyze_meshes(scene: &Scene, meshes: &dyn MeshSource) -> MeshAnalysis {
    let expanded = scene.expanded();
    let mut keys: BTreeMap<String, &Geometry> = BTreeMap::new();
    for node in expanded.nodes.values() {
        if let Some(mesh) = &node.mesh {
            keys.entry(geometry_key(&mesh.geometry))
                .or_insert(&mesh.geometry);
        }
    }
    let geometries: Vec<(&String, &&Geometry)> = keys.iter().collect();
    let built = map_ordered(&geometries, PAR_MIN_WORK, |(_, g)| {
        meshes.mesh(g).map(|m| Arc::new(topology::analyze(&m)))
    });
    MeshAnalysis {
        topo: geometries
            .iter()
            .map(|(k, _)| (*k).clone())
            .zip(built)
            .collect(),
    }
}

/// Tier 2 (placement and camera at `opts.t`) over a [`MeshAnalysis`] of the
/// same scene.
pub fn self_check_with(
    scene: &Scene,
    analysis: &MeshAnalysis,
    opts: &SelfCheckOptions,
) -> SelfCheckReport {
    let expanded = scene.expanded();
    let mut eval = Evaluator::new(scene);
    let graph = eval.graph().clone();
    let duration = scene.timeline.duration.max(0.0);
    let t = if opts.t.is_finite() {
        opts.t.clamp(0.0, duration.max(0.0))
    } else {
        0.0
    };
    // A looping timeline is back at its first pose exactly at `duration`.
    let at = |t: f64| {
        if duration > 0.0 && (t - duration).abs() < 1e-9 {
            duration - 1e-6
        } else {
            t
        }
    };
    let mut frame = FrameState::default();
    let mut before = FrameState::default();
    let mut after = FrameState::default();
    let step = 1.0 / 30.0;
    eval.evaluate_into(at((t - step).max(0.0)), &mut before);
    eval.evaluate_into(at((t + step).min(duration)), &mut after);
    eval.evaluate_into(at(t), &mut frame);

    let mut part_nodes = Vec::new();
    for i in 0..graph.len() {
        let Some(node) = graph.node(&expanded, i as _) else {
            continue;
        };
        let Some(mesh) = &node.mesh else { continue };
        part_nodes.push((i, geometry_key(&mesh.geometry)));
    }
    let missing: Result<Arc<Topology>, String> = Err("not analysed".into());
    let topo: BTreeMap<&String, &Result<Arc<Topology>, String>> = part_nodes
        .iter()
        .map(|(_, k)| (k, analysis.topo.get(k).unwrap_or(&missing)))
        .collect();

    let mut diagnostics = Vec::new();
    let mut parts: Vec<spatial::Part> = Vec::with_capacity(part_nodes.len());
    let mut reported: BTreeMap<&String, usize> = BTreeMap::new();
    let mut failed: BTreeMap<&String, ()> = BTreeMap::new();
    for (i, key) in &part_nodes {
        let i = *i;
        let node = graph.node(&expanded, i as _).expect("mesh node");
        let mesh = node.mesh.as_ref().expect("mesh");
        let id = graph.ids[i].clone();
        let world = frame.world[i];
        let finite = world.is_finite();
        let det = Mat3::from_mat4(world).determinant();
        let moving = differs(&before.world[i], &world) || differs(&after.world[i], &world);
        let visible = frame.world_visible[i] && frame.world_opacity[i] > 0.01;
        let kind = geometry_kind(&mesh.geometry);
        let surface = matches!(kind, "plane" | "terrain" | "blade" | "shape" | "hair");
        let instances = mesh
            .instances
            .as_ref()
            .map(|inst| inst.count().min(u32::MAX as u64) as u32);
        let path = node_path(scene, &id);
        let shape = topo[key].as_ref().ok().map(Arc::clone);
        if let Err(e) = &topo[key] {
            if !failed.contains_key(e) {
                let users = part_nodes
                    .iter()
                    .filter(|(_, k)| topo[k].as_ref().err() == Some(e))
                    .count();
                failed.insert(e, ());
                diagnostics.push(diag(
                    Severity::Warning,
                    SelfCheckCode::MissingMesh,
                    &path,
                    &id,
                    format!(
                        "`{id}`'s {kind} geometry could not be built{}: {e}",
                        match users {
                            1 => String::new(),
                            n => format!(" (nor for the {} other parts that use it)", n - 1),
                        }
                    ),
                    "check the geometry's parameters, or the model's `src` path (relative to the scene file)".into(),
                ));
            }
        }
        if !finite {
            diagnostics.push(diag(
                Severity::Error,
                SelfCheckCode::NonFiniteTransform,
                &path,
                &id,
                format!("`{id}`'s world transform is not finite at t = {t:.2}"),
                "look for a zero scale on a parent, or a NaN produced by an expression or a constraint".into(),
            ));
        } else if det.abs() < 1e-12 && visible && !moving && flat_by_authoring(scene, &id) {
            diagnostics.push(diag(
                Severity::Warning,
                SelfCheckCode::DegenerateTransform,
                &path,
                &id,
                format!("`{id}` is scaled flat (zero scale on some axis) and draws nothing"),
                "give every axis of `transform.scale` (and its parents') a non-zero value, or hide it with `visible: false`".into(),
            ));
        }
        if let Some(tp) = &shape {
            let first = *reported.entry(key).or_insert(parts.len());
            // Generated parts (prefabs, library assets) are not the
            // agent's to repair; their numbers are still in `parts`.
            if first == parts.len() && scene.nodes.contains_key(&id) {
                mesh_diagnostics(&mut diagnostics, tp, kind, surface, &id, &path, world, det);
            }
        }
        parts.push(spatial::Part {
            index: i,
            id,
            path,
            kind,
            surface,
            instanced: instances.is_some(),
            instances,
            visible,
            moving,
            finite,
            degenerate: det.abs() < 1e-12,
            world,
            inv: if finite {
                world.inverse()
            } else {
                Mat4::IDENTITY
            },
            det,
            topo: shape,
            aabb: Aabb::EMPTY,
            area: 0.0,
            object: i,
        });
    }

    // World bounds and area need every vertex and triangle: parallel per part.
    let world_facts: Vec<(Aabb, f64)> = map_ordered(&parts, 16, |p| match (&p.topo, p.finite) {
        (Some(t), true) => world_facts(t, p.world),
        _ => (Aabb::EMPTY, 0.0),
    });
    for (p, (aabb, area)) in parts.iter_mut().zip(world_facts) {
        p.aabb = aabb;
        p.area = area;
    }

    let objects = spatial::objects(&graph, &parts);
    for (p, o) in parts.iter_mut().zip(objects) {
        p.object = o;
    }
    let still = CameraState::from_spec(&expanded.camera);
    let cam = |f: &FrameState| f.camera.unwrap_or(still);
    let camera = cam(&frame);
    let camera_moving = [&before, &after].iter().any(|f| {
        let c = cam(f);
        (c.position - camera.position).length() > 1e-5
            || (c.target - camera.target).length() > 1e-5
            || (c.fov - camera.fov).abs() > 1e-4
    });
    let ctx = spatial::Context {
        scene,
        graph: &graph,
        frame: &frame,
        parts: &parts,
        camera,
        camera_moving,
        t,
    };
    let placement = spatial::placement(&ctx, &mut diagnostics);
    let framing = spatial::camera(&ctx, &opts.focus, &mut diagnostics);
    lighting(&expanded, &parts, &mut diagnostics);

    let mut summary = SelfCheckSummary {
        parts: parts.len() as u32,
        meshes: topo.values().filter(|t| t.is_ok()).count() as u32,
        triangles: topo
            .values()
            .filter_map(|t| t.as_ref().ok())
            .map(|t| t.triangles.len() as u64)
            .sum(),
        ..Default::default()
    };
    let part_checks: Vec<PartCheck> = parts
        .iter()
        .enumerate()
        .map(|(k, p)| {
            let mesh = p.topo.as_ref().map(|t| MeshCheck {
                vertices: t.positions.len() as u32,
                triangles: t.triangles.len() as u32,
                watertight: t.watertight(),
                surface: p.surface,
                boundary_edges: t.boundary_edges,
                non_manifold_edges: t.non_manifold_edges,
                inconsistent_edges: t.inconsistent_edges,
                degenerate_triangles: t.degenerate_triangles,
                non_finite_vertices: t.non_finite_vertices,
                components: t.components,
                genus: t.genus(),
                volume: t.watertight().then(|| r(t.volume, 6)),
                surface_area: r(t.area, 4),
            });
            if let Some(m) = &mesh {
                if m.watertight {
                    summary.watertight += 1;
                } else if !m.surface {
                    summary.open += 1;
                }
            }
            let world = (p.topo.is_some() && p.finite && !p.aabb.is_empty()).then(|| {
                let t = p.topo.as_ref().expect("topology");
                WorldCheck {
                    bbox_min: r3v(p.aabb.min),
                    bbox_max: r3v(p.aabb.max),
                    size: r3v(p.aabb.size()),
                    volume: t.watertight().then(|| r(t.volume * p.det as f64, 6)),
                    surface_area: r(p.area, 4),
                    open_at: (!p.surface)
                        .then(|| t.open_at.map(|o| r3v(p.world.transform_point3(o))))
                        .flatten(),
                    floating_gap: placement.gaps[k].map(|g| r(g as f64, 4)),
                }
            });
            let framing = framing.parts[k].clone();
            if framing.as_ref().is_some_and(|f| f.in_frame_pct > 0.0) && p.visible {
                summary.in_frame += 1;
            }
            PartCheck {
                node: p.id.clone(),
                path: p.path.clone(),
                geometry: p.kind.to_string(),
                instances: p.instances,
                visible: p.visible,
                moving: p.moving,
                mesh,
                world,
                framing,
            }
        })
        .collect();

    // Errors first, then warnings; scene-wide ones before per-node ones,
    // then in node order (the sort is stable, so ties keep check order).
    let order: BTreeMap<&str, usize> = parts
        .iter()
        .enumerate()
        .map(|(k, p)| (p.id.as_str(), k))
        .collect();
    diagnostics.sort_by_key(|d| {
        (
            d.severity == Severity::Warning,
            d.node.as_deref().and_then(|n| order.get(n).copied()),
        )
    });
    let mut report = SelfCheckReport {
        ok: true,
        t: r(t, 6),
        summary,
        camera: Some(framing.camera),
        parts: part_checks,
        diagnostics,
        validation: Vec::new(),
    };
    finish(&mut report);
    report
}

/// The node's own authored scale is zero on some axis and nothing animates
/// its scale: a zero scale reached by animation (pop-ins, film shots hiding
/// their nodes) is deliberate.
fn flat_by_authoring(scene: &Scene, id: &str) -> bool {
    use motion_sdk_spec::Property;
    let Some(node) = scene.nodes.get(id) else {
        return false;
    };
    let animated = std::iter::once(&scene.timeline)
        .chain(scene.clips.values())
        .flat_map(|t| t.tracks.values())
        .any(|t| t.target == id && matches!(t.property, Property::Scale));
    node.transform.scale.contains(&0.0) && !animated
}

/// Fill in `ok` and the error and warning counts.
fn finish(report: &mut SelfCheckReport) {
    let count = |s: Severity| {
        report
            .diagnostics
            .iter()
            .filter(|d| d.severity == s)
            .count()
            + report.validation.iter().filter(|i| i.severity == s).count()
    };
    report.summary.errors = count(Severity::Error) as u32;
    report.summary.warnings = count(Severity::Warning) as u32;
    report.ok = report.summary.errors == 0;
}

fn differs(a: &Mat4, b: &Mat4) -> bool {
    a.to_cols_array()
        .iter()
        .zip(b.to_cols_array())
        .any(|(x, y)| (x - y).abs() > 1e-5)
}

/// World bounds (from every vertex, not the transformed local box) and
/// world surface area (each triangle's area scaled by the cofactor matrix).
fn world_facts(t: &Topology, world: Mat4) -> (Aabb, f64) {
    let aabb = Aabb::of(t.positions.iter().map(|p| world.transform_point3(*p)));
    let m = Mat3::from_mat4(world).as_dmat3();
    let cof = m.inverse().transpose() * m.determinant();
    // Rotation and uniform scale (almost every node) scale every triangle's
    // area by the same s^2; only non-uniform scale and shear need each one.
    let mtm = m.transpose() * m;
    let s2 = mtm.x_axis.x;
    let similar = [mtm.y_axis.y, mtm.z_axis.z]
        .iter()
        .all(|d| (d - s2).abs() <= s2 * 1e-9)
        && [mtm.y_axis.x, mtm.z_axis.x, mtm.z_axis.y]
            .iter()
            .all(|o| o.abs() <= s2 * 1e-9);
    let area = if similar && s2.is_finite() {
        t.area * s2
    } else if cof.is_finite() {
        t.triangles
            .iter()
            .map(|tri| {
                let [a, b, c] = tri.map(|v| t.positions[v as usize].as_dvec3());
                (cof * (b - a).cross(c - a)).length() * 0.5
            })
            .sum()
    } else {
        0.0
    };
    (aabb, area)
}

#[allow(clippy::too_many_arguments)]
fn mesh_diagnostics(
    out: &mut Vec<Diagnostic>,
    t: &Topology,
    kind: &str,
    surface: bool,
    id: &str,
    path: &str,
    world: Mat4,
    det: f32,
) {
    // Built-in solids are closed by construction; only meshes an agent
    // supplies (models) can be fixed by the agent.
    if kind != "model" {
        return;
    }
    // Exporters leave a few slivers in most models; only many are a problem.
    let slivers = t.degenerate_triangles as usize * 100 > t.triangles.len().max(1);
    if t.non_finite_vertices > 0 || slivers {
        out.push(diag(
            Severity::Warning,
            SelfCheckCode::DegenerateTriangles,
            path,
            id,
            format!(
                "`{id}`'s model has {} degenerate triangle(s) and {} non-finite vertex position(s)",
                t.degenerate_triangles, t.non_finite_vertices
            ),
            "merge duplicate vertices and drop zero-area faces before exporting the model".into(),
        ));
    }
    if surface {
        return;
    }
    let at = t.open_at.map(|o| r3v(world.transform_point3(o)));
    if t.boundary_edges > 0 {
        let mut d = diag(
            Severity::Warning,
            SelfCheckCode::OpenMesh,
            path,
            id,
            format!(
                "`{id}`'s model is not watertight: {} boundary edge(s) leave holes{}",
                t.boundary_edges,
                at.map(|a| format!(", one near [{}, {}, {}]", a[0], a[1], a[2]))
                    .unwrap_or_default()
            ),
            "close the holes (cap open ends, weld the seam vertices) so it reads as a solid, or use a double-sided material if it is a thin shell on purpose".into(),
        );
        d.at = at;
        out.push(d);
    }
    if t.non_manifold_edges > 0 {
        out.push(diag(
            Severity::Warning,
            SelfCheckCode::NonManifoldMesh,
            path,
            id,
            format!(
                "`{id}`'s model has {} edge(s) shared by three or more faces",
                t.non_manifold_edges
            ),
            "split the fins or internal faces into separate pieces, or remove them".into(),
        ));
    }
    if t.inconsistent_edges > 0 {
        out.push(diag(
            Severity::Warning,
            SelfCheckCode::InconsistentWinding,
            path,
            id,
            format!(
                "`{id}`'s model has {} edge(s) between faces that wind in opposite directions: some faces are flipped",
                t.inconsistent_edges
            ),
            "recalculate the normals so every face points outward".into(),
        ));
    }
    if t.watertight() && t.volume * (det as f64) < 0.0 {
        out.push(diag(
            Severity::Warning,
            SelfCheckCode::InsideOut,
            path,
            id,
            format!("`{id}`'s model is inside out: its faces point inward"),
            "reverse the winding of every face (flip normals), or remove a negative scale".into(),
        ));
    }
}

fn lighting(scene: &Scene, parts: &[spatial::Part], out: &mut Vec<Diagnostic>) {
    if !parts.iter().any(|p| p.visible) {
        return;
    }
    let lit = scene
        .lighting
        .all_lights()
        .iter()
        .any(|l| l.intensity() > 0.0)
        || scene.environment.sky.is_some()
        || scene.materials.values().any(|m| {
            let m = m.resolve();
            m.emissive_intensity > 0.0 && m.emissive.r + m.emissive.g + m.emissive.b > 0.0
        });
    if !lit {
        out.push(Diagnostic {
            severity: Severity::Warning,
            code: SelfCheckCode::Unlit,
            path: "/lighting".into(),
            node: None,
            other: None,
            message: "nothing lights the scene: no lights, no rig, no sky and no emissive material, so lit materials render black".into(),
            suggested_fix: "remove `\"rig\": null` to get the default studio rig, or add a light".into(),
            at: None,
            patch: Some(vec![json!({"op": "add", "path": "/lighting/rig", "value": "studio_soft"})]),
        });
    }
}

pub(crate) fn diag(
    severity: Severity,
    code: SelfCheckCode,
    path: &str,
    node: &str,
    message: String,
    suggested_fix: String,
) -> Diagnostic {
    Diagnostic {
        severity,
        code,
        path: path.to_string(),
        node: Some(node.to_string()),
        other: None,
        message,
        suggested_fix,
        at: None,
        patch: None,
    }
}

/// JSON Pointer to `id`, or to the authored node that generated it
/// (`lamps.3.bulb` comes from `lamps`).
fn node_path(scene: &Scene, id: &str) -> String {
    let mut cut = id;
    loop {
        if scene.nodes.contains_key(cut) {
            return format!("/nodes/{}", escape(cut));
        }
        match cut.rfind('.') {
            Some(i) => cut = &cut[..i],
            None => return format!("/nodes/{}", escape(id)),
        }
    }
}

pub(crate) fn escape(s: &str) -> String {
    s.replace('~', "~0").replace('/', "~1")
}

fn geometry_kind(g: &Geometry) -> &'static str {
    match serde_json::to_value(g) {
        Ok(serde_json::Value::Object(m)) => match m.keys().next().map(String::as_str) {
            Some("box") => "box",
            Some("rounded_box") => "rounded_box",
            Some("sphere") => "sphere",
            Some("plane") => "plane",
            Some("cylinder") => "cylinder",
            Some("cone") => "cone",
            Some("blade") => "blade",
            Some("capsule") => "capsule",
            Some("torus") => "torus",
            Some("torus_knot") => "torus_knot",
            Some("icosahedron") => "icosahedron",
            Some("terrain") => "terrain",
            Some("shape") => "shape",
            Some("model") => "model",
            Some("hair") => "hair",
            _ => "geometry",
        },
        _ => "geometry",
    }
}

pub(crate) fn r(v: f64, digits: i32) -> f64 {
    if !v.is_finite() {
        return 0.0;
    }
    let s = 10f64.powi(digits);
    let x = (v * s).round() / s;
    if x == 0.0 {
        0.0
    } else {
        x
    }
}

pub(crate) fn r3v(v: Vec3) -> [f64; 3] {
    [r(v.x as f64, 4), r(v.y as f64, 4), r(v.z as f64, 4)]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    /// Boxes from the unit cube, `{"model": {"src": "open"}}` for a box with
    /// no top, anything else fails to build.
    fn meshes(g: &Geometry) -> Result<TriangleMesh, String> {
        let (cube, size) = match g {
            Geometry::Box { size } => (topology::tests::cube(false), *size),
            Geometry::Model(m) if m.src == "open" => (topology::tests::cube(true), [1.0; 3]),
            _ => return Err("no test mesh".into()),
        };
        Ok(TriangleMesh {
            positions: cube
                .positions
                .iter()
                .map(|p| [p[0] * size[0], p[1] * size[1], p[2] * size[2]])
                .collect(),
            indices: cube.indices,
        })
    }

    fn crate_at(x: f32, y: f32) -> Value {
        json!({"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "transform": {"position": [x, y, 0]}})
    }

    fn scene(nodes: Value) -> Value {
        json!({
            "camera": {"position": [0, 2, 7], "target": [0, 0.5, 0], "fov": 45},
            "ground": {"y": 0},
            "nodes": nodes,
        })
    }

    fn check(scene: &Value, focus: &[&str]) -> SelfCheckReport {
        let opts = SelfCheckOptions {
            t: 0.0,
            focus: focus.iter().map(|s| s.to_string()).collect(),
        };
        self_check_str(&scene.to_string(), &meshes, &opts)
    }

    fn codes(r: &SelfCheckReport) -> Vec<SelfCheckCode> {
        r.diagnostics.iter().map(|d| d.code).collect()
    }

    fn find(r: &SelfCheckReport, code: SelfCheckCode) -> &Diagnostic {
        r.diagnostics
            .iter()
            .find(|d| d.code == code)
            .unwrap_or_else(|| panic!("no {code:?} in {:#?}", r.diagnostics))
    }

    #[test]
    fn clean_scene_has_no_diagnostics() {
        let r = check(
            &scene(json!({"a": crate_at(-1.0, 0.5), "b": crate_at(1.0, 0.5)})),
            &["a"],
        );
        assert!(r.ok && r.diagnostics.is_empty(), "{:#?}", r.diagnostics);
        let a = &r.parts[0];
        let m = a.mesh.as_ref().unwrap();
        assert!(m.watertight && m.components == 1 && m.genus == Some(0));
        assert_eq!((m.vertices, m.triangles), (8, 12));
        let w = a.world.as_ref().unwrap();
        assert_eq!(w.bbox_min, [-1.5, 0.0, -0.5]);
        assert_eq!(w.size, [1.0, 1.0, 1.0]);
        assert_eq!(w.volume, Some(1.0));
        assert_eq!(w.surface_area, 6.0);
        assert_eq!(w.floating_gap, Some(0.0));
        let f = a.framing.as_ref().unwrap();
        assert_eq!(f.in_frame_pct, 100.0);
        assert!(f.clipped_edges.is_empty() && f.coverage > 0.01);
        assert_eq!(r.summary.in_frame, 2);
    }

    #[test]
    fn world_area_follows_rotation_and_scale() {
        let node = |scale: [f32; 3]| {
            json!({"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}},
                   "transform": {"position": [0, 2, 0], "rotation": [30, 45, 10], "scale": scale}})
        };
        let r = check(
            &scene(json!({"u": node([2.0; 3]), "n": node([1.0, 2.0, 3.0])})),
            &[],
        );
        let area = |id: &str| {
            let p = r.parts.iter().find(|p| p.node == id).unwrap();
            p.world.as_ref().unwrap().surface_area
        };
        assert_eq!(area("u"), 24.0);
        assert_eq!(area("n"), 22.0);
    }

    #[test]
    fn floating_part_gets_a_lowering_patch() {
        let r = check(&scene(json!({"a": crate_at(0.0, 0.6)})), &[]);
        let d = find(&r, SelfCheckCode::Floating);
        assert_eq!(d.node.as_deref(), Some("a"));
        assert!(
            d.message.contains("0.100 above the ground"),
            "{}",
            d.message
        );
        let p = &d.patch.as_ref().unwrap()[0];
        assert_eq!(p["path"], "/nodes/a/transform/position");
        assert_eq!(p["value"], json!([0.0, 0.5, 0.0]));
        assert_eq!(r.parts[0].world.as_ref().unwrap().floating_gap, Some(0.1));
    }

    #[test]
    fn floating_on_another_part_names_it() {
        let table = json!({"mesh": {"geometry": {"box": {"size": [3, 0.2, 3]}}}, "transform": {"position": [0, 0.1, 0]}});
        let r = check(
            &scene(json!({"table": table, "cup": crate_at(0.0, 0.75)})),
            &[],
        );
        let d = find(&r, SelfCheckCode::Floating);
        assert_eq!(
            (d.node.as_deref(), d.other.as_deref()),
            (Some("cup"), Some("table"))
        );
        assert_eq!(
            d.patch.as_ref().unwrap()[0]["value"],
            json!([0.0, 0.7, 0.0])
        );
    }

    #[test]
    fn sunk_part_is_raised() {
        let r = check(&scene(json!({"a": crate_at(0.0, 0.3)})), &[]);
        let d = find(&r, SelfCheckCode::BelowGround);
        assert_eq!(
            d.patch.as_ref().unwrap()[0]["value"],
            json!([0.0, 0.5, 0.0])
        );
    }

    #[test]
    fn overlapping_parts_clip_but_one_object_does_not() {
        let r = check(
            &scene(json!({"a": crate_at(0.0, 0.5), "b": crate_at(0.6, 0.5)})),
            &[],
        );
        let d = find(&r, SelfCheckCode::Clipping);
        assert_eq!(
            (d.node.as_deref(), d.other.as_deref()),
            (Some("a"), Some("b"))
        );
        assert!(d.at.is_some());

        let mut b = crate_at(0.6, 0.0);
        b["parent"] = json!("a");
        let r = check(&scene(json!({"a": crate_at(0.0, 0.5), "b": b})), &[]);
        assert!(
            !codes(&r).contains(&SelfCheckCode::Clipping),
            "{:#?}",
            r.diagnostics
        );
    }

    #[test]
    fn buried_part_is_clipping() {
        let small = json!({"mesh": {"geometry": {"box": {"size": [0.2, 0.2, 0.2]}}}, "transform": {"position": [0, 0.5, 0]}});
        let r = check(
            &scene(json!({"a": crate_at(0.0, 0.5), "pebble": small})),
            &[],
        );
        let d = find(&r, SelfCheckCode::Clipping);
        assert_eq!(
            (d.node.as_deref(), d.other.as_deref()),
            (Some("pebble"), Some("a"))
        );
        assert!(d.message.contains("buried"));
    }

    #[test]
    fn near_gap_is_measured_along_the_surfaces() {
        let r = check(
            &scene(json!({"a": crate_at(0.0, 0.5), "b": crate_at(1.01, 0.5)})),
            &[],
        );
        let d = find(&r, SelfCheckCode::NearGap);
        assert!(d.message.contains("0.0100"), "{}", d.message);
        let r = check(
            &scene(json!({"a": crate_at(0.0, 0.5), "b": crate_at(1.0, 0.5)})),
            &[],
        );
        assert!(r.diagnostics.is_empty(), "{:#?}", r.diagnostics);
    }

    #[test]
    fn open_model_reports_where_the_hole_is() {
        let open = json!({"mesh": {"geometry": {"model": {"src": "open"}}}, "transform": {"position": [0, 0.5, 0]}});
        let r = check(&scene(json!({"bucket": open})), &[]);
        let d = find(&r, SelfCheckCode::OpenMesh);
        assert!(d.message.contains("4 boundary edge"), "{}", d.message);
        assert_eq!(d.at.unwrap()[1], 1.0);
        let m = r.parts[0].mesh.as_ref().unwrap();
        assert!(!m.watertight && m.boundary_edges == 4 && m.genus.is_none());
        assert_eq!(r.parts[0].world.as_ref().unwrap().open_at.unwrap()[1], 1.0);
        assert_eq!(r.summary.open, 1);
    }

    #[test]
    fn camera_looking_away_is_an_error_with_a_patch() {
        let mut s = scene(json!({"a": crate_at(0.0, 0.5)}));
        s["camera"]["target"] = json!([0, 2, 20]);
        let r = check(&s, &[]);
        assert!(!r.ok);
        let d = find(&r, SelfCheckCode::NothingInFrame);
        assert_eq!(d.severity, Severity::Error);
        assert_eq!(d.patch.as_ref().unwrap()[0]["path"], "/camera/target");
        assert!(r.parts[0].framing.as_ref().unwrap().behind_camera);
    }

    #[test]
    fn focus_out_of_frame_cropped_and_blocked() {
        let mut s = scene(json!({"a": crate_at(0.0, 0.5), "far": crate_at(30.0, 0.5)}));
        let r = check(&s, &["far", "ghost"]);
        assert_eq!(
            find(&r, SelfCheckCode::OutOfFrame).node.as_deref(),
            Some("far")
        );
        assert_eq!(
            find(&r, SelfCheckCode::UnknownFocus).severity,
            Severity::Error
        );

        s["camera"]["position"] = json!([0, 0.5, 1.6]);
        let r = check(&s, &["a"]);
        assert!(find(&r, SelfCheckCode::Cropped)
            .message
            .contains("top, bottom"));

        let s = scene(json!({"front": crate_at(0.0, 0.5), "back": crate_at(0.0, 0.5)}));
        let mut s = s;
        s["nodes"]["back"]["transform"]["position"] = json!([0, 0.5, -4]);
        let r = check(&s, &["back"]);
        let d = find(&r, SelfCheckCode::SubjectOccluded);
        assert_eq!(d.other.as_deref(), Some("front"));
    }

    #[test]
    fn broken_transforms_camera_inside_and_unlit() {
        let mut flat = crate_at(0.0, 0.5);
        flat["transform"]["scale"] = json!([1, 0, 1]);
        let mut s = scene(json!({"flat": flat, "a": crate_at(2.0, 0.5)}));
        s["lighting"] = json!({"rig": null});
        let r = check(&s, &[]);
        assert_eq!(
            find(&r, SelfCheckCode::DegenerateTransform).node.as_deref(),
            Some("flat")
        );
        assert_eq!(
            find(&r, SelfCheckCode::Unlit).patch.as_ref().unwrap()[0]["value"],
            "studio_soft"
        );

        let mut s = scene(json!({"a": crate_at(0.0, 0.5)}));
        s["camera"]["position"] = json!([0.1, 0.5, 0.1]);
        let r = check(&s, &[]);
        assert_eq!(r.camera.as_ref().unwrap().inside.as_deref(), Some("a"));
        find(&r, SelfCheckCode::CameraInsideMesh);
    }

    #[test]
    fn invalid_scene_reports_validation() {
        let r = self_check_str("{\"nodes\": 3}", &meshes, &SelfCheckOptions::default());
        assert!(!r.ok);
        assert_eq!(r.diagnostics[0].code, SelfCheckCode::InvalidScene);
        assert!(!r.validation.is_empty());
    }

    #[test]
    fn thread_count_does_not_change_the_report() {
        let mut nodes = serde_json::Map::new();
        for i in 0..900 {
            let (x, z) = ((i % 30) as f32 * 1.5 - 22.0, (i / 30) as f32 * -1.5);
            let y = if i % 7 == 0 { 0.62 } else { 0.5 };
            nodes.insert(
                format!("c{i}"),
                json!({"mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "transform": {"position": [x, y, z]}}),
            );
        }
        nodes.insert("open".into(), json!({"mesh": {"geometry": {"model": {"src": "open"}}}, "transform": {"position": [0.4, 0.7, 0.3]}}));
        let s = scene(Value::Object(nodes));
        let run = |threads| {
            let pool = rayon::ThreadPoolBuilder::new()
                .num_threads(threads)
                .build()
                .unwrap();
            pool.install(|| serde_json::to_string(&check(&s, &[])).unwrap())
        };
        let one = run(1);
        assert_eq!(one, run(4));
        assert!(one.contains("\"floating\"") && one.contains("\"clipping\""));
    }
}
