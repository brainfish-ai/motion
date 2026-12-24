use glam::{Vec3, Vec3A};
use obvhs::bvh2::{leaf_collapser::collapse, reinsertion::ReinsertionOptimizer, Bvh2};
use obvhs::cwbvh::{bvh2_to_cwbvh::bvh2_to_cwbvh, CwBvh};
use obvhs::{ploc::PlocBuilder, splits::split_aabbs_preset, triangle::Triangle, BvhBuildParams};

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
    let params = quality.params();
    let mut bvh = ploc(tris, &params);
    collapse(
        &mut bvh,
        params.max_prims_per_leaf.clamp(1, 255),
        params.collapse_traversal_cost,
    );
    let ratio =
        params.reinsertion_batch_ratio * params.post_collapse_reinsertion_batch_ratio_multiplier;
    ReinsertionOptimizer::default().run(&mut bvh, ratio, None);
    #[cfg(debug_assertions)]
    bvh.validate(tris, false, params.pre_split);
    bvh
}

/// PLOC BVH2 over `tris` collapsed into the compressed 8-wide layout.
pub(crate) fn cwbvh(tris: &[Triangle], quality: Quality) -> CwBvh {
    let params = quality.params();
    let max_prims = params.max_prims_per_leaf.clamp(1, 3);
    let wide = bvh2_to_cwbvh(&ploc(tris, &params), max_prims, true, false);
    #[cfg(debug_assertions)]
    wide.validate(tris, false);
    wide
}

// The same steps as the upstream `build_*_from_tris` helpers, which also time
// the build with `Instant::now()`: that panics on wasm32-unknown-unknown.
fn ploc(tris: &[Triangle], params: &BvhBuildParams) -> Bvh2 {
    let mut indices = (0..tris.len() as u32).collect::<Vec<_>>();
    let (dist, precision, depth) = (
        params.ploc_search_distance,
        params.sort_precision,
        params.search_depth_threshold,
    );
    let mut bvh = if params.pre_split {
        let mut aabbs: Vec<_> = tris.iter().map(|t| t.aabb()).collect();
        let largest = aabbs.iter().map(|a| a.half_area()).fold(0.0, f32::max);
        let avg = aabbs.iter().map(|a| a.half_area()).sum::<f32>() / tris.len() as f32;
        split_aabbs_preset(&mut aabbs, &mut indices, tris, avg, largest);
        PlocBuilder::with_capacity(aabbs.len()).build(dist, &aabbs, indices, precision, depth)
    } else {
        PlocBuilder::with_capacity(tris.len()).build(dist, tris, indices, precision, depth)
    };
    bvh.uses_spatial_splits = params.pre_split;
    ReinsertionOptimizer::default().run(&mut bvh, params.reinsertion_batch_ratio, None);
    bvh
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::synth;

    #[test]
    fn trees_match_the_upstream_helpers() {
        let (tris, _) = prepare(&synth::scene(4000, 11));
        for quality in [Quality::Fast, Quality::Balanced, Quality::High] {
            let mut t = std::time::Duration::ZERO;
            let params = quality.params();
            let want = obvhs::bvh2::builder::build_bvh2_from_tris(&tris, params, &mut t);
            let got = bvh2(&tris, quality);
            assert_eq!(got.primitive_indices, want.primitive_indices, "{quality:?}");
            let bytes = |b: &Bvh2| bytemuck::cast_slice::<_, u8>(&b.nodes).to_vec();
            assert_eq!(bytes(&got), bytes(&want), "{quality:?}");
            let want = obvhs::cwbvh::builder::build_cwbvh_from_tris(&tris, params, &mut t);
            assert!(cwbvh(&tris, quality) == want, "{quality:?}");
        }
    }
}
