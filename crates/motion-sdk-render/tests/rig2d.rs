//! 2D bone rigs: a stroked limb inside a prefab bends with its copy's bones.

mod common;

use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::json;

fn arm(elbow_deg: f32) -> Scene {
    let strip: Vec<[f32; 2]> = (0..7).map(|i| [-2.0 + i as f32 * 4.0 / 6.0, 0.0]).collect();
    let scene = json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 6},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"flat": {"color": "#ffffff", "unlit": true}},
        "prefabs": {"arm": {"nodes": {
            "shoulder": {"transform": {"position": [-2, 0, 0]}},
            "elbow": {"parent": "shoulder", "transform": {"position": [2, 0, 0]}},
            "wrist": {"parent": "elbow", "transform": {"position": [2, 0, 0]}},
            "sleeve": {"mesh": {"geometry": {"shape": {"bezier": strip, "stroke": 0.6}}, "material": "flat",
                "skin": {"bones": ["shoulder", "elbow", "wrist"]}}}
        }}},
        "nodes": {"a": {"use": "arm"}},
        "timeline": {"duration": 1, "tracks": {"bend": {"target": "a.elbow", "property": "rotation",
            "keyframes": [{"t": 0, "value": [0, 0, elbow_deg]}]}}}
    });
    serde_json::from_value(scene).unwrap()
}

/// Lit pixels in the top-right quadrant (where a raised forearm goes).
fn top_right(img: &Image) -> usize {
    (0..img.height / 2 - 8)
        .flat_map(|y| (img.width / 2 + 4..img.width).map(move |x| (x, y)))
        .filter(|&(x, y)| img.data[((y * img.width + x) * 4) as usize] > 128)
        .count()
}

#[test]
fn stroked_limbs_bend_at_the_elbow() {
    let Some(mut r) = common::renderer(&arm(0.0)) else {
        return;
    };
    let straight = top_right(&r.render(0.0, RenderOptions::new(96, 96)).unwrap());
    let mut r = common::renderer(&arm(60.0)).unwrap();
    let bent = r.render(0.0, RenderOptions::new(96, 96)).unwrap();
    assert_eq!(straight, 0);
    assert!(top_right(&bent) > 60, "forearm pixels {}", top_right(&bent));
    // The upper arm stays put: the left half still has the sleeve on the axis.
    let y = bent.height / 2;
    assert!(bent.data[((y * bent.width + 20) * 4) as usize] > 128);
}

/// An image layer (a `rect` cut into a grid by `mesh`) skinned to a
/// shoulder-elbow-wrist chain.
fn image_arm(elbow_deg: f32, mesh: serde_json::Value, skin: serde_json::Value) -> Scene {
    let mut shape = json!({"rect": [4, 0.6]});
    shape
        .as_object_mut()
        .unwrap()
        .extend(mesh.as_object().unwrap().clone());
    let scene = json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 6},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "textures": {"art": {"src": "linear-gradient(90deg, #ffffff 70%, #ffffff00 70%)"}},
        "materials": {"art": {"color": "#ffffff", "unlit": true, "map": {"texture": "art"}}},
        "nodes": {
            "shoulder": {"transform": {"position": [-2, 0, 0]}},
            "elbow": {"parent": "shoulder", "transform": {"position": [2, 0, 0]}},
            "wrist": {"parent": "elbow", "transform": {"position": [2, 0, 0]}},
            "sleeve": {"mesh": {"geometry": {"shape": shape}, "material": "art", "skin": skin}}
        },
        "timeline": {"duration": 1, "tracks": {"bend": {"target": "elbow", "property": "rotation",
            "keyframes": [{"t": 0, "value": [0, 0, elbow_deg]}]}}}
    });
    serde_json::from_value(scene).unwrap()
}

fn render(scene: &Scene) -> Option<Image> {
    let mut r = common::renderer(scene)?;
    Some(r.render(0.0, RenderOptions::new(96, 96)).unwrap())
}

#[test]
fn image_meshes_bend_with_their_bones() {
    let bones = json!({"bones": ["shoulder", "elbow", "wrist"]});
    let Some(straight) = render(&image_arm(0.0, json!({"grid": [12, 1]}), bones.clone())) else {
        return;
    };
    let bent = render(&image_arm(60.0, json!({"grid": [12, 1]}), bones.clone())).unwrap();
    assert_eq!(top_right(&straight), 0);
    assert!(top_right(&bent) > 30, "forearm pixels {}", top_right(&bent));
    // A plain rect has no inner vertices: its far corners bend, but it
    // cannot curve like the grid does.
    let plain = render(&image_arm(60.0, json!({"grid": [1, 1]}), bones)).unwrap();
    assert!(top_right(&plain) < top_right(&bent));
}

#[test]
fn hand_weights_override_the_automatic_ones() {
    // Every grid vertex pinned to the shoulder: the elbow turning does not
    // bend the sleeve.
    let pinned: Vec<[u32; 2]> = (0..26).map(|i| [i, 0]).collect();
    let skin = json!({"bones": ["shoulder", "elbow", "wrist"], "weights": pinned, "blend": 0.3});
    let Some(img) = render(&image_arm(60.0, json!({"grid": [12, 1]}), skin)) else {
        return;
    };
    assert_eq!(top_right(&img), 0);
}

#[test]
fn contour_meshes_trim_to_the_image() {
    // The art covers the left 70%: a contour mesh still draws it, and the
    // trimmed cells leave the transparent end empty.
    let mesh = json!({"grid": [12, 1], "alpha": 0.5});
    let Some(img) = render(&image_arm(0.0, mesh.clone(), json!({"bones": []}))) else {
        return;
    };
    let lit = |x: u32| img.data[(((img.height / 2) * img.width + x) * 4) as usize] > 128;
    assert!(lit(img.width / 2 - 10) && !lit(img.width / 2 + 22));
    let bent = render(&image_arm(
        60.0,
        mesh,
        json!({"bones": ["shoulder", "elbow", "wrist"]}),
    ))
    .unwrap();
    assert!(top_right(&bent) > 10, "forearm pixels {}", top_right(&bent));
}
