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

/// A 12 x 1 grid sleeve whose one deform pose lifts its right end, blended
/// in by the node's `morph` track.
fn posed_sleeve(morph: f32, elbow_deg: f32, skinned: bool) -> Scene {
    let lift: Vec<[f32; 2]> = (0..26)
        .map(|i| [0.0, if i % 13 >= 7 { 1.6 } else { 0.0 }])
        .collect();
    let mut s = image_arm(
        elbow_deg,
        json!({"grid": [12, 1], "morph": [lift]}),
        json!({"bones": if skinned { json!(["shoulder", "elbow", "wrist"]) } else { json!([]) }}),
    );
    let v =
        json!({"target": "sleeve", "property": "morph", "keyframes": [{"t": 0, "value": morph}]});
    s.timeline
        .tracks
        .insert("pose".into(), serde_json::from_value(v).unwrap());
    s
}

#[test]
fn deform_poses_move_vertices_by_the_morph_track() {
    let Some(rest) = render(&posed_sleeve(0.0, 0.0, false)) else {
        return;
    };
    let lifted = render(&posed_sleeve(1.0, 0.0, false)).unwrap();
    let half = render(&posed_sleeve(0.5, 0.0, false)).unwrap();
    assert_eq!(top_right(&rest), 0);
    // The fully posed sleeve reaches higher than the half-posed one.
    let top = |img: &Image| {
        (0..img.height)
            .find(|&y| {
                (img.width / 2..img.width)
                    .any(|x| img.data[((y * img.width + x) * 4) as usize] > 128)
            })
            .unwrap_or(img.height)
    };
    assert!(
        top_right(&half) > 0 && top(&lifted) + 8 < top(&half),
        "{} {}",
        top(&lifted),
        top(&half)
    );
}

#[test]
fn deform_poses_blend_with_skinning() {
    let Some(bent) = render(&posed_sleeve(0.0, -40.0, true)) else {
        return;
    };
    // The elbow turns the forearm down; the pose lifts it back up.
    let both = render(&posed_sleeve(1.0, -40.0, true)).unwrap();
    assert_eq!(top_right(&bent), 0);
    assert!(top_right(&both) > 10, "lifted pixels {}", top_right(&both));
}

/// A skinned shape on a higher 2D layer still draws in front of a
/// backdrop on a lower one (skins keep their layer's depth).
#[test]
fn skinned_layers_stay_in_front() {
    let strip: Vec<[f32; 2]> = (0..7).map(|i| [-2.0 + i as f32 * 4.0 / 6.0, 0.0]).collect();
    let scene: Scene = serde_json::from_value(json!({
        "camera": {"projection": "orthographic", "position": [0, 0, 10], "target": [0, 0, 0], "ortho_height": 6},
        "post": {"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "materials": {"flat": {"color": "#ffffff", "unlit": true}, "back": {"color": "#000080", "unlit": true}},
        "nodes": {
            "backdrop": {"layer": 3, "mesh": {"geometry": {"shape": {"rect": [10, 10]}}, "material": "back"}},
            "shoulder": {"transform": {"position": [-2, 0, 0]}},
            "elbow": {"parent": "shoulder", "transform": {"position": [2, 0, 0]}},
            "sleeve": {"layer": 5, "mesh": {"geometry": {"shape": {"line": strip, "stroke": 0.6}}, "material": "flat",
                "skin": {"bones": ["shoulder", "elbow"]}}}
        }
    }))
    .unwrap();
    let Some(img) = render(&scene) else { return };
    let y = img.height / 2;
    let px = ((y * img.width + img.width / 4) * 4) as usize;
    assert!(
        img.data[px] > 128,
        "the sleeve is hidden behind the backdrop"
    );
}
