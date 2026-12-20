use bytemuck::{Pod, Zeroable};
use glam::{Vec3, Vec3A};
use obvhs::bvh2::Bvh2;

use crate::build::{bvh2, prepare, Quality};
use crate::ray::{hit_triangle, hits_box, safe_inv, Hit, Ray};
use crate::{for_each_chunk, for_each_seq};

/// One node of a [`FlatBvh`], 32 bytes, the same layout as the WGSL `Node`.
///
/// - Inner node (`count == 0`): its first child is the next node; `link` is
///   the escape, the node right after its subtree in depth-first order
///   (`nodes.len()` ends the traversal).
/// - Leaf (`count > 0`): triangles `link .. link + count`; the traversal
///   always continues with the next node.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Pod, Zeroable)]
pub struct FlatNode {
    pub min: [f32; 3],
    pub link: u32,
    pub max: [f32; 3],
    pub count: u32,
}

/// A triangle in leaf order, 48 bytes, the same layout as the WGSL `Tri`:
/// `v0`, edges `e1 = v1 - v0`, `e2 = v2 - v0` and the input index `prim`.
#[repr(C)]
#[derive(Clone, Copy, Debug, Default, PartialEq, Pod, Zeroable)]
pub struct FlatTri {
    pub v0: [f32; 3],
    pub prim: u32,
    pub e1: [f32; 3],
    pub _pad0: u32,
    pub e2: [f32; 3],
    pub _pad1: u32,
}

/// Binary BVH flattened in depth-first order with escape links, so it is
/// traversed without a stack.
///
/// Each step reads one node: when the ray hits an inner node's box it
/// descends to the next node, otherwise it jumps to the node's escape link;
/// a leaf tests its triangles and moves on to the next node. GPU threads
/// then keep a single index instead of a per-thread stack, so deep trees
/// never overflow and register pressure stays flat (the rope traversal of
/// stackless LBVHs, Prokopenko and Lebrun-Grandié 2024).
#[derive(Clone, Debug, Default)]
pub struct FlatBvh {
    pub nodes: Vec<FlatNode>,
    pub tris: Vec<FlatTri>,
}

impl FlatBvh {
    /// PLOC-build over `tris` and flatten. Non-finite triangles are skipped;
    /// `FlatTri::prim` holds indices into `tris`.
    pub fn build(tris: &[[Vec3; 3]], quality: Quality) -> Self {
        let (prims, ids) = prepare(tris);
        if prims.is_empty() {
            return Self::default();
        }
        let tree = bvh2(&prims, quality);
        Self::from_bvh2(&tree, |i| {
            let t = &prims[i as usize];
            (t.v0, t.v1, t.v2, ids[i as usize])
        })
    }

    /// Flatten a PLOC tree. `prim(i)` returns the corners and reported index
    /// of the tree's primitive `i`.
    fn from_bvh2(tree: &Bvh2, prim: impl Fn(u32) -> (Vec3A, Vec3A, Vec3A, u32)) -> Self {
        let src = &tree.nodes;
        if src.is_empty() {
            return Self::default();
        }
        let is_leaf = |i: usize| src[i].prim_count > 0;
        let mut order = Vec::with_capacity(src.len());
        let mut stack = vec![0usize];
        while let Some(i) = stack.pop() {
            order.push(i);
            if !is_leaf(i) {
                let first = src[i].first_index as usize;
                stack.push(first + 1);
                stack.push(first);
            }
        }
        let mut size = vec![0u32; src.len()];
        for &i in order.iter().rev() {
            size[i] = 1;
            if !is_leaf(i) {
                let first = src[i].first_index as usize;
                size[i] += size[first] + size[first + 1];
            }
        }

        let mut nodes = Vec::with_capacity(order.len());
        let mut tris = Vec::with_capacity(tree.primitive_indices.len());
        for (at, &i) in order.iter().enumerate() {
            let n = &src[i];
            let (min, max) = (n.aabb.min.to_array(), n.aabb.max.to_array());
            if is_leaf(i) {
                let first = tris.len() as u32;
                let slots = n.first_index as usize..(n.first_index + n.prim_count) as usize;
                for &p in &tree.primitive_indices[slots] {
                    let (v0, v1, v2, id) = prim(p);
                    tris.push(FlatTri {
                        v0: v0.to_array(),
                        prim: id,
                        e1: (v1 - v0).to_array(),
                        _pad0: 0,
                        e2: (v2 - v0).to_array(),
                        _pad1: 0,
                    });
                }
                nodes.push(FlatNode {
                    min,
                    link: first,
                    max,
                    count: n.prim_count,
                });
            } else {
                nodes.push(FlatNode {
                    min,
                    link: at as u32 + size[i],
                    max,
                    count: 0,
                });
            }
        }
        Self { nodes, tris }
    }

    pub fn is_empty(&self) -> bool {
        self.nodes.is_empty()
    }

    /// Bytes of the nodes.
    pub fn tree_bytes(&self) -> usize {
        std::mem::size_of_val(self.nodes.as_slice())
    }

    /// Bytes of the triangles in leaf order.
    pub fn triangle_bytes(&self) -> usize {
        std::mem::size_of_val(self.tris.as_slice())
    }

    /// Input triangle index of each leaf slot, to reorder per-triangle data
    /// (normals, materials) into leaf order.
    pub fn leaf_order(&self) -> impl ExactSizeIterator<Item = u32> + '_ {
        self.tris.iter().map(|t| t.prim)
    }

    /// Longest root-to-leaf path, in nodes.
    pub fn depth(&self) -> usize {
        let mut deepest = 0;
        let mut ends: Vec<u32> = Vec::new();
        for (i, n) in self.nodes.iter().enumerate() {
            while ends.last().is_some_and(|&e| e as usize <= i) {
                ends.pop();
            }
            deepest = deepest.max(ends.len() + 1);
            if n.count == 0 {
                ends.push(n.link);
            }
        }
        deepest
    }

    /// Surface-area-heuristic cost of the tree (node and triangle tests per
    /// ray, both weighted 1, for rays that hit the root box).
    pub fn sah_cost(&self) -> f64 {
        let area = |n: &FlatNode| {
            let d = Vec3::from(n.max) - Vec3::from(n.min);
            f64::from(d.x * d.y + d.y * d.z + d.z * d.x)
        };
        let Some(root) = self.nodes.first() else {
            return 0.0;
        };
        let root = area(root).max(f64::MIN_POSITIVE);
        self.nodes
            .iter()
            .map(|n| area(n) / root * f64::from(n.count.max(1)))
            .sum()
    }

    /// Nodes the stackless traversal reads to find the closest hit of `ray`.
    pub fn nodes_visited(&self, ray: &Ray) -> usize {
        self.walk(ray, |_, _, _, _| false)
    }

    /// Stackless closest hit, step for step what the WGSL traversal does.
    pub fn closest(&self, ray: &Ray) -> Hit {
        let mut best = Hit::MISS;
        self.walk(ray, |t, dist, u, v| {
            best = Hit {
                t: dist,
                prim: t.prim,
                u,
                v,
            };
            false
        });
        best
    }

    /// Stackless occlusion test: stops at the first hit.
    pub fn occluded(&self, ray: &Ray) -> bool {
        let mut hit = false;
        self.walk(ray, |_, _, _, _| {
            hit = true;
            true
        });
        hit
    }

    /// Visit hits closer than the best so far; `on_hit` returns `true` to
    /// stop. Returns the number of nodes read.
    #[inline(always)]
    fn walk(&self, ray: &Ray, mut on_hit: impl FnMut(&FlatTri, f32, f32, f32) -> bool) -> usize {
        let o = Vec3A::from(ray.origin);
        let d = Vec3A::from(ray.dir);
        let inv = safe_inv(d);
        let mut tmax = ray.tmax;
        let end = self.nodes.len() as u32;
        let mut i = 0u32;
        let mut visited = 0;
        while i < end {
            visited += 1;
            let n = &self.nodes[i as usize];
            let inside = hits_box(n.min.into(), n.max.into(), o, inv, ray.tmin, tmax);
            if n.count == 0 {
                i = if inside { i + 1 } else { n.link };
                continue;
            }
            if inside {
                for t in &self.tris[n.link as usize..(n.link + n.count) as usize] {
                    let hit =
                        hit_triangle(o, d, t.v0.into(), t.e1.into(), t.e2.into(), ray.tmin, tmax);
                    if let Some((dist, u, v)) = hit {
                        tmax = dist;
                        if on_hit(t, dist, u, v) {
                            return visited;
                        }
                    }
                }
            }
            i += 1;
        }
        visited
    }

    /// [`FlatBvh::closest`] for every ray, on every core when available.
    pub fn closest_batch(&self, rays: &[Ray], out: &mut [Hit]) {
        for_each_chunk(rays, out, |r, o| *o = self.closest(r));
    }

    /// [`FlatBvh::closest`] for every ray on the calling thread.
    pub fn closest_batch_seq(&self, rays: &[Ray], out: &mut [Hit]) {
        for_each_seq(rays, out, |r, o| *o = self.closest(r));
    }

    /// [`FlatBvh::occluded`] for every ray, on every core when available.
    pub fn occluded_batch(&self, rays: &[Ray], out: &mut [bool]) {
        for_each_chunk(rays, out, |r, o| *o = self.occluded(r));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{synth, Bvh};

    #[test]
    fn stackless_matches_the_wide_tree() {
        let tris = synth::scene(4000, 11);
        let mut rays = synth::random_rays(&tris, 1500, 5);
        rays.extend(synth::camera_rays(&tris, 32, 32));
        for quality in [Quality::Fast, Quality::Balanced, Quality::High] {
            let flat = FlatBvh::build(&tris, quality);
            let wide = Bvh::build(&tris, quality);
            assert!(flat.depth() > 8);
            for ray in &rays {
                let (a, b) = (flat.closest(ray), wide.closest(ray));
                assert_eq!(a.is_hit(), b.is_hit(), "{quality:?} {ray:?}");
                assert_eq!(a.t, b.t, "{quality:?} {ray:?}");
                assert_eq!(flat.occluded(ray), b.is_hit());
            }
        }
    }

    #[test]
    fn links_are_a_valid_depth_first_layout() {
        let tris = synth::scene(2000, 1);
        let flat = FlatBvh::build(&tris, Quality::High);
        let n = flat.nodes.len() as u32;
        let mut leaf_tris = 0;
        for (i, node) in flat.nodes.iter().enumerate() {
            if node.count == 0 {
                assert!(
                    node.link > i as u32 + 2 && node.link <= n,
                    "node {i}: {node:?}"
                );
                assert!(node.link == n || flat.nodes[node.link as usize - 1].count > 0);
            } else {
                leaf_tris += node.count;
                assert!(node.link + node.count <= flat.tris.len() as u32);
            }
        }
        assert_eq!(leaf_tris as usize, flat.tris.len());
        // Pre-splits may repeat a triangle in several leaves, never lose one.
        let mut seen = vec![false; tris.len()];
        for p in flat.leaf_order() {
            seen[p as usize] = true;
        }
        assert!(seen.iter().all(|&s| s));
    }

    #[test]
    fn single_triangle_is_a_root_leaf() {
        let flat = FlatBvh::build(&[[Vec3::ZERO, Vec3::X, Vec3::Y]], Quality::Fast);
        assert_eq!(flat.nodes.len(), 1);
        assert_eq!(flat.nodes[0].count, 1);
        let hit = flat.closest(&Ray::new(Vec3::new(0.2, 0.2, 1.0), Vec3::NEG_Z));
        assert_eq!(hit.prim, 0);
    }
}
