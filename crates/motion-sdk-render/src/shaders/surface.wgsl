// Procedural surface detail, appended to mesh.wgsl to build the "surface"
// variant of fs_mesh (compiled only when a scene uses `material.surface`).
// Solid 3D noise evaluated in object space: no UVs, no seams.

struct SurfaceParams {
    color2: vec4<f32>, // linear rgb, pattern (0 none, 1 noise, 2 gravel, 3 rock, 4 rust, 5 stucco)
    p: vec4<f32>,      // 1/scale, contrast, bump, roughness variation
    q: vec4<f32>,      // seed offset xyz, scale
};

struct Surfaces {
    s: array<SurfaceParams, MAX_MATERIALS>,
};

@group(0) @binding(4) var<uniform> surfaces: Surfaces;

struct SurfaceOut {
    base: vec3<f32>,
    n: vec3<f32>,
    rough: f32,
};

fn sh(p: vec3<f32>) -> f32 {
    var q = fract(p * 0.3183099 + vec3<f32>(0.71, 0.113, 0.419));
    q = q * 17.0;
    return fract(q.x * q.y * q.z * (q.x + q.y + q.z));
}

fn sh3(p: vec3<f32>) -> vec3<f32> {
    return vec3<f32>(sh(p), sh(p + vec3<f32>(17.3, 5.1, 9.7)), sh(p + vec3<f32>(3.9, 29.4, 13.2)));
}

// Value noise in 0..1 with its analytic gradient (xyz).
fn noised(x: vec3<f32>) -> vec4<f32> {
    let i = floor(x);
    let w = fract(x);
    let u = w * w * w * (w * (w * 6.0 - 15.0) + 10.0);
    let du = 30.0 * w * w * (w * (w - 2.0) + 1.0);
    let a = sh(i);
    let b = sh(i + vec3<f32>(1.0, 0.0, 0.0));
    let c = sh(i + vec3<f32>(0.0, 1.0, 0.0));
    let d = sh(i + vec3<f32>(1.0, 1.0, 0.0));
    let e = sh(i + vec3<f32>(0.0, 0.0, 1.0));
    let f = sh(i + vec3<f32>(1.0, 0.0, 1.0));
    let g = sh(i + vec3<f32>(0.0, 1.0, 1.0));
    let h = sh(i + vec3<f32>(1.0, 1.0, 1.0));
    let k1 = b - a;
    let k2 = c - a;
    let k3 = e - a;
    let k4 = a - b - c + d;
    let k5 = a - c - e + g;
    let k6 = a - b - e + f;
    let k7 = -a + b + c - d + e - f - g + h;
    let v = a + k1 * u.x + k2 * u.y + k3 * u.z + k4 * u.x * u.y + k5 * u.y * u.z + k6 * u.z * u.x + k7 * u.x * u.y * u.z;
    let dv = du * vec3<f32>(
        k1 + k4 * u.y + k6 * u.z + k7 * u.y * u.z,
        k2 + k5 * u.z + k4 * u.x + k7 * u.z * u.x,
        k3 + k6 * u.x + k5 * u.y + k7 * u.x * u.y);
    return vec4<f32>(v, dv);
}

// fbm with gradient. `lod` is the pixel footprint in noise units: octaves
// finer than the footprint fade out (anti-aliasing and speed).
fn fbmd(p_in: vec3<f32>, octaves: i32, lod: f32) -> vec4<f32> {
    var p = p_in;
    var sum = vec4<f32>(0.0);
    var amp = 0.5;
    var freq = 1.0;
    var norm = 0.0;
    for (var o = 0; o < octaves; o = o + 1) {
        let fade = 1.0 - smoothstep(0.25, 0.5, lod * freq);
        if (fade <= 0.0) { break; }
        let n = noised(p * freq + f32(o) * 7.31);
        sum = sum + amp * fade * vec4<f32>(n.x - 0.5, n.yzw * freq);
        norm = norm + amp;
        amp = amp * 0.5;
        freq = freq * 2.03;
    }
    // Faded octaves contribute their mean (0.5), keeping brightness stable.
    return vec4<f32>(0.5 + sum.x / max(norm, 0.5) , sum.yzw / max(norm, 0.5));
}

// Nearest and second-nearest feature distances, cell id hash, and the
// vector from the nearest feature point to p.
struct Voronoi {
    f1: f32,
    f2: f32,
    id: f32,
    to: vec3<f32>,
};

// 2D voronoi on the plane facing the normal's dominant axis (9 cells, a
// third of the 3D version's cost); `to` comes back in 3D.
fn voronoi_planar(p: vec3<f32>, n: vec3<f32>) -> Voronoi {
    let an = abs(n);
    var uv = p.xz;
    var w = p.y;
    if (an.x > an.y && an.x > an.z) {
        uv = p.zy;
        w = p.x;
    } else if (an.z > an.y) {
        uv = p.xy;
        w = p.z;
    }
    let i = floor(uv);
    let f = fract(uv);
    let layer = floor(w * 0.5);
    var r: Voronoi;
    r.f1 = 8.0;
    r.f2 = 8.0;
    var to = vec2<f32>(0.0);
    for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
            let g = vec2<f32>(f32(x), f32(y));
            let cell = vec3<f32>(i + g, layer);
            let o = sh3(cell).xy * 0.85 + 0.075;
            let dv = g + o - f;
            let d = dot(dv, dv);
            if (d < r.f1) {
                r.f2 = r.f1;
                r.f1 = d;
                r.id = sh(cell + vec3<f32>(41.0, 7.0, 3.0));
                to = -dv;
            } else if (d < r.f2) {
                r.f2 = d;
            }
        }
    }
    r.f1 = sqrt(r.f1);
    r.f2 = sqrt(r.f2);
    if (an.x > an.y && an.x > an.z) {
        r.to = vec3<f32>(0.0, to.y, to.x);
    } else if (an.z > an.y) {
        r.to = vec3<f32>(to.x, to.y, 0.0);
    } else {
        r.to = vec3<f32>(to.x, 0.0, to.y);
    }
    return r;
}

fn bumped(n: vec3<f32>, grad: vec3<f32>, k: f32) -> vec3<f32> {
    let t = grad - dot(grad, n) * n;
    return normalize(n - t * k);
}

fn surface(mi: u32, world: vec3<f32>, origin: vec3<f32>, n: vec3<f32>, base: vec3<f32>) -> SurfaceOut {
    var out: SurfaceOut;
    out.base = base;
    out.n = n;
    out.rough = 1.0;
    let sp = surfaces.s[mi];
    let kind = i32(sp.color2.w + 0.5);
    if (kind == 0) {
        return out;
    }
    let inv = sp.p.x;
    let contrast = sp.p.y;
    let bump = sp.p.z;
    let rv = sp.p.w;
    let c2 = sp.color2.rgb;
    let p = (world - origin) * inv + sp.q.xyz;
    // Pixel footprint in pattern units (~50 degree view at 1080p).
    let lod = length(frame.cam_pos.xyz - world) * 0.0009 * inv;
    let soft = mix(0.45, 0.02, contrast);
    if (kind == 1) {
        let f = fbmd(p, 6, lod);
        let t = smoothstep(0.5 - soft, 0.5 + soft, f.x);
        out.base = mix(base, c2, t);
        out.n = bumped(n, f.yzw, bump * 0.35);
        out.rough = 1.0 + rv * (f.x - 0.5) * 2.0;
    } else if (kind == 2) {
        // Gravel: domed pebbles of varied size and tint on gritty dirt.
        let v = voronoi_planar(p, n);
        let r = mix(0.28, 0.48, sh(vec3<f32>(v.id * 53.0, 1.0, 7.0))) * mix(0.8, 1.15, contrast);
        let stone = 1.0 - smoothstep(r - 0.06, r, v.f1);
        let grain = fbmd(p * 2.7, 4, lod * 2.7);
        let tint = 0.75 + 0.5 * sh(vec3<f32>(v.id * 97.0, 3.0, 1.0));
        let dirt = mix(c2, base * 0.8, grain.x) * 0.85;
        let pebble = mix(base, mix(base, c2, 0.35), v.id) * tint;
        // Stones cast a soft dark ring onto the dirt.
        let ring = smoothstep(r, r + 0.12, v.f1);
        var col = mix(dirt * mix(0.6, 1.0, ring), pebble, stone);
        let far = smoothstep(0.12, 0.5, lod);
        col = mix(col, mix(dirt, base, 0.45), far);
        out.base = col;
        let dome = v.to / max(r, 1e-3) * stone * 1.6 + grain.yzw * 0.2;
        out.n = bumped(n, dome * (1.0 - far), bump * 0.6);
        out.rough = mix(1.0 + rv * 0.2, 1.0 - rv * 0.5 * tint, stone);
    } else if (kind == 3) {
        // Rock: fbm with banded strata warped by the noise.
        let f = fbmd(p, 6, lod);
        let s = sin((p.y + f.x * 1.6) * 5.0);
        let strata = s * 0.5 + 0.5;
        let t = smoothstep(0.5 - soft, 0.5 + soft, f.x * 0.7 + strata * 0.3);
        out.base = mix(base, c2, t) * (0.85 + 0.3 * f.x);
        let g = f.yzw + vec3<f32>(0.0, cos((p.y + f.x * 1.6) * 5.0) * 1.5, 0.0);
        out.n = bumped(n, g, bump * 0.4);
        out.rough = 1.0 + rv * (0.5 - t) * 0.6;
    } else if (kind == 4) {
        // Rust eating through paint: patches, vertical streaks, pitting.
        let f = fbmd(p, 6, lod);
        let streak = fbmd(p * vec3<f32>(2.5, 0.35, 2.5) + 11.0, 4, lod * 2.5);
        let m = f.x * 0.75 + streak.x * 0.35;
        let edge = mix(0.68, 0.5, contrast);
        let rust = smoothstep(edge - soft * 0.3, edge + soft * 0.3, m);
        let stain = smoothstep(0.45, 0.75, streak.x) * 0.35;
        let pit = fbmd(p * 6.0, 3, lod * 6.0);
        let rust_col = c2 * (0.7 + 0.6 * pit.x);
        out.base = mix(mix(base, base * vec3<f32>(0.75, 0.62, 0.5), stain), rust_col, rust);
        out.n = bumped(n, pit.yzw * rust * 0.5 + f.yzw * 0.25, bump * 0.4);
        out.rough = mix(1.0 - rv * 0.2, 1.0 + rv * 1.5, rust);
    } else {
        // Stucco: fine, blobby plaster.
        let f = fbmd(p, 4, lod);
        let t = smoothstep(0.35, 0.75, f.x);
        out.base = base * (1.0 - contrast * 0.35 * (1.0 - t));
        out.n = bumped(n, f.yzw, bump * 0.5);
        out.rough = 1.0 + rv * (0.5 - t) * 0.4;
    }
    out.base = max(out.base, vec3<f32>(0.0));
    return out;
}
