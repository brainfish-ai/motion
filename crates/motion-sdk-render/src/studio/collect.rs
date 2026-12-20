//! The evaluated scene as plain triangle meshes: one structure-of-arrays
//! mesh per distinct geometry and one [`Draw`] per visible mesh node or
//! instance, with world matrices at time `t`. Shared by the studio preview
//! and the `.glb` export.

use std::collections::HashMap;
use std::path::Path;

use glam::{Mat4, Vec3};
use motion_sdk_core::Evaluator;
use motion_sdk_spec::{Geometry, MaterialPreset, Scene};

use crate::geometry::MeshData;

/// One mesh as separate contiguous streams.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct SoaMesh {
    pub positions: Vec<[f32; 3]>,
    pub normals: Vec<[f32; 3]>,
    pub uvs: Vec<[f32; 2]>,
    pub triangles: Vec<[u32; 3]>,
}

impl SoaMesh {
    pub fn from_mesh_data(m: &MeshData) -> Self {
        let n = m.vertices.len();
        let mut out = SoaMesh {
            positions: Vec::with_capacity(n),
            normals: Vec::with_capacity(n),
            uvs: Vec::with_capacity(n),
            triangles: m
                .indices
                .chunks_exact(3)
                .filter(|t| t.iter().all(|&i| (i as usize) < n))
                .map(|t| [t[0], t[1], t[2]])
                .collect(),
        };
        for v in &m.vertices {
            out.positions.push(v.position);
            out.normals.push(v.normal);
            out.uvs.push(v.uv);
        }
        out
    }

    /// Local bounds, or `None` without vertices.
    pub fn bounds(&self) -> Option<(Vec3, Vec3)> {
        let mut it = self.positions.iter().map(|&p| Vec3::from(p));
        let first = it.next()?;
        Some(it.fold((first, first), |(lo, hi), p| (lo.min(p), hi.max(p))))
    }
}

/// A resolved material, colours in linear light.
#[derive(Debug, Clone, PartialEq)]
pub struct SceneMaterial {
    pub name: String,
    pub color: [f32; 4],
    pub metalness: f32,
    pub roughness: f32,
    pub emissive: [f32; 3],
}

/// One placed copy of a mesh.
#[derive(Debug, Clone, PartialEq)]
pub struct Draw {
    /// The scene node it comes from (instances share their node's id).
    pub node: String,
    /// Index into [`SceneMeshes::meshes`].
    pub mesh: usize,
    /// Index into [`SceneMeshes::materials`].
    pub material: usize,
    pub world: Mat4,
}

#[derive(Debug, Clone, Default)]
pub struct SceneMeshes {
    pub meshes: Vec<SoaMesh>,
    /// A readable name per mesh (geometry kind or model source).
    pub mesh_names: Vec<String>,
    /// Local bounds per mesh.
    pub mesh_bounds: Vec<(Vec3, Vec3)>,
    pub materials: Vec<SceneMaterial>,
    pub draws: Vec<Draw>,
    /// Models that failed to load (their nodes are left out).
    pub warnings: Vec<String>,
}

enum Source<'a> {
    Shape(&'a Geometry),
    Model {
        src: &'a str,
        mesh: Option<&'a str>,
        fit: Option<f32>,
    },
}

impl SceneMeshes {
    /// Every visible mesh of `scene` at time `t`. glTF model paths resolve
    /// against `base` (the scene's directory). Natively, distinct
    /// geometries and model files are built on scoped threads; the result
    /// does not depend on how many.
    pub fn collect(scene: &Scene, t: f64, base: Option<&Path>) -> Self {
        let expanded = scene.expanded();
        let mut evaluator = Evaluator::new(scene);
        let frame = evaluator.evaluate(t);
        let graph = evaluator.graph();

        let mut out = SceneMeshes::default();
        let mut sources: Vec<Source<'_>> = Vec::new();
        let mut by_key: HashMap<String, usize> = HashMap::new();
        let mut materials: HashMap<String, usize> = HashMap::new();
        let mut placed: Vec<Draw> = Vec::new();
        let mut scratch = Vec::new();
        for (i, id) in graph.ids.iter().enumerate() {
            let Some(node) = expanded.nodes.get(id) else {
                continue;
            };
            let Some(mesh) = node.mesh.as_ref() else {
                continue;
            };
            if node.overlay || !frame.world_visible[i] || frame.world_opacity[i] <= 0.01 {
                continue;
            }
            let (key, source) = match &mesh.geometry {
                Geometry::Model(m) => (
                    format!("model:{}#{:?}#{:?}", m.src.trim(), m.mesh, m.fit),
                    Source::Model {
                        src: m.src.trim(),
                        mesh: m.mesh.as_deref(),
                        fit: m.fit,
                    },
                ),
                g => (format!("{g:?}"), Source::Shape(g)),
            };
            let mesh_index = *by_key.entry(key).or_insert_with(|| {
                sources.push(source);
                sources.len() - 1
            });

            let resolved = match mesh.material.as_deref() {
                Some(k) => match k.strip_prefix("preset:") {
                    Some(p) => MaterialPreset::from_name(p).map(MaterialPreset::params),
                    None => expanded.materials.get(k).map(|m| m.resolve()),
                },
                None => None,
            }
            .unwrap_or_default();
            let color = frame.local[i].color.unwrap_or(resolved.color);
            let base_color = crate::linear(color);
            let emissive = crate::linear(resolved.emissive);
            let name = mesh.material.clone().unwrap_or_else(|| "default".into());
            let mut material = |tint: [f32; 3]| {
                let m = SceneMaterial {
                    name: name.clone(),
                    color: [
                        base_color[0] * tint[0],
                        base_color[1] * tint[1],
                        base_color[2] * tint[2],
                        (base_color[3] * resolved.opacity).clamp(0.0, 1.0),
                    ],
                    metalness: resolved.metalness,
                    roughness: resolved.roughness,
                    emissive: [0, 1, 2].map(|k| emissive[k] * resolved.emissive_intensity),
                };
                let key = format!("{m:?}");
                *materials.entry(key).or_insert_with(|| {
                    out.materials.push(m);
                    out.materials.len() - 1
                })
            };

            let world = frame.world[i];
            match &mesh.instances {
                Some(inst) => {
                    let terrain = |id: &str| match expanded.nodes.get(id)?.mesh.as_ref()?.geometry {
                        Geometry::Terrain(ref t) => Some(t),
                        _ => None,
                    };
                    inst.expand_with(expanded.seed, terrain, &mut scratch);
                    let moving = frame.path_instances(i as u32);
                    for (k, it) in scratch.iter().enumerate() {
                        let local = moving.and_then(|m| m.get(k)).copied().unwrap_or_else(|| {
                            motion_sdk_core::graph::trs(
                                it.position.into(),
                                it.rotation.into(),
                                it.scale.into(),
                            )
                        });
                        let tint = it
                            .color
                            .map(|c| {
                                let l = crate::linear(c);
                                [l[0], l[1], l[2]]
                            })
                            .unwrap_or([1.0; 3]);
                        placed.push(Draw {
                            node: id.clone(),
                            mesh: mesh_index,
                            material: material(tint),
                            world: world * local,
                        });
                    }
                }
                None => placed.push(Draw {
                    node: id.clone(),
                    mesh: mesh_index,
                    material: material([1.0; 3]),
                    world,
                }),
            }
        }

        // Each model file once, then each distinct geometry.
        let mut files: Vec<&str> = sources
            .iter()
            .filter_map(|s| match s {
                Source::Model { src, .. } => Some(*src),
                Source::Shape(_) => None,
            })
            .collect();
        files.sort_unstable();
        files.dedup();
        let base = base.unwrap_or(Path::new("."));
        let models = super::par_map(&files, |src| load_model(src, base));
        let built = super::par_map(&sources, |s| match s {
            Source::Shape(g) => Ok(SoaMesh::from_mesh_data(&crate::geometry::build(g))),
            Source::Model { src, mesh, fit } => {
                let at = files.binary_search(src).unwrap_or(0);
                match &models[at] {
                    Ok(model) => Ok(SoaMesh::from_mesh_data(&model.select(*mesh, *fit))),
                    Err(e) => Err(e.clone()),
                }
            }
        });

        let mut remap = vec![None; sources.len()];
        for ((source, mesh), slot) in sources.iter().zip(built).zip(&mut remap) {
            let mesh = match mesh {
                Ok(m) => m,
                Err(e) => {
                    if !out.warnings.contains(&e) {
                        out.warnings.push(e);
                    }
                    continue;
                }
            };
            let Some(bounds) = mesh.bounds().filter(|_| !mesh.triangles.is_empty()) else {
                continue;
            };
            *slot = Some(out.meshes.len());
            out.mesh_names.push(match source {
                Source::Shape(g) => geometry_name(g),
                Source::Model { src, mesh, .. } => match mesh {
                    Some(m) => format!("{}#{m}", short_src(src)),
                    None => short_src(src),
                },
            });
            out.mesh_bounds.push(bounds);
            out.meshes.push(mesh);
        }
        out.draws = placed
            .into_iter()
            .filter_map(|mut d| {
                d.mesh = remap[d.mesh]?;
                Some(d)
            })
            .collect();
        out
    }

    pub fn triangles(&self) -> usize {
        self.draws
            .iter()
            .map(|d| self.meshes[d.mesh].triangles.len())
            .sum()
    }

    /// World bounds of one draw.
    pub fn draw_bounds(&self, d: &Draw) -> (Vec3, Vec3) {
        let (lo, hi) = self.mesh_bounds[d.mesh];
        let center = d.world.transform_point3((lo + hi) * 0.5);
        let half = (hi - lo) * 0.5;
        let m = glam::Mat3::from_mat4(d.world);
        let extent = m.x_axis.abs() * half.x + m.y_axis.abs() * half.y + m.z_axis.abs() * half.z;
        (center - extent, center + extent)
    }

    /// World bounds of every draw.
    pub fn bounds(&self) -> Option<(Vec3, Vec3)> {
        union(self.draws.iter().map(|d| self.draw_bounds(d)))
    }

    /// Bounds to frame cameras on: the scene's content without backdrops
    /// (floors, terrain, rooms) much larger than everything else, which
    /// would otherwise shrink the subject to a speck.
    pub fn framing_bounds(&self) -> Option<(Vec3, Vec3)> {
        let all = self.bounds()?;
        let size = |b: (Vec3, Vec3)| (b.1 - b.0).max_element();
        let whole = size(all);
        let content = union(
            self.draws
                .iter()
                .map(|d| self.draw_bounds(d))
                .filter(|b| size(*b) <= whole * 0.5),
        );
        match content {
            Some(c) if size(c) * 2.5 < whole => Some(c),
            _ => Some(all),
        }
    }
}

fn union(boxes: impl Iterator<Item = (Vec3, Vec3)>) -> Option<(Vec3, Vec3)> {
    boxes.reduce(|a, b| (a.0.min(b.0), a.1.max(b.1)))
}

fn geometry_name(g: &Geometry) -> String {
    let debug = format!("{g:?}");
    let kind = debug
        .split(|c: char| !c.is_alphanumeric() && c != '_')
        .next()
        .unwrap_or("mesh");
    let mut snake = String::with_capacity(kind.len() + 4);
    for (i, c) in kind.chars().enumerate() {
        if c.is_uppercase() {
            if i > 0 {
                snake.push('_');
            }
            snake.extend(c.to_lowercase());
        } else {
            snake.push(c);
        }
    }
    snake
}

fn short_src(src: &str) -> String {
    if src.starts_with("data:") {
        return "model".into();
    }
    src.rsplit(['/', '\\']).next().unwrap_or(src).to_string()
}

fn load_model(src: &str, base: &Path) -> Result<crate::model::Model, String> {
    let err = |m: String| format!("model `{}`: {m}", short_src(src));
    let path = base.join(src);
    let bytes = match src.strip_prefix("data:") {
        Some(rest) => rest
            .split_once(";base64,")
            .and_then(|(_, d)| crate::texture::base64(d))
            .ok_or_else(|| "data URI is not base64".to_string()),
        None if src.starts_with("http://") || src.starts_with("https://") => {
            Err("URLs load in the browser only; download the model and use a path".into())
        }
        None => std::fs::read(&path).map_err(|e| format!("{}: {e}", path.display())),
    }
    .map_err(err)?;
    let dir = path.parent().unwrap_or(base).to_path_buf();
    let mut files = |uri: &str| {
        std::fs::read(dir.join(uri)).map_err(|e| format!("{}: {e}", dir.join(uri).display()))
    };
    crate::model::Model::parse(&bytes, &mut files).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scene(json: &str) -> Scene {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn shares_geometry_and_places_instances() {
        let s = scene(
            r##"{"materials": {"red": {"color": "#ff0000"}},
            "nodes": {
              "a": {"mesh": {"geometry": {"box": {}}, "material": "red"}, "transform": {"position": [2, 0, 0]}},
              "b": {"mesh": {"geometry": {"box": {}}}},
              "c": {"mesh": {"geometry": {"sphere": {}}, "instances": {"grid": {"count": [3, 1, 1], "spacing": [1, 1, 1]}}}},
              "hidden": {"visible": false, "mesh": {"geometry": {"torus": {}}}},
              "label": {"text": {"content": "hi"}}
            }}"##,
        );
        let m = SceneMeshes::collect(&s, 0.0, None);
        assert_eq!(m.meshes.len(), 2, "box shared, torus hidden");
        assert_eq!(m.draws.len(), 5);
        let a = m.draws.iter().find(|d| d.node == "a").unwrap();
        assert_eq!(a.world.w_axis.truncate(), Vec3::new(2.0, 0.0, 0.0));
        assert!((m.materials[a.material].color[0] - 1.0).abs() < 1e-5);
        assert_eq!(m.materials[a.material].color[1], 0.0);
        assert_eq!(m.mesh_names[a.mesh], "box");
        let xs: Vec<f32> = m
            .draws
            .iter()
            .filter(|d| d.node == "c")
            .map(|d| d.world.w_axis.x)
            .collect();
        assert_eq!(xs, vec![-1.0, 0.0, 1.0]);
        let (lo, hi) = m.bounds().unwrap();
        assert!(lo.x <= -1.5 && hi.x >= 2.5);
    }

    #[test]
    fn framing_ignores_a_huge_floor() {
        let s = scene(
            r#"{"nodes": {
              "floor": {"mesh": {"geometry": {"plane": {"size": [200, 200]}}}, "transform": {"rotation": [-90, 0, 0]}},
              "hero": {"mesh": {"geometry": {"sphere": {"radius": 1}}}, "transform": {"position": [0, 1, 0]}}
            }}"#,
        );
        let m = SceneMeshes::collect(&s, 0.0, None);
        let (lo, hi) = m.framing_bounds().unwrap();
        assert!((hi - lo).max_element() < 2.5, "{lo} {hi}");
        let (lo, hi) = m.bounds().unwrap();
        assert!((hi - lo).max_element() > 150.0);
    }

    #[test]
    fn follows_the_timeline() {
        let s = scene(
            r#"{"nodes": {"a": {"mesh": {"geometry": {"box": {}}}}},
            "timeline": {"duration": 2, "tracks": {"m": {"target": "a", "property": "position",
              "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 2, "value": [4, 0, 0]}]}}}}"#,
        );
        let m = SceneMeshes::collect(&s, 1.0, None);
        assert!((m.draws[0].world.w_axis.x - 2.0).abs() < 1e-4);
    }

    #[test]
    fn missing_model_is_a_warning() {
        let s =
            scene(r#"{"nodes": {"m": {"mesh": {"geometry": {"model": {"src": "nope.glb"}}}}}}"#);
        let m = SceneMeshes::collect(&s, 0.0, Some(Path::new("/nonexistent")));
        assert!(m.draws.is_empty());
        assert_eq!(m.warnings.len(), 1, "{:?}", m.warnings);
    }
}
