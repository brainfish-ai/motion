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
