//! The conventional way to write a `.glb`, kept as the "before" for
//! `benches/glb.rs` and as a reference for `tests/glb.rs`: a
//! `serde_json::Value` document, each float and index pushed through
//! `to_le_bytes` into growing byte vectors, then everything appended into
//! the output. This is how the asset library's quantized writer builds its
//! files. Same input and the same BIN layout as `glb::write`, without
//! stream sharing.

use motion_sdk_export::glb::Document;
use serde_json::{json, Value};

pub fn write(doc: &Document<'_>) -> Vec<u8> {
    let mut data: Vec<u8> = Vec::new();
    let mut views: Vec<Value> = Vec::new();
    let mut accessors: Vec<Value> = Vec::new();
    let mut view = |data: &mut Vec<u8>, bytes: Vec<u8>, target: u32| {
        while data.len() % 4 != 0 {
            data.push(0);
        }
        views.push(json!({
            "buffer": 0, "byteOffset": data.len(), "byteLength": bytes.len(), "target": target,
        }));
        data.extend_from_slice(&bytes);
        views.len() - 1
    };
    let mut meshes = Vec::new();
    for m in &doc.meshes {
        let mut lo = [f32::INFINITY; 3];
        let mut hi = [f32::NEG_INFINITY; 3];
        let mut pos = Vec::new();
        for p in m.positions {
            for k in 0..3 {
                lo[k] = lo[k].min(p[k]);
                hi[k] = hi[k].max(p[k]);
                pos.extend_from_slice(&p[k].to_le_bytes());
            }
        }
        let count = m.positions.len();
        let pv = view(&mut data, pos, 34962);
        accessors.push(json!({
            "bufferView": pv, "componentType": 5126, "count": count, "type": "VEC3",
            "min": lo, "max": hi,
        }));
        let mut attributes = json!({ "POSITION": accessors.len() - 1 });
        if !m.normals.is_empty() {
            let bytes = m
                .normals
                .iter()
                .flatten()
                .flat_map(|v| v.to_le_bytes())
                .collect();
            let nv = view(&mut data, bytes, 34962);
            accessors.push(json!({
                "bufferView": nv, "componentType": 5126, "count": count, "type": "VEC3",
            }));
            attributes["NORMAL"] = json!(accessors.len() - 1);
        }
        if !m.uvs.is_empty() {
            let bytes = m
                .uvs
                .iter()
                .flatten()
                .flat_map(|v| v.to_le_bytes())
                .collect();
            let tv = view(&mut data, bytes, 34962);
            accessors.push(json!({
                "bufferView": tv, "componentType": 5126, "count": count, "type": "VEC2",
            }));
            attributes["TEXCOORD_0"] = json!(accessors.len() - 1);
        }
        let mut idx = Vec::new();
        for i in m.triangles.iter().flatten() {
            idx.extend_from_slice(&i.to_le_bytes());
        }
        let iv = view(&mut data, idx, 34963);
        accessors.push(json!({
            "bufferView": iv, "componentType": 5125, "count": m.triangles.len() * 3,
            "type": "SCALAR",
        }));
        let mut prim =
            json!({ "attributes": attributes, "indices": accessors.len() - 1, "mode": 4 });
        if let Some(mat) = m.material {
            prim["material"] = json!(mat);
        }
        meshes.push(json!({ "name": m.name, "primitives": [prim] }));
    }
    while data.len() % 4 != 0 {
        data.push(0);
    }
    let materials: Vec<Value> = doc
        .materials
        .iter()
        .map(|m| {
            json!({
                "name": m.name,
                "pbrMetallicRoughness": {
                    "baseColorFactor": m.base_color,
                    "metallicFactor": m.metallic,
                    "roughnessFactor": m.roughness,
                },
                "emissiveFactor": m.emissive,
                "doubleSided": m.double_sided,
            })
        })
        .collect();
    let nodes: Vec<Value> = doc
        .nodes
        .iter()
        .map(|n| {
            let mut v = json!({ "name": n.name });
            if let Some(mesh) = n.mesh {
                v["mesh"] = json!(mesh);
            }
            if let Some(m) = n.matrix {
                v["matrix"] = json!(m);
            }
            if !n.children.is_empty() {
                v["children"] = json!(n.children);
            }
            v
        })
        .collect();
    let root = json!({
        "asset": { "version": "2.0", "generator": "Motion SDK" },
        "scene": 0,
        "scenes": [{ "nodes": doc.roots }],
        "nodes": nodes,
        "meshes": meshes,
        "materials": materials,
        "accessors": accessors,
        "bufferViews": views,
        "buffers": [{ "byteLength": data.len() }],
    });
    let mut text = serde_json::to_vec(&root).expect("json");
    while text.len() % 4 != 0 {
        text.push(b' ');
    }
    let total = 12 + 8 + text.len() + 8 + data.len();
    let mut out = Vec::new();
    out.extend_from_slice(b"glTF");
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(text.len() as u32).to_le_bytes());
    out.extend_from_slice(&0x4E4F_534Au32.to_le_bytes());
    out.extend_from_slice(&text);
    out.extend_from_slice(&(data.len() as u32).to_le_bytes());
    out.extend_from_slice(&0x004E_4942u32.to_le_bytes());
    out.extend_from_slice(&data);
    out
}
