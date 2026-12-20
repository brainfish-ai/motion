// Batch ray queries against a stackless BVH: one thread per ray, one node
// index per thread instead of a stack.
//
// Nodes are in depth-first order. Inner node (count == 0): its first child
// is the next node and `link` is the escape, the node right after its
// subtree. Leaf: triangles `link .. link + count`, then the next node. A
// box hit descends, a miss jumps to the escape, so nothing is pushed and
// deep trees cannot overflow. Every step matches `FlatBvh::closest` in
// motion-sdk-accel, the CPU reference these results are checked against.

struct Node {
    min: vec3<f32>,
    link: u32,
    max: vec3<f32>,
    count: u32,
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
    // Threads per row of workgroups (64 x groups in x).
    stride: u32,
    pad0: u32,
    pad1: u32,
}

@group(0) @binding(0) var<storage, read> nodes: array<Node>;
@group(0) @binding(1) var<storage, read> tris: array<Tri>;
@group(0) @binding(2) var<storage, read> rays: array<Ray>;
@group(0) @binding(3) var<storage, read_write> hits: array<Hit>;
@group(0) @binding(4) var<uniform> params: Params;

const NO_PRIM: u32 = 0xffffffffu;

// Reciprocal direction kept finite so slab tests never see 0 * inf.
fn safe_inv(d: vec3<f32>) -> vec3<f32> {
    let eps = 1e-9;
    let s = select(vec3(eps), vec3(-eps), d < vec3(0.0));
    return 1.0 / select(d, s, abs(d) < vec3(eps));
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
    let inv = safe_inv(d);
    var best = Hit(ray.tmax, NO_PRIM, 0.0, 0.0);
    var tmax = ray.tmax;
    let end = arrayLength(&nodes);
    let tri_count = arrayLength(&tris);
    var i = 0u;
    while (i < end) {
        let n = nodes[i];
        let t0 = (n.min - o) * inv;
        let t1 = (n.max - o) * inv;
        let lo = min(t0, t1);
        let hi = max(t0, t1);
        let near = max(max(max(lo.x, lo.y), lo.z), ray.tmin);
        let far = min(min(min(hi.x, hi.y), hi.z), tmax);
        let inside = near <= far;
        if (n.count == 0u) {
            i = select(max(n.link, i + 1u), i + 1u, inside);
            continue;
        }
        if (inside) {
            let last = min(n.link + n.count, tri_count);
            for (var k = n.link; k < last; k++) {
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
        }
        i += 1u;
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
