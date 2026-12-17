mod common;

use motion_sdk_render::controlnet::{compose_grid, ClayMood, ControlNetOptions, DepthMode};
use motion_sdk_render::RenderOptions;
use motion_sdk_spec::Scene;

#[test]
fn renders_synchronized_controlnet_four_pass_and_bvh_mannequin() {
    let scene_json = serde_json::json!({
        "canvas": { "width": 160, "height": 90, "fps": 30 },
        "camera": {
            "position": [0.0, 1.15, 3.4],
            "target": [0.0, 0.95, 0.0],
            "fov": 40.0
        },
        "nodes": {
            "floor": {
                "mesh": {
                    "geometry": { "box": { "size": [8.0, 0.05, 8.0] } },
                    "material": "matte"
                },
                "transform": { "position": [0.0, -0.025, 0.0] }
            },
            "hero": {
                "mesh": {
                    "geometry": {
                        "model": {
                            "src": "assets/characters/mannequin.glb",
                            "fit": 1.75,
                            "animation": {
                                "clip": "bvh:inline_test.bvh",
                                "loop": true,
                                "plant_feet": true
                            }
                        }
                    }
                }
            }
        }
    });

    let scene: Scene = serde_json::from_value(scene_json).expect("valid scene");
    let Some(mut renderer) = common::renderer(&scene) else {
        return;
    };

    let examples_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples");
    // Load the shipped CC0 mannequin from examples/assets/characters/mannequin.glb.
    let glb = std::fs::read(examples_dir.join("assets/characters/mannequin.glb"))
        .expect("shipped mannequin.glb");
    renderer
        .load_model(&scene, "assets/characters/mannequin.glb", &glb)
        .expect("load mannequin");

    assert!(
        renderer
            .missing_bvhs()
            .iter()
            .any(|s| s == "inline_test.bvh"),
        "expected inline_test.bvh to be reported missing before load_bvh"
    );

    let bvh_text = r#"HIERARCHY
ROOT Hips
{
    OFFSET 0.0 95.0 0.0
    CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation
    JOINT Spine
    {
        OFFSET 0.0 15.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT Chest
        {
            OFFSET 0.0 20.0 0.0
            CHANNELS 3 Zrotation Xrotation Yrotation
            JOINT Neck
            {
                OFFSET 0.0 15.0 0.0
                CHANNELS 3 Zrotation Xrotation Yrotation
                JOINT Head
                {
                    OFFSET 0.0 12.0 0.0
                    CHANNELS 3 Zrotation Xrotation Yrotation
                    End Site { OFFSET 0.0 14.0 0.0 }
                }
            }
            JOINT LeftArm
            {
                OFFSET 18.0 10.0 0.0
                CHANNELS 3 Zrotation Xrotation Yrotation
                JOINT LeftForeArm
                {
                    OFFSET 28.0 0.0 0.0
                    CHANNELS 3 Zrotation Xrotation Yrotation
                    JOINT LeftHand
                    {
                        OFFSET 25.0 0.0 0.0
                        CHANNELS 3 Zrotation Xrotation Yrotation
                        End Site { OFFSET 8.0 0.0 0.0 }
                    }
                }
            }
            JOINT RightArm
            {
                OFFSET -18.0 10.0 0.0
                CHANNELS 3 Zrotation Xrotation Yrotation
                JOINT RightForeArm
                {
                    OFFSET -28.0 0.0 0.0
                    CHANNELS 3 Zrotation Xrotation Yrotation
                    JOINT RightHand
                    {
                        OFFSET -25.0 0.0 0.0
                        CHANNELS 3 Zrotation Xrotation Yrotation
                        End Site { OFFSET -8.0 0.0 0.0 }
                    }
                }
            }
        }
    }
    JOINT LeftUpLeg
    {
        OFFSET 10.0 -5.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT LeftLeg
        {
            OFFSET 0.0 -44.0 0.0
            CHANNELS 3 Zrotation Xrotation Yrotation
            JOINT LeftFoot
            {
                OFFSET 0.0 -42.0 0.0
                CHANNELS 3 Zrotation Xrotation Yrotation
                End Site { OFFSET 0.0 -4.0 12.0 }
            }
        }
    }
    JOINT RightUpLeg
    {
        OFFSET -10.0 -5.0 0.0
        CHANNELS 3 Zrotation Xrotation Yrotation
        JOINT RightLeg
        {
            OFFSET 0.0 -44.0 0.0
            CHANNELS 3 Zrotation Xrotation Yrotation
            JOINT RightFoot
            {
                OFFSET 0.0 -42.0 0.0
                CHANNELS 3 Zrotation Xrotation Yrotation
                End Site { OFFSET 0.0 -4.0 12.0 }
            }
        }
    }
}
MOTION
Frames: 2
Frame Time: 0.5
0 95 0 0 0 0  0 0 0  0 0 0  0 0 0  0 0 0  -35 0 15  0 45 0  0 0 0  35 0 -15  0 30 0  0 0 0  0 -15 0  0 20 0  0 -5 0  0 15 0  0 10 0  0 0 0
0 96 5 0 8 15  0 5 0  0 8 0  0 -5 0  0 0 0  -60 20 25  0 65 0  0 0 0  25 -10 -20  0 45 0  0 0 0  0 -25 0  0 35 0  0 -10 0  0 20 0  0 15 0  0 0 0
"#;
    renderer
        .load_bvh(&scene, "inline_test.bvh", bvh_text)
        .expect("load bvh");
    assert!(renderer.missing_bvhs().is_empty());

    let opts = RenderOptions::new(160, 90);
    let cn_opts = ControlNetOptions {
        mood: ClayMood::Studio,
        gutter: 4,
        ..Default::default()
    };
    let frame = renderer
        .render_controlnet(0.25, opts, &cn_opts)
        .expect("render controlnet 4-pass");

    assert_eq!((frame.clay.width, frame.clay.height), (160, 90));
    assert_eq!((frame.depth.width, frame.depth.height), (160, 90));
    assert_eq!((frame.normal.width, frame.normal.height), (160, 90));
    assert_eq!((frame.pose.width, frame.pose.height), (160, 90));

    // Clay must have lit foreground variation above black.
    let clay_bright = frame
        .clay
        .data
        .chunks_exact(4)
        .filter(|px| px[0] > 80 && px[1] > 75 && px[2] > 70)
        .count();
    assert!(clay_bright > 100, "clay pass too dark: {clay_bright}");

    // Depth must span both background (0) and bright foreground (> 120).
    let depth_bg = frame
        .depth
        .data
        .chunks_exact(4)
        .filter(|px| px[0] == 0)
        .count();
    let depth_fg = frame
        .depth
        .data
        .chunks_exact(4)
        .filter(|px| px[0] > 100)
        .count();
    assert!(depth_bg > 50, "expected background depth pixels");
    assert!(depth_fg > 100, "expected bright foreground depth pixels");

    // Normal must have non-background surface orientations (deviating from neutral [128,128,255]).
    let normal_fg = frame
        .normal
        .data
        .chunks_exact(4)
        .filter(|px| (px[0] as i32 - 128).abs() > 25 || (px[1] as i32 - 128).abs() > 25)
        .count();
    assert!(
        normal_fg > 100,
        "expected varied normal pixels: {normal_fg}"
    );

    // OpenPose pass must contain colored skeleton pixels from the BVH-driven mannequin.
    let pose_px = frame
        .pose
        .data
        .chunks_exact(4)
        .filter(|px| px[0] > 40 || px[1] > 40 || px[2] > 40)
        .count();
    assert!(
        pose_px > 60,
        "expected visible OpenPose skeleton pixels: {pose_px}"
    );

    // Matte depth: the actor band (>= 0.5) is separated from the set (<= 0.4).
    let depth_at = |img: &motion_sdk_render::Image, x: i32, y: i32| -> u8 {
        let (x, y) = (x.clamp(0, 159) as usize, y.clamp(0, 89) as usize);
        img.data[(y * 160 + x) * 4]
    };
    let between = frame
        .depth
        .data
        .chunks_exact(4)
        .filter(|px| px[0] > 108 && px[0] < 122)
        .count();
    assert!(
        between * 100 < 160 * 90,
        "actor and set depth bands blur together: {between} pixels in the gap"
    );

    // Every body keypoint registers on the actor's silhouette in the matte.
    assert_eq!(frame.keypoints.len(), 1, "one humanoid actor");
    let body: Vec<_> = frame.keypoints[0][..14].iter().flatten().collect();
    assert!(body.len() >= 12, "expected projected body keypoints");
    let on_actor = body
        .iter()
        .filter(|p| {
            let (x, y) = (p.x.floor() as i32, p.y.floor() as i32);
            (-2..=2).any(|dy| (-2..=2).any(|dx| depth_at(&frame.depth, x + dx, y + dy) >= 125))
        })
        .count();
    assert_eq!(
        on_actor,
        body.len(),
        "body keypoints off the actor silhouette: {on_actor}/{}",
        body.len()
    );

    // Raw depth ramps over the whole scene, so the floor nearest the camera
    // comes out brighter than it does in the matte.
    let raw = renderer
        .render_controlnet(
            0.25,
            opts,
            &ControlNetOptions {
                depth_mode: DepthMode::Raw,
                ..cn_opts
            },
        )
        .expect("render raw depth");
    let (fx, fy) = (8, 88);
    assert!(
        depth_at(&raw.depth, fx, fy) > depth_at(&frame.depth, fx, fy) + 40,
        "raw floor {} vs matte floor {}",
        depth_at(&raw.depth, fx, fy),
        depth_at(&frame.depth, fx, fy)
    );

    // Verify 2x2 quad and 3x3 contact sheet composition.
    let quad = frame.quad(4);
    assert_eq!((quad.width, quad.height), (160 * 2 + 12, 90 * 2 + 12));

    let sheet = compose_grid(
        &[
            frame.clay.clone(),
            frame.depth.clone(),
            frame.normal.clone(),
            frame.pose.clone(),
            frame.clay.clone(),
            frame.depth.clone(),
            frame.normal.clone(),
            frame.pose.clone(),
            frame.clay.clone(),
        ],
        3,
        3,
        80,
        45,
        4,
    );
    assert_eq!((sheet.width, sheet.height), (80 * 3 + 16, 45 * 3 + 16));
}
