//! The previous path-tracer BVH, kept only to benchmark against: a
//! recursive binned-SAH builder (boxed nodes, one thread, median
//! partition) flattened into 48-byte nodes with float-encoded indices, and
//! a CPU copy of the WGSL traversal that reads it with a fixed 32-entry
//! stack. Triangle tests use the same routine as the rest of the crate so
//! only the tree and the traversal differ.

use bytemuck::{Pod, Zeroable};
use glam::{Vec3, Vec3A};

use crate::ray::{hit_triangle, Hit, Ray};

#[derive(Debug, Clone, Copy)]
pub struct Aabb {
    pub min: Vec3,
    pub max: Vec3,
}

impl Aabb {
    pub fn empty() -> Self {
        Self {
            min: Vec3::splat(f32::INFINITY),
            max: Vec3::splat(f32::NEG_INFINITY),
        }
    }

    pub fn from_triangle(v0: Vec3, v1: Vec3, v2: Vec3) -> Self {
        Self {
            min: v0.min(v1).min(v2),
            max: v0.max(v1).max(v2),
        }
    }

    pub fn union(&self, other: &Self) -> Self {
        Self {
            min: self.min.min(other.min),
            max: self.max.max(other.max),
        }
    }

    pub fn surface_area(&self) -> f32 {
        let d = self.max - self.min;
        2.0 * (d.x * d.y + d.y * d.z + d.z * d.x)
    }
}

#[derive(Debug, Clone, Copy)]
pub struct Triangle {
    pub v0: Vec3,
    pub v1: Vec3,
    pub v2: Vec3,
    pub material_index: u32,
    pub prim_index: u32,
}

impl Triangle {
    pub fn aabb(&self) -> Aabb {
        Aabb::from_triangle(self.v0, self.v1, self.v2)
    }

    pub fn centroid(&self) -> Vec3 {
        (self.v0 + self.v1 + self.v2) / 3.0
    }
}

/// 48-byte node: leaf flag in `min_w.w`, right child or triangle count in
/// `max_w.w`, first triangle in `data.x`, all as `f32`.
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct BvhNode {
    pub min_w: [f32; 4],
    pub max_w: [f32; 4],
    pub data: [f32; 4],
}

struct BuildNode {
    bounds: Aabb,
    first_prim: usize,
    prim_count: usize,
    left: Option<Box<BuildNode>>,
    right: Option<Box<BuildNode>>,
}

impl BuildNode {
    fn leaf(bounds: Aabb, first_prim: usize, prim_count: usize) -> Self {
        Self {
            bounds,
            first_prim,
            prim_count,
            left: None,
            right: None,
        }
    }

    fn inner(bounds: Aabb, left: BuildNode, right: BuildNode) -> Self {
        Self {
            bounds,
            first_prim: 0,
            prim_count: 0,
            left: Some(Box::new(left)),
            right: Some(Box::new(right)),
        }
    }

    fn is_leaf(&self) -> bool {
        self.left.is_none()
    }
}

/// The previous tree: flattened nodes and triangles in leaf order.
pub struct Baseline {
    pub nodes: Vec<BvhNode>,
    pub tris: Vec<Triangle>,
}

impl Baseline {
    pub fn build(tris: &[[Vec3; 3]]) -> Self {
        let tris = tris
            .iter()
            .enumerate()
            .map(|(i, t)| Triangle {
                v0: t[0],
                v1: t[1],
                v2: t[2],
                material_index: 0,
                prim_index: i as u32,
            })
            .collect();
        let (nodes, tris) = build_bvh(tris);
        Self { nodes, tris }
    }

    pub fn tree_bytes(&self) -> usize {
        std::mem::size_of_val(self.nodes.as_slice())
    }

    pub fn triangle_bytes(&self) -> usize {
        std::mem::size_of_val(self.tris.as_slice())
    }

    /// Longest root-to-leaf path, in nodes.
    pub fn depth(&self) -> usize {
        let mut deepest = 0;
        let mut stack = vec![(0usize, 1usize)];
        while let Some((i, d)) = stack.pop() {
            let Some(n) = self.nodes.get(i) else { continue };
            deepest = deepest.max(d);
            if n.min_w[3] < 0.5 {
                stack.push((i + 1, d + 1));
                stack.push((n.max_w[3] as usize, d + 1));
            }
        }
        deepest
    }

    /// Surface-area-heuristic cost of the tree (node and triangle tests per
    /// ray, both weighted 1, for rays that hit the root box).
    pub fn sah_cost(&self) -> f64 {
        let area = |n: &BvhNode| {
            let d = Vec3::from_slice(&n.max_w[..3]) - Vec3::from_slice(&n.min_w[..3]);
            f64::from(d.x * d.y + d.y * d.z + d.z * d.x)
        };
        let Some(root) = self.nodes.first() else {
            return 0.0;
        };
        let root = area(root).max(f64::MIN_POSITIVE);
        self.nodes
            .iter()
            .map(|n| {
                let tests = if n.min_w[3] > 0.5 {
                    f64::from(n.max_w[3])
                } else {
                    1.0
                };
                area(n) / root * tests
            })
            .sum()
    }

    /// Nodes the old traversal reads to find the closest hit of `ray`.
    pub fn nodes_visited(&self, ray: &Ray) -> usize {
        self.walk(ray, |_, _, _, _| false).1
    }

    /// Closest hit the way the old shader finds it, and whether its 32-entry
    /// stack overflowed (dropping subtrees, so the hit may be wrong).
    pub fn closest(&self, ray: &Ray) -> (Hit, bool) {
        let mut best = Hit::MISS;
        let (overflow, _) = self.walk(ray, |t, dist, u, v| {
            best = Hit {
                t: dist,
                prim: t.prim_index,
                u,
                v,
            };
            false
        });
        (best, overflow)
    }

    /// Occlusion with the same traversal, stopping at the first hit.
    pub fn occluded(&self, ray: &Ray) -> bool {
        let mut hit = false;
        self.walk(ray, |_, _, _, _| {
            hit = true;
            true
        });
        hit
    }

    /// Whether the stack overflowed, and how many nodes were read.
    fn walk(
        &self,
        ray: &Ray,
        mut on_hit: impl FnMut(&Triangle, f32, f32, f32) -> bool,
    ) -> (bool, usize) {
        const STACK: usize = 32;
        if self.nodes.is_empty() {
            return (false, 0);
        }
        let mut visited = 0;
        let o = Vec3A::from(ray.origin);
        let d = Vec3A::from(ray.dir);
        let inv = Vec3A::ONE / d;
        let mut tmax = ray.tmax;
        let mut overflow = false;
        let mut stack = [0u32; STACK];
        let mut ptr: i32 = 0;
        while ptr >= 0 {
            // Out-of-range reads of a WGSL function array clamp to its bounds.
            let idx = stack[(ptr as usize).min(STACK - 1)];
            ptr -= 1;
            let Some(node) = self.nodes.get(idx as usize) else {
                continue;
            };
            visited += 1;
            let t0 = (Vec3A::from_slice(&node.min_w[..3]) - o) * inv;
            let t1 = (Vec3A::from_slice(&node.max_w[..3]) - o) * inv;
            let near = t0.min(t1).max_element();
            let far = t0.max(t1).min_element();
            if !(near <= far && far > 0.0) {
                continue;
            }
            if node.min_w[3] > 0.5 {
                let first = node.data[0] as usize;
                let count = node.max_w[3] as usize;
                for t in self.tris.iter().skip(first).take(count) {
                    let v0 = Vec3A::from(t.v0);
                    let hit = hit_triangle(
                        o,
                        d,
                        v0,
                        Vec3A::from(t.v1) - v0,
                        Vec3A::from(t.v2) - v0,
                        ray.tmin,
                        tmax,
                    );
                    if let Some((dist, u, v)) = hit {
                        tmax = dist;
                        if on_hit(t, dist, u, v) {
                            return (overflow, visited);
                        }
                    }
                }
            } else {
                for child in [idx + 1, node.max_w[3] as u32] {
                    ptr += 1;
                    if (ptr as usize) < STACK {
                        stack[ptr as usize] = child;
                    } else {
                        overflow = true;
                    }
                }
            }
        }
        (overflow, visited)
    }
}

/// Build a BVH from triangles using SAH. Returns flattened node list and
/// reordered primitives.
pub fn build_bvh(mut tris: Vec<Triangle>) -> (Vec<BvhNode>, Vec<Triangle>) {
    if tris.is_empty() {
        return (Vec::new(), tris);
    }
    let len = tris.len();
    let root = build_recursive(&mut tris, 0, len);
    let mut flat = Vec::new();
    flatten(&root, &mut flat);
    (flat, tris)
}

fn build_recursive(tris: &mut [Triangle], start: usize, end: usize) -> BuildNode {
    let count = end - start;
    if count == 0 {
        return BuildNode::leaf(Aabb::empty(), start, 0);
    }
    let bounds = tris[start..end]
        .iter()
        .fold(Aabb::empty(), |acc, t| acc.union(&t.aabb()));
    if count <= 4 {
        return BuildNode::leaf(bounds, start, count);
    }
    let (axis, split) = find_best_split(tris, start, end, &bounds);
    if split == start || split == end {
        return BuildNode::leaf(bounds, start, count);
    }
    partition_by_axis(tris, start, end, axis, split);
    let left = build_recursive(tris, start, split);
    let right = build_recursive(tris, split, end);
    BuildNode::inner(bounds, left, right)
}

fn find_best_split(tris: &[Triangle], start: usize, end: usize, bounds: &Aabb) -> (usize, usize) {
    const BINS: usize = 16;
    let mut best_cost = f32::INFINITY;
    let mut best_axis = 0;
    let mut best_split = start;
    for axis in 0..3 {
        let extent = bounds.max[axis] - bounds.min[axis];
        if extent < 1e-6 {
            continue;
        }
        let mut bin_bounds = [Aabb::empty(); BINS];
        let mut bin_counts = [0u32; BINS];
        for tri in &tris[start..end] {
            let c = tri.centroid()[axis];
            let b = ((c - bounds.min[axis]) / extent * BINS as f32)
                .floor()
                .clamp(0.0, (BINS - 1) as f32) as usize;
            bin_bounds[b] = bin_bounds[b].union(&tri.aabb());
            bin_counts[b] += 1;
        }
        for split_bin in 1..BINS {
            let (mut left_b, mut left_c) = (Aabb::empty(), 0u32);
            let (mut right_b, mut right_c) = (Aabb::empty(), 0u32);
            for i in 0..split_bin {
                left_b = left_b.union(&bin_bounds[i]);
                left_c += bin_counts[i];
            }
            for i in split_bin..BINS {
                right_b = right_b.union(&bin_bounds[i]);
                right_c += bin_counts[i];
            }
            if left_c == 0 || right_c == 0 {
                continue;
            }
            let cost = (left_c as f32 * left_b.surface_area()
                + right_c as f32 * right_b.surface_area())
                / bounds.surface_area();
            if cost < best_cost {
                best_cost = cost;
                best_axis = axis;
                let threshold = bounds.min[axis] + extent * (split_bin as f32 / BINS as f32);
                let mut count_below = 0;
                for tri in &tris[start..end] {
                    if tri.centroid()[axis] < threshold {
                        count_below += 1;
                    }
                }
                best_split = (start + count_below).clamp(start + 1, end - 1);
            }
        }
    }
    (best_axis, best_split)
}

fn partition_by_axis(tris: &mut [Triangle], start: usize, end: usize, axis: usize, _split: usize) {
    if start >= end {
        return;
    }
    let len = end - start;
    if len <= 1 {
        return;
    }
    let pivot_idx = start + len / 2;
    let pivot_centroid = tris[pivot_idx].centroid()[axis];
    let mut left = start;
    let mut right = end - 1;
    while left <= right {
        while left < end && tris[left].centroid()[axis] < pivot_centroid {
            left += 1;
        }
        while right > start && tris[right].centroid()[axis] >= pivot_centroid {
            if right == start {
                break;
            }
            right -= 1;
        }
        if left < right {
            tris.swap(left, right);
            left += 1;
            if right > start {
                right -= 1;
            }
        } else {
            break;
        }
    }
}

fn flatten(node: &BuildNode, out: &mut Vec<BvhNode>) -> usize {
    let my_offset = out.len();
    if node.is_leaf() {
        out.push(BvhNode {
            min_w: [node.bounds.min.x, node.bounds.min.y, node.bounds.min.z, 1.0],
            max_w: [
                node.bounds.max.x,
                node.bounds.max.y,
                node.bounds.max.z,
                node.prim_count as f32,
            ],
            data: [node.first_prim as f32, 0.0, 0.0, 0.0],
        });
    } else {
        out.push(BvhNode {
            min_w: [node.bounds.min.x, node.bounds.min.y, node.bounds.min.z, 0.0],
            max_w: [node.bounds.max.x, node.bounds.max.y, node.bounds.max.z, 0.0],
            data: [0.0, 0.0, 0.0, 0.0],
        });
        let left = node.left.as_ref().unwrap();
        let right = node.right.as_ref().unwrap();
        flatten(left, out);
        let right_offset = flatten(right, out);
        out[my_offset].max_w[3] = right_offset as f32;
    }
    my_offset
}
