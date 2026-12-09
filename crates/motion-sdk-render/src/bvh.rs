#![cfg(all(not(target_arch = "wasm32"), feature = "path-trace"))]

//! Bounding Volume Hierarchy for ray-scene intersection acceleration.
//!
//! A binary BVH built with surface area heuristic (SAH) partitioning over
//! triangle primitives. Each node stores an axis-aligned bounding box; leaves
//! hold triangle ranges and inner nodes partition the space.

use bytemuck::{Pod, Zeroable};
use glam::{Vec3, Vec4};

/// AABB for BVH nodes.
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
        let min = v0.min(v1).min(v2);
        let max = v0.max(v1).max(v2);
        Self { min, max }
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

    pub fn centroid(&self) -> Vec3 {
        (self.min + self.max) * 0.5
    }
}

/// A triangle primitive for BVH construction.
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

/// BVH node for GPU upload (aligned, packed representation).
#[repr(C)]
#[derive(Debug, Clone, Copy, Pod, Zeroable)]
pub struct BvhNode {
    /// AABB min (xyz), leaf flag in w (0 = inner, 1 = leaf).
    pub min_w: [f32; 4],
    /// AABB max (xyz); for inner nodes, right child offset; for leaves, prim count.
    pub max_w: [f32; 4],
    /// For leaves: first_prim (x), unused (yzw). For inner: unused.
    pub data: [f32; 4],
}

/// BVH builder working representation.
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

        for i in start..end {
            let c = tris[i].centroid()[axis];
            let b = ((c - bounds.min[axis]) / extent * BINS as f32)
                .floor()
                .clamp(0.0, (BINS - 1) as f32) as usize;
            bin_bounds[b] = bin_bounds[b].union(&tris[i].aabb());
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
                for i in start..end {
                    if tris[i].centroid()[axis] < threshold {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_aabb_union() {
        let a = Aabb {
            min: Vec3::new(0.0, 0.0, 0.0),
            max: Vec3::new(1.0, 1.0, 1.0),
        };
        let b = Aabb {
            min: Vec3::new(0.5, 0.5, 0.5),
            max: Vec3::new(2.0, 2.0, 2.0),
        };
        let u = a.union(&b);
        assert_eq!(u.min, Vec3::new(0.0, 0.0, 0.0));
        assert_eq!(u.max, Vec3::new(2.0, 2.0, 2.0));
    }

    #[test]
    fn test_bvh_build() {
        let tris = vec![
            Triangle {
                v0: Vec3::new(0.0, 0.0, 0.0),
                v1: Vec3::new(1.0, 0.0, 0.0),
                v2: Vec3::new(0.0, 1.0, 0.0),
                material_index: 0,
                prim_index: 0,
            },
            Triangle {
                v0: Vec3::new(5.0, 0.0, 0.0),
                v1: Vec3::new(6.0, 0.0, 0.0),
                v2: Vec3::new(5.0, 1.0, 0.0),
                material_index: 0,
                prim_index: 1,
            },
        ];

        let (nodes, _reordered) = build_bvh(tris);
        assert!(!nodes.is_empty());
        assert!(nodes[0].min_w[3] == 0.0 || nodes[0].min_w[3] == 1.0);
    }
}
