//! Gaussian splats (`splats` on nodes): procedural shapes, loaded files,
//! solid and soft draws, depth and ordering.
#![cfg(feature = "splat")]

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 96;
const H: u32 = 64;

fn scene(v: Value) -> Scene {
    serde_json::from_value(v).unwrap()
}

fn render(v: Value) -> Option<Image> {
    let scene = scene(v);
    let mut r = common::renderer(&scene)?;
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

fn base(nodes: Value) -> Value {
    json!({
        "camera": {"position": [0, 0, 6], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null},
        "nodes": nodes
    })
}

fn ball(falloff: f32, color: &str) -> Value {
    json!({"splats": {
        "falloff": falloff, "spacing": 0.08,
        "shapes": [{"shape": {"sphere": {"radius": 1.5}}, "color": color}]
    }})
}

fn centre(img: &Image) -> [u8; 4] {
    img.pixel(W / 2, H / 2)
}

#[test]
fn a_splat_ball_draws_in_its_colour_and_leaves_the_corners() {
    for falloff in [0.0, 1.0] {
        let Some(img) = render(base(json!({"b": ball(falloff, "#ff2010")}))) else {
            return;
        };
        let c = centre(&img);
        assert!(
            c[0] > 150 && c[1] < 60 && c[2] < 60,
            "falloff {falloff}: {c:?}"
        );
        let corner = img.pixel(1, 1);
        assert!(
            corner[0] < 4 && corner[1] < 4,
            "falloff {falloff}: {corner:?}"
        );
    }
}

#[test]
fn baked_light_shades_the_ball() {
    let mut b = ball(0.0, "#ffffff");
    b["splats"]["light"] = json!({
        "sun_direction": [-1, 0, 0.3], "sun_intensity": 1.0,
        "sky": "#202020", "ground": "#202020", "shadows": false
    });
    let Some(img) = render(base(json!({"b": b}))) else {
        return;
    };
    // The sun is on the left: the left of the ball is lit, the right is not.
    let l = img.pixel(W / 2 - 14, H / 2)[0];
    let r = img.pixel(W / 2 + 14, H / 2)[0];
    assert!(l > r + 40, "{l} vs {r}");
}

fn wall(z: f32, color: &str) -> Value {
    json!({"shape": {"box": {"size": [4, 4, 0.1]}}, "position": [0, 0, z], "color": color})
}

#[test]
fn nearer_soft_splats_cover_farther_ones_from_either_side() {
    for (cam_z, want_red) in [(6.0, true), (-6.0, false)] {
        let mut v = base(json!({"s": {"splats": {"falloff": 1.0, "spacing": 0.05,
            "shapes": [wall(1.0, "#ff0000"), wall(-1.0, "#0000ff")]}}}));
        v["camera"]["position"] = json!([0, 0, cam_z]);
        let Some(img) = render(v) else {
            return;
        };
        let c = centre(&img);
        let (near, far) = if want_red { (c[0], c[2]) } else { (c[2], c[0]) };
        assert!(near > 150 && far < 50, "{c:?} (camera at {cam_z})");
    }
}

#[test]
fn separate_soft_clouds_are_ordered_by_depth_too() {
    for (red_z, want_red) in [(1.0, true), (-1.0, false)] {
        let cloud = |z: f32, color: &str| json!({"splats": {"falloff": 1.0, "spacing": 0.05, "shapes": [wall(z, color)]}});
        let Some(img) = render(base(json!({
            "red": cloud(red_z, "#ff0000"),
            "blue": cloud(-red_z, "#0000ff"),
        }))) else {
            return;
        };
        let c = centre(&img);
        let (near, far) = if want_red { (c[0], c[2]) } else { (c[2], c[0]) };
        assert!(near > 150 && far < 50, "{c:?} (red at {red_z})");
    }
}

#[test]
fn solid_splats_write_depth_so_meshes_in_front_hide_them() {
    let Some(img) = render(
        base(json!({
            "b": ball(0.0, "#ff0000"),
            "front": {"transform": {"position": [0, 0, 2]},
                "mesh": {"geometry": {"sphere": {"radius": 0.8}}, "material": "g"}}
        }))
        .tap(|v| {
            v["materials"] = json!({"g": {"color": "#00ff00", "emissive": "#00ff00"}});
        }),
    ) else {
        return;
    };
    let c = centre(&img);
    assert!(c[1] > c[0] + 80, "mesh should be in front: {c:?}");
}

trait Tap: Sized {
    fn tap(self, f: impl FnOnce(&mut Self)) -> Self;
}
impl Tap for Value {
    fn tap(mut self, f: impl FnOnce(&mut Self)) -> Self {
        f(&mut self);
        self
    }
}

/// One `.splat` record: position, scale, rgba, rotation (identity).
fn record(pos: [f32; 3], scale: f32, rgba: [u8; 4]) -> Vec<u8> {
    let mut b = Vec::new();
    for v in pos.iter().copied().chain([scale; 3]) {
        b.extend(v.to_le_bytes());
    }
    b.extend(rgba);
    b.extend([255u8, 128, 128, 128]);
    b
}

#[test]
fn splat_files_load_after_the_scene_asks_for_them() {
    let sc = scene(base(
        json!({"cloud": {"splats": {"src": "cloud.splat", "falloff": 0.0}}}),
    ));
    let Some(mut r) = common::renderer(&sc) else {
        return;
    };
    assert_eq!(r.missing_splats(), ["cloud.splat".to_string()]);
    let before = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    assert!(centre(&before)[1] < 4);
    let bytes = record([0.0, 0.0, 0.0], 0.8, [0, 255, 0, 255]);
    r.load_splat(&sc, "cloud.splat", &bytes).unwrap();
    assert!(r.missing_splats().is_empty());
    let after = r.render(0.0, RenderOptions::new(W, H)).unwrap();
    let c = centre(&after);
    assert!(c[1] > 150 && c[0] < 60, "{c:?}");
    assert!(r.load_splat(&sc, "bad.txt", &[0; 32]).is_err());
}

#[test]
fn opacity_and_visibility_apply_to_the_cloud() {
    let sheet = |extra: Value| {
        let mut n = json!({"splats": {"falloff": 1.0, "spacing": 0.05,
            "shapes": [wall(0.0, "#ffffff")]}});
        for (k, v) in extra.as_object().unwrap() {
            n["splats"][k] = v.clone();
        }
        n
    };
    let (Some(full), Some(half)) = (
        render(base(json!({"b": sheet(json!({}))}))),
        render(base(json!({"b": sheet(json!({"opacity": 0.03}))}))),
    ) else {
        return;
    };
    let (f, h) = (centre(&full)[0] as i32, centre(&half)[0] as i32);
    assert!(f > 200 && h < f - 60 && h > 10, "{h} vs {f}");
    let mut hidden = sheet(json!({}));
    hidden["visible"] = json!(false);
    let Some(img) = render(base(json!({"b": hidden}))) else {
        return;
    };
    assert!(centre(&img)[0] < 4);
}

#[test]
fn docs_example_matches_its_golden() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../..");
    let json = std::fs::read_to_string(root.join("apps/docs/examples/splats.json")).unwrap();
    let scene: Scene = serde_json::from_str(&json).unwrap();
    let Some(mut r) = common::renderer(&scene) else {
        return;
    };
    let actual = r.render(0.0, RenderOptions::new(320, 200)).unwrap();
    let golden_path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/golden/splats.png");
    if std::env::var_os("UPDATE_GOLDEN").is_some() || !golden_path.exists() {
        actual.save_png(&golden_path).unwrap();
        eprintln!("wrote {}", golden_path.display());
        return;
    }
    let golden = Image::load_png(&golden_path).unwrap();
    let diff = actual.diff(&golden).expect("same size as golden");
    assert!(
        diff.mean <= 3.0 && diff.outliers <= 0.03,
        "splats golden: {diff:?}"
    );
}

fn b64(bytes: &[u8]) -> String {
    const A: &[u8] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut s = String::new();
    for c in bytes.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for k in 0..4 {
            if k <= c.len() {
                s.push(A[(n >> (18 - 6 * k) & 63) as usize] as char);
            } else {
                s.push('=');
            }
        }
    }
    s
}

/// A 4 x 4 square in the xy plane facing +z, as glTF text with its buffer embedded.
fn square_gltf() -> Vec<u8> {
    let mut buf = Vec::new();
    for p in [
        [-2.0f32, -2.0, 0.0],
        [2.0, -2.0, 0.0],
        [2.0, 2.0, 0.0],
        [-2.0, 2.0, 0.0],
    ] {
        for v in p {
            buf.extend(v.to_le_bytes());
        }
    }
    for i in [0u16, 1, 2, 0, 2, 3] {
        buf.extend(i.to_le_bytes());
    }
    json!({
        "asset": {"version": "2.0"},
        "buffers": [{"byteLength": 60, "uri": format!("data:application/octet-stream;base64,{}", b64(&buf))}],
        "bufferViews": [
            {"buffer": 0, "byteOffset": 0, "byteLength": 48, "target": 34962},
            {"buffer": 0, "byteOffset": 48, "byteLength": 12, "target": 34963}
        ],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 4, "type": "VEC3",
             "min": [-2, -2, 0], "max": [2, 2, 0]},
            {"bufferView": 1, "componentType": 5123, "count": 6, "type": "SCALAR"}
        ],
        "meshes": [{"name": "panel", "primitives": [{"attributes": {"POSITION": 0}, "indices": 1}]}],
        "nodes": [{"mesh": 0, "name": "panel"}],
        "scenes": [{"nodes": [0]}],
        "scene": 0
    })
    .to_string()
    .into_bytes()
}

#[test]
fn glb_meshes_are_sampled_into_splats_and_lit() {
    let cloud = |sun: f32| {
        let mut n = json!({"splats": {
            "falloff": 0.0, "spacing": 0.1,
            "meshes": [{"src": "panel.gltf", "parts": {"panel": {"color": "#ffffff"}}}],
            "light": {"sun_direction": [0, 0, 1], "sun_intensity": sun,
                      "sky": "#000000", "ground": "#000000", "shadows": false}
        }});
        n["splats"]["scale"] = json!(1.0);
        n
    };
    let mut out = Vec::new();
    for sun in [1.0, 0.0] {
        let sc = scene(base(json!({"m": cloud(sun)})));
        let Some(mut r) = common::renderer(&sc) else {
            return;
        };
        assert_eq!(r.missing_splats(), ["panel.gltf".to_string()]);
        let before = r.render(0.0, RenderOptions::new(W, H)).unwrap();
        assert!(
            centre(&before)[0] < 4,
            "nothing draws before the model loads"
        );
        r.load_splat(&sc, "panel.gltf", &square_gltf()).unwrap();
        assert!(r.missing_splats().is_empty());
        out.push(centre(&r.render(0.0, RenderOptions::new(W, H)).unwrap()));
    }
    // Facing the sun it is bright; with no light it is black.
    assert!(out[0][0] > 150, "{:?}", out[0]);
    assert!(out[1][0] < 20, "{:?}", out[1]);
}

/// A hand-authored two-bone arm (a 0.2 wide strip from y = 0 to 2, the top
/// row on the "elbow" joint at y = 1) with one 1 s clip, "bend", that turns
/// the elbow +90 degrees about z.
fn arm_gltf() -> Vec<u8> {
    let f = |v: &[f32]| v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let mut b = f(&[
        -0.1, 0.0, 0.0, 0.1, 0.0, 0.0, -0.1, 1.0, 0.0, 0.1, 1.0, 0.0, -0.1, 2.0, 0.0, 0.1, 2.0, 0.0,
    ]);
    for i in [0u16, 1, 3, 0, 3, 2, 2, 3, 5, 2, 5, 4] {
        b.extend(i.to_le_bytes());
    }
    b.extend([0u8, 1, 0, 0].repeat(6));
    for row in [0, 0, 1, 1, 2, 2] {
        b.extend(f(match row {
            0 => &[1.0, 0.0, 0.0, 0.0],
            1 => &[0.5, 0.5, 0.0, 0.0],
            _ => &[0.0, 1.0, 0.0, 0.0],
        }));
    }
    b.extend(f(&[
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1.,
    ]));
    b.extend(f(&[
        1., 0., 0., 0., 0., 1., 0., 0., 0., 0., 1., 0., 0., -1., 0., 1.,
    ]));
    b.extend(f(&[0.0, 1.0]));
    let h = std::f32::consts::FRAC_1_SQRT_2;
    b.extend(f(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0, h, h]));
    assert_eq!(b.len(), 384);
    let view = |o: usize, l: usize| json!({"buffer": 0, "byteOffset": o, "byteLength": l});
    json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0, 1]}],
        "nodes": [
            {"name": "arm", "mesh": 0, "skin": 0},
            {"name": "shoulder", "children": [2]},
            {"name": "elbow", "translation": [0, 1, 0]}
        ],
        "meshes": [{"name": "Arm", "primitives": [{"attributes":
            {"POSITION": 0, "JOINTS_0": 2, "WEIGHTS_0": 3}, "indices": 1}]}],
        "skins": [{"joints": [1, 2], "inverseBindMatrices": 4}],
        "animations": [{"name": "bend", "samplers": [{"input": 5, "output": 6}],
            "channels": [{"sampler": 0, "target": {"node": 2, "path": "rotation"}}]}],
        "buffers": [{"byteLength": 384,
            "uri": format!("data:application/octet-stream;base64,{}", b64(&b))}],
        "bufferViews": [view(0, 72), view(72, 24), view(96, 24), view(120, 96),
            view(216, 128), view(344, 8), view(352, 32)],
        "accessors": [
            {"bufferView": 0, "componentType": 5126, "count": 6, "type": "VEC3"},
            {"bufferView": 1, "componentType": 5123, "count": 12, "type": "SCALAR"},
            {"bufferView": 2, "componentType": 5121, "count": 6, "type": "VEC4"},
            {"bufferView": 3, "componentType": 5126, "count": 6, "type": "VEC4"},
            {"bufferView": 4, "componentType": 5126, "count": 2, "type": "MAT4"},
            {"bufferView": 5, "componentType": 5126, "count": 2, "type": "SCALAR"},
            {"bufferView": 6, "componentType": 5126, "count": 2, "type": "VEC4"}
        ]
    })
    .to_string()
    .into_bytes()
}

/// Lit pixels left of the arm's upright column, in it, and right of it.
fn arm_sides(img: &Image) -> [usize; 3] {
    let mut n = [0; 3];
    for y in 0..H {
        for x in 0..W {
            if img.pixel(x, y)[0] > 40 {
                n[if x < 42 {
                    0
                } else if x <= 54 {
                    1
                } else {
                    2
                }] += 1;
            }
        }
    }
    n
}

fn arm_frames(falloff: f32, animation: Value, times: &[f64]) -> Option<Vec<Image>> {
    let mut sc = base(json!({"m": {"splats": {
        "falloff": falloff, "spacing": 0.04,
        "meshes": [{"src": "arm.gltf", "parts": {"Arm": {"color": "#ffffff"}}}]
    }}}));
    sc["camera"] = json!({"position": [0, 1, 6], "target": [0, 1, 0], "fov": 40});
    if !animation.is_null() {
        sc["nodes"]["m"]["splats"]["meshes"][0]["animation"] = animation;
    }
    let sc = scene(sc);
    let mut r = common::renderer(&sc)?;
    r.load_splat(&sc, "arm.gltf", &arm_gltf()).unwrap();
    Some(
        times
            .iter()
            .map(|&t| r.render(t, RenderOptions::new(W, H)).unwrap())
            .collect(),
    )
}

#[test]
fn mesh_splats_follow_their_models_skinned_clip() {
    for falloff in [0.0, 1.0] {
        let anim = json!({"clip": "bend", "loop": false});
        let Some(f) = arm_frames(falloff, anim, &[0.0, 1.0, 0.0]) else {
            return;
        };
        let [l0, m0, r0] = arm_sides(&f[0]);
        assert!(m0 > 40 && l0 == 0 && r0 == 0, "upright: {l0} {m0} {r0}");
        // The upper half turns +90 degrees about z: it points to -x.
        let [l1, m1, r1] = arm_sides(&f[1]);
        assert!(l1 > 20 && m1 < m0 && r1 == 0, "bent: {l1} {m1} {r1}");
        // Scrubbing back puts every splat back where it was sampled.
        assert_eq!(f[2].diff(&f[0]).unwrap().max, 0, "falloff {falloff}");
    }
    // Without `animation` the cloud keeps the rest pose, and at t = 0 the
    // posed cloud matches it exactly.
    let still = arm_frames(0.0, Value::Null, &[0.0, 1.0]).unwrap();
    assert_eq!(still[1].diff(&still[0]).unwrap().max, 0);
    let posed = arm_frames(0.0, json!({"clip": "bend"}), &[0.0]).unwrap();
    assert_eq!(posed[0].diff(&still[0]).unwrap().max, 0);
    // A clip the file doesn't have plays nothing.
    let none = arm_frames(0.0, json!({"clip": "wave"}), &[1.0]).unwrap();
    assert_eq!(none[0].diff(&still[0]).unwrap().max, 0);
}

#[test]
fn exposure_saturation_and_tint_grade_the_cloud() {
    let mut grey = ball(0.0, "#808080");
    let Some(plain) = render(base(json!({"b": grey.clone()}))) else {
        return;
    };
    grey["splats"]["exposure"] = json!(1);
    let brighter = render(base(json!({"b": grey.clone()}))).unwrap();
    assert!(
        centre(&brighter)[0] > centre(&plain)[0] + 40,
        "{:?} vs {:?}",
        centre(&brighter),
        centre(&plain)
    );
    grey["splats"]["exposure"] = json!(0);
    grey["splats"]["tint"] = json!("#ff0000");
    let red = centre(&render(base(json!({"b": grey}))).unwrap());
    assert!(red[0] > 100 && red[1] < 10 && red[2] < 10, "{red:?}");

    let mut colour = ball(0.0, "#ff2010");
    colour["splats"]["saturation"] = json!(0);
    let c = centre(&render(base(json!({"b": colour}))).unwrap());
    assert!(c[0].abs_diff(c[1]) < 4 && c[1].abs_diff(c[2]) < 4, "{c:?}");
}

#[test]
fn splats_fade_into_the_scene_fog_unless_told_not_to() {
    let fogged = |fog: bool| {
        let mut v = base(json!({"b": {"splats": {
            "falloff": 0, "spacing": 0.08, "fog": fog,
            "shapes": [{"shape": {"sphere": {"radius": 1.5}}, "color": "#ff2010"}]
        }}}));
        v["environment"]["fog"] = json!({"density": 0.6, "color": "#00ff00"});
        // Fog starts at the camera's target distance: bring it close.
        v["camera"]["target"] = json!([0, 0, 5]);
        render(v).map(|img| centre(&img))
    };
    let Some(on) = fogged(true) else {
        return;
    };
    let off = fogged(false).unwrap();
    assert!(
        on[1] > off[1] + 60 && on[0] + 60 < off[0],
        "{on:?} vs {off:?}"
    );
}
