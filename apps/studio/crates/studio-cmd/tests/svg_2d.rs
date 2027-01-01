use serde_json::json;
use std::collections::BTreeMap;
use studio_cmd::{CameraParam, Command, MaterialFields, Studio, diff};
use studio_db::{
    ClipRect, FontFamily, Geometry, MotionBlur, Projection, SceneStore, Shape2d, Shot, ShotCamera,
    ShotTransition, SvgBone, SvgProps, TextAlign, TextAnimation, TextAnimationPreset, TextProps,
    TransitionWipe, seeds,
};

fn empty_studio() -> Studio {
    Studio::open(seeds::load("empty-studio").expect("empty-studio seed")).expect("open studio")
}

fn minimal_svg() -> String {
    r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path id="stem" d="M10 10 L90 90"/><path id="stem_b" d="M10 90 L90 10"/></svg>"#.to_string()
}

#[test]
fn backwards_compat_existing_seeds_have_empty_shots() {
    let studio = empty_studio();
    let doc = studio.snapshot().document;
    assert!(doc.shots.is_empty());
    let serialized = serde_json::to_value(&doc).unwrap();
    assert!(serialized.get("shots").is_none());
}

#[test]
fn svg_text_shape_ortho_shots_round_trip_and_undo() {
    let mut studio = empty_studio();
    let before = SceneStore::from_document(studio.snapshot().document);

    studio
        .dispatch(
            Command::SetActiveCamera {
                id: "camera_hero".into(),
                label: None,
                pos: Some([0.0, 0.0, 8.0]),
                target: Some([0.0, 0.0, 0.0]),
                focal_mm: None,
                aperture: None,
                projection: Some(Projection::Orthographic),
                ortho_height: Some(5.0),
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::SetCameraParam {
                camera: "camera_hero".into(),
                param: CameraParam::OrthoHeight,
                value: 6.0,
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::AddMaterial {
                id: "backdrop_mat".into(),
                label: Some("Backdrop".into()),
                fields: MaterialFields {
                    unlit: Some(true),
                    textures: Some(
                        [(
                            "albedo".to_string(),
                            Some("linear-gradient(180deg, #101820, #233044)".to_string()),
                        )]
                        .into_iter()
                        .collect(),
                    ),
                    ..Default::default()
                },
            },
            None,
        )
        .unwrap();

    let mut with_map = BTreeMap::new();
    with_map.insert("stem".to_string(), json!({ "visible": false }));

    studio
        .dispatch(
            Command::AddObject {
                id: "hero_svg".into(),
                label: Some("Hero SVG".into()),
                parent: None,
                geometry: None,
                svg: Some(SvgProps {
                    src: minimal_svg(),
                    width: Some(3.0),
                    anchor: Some([0.5, 0.5]),
                    material: None,
                    bones: [(
                        "stem".into(),
                        SvgBone {
                            pivot: Some([50.0, 50.0]),
                            base: None,
                            joints: vec![[50.0, 10.0], [50.0, 90.0]],
                            parent: None,
                        },
                    )]
                    .into_iter()
                    .collect(),
                    morph: [("stem".into(), vec!["stem_b".into()])]
                        .into_iter()
                        .collect(),
                }),
                text: None,
                layer: Some(5),
                clip: Some(ClipRect {
                    rect: [4.0, 2.5],
                    radius: Some(0.2),
                    offset: None,
                }),
                opacity: Some(0.9),
                color: Some("#f4b860".into()),
                with_overrides: Some(with_map),
                transform: None,
                material_id: None,
                visible: None,
                locked: None,
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::AddObject {
                id: "headline".into(),
                label: Some("Headline".into()),
                parent: None,
                geometry: None,
                svg: None,
                text: Some(TextProps {
                    content: "Motion 2D".into(),
                    font: Some(FontFamily::SpaceGrotesk),
                    size: Some(0.75),
                    max_width: Some(6.0),
                    align: Some(TextAlign::Center),
                    depth: None,
                    letter_spacing: Some(0.02),
                    material: None,
                    stroke: None,
                    animate_in: Some(TextAnimation {
                        preset: TextAnimationPreset::FadeUp,
                        start: Some(0.1),
                        stagger: Some(0.04),
                    }),
                    dynamic: None,
                }),
                layer: Some(10),
                clip: None,
                opacity: None,
                color: None,
                with_overrides: None,
                transform: None,
                material_id: None,
                visible: None,
                locked: None,
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::AddObject {
                id: "stroke_line".into(),
                label: Some("Stroke".into()),
                parent: None,
                geometry: Some(Geometry::Shape(Box::new(Shape2d {
                    line: Some(vec![[-2.0, -0.5], [2.0, -0.5]]),
                    stroke: Some(0.06),
                    round: Some(true),
                    trim: Some([0.0, 0.25]),
                    ..Default::default()
                }))),
                svg: None,
                text: None,
                layer: Some(2),
                clip: None,
                opacity: None,
                color: None,
                with_overrides: None,
                transform: None,
                material_id: None,
                visible: None,
                locked: None,
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::SetKeyframe {
                track_id: None,
                object_id: "stroke_line".into(),
                property: "trim_end".into(),
                frame: 24.0,
                value: 1.0,
                easing: None,
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::SetKeyframe {
                track_id: None,
                object_id: "hero_svg#stem".into(),
                property: "rot.z".into(),
                frame: 12.0,
                value: 25.0,
                easing: None,
            },
            None,
        )
        .unwrap();

    studio
        .dispatch(
            Command::SetShots {
                shots: vec![
                    Shot {
                        name: Some("Intro".into()),
                        duration: 2.0,
                        camera: Some(ShotCamera {
                            position: Some([0.0, 0.0, 8.0]),
                            target: Some([0.0, 0.0, 0.0]),
                            fov: None,
                            focal_length: None,
                            projection: Some(Projection::Orthographic),
                            ortho_height: Some(6.0),
                        }),
                        to: None,
                        easing: Some("ease_out".into()),
                        transition: Some(ShotTransition::Wipe(TransitionWipe {
                            angle: Some(0.0),
                            duration: Some(0.4),
                            color: None,
                        })),
                        motion_blur: Some(MotionBlur {
                            samples: Some(4),
                            shutter: Some(0.5),
                        }),
                    },
                    Shot {
                        name: Some("Hold".into()),
                        duration: 1.5,
                        camera: None,
                        to: None,
                        easing: None,
                        transition: None,
                        motion_blur: None,
                    },
                ],
            },
            None,
        )
        .unwrap();

    let after = SceneStore::from_document(studio.snapshot().document);
    let d = diff::diff(&before, &after);
    let flat = serde_json::to_string(&d.lines).unwrap();
    assert!(flat.contains("camera.projection"), "{flat}");
    assert!(flat.contains("camera.orthoHeight"), "{flat}");
    assert!(flat.contains("shots"), "{flat}");

    studio
        .dispatch(
            Command::SetNode2d {
                id: "hero_svg".into(),
                layer: Some(20),
                clip: None,
                clear_clip: Some(true),
                opacity: Some(0.5),
                color: None,
                with_overrides: None,
            },
            None,
        )
        .unwrap();
    let doc = studio.snapshot().document;
    let obj = doc.objects.iter().find(|o| o.id == "hero_svg").unwrap();
    assert!(obj.clip.is_none());
    assert_eq!(obj.layer, Some(20));

    studio.undo();
    let doc = studio.snapshot().document;
    let obj = doc.objects.iter().find(|o| o.id == "hero_svg").unwrap();
    assert!(obj.clip.is_some());
    assert_eq!(obj.layer, Some(5));

    // Persistence JSON round-trip
    let encoded = serde_json::to_string(&doc).unwrap();
    let decoded: studio_db::Document = serde_json::from_str(&encoded).unwrap();
    assert_eq!(decoded.shots.len(), 2);
}

#[test]
fn rejects_bad_svg_and_invalid_2d_fields_with_readable_errors() {
    let mut studio = empty_studio();

    let err = studio
        .dispatch(
            Command::AddObject {
                id: "bad_svg".into(),
                label: None,
                parent: None,
                geometry: None,
                svg: Some(SvgProps {
                    src: "<svg viewBox=\"0 0 10 10\"><path d=\"M0 0\"/>".into(),
                    width: None,
                    anchor: None,
                    material: None,
                    bones: Default::default(),
                    morph: Default::default(),
                }),
                text: None,
                layer: None,
                clip: None,
                opacity: None,
                color: None,
                with_overrides: None,
                transform: None,
                material_id: None,
                visible: None,
                locked: None,
            },
            None,
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("</svg>"), "{err}");

    let err = studio
        .dispatch(
            Command::AddObject {
                id: "bad_path".into(),
                label: None,
                parent: None,
                geometry: None,
                svg: Some(SvgProps {
                    src: "not/an/svg.png".into(),
                    width: None,
                    anchor: None,
                    material: None,
                    bones: Default::default(),
                    morph: Default::default(),
                }),
                text: None,
                layer: None,
                clip: None,
                opacity: None,
                color: None,
                with_overrides: None,
                transform: None,
                material_id: None,
                visible: None,
                locked: None,
            },
            None,
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("svg") || err.contains("assets"), "{err}");

    let err = studio
        .dispatch(
            Command::SetNode2d {
                id: "camera_hero".into(),
                layer: Some(5000),
                clip: None,
                clear_clip: None,
                opacity: None,
                color: None,
                with_overrides: None,
            },
            None,
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("layer") || err.contains("1000"), "{err}");

    let err = studio
        .dispatch(
            Command::AddObject {
                id: "broken_tag".into(),
                label: None,
                parent: None,
                geometry: None,
                svg: Some(SvgProps {
                    src: "<svg><path d='M0 0'</svg>".into(),
                    width: None,
                    anchor: None,
                    material: None,
                    bones: Default::default(),
                    morph: Default::default(),
                }),
                text: None,
                layer: None,
                clip: None,
                opacity: None,
                color: None,
                with_overrides: None,
                transform: None,
                material_id: None,
                visible: None,
                locked: None,
            },
            None,
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("does not parse"), "{err}");

    for bad_tex in [
        "linear-gradient(banana)",
        "paper(#f4f1ea, 0.25)",
        "watercolor(#283845, 0.3)",
        "radial-gradient(circle, #fff, #000)",
    ] {
        let err = studio
            .dispatch(
                Command::AddMaterial {
                    id: "bad_m".into(),
                    label: None,
                    fields: MaterialFields {
                        textures: Some(
                            [("albedo".to_string(), Some(bad_tex.to_string()))]
                                .into_iter()
                                .collect(),
                        ),
                        ..Default::default()
                    },
                },
                None,
            )
            .unwrap_err()
            .to_string();
        assert!(
            err.contains("invalid") || err.contains("expected"),
            "{bad_tex}: {err}"
        );
    }

    let err = studio
        .dispatch(
            Command::SetShots {
                shots: vec![Shot {
                    name: None,
                    duration: 1.0,
                    camera: None,
                    to: None,
                    easing: Some("not_a_curve".into()),
                    transition: None,
                    motion_blur: None,
                }],
            },
            None,
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("easing"), "{err}");

    let err = studio
        .dispatch(
            Command::SetShots {
                shots: vec![Shot {
                    name: None,
                    duration: 1.0,
                    camera: None,
                    to: None,
                    easing: None,
                    transition: None,
                    motion_blur: Some(MotionBlur {
                        samples: Some(1),
                        shutter: None,
                    }),
                }],
            },
            None,
        )
        .unwrap_err()
        .to_string();
    assert!(err.contains("samples"), "{err}");
}
