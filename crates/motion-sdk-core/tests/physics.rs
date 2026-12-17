//! Rigid bodies (the `physics` feature).
#![cfg(feature = "physics")]

use glam::{Quat, Vec3};
use motion_sdk_core::Evaluator;
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

fn scene(nodes: Value, extra: Value) -> Scene {
    let mut v = json!({"timeline": {"duration": 6, "loop": "once"}, "nodes": nodes});
    if let (Some(o), Some(e)) = (v.as_object_mut(), extra.as_object()) {
        for (k, x) in e {
            o.insert(k.clone(), x.clone());
        }
    }
    serde_json::from_value(v).unwrap()
}

fn pos(e: &mut Evaluator, id: &str, t: f64) -> Vec3 {
    let i = e.graph().index_of(id).unwrap() as usize;
    e.evaluate(t).world[i].w_axis.truncate()
}

fn rot(e: &mut Evaluator, id: &str, t: f64) -> Quat {
    let i = e.graph().index_of(id).unwrap() as usize;
    e.evaluate(t).world[i].to_scale_rotation_translation().1
}

#[test]
fn a_dropped_ball_bounces_and_comes_to_rest() {
    let s = scene(
        json!({"ball": {"transform": {"position": [0, 5, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.5}}},
            "body": {"bounce": 0.7}}}),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    assert_eq!(pos(&mut e, "ball", 0.0), Vec3::new(0.0, 5.0, 0.0));
    // Free fall: 5 - g t^2 / 2 at 0.5 s.
    let y = pos(&mut e, "ball", 0.5).y;
    assert!((y - (5.0 - 9.81 * 0.125)).abs() < 0.05, "{y}");
    // It hits the floor about 0.96 s in, then bounces back up a fair way.
    let peak = (100..300)
        .map(|k| pos(&mut e, "ball", k as f64 * 0.01).y)
        .fold(0.0, f32::max);
    assert!(peak > 1.5, "bounced to {peak}");
    // Resting on the floor by the end, never through it.
    let end = pos(&mut e, "ball", 6.0).y;
    assert!((end - 0.5).abs() < 0.03, "{end}");
    let lowest = (0..600)
        .map(|k| pos(&mut e, "ball", k as f64 * 0.01).y)
        .fold(9.0, f32::min);
    assert!(lowest > 0.4, "sank to {lowest}");
}

#[test]
fn a_tumbling_box_settles_flat() {
    let s = scene(
        json!({"crate": {"transform": {"position": [0, 3, 0], "rotation": [30, 20, 40]},
            "mesh": {"geometry": {"box": {"size": [1, 0.5, 0.8]}}},
            "body": {"bounce": 0.1}}}),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    let p = pos(&mut e, "crate", 6.0);
    // Lying on some face: its centre is half of one of its sizes up.
    let rests = [0.5f32, 0.25, 0.4].iter().any(|h| (p.y - h).abs() < 0.04);
    assert!(rests, "resting height {}", p.y);
    // Some local axis points straight up.
    let q = rot(&mut e, "crate", 6.0);
    let up = [Vec3::X, Vec3::Y, Vec3::Z]
        .map(|a| (q * a).dot(Vec3::Y).abs())
        .into_iter()
        .fold(0.0, f32::max);
    assert!(up > 0.99, "{up}");
}

#[test]
fn bodies_collide_and_static_walls_stop_them() {
    let s = scene(
        json!({
            "ball": {"transform": {"position": [-4, 0.5, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.5}}},
                "body": {"velocity": [6, 0, 0], "mass": 4, "friction": 0.1}},
            "crate": {"transform": {"position": [0, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}},
            "wall": {"transform": {"position": [4, 1, 0]},
                "mesh": {"geometry": {"box": {"size": [0.5, 2, 4]}}}, "body": {"type": "static"}}
        }),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    // The ball knocks the crate along +x.
    let x = pos(&mut e, "crate", 2.0).x;
    assert!(x > 0.5, "crate pushed to {x}");
    // Nothing passes through the wall, and the wall never moves.
    for k in 0..60 {
        let t = k as f64 * 0.1;
        assert!(pos(&mut e, "crate", t).x < 4.0 - 0.25 - 0.45, "at {t}");
        assert!(pos(&mut e, "ball", t).x < 4.0 - 0.25 - 0.45, "at {t}");
    }
    assert_eq!(pos(&mut e, "wall", 3.0), Vec3::new(4.0, 1.0, 0.0));
}

#[test]
fn keyed_until_release_then_keeps_its_speed() {
    let s = scene(
        json!({"rock": {"transform": {"position": [0, 3, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.2}}}, "body": {"start": 1}}}),
        json!({"timeline": {"duration": 6, "loop": "once", "tracks": {"throw": {"target": "rock",
            "property": "position", "keyframes": [
                {"t": 0, "value": [0, 3, 0], "easing": "linear"}, {"t": 1, "value": [2, 3, 0]}]}}}}),
    );
    let mut e = Evaluator::new(&s);
    // Before release it follows its keys exactly.
    assert!((pos(&mut e, "rock", 0.5) - Vec3::new(1.0, 3.0, 0.0)).length() < 1e-4);
    // After, it flies on at 2 m/s while falling.
    let p = pos(&mut e, "rock", 1.4);
    assert!((p.x - 2.8).abs() < 0.05, "{p}");
    assert!(p.y < 3.0 - 0.6 && p.y > 3.0 - 0.9, "{p}");
}

#[test]
fn a_stack_stays_standing_and_results_are_deterministic() {
    let mut nodes = serde_json::Map::new();
    for k in 0..4 {
        nodes.insert(
            format!("c{k}"),
            json!({"transform": {"position": [0, 0.5 + k as f32, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}}),
        );
    }
    let s = scene(Value::Object(nodes), json!({}));
    let mut a = Evaluator::new(&s);
    let mut b = Evaluator::new(&s);
    let top = pos(&mut a, "c3", 6.0);
    assert!((top - Vec3::new(0.0, 3.5, 0.0)).length() < 0.08, "{top}");
    for t in [0.3, 2.0, 5.5] {
        assert_eq!(pos(&mut a, "c2", t), pos(&mut b, "c2", t));
    }
}

#[test]
fn a_shattered_wall_holds_then_bursts_into_chunks() {
    let s = scene(
        json!({"wall": {"transform": {"position": [0, 1, 0]},
            "mesh": {"geometry": {"box": {"size": [2, 2, 0.4]}}},
            "shatter": {"start": 1, "pieces": [2, 2, 1], "speed": 5, "from": [0, 0, -1]}}}),
        json!({}),
    );
    let ex = s.expanded();
    let chunks: Vec<&String> = ex.nodes.keys().filter(|k| k.contains(".chunk.")).collect();
    assert_eq!(chunks.len(), 4);
    assert!(
        ex.nodes["wall"].mesh.is_none(),
        "the whole wall gives way to chunks"
    );
    let mut e = Evaluator::new(&s);
    // Before the blow the chunks tile the wall.
    assert!(ex.nodes["wall.chunk.0"].visible && ex.nodes["wall.chunk.0"].opacity == 1.0);
    let c0 = pos(&mut e, "wall.chunk.0", 0.5);
    assert!((c0 - Vec3::new(-0.5, 0.5, 0.0)).length() < 1e-4, "{c0}");
    // After, they fly away from the blow (+z) and land on the floor.
    let mut sum_z = 0.0;
    for k in 0..4 {
        let p = pos(&mut e, &format!("wall.chunk.{k}"), 5.5);
        assert!(p.y < 0.6, "chunk {k} at {p}");
        sum_z += p.z;
    }
    assert!(sum_z / 4.0 > 1.0, "mean z {}", sum_z / 4.0);
}

#[test]
fn a_sleeping_pile_wakes_when_hit() {
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        "ball".into(),
        json!({"transform": {"position": [-6, 0.5, 0]},
            "mesh": {"geometry": {"sphere": {"radius": 0.5}}},
            "body": {"mass": 30, "velocity": [8, 0, 0], "start": 2}}),
    );
    for k in 0..3 {
        nodes.insert(
            format!("c{k}"),
            json!({"transform": {"position": [k as f32 * 1.01, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}}),
        );
    }
    nodes.insert(
        "top".into(),
        json!({"transform": {"position": [0.5, 1.5, 0]},
            "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}}, "body": {}}),
    );
    let s = scene(Value::Object(nodes), json!({}));
    let mut e = Evaluator::new(&s);
    // Asleep and still before the hit.
    assert_eq!(pos(&mut e, "c0", 1.5), pos(&mut e, "c0", 1.9));
    // The heavy ball ploughs on, shoving the row and the crate on top.
    let ball = pos(&mut e, "ball", 3.5).x;
    assert!(ball > 0.0, "ball stopped at {ball}");
    assert!(pos(&mut e, "c0", 3.5).x > 1.0, "{}", pos(&mut e, "c0", 3.5));
    assert!(pos(&mut e, "top", 4.0) != pos(&mut e, "top", 1.9));
}

#[test]
fn convex_hull_colliders_land_stack_and_settle() {
    let mut nodes = serde_json::Map::new();
    // Three convex-hull icosahedron rocks stacked vertically + a tilted cone.
    for k in 0..3 {
        nodes.insert(
            format!("rock{k}"),
            json!({
                "transform": {"position": [0, 0.4 + k as f32 * 0.82, 0], "rotation": [12 * k, 20 * k, 0]},
                "mesh": {"geometry": {"icosahedron": {"radius": 0.4, "detail": 1}}},
                "body": {"collider": "convex", "friction": 0.7, "bounce": 0.05}
            }),
        );
    }
    nodes.insert(
        "cone".into(),
        json!({
            "transform": {"position": [2.5, 2.0, 0], "rotation": [25, 0, 15]},
            "mesh": {"geometry": {"cone": {"radius": 0.5, "height": 1.2, "segments": 16}}},
            "body": {"collider": "convex", "friction": 0.6, "bounce": 0.1}
        }),
    );
    let s = scene(Value::Object(nodes), json!({}));
    let mut e = Evaluator::new(&s);
    for id in ["rock0", "rock1", "rock2", "cone"] {
        let p = pos(&mut e, id, 5.5);
        assert!(p.is_finite(), "{id} non-finite: {p}");
        assert!(p.y > 0.15 && p.y < 3.0, "{id} resting y out of range: {p}");
        // Should be settled near the end.
        let p_end = pos(&mut e, id, 6.0);
        assert!(
            (p_end - p).length() < 0.05,
            "{id} did not settle: {p} -> {p_end}"
        );
    }
}

#[test]
fn static_trimesh_torus_lets_center_ball_pass_through_hole_and_blocks_rim_ball() {
    // A real concave triangle-mesh collider lets a sphere drop straight through
    // the donut hole while stopping a sphere dropped onto the solid ring.
    let s = scene(
        json!({
            "ring": {
                "transform": {"position": [0, 3, 0]},
                "mesh": {"geometry": {"torus": {"radius": 1.4, "tube": 0.35}}},
                "body": {"type": "static", "collider": "mesh", "friction": 0.4}
            },
            "center_ball": {
                "transform": {"position": [0, 5.5, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.3}}},
                "body": {"bounce": 0.1}
            },
            "rim_ball": {
                "transform": {"position": [1.4, 5.5, 0]},
                "mesh": {"geometry": {"sphere": {"radius": 0.3}}},
                "body": {"bounce": 0.1, "friction": 0.9}
            }
        }),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    // Center ball drops right through y=3 and hits the ground (y=0.3).
    let center_end = pos(&mut e, "center_ball", 2.0);
    assert!(
        center_end.y < 0.5,
        "center ball should pass through torus hole, got {center_end}"
    );
    // Rim ball collides with the torus ring around y = 3 + 0.35 + 0.3 = 3.65!
    let rim_mid = pos(&mut e, "rim_ball", 0.9);
    assert!(
        rim_mid.y > 3.2,
        "rim ball should hit torus ring near y=3.65, got {rim_mid}"
    );
}

#[test]
fn static_trimesh_ramp_slides_box_and_convex_hull_downhill() {
    // Rotated static plane with `collider: "mesh"`: a box and convex hull
    // dropped onto the ramp must slide smoothly down +X without snagging on
    // internal triangle edges.
    let s = scene(
        json!({
            "ramp": {
                "transform": {"position": [0, 2.0, 0], "rotation": [-90, 25, 0]},
                "mesh": {"geometry": {"plane": {"size": [10, 6]}}},
                "body": {"type": "static", "collider": "mesh", "friction": 0.15}
            },
            "crate": {
                "transform": {"position": [-2.0, 4.0, -1.0]},
                "mesh": {"geometry": {"box": {"size": [0.6, 0.6, 0.6]}}},
                "body": {"friction": 0.15, "bounce": 0.05}
            },
            "rock": {
                "transform": {"position": [-2.0, 4.0, 1.0]},
                "mesh": {"geometry": {"icosahedron": {"radius": 0.35, "detail": 1}}},
                "body": {"collider": "convex", "friction": 0.15, "bounce": 0.05}
            }
        }),
        json!({}),
    );
    let mut e = Evaluator::new(&s);
    let crate_end = pos(&mut e, "crate", 3.0);
    let rock_end = pos(&mut e, "rock", 3.0);
    assert!(
        crate_end.x > 0.0 && crate_end.y > 0.2,
        "crate should slide down +X ramp, got {crate_end}"
    );
    assert!(
        rock_end.x > 0.0 && rock_end.y > 0.2,
        "convex rock should slide down +X ramp, got {rock_end}"
    );
}

#[test]
fn static_trimesh_terrain_supports_convex_rocks() {
    let s = scene(
        json!({
            "ground": {
                "transform": {"position": [0, 0, 0]},
                "mesh": {"geometry": {"terrain": {
                    "size": [16, 16],
                    "height": 2.0,
                    "resolution": 16,
                    "scale": 0.2,
                    "seed": 7,
                    "bowl": {"radius": 6.0, "depth": 1.2}
                }}},
                "body": {"type": "static", "collider": "mesh", "friction": 0.6}
            },
            "boulder": {
                "transform": {"position": [2.0, 4.0, 0.0]},
                "mesh": {"geometry": {"icosahedron": {"radius": 0.45, "detail": 2}}},
                "body": {"collider": "convex", "friction": 0.5, "bounce": 0.1}
            }
        }),
        json!({"physics": {"ground": null}}),
    );
    let mut e = Evaluator::new(&s);
    let p_end = pos(&mut e, "boulder", 5.5);
    assert!(p_end.is_finite(), "boulder finite: {p_end}");
    // Ground plane is disabled (`ground: null`): only the terrain BVH catches it!
    assert!(
        p_end.y > -2.0 && p_end.y < 3.0,
        "boulder should rest on terrain bowl, got {p_end}"
    );
}

#[test]
fn inline_glb_model_builds_convex_and_mesh_colliders() {
    // Construct a minimal valid binary glTF 2.0 (GLB) containing a 1x1x1 cube.
    let verts: [[f32; 3]; 8] = [
        [-0.5, -0.5, -0.5],
        [0.5, -0.5, -0.5],
        [0.5, 0.5, -0.5],
        [-0.5, 0.5, -0.5],
        [-0.5, -0.5, 0.5],
        [0.5, -0.5, 0.5],
        [0.5, 0.5, 0.5],
        [-0.5, 0.5, 0.5],
    ];
    let idx: [u16; 36] = [
        0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 2, 3, 7, 2, 7, 6, 0, 4, 7, 0, 7, 3,
        1, 2, 6, 1, 6, 5,
    ];
    let mut bin = Vec::new();
    for v in &verts {
        for c in v {
            bin.extend_from_slice(&c.to_le_bytes());
        }
    }
    let idx_offset = bin.len();
    for i in &idx {
        bin.extend_from_slice(&i.to_le_bytes());
    }
    while bin.len() % 4 != 0 {
        bin.push(0);
    }
    let gltf_json = json!({
        "asset": {"version": "2.0"},
        "scene": 0,
        "scenes": [{"nodes": [0]}],
        "nodes": [{"mesh": 0}],
        "meshes": [{"primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 8, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 36, "type": "SCALAR"}
        ],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 96},
            {"buffer": 0, "byteOffset": idx_offset, "byteLength": 72}
        ],
        "buffers": [{"byteLength": bin.len()}]
    })
    .to_string();
    let mut json_bytes = gltf_json.into_bytes();
    while json_bytes.len() % 4 != 0 {
        json_bytes.push(b' ');
    }
    let total_len = 12 + 8 + json_bytes.len() + 8 + bin.len();
    let mut glb = Vec::with_capacity(total_len);
    glb.extend_from_slice(b"glTF");
    glb.extend_from_slice(&2u32.to_le_bytes());
    glb.extend_from_slice(&(total_len as u32).to_le_bytes());
    glb.extend_from_slice(&(json_bytes.len() as u32).to_le_bytes());
    glb.extend_from_slice(&0x4E4F534Au32.to_le_bytes());
    glb.extend_from_slice(&json_bytes);
    glb.extend_from_slice(&(bin.len() as u32).to_le_bytes());
    glb.extend_from_slice(&0x004E4942u32.to_le_bytes());
    glb.extend_from_slice(&bin);

    // Base64 encode without extra dependencies.
    const ABC: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut b64 = String::with_capacity(glb.len().div_ceil(3) * 4);
    for chunk in glb.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = chunk.get(1).copied().unwrap_or(0) as u32;
        let b2 = chunk.get(2).copied().unwrap_or(0) as u32;
        let n = (b0 << 16) | (b1 << 8) | b2;
        b64.push(ABC[((n >> 18) & 63) as usize] as char);
        b64.push(ABC[((n >> 12) & 63) as usize] as char);
        b64.push(if chunk.len() > 1 {
            ABC[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        b64.push(if chunk.len() > 2 {
            ABC[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    let uri = format!("data:model/gltf-binary;base64,{b64}");

    let s = scene(
        json!({
            "pedestal": {
                "transform": {"position": [0, 0.5, 0], "scale": [3, 1, 3]},
                "mesh": {"geometry": {"model": {"src": uri}}},
                "body": {"type": "static", "collider": "mesh"}
            },
            "prop": {
                "transform": {"position": [0, 3.0, 0]},
                "mesh": {"geometry": {"model": {"src": uri}}},
                "body": {"collider": "convex", "bounce": 0.05}
            }
        }),
        json!({"physics": {"ground": null}}),
    );
    let mut e = Evaluator::new(&s);
    // Pedestal top is at y=1.0, prop half-height is 0.5 -> rests at y=1.5!
    let p = pos(&mut e, "prop", 4.0);
    assert!(
        (p.y - 1.5).abs() < 0.06,
        "GLB convex prop should rest atop GLB mesh pedestal at y=1.5, got {p}"
    );
}

#[test]
fn tall_ten_box_tower_remains_stable_with_warm_starting() {
    let mut nodes = serde_json::Map::new();
    for k in 0..10 {
        nodes.insert(
            format!("b{k}"),
            json!({
                "transform": {"position": [0, 0.5 + k as f32, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}},
                "body": {"friction": 0.7, "bounce": 0.0}
            }),
        );
    }
    let s = scene(Value::Object(nodes), json!({}));
    let mut e = Evaluator::new(&s);
    let top = pos(&mut e, "b9", 5.5);
    assert!(
        (top.y - 9.5).abs() < 0.2 && top.x.abs() < 0.15 && top.z.abs() < 0.15,
        "10-box tower drifted or collapsed: {top}"
    );
    // Settled and sleeping by end of timeline.
    let end = pos(&mut e, "b9", 6.0);
    assert!(
        (end - top).length() < 1e-3,
        "tower still moving at end: t=5.5 {top:?} -> t=6.0 {end:?} (delta={})",
        (end - top).length()
    );
}

#[test]
fn domino_chain_propagates_and_isolated_island_stays_asleep() {
    let mut nodes = serde_json::Map::new();
    // 25 dominoes spaced along +X; domino 0 gets an initial push.
    for k in 0..25 {
        let mut body = json!({"friction": 0.5, "bounce": 0.05});
        if k == 0 {
            body["velocity"] = json!([2.5, 0, 0]);
        }
        nodes.insert(
            format!("d{k}"),
            json!({
                "transform": {"position": [k as f32 * 0.48, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [0.12, 1.0, 0.5]}}},
                "body": body
            }),
        );
    }
    // Separate island far away that should never be disturbed.
    nodes.insert(
        "island_b".into(),
        json!({
            "transform": {"position": [0, 0.5, 20]},
            "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}},
            "body": {}
        }),
    );
    let s = scene(Value::Object(nodes), json!({}));
    let mut e = Evaluator::new(&s);
    // Last domino should have tipped over.
    let last = pos(&mut e, "d24", 5.5);
    assert!(
        last.y < 0.35,
        "domino chain should knock down d24, got {last}"
    );
    // Separate island stayed untouched and asleep.
    assert_eq!(pos(&mut e, "island_b", 2.0), pos(&mut e, "island_b", 5.5));
}

#[test]
fn kinematic_pusher_wakes_sleeping_dynamic_box() {
    let s = scene(
        json!({
            "sleeper": {
                "transform": {"position": [0, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}},
                "body": {"friction": 0.4}
            },
            "pusher": {
                "transform": {"position": [-3, 0.5, 0]},
                "mesh": {"geometry": {"box": {"size": [1, 1, 1]}}},
                "body": {"type": "kinematic"}
            }
        }),
        json!({
            "timeline": {
                "duration": 4,
                "loop": "once",
                "tracks": {
                    "push": {
                        "target": "pusher",
                        "property": "position",
                        "keyframes": [
                            {"t": 0.0, "value": [-3, 0.5, 0], "easing": "linear"},
                            {"t": 1.5, "value": [-3, 0.5, 0], "easing": "linear"},
                            {"t": 3.0, "value": [1, 0.5, 0], "easing": "linear"}
                        ]
                    }
                }
            }
        }),
    );
    let mut e = Evaluator::new(&s);
    // Sleeper is asleep by t=1.2.
    assert_eq!(pos(&mut e, "sleeper", 1.2), pos(&mut e, "sleeper", 1.5));
    // By t=3.5 the kinematic pusher has woken and shoved it well past x=1.2.
    let end = pos(&mut e, "sleeper", 3.5);
    assert!(
        end.x > 1.2,
        "kinematic pusher should wake sleeper, got {end}"
    );
}

#[test]
fn crossed_edge_on_edge_boxes_resolve_cleanly_via_sat() {
    // Two long bars rotated 45 degrees in X/Z crossing at their midpoints:
    // corners are far outside the other bar's footprint, so only the 9 edge-edge
    // SAT cross-product axes detect this collision.
    let s = scene(
        json!({
            "lower": {
                "transform": {"position": [0, 0.25, 0], "rotation": [45, 0, 0]},
                "mesh": {"geometry": {"box": {"size": [4.0, 0.3, 0.3]}}},
                "body": {"type": "static"}
            },
            "upper": {
                "transform": {"position": [0, 1.5, 0], "rotation": [0, 0, 45]},
                "mesh": {"geometry": {"box": {"size": [0.3, 0.3, 4.0]}}},
                "body": {"bounce": 0.0, "friction": 0.6}
            }
        }),
        json!({"physics": {"ground": null}}),
    );
    let mut e = Evaluator::new(&s);
    // Without edge-edge SAT, `upper` would fall straight through `lower` to -inf.
    let p = pos(&mut e, "upper", 1.0);
    assert!(
        p.y > 0.35,
        "edge-edge SAT must stop upper bar on lower bar, got {p}"
    );
}

#[test]
fn multithreaded_bake_is_bit_identical_to_single_threaded() {
    // 640 dynamic boxes (> PARALLEL_NARROW_MIN_AWAKE = 512) arranged in two
    // distinct grids (two parallel islands) dropping onto the ground so both
    // parallel narrowphase AND parallel island solving execute.
    let mut nodes = serde_json::Map::new();
    for island in 0..2 {
        let x_off = if island == 0 { -25.0 } else { 25.0 };
        for ix in 0..16 {
            for iz in 0..20 {
                let id = format!("b_{island}_{ix}_{iz}");
                let y = 0.55 + ((ix + iz) % 3) as f32 * 0.15;
                nodes.insert(
                    id,
                    json!({
                        "transform": {"position": [x_off + ix as f32 * 1.05, y, iz as f32 * 1.05]},
                        "mesh": {"geometry": {"box": {"size": [0.9, 0.9, 0.9]}}},
                        "body": {"friction": 0.5, "bounce": 0.1}
                    }),
                );
            }
        }
    }
    let s = scene(
        Value::Object(nodes),
        json!({"timeline": {"duration": 1.2, "loop": "once"}}),
    );
    let graph = motion_sdk_core::SceneGraph::build(&s);
    // Build static initial world matrices once (all bodies are unkeyed at t=0).
    let worlds: Vec<glam::Mat4> = graph
        .ids
        .iter()
        .map(|id| {
            let tr = &s.nodes[id].transform;
            glam::Mat4::from_scale_rotation_translation(
                tr.scale.into(),
                glam::Quat::IDENTITY,
                tr.position.into(),
            )
        })
        .collect();

    let cfg_st = motion_sdk_core::physics::BakeConfig {
        threads: Some(1),
        ..Default::default()
    };
    let cfg_mt = motion_sdk_core::physics::BakeConfig {
        threads: Some(4),
        ..Default::default()
    };
    let (baked_st, prof_st) =
        motion_sdk_core::physics::bake_with_config(&s, &graph, 1.2, &cfg_st, &mut |_| {
            worlds.clone()
        });
    let (baked_mt, prof_mt) =
        motion_sdk_core::physics::bake_with_config(&s, &graph, 1.2, &cfg_mt, &mut |_| {
            worlds.clone()
        });

    assert_eq!(prof_st.total_contacts, prof_mt.total_contacts);
    assert!(prof_mt.peak_awake >= 640);
    for idx in 0..graph.len() {
        for t in [0.0, 0.25, 0.6, 1.0, 1.2] {
            assert_eq!(
                baked_st.pose(idx as u32, t),
                baked_mt.pose(idx as u32, t),
                "ST vs MT pose mismatch on node {idx} at t={t}"
            );
        }
    }
}

#[test]
fn boxes_rest_flush_on_large_trimesh_without_sinking() {
    // Large static terrain triangles (5 m each) with no ground plane: both flat
    // and tilted dynamic boxes must obtain multi-point clipped manifolds so no
    // corner sinks below the triangle surface.
    let s = scene(
        json!({
            "floor": {
                "mesh": {"geometry": {"terrain": {"size": [20, 20], "resolution": 4, "height": 0.0}}},
                "body": {"type": "static", "collider": "mesh", "friction": 1.0, "bounce": 0.05}
            },
            "flat": {
                "transform": {"position": [1.1, 0.5, 0.7]},
                "mesh": {"geometry": {"box": {"size": [1.2, 0.36, 0.8]}}},
                "body": {"mass": 2.0, "friction": 1.0, "bounce": 0.05}
            },
            "tilted": {
                "transform": {"position": [-1.3, 0.8, -0.9], "rotation": [12, 25, -18]},
                "mesh": {"geometry": {"box": {"size": [1.1, 0.34, 0.75]}}},
                "body": {"mass": 2.0, "friction": 1.0, "bounce": 0.05}
            }
        }),
        json!({"physics": {"ground": null}, "timeline": {"duration": 3.0, "loop": "once"}}),
    );
    let mut e = Evaluator::new(&s);
    let st = e.evaluate(2.8);
    let g = e.graph();
    for (id, half) in [
        ("flat", glam::Vec3::new(0.6, 0.18, 0.4)),
        ("tilted", glam::Vec3::new(0.55, 0.17, 0.375)),
    ] {
        let idx = g.index_of(id).unwrap() as usize;
        let m = st.world[idx];
        let mut min_y = f32::INFINITY;
        for sx in [-1.0f32, 1.0] {
            for sy in [-1.0f32, 1.0] {
                for sz in [-1.0f32, 1.0] {
                    let c = m.transform_point3(half * glam::Vec3::new(sx, sy, sz));
                    min_y = min_y.min(c.y);
                }
            }
        }
        assert!(
            (-0.015..=0.05).contains(&min_y),
            "box {id} lowest corner must rest flush on trimesh, got min_y={min_y:.4}"
        );
    }
}

#[test]
fn heavy_impact_does_not_tunnel_boxes_through_trimesh_terrain() {
    // A heavy fast sphere slams down onto stacked thin boxes resting on a
    // zero-thickness static terrain mesh (no ground plane): front-side
    // anti-push-through must keep every box above the terrain.
    let mut nodes = serde_json::Map::new();
    nodes.insert(
        "floor".into(),
        json!({
            "mesh": {"geometry": {"terrain": {"size": [24, 24], "resolution": 6, "height": 0.0}}},
            "body": {"type": "static", "collider": "mesh", "friction": 1.2, "bounce": 0.04}
        }),
    );
    for layer in 0..4 {
        for bx in -1..=1 {
            nodes.insert(
                format!("b_{layer}_{bx}"),
                json!({
                    "transform": {"position": [bx as f32 * 0.9, 0.16 + layer as f32 * 0.32, 0.0]},
                    "mesh": {"geometry": {"box": {"size": [0.85, 0.32, 0.65]}}},
                    "body": {"mass": 1.0, "friction": 1.0, "bounce": 0.04}
                }),
            );
        }
    }
    nodes.insert(
        "hammer".into(),
        json!({
            "transform": {"position": [0.0, 2.8, 0.0]},
            "mesh": {"geometry": {"sphere": {"radius": 1.1}}},
            "body": {"mass": 80.0, "velocity": [0, -14, 0], "friction": 0.8, "bounce": 0.05}
        }),
    );
    let s = scene(
        Value::Object(nodes),
        json!({"physics": {"ground": null}, "timeline": {"duration": 2.5, "loop": "once"}}),
    );
    let mut e = Evaluator::new(&s);
    for t in [0.5, 1.5, 2.4] {
        let st = e.evaluate(t);
        let g = e.graph();
        for layer in 0..4 {
            for bx in -1..=1 {
                let id = format!("b_{layer}_{bx}");
                let idx = g.index_of(&id).unwrap() as usize;
                let y = st.world[idx].w_axis.y;
                assert!(
                    y > -0.05,
                    "box {id} tunneled below trimesh at t={t}: y={y:.3}"
                );
            }
        }
    }
}
