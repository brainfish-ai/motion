//! Static triangle-mesh collider with a compact 32-byte flat AABB BVH
//! (8-bin SAH split) and zero-allocation iterative AABB queries.

use glam::{Mat3, Quat, Vec3};

const LEAF_MAX_TRIS: usize = 4;
const SAH_BINS: usize = 8;

/// 32-byte BVH node stored in DFS preorder:
/// - Leaf (`count > 0`): triangles `first .. first + count`.
/// - Internal (`count == 0`): left child is `idx + 1`, right child is `first`.
#[derive(Debug, Clone, Copy)]
pub(crate) struct BvhNode {
    pub min: Vec3,
    pub first: u32,
    pub max: Vec3,
    pub count: u32,
}

/// Static triangle mesh in a body's scaled local space with an acceleration BVH.
#[derive(Debug, Clone)]
pub(crate) struct TriMesh {
    pub vertices: Vec<Vec3>,
    pub triangles: Vec<[u32; 3]>,
    pub normals: Vec<Vec3>,
    pub bvh: Vec<BvhNode>,
    pub local_min: Vec3,
    pub local_max: Vec3,
}

impl TriMesh {
    pub(crate) fn new(vertices: Vec<Vec3>, raw_triangles: Vec<[u32; 3]>) -> Option<Self> {
        let mut tris = Vec::with_capacity(raw_triangles.len());
        let mut normals = Vec::with_capacity(raw_triangles.len());
        let mut tri_mins = Vec::with_capacity(raw_triangles.len());
        let mut tri_maxs = Vec::with_capacity(raw_triangles.len());
        let mut centroids = Vec::with_capacity(raw_triangles.len());

        let vlen = vertices.len() as u32;
        for tri in raw_triangles {
            if tri[0] >= vlen || tri[1] >= vlen || tri[2] >= vlen {
                continue;
            }
            let a = vertices[tri[0] as usize];
            let b = vertices[tri[1] as usize];
            let c = vertices[tri[2] as usize];
            if !(a.is_finite() && b.is_finite() && c.is_finite()) {
                continue;
            }
            let cross = (b - a).cross(c - a);
            let len2 = cross.length_squared();
            if len2 <= 1e-12 {
                continue;
            }
            tris.push(tri);
            normals.push(cross / len2.sqrt());
            tri_mins.push(a.min(b).min(c));
            tri_maxs.push(a.max(b).max(c));
            centroids.push((a + b + c) * (1.0 / 3.0));
        }
        if tris.is_empty() {
            return None;
        }

        let n = tris.len();
        let mut order: Vec<u32> = (0..n as u32).collect();
        let mut bvh = Vec::with_capacity(n.saturating_mul(2).min(n + 1024));
        build_node(&mut order, 0, n, &tri_mins, &tri_maxs, &centroids, &mut bvh);

        // Reorder triangles and normals into BVH leaf order for sequential scans.
        let ordered_tris: Vec<[u32; 3]> = order.iter().map(|&i| tris[i as usize]).collect();
        let ordered_normals: Vec<Vec3> = order.iter().map(|&i| normals[i as usize]).collect();
        let local_min = bvh[0].min;
        let local_max = bvh[0].max;

        Some(Self {
            vertices,
            triangles: ordered_tris,
            normals: ordered_normals,
            bvh,
            local_min,
            local_max,
        })
    }

    /// World AABB of this static mesh at `(pos, rot)`.
    #[inline]
    pub(crate) fn world_aabb(&self, pos: Vec3, rot: Quat) -> (Vec3, Vec3) {
        let local_center = (self.local_min + self.local_max) * 0.5;
        let local_half = (self.local_max - self.local_min) * 0.5;
        let m = Mat3::from_quat(rot);
        let c = pos + m * local_center;
        let e = Vec3::new(
            m.row(0).abs().dot(local_half),
            m.row(1).abs().dot(local_half),
            m.row(2).abs().dot(local_half),
        );
        (c - e, c + e)
    }

    /// Visit every triangle index whose leaf AABB overlaps `[qmin, qmax]` in
    /// local space, using `stack` without heap allocations.
    pub(crate) fn query_aabb(
        &self,
        qmin: Vec3,
        qmax: Vec3,
        stack: &mut Vec<u32>,
        mut visit: impl FnMut(usize),
    ) {
        if self.bvh.is_empty() {
            return;
        }
        let root = &self.bvh[0];
        if qmin.cmpgt(root.max).any() || root.min.cmpgt(qmax).any() {
            return;
        }
        stack.clear();
        stack.push(0);
        while let Some(idx) = stack.pop() {
            let node = &self.bvh[idx as usize];
            if node.count > 0 {
                let start = node.first as usize;
                let end = start + node.count as usize;
                for ti in start..end {
                    visit(ti);
                }
            } else {
                let left = idx + 1;
                let right = node.first;
                let rn = &self.bvh[right as usize];
                if !(qmin.cmpgt(rn.max).any() || rn.min.cmpgt(qmax).any()) {
                    stack.push(right);
                }
                let ln = &self.bvh[left as usize];
                if !(qmin.cmpgt(ln.max).any() || ln.min.cmpgt(qmax).any()) {
                    stack.push(left);
                }
            }
        }
    }
}

fn surface_area(lo: Vec3, hi: Vec3) -> f32 {
    let e = (hi - lo).max(Vec3::ZERO);
    e.x * e.y + e.y * e.z + e.z * e.x
}

fn build_node(
    order: &mut [u32],
    start: usize,
    end: usize,
    tri_mins: &[Vec3],
    tri_maxs: &[Vec3],
    centroids: &[Vec3],
    bvh: &mut Vec<BvhNode>,
) {
    let count = end - start;
    let mut bmin = Vec3::splat(f32::INFINITY);
    let mut bmax = Vec3::splat(f32::NEG_INFINITY);
    let mut cmin = Vec3::splat(f32::INFINITY);
    let mut cmax = Vec3::splat(f32::NEG_INFINITY);
    for &ti in &order[start..end] {
        let i = ti as usize;
        bmin = bmin.min(tri_mins[i]);
        bmax = bmax.max(tri_maxs[i]);
        cmin = cmin.min(centroids[i]);
        cmax = cmax.max(centroids[i]);
    }

    let node_idx = bvh.len();
    if count <= LEAF_MAX_TRIS {
        bvh.push(BvhNode {
            min: bmin,
            first: start as u32,
            max: bmax,
            count: count as u32,
        });
        return;
    }

    let cext = cmax - cmin;
    let axis = if cext.x >= cext.y && cext.x >= cext.z {
        0
    } else if cext.y >= cext.z {
        1
    } else {
        2
    };

    if cext[axis] <= 1e-6 {
        let mid = start + count / 2;
        bvh.push(BvhNode {
            min: bmin,
            first: 0,
            max: bmax,
            count: 0,
        });
        build_node(order, start, mid, tri_mins, tri_maxs, centroids, bvh);
        let right = bvh.len() as u32;
        bvh[node_idx].first = right;
        build_node(order, mid, end, tri_mins, tri_maxs, centroids, bvh);
        return;
    }

    // 8-bin SAH evaluation along `axis`.
    let mut bin_min = [Vec3::splat(f32::INFINITY); SAH_BINS];
    let mut bin_max = [Vec3::splat(f32::NEG_INFINITY); SAH_BINS];
    let mut bin_cnt = [0usize; SAH_BINS];
    let inv_ext = SAH_BINS as f32 / cext[axis];
    let base = cmin[axis];
    for &ti in &order[start..end] {
        let i = ti as usize;
        let b = (((centroids[i][axis] - base) * inv_ext) as usize).min(SAH_BINS - 1);
        bin_cnt[b] += 1;
        bin_min[b] = bin_min[b].min(tri_mins[i]);
        bin_max[b] = bin_max[b].max(tri_maxs[i]);
    }

    let mut left_area = [0.0f32; SAH_BINS - 1];
    let mut left_cnt = [0usize; SAH_BINS - 1];
    let (mut lmin, mut lmax, mut lc) = (
        Vec3::splat(f32::INFINITY),
        Vec3::splat(f32::NEG_INFINITY),
        0usize,
    );
    for b in 0..(SAH_BINS - 1) {
        lc += bin_cnt[b];
        if bin_cnt[b] > 0 {
            lmin = lmin.min(bin_min[b]);
            lmax = lmax.max(bin_max[b]);
        }
        left_cnt[b] = lc;
        left_area[b] = if lc > 0 {
            surface_area(lmin, lmax)
        } else {
            0.0
        };
    }

    let mut best_cost = f32::INFINITY;
    let mut best_split = SAH_BINS / 2;
    let (mut rmin, mut rmax, mut rc) = (
        Vec3::splat(f32::INFINITY),
        Vec3::splat(f32::NEG_INFINITY),
        0usize,
    );
    for b in (1..SAH_BINS).rev() {
        rc += bin_cnt[b];
        if bin_cnt[b] > 0 {
            rmin = rmin.min(bin_min[b]);
            rmax = rmax.max(bin_max[b]);
        }
        let lc_i = left_cnt[b - 1];
        if lc_i > 0 && rc > 0 {
            let cost = lc_i as f32 * left_area[b - 1] + rc as f32 * surface_area(rmin, rmax);
            if cost < best_cost {
                best_cost = cost;
                best_split = b;
            }
        }
    }

    let split_pos = base + (best_split as f32) * (cext[axis] / SAH_BINS as f32);
    let mut mid = partition_in_place(&mut order[start..end], |ti| {
        centroids[ti as usize][axis] < split_pos
    }) + start;
    if mid == start || mid == end {
        mid = start + count / 2;
    }

    bvh.push(BvhNode {
        min: bmin,
        first: 0,
        max: bmax,
        count: 0,
    });
    build_node(order, start, mid, tri_mins, tri_maxs, centroids, bvh);
    let right = bvh.len() as u32;
    bvh[node_idx].first = right;
    build_node(order, mid, end, tri_mins, tri_maxs, centroids, bvh);
}

fn partition_in_place(slice: &mut [u32], pred: impl Fn(u32) -> bool) -> usize {
    let mut left = 0usize;
    let mut right = slice.len();
    while left < right {
        if pred(slice[left]) {
            left += 1;
        } else {
            right -= 1;
            slice.swap(left, right);
        }
    }
    left
}
