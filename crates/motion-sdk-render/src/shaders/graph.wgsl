// Helpers for material shader graphs (appended to mesh.wgsl only when a
// scene has one; see `splice_graphs`). Noise returns 0..1.

fn sg_hash(p: vec3<f32>) -> f32 {
    var q = fract(p * 0.1031);
    q = q + dot(q, q.zyx + 31.32);
    return fract((q.x + q.y) * q.z);
}

fn sg_grad(p: vec3<f32>) -> vec3<f32> {
    var q = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
    q = q + dot(q, q.yxz + 33.33);
    return fract((q.xxy + q.yxx) * q.zyx) * 2.0 - 1.0;
}

fn sg_value(p: vec3<f32>, seed: f32) -> f32 {
    let s = p + seed * 17.13;
    let i = floor(s);
    let f = fract(s);
    let u = f * f * (3.0 - 2.0 * f);
    let a = mix(
        mix(sg_hash(i), sg_hash(i + vec3<f32>(1.0, 0.0, 0.0)), u.x),
        mix(sg_hash(i + vec3<f32>(0.0, 1.0, 0.0)), sg_hash(i + vec3<f32>(1.0, 1.0, 0.0)), u.x),
        u.y
    );
    let b = mix(
        mix(sg_hash(i + vec3<f32>(0.0, 0.0, 1.0)), sg_hash(i + vec3<f32>(1.0, 0.0, 1.0)), u.x),
        mix(sg_hash(i + vec3<f32>(0.0, 1.0, 1.0)), sg_hash(i + vec3<f32>(1.0)), u.x),
        u.y
    );
    return mix(a, b, u.z);
}

fn sg_corner(i: vec3<f32>, f: vec3<f32>, o: vec3<f32>) -> f32 {
    return dot(sg_grad(i + o), f - o);
}

fn sg_perlin(p: vec3<f32>, seed: f32) -> f32 {
    let s = p + seed * 17.13;
    let i = floor(s);
    let f = fract(s);
    let u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    let a = mix(
        mix(sg_corner(i, f, vec3<f32>(0.0)), sg_corner(i, f, vec3<f32>(1.0, 0.0, 0.0)), u.x),
        mix(sg_corner(i, f, vec3<f32>(0.0, 1.0, 0.0)), sg_corner(i, f, vec3<f32>(1.0, 1.0, 0.0)), u.x),
        u.y
    );
    let b = mix(
        mix(sg_corner(i, f, vec3<f32>(0.0, 0.0, 1.0)), sg_corner(i, f, vec3<f32>(1.0, 0.0, 1.0)), u.x),
        mix(sg_corner(i, f, vec3<f32>(0.0, 1.0, 1.0)), sg_corner(i, f, vec3<f32>(1.0)), u.x),
        u.y
    );
    return clamp(mix(a, b, u.z) * 0.6 + 0.5, 0.0, 1.0);
}

// Distance to the nearest of one jittered point per cell.
fn sg_voronoi(p: vec3<f32>, seed: f32) -> f32 {
    let s = p + seed * 17.13;
    let i = floor(s);
    let f = fract(s);
    var d = 8.0;
    for (var z = -1; z <= 1; z = z + 1) {
        for (var y = -1; y <= 1; y = y + 1) {
            for (var x = -1; x <= 1; x = x + 1) {
                let o = vec3<f32>(f32(x), f32(y), f32(z));
                let r = o + sg_grad(i + o) * 0.5 + 0.5 - f;
                d = min(d, dot(r, r));
            }
        }
    }
    return clamp(sqrt(d), 0.0, 1.0);
}

fn sg_fbm(p: vec3<f32>, octaves: u32, seed: f32) -> f32 {
    var q = p;
    var a = 0.5;
    var sum = 0.0;
    var norm = 0.0;
    for (var o = 0u; o < octaves; o = o + 1u) {
        sum = sum + a * sg_value(q, seed + f32(o));
        norm = norm + a;
        q = q * 2.03;
        a = a * 0.5;
    }
    return sum / max(norm, 1e-4);
}

fn sg_hsv(c: vec3<f32>) -> vec3<f32> {
    let p = abs(fract(c.xxx + vec3<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0)) * 6.0 - 3.0);
    return c.z * mix(vec3<f32>(1.0), clamp(p - 1.0, vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}
