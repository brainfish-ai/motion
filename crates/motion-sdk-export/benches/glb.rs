//! `.glb` writing at 1k, 50k and 500k triangles (positions, normals, uvs,
//! u32 triangles): the zero-copy writer on one thread and on all of them,
//! against the per-element baseline that writes the same bytes, and the
//! asset library's quantized writer for context (smaller files, more work
//! per vertex).
//!
//! `cargo bench -p motion-sdk-export --bench glb`

#[path = "support/glb_baseline.rs"]
mod glb_baseline;
#[path = "support/mesh.rs"]
mod mesh;

use std::hint::black_box;

use criterion::{criterion_group, criterion_main, Criterion, Throughput};
use motion_sdk_export::glb::{self, Document, Material, MeshStreams, Node, WriteOptions};

fn doc(s: &mesh::Streams) -> Document<'_> {
    Document {
        meshes: vec![MeshStreams {
            name: "sphere",
            positions: &s.positions,
            normals: &s.normals,
            uvs: &s.uvs,
            triangles: &s.triangles,
            material: Some(0),
        }],
        materials: vec![Material::default()],
        nodes: vec![Node {
            name: "sphere".into(),
            mesh: Some(0),
            ..Node::default()
        }],
        roots: vec![0],
        ..Document::default()
    }
}

fn asset_mesh(s: &mesh::Streams) -> motion_sdk_assets::mesh::Mesh {
    let f64s = |v: &[f32; 3]| v.map(f64::from);
    motion_sdk_assets::mesh::Mesh {
        parts: vec![motion_sdk_assets::mesh::Part {
            slot: "body".into(),
            pos: s.positions.iter().map(f64s).collect(),
            nrm: s.normals.iter().map(f64s).collect(),
            uv: s.uvs.iter().map(|t| t.map(f64::from)).collect(),
            idx: s.triangles.iter().flatten().copied().collect(),
            skin: Vec::new(),
        }],
    }
}

fn bench(c: &mut Criterion) {
    for tris in [1_000usize, 50_000, 500_000] {
        let s = mesh::sphere(tris);
        let d = doc(&s);
        let bytes = glb::write(&d).unwrap().len();
        let mut g = c.benchmark_group(format!("glb/{}k_tris", s.triangles.len() / 1000));
        g.throughput(Throughput::Bytes(bytes as u64));
        if tris >= 500_000 {
            g.sample_size(20);
        }
        g.bench_function("per_element_baseline", |b| {
            b.iter(|| glb_baseline::write(black_box(&d)))
        });
        g.bench_function("zero_copy_1_thread", |b| {
            b.iter(|| glb::write_with(black_box(&d), WriteOptions { threads: 1 }).unwrap())
        });
        g.bench_function("zero_copy_all_threads", |b| {
            b.iter(|| glb::write(black_box(&d)).unwrap())
        });
        let am = asset_mesh(&s);
        g.bench_function("asset_library_quantized", |b| {
            b.iter(|| motion_sdk_assets::glb::write(black_box(&am), None))
        });
        g.finish();
    }
}

criterion_group!(benches, bench);
criterion_main!(benches);
