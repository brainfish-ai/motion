use glam::{Vec3, Vec3A};
use obvhs::{bvh2::Bvh2, triangle::Triangle, BvhBuildParams};

/// Build effort. Every level sorts primitives along a Morton curve and
/// clusters them with PLOC; higher levels search more neighbours and
/// reinsert more nodes for a tighter tree.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum Quality {
    /// Shortest build: a small PLOC search radius and light reinsertion.
    Fast,
    /// The default: a wider search and more reinsertion.
    #[default]
    Balanced,
    /// Also splits large triangles into several boxes before clustering, so
    /// a triangle can sit in more than one leaf.
    High,
}

impl Quality {
    pub(crate) fn params(self) -> BvhBuildParams {
        match self {
            Quality::Fast => BvhBuildParams::fast_build(),
            Quality::Balanced => BvhBuildParams::medium_build(),
            Quality::High => BvhBuildParams::slow_build(),
        }
    }
}

/// Finite triangles in builder form with their input indices; non-finite
/// ones are dropped so they can never poison the Morton sort.
pub(crate) fn prepare(tris: &[[Vec3; 3]]) -> (Vec<Triangle>, Vec<u32>) {
    let finite = |t: &[Vec3; 3]| t.iter().all(|v| v.is_finite());
    let to_tri = |t: &[Vec3; 3]| Triangle {
        v0: Vec3A::from(t[0]),
        v1: Vec3A::from(t[1]),
        v2: Vec3A::from(t[2]),
    };
    if tris.iter().all(finite) {
        #[cfg(not(target_arch = "wasm32"))]
        let built: Vec<Triangle> = {
            use rayon::prelude::*;
            tris.par_iter().map(to_tri).collect()
        };
        #[cfg(target_arch = "wasm32")]
        let built: Vec<Triangle> = tris.iter().map(to_tri).collect();
        return (built, (0..tris.len() as u32).collect());
    }
    tris.iter()
        .enumerate()
        .filter(|(_, t)| finite(t))
        .map(|(i, t)| (to_tri(t), i as u32))
        .unzip()
}

/// PLOC BVH2 over `tris`, collapsed to multi-triangle leaves.
pub(crate) fn bvh2(tris: &[Triangle], quality: Quality) -> Bvh2 {
    let mut core = std::time::Duration::ZERO;
    obvhs::bvh2::builder::build_bvh2_from_tris(tris, quality.params(), &mut core)
}
