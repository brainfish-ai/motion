//! Binary glTF 2.0 (`.glb`) writer.
//!
//! Every vertex stream is a contiguous `Pod` slice (`[f32; 3]` positions and
//! normals, `[f32; 2]` texture coordinates, `[u32; 3]` triangles), so the BIN
//! chunk is filled with one `bytemuck::cast_slice` copy per stream into a
//! buffer sized before anything is written: no per-vertex encoding and no
//! intermediate byte vectors. glTF is little-endian; big-endian targets swap
//! each 4-byte word after the copy.
//!
//! Natively, position bounds, index checks and the copies run on scoped
//! threads once the buffer is big enough to pay for them. Every job owns a
//! fixed byte range, so the bytes are the same for any thread count.

use std::fmt::{self, Write as _};

use motion_sdk_render::studio::SceneMeshes;

/// `glTF`, little-endian.
pub const MAGIC: u32 = 0x4654_6C67;
const CHUNK_JSON: u32 = 0x4E4F_534A;
const CHUNK_BIN: u32 = 0x004E_4942;
const ARRAY_BUFFER: u32 = 34962;
const ELEMENT_ARRAY_BUFFER: u32 = 34963;
const FLOAT: u32 = 5126;
const UNSIGNED_INT: u32 = 5125;

/// Below this many BIN bytes everything stays on the calling thread: thread
/// start-up and the zero fill the parallel copy needs cost more than the
/// threads save (measured break-even is near 3 MB on 4 cores).
const PARALLEL_MIN_BYTES: usize = 4 << 20;
/// Copies and scans are cut into pieces of about this many bytes, so a
/// single big mesh still spreads over the threads.
const PIECE_BYTES: usize = 1 << 20;

/// One mesh as borrowed structure-of-arrays streams.
#[derive(Debug, Clone, Copy, Default)]
pub struct MeshStreams<'a> {
    pub name: &'a str,
    pub positions: &'a [[f32; 3]],
    /// Empty, or one per position.
    pub normals: &'a [[f32; 3]],
    /// Empty, or one per position.
    pub uvs: &'a [[f32; 2]],
    pub triangles: &'a [[u32; 3]],
    /// Index into [`Document::materials`].
    pub material: Option<u32>,
}

/// A metallic-roughness material.
#[derive(Debug, Clone, PartialEq)]
pub struct Material {
    pub name: String,
    /// Linear RGBA; alpha below 1 writes `alphaMode: BLEND`.
    pub base_color: [f32; 4],
    pub metallic: f32,
    pub roughness: f32,
    /// Linear RGB.
    pub emissive: [f32; 3],
    pub double_sided: bool,
}

impl Default for Material {
    fn default() -> Self {
        Self {
            name: String::new(),
            base_color: [1.0; 4],
            metallic: 0.0,
            roughness: 0.5,
            emissive: [0.0; 3],
            double_sided: false,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Node {
    pub name: String,
    /// Index into [`Document::meshes`].
    pub mesh: Option<u32>,
    /// Column-major local matrix; `None` is the identity.
    pub matrix: Option<[f32; 16]>,
    pub children: Vec<u32>,
}

/// Everything one `.glb` holds: a single scene over `roots`.
#[derive(Debug, Clone, Default)]
pub struct Document<'a> {
    /// `asset.generator` (default "Motion SDK").
    pub generator: &'a str,
    pub meshes: Vec<MeshStreams<'a>>,
    pub materials: Vec<Material>,
    pub nodes: Vec<Node>,
    pub roots: Vec<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct WriteOptions {
    /// Worker threads; 0 uses the available parallelism, 1 stays on the
    /// calling thread. The output does not depend on it.
    pub threads: usize,
}

#[derive(Debug, Clone, PartialEq)]
pub enum GlbError {
    /// glTF accessors need at least one element.
    EmptyMesh { mesh: usize },
    /// A normal or texture coordinate stream whose length is not the vertex count.
    StreamLength {
        mesh: usize,
        stream: &'static str,
        len: usize,
        vertices: usize,
    },
    IndexOutOfRange {
        mesh: usize,
        index: u32,
        vertices: usize,
    },
    /// A NaN or infinite position or matrix entry.
    NonFinite { what: &'static str, index: usize },
    /// A mesh, material or node index past the end of its list.
    BadReference {
        what: &'static str,
        index: u32,
        len: usize,
    },
    /// The file would pass the 4 GiB a GLB length field can hold.
    TooLarge { bytes: u64 },
}

impl fmt::Display for GlbError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            GlbError::EmptyMesh { mesh } => write!(f, "mesh {mesh} has no triangles"),
            GlbError::StreamLength {
                mesh,
                stream,
                len,
                vertices,
            } => write!(
                f,
                "mesh {mesh}: {len} {stream} for {vertices} positions (give one per position or none)"
            ),
            GlbError::IndexOutOfRange {
                mesh,
                index,
                vertices,
            } => write!(
                f,
                "mesh {mesh}: index {index} is past its {vertices} vertices"
            ),
            GlbError::NonFinite { what, index } => write!(f, "{what} {index} is not finite"),
            GlbError::BadReference { what, index, len } => {
                write!(f, "{what} {index} does not exist ({len} defined)")
            }
            GlbError::TooLarge { bytes } => {
                write!(f, "{bytes} bytes is over the 4 GiB a GLB can hold")
            }
        }
    }
}

impl std::error::Error for GlbError {}

/// Byte offsets of one mesh's streams inside the BIN chunk.
#[derive(Debug, Clone, Copy)]
struct Layout {
    positions: usize,
    normals: Option<usize>,
    uvs: Option<usize>,
    indices: usize,
}

#[derive(Debug, Clone, Copy)]
struct Stats {
    min: [f32; 3],
    max: [f32; 3],
    max_index: u32,
    finite: bool,
}

impl Stats {
    const EMPTY: Stats = Stats {
        min: [f32::INFINITY; 3],
        max: [f32::NEG_INFINITY; 3],
        max_index: 0,
        finite: true,
    };

    fn merge(&mut self, o: &Stats) {
        for k in 0..3 {
            self.min[k] = self.min[k].min(o.min[k]);
            self.max[k] = self.max[k].max(o.max[k]);
        }
        self.max_index = self.max_index.max(o.max_index);
        self.finite &= o.finite;
    }
}

enum Scan<'a> {
    Positions(usize, &'a [[f32; 3]]),
    Triangles(usize, &'a [[u32; 3]]),
}

impl Scan<'_> {
    fn run(&self) -> (usize, Stats) {
        let mut s = Stats::EMPTY;
        match *self {
            Scan::Positions(mesh, ps) => {
                // Twelve lanes hold four whole vertices, so lane j is always
                // component j % 3 and the loop vectorises. A NaN never wins a
                // comparison and is caught separately; an infinity ends up in
                // the bounds.
                let flat: &[f32] = bytemuck::cast_slice(ps);
                let mut lo = [f32::INFINITY; 12];
                let mut hi = [f32::NEG_INFINITY; 12];
                let mut nan = false;
                let mut chunks = flat.chunks_exact(12);
                let mut take = |c: &[f32]| {
                    for (j, &v) in c.iter().enumerate() {
                        lo[j] = if v < lo[j] { v } else { lo[j] };
                        hi[j] = if v > hi[j] { v } else { hi[j] };
                        nan |= v.is_nan();
                    }
                };
                for c in &mut chunks {
                    take(c);
                }
                take(chunks.remainder());
                for j in 0..12 {
                    s.min[j % 3] = s.min[j % 3].min(lo[j]);
                    s.max[j % 3] = s.max[j % 3].max(hi[j]);
                }
                s.finite = !nan && s.min.iter().chain(&s.max).all(|v| v.is_finite());
                (mesh, s)
            }
            Scan::Triangles(mesh, ts) => {
                let flat: &[u32] = bytemuck::cast_slice(ts);
                s.max_index = flat.iter().copied().fold(0, u32::max);
                (mesh, s)
            }
        }
    }
}

const fn align4(n: usize) -> usize {
    (n + 3) & !3
}

/// Write `doc` as `.glb` bytes on the available threads.
pub fn write(doc: &Document<'_>) -> Result<Vec<u8>, GlbError> {
    write_with(doc, WriteOptions::default())
}

/// [`write`] with explicit options.
pub fn write_with(doc: &Document<'_>, opts: WriteOptions) -> Result<Vec<u8>, GlbError> {
    check_references(doc)?;
    // Meshes borrowing the very same slices (one geometry under several
    // materials) share one set of buffer views and accessors.
    let mut slot = Vec::with_capacity(doc.meshes.len());
    let mut owner: Vec<usize> = Vec::new();
    let mut seen = std::collections::HashMap::new();
    for (i, m) in doc.meshes.iter().enumerate() {
        let key = [
            (m.positions.as_ptr() as usize, m.positions.len()),
            (m.normals.as_ptr() as usize, m.normals.len()),
            (m.uvs.as_ptr() as usize, m.uvs.len()),
            (m.triangles.as_ptr() as usize, m.triangles.len()),
        ];
        slot.push(*seen.entry(key).or_insert_with(|| {
            owner.push(i);
            owner.len() - 1
        }));
    }
    let streams: Vec<MeshStreams<'_>> = owner.iter().map(|&i| doc.meshes[i]).collect();

    let mut layouts = Vec::with_capacity(streams.len());
    let mut bin_len = 0usize;
    for (&i, m) in owner.iter().zip(&streams) {
        let n = m.positions.len();
        if n == 0 || m.triangles.is_empty() {
            return Err(GlbError::EmptyMesh { mesh: i });
        }
        for (stream, len) in [("normals", m.normals.len()), ("uvs", m.uvs.len())] {
            if len != 0 && len != n {
                return Err(GlbError::StreamLength {
                    mesh: i,
                    stream,
                    len,
                    vertices: n,
                });
            }
        }
        let mut at = |bytes: usize| {
            let o = align4(bin_len);
            bin_len = o + bytes;
            o
        };
        layouts.push(Layout {
            positions: at(n * 12),
            normals: (!m.normals.is_empty()).then(|| at(n * 12)),
            uvs: (!m.uvs.is_empty()).then(|| at(n * 8)),
            indices: at(m.triangles.len() * 12),
        });
    }
    let bin_len = align4(bin_len);
    let threads = thread_count(opts.threads, bin_len);

    let stats = mesh_stats(&streams, threads);
    for ((&i, m), s) in owner.iter().zip(&streams).zip(&stats) {
        if !s.finite {
            return Err(GlbError::NonFinite {
                what: "positions of mesh",
                index: i,
            });
        }
        if s.max_index as usize >= m.positions.len() {
            return Err(GlbError::IndexOutOfRange {
                mesh: i,
                index: s.max_index,
                vertices: m.positions.len(),
            });
        }
    }

    let plan = Plan {
        streams: &streams,
        slot: &slot,
        layouts: &layouts,
        stats: &stats,
        bin_len,
    };
    let mut json = json_chunk(doc, &plan)?;
    while json.len() % 4 != 0 {
        json.push(' ');
    }
    let bin_chunk = if bin_len > 0 { 8 + bin_len } else { 0 };
    let total = 12 + 8 + json.len() + bin_chunk;
    if total > u32::MAX as usize {
        return Err(GlbError::TooLarge {
            bytes: total as u64,
        });
    }

    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(&MAGIC.to_le_bytes());
    out.extend_from_slice(&2u32.to_le_bytes());
    out.extend_from_slice(&(total as u32).to_le_bytes());
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(&CHUNK_JSON.to_le_bytes());
    out.extend_from_slice(json.as_bytes());
    if bin_len > 0 {
        out.extend_from_slice(&(bin_len as u32).to_le_bytes());
        out.extend_from_slice(&CHUNK_BIN.to_le_bytes());
        if threads > 1 {
            // Workers need disjoint initialized ranges, so this path pays
            // for one zero fill; it only runs where the threads win it back.
            let start = out.len();
            out.resize(total, 0);
            fill_bin(&mut out[start..], &streams, &layouts, threads);
        } else {
            append_bin(&mut out, &streams, &layouts);
            out.resize(total, 0);
        }
    }
    debug_assert_eq!(out.len(), total);
    Ok(out)
}

/// A document for the evaluated scene: one glTF mesh per (geometry,
/// material) pair, borrowing the collected streams, and one root node per
/// drawn mesh or instance carrying its world matrix.
pub fn scene_document(scene: &SceneMeshes) -> Document<'_> {
    let materials = scene
        .materials
        .iter()
        .map(|m| Material {
            name: m.name.clone(),
            base_color: m.color,
            metallic: m.metalness,
            roughness: m.roughness,
            emissive: m.emissive,
            double_sided: false,
        })
        .collect();
    let mut pairs = std::collections::HashMap::new();
    let mut meshes = Vec::new();
    let mut nodes = Vec::with_capacity(scene.draws.len());
    let mut seen_names = std::collections::HashMap::<&str, u32>::new();
    for d in &scene.draws {
        let mesh = *pairs.entry((d.mesh, d.material)).or_insert_with(|| {
            let m = &scene.meshes[d.mesh];
            meshes.push(MeshStreams {
                name: &scene.mesh_names[d.mesh],
                positions: &m.positions,
                normals: &m.normals,
                uvs: &m.uvs,
                triangles: &m.triangles,
                material: Some(d.material as u32),
            });
            meshes.len() as u32 - 1
        });
        let k = seen_names.entry(&d.node).or_insert(0);
        let name = if *k == 0 {
            d.node.clone()
        } else {
            format!("{}.{k}", d.node)
        };
        *k += 1;
        let m = d.world.to_cols_array();
        let identity = std::array::from_fn(|i| if i % 5 == 0 { 1.0 } else { 0.0 });
        let matrix = (m != identity).then_some(m);
        nodes.push(Node {
            name,
            mesh: Some(mesh),
            matrix,
            children: Vec::new(),
        });
    }
    Document {
        generator: "",
        meshes,
        materials,
        roots: (0..nodes.len() as u32).collect(),
        nodes,
    }
}

fn check_references(doc: &Document<'_>) -> Result<(), GlbError> {
    let check = |what, index: u32, len: usize| {
        if index as usize >= len {
            Err(GlbError::BadReference { what, index, len })
        } else {
            Ok(())
        }
    };
    for m in &doc.meshes {
        if let Some(k) = m.material {
            check("material", k, doc.materials.len())?;
        }
    }
    for (i, n) in doc.nodes.iter().enumerate() {
        if let Some(k) = n.mesh {
            check("mesh", k, doc.meshes.len())?;
        }
        for &c in &n.children {
            check("node", c, doc.nodes.len())?;
        }
        if n.matrix.is_some_and(|m| m.iter().any(|v| !v.is_finite())) {
            return Err(GlbError::NonFinite {
                what: "matrix of node",
                index: i,
            });
        }
    }
    for &r in &doc.roots {
        check("node", r, doc.nodes.len())?;
    }
    Ok(())
}

fn thread_count(requested: usize, bin_len: usize) -> usize {
    #[cfg(not(target_arch = "wasm32"))]
    {
        if bin_len < PARALLEL_MIN_BYTES {
            return 1;
        }
        let available = std::thread::available_parallelism().map_or(1, |n| n.get());
        let wanted = if requested == 0 { available } else { requested };
        wanted.clamp(1, bin_len.div_ceil(PIECE_BYTES).max(1))
    }
    #[cfg(target_arch = "wasm32")]
    {
        let _ = (requested, bin_len);
        1
    }
}

/// Run `f` over `jobs`, on `threads` scoped threads pulling from a shared
/// queue natively. Results come back in job order.
fn run_jobs<J: Send, R: Send>(jobs: Vec<J>, threads: usize, f: impl Fn(J) -> R + Sync) -> Vec<R> {
    #[cfg(not(target_arch = "wasm32"))]
    if threads > 1 && jobs.len() > 1 {
        let n = jobs.len();
        let queue = std::sync::Mutex::new(jobs.into_iter().enumerate());
        let mut slots: Vec<Option<R>> = (0..n).map(|_| None).collect();
        let done: Vec<Vec<(usize, R)>> = std::thread::scope(|s| {
            let workers: Vec<_> = (0..threads.min(n))
                .map(|_| {
                    s.spawn(|| {
                        let mut mine = Vec::new();
                        loop {
                            let next = queue.lock().unwrap_or_else(|e| e.into_inner()).next();
                            match next {
                                Some((i, job)) => mine.push((i, f(job))),
                                None => return mine,
                            }
                        }
                    })
                })
                .collect();
            workers
                .into_iter()
                .map(|w| w.join().unwrap_or_else(|e| std::panic::resume_unwind(e)))
                .collect()
        });
        for (i, r) in done.into_iter().flatten() {
            slots[i] = Some(r);
        }
        return slots.into_iter().flatten().collect();
    }
    let _ = threads;
    jobs.into_iter().map(f).collect()
}

fn mesh_stats(streams: &[MeshStreams<'_>], threads: usize) -> Vec<Stats> {
    let mut jobs = Vec::new();
    for (i, m) in streams.iter().enumerate() {
        jobs.extend(
            m.positions
                .chunks(PIECE_BYTES / 12)
                .map(|c| Scan::Positions(i, c)),
        );
        jobs.extend(
            m.triangles
                .chunks(PIECE_BYTES / 12)
                .map(|c| Scan::Triangles(i, c)),
        );
    }
    let mut stats = vec![Stats::EMPTY; streams.len()];
    for (mesh, s) in run_jobs(jobs, threads, |j| j.run()) {
        stats[mesh].merge(&s);
    }
    stats
}

/// The BIN chunk appended to `out` in one pass: no zero fill beyond the
/// alignment padding.
fn append_bin(out: &mut Vec<u8>, streams: &[MeshStreams<'_>], layouts: &[Layout]) {
    let base = out.len();
    for (m, l) in streams.iter().zip(layouts) {
        let sources: [(Option<usize>, &[u8]); 4] = [
            (Some(l.positions), bytemuck::cast_slice(m.positions)),
            (l.normals, bytemuck::cast_slice(m.normals)),
            (l.uvs, bytemuck::cast_slice(m.uvs)),
            (Some(l.indices), bytemuck::cast_slice(m.triangles)),
        ];
        for (offset, src) in sources {
            let Some(offset) = offset else { continue };
            out.resize(base + offset, 0);
            out.extend_from_slice(src);
            #[cfg(target_endian = "big")]
            for word in out[base + offset..].chunks_exact_mut(4) {
                word.reverse();
            }
        }
    }
}

fn fill_bin(bin: &mut [u8], streams: &[MeshStreams<'_>], layouts: &[Layout], threads: usize) {
    let mut sources: Vec<(usize, &[u8])> = Vec::with_capacity(streams.len() * 4);
    for (m, l) in streams.iter().zip(layouts) {
        sources.push((l.positions, bytemuck::cast_slice(m.positions)));
        if let Some(o) = l.normals {
            sources.push((o, bytemuck::cast_slice(m.normals)));
        }
        if let Some(o) = l.uvs {
            sources.push((o, bytemuck::cast_slice(m.uvs)));
        }
        sources.push((l.indices, bytemuck::cast_slice(m.triangles)));
    }
    // Disjoint destination ranges, in offset order, cut into pieces.
    let mut pieces: Vec<(&mut [u8], &[u8])> = Vec::with_capacity(sources.len());
    let mut rest = bin;
    let mut at = 0usize;
    for (offset, src) in sources {
        let (_, tail) = rest.split_at_mut(offset - at);
        let (mut dst, tail) = tail.split_at_mut(src.len());
        rest = tail;
        at = offset + src.len();
        let mut src = src;
        while src.len() > PIECE_BYTES {
            let (d, dn) = dst.split_at_mut(PIECE_BYTES);
            let (s, sn) = src.split_at(PIECE_BYTES);
            pieces.push((d, s));
            dst = dn;
            src = sn;
        }
        pieces.push((dst, src));
    }
    run_jobs(pieces, threads, |(dst, src)| {
        dst.copy_from_slice(src);
        #[cfg(target_endian = "big")]
        for word in dst.chunks_exact_mut(4) {
            word.reverse();
        }
    });
}

/// Where each mesh's data went.
struct Plan<'p, 'a> {
    /// Distinct stream sets, in first-use order.
    streams: &'p [MeshStreams<'a>],
    /// Each document mesh's index into `streams`.
    slot: &'p [usize],
    layouts: &'p [Layout],
    stats: &'p [Stats],
    bin_len: usize,
}

impl Plan<'_, '_> {
    fn accessors(m: &MeshStreams<'_>) -> u32 {
        2 + u32::from(!m.normals.is_empty()) + u32::from(!m.uvs.is_empty())
    }
}

fn json_chunk(doc: &Document<'_>, plan: &Plan<'_, '_>) -> Result<String, GlbError> {
    let mut s = String::with_capacity(256 + doc.meshes.len() * 512 + doc.nodes.len() * 256);
    json_document(&mut s, doc, plan).map_err(|_| GlbError::TooLarge {
        bytes: s.len() as u64,
    })?;
    Ok(s)
}

fn json_document(s: &mut String, doc: &Document<'_>, plan: &Plan<'_, '_>) -> fmt::Result {
    let generator = if doc.generator.is_empty() {
        "Motion SDK"
    } else {
        doc.generator
    };
    s.push_str(r#"{"asset":{"version":"2.0","generator":"#);
    string(s, generator);
    s.push_str(r#"},"scene":0,"scenes":[{"#);
    if !doc.roots.is_empty() {
        s.push_str(r#""nodes":"#);
        list(s, &doc.roots)?;
    }
    s.push_str("}]");

    if !doc.nodes.is_empty() {
        s.push_str(r#","nodes":["#);
        for (i, n) in doc.nodes.iter().enumerate() {
            comma(s, i);
            s.push('{');
            let mut first = true;
            let mut key = |s: &mut String, k: &str| {
                if !std::mem::take(&mut first) {
                    s.push(',');
                }
                string(s, k);
                s.push(':');
            };
            if !n.name.is_empty() {
                key(s, "name");
                string(s, &n.name);
            }
            if let Some(m) = n.mesh {
                key(s, "mesh");
                write!(s, "{m}")?;
            }
            if let Some(m) = n.matrix.filter(|m| *m != IDENTITY) {
                key(s, "matrix");
                floats(s, &m)?;
            }
            if !n.children.is_empty() {
                key(s, "children");
                list(s, &n.children)?;
            }
            s.push('}');
        }
        s.push(']');
    }

    if !doc.meshes.is_empty() {
        s.push_str(r#","meshes":["#);
        let mut first_accessor = Vec::with_capacity(plan.streams.len());
        let mut next = 0u32;
        for m in plan.streams {
            first_accessor.push(next);
            next += Plan::accessors(m);
        }
        for (i, m) in doc.meshes.iter().enumerate() {
            comma(s, i);
            s.push('{');
            if !m.name.is_empty() {
                s.push_str(r#""name":"#);
                string(s, m.name);
                s.push(',');
            }
            let mut accessor = first_accessor[plan.slot[i]];
            write!(s, r#""primitives":[{{"attributes":{{"POSITION":{accessor}"#)?;
            accessor += 1;
            if !m.normals.is_empty() {
                write!(s, r#","NORMAL":{accessor}"#)?;
                accessor += 1;
            }
            if !m.uvs.is_empty() {
                write!(s, r#","TEXCOORD_0":{accessor}"#)?;
                accessor += 1;
            }
            write!(s, r#"}},"indices":{accessor}"#)?;
            if let Some(k) = m.material {
                write!(s, r#","material":{k}"#)?;
            }
            s.push_str(r#","mode":4}]}"#);
        }
        s.push(']');
    }

    if !doc.materials.is_empty() {
        s.push_str(r#","materials":["#);
        for (i, m) in doc.materials.iter().enumerate() {
            comma(s, i);
            s.push('{');
            if !m.name.is_empty() {
                s.push_str(r#""name":"#);
                string(s, &m.name);
                s.push(',');
            }
            s.push_str(r#""pbrMetallicRoughness":{"baseColorFactor":"#);
            floats(s, &m.base_color.map(unit))?;
            write!(
                s,
                r#","metallicFactor":{},"roughnessFactor":{}}}"#,
                unit(m.metallic),
                unit(m.roughness)
            )?;
            let emissive = m.emissive.map(unit);
            if emissive != [0.0; 3] {
                s.push_str(r#","emissiveFactor":"#);
                floats(s, &emissive)?;
            }
            if unit(m.base_color[3]) < 1.0 {
                s.push_str(r#","alphaMode":"BLEND""#);
            }
            if m.double_sided {
                s.push_str(r#","doubleSided":true"#);
            }
            s.push('}');
        }
        s.push(']');
    }

    if !doc.meshes.is_empty() {
        s.push_str(r#","accessors":["#);
        let mut view = 0u32;
        let mut first = true;
        let mut accessor = |s: &mut String,
                            count: usize,
                            ty: &str,
                            component: u32,
                            bounds: Option<&Stats>| {
            if !std::mem::take(&mut first) {
                s.push(',');
            }
            write!(
                s,
                r#"{{"bufferView":{view},"componentType":{component},"count":{count},"type":"{ty}""#
            )?;
            if let Some(b) = bounds {
                s.push_str(r#","min":"#);
                floats(s, &b.min)?;
                s.push_str(r#","max":"#);
                floats(s, &b.max)?;
            }
            s.push('}');
            view += 1;
            Ok::<(), fmt::Error>(())
        };
        for (m, st) in plan.streams.iter().zip(plan.stats) {
            let n = m.positions.len();
            accessor(s, n, "VEC3", FLOAT, Some(st))?;
            if !m.normals.is_empty() {
                accessor(s, n, "VEC3", FLOAT, None)?;
            }
            if !m.uvs.is_empty() {
                accessor(s, n, "VEC2", FLOAT, None)?;
            }
            accessor(s, m.triangles.len() * 3, "SCALAR", UNSIGNED_INT, None)?;
        }
        s.push(']');

        s.push_str(r#","bufferViews":["#);
        let mut first = true;
        let mut view = |s: &mut String, offset: usize, len: usize, target: u32| {
            if !std::mem::take(&mut first) {
                s.push(',');
            }
            write!(
                s,
                r#"{{"buffer":0,"byteOffset":{offset},"byteLength":{len},"target":{target}}}"#
            )
        };
        for (m, l) in plan.streams.iter().zip(plan.layouts) {
            let n = m.positions.len();
            view(s, l.positions, n * 12, ARRAY_BUFFER)?;
            if let Some(o) = l.normals {
                view(s, o, n * 12, ARRAY_BUFFER)?;
            }
            if let Some(o) = l.uvs {
                view(s, o, n * 8, ARRAY_BUFFER)?;
            }
            view(s, l.indices, m.triangles.len() * 12, ELEMENT_ARRAY_BUFFER)?;
        }
        write!(s, r#"],"buffers":[{{"byteLength":{}}}]"#, plan.bin_len)?;
    }
    s.push('}');
    Ok(())
}

const IDENTITY: [f32; 16] = [
    1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 0.0, 1.0,
];

fn unit(v: f32) -> f32 {
    if v.is_finite() {
        v.clamp(0.0, 1.0)
    } else {
        0.0
    }
}

fn comma(s: &mut String, i: usize) {
    if i > 0 {
        s.push(',');
    }
}

fn list(s: &mut String, v: &[u32]) -> fmt::Result {
    s.push('[');
    for (i, x) in v.iter().enumerate() {
        comma(s, i);
        write!(s, "{x}")?;
    }
    s.push(']');
    Ok(())
}

/// Finite floats only (callers check), as the shortest text that parses
/// back to the same value; JSON allows the exponent form it may use.
fn floats(s: &mut String, v: &[f32]) -> fmt::Result {
    let mut buf = zmij::Buffer::new();
    s.push('[');
    for (i, x) in v.iter().enumerate() {
        comma(s, i);
        let t = buf.format_finite(*x);
        s.push_str(t.strip_suffix(".0").unwrap_or(t));
    }
    s.push(']');
    Ok(())
}

fn string(s: &mut String, v: &str) {
    s.push('"');
    for c in v.chars() {
        match c {
            '"' => s.push_str("\\\""),
            '\\' => s.push_str("\\\\"),
            '\n' => s.push_str("\\n"),
            '\r' => s.push_str("\\r"),
            '\t' => s.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(s, "\\u{:04x}", c as u32);
            }
            c => s.push(c),
        }
    }
    s.push('"');
}

#[cfg(test)]
mod tests {
    use super::*;

    type Quad = ([[f32; 3]; 4], [[f32; 3]; 4], [[f32; 2]; 4], [[u32; 3]; 2]);

    fn quad() -> Quad {
        (
            [
                [-1.0, -1.0, 0.0],
                [1.0, -1.0, 0.0],
                [1.0, 1.0, 0.0],
                [-1.0, 1.0, 0.5],
            ],
            [[0.0, 0.0, 1.0]; 4],
            [[0.0, 1.0], [1.0, 1.0], [1.0, 0.0], [0.0, 0.0]],
            [[0, 1, 2], [0, 2, 3]],
        )
    }

    #[test]
    fn header_and_chunks_are_aligned() {
        let (p, n, uv, t) = quad();
        let doc = Document {
            meshes: vec![MeshStreams {
                name: "q\"uad",
                positions: &p,
                normals: &n,
                uvs: &uv,
                triangles: &t,
                material: None,
            }],
            nodes: vec![Node {
                mesh: Some(0),
                ..Node::default()
            }],
            roots: vec![0],
            ..Document::default()
        };
        let b = write(&doc).unwrap();
        assert_eq!(&b[0..4], b"glTF");
        assert_eq!(
            u32::from_le_bytes(b[8..12].try_into().unwrap()) as usize,
            b.len()
        );
        let json_len = u32::from_le_bytes(b[12..16].try_into().unwrap()) as usize;
        assert_eq!(json_len % 4, 0);
        let json: serde_json::Value = serde_json::from_slice(&b[20..20 + json_len]).unwrap();
        assert_eq!(json["meshes"][0]["name"], "q\"uad");
        assert_eq!(json["accessors"][0]["max"][2], 0.5);
        let bin_len = u32::from_le_bytes(b[20 + json_len..24 + json_len].try_into().unwrap());
        assert_eq!(bin_len, 4 * 12 + 4 * 12 + 4 * 8 + 2 * 12);
        assert_eq!(b.len(), 28 + json_len + bin_len as usize);
    }

    #[test]
    fn rejects_bad_input() {
        let (p, n, _, t) = quad();
        let one = |m: MeshStreams<'_>| {
            write(&Document {
                meshes: vec![m],
                ..Document::default()
            })
        };
        let ok = MeshStreams {
            positions: &p,
            triangles: &t,
            ..MeshStreams::default()
        };
        assert!(one(ok).is_ok());
        assert!(matches!(
            one(MeshStreams {
                normals: &n[..3],
                ..ok
            }),
            Err(GlbError::StreamLength {
                stream: "normals",
                ..
            })
        ));
        assert!(matches!(
            one(MeshStreams {
                triangles: &[[0, 1, 4]],
                ..ok
            }),
            Err(GlbError::IndexOutOfRange { index: 4, .. })
        ));
        assert!(matches!(
            one(MeshStreams {
                positions: &[[f32::NAN, 0.0, 0.0]; 4],
                ..ok
            }),
            Err(GlbError::NonFinite { .. })
        ));
        assert!(matches!(
            one(MeshStreams {
                material: Some(2),
                ..ok
            }),
            Err(GlbError::BadReference {
                what: "material",
                ..
            })
        ));
        assert!(matches!(
            one(MeshStreams {
                triangles: &[],
                ..ok
            }),
            Err(GlbError::EmptyMesh { mesh: 0 })
        ));
    }

    #[test]
    fn meshes_borrowing_the_same_streams_share_accessors() {
        let (p, n, uv, t) = quad();
        let m = MeshStreams {
            name: "a",
            positions: &p,
            normals: &n,
            uvs: &uv,
            triangles: &t,
            material: Some(0),
        };
        let copy = p;
        let doc = Document {
            meshes: vec![
                m,
                MeshStreams {
                    name: "b",
                    material: Some(1),
                    ..m
                },
                MeshStreams {
                    name: "c",
                    positions: &copy,
                    ..m
                },
            ],
            materials: vec![Material::default(); 2],
            ..Document::default()
        };
        let b = write(&doc).unwrap();
        let json_len = u32::from_le_bytes(b[12..16].try_into().unwrap()) as usize;
        let json: serde_json::Value = serde_json::from_slice(&b[20..20 + json_len]).unwrap();
        let attr = |i: usize| json["meshes"][i]["primitives"][0]["attributes"]["POSITION"].clone();
        assert_eq!(attr(0), attr(1));
        assert_ne!(
            attr(0),
            attr(2),
            "equal values in another slice are not shared"
        );
        assert_eq!(json["meshes"][1]["primitives"][0]["material"], 1);
        assert_eq!(json["accessors"].as_array().unwrap().len(), 8);
    }

    #[test]
    fn empty_document_is_valid_json() {
        let b = write(&Document::default()).unwrap();
        let json_len = u32::from_le_bytes(b[12..16].try_into().unwrap()) as usize;
        assert_eq!(b.len(), 20 + json_len, "no BIN chunk without data");
        let json: serde_json::Value = serde_json::from_slice(&b[20..]).unwrap();
        assert_eq!(json["asset"]["version"], "2.0");
    }

    #[test]
    fn bounds_and_non_finite_positions_in_every_lane() {
        // Seven vertices: one full group of four and a remainder of three.
        let base: Vec<[f32; 3]> = (0..7)
            .map(|i| [i as f32, -(i as f32), (i * i) as f32 * 0.5])
            .collect();
        let tris = [[0, 1, 2], [3, 4, 5], [4, 5, 6]];
        let glb = write(&Document {
            meshes: vec![MeshStreams {
                positions: &base,
                triangles: &tris,
                ..MeshStreams::default()
            }],
            ..Document::default()
        })
        .unwrap();
        let json_len = u32::from_le_bytes(glb[12..16].try_into().unwrap()) as usize;
        let json = std::str::from_utf8(&glb[20..20 + json_len]).unwrap();
        assert!(json.contains(r#""min":[0,-6,0],"max":[6,-0,18]"#), "{json}");

        for bad in [f32::NAN, f32::INFINITY, f32::NEG_INFINITY] {
            for i in 0..base.len() {
                for k in 0..3 {
                    let mut p = base.clone();
                    p[i][k] = bad;
                    let r = write(&Document {
                        meshes: vec![MeshStreams {
                            positions: &p,
                            triangles: &tris,
                            ..MeshStreams::default()
                        }],
                        ..Document::default()
                    });
                    assert!(
                        matches!(r, Err(GlbError::NonFinite { .. })),
                        "{bad} at vertex {i} component {k}"
                    );
                }
            }
        }
    }

    #[test]
    fn same_bytes_on_any_thread_count() {
        let n = 200_000usize;
        let positions: Vec<[f32; 3]> = (0..n)
            .map(|i| [i as f32 * 0.001, (i % 7) as f32, -(i as f32).sqrt()])
            .collect();
        let normals = vec![[0.0, 1.0, 0.0]; n];
        let triangles: Vec<[u32; 3]> = (0..n as u32 - 2).map(|i| [i, i + 1, i + 2]).collect();
        let doc = Document {
            meshes: vec![
                MeshStreams {
                    positions: &positions,
                    normals: &normals,
                    triangles: &triangles,
                    ..MeshStreams::default()
                };
                3
            ],
            nodes: (0..3)
                .map(|i| Node {
                    mesh: Some(i),
                    ..Node::default()
                })
                .collect(),
            roots: vec![0, 1, 2],
            ..Document::default()
        };
        let one = write_with(&doc, WriteOptions { threads: 1 }).unwrap();
        for threads in [2, 3, 8] {
            assert!(one == write_with(&doc, WriteOptions { threads }).unwrap());
        }
    }
}
