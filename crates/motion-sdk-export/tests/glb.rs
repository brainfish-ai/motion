//! `.glb` output checked against the glTF 2.0 binary container and
//! accessor rules, read back through the engine's own glTF loader, and
//! compared with the per-element baseline writer.

#[path = "../benches/support/glb_baseline.rs"]
mod glb_baseline;
#[path = "../benches/support/mesh.rs"]
mod mesh;

use motion_sdk_export::glb::{self, Document, Material, MeshStreams, Node, WriteOptions};
use motion_sdk_render::studio::SceneMeshes;
use serde_json::Value;

struct Glb {
    json: Value,
    bin: Vec<u8>,
}

fn u32_at(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(b[at..at + 4].try_into().unwrap())
}

/// Parse and check `bytes` strictly; panics with the broken rule.
fn validate(bytes: &[u8]) -> Glb {
    assert!(bytes.len() >= 20, "shorter than a header");
    assert_eq!(&bytes[0..4], b"glTF", "magic");
    assert_eq!(u32_at(bytes, 4), 2, "version");
    assert_eq!(u32_at(bytes, 8) as usize, bytes.len(), "length field");
    let json_len = u32_at(bytes, 12) as usize;
    assert_eq!(u32_at(bytes, 16), 0x4E4F_534A, "first chunk is JSON");
    assert_eq!(json_len % 4, 0, "JSON chunk padded to 4");
    let text = &bytes[20..20 + json_len];
    assert!(std::str::from_utf8(text).is_ok(), "JSON chunk is not UTF-8");
    let json: Value = serde_json::from_slice(text).expect("JSON chunk parses");
    let mut bin = Vec::new();
    let rest = &bytes[20 + json_len..];
    if !rest.is_empty() {
        let len = u32_at(rest, 0) as usize;
        assert_eq!(u32_at(rest, 4), 0x004E_4942, "second chunk is BIN");
        assert_eq!(len % 4, 0, "BIN chunk padded to 4");
        assert_eq!(rest.len(), 8 + len, "nothing after the BIN chunk");
        assert_eq!((20 + json_len + 8) % 4, 0, "BIN data 4-byte aligned");
        bin = rest[8..].to_vec();
    }

    assert_eq!(json["asset"]["version"], "2.0");
    let arr = |k: &str| json[k].as_array().cloned().unwrap_or_default();
    let (buffers, views, accessors) = (arr("buffers"), arr("bufferViews"), arr("accessors"));
    let (meshes, nodes, materials, scenes) =
        (arr("meshes"), arr("nodes"), arr("materials"), arr("scenes"));
    for (k, v) in json.as_object().unwrap() {
        if let Some(a) = v.as_array() {
            assert!(
                !a.is_empty(),
                "`{k}` is an empty array (glTF requires minItems 1)"
            );
        }
    }
    let idx = |v: &Value, what: &str| v.as_u64().unwrap_or_else(|| panic!("{what}: {v}")) as usize;

    if bin.is_empty() {
        assert!(buffers.is_empty());
    } else {
        assert_eq!(buffers.len(), 1, "one GLB-stored buffer");
        assert!(buffers[0].get("uri").is_none());
        let bl = idx(&buffers[0]["byteLength"], "byteLength");
        assert!(
            bl <= bin.len() && bin.len() - bl < 4,
            "buffer length {bl} vs chunk {}",
            bin.len()
        );
    }
    for (i, v) in views.iter().enumerate() {
        assert_eq!(idx(&v["buffer"], "buffer"), 0);
        let (o, l) = (
            idx(&v["byteOffset"], "byteOffset"),
            idx(&v["byteLength"], "byteLength"),
        );
        assert_eq!(o % 4, 0, "view {i} offset aligned");
        assert!(o + l <= bin.len(), "view {i} past the buffer");
        assert!(matches!(
            v["target"].as_u64(),
            None | Some(34962) | Some(34963)
        ));
    }
    let decode = |a: &Value| -> Vec<u8> {
        let v = &views[idx(&a["bufferView"], "bufferView")];
        let o =
            idx(&v["byteOffset"], "byteOffset") + a["byteOffset"].as_u64().unwrap_or(0) as usize;
        let comps = match a["type"].as_str().unwrap() {
            "SCALAR" => 1,
            "VEC2" => 2,
            "VEC3" => 3,
            "VEC4" => 4,
            "MAT4" => 16,
            t => panic!("type {t}"),
        };
        let size = match a["componentType"].as_u64().unwrap() {
            5126 | 5125 => 4,
            5123 | 5122 => 2,
            5121 | 5120 => 1,
            c => panic!("componentType {c}"),
        };
        assert_eq!(o % size, 0, "accessor offset aligned to its component");
        let count = idx(&a["count"], "count");
        assert!(count >= 1);
        let len = count * comps * size;
        let end = idx(&v["byteOffset"], "byteOffset") + idx(&v["byteLength"], "byteLength");
        assert!(o + len <= end, "accessor runs past its view");
        bin[o..o + len].to_vec()
    };
    let f32s = |b: &[u8]| -> Vec<f32> {
        b.chunks_exact(4)
            .map(|c| f32::from_le_bytes(c.try_into().unwrap()))
            .collect()
    };
    for m in &meshes {
        for p in m["primitives"].as_array().unwrap() {
            assert!(matches!(p["mode"].as_u64(), None | Some(4)));
            let attrs = p["attributes"].as_object().unwrap();
            let pos = &accessors[idx(&attrs["POSITION"], "POSITION")];
            assert_eq!(pos["componentType"], 5126);
            assert_eq!(pos["type"], "VEC3");
            let count = idx(&pos["count"], "count");
            let data = f32s(&decode(pos));
            for k in 0..3 {
                let axis = data.iter().skip(k).step_by(3);
                let lo = axis.clone().copied().fold(f32::INFINITY, f32::min);
                let hi = axis.copied().fold(f32::NEG_INFINITY, f32::max);
                assert_eq!(
                    pos["min"][k].as_f64().unwrap() as f32,
                    lo,
                    "POSITION.min[{k}]"
                );
                assert_eq!(
                    pos["max"][k].as_f64().unwrap() as f32,
                    hi,
                    "POSITION.max[{k}]"
                );
            }
            for (name, a) in attrs {
                let a = &accessors[idx(a, name)];
                assert_eq!(idx(&a["count"], "count"), count, "{name} count");
                decode(a);
            }
            if let Some(n) = attrs.get("NORMAL") {
                let n = f32s(&decode(&accessors[idx(n, "NORMAL")]));
                for v in n.chunks(3) {
                    let len = (v[0] * v[0] + v[1] * v[1] + v[2] * v[2]).sqrt();
                    assert!((len - 1.0).abs() < 1e-3, "NORMAL not unit length: {v:?}");
                }
            }
            let ia = &accessors[idx(&p["indices"], "indices")];
            assert_eq!(ia["type"], "SCALAR");
            assert_eq!(ia["componentType"], 5125);
            let ib: Vec<u32> = decode(ia)
                .chunks_exact(4)
                .map(|c| u32::from_le_bytes(c.try_into().unwrap()))
                .collect();
            assert_eq!(ib.len() % 3, 0);
            assert!(
                ib.iter().all(|&i| (i as usize) < count),
                "index past vertices"
            );
            if let Some(mat) = p.get("material") {
                assert!(idx(mat, "material") < materials.len());
            }
        }
    }
    for m in &materials {
        let pbr = &m["pbrMetallicRoughness"];
        for k in ["metallicFactor", "roughnessFactor"] {
            let f = pbr[k].as_f64().unwrap_or(1.0);
            assert!((0.0..=1.0).contains(&f), "{k} {f}");
        }
        if let Some(c) = pbr["baseColorFactor"].as_array() {
            assert_eq!(c.len(), 4);
        }
    }
    let mut parent = vec![None; nodes.len()];
    for (i, n) in nodes.iter().enumerate() {
        if let Some(m) = n.get("mesh") {
            assert!(idx(m, "mesh") < meshes.len());
        }
        if let Some(m) = n["matrix"].as_array() {
            assert_eq!(m.len(), 16);
            assert!(m.iter().all(|x| x.as_f64().is_some_and(f64::is_finite)));
        }
        for c in n["children"].as_array().into_iter().flatten() {
            let c = idx(c, "child");
            assert!(c < nodes.len() && c != i);
            assert!(parent[c].replace(i).is_none(), "node {c} has two parents");
        }
    }
    for s in &scenes {
        for r in s["nodes"].as_array().into_iter().flatten() {
            assert!(
                parent[idx(r, "root")].is_none(),
                "a root is somebody's child"
            );
        }
    }
    if let Some(s) = json.get("scene") {
        assert!(idx(s, "scene") < scenes.len());
    }
    Glb { json, bin }
}

fn sphere_doc(s: &mesh::Streams) -> Document<'_> {
    Document {
        meshes: vec![MeshStreams {
            name: "sphere",
            positions: &s.positions,
            normals: &s.normals,
            uvs: &s.uvs,
            triangles: &s.triangles,
            material: Some(0),
        }],
        materials: vec![Material {
            name: "clay".into(),
            base_color: [0.8, 0.5, 0.3, 1.0],
            roughness: 0.7,
            ..Material::default()
        }],
        nodes: vec![Node {
            name: "sphere".into(),
            mesh: Some(0),
            ..Node::default()
        }],
        roots: vec![0],
        ..Document::default()
    }
}

#[test]
fn valid_glb_at_every_size() {
    for tris in [1_000, 50_000, 500_000] {
        let s = mesh::sphere(tris);
        let doc = sphere_doc(&s);
        let bytes = glb::write(&doc).unwrap();
        let g = validate(&bytes);
        assert_eq!(g.json["accessors"][3]["count"], s.triangles.len() * 3);
        for threads in [1, 3] {
            assert_eq!(
                glb::write_with(&doc, WriteOptions { threads }).unwrap(),
                bytes,
                "{tris} triangles on {threads} threads"
            );
        }
    }
}

#[test]
fn bin_chunk_matches_the_per_element_writer() {
    let s = mesh::sphere(50_000);
    let doc = sphere_doc(&s);
    let fast = validate(&glb::write(&doc).unwrap());
    let slow = validate(&glb_baseline::write(&doc));
    assert_eq!(fast.bin, slow.bin);
    for k in ["accessors", "bufferViews", "meshes", "nodes"] {
        let a = &fast.json[k].as_array().unwrap();
        let b = &slow.json[k].as_array().unwrap();
        assert_eq!(a.len(), b.len(), "{k}");
    }
    for (a, b) in fast.json["accessors"]
        .as_array()
        .unwrap()
        .iter()
        .zip(slow.json["accessors"].as_array().unwrap())
    {
        for f in ["bufferView", "componentType", "count", "type"] {
            assert_eq!(a[f], b[f], "{f}");
        }
        for f in ["min", "max"] {
            let as32 = |v: &Value| -> Vec<f32> {
                v.as_array()
                    .into_iter()
                    .flatten()
                    .map(|x| x.as_f64().unwrap() as f32)
                    .collect()
            };
            assert_eq!(as32(&a[f]), as32(&b[f]), "{f}");
        }
    }
}

#[test]
fn round_trips_through_the_engine_loader() {
    let s = mesh::sphere(1_000);
    let bytes = glb::write(&sphere_doc(&s)).unwrap();
    let model = motion_sdk_render::model::Model::parse(&bytes, &mut |_: &str| {
        Err("no external files".to_string())
    })
    .unwrap();
    assert_eq!(model.triangle_count(), s.triangles.len());
    let m = model.select(None, None);
    assert_eq!(m.vertices.len(), s.positions.len());
    assert_eq!(m.indices.len(), s.triangles.len() * 3);
    for (v, p) in m.vertices.iter().zip(&s.positions) {
        assert_eq!(v.position, *p);
    }
    let flat: &[u32] = bytemuck::cast_slice(&s.triangles);
    assert_eq!(m.indices, flat);
}

#[test]
fn exports_the_evaluated_scene() {
    let scene: motion_sdk_spec::Scene = serde_json::from_str(
        r##"{
          "materials": {"red": {"color": "#ff0000", "roughness": 0.3}},
          "nodes": {
            "a": {"mesh": {"geometry": {"box": {}}, "material": "red"}, "transform": {"position": [2, 0, 0]}},
            "b": {"mesh": {"geometry": {"box": {}}}},
            "c": {"mesh": {"geometry": {"sphere": {}}, "instances": {"grid": {"count": [3, 1, 1], "spacing": [1, 1, 1]}}}}
          },
          "timeline": {"duration": 2, "tracks": {"lift": {"target": "b", "property": "position", "keyframes": [{"t": 0, "value": [0, 0, 0], "easing": "linear"}, {"t": 2, "value": [0, 4, 0]}]}}}
        }"##,
    )
    .unwrap();
    let meshes = SceneMeshes::collect(&scene, 1.0, None);
    let doc = glb::scene_document(&meshes);
    assert_eq!(
        doc.meshes.len(),
        3,
        "box twice (two materials), sphere once"
    );
    let bytes = glb::write(&doc).unwrap();
    let g = validate(&bytes);
    // The two box meshes share one set of accessors.
    let prims: Vec<&Value> = g.json["meshes"]
        .as_array()
        .unwrap()
        .iter()
        .map(|m| &m["primitives"][0]["attributes"]["POSITION"])
        .collect();
    assert_eq!(prims[0], prims[1]);
    assert_eq!(g.json["nodes"].as_array().unwrap().len(), 5);
    let b = g.json["nodes"]
        .as_array()
        .unwrap()
        .iter()
        .find(|n| n["name"] == "b")
        .unwrap();
    assert_eq!(
        b["matrix"][13].as_f64().unwrap(),
        2.0,
        "keyed halfway at t = 1"
    );

    let model = motion_sdk_render::model::Model::parse(&bytes, &mut |_: &str| {
        Err("no external files".to_string())
    })
    .unwrap();
    assert_eq!(model.triangle_count(), meshes.triangles());
    assert_eq!(model.materials().len(), 2);
}
