//! Spatial acceleration for batch ray queries over triangle meshes.
//!
//! - [`Bvh`]: a compressed 8-wide BVH (80-byte nodes) collapsed from a
//!   parallel PLOC binary BVH, for CPU closest-hit, occlusion and downward
//!   support queries. Batches run on every core on native.
//! - [`FlatBvh`]: the same PLOC tree flattened in depth-first order with an
//!   escape link per inner node (32-byte nodes). Traversal needs no stack:
//!   a hit descends to the next node, a miss jumps to the escape link. It is
//!   the layout the WGSL compute traversal reads, and its CPU traversal is
//!   the reference that GPU results are checked against.
//!
//! Builds and batches use rayon on native targets and stay sequential on
//! wasm32, so browser builds carry no thread pool.

mod build;
mod flat;
mod ray;
pub mod synth;
mod wide;

#[cfg(feature = "baseline")]
pub mod baseline;

pub use build::Quality;
pub use flat::{FlatBvh, FlatNode, FlatTri};
pub use ray::{Hit, Ray};
pub use wide::Bvh;

/// Whether batch queries and builds run on more than one core in this build.
pub const PARALLEL: bool = cfg!(not(target_arch = "wasm32"));

/// Run `f` over `items` and `out` in matching chunks, on every core when
/// [`PARALLEL`].
fn for_each_chunk<I: Sync, O: Send>(items: &[I], out: &mut [O], f: impl Fn(&I, &mut O) + Sync) {
    assert_eq!(items.len(), out.len(), "one output per input");
    #[cfg(not(target_arch = "wasm32"))]
    {
        use rayon::prelude::*;
        const CHUNK: usize = 256;
        out.par_chunks_mut(CHUNK)
            .zip(items.par_chunks(CHUNK))
            .for_each(|(o, i)| {
                for (i, o) in i.iter().zip(o) {
                    f(i, o);
                }
            });
    }
    #[cfg(target_arch = "wasm32")]
    for (i, o) in items.iter().zip(out) {
        f(i, o);
    }
}

fn for_each_seq<I, O>(items: &[I], out: &mut [O], f: impl Fn(&I, &mut O)) {
    assert_eq!(items.len(), out.len(), "one output per input");
    for (i, o) in items.iter().zip(out) {
        f(i, o);
    }
}
