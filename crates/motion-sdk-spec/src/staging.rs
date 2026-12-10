//! Staging helpers on nodes: a soft contact shadow under a subject, a
//! practical light that rides on a prop (a lamp's pool, a glowing heart's
//! spill) and a sky dome that closes the set off. They expand into plain
//! nodes, materials, textures and lights. Film builds.
//!
//! Generated nodes are `<id>#contact` and `<id>#dome`; materials, textures
//! and lights get plain ids (`<id>_dome`, `<id>_practical`,
//! `contact_shadow_<n>`). A name an authored entry already holds gets a
//! `_2`, `_3`... suffix.

use std::collections::BTreeMap;

use schemars::JsonSchema;
use serde::{Deserialize, Serialize};

use crate::{
    Color, Geometry, Instances, Light, Material, Mesh, Node, Scene, Texture, TextureMap, Transform,
    Vec3,
};

/// A soft dark ellipse on the ground under a node, so it sits on the
/// floor instead of floating. Shadow maps miss this at film distances.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct ContactShadow {
    /// Width and depth in metres `[x, z]` (default: the node's footprint
    /// plus a margin).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<[f32; 2]>,
    /// Darkness at the centre, 0 to 1 (default 0.6).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 0.0, max = 1.0))]
    pub opacity: Option<f32>,
    /// Height of the ground in the node's space (default: the bottom of
    /// its meshes).
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground: Option<f32>,
}

/// A light that belongs to a prop and moves with it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(rename_all = "snake_case", deny_unknown_fields)]
pub enum Practical {
    /// A lamp head: a soft cone straight down from the node that paints a
    /// pool of light on the ground.
    Lamp(Lamp),
    /// A glowing prop: a point light at the node, coloured like its
    /// material's emissive, that lights whoever carries it.
    Glow(PracticalGlow),
}

/// A lamp's light pool.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Lamp {
    /// Light colour (default warm tungsten).
    pub color: Color,
    /// Brightness of the pool (default 60).
    pub intensity: f32,
    /// Cone half-angle in degrees.
    #[schemars(range(min = 1.0, max = 89.0))]
    pub angle: f32,
    /// Edge softness 0..1.
    #[schemars(range(min = 0.0, max = 1.0))]
    pub penumbra: f32,
    /// Shadows from the lamp (off by default: the scene's key casts them).
    pub cast_shadows: bool,
    /// Where the bulb is, in the node's space.
    pub offset: Vec3,
}

impl Default for Lamp {
    fn default() -> Self {
        Self {
            color: Color::from_rgb8(0xff, 0xc2, 0x7a),
            intensity: 60.0,
            angle: 32.0,
            penumbra: 0.4,
            cast_shadows: false,
            offset: [0.0; 3],
        }
    }
}

/// Light spilling from a glowing prop.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct PracticalGlow {
    /// Default: the node's material emissive colour.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub color: Option<Color>,
    /// Brightness of the spill (default 2.6).
    pub intensity: f32,
    /// Distance where the light fades out, in metres.
    #[schemars(range(min = 0.1, max = 100.0))]
    pub range: f32,
    /// Where the light sits, in the node's space.
    pub offset: Vec3,
}

impl Default for PracticalGlow {
    fn default() -> Self {
        Self {
            color: None,
            intensity: 2.6,
            range: 3.2,
            offset: [0.0; 3],
        }
    }
}

/// A big unlit sphere around the node with a sky gradient on its inside,
/// so no camera angle looks past the set into empty black.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, default)]
pub struct Dome {
    /// Default: the scene sky's zenith, or a deep blue.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zenith: Option<Color>,
    /// Default: the fog colour, else the sky's horizon, so distant set
    /// pieces melt into it.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub horizon: Option<Color>,
    /// Below the horizon. Default: the sky's ground, or near black.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ground: Option<Color>,
    /// Metres (default 90, kept inside the camera's far plane).
    #[serde(skip_serializing_if = "Option::is_none")]
    #[schemars(range(min = 1.0))]
    pub radius: Option<f32>,
}

pub(crate) fn has_work(scene: &Scene) -> bool {
    scene
        .nodes
        .values()
        .any(|n| n.contact_shadow.is_some() || n.practical.is_some() || n.dome.is_some())
}

/// Expand contact shadows, practical lights and domes (idempotent).
pub(crate) fn expand(scene: &mut Scene) {
    let ids: Vec<String> = scene
        .nodes
        .iter()
        .filter(|(_, n)| n.contact_shadow.is_some() || n.practical.is_some() || n.dome.is_some())
        .map(|(id, _)| id.clone())
        .collect();
    for id in ids {
        let n = scene.nodes[&id].clone();
        if let Some(c) = &n.contact_shadow {
            contact(scene, &id, &n, c);
        }
        if let Some(p) = &n.practical {
            practical(scene, &id, &n, p);
        }
        if let Some(d) = &n.dome {
            dome(scene, &id, d);
        }
    }
}

/// A plain id (1-64 chars of `[A-Za-z0-9_-]`) for something generated
/// from node `id`, with room left for a `_<n>` suffix.
pub(crate) fn plain_key(id: &str, suffix: &str) -> String {
    let mut base: String = id
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect();
    base.truncate(59usize.saturating_sub(suffix.len()));
    format!("{base}_{suffix}")
}

/// Store `value` under `base`, or `base_2`, `base_3`... when an authored
/// entry holds the name. An identical entry is reused, so expanding an
/// expanded scene changes nothing. Returns the key used.
pub(crate) fn place<T: PartialEq>(map: &mut BTreeMap<String, T>, base: &str, value: T) -> String {
    let mut k = 1u32;
    loop {
        let key = match k {
            1 => base.to_string(),
            _ => format!("{base}_{k}"),
        };
        match map.get(&key) {
            None => {
                map.insert(key.clone(), value);
                return key;
            }
            Some(v) if *v == value => return key,
            Some(_) => k += 1,
        }
    }
}

/// Whether a node is a generated contact shadow or dome.
pub fn is_staging_node(id: &str) -> bool {
    id.rsplit_once('#').is_some_and(|(_, part)| {
        let kind = part.split_once('_').map_or(part, |(k, n)| {
            if n.bytes().all(|b| b.is_ascii_digit()) {
                k
            } else {
                part
            }
        });
        kind == "contact" || kind == "dome"
    })
}

fn plain(parent: &str, position: Vec3, mesh: Mesh) -> Node {
    Node {
        parent: Some(parent.to_string()),
        transform: Transform {
            position,
            ..Default::default()
        },
        mesh: Some(mesh),
        visible: true,
        opacity: 1.0,
        ..Default::default()
    }
}

fn contact(scene: &mut Scene, id: &str, n: &Node, c: &ContactShadow) {
    let own = n.mesh.as_ref().and_then(|m| m.instances.as_ref());
    let (lo, hi) = match own {
        Some(_) => n
            .mesh
            .as_ref()
            .map(|m| extent(&m.geometry, [0.0; 3], [1.0; 3]))
            .unwrap_or(([-0.3; 3], [0.3; 3])),
        None => footprint(scene, id),
    };
    let size = c.size.unwrap_or([
        ((hi[0] - lo[0]) * 1.3).clamp(0.1, 40.0),
        ((hi[2] - lo[2]) * 1.3).clamp(0.1, 40.0),
    ]);
    let ground = c.ground.unwrap_or(lo[1]);
    let opacity = c.opacity.unwrap_or(0.6).clamp(0.0, 1.0);
    let texture = place(
        &mut scene.textures,
        "contact_shadow",
        Texture {
            src: "radial-gradient(#000000ff, #000000a0 35%, #00000000)".into(),
            size: None,
        },
    );
    let material = place(
        &mut scene.materials,
        &format!("contact_shadow_{}", (opacity * 100.0).round() as u32),
        Material {
            color: Some(Color::BLACK),
            unlit: Some(true),
            opacity: Some(opacity),
            map: Some(TextureMap {
                texture,
                repeat: [1.0, 1.0],
                offset: [0.0, 0.0],
                rotation: 0.0,
                flipbook: None,
            }),
            ..Default::default()
        },
    );
    let instances = own.map(|i| match i {
        Instances::List(list) => Instances::List(
            list.iter()
                .map(|x| crate::Instance {
                    position: [x.position[0], 0.0, x.position[2]],
                    rotation: [0.0, x.rotation[1], 0.0],
                    scale: [x.scale[0], 1.0, x.scale[2]],
                    color: None,
                })
                .collect(),
        ),
        Instances::Array {
            count,
            step,
            start,
            rotate,
        } => Instances::Array {
            count: *count,
            step: [step[0], 0.0, step[2]],
            start: [start[0], 0.0, start[2]],
            rotate: [0.0, rotate[1], 0.0],
        },
        other => other.clone(),
    });
    let centre = if own.is_some() {
        [0.0, ground + 0.008, 0.0]
    } else {
        [(lo[0] + hi[0]) * 0.5, ground + 0.008, (lo[2] + hi[2]) * 0.5]
    };
    let node = plain(
        id,
        centre,
        Mesh {
            geometry: Geometry::Box {
                size: [size[0], 0.002, size[1]],
            },
            material: Some(material),
            cast_shadows: false,
            receive_shadows: false,
            instances,
            skin: None,
            billboard: None,
        },
    );
    place(&mut scene.nodes, &format!("{id}#contact"), node);
}

/// Bounds of the meshes under `id` in its space (rotations ignored).
fn footprint(scene: &Scene, id: &str) -> ([f32; 3], [f32; 3]) {
    let mut lo = [f32::MAX; 3];
    let mut hi = [f32::MIN; 3];
    for (nid, n) in &scene.nodes {
        if is_staging_node(nid) || n.particles.is_some() {
            continue;
        }
        let Some(mesh) = &n.mesh else { continue };
        let (mut offset, mut scale) = ([0.0f32; 3], [1.0f32; 3]);
        let mut at = Some(nid.as_str());
        let mut inside = false;
        for _ in 0..256 {
            let Some(cur) = at else { break };
            if cur == id {
                inside = true;
                break;
            }
            let Some(node) = scene.nodes.get(cur) else {
                break;
            };
            let t = &node.transform;
            for k in 0..3 {
                offset[k] = offset[k] * t.scale[k] + t.position[k];
                scale[k] *= t.scale[k];
            }
            at = node.parent.as_deref();
        }
        if !inside {
            continue;
        }
        let (a, b) = extent(&mesh.geometry, offset, scale);
        for k in 0..3 {
            lo[k] = lo[k].min(a[k]);
            hi[k] = hi[k].max(b[k]);
        }
    }
    if lo[0] > hi[0] {
        return ([-0.3, 0.0, -0.3], [0.3, 0.0, 0.3]);
    }
    (lo, hi)
}

fn extent(g: &Geometry, at: Vec3, scale: Vec3) -> ([f32; 3], [f32; 3]) {
    let half = match g {
        Geometry::Box { size } | Geometry::RoundedBox { size, .. } => {
            [size[0] * 0.5, size[1] * 0.5, size[2] * 0.5]
        }
        Geometry::Sphere { radius, .. } | Geometry::Icosahedron { radius, .. } => [*radius; 3],
        Geometry::Plane { size } => [size[0] * 0.5, size[1] * 0.5, 0.0],
        Geometry::Cylinder { radius, height, .. } | Geometry::Cone { radius, height, .. } => {
            [*radius, height * 0.5, *radius]
        }
        Geometry::Capsule { radius, length } => [*radius, length * 0.5 + radius, *radius],
        Geometry::Torus { radius, tube } | Geometry::TorusKnot { radius, tube, .. } => {
            [radius + tube, radius + tube, *tube]
        }
        _ => [0.3; 3],
    };
    let lo = std::array::from_fn(|k| at[k] - half[k] * scale[k].abs());
    let hi = std::array::from_fn(|k| at[k] + half[k] * scale[k].abs());
    (lo, hi)
}

fn practical(scene: &mut Scene, id: &str, n: &Node, p: &Practical) {
    let light = match p {
        Practical::Lamp(l) => Light::Spot {
            color: l.color,
            intensity: l.intensity,
            position: l.offset,
            target: [l.offset[0], l.offset[1] - 4.0, l.offset[2]],
            angle: l.angle,
            penumbra: l.penumbra,
            cast_shadows: l.cast_shadows,
            parent: Some(id.to_string()),
        },
        Practical::Glow(g) => {
            let emissive = n
                .mesh
                .as_ref()
                .and_then(|m| m.material.as_deref())
                .and_then(|m| scene.materials.get(m))
                .map(|m| m.resolve().emissive)
                .filter(|c| c.r + c.g + c.b > 0.0);
            Light::Point {
                color: g
                    .color
                    .or(emissive)
                    .unwrap_or(Color::from_rgb8(0xff, 0xd2, 0x9a)),
                intensity: g.intensity,
                position: g.offset,
                range: g.range,
                parent: Some(id.to_string()),
            }
        }
    };
    place(
        &mut scene.lighting.lights,
        &plain_key(id, "practical"),
        light,
    );
}

fn dome(scene: &mut Scene, id: &str, d: &Dome) {
    let sky = scene.environment.sky.as_ref();
    let fog = scene.environment.fog.as_ref().and_then(|f| f.color);
    let hex = |s: &str| Color::from_hex(s).unwrap_or(Color::BLACK);
    let zenith = d
        .zenith
        .or(sky.map(|s| s.zenith))
        .unwrap_or_else(|| hex("#1d2a4a"));
    let horizon = d
        .horizon
        .or(fog)
        .or(sky.map(|s| s.horizon))
        .unwrap_or_else(|| hex("#6b6f80"));
    let ground = d
        .ground
        .or(sky.map(|s| s.ground))
        .unwrap_or_else(|| hex("#1a1a1e"));
    let far = scene.camera.far.max(2.0);
    let radius = d.radius.unwrap_or(90.0).min(far * 0.9).max(1.0);
    let name = plain_key(id, "dome");
    let texture = place(
        &mut scene.textures,
        &name,
        Texture {
            src: format!(
                "linear-gradient(180deg, {}, {} 50%, {} 58%)",
                zenith.to_hex(),
                horizon.to_hex(),
                ground.to_hex()
            ),
            size: None,
        },
    );
    let material = place(
        &mut scene.materials,
        &name,
        Material {
            color: Some(Color::WHITE),
            unlit: Some(true),
            double_sided: Some(true),
            map: Some(TextureMap {
                texture,
                repeat: [1.0, 1.0],
                offset: [0.0, 0.0],
                rotation: 0.0,
                flipbook: None,
            }),
            ..Default::default()
        },
    );
    let node = plain(
        id,
        [0.0; 3],
        Mesh {
            geometry: Geometry::Sphere {
                radius,
                segments: 48,
            },
            material: Some(material),
            cast_shadows: false,
            receive_shadows: false,
            instances: None,
            skin: None,
            billboard: None,
        },
    );
    place(&mut scene.nodes, &format!("{id}#dome"), node);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn expanded(json: &str) -> Scene {
        let mut s: Scene = serde_json::from_str(json).unwrap();
        expand(&mut s);
        let again = {
            let mut t = s.clone();
            expand(&mut t);
            t
        };
        assert_eq!(s, again, "expansion is idempotent");
        s
    }

    #[test]
    fn contact_shadow_sits_under_the_footprint() {
        let s = expanded(
            r#"{"nodes": {
                "hero": {"transform": {"position": [2, 0, 0]}, "contact_shadow": {}},
                "body": {"parent": "hero", "transform": {"position": [0, 0.5, 0]},
                         "mesh": {"geometry": {"box": {"size": [0.6, 1, 0.4]}}}}
            }}"#,
        );
        let c = &s.nodes["hero#contact"];
        assert_eq!(c.parent.as_deref(), Some("hero"));
        assert!((c.transform.position[1] - 0.008).abs() < 1e-4);
        let Some(Mesh {
            geometry: Geometry::Box { size },
            ..
        }) = &c.mesh
        else {
            panic!("box")
        };
        assert!((size[0] - 0.78).abs() < 1e-3 && (size[2] - 0.52).abs() < 1e-3);
        assert!(s.materials.contains_key("contact_shadow_60"));
    }

    #[test]
    fn staging_nodes_are_recognised_by_id() {
        for id in [
            "crate#contact",
            "crate#contact_2",
            "set#dome",
            "a.b#dome_12",
        ] {
            assert!(is_staging_node(id), "{id}");
        }
        for id in [
            "contact",
            "crate#contact_x",
            "crate_contact",
            "pip#arm.rest",
        ] {
            assert!(!is_staging_node(id), "{id}");
        }
        assert_eq!(plain_key("city.block", "dome"), "city_block_dome");
        assert!(plain_key(&"x".repeat(80), "practical").len() <= 60);
    }

    #[test]
    fn practicals_ride_on_their_node() {
        let s = expanded(
            r##"{"materials": {"hot": {"emissive": "#ff4f7d"}},
                "nodes": {
                "lamp": {"practical": {"lamp": {}}},
                "heart": {"practical": {"glow": {}},
                          "mesh": {"geometry": {"sphere": {}}, "material": "hot"}}
            }}"##,
        );
        match &s.lighting.lights["lamp_practical"] {
            Light::Spot { parent, target, .. } => {
                assert_eq!(parent.as_deref(), Some("lamp"));
                assert!(target[1] < 0.0);
            }
            l => panic!("{l:?}"),
        }
        match &s.lighting.lights["heart_practical"] {
            Light::Point { color, .. } => assert_eq!(color.to_hex(), "#ff4f7d"),
            l => panic!("{l:?}"),
        }
    }

    #[test]
    fn dome_takes_the_fog_colour_at_the_horizon() {
        let s = expanded(
            r##"{"environment": {"fog": {"color": "#2a2f42", "density": 0.02}},
                "nodes": {"sky": {"dome": {}}}}"##,
        );
        assert!(s.textures["sky_dome"].src.contains("#2a2f42 50%"));
        assert_eq!(s.materials["sky_dome"].double_sided, Some(true));
        assert_eq!(
            s.nodes["sky#dome"]
                .mesh
                .as_ref()
                .unwrap()
                .material
                .as_deref(),
            Some("sky_dome")
        );
    }
}
