//! A glTF model's own materials and textures (the `model-materials`
//! feature): they shade a model node that sets no `material`.
#![cfg(feature = "model-materials")]

mod common;

use motion_sdk_render::model::Model;
use motion_sdk_render::{Image, RenderOptions};
use motion_sdk_spec::Scene;
use serde_json::{json, Value};

const RED: [u8; 4] = [255, 0, 0, 255];
const GREEN: [u8; 4] = [0, 255, 0, 255];
const BLUE: [u8; 4] = [0, 0, 255, 255];
const WHITE: [u8; 4] = [255, 255, 255, 255];
const CLEAR: [u8; 4] = [255, 255, 255, 0];

/// An 8x8 image in four flat quarters: top-left, top-right, bottom-left,
/// bottom-right (big enough that resizing blurs only their borders).
fn quads(px: [[u8; 4]; 4]) -> Image {
    let data = (0..64)
        .flat_map(|i| px[(i / 32) * 2 + (i % 8) / 4])
        .collect();
    Image {
        width: 8,
        height: 8,
        data,
    }
}

fn no_files(uri: &str) -> Result<Vec<u8>, String> {
    Err(format!("unexpected file {uri}"))
}

/// A `.glb`: one node, one mesh with a primitive per `(rect, material)`, a
/// quad `[x0, y0, x1, y1]` facing +z with UVs that put the image upright
/// (glTF's V runs down the image). `images` are embedded PNGs, texture `k`
/// showing image `k`. `slide` adds clip "slide", moving the node +1 x over 1 s.
fn glb(
    prims: &[([f32; 4], Option<usize>)],
    materials: Value,
    images: &[Image],
    slide: bool,
) -> Vec<u8> {
    let mut b: Vec<u8> = Vec::new();
    let mut views = Vec::new();
    let mut accessors = Vec::new();
    let mut view = |b: &mut Vec<u8>, bytes: &[u8]| {
        while b.len() % 4 != 0 {
            b.push(0);
        }
        views.push(json!({"buffer": 0, "byteOffset": b.len(), "byteLength": bytes.len()}));
        b.extend_from_slice(bytes);
        views.len() - 1
    };
    let f32s = |v: &[f32]| v.iter().flat_map(|x| x.to_le_bytes()).collect::<Vec<u8>>();
    let mut primitives = Vec::new();
    for &([x0, y0, x1, y1], material) in prims {
        let pos = f32s(&[x0, y0, 0.0, x1, y0, 0.0, x1, y1, 0.0, x0, y1, 0.0]);
        let uv = f32s(&[0.0, 1.0, 1.0, 1.0, 1.0, 0.0, 0.0, 0.0]);
        let idx: Vec<u8> = [0u16, 1, 2, 0, 2, 3]
            .iter()
            .flat_map(|i| i.to_le_bytes())
            .collect();
        let a = accessors.len();
        accessors.push(
            json!({"bufferView": view(&mut b, &pos), "componentType": 5126,
            "count": 4, "type": "VEC3", "min": [x0, y0, 0], "max": [x1, y1, 0]}),
        );
        accessors.push(
            json!({"bufferView": view(&mut b, &uv), "componentType": 5126,
            "count": 4, "type": "VEC2"}),
        );
        accessors.push(
            json!({"bufferView": view(&mut b, &idx), "componentType": 5123,
            "count": 6, "type": "SCALAR"}),
        );
        let mut p = json!({"attributes": {"POSITION": a, "TEXCOORD_0": a + 1}, "indices": a + 2});
        if let Some(m) = material {
            p["material"] = m.into();
        }
        primitives.push(p);
    }
    let images: Vec<Value> = images
        .iter()
        .map(|img| json!({"bufferView": view(&mut b, &img.encode_png()), "mimeType": "image/png"}))
        .collect();
    let textures: Vec<Value> = (0..images.len()).map(|k| json!({"source": k})).collect();
    let mut doc = json!({
        "asset": {"version": "2.0"},
        "scenes": [{"nodes": [0]}],
        "nodes": [{"name": "root", "mesh": 0}],
        "meshes": [{"name": "Thing", "primitives": primitives}],
        "materials": materials,
        "images": images,
        "textures": textures,
    });
    if slide {
        let a = accessors.len();
        accessors.push(json!({"bufferView": view(&mut b, &f32s(&[0.0, 1.0])),
            "componentType": 5126, "count": 2, "type": "SCALAR", "min": [0], "max": [1]}));
        accessors.push(
            json!({"bufferView": view(&mut b, &f32s(&[0.0, 0.0, 0.0, 1.0, 0.0, 0.0])),
            "componentType": 5126, "count": 2, "type": "VEC3"}),
        );
        doc["animations"] = json!([{"name": "slide",
            "samplers": [{"input": a, "output": a + 1}],
            "channels": [{"sampler": 0, "target": {"node": 0, "path": "translation"}}]}]);
    }
    doc["accessors"] = accessors.into();
    doc["bufferViews"] = views.into();
    doc["buffers"] = json!([{"byteLength": b.len()}]);
    let mut json = serde_json::to_vec(&doc).unwrap();
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    while b.len() % 4 != 0 {
        b.push(0);
    }
    let mut out = Vec::new();
    out.extend(b"glTF");
    out.extend(2u32.to_le_bytes());
    out.extend(((12 + 8 + json.len() + 8 + b.len()) as u32).to_le_bytes());
    out.extend((json.len() as u32).to_le_bytes());
    out.extend(0x4E4F534Au32.to_le_bytes());
    out.extend(json);
    out.extend((b.len() as u32).to_le_bytes());
    out.extend(0x004E4942u32.to_le_bytes());
    out.extend(b);
    out
}

/// One 2x2 quad centred on the origin with material 0.
fn square(material: Value, images: &[Image]) -> Vec<u8> {
    glb(
        &[([-1.0, -1.0, 1.0, 1.0], Some(0))],
        json!([material]),
        images,
        false,
    )
}

/// An unlit material (its colour shows as is).
fn unlit(m: Value) -> Value {
    let mut m = m;
    m["extensions"] = json!({"KHR_materials_unlit": {}});
    m
}

fn scene(model: Value, material: Option<&str>) -> Scene {
    let mut mesh = json!({"geometry": {"model": model}});
    if let Some(m) = material {
        mesh["material"] = m.into();
    }
    serde_json::from_value(json!({
        "camera": {"position": [0, 0, 3], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "materials": {"ink": {"unlit": true, "color": "#ffffff"}},
        "nodes": {"thing": {"mesh": mesh}}
    }))
    .unwrap()
}

const SIZE: u32 = 96;

/// Render `bytes` as `thing.glb` at `t`, or `None` without a GPU.
fn render_at(bytes: &[u8], model: Value, material: Option<&str>, t: f64) -> Option<Image> {
    let mut model = model;
    model["src"] = "thing.glb".into();
    let s = scene(model, material);
    let mut r = common::renderer(&s)?;
    r.load_model(&s, "thing.glb", bytes).unwrap();
    assert!(
        r.missing_textures().is_empty(),
        "own images are never fetched"
    );
    let img = r.render(t, RenderOptions::new(SIZE, SIZE)).unwrap();
    if let Some(dir) = std::env::var_os("MOTION_SDK_SAVE_RENDERS") {
        let n = std::thread::current()
            .name()
            .unwrap_or("x")
            .replace("::", "-");
        img.save_png(std::path::Path::new(&dir).join(format!("{n}-{t}.png")))
            .unwrap();
    }
    Some(img)
}

fn render(bytes: &[u8]) -> Option<Image> {
    render_at(bytes, json!({}), None, 0.0)
}

/// The pixel at world `(x, y)` on the z = 0 plane (camera 3 m away, the
/// 16:9 view fitted to the square frame: about 3.9 m across).
fn at(img: &Image, x: f32, y: f32) -> [u8; 4] {
    let k = SIZE as f32 / (2.0 * 3.0 * 20f32.to_radians().tan() * 16.0 / 9.0);
    let px = (SIZE as f32 / 2.0 + x * k) as u32;
    let py = (SIZE as f32 / 2.0 - y * k) as u32;
    img.pixel(px, py)
}

/// Mostly channel `c` (0 r, 1 g, 2 b).
fn is(p: [u8; 4], c: usize) -> bool {
    p[c] > 120 && (0..3).filter(|&k| k != c).all(|k| p[k] < 60)
}

fn is_white(p: [u8; 4]) -> bool {
    p[..3].iter().all(|&c| c > 200)
}

fn is_black(p: [u8; 4]) -> bool {
    p[..3].iter().all(|&c| c < 20)
}

#[test]
fn reads_factors_alpha_modes_and_maps() {
    let bytes = glb(
        &[([-1.0, -1.0, 1.0, 1.0], Some(0))],
        json!([
            {"pbrMetallicRoughness": {"baseColorFactor": [0.214, 0.5, 1.0, 0.25],
                "metallicFactor": 0.2, "roughnessFactor": 0.7,
                "baseColorTexture": {"index": 0}},
             "alphaMode": "BLEND", "doubleSided": true,
             "emissiveFactor": [1, 0, 0],
             "extensions": {"KHR_materials_emissive_strength": {"emissiveStrength": 5}}},
            {"alphaMode": "MASK", "alphaCutoff": 0.3,
             "normalTexture": {"index": 0, "scale": 0.5},
             "occlusionTexture": {"index": 0}},
            {"pbrMetallicRoughness": {"baseColorTexture": {"index": 1}}}
        ]),
        &[quads([RED, GREEN, BLUE, CLEAR]), quads([RED; 4])],
        false,
    );
    let m = Model::parse(&bytes, &mut no_files).unwrap();
    let [a, b, c] = m.materials() else {
        panic!("three materials");
    };
    let col = a.color.unwrap();
    // Linear factors become sRGB colours.
    let close = |a: f32, b: f32| (a - b).abs() < 0.01;
    assert!(
        close(col.r, 0.5) && close(col.g, 0.735) && close(col.b, 1.0),
        "{col:?}"
    );
    assert_eq!((a.metalness, a.roughness), (Some(0.2), Some(0.7)));
    assert_eq!(
        (a.opacity, a.alpha_cutoff, a.double_sided),
        (Some(0.25), None, Some(true))
    );
    assert_eq!(
        (a.emissive_intensity, a.emissive_map.as_ref()),
        (Some(5.0), None)
    );
    assert_eq!(b.alpha_cutoff, Some(0.3));
    assert_eq!(b.normal_scale, Some(0.5));
    assert!(b.map.is_none() && b.normal_map.is_some() && b.occlusion_map.is_some());
    // glTF defaults: white, fully metal and rough.
    assert_eq!((c.metalness, c.roughness), (Some(1.0), Some(1.0)));
    // Image 0 as a blended colour keeps its alpha, as data too; image 1
    // has none to drop. The opaque material shares it.
    let names: Vec<&str> = m.images().iter().map(|(n, _)| n.as_str()).collect();
    assert_eq!(names.len(), 2, "{names:?}");
    assert_eq!(a.map.as_ref().unwrap().texture, names[0]);
    assert_eq!(b.normal_map.as_ref().unwrap().texture, names[0]);
    assert_eq!(c.map.as_ref().unwrap().texture, names[1]);
    assert!(names
        .iter()
        .all(|n| motion_sdk_render::model::is_own_texture(n)));
    let groups = m.material_groups(None);
    assert_eq!(groups, [(Some(0), vec![0, 1, 2, 0, 2, 3])]);
}

#[test]
fn opaque_materials_drop_the_images_alpha() {
    let bytes = glb(
        &[
            ([-1.0, -1.0, 0.0, 1.0], Some(0)),
            ([0.0, -1.0, 1.0, 1.0], Some(1)),
        ],
        json!([
            {"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}},
            {"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}, "alphaMode": "BLEND"}
        ]),
        &[quads([CLEAR; 4])],
        false,
    );
    let m = Model::parse(&bytes, &mut no_files).unwrap();
    let (opaque, blend) = (&m.images()[0].1, &m.images()[1].1);
    assert!(opaque.data.chunks(4).all(|p| p[3] == 255));
    assert!(blend.data.chunks(4).all(|p| p[3] == 0));
    assert_eq!(
        m.material_groups(None),
        [
            (Some(0), vec![0, 1, 2, 0, 2, 3]),
            (Some(1), vec![4, 5, 6, 4, 6, 7])
        ]
    );
}

#[test]
fn base_colour_factor_shades_it() {
    let bytes = square(
        unlit(json!({"pbrMetallicRoughness": {"baseColorFactor": [1, 0, 0, 1]}})),
        &[],
    );
    let Some(img) = render(&bytes) else { return };
    assert!(is(at(&img, 0.0, 0.0), 0), "{:?}", at(&img, 0.0, 0.0));
    assert!(is_black(at(&img, 1.5, 0.0)), "only the quad draws");
}

#[test]
fn base_colour_texture_is_upright() {
    let bytes = square(
        unlit(json!({"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}})),
        &[quads([RED, GREEN, BLUE, WHITE])],
    );
    let Some(img) = render(&bytes) else { return };
    // The image's top-left lands on the quad's top-left.
    assert!(is(at(&img, -0.5, 0.5), 0), "{:?}", at(&img, -0.5, 0.5));
    assert!(is(at(&img, 0.5, 0.5), 1), "{:?}", at(&img, 0.5, 0.5));
    assert!(is(at(&img, -0.5, -0.5), 2), "{:?}", at(&img, -0.5, -0.5));
    assert!(is_white(at(&img, 0.5, -0.5)), "{:?}", at(&img, 0.5, -0.5));
}

fn transformed(t: Value) -> Option<Image> {
    let bytes = square(
        unlit(
            json!({"pbrMetallicRoughness": {"baseColorTexture": {"index": 0,
            "extensions": {"KHR_texture_transform": t}}}}),
        ),
        &[quads([RED, GREEN, BLUE, WHITE])],
    );
    render(&bytes)
}

#[test]
fn texture_transform_offsets_and_scales() {
    // The image's bottom row stretched over the whole quad.
    let Some(img) = transformed(json!({"offset": [0, 0.5], "scale": [1, 0.5]})) else {
        return;
    };
    assert!(is(at(&img, -0.5, 0.5), 2), "{:?}", at(&img, -0.5, 0.5));
    assert!(is_white(at(&img, 0.5, 0.5)), "{:?}", at(&img, 0.5, 0.5));
    assert!(is(at(&img, -0.5, -0.5), 2), "{:?}", at(&img, -0.5, -0.5));
    // Offset by half a tile: the quadrants swap diagonally.
    let img = transformed(json!({"offset": [0.5, 0.5]})).unwrap();
    assert!(is_white(at(&img, -0.5, 0.5)), "{:?}", at(&img, -0.5, 0.5));
    assert!(is(at(&img, 0.5, -0.5), 0), "{:?}", at(&img, 0.5, -0.5));
}

#[test]
fn texture_transform_rotates_the_image_clockwise() {
    // UVs turned a quarter counter-clockwise about the top-left corner
    // and shifted back into the tile: the image turns a quarter clockwise.
    let Some(img) = transformed(json!({"offset": [0, 1], "rotation": std::f32::consts::FRAC_PI_2}))
    else {
        return;
    };
    assert!(is(at(&img, -0.5, 0.5), 2), "{:?}", at(&img, -0.5, 0.5));
    assert!(is(at(&img, 0.5, 0.5), 0), "{:?}", at(&img, 0.5, 0.5));
    assert!(is_white(at(&img, -0.5, -0.5)), "{:?}", at(&img, -0.5, -0.5));
    assert!(is(at(&img, 0.5, -0.5), 1), "{:?}", at(&img, 0.5, -0.5));
}

#[test]
fn emissive_glows() {
    let bytes = square(
        json!({"pbrMetallicRoughness": {"baseColorFactor": [0, 0, 0, 1], "metallicFactor": 0},
            "emissiveFactor": [0, 1, 0], "emissiveTexture": {"index": 0},
            "extensions": {"KHR_materials_emissive_strength": {"emissiveStrength": 8}}}),
        &[quads([WHITE, WHITE, [0, 0, 0, 255], [0, 0, 0, 255]])],
    );
    let Some(img) = render(&bytes) else { return };
    // Bright enough to wash out toward white, but green.
    let p = at(&img, 0.0, 0.5);
    assert!(
        p[1] > 200 && p[1] > p[0] + 100 && p[1] > p[2] + 100,
        "{p:?}"
    );
    // Where the emissive map is black only the black base shows.
    let p = at(&img, 0.0, -0.5);
    assert!(p[1] < 40, "{p:?}");
}

#[test]
fn mask_cuts_holes() {
    let bytes = square(
        unlit(
            json!({"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}},
            "alphaMode": "MASK", "alphaCutoff": 0.5}),
        ),
        &[quads([CLEAR, WHITE, CLEAR, WHITE])],
    );
    let Some(img) = render(&bytes) else { return };
    assert!(is_black(at(&img, -0.5, 0.0)), "{:?}", at(&img, -0.5, 0.0));
    assert!(is_white(at(&img, 0.5, 0.0)), "{:?}", at(&img, 0.5, 0.0));
}

#[test]
fn blend_lets_the_background_through() {
    let bytes = square(
        unlit(
            json!({"pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 0.4]},
            "alphaMode": "BLEND"}),
        ),
        &[],
    );
    let Some(img) = render(&bytes) else { return };
    let p = at(&img, 0.0, 0.0);
    assert!(p[0] > 40 && p[0] < 200 && p[0] == p[1], "{p:?}");
    // The same factor in OPAQUE mode ignores alpha.
    let bytes = square(
        unlit(json!({"pbrMetallicRoughness": {"baseColorFactor": [1, 1, 1, 0.4]}})),
        &[],
    );
    assert!(is_white(at(&render(&bytes).unwrap(), 0.0, 0.0)));
}

#[test]
fn node_material_wins_over_the_files() {
    let bytes = square(
        unlit(json!({"pbrMetallicRoughness": {"baseColorFactor": [1, 0, 0, 1]}})),
        &[],
    );
    let Some(img) = render_at(&bytes, json!({}), Some("ink"), 0.0) else {
        return;
    };
    assert!(is_white(at(&img, 0.0, 0.0)), "{:?}", at(&img, 0.0, 0.0));
}

fn two_materials(slide: bool) -> Vec<u8> {
    glb(
        &[
            ([-1.0, -1.0, 0.0, 1.0], Some(0)),
            ([0.0, -1.0, 1.0, 1.0], Some(1)),
        ],
        json!([
            unlit(json!({"pbrMetallicRoughness": {"baseColorFactor": [1, 0, 0, 1]}})),
            unlit(json!({"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}}))
        ]),
        &[quads([BLUE; 4])],
        slide,
    )
}

#[test]
fn two_materials_draw_both() {
    let Some(img) = render(&two_materials(false)) else {
        return;
    };
    assert!(is(at(&img, -0.5, 0.0), 0), "{:?}", at(&img, -0.5, 0.0));
    assert!(is(at(&img, 0.5, 0.0), 2), "{:?}", at(&img, 0.5, 0.0));
}

#[test]
fn a_playing_clip_moves_every_material() {
    let bytes = two_materials(true);
    let anim = json!({"animation": {"clip": "slide", "loop": false}});
    let Some(img) = render_at(&bytes, anim.clone(), None, 0.0) else {
        return;
    };
    assert!(is(at(&img, -0.5, 0.0), 0) && is(at(&img, 0.5, 0.0), 2));
    // Slid 1 m right: red now spans 0..1, blue 1..2.
    let img = render_at(&bytes, anim, None, 1.0).unwrap();
    assert!(is_black(at(&img, -0.5, 0.0)), "{:?}", at(&img, -0.5, 0.0));
    assert!(is(at(&img, 0.5, 0.0), 0), "{:?}", at(&img, 0.5, 0.0));
    assert!(is(at(&img, 1.5, 0.0), 2), "{:?}", at(&img, 1.5, 0.0));
}

#[test]
fn many_nodes_share_one_models_materials() {
    let bytes = two_materials(false);
    let s: Scene = serde_json::from_value(json!({
        "camera": {"position": [0, 0, 3], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0, "msaa": 1},
        "nodes": {
            "a": {"transform": {"position": [0, 0.6, 0], "scale": [0.5, 0.5, 0.5]},
                  "mesh": {"geometry": {"model": {"src": "thing.glb"}}}},
            "b": {"transform": {"position": [0, -0.6, 0], "scale": [0.5, 0.5, 0.5]},
                  "mesh": {"geometry": {"model": {"src": "thing.glb"}}}}
        }
    }))
    .unwrap();
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "thing.glb", &bytes).unwrap();
    let img = r.render(0.0, RenderOptions::new(SIZE, SIZE)).unwrap();
    for y in [0.6, -0.6] {
        assert!(is(at(&img, -0.25, y), 0), "{:?}", at(&img, -0.25, y));
        assert!(is(at(&img, 0.25, y), 2), "{:?}", at(&img, 0.25, y));
    }
    // One draw per material, each instancing both nodes.
    assert_eq!(r.stats().draw_calls, 2);
}

#[test]
fn external_images_load_through_the_resolver() {
    // A `.glb` naming `Textures/color map.png` next to it.
    let mut bytes = square(
        unlit(json!({"pbrMetallicRoughness": {"baseColorTexture": {"index": 0}}})),
        &[],
    );
    let json_len = u32::from_le_bytes(bytes[12..16].try_into().unwrap()) as usize;
    let mut doc: Value = serde_json::from_slice(&bytes[20..20 + json_len]).unwrap();
    doc["images"] = json!([{"uri": "Textures/color%20map.png"}]);
    doc["textures"] = json!([{"source": 0}]);
    let bin = bytes.split_off(20 + json_len);
    let mut json = serde_json::to_vec(&doc).unwrap();
    while json.len() % 4 != 0 {
        json.push(b' ');
    }
    let mut glb = Vec::new();
    glb.extend(b"glTF");
    glb.extend(2u32.to_le_bytes());
    glb.extend(((12 + 8 + json.len() + bin.len()) as u32).to_le_bytes());
    glb.extend((json.len() as u32).to_le_bytes());
    glb.extend(0x4E4F534Au32.to_le_bytes());
    glb.extend(json);
    glb.extend(bin);

    let dir = std::env::temp_dir().join(format!("motion-model-mat-{}", std::process::id()));
    std::fs::create_dir_all(dir.join("Textures")).unwrap();
    std::fs::write(dir.join("thing.glb"), &glb).unwrap();
    std::fs::write(
        dir.join("Textures/color map.png"),
        quads([GREEN; 4]).encode_png(),
    )
    .unwrap();
    let s = scene(json!({"src": "thing.glb"}), None);
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    assert!(r.load_models(&s, &dir).is_empty());
    let img = r.render(0.0, RenderOptions::new(SIZE, SIZE)).unwrap();
    assert!(is(at(&img, 0.0, 0.0), 1), "{:?}", at(&img, 0.0, 0.0));
    std::fs::remove_dir_all(&dir).ok();

    // Without the file the factor still applies (white).
    let s = scene(json!({"src": "thing.glb"}), None);
    let mut r = common::renderer(&s).unwrap();
    r.load_model(&s, "thing.glb", &glb).unwrap();
    let img = r.render(0.0, RenderOptions::new(SIZE, SIZE)).unwrap();
    assert!(is_white(at(&img, 0.0, 0.0)), "{:?}", at(&img, 0.0, 0.0));
}

/// Root motion carries a model drawn with several materials as one: the
/// mannequin's orange body and purple joints are separate draws.
#[cfg(feature = "humanoid")]
#[test]
fn root_motion_moves_every_material() {
    let path = concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../examples/assets/characters/mannequin.glb"
    );
    let bytes = std::fs::read(path).unwrap();
    let s: Scene = serde_json::from_value(json!({
        "camera": {"position": [0, 0.9, 6], "target": [0, 0.9, 0], "fov": 40},
        "environment": {"background": {"solid": "#000000"}, "reflections": "none"},
        "post": {"vignette": 0, "grain": 0, "bloom": 0},
        "nodes": {"walker": {
            "transform": {"position": [-1, 0, 0], "rotation": [0, 90, 0]},
            "mesh": {"geometry": {"model": {"src": "mannequin.glb",
                "animation": {"clip": "library:walk"}}}}
        }}
    }))
    .unwrap();
    let Some(mut r) = common::renderer(&s) else {
        return;
    };
    r.load_model(&s, "mannequin.glb", &bytes).unwrap();
    // Mean x of the orange and of the purple pixels.
    let mut centres = |t: f64| {
        let img = r.render(t, RenderOptions::new(240, 135)).unwrap();
        let mut sum = [(0.0f32, 0u32); 2];
        for y in 0..img.height {
            for x in 0..img.width {
                let [r, g, b, _] = img.pixel(x, y);
                let k = if r > 120 && g > 40 && b < 40 {
                    0
                } else if b > 90 && r > 50 && g < r && g < b {
                    1
                } else {
                    continue;
                };
                sum[k].0 += x as f32;
                sum[k].1 += 1;
            }
        }
        assert!(sum.iter().all(|s| s.1 > 20), "{sum:?}");
        sum.map(|(x, n)| x / n as f32)
    };
    let (a, b) = (centres(0.0), centres(2.0));
    let (body, joints) = (b[0] - a[0], b[1] - a[1]);
    assert!(body > 20.0, "the walker should travel: {body} px");
    assert!(
        (body - joints).abs() < 6.0,
        "body moved {body} px, joints {joints} px"
    );
}
