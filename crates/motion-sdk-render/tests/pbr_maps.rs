//! Normal maps (tangent space, glTF `normalTexture`) and metallic-roughness
//! maps (glTF `metallicRoughnessTexture`: green roughness, blue metalness).
//! The textures here are tiny hand-authored solid colours.

mod common;

use std::path::Path;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const W: u32 = 48;
const H: u32 = 48;

fn data_uri(img: &Image) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let png = img.encode_png();
    let mut s = String::from("data:image/png;base64,");
    for c in png.chunks(3) {
        let n = (c[0] as u32) << 16
            | (*c.get(1).unwrap_or(&0) as u32) << 8
            | *c.get(2).unwrap_or(&0) as u32;
        for i in 0..4 {
            s.push(if i <= c.len() {
                T[(n >> (18 - 6 * i) & 63) as usize] as char
            } else {
                '='
            });
        }
    }
    s
}

/// A 4x4 image of one colour.
fn solid(rgb: [u8; 3]) -> Image {
    Image {
        width: 4,
        height: 4,
        data: (0..16)
            .flat_map(|_| [rgb[0], rgb[1], rgb[2], 255])
            .collect(),
    }
}

/// A tangent-space normal as a normal-map texel.
fn encode(n: [f32; 3]) -> [u8; 3] {
    let l = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
    n.map(|c| ((c / l * 0.5 + 0.5) * 255.0).round() as u8)
}

/// A grey plane facing the camera, lit by one light travelling along
/// `light`, with `material` merged in and `tex` loaded as texture "t".
fn render(
    material: Value,
    tex: Option<[u8; 3]>,
    light: [f32; 3],
    geometry: Value,
) -> Option<Image> {
    let mut m = json!({"color": "#808080", "roughness": 1, "metalness": 0});
    m.as_object_mut()
        .unwrap()
        .extend(material.as_object().unwrap().clone());
    let mut scene = json!({
        "camera": {"position": [0, 0, 3], "target": [0, 0, 0], "fov": 40},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "lighting": {"rig": null, "lights": {"key": {"directional": {"direction": light, "intensity": 2}}}},
        "materials": {"m": m},
        "nodes": {"p": {"mesh": {"geometry": geometry, "material": "m"}}}
    });
    if let Some(rgb) = tex {
        scene["textures"] = json!({"t": {"src": data_uri(&solid(rgb))}});
    }
    let scene: Scene = serde_json::from_value(scene).unwrap();
    let mut r = common::renderer(&scene)?;
    if tex.is_some() {
        let errors = r.load_textures(&scene, Path::new("."));
        assert!(errors.is_empty(), "{errors:?}");
    }
    Some(r.render(0.0, RenderOptions::new(W, H)).unwrap())
}

fn plane() -> Value {
    json!({"box": {"size": [2.5, 2.5, 0.01]}})
}

/// Mean brightness of the centre 16x16 pixels.
fn centre(img: &Image) -> f32 {
    let mut s = 0u32;
    for y in 16..32 {
        for x in 16..32 {
            let p = img.pixel(x, y);
            s += p[0] as u32 + p[1] as u32 + p[2] as u32;
        }
    }
    s as f32 / (256.0 * 3.0)
}

fn normal_map(n: [f32; 3], extra: Value) -> (Value, Option<[u8; 3]>) {
    let mut m = json!({"normal_map": {"texture": "t"}});
    m.as_object_mut()
        .unwrap()
        .extend(extra.as_object().unwrap().clone());
    (m, Some(encode(n)))
}

#[test]
fn flat_normal_map_matches_no_map() {
    // Light from the upper right, at a slant so tilts would show.
    let light = [-0.5, -0.5, -1.0];
    let Some(plain) = render(json!({}), None, light, plane()) else {
        return;
    };
    let (m, t) = normal_map([0.0, 0.0, 1.0], json!({}));
    let flat = render(m, t, light, plane()).unwrap();
    let (a, b) = (centre(&plain), centre(&flat));
    assert!(a > 20.0, "lit {a}");
    assert!((a - b).abs() <= 2.0, "flat map {b} vs none {a}");
}

#[test]
fn tilted_normals_follow_the_light_in_tangent_space() {
    // +X (red) is right and +Y (green) is up, as glTF and Blender bake.
    let light_from_right = [-1.0, 0.0, -0.6];
    let light_from_above = [0.0, -1.0, -0.6];
    let tilt_right = [0.6, 0.0, 0.8];
    let tilt_up = [0.0, 0.6, 0.8];
    let Some(plain) = render(json!({}), None, light_from_right, plane()) else {
        return;
    };
    let plain = centre(&plain);
    let (m, t) = normal_map(tilt_right, json!({}));
    let toward = centre(&render(m.clone(), t, light_from_right, plane()).unwrap());
    let away = centre(&render(m, t, [1.0, 0.0, -0.6], plane()).unwrap());
    assert!(
        toward > plain + 8.0,
        "tilt toward the light brightens: {toward} vs {plain}"
    );
    assert!(away < plain - 8.0, "tilt away darkens: {away} vs {plain}");

    let plain_up = centre(&render(json!({}), None, light_from_above, plane()).unwrap());
    let (m, t) = normal_map(tilt_up, json!({}));
    let up = centre(&render(m, t, light_from_above, plane()).unwrap());
    assert!(up > plain_up + 8.0, "green is up: {up} vs {plain_up}");

    // normal_scale 0 flattens the map; 1 is as baked.
    let (m, t) = normal_map(tilt_right, json!({"normal_scale": 0}));
    let zero = centre(&render(m, t, light_from_right, plane()).unwrap());
    assert!(
        (zero - plain).abs() <= 2.0,
        "scale 0 {zero} vs flat {plain}"
    );
}

#[test]
fn normal_maps_work_on_curved_generated_geometry() {
    // A sphere's generated tangents: a right-tilted map shifts the lit side
    // of a front-lit ball, so its left and right halves differ.
    let sphere = json!({"sphere": {"radius": 1, "segments": 48}});
    let light = [0.0, 0.0, -1.0];
    let Some(plain) = render(json!({}), None, light, sphere.clone()) else {
        return;
    };
    let (m, t) = normal_map([0.7, 0.0, 0.7], json!({}));
    let tilted = render(m, t, light, sphere).unwrap();
    let half = |img: &Image, right: bool| {
        let mut s = 0u32;
        for y in 12..36 {
            for x in 0..W / 2 {
                let x = if right { W / 2 + x } else { x };
                let p = img.pixel(x, y);
                s += p[0] as u32 + p[1] as u32 + p[2] as u32;
            }
        }
        s as f32
    };
    let sym = (half(&plain, true) - half(&plain, false)).abs() / half(&plain, false);
    let skew = (half(&tilted, true) - half(&tilted, false)).abs() / half(&tilted, false);
    assert!(sym < 0.03, "plain ball is symmetric ({sym})");
    assert!(skew > 0.15, "tilted normals skew the shading ({skew})");
}

#[test]
fn metallic_roughness_map_scales_metal_and_rough() {
    // A shiny white plane facing a light behind the camera: rough 1 is
    // diffuse; G = 0.25 makes it glossy (a brighter centre highlight); B = 1
    // with metalness 1 turns it metal (no diffuse, so dimmer off-highlight).
    let light = [0.0, 0.0, -1.0];
    let base = json!({"color": "#ffffff", "metalness": 1, "roughness": 1, "metallic_roughness_map": {"texture": "t"}});
    let Some(diffuse) = render(base.clone(), Some([255, 255, 0]), light, plane()) else {
        return;
    };
    let glossy = render(base.clone(), Some([255, 64, 0]), light, plane()).unwrap();
    let metal = render(base, Some([255, 255, 255]), light, plane()).unwrap();
    let (d, g, m) = (centre(&diffuse), centre(&glossy), centre(&metal));
    assert!(
        g > d + 10.0,
        "lower roughness from G sharpens the highlight: {g} vs {d}"
    );
    assert!((d - m).abs() > 10.0, "B drives metalness: {m} vs {d}");
}
