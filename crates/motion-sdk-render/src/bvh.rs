#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Bounding volume hierarchy for the path tracer and the compute raycaster.
//!
//! Built with parallel PLOC clustering (`motion-sdk-accel`) and flattened in
//! depth-first order with escape links, so the WGSL traversal needs no
//! per-thread stack (see [`motion_sdk_accel::FlatBvh`]).

use glam::Vec3;
pub use motion_sdk_accel::{FlatBvh, FlatNode as BvhNode, FlatTri, Hit, Quality, Ray};

/// A triangle primitive for BVH construction.
#[derive(Debug, Clone, Copy)]
pub struct Triangle {
    pub v0: Vec3,
    pub v1: Vec3,
    pub v2: Vec3,
    pub material_index: u32,
    pub prim_index: u32,
}

/// Build a stackless BVH over `tris`. Returns its nodes and the triangles
/// in leaf order (the order the nodes index). Non-finite triangles are left
/// out.
pub fn build_bvh(tris: Vec<Triangle>) -> (Vec<BvhNode>, Vec<Triangle>) {
    let corners: Vec<[Vec3; 3]> = tris.iter().map(|t| [t.v0, t.v1, t.v2]).collect();
    let flat = FlatBvh::build(&corners, Quality::Balanced);
    let ordered = flat.leaf_order().map(|i| tris[i as usize]).collect();
    (flat.nodes, ordered)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tri(x: f32, i: u32) -> Triangle {
        Triangle {
            v0: Vec3::new(x, 0.0, 0.0),
            v1: Vec3::new(x + 1.0, 0.0, 0.0),
            v2: Vec3::new(x, 1.0, 0.0),
            material_index: i % 3,
            prim_index: i,
        }
    }

    #[test]
    fn leaf_order_carries_triangle_data() {
        let tris: Vec<Triangle> = (0..200).map(|i| tri(i as f32 * 2.0, i)).collect();
        let (nodes, ordered) = build_bvh(tris.clone());
        assert!(nodes.len() > 1);
        assert_eq!(ordered.len(), tris.len());
        let mut covered = 0;
        for n in nodes.iter().filter(|n| n.count > 0) {
            for t in &ordered[n.link as usize..(n.link + n.count) as usize] {
                assert!(t.v0.x >= n.min[0] && t.v1.x <= n.max[0]);
                assert_eq!(t.material_index, t.prim_index % 3);
                covered += 1;
            }
        }
        assert_eq!(covered, tris.len());
    }

    #[test]
    fn empty_scene_builds_nothing() {
        let (nodes, ordered) = build_bvh(Vec::new());
        assert!(nodes.is_empty() && ordered.is_empty());
    }
}
