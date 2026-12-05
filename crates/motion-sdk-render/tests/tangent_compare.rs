//! How close `simple_tangents` (what the engine uses) gets to MikkTSpace
//! (`bevy_mikktspace`, a dev-dependency only: it is in no shipped bundle).
//!
//! `MOTION_TANGENT_COMPARE=<dir>` also measures real files: for each
//! `<name>.glb` in `<dir>` with a `<name>.scene.json` beside it (materials,
//! textures and nodes from `readGltf` + `gltfNodes`), it prints per-vertex
//! tangent errors and renders both generators to `MOTION_TANGENT_OUT`
//! (default `<dir>/out`) as `<name>-light.png` and `<name>-mikk.png`.

#![cfg(feature = "models")]

mod common;

use glam::Vec3;
use motion_sdk_render::geometry::{self, simple_tangents, Vertex};
use motion_sdk_render::model::Model;
use motion_sdk_render::RenderOptions;
use motion_sdk_spec::{Geometry, Scene};
use serde_json::{json, Value};

/// MikkTSpace tangents (the convention normal-map bakers such as Blender
/// use), the reference the lighter `simple_tangents` is measured against.
/// V is flipped so the bitangent runs up the image, as glTF `TANGENT`.
fn mikktspace(vertices: &mut [Vertex], indices: &[u32]) {
    struct G<'a> {
        v: &'a mut [Vertex],
        i: &'a [u32],
    }
    impl G<'_> {
        fn at(&self, face: usize, vert: usize) -> &Vertex {
            &self.v[self.i[face * 3 + vert] as usize]
        }
    }
    impl bevy_mikktspace::Geometry for G<'_> {
        fn num_faces(&self) -> usize {
            self.i.len() / 3
        }
        fn num_vertices_of_face(&self, _: usize) -> usize {
            3
        }
        fn position(&self, face: usize, vert: usize) -> [f32; 3] {
            self.at(face, vert).position
        }
        fn normal(&self, face: usize, vert: usize) -> [f32; 3] {
            self.at(face, vert).normal
        }
        fn tex_coord(&self, face: usize, vert: usize) -> [f32; 2] {
            // Scene and glTF UVs run down the image; Blender's (and so the
            // bakers') run up. Flipping V makes the bitangent point up the
            // image, so green is "up" (glTF / OpenGL normal maps).
            let [u, v] = self.at(face, vert).uv;
            [u, 1.0 - v]
        }
        fn set_tangent(
            &mut self,
            t: Option<bevy_mikktspace::TangentSpace>,
            face: usize,
            vert: usize,
        ) {
            if let Some(t) = t {
                let k = self.i[face * 3 + vert] as usize;
                self.v[k].tangent = t.tangent_encoded();
            }
        }
    }
    if indices.iter().any(|&i| i as usize >= vertices.len()) {
        return;
    }
    let _ = bevy_mikktspace::generate_tangents(&mut G {
        v: vertices,
        i: indices,
    });
}

fn degrees(a: [f32; 4], b: [f32; 4]) -> f32 {
    let (a, b) = (Vec3::from_slice(&a[..3]), Vec3::from_slice(&b[..3]));
    a.dot(b).clamp(-1.0, 1.0).acos().to_degrees()
}

/// Tangent error statistics of `a` against reference `b`, over vertices
/// both generators gave a tangent to.
#[derive(Debug, Default)]
struct Stats {
    vertices: usize,
    compared: usize,
    mean_deg: f32,
    p99_deg: f32,
    max_deg: f32,
    over_5_deg: usize,
    sign_mismatch: usize,
}

fn compare(a: &[Vertex], b: &[Vertex]) -> Stats {
    let mut errs = Vec::new();
    let mut s = Stats {
        vertices: a.len(),
        ..Default::default()
    };
    for (x, y) in a.iter().zip(b) {
        if x.tangent[3] == 0.0 || y.tangent[3] == 0.0 {
            continue;
        }
        errs.push(degrees(x.tangent, y.tangent));
        s.sign_mismatch += (x.tangent[3] != y.tangent[3]) as usize;
    }
    errs.sort_by(|p, q| p.total_cmp(q));
    s.compared = errs.len();
    if let Some(&max) = errs.last() {
        s.max_deg = max;
        s.mean_deg = errs.iter().sum::<f32>() / errs.len() as f32;
        s.p99_deg = errs[(errs.len() - 1) * 99 / 100];
        s.over_5_deg = errs.iter().filter(|&&e| e > 5.0).count();
    }
    s
}

fn built_in(src: &str) -> (Vec<Vertex>, Vec<u32>) {
    let g: Geometry = serde_json::from_str(src).unwrap();
    let d = geometry::build(&g);
    (d.vertices, d.indices)
}

#[test]
fn light_tangents_match_mikktspace_on_smooth_shapes() {
    for src in [
        r#"{"plane":{}}"#,
        r#"{"sphere":{"segments":32}}"#,
        r#"{"torus":{}}"#,
        r#"{"cylinder":{}}"#,
    ] {
        let (mut a, indices) = built_in(src);
        let mut b = a.clone();
        simple_tangents(&mut a, &indices);
        mikktspace(&mut b, &indices);
        let s = compare(&a, &b);
        // Seams and poles may differ a little; the bulk agrees closely.
        assert!(s.compared * 10 >= s.vertices * 9, "{src}: {s:?}");
        assert!(s.mean_deg < 1.0, "{src}: {s:?}");
        // (Pole vertices, where the UV map degenerates, may pick opposite signs.)
        assert!(s.sign_mismatch * 20 <= s.compared, "{src}: {s:?}");
    }
}

fn zeroed(vs: &mut [Vertex]) {
    for v in vs {
        v.tangent = [0.0; 4];
    }
}

/// The scene for `name`: its materials, textures and nodes, a camera that
/// frames the model and two lights.
fn scene_for(dir: &std::path::Path, name: &str, m: &Model) -> Scene {
    let mut scene: Value =
        serde_json::from_slice(&std::fs::read(dir.join(format!("{name}.scene.json"))).unwrap())
            .unwrap();
    let d = m.select(None, None);
    let (mut lo, mut hi) = (Vec3::splat(f32::MAX), Vec3::splat(f32::MIN));
    for v in &d.vertices {
        lo = lo.min(Vec3::from(v.position));
        hi = hi.max(Vec3::from(v.position));
    }
    let (c, size) = ((lo + hi) / 2.0, (hi - lo).max_element().max(1e-3));
    let dist = size * 1.4;
    scene["camera"] =
        json!({"position": [c.x, c.y, c.z + dist], "target": [c.x, c.y, c.z], "fov": 40});
    scene["post"] =
        json!({"bloom": 0, "vignette": 0, "grain": 0, "tone_mapping": "none", "msaa": 1});
    scene["environment"] = json!({"background": {"solid": "#9aa0a8"}});
    scene["lighting"] = json!({"rig": null, "lights": {
        "key": {"directional": {"direction": [-0.6, -0.5, -1.0], "intensity": 2.5}},
        "fill": {"directional": {"direction": [0.7, 0.2, -0.6], "intensity": 1.0}}
    }});
    serde_json::from_value(scene).unwrap()
}

#[test]
fn compare_real_files() {
    let Ok(dir) = std::env::var("MOTION_TANGENT_COMPARE") else {
        return;
    };
    let dir = std::path::PathBuf::from(dir);
    let out = std::env::var("MOTION_TANGENT_OUT")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|_| dir.join("out"));
    std::fs::create_dir_all(&out).unwrap();
    let mut names: Vec<_> = std::fs::read_dir(&dir)
        .unwrap()
        .filter_map(|e| {
            let p = e.ok()?.path();
            (p.extension()? == "glb").then(|| p.file_stem().unwrap().to_string_lossy().to_string())
        })
        .collect();
    names.sort();
    for name in names {
        let bytes = std::fs::read(dir.join(format!("{name}.glb"))).unwrap();
        let load = || Model::parse(&bytes, &mut |_| Err("no files".into())).unwrap();
        let file = load();
        let supplied: Vec<Vertex> = file.select(None, None).vertices;
        // Does the file itself carry TANGENT (the JSON chunk names it)?
        let has_supplied = bytes.windows(9).any(|w| w == b"\"TANGENT\"");
        // Generators from scratch on the same (world-space) vertices.
        let mut light = load();
        light.retangent(&|v, i| {
            zeroed(v);
            simple_tangents(v, i)
        });
        let mut mikk = load();
        mikk.retangent(&|v, i| {
            zeroed(v);
            mikktspace(v, i)
        });
        let (l, m) = (
            light.select(None, None).vertices,
            mikk.select(None, None).vertices,
        );
        println!(
            "== {name}: {} vertices, file supplies tangents: {has_supplied}",
            l.len()
        );
        println!("light vs MikkTSpace: {:?}", compare(&l, &m));
        if has_supplied {
            println!("file's own vs MikkTSpace: {:?}", compare(&supplied, &m));
            println!("light vs file's own: {:?}", compare(&l, &supplied));
        }
        let scene = scene_for(&dir, &name, &file);
        let mut imgs = Vec::new();
        for (tag, model) in [("light", light), ("mikk", mikk)] {
            let Some(mut r) = common::renderer(&scene) else {
                return;
            };
            r.insert_model(&scene, "model.glb", model);
            r.load_textures(&scene, &dir);
            let img = r.render(0.0, RenderOptions::new(960, 540)).unwrap();
            std::fs::write(out.join(format!("{name}-{tag}.png")), img.encode_png()).unwrap();
            imgs.push(img);
        }
        // Pixel differences over the whole frame (0..255 per channel).
        let (mut sum, mut max, mut over, n) = (0u64, 0u32, 0usize, 960 * 540);
        for y in 0..540 {
            for x in 0..960 {
                let (p, q) = (imgs[0].pixel(x, y), imgs[1].pixel(x, y));
                let d = (0..3)
                    .map(|c| (p[c] as i32 - q[c] as i32).unsigned_abs())
                    .max()
                    .unwrap();
                sum += d as u64;
                max = max.max(d);
                over += (d > 4) as usize;
            }
        }
        println!(
            "render light vs MikkTSpace: mean |diff| {:.3}/255, max {max}/255, {:.3}% of pixels differ by more than 4",
            sum as f64 / n as f64,
            over as f64 * 100.0 / n as f64
        );
    }
}
