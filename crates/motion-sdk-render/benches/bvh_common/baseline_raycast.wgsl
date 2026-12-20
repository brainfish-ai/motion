// Benchmark baseline: the previous path-tracer traversal (48-byte nodes with
// float-encoded indices, a fixed 32-entry stack per thread, box tests not
// clipped by the closest hit) behind the same bindings and triangle test as
// bvh_raycast.wgsl, so only the tree and the traversal differ.

struct Node {
    min: vec3<f32>,
    is_leaf: f32,
    max: vec3<f32>,
    right_offset_or_count: f32,
    first_prim: f32,
    pad0: f32,
    pad1: f32,
    pad2: f32,
}

struct Tri {
    v0: vec3<f32>,
    prim: u32,
    e1: vec3<f32>,
    pad0: u32,
    e2: vec3<f32>,
    pad1: u32,
}

struct Ray {
    origin: vec3<f32>,
    tmin: f32,
    dir: vec3<f32>,
    tmax: f32,
}

struct Hit {
    t: f32,
    prim: u32,
    u: f32,
    v: f32,
}

struct Params {
    count: u32,
    stride: u32,
    pad0: u32,
    pad1: u32,
}

@group(0) @binding(0) var<storage, read> nodes: array<Node>;
@group(0) @binding(1) var<storage, read> tris: array<Tri>;
@group(0) @binding(2) var<storage, read> rays: array<Ray>;
@group(0) @binding(3) var<storage, read_write> hits: array<Hit>;
@group(0) @binding(4) var<uniform> params: Params;

fn intersect_aabb(o: vec3<f32>, d: vec3<f32>, aabb_min: vec3<f32>, aabb_max: vec3<f32>) -> bool {
    let inv_dir = 1.0 / d;
    let t0 = (aabb_min - o) * inv_dir;
    let t1 = (aabb_max - o) * inv_dir;
    let tmin = min(t0, t1);
    let tmax = max(t0, t1);
    let t_near = max(max(tmin.x, tmin.y), tmin.z);
    let t_far = min(min(tmax.x, tmax.y), tmax.z);
    return t_near <= t_far && t_far > 0.0;
}

// Edge tests accept numerators a few roundings below zero, like
// `hit_triangle` in motion-sdk-accel: with exact tests a ray along an edge
// shared by two triangles misses both when their products round apart (and
// drivers may fuse them), so rays fall through closed meshes.
const EDGE_SLACK: f32 = 9.5367431640625e-7; // 8 * f32 epsilon

struct TriHit {
    t: f32,
    u: f32,
    v: f32,
    hit: bool,
}

fn max3(v: vec3<f32>) -> f32 {
    return max(max(v.x, v.y), v.z);
}

// Möller-Trumbore for tmin < t < tmax.
fn hit_triangle(o: vec3<f32>, d: vec3<f32>, tri: Tri, tmin: f32, tmax: f32) -> TriHit {
    let miss = TriHit(0.0, 0.0, 0.0, false);
    let h = cross(d, tri.e2);
    let a = dot(tri.e1, h);
    if (a == 0.0) {
        return miss;
    }
    let s = o - tri.v0;
    let sgn = sign(a);
    let det = abs(a);
    let slack = EDGE_SLACK * max3(abs(s)) * max3(abs(d)) * max(max3(abs(tri.e1)), max3(abs(tri.e2)));
    let nu = dot(s, h) * sgn;
    if (nu < -slack || nu > det + slack) {
        return miss;
    }
    let q = cross(s, tri.e1);
    let nv = dot(d, q) * sgn;
    if (nv < -slack || nu + nv > det + slack) {
        return miss;
    }
    let t = dot(tri.e2, q) / a;
    return TriHit(t, nu / det, nv / det, t > tmin && t < tmax);
}

fn trace(ray: Ray, any_hit: bool) -> Hit {
    let o = ray.origin;
    let d = ray.dir;
    var best = Hit(ray.tmax, 0xffffffffu, 0.0, 0.0);
    var tmax = ray.tmax;
    if (arrayLength(&nodes) == 0u) {
        return best;
    }
    var stack: array<u32, 32>;
    var stack_ptr = 0;
    stack[0] = 0u;
    while (stack_ptr >= 0) {
        let node_idx = stack[stack_ptr];
        stack_ptr -= 1;
        if (node_idx >= arrayLength(&nodes)) {
            continue;
        }
        let node = nodes[node_idx];
        if (!intersect_aabb(o, d, node.min, node.max)) {
            continue;
        }
        if (node.is_leaf > 0.5) {
            let prim_count = u32(node.right_offset_or_count);
            let first_prim = u32(node.first_prim);
            for (var i = 0u; i < prim_count; i++) {
                let k = first_prim + i;
                if (k >= arrayLength(&tris)) {
                    continue;
                }
                let tri = tris[k];
                let hit = hit_triangle(o, d, tri, ray.tmin, tmax);
                if (hit.hit) {
                    tmax = hit.t;
                    best = Hit(hit.t, tri.prim, hit.u, hit.v);
                    if (any_hit) {
                        return best;
                    }
                }
            }
        } else {
            let right_idx = u32(node.right_offset_or_count);
            stack_ptr += 1;
            if (stack_ptr < 32) {
                stack[stack_ptr] = node_idx + 1u;
            }
            stack_ptr += 1;
            if (stack_ptr < 32) {
                stack[stack_ptr] = right_idx;
            }
        }
    }
    return best;
}

fn ray_index(gid: vec3<u32>) -> u32 {
    return gid.x + gid.y * params.stride;
}

@compute @workgroup_size(64)
fn closest(@builtin(global_invocation_id) gid: vec3<u32>) {
    let idx = ray_index(gid);
    if (idx < params.count) {
        hits[idx] = trace(rays[idx], false);
    }
}

@compute @workgroup_size(64)
fn occluded(@builtin(global_invocation_id) gid: vec3<u32>) {
    let idx = ray_index(gid);
    if (idx < params.count) {
        hits[idx] = trace(rays[idx], true);
    }
}
