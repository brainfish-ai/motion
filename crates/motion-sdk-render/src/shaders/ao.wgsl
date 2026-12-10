// Ambient occlusion from the opaque depth. `fs_ao` rebuilds each pixel's
// view position and normal from depth and casts 12 taps into the hemisphere
// over it, rotated per pixel on a 4x4 pattern; a tap counts when the surface
// seen there is in front of it and within `radius`, so the foot of a wall
// or a door's reveal darkens while a far background never shades a near
// edge. `fs_apply` blurs the pattern away (4x4, depth-aware) and multiplies
// the scene colour by the result through the blend state.

struct Ao {
    a: vec4<f32>, // x / z at x_ndc 1, y / z at y_ndc 1, depth terms A and B (z = B / (d + A))
    b: vec4<f32>, // radius (m), strength, fade-out distance (m), on (perspective) 1 or 0
};

@group(0) @binding(0) var<uniform> ao: Ao;
@group(0) @binding(1) var depth_tex: texture_depth_2d;
@group(0) @binding(2) var ao_tex: texture_2d<f32>;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) i: u32) -> VsOut {
    let uv = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
    var out: VsOut;
    out.pos = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, 0.0, 1.0);
    out.uv = uv;
    return out;
}

fn view_z(p: vec2<i32>) -> f32 {
    return ao.a.w / (textureLoad(depth_tex, p, 0) + ao.a.z);
}

fn view_pos(p: vec2<i32>, size: vec2<f32>) -> vec3<f32> {
    let z = view_z(p);
    let uv = (vec2<f32>(p) + 0.5) / size;
    let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    return vec3<f32>(ndc * ao.a.xy * z, -z);
}

@fragment
fn fs_ao(in: VsOut) -> @location(0) vec4<f32> {
    let size = vec2<f32>(textureDimensions(depth_tex));
    let hi = vec2<i32>(size) - vec2<i32>(1);
    let p = clamp(vec2<i32>(in.uv * size), vec2<i32>(0), hi);
    if (ao.b.w < 0.5 || textureLoad(depth_tex, p, 0) >= 1.0) {
        return vec4<f32>(1.0);
    }
    let c = view_pos(p, size);
    // The normal from the nearer neighbour on each axis, so silhouettes
    // don't bend it toward the background.
    let l = view_pos(clamp(p - vec2<i32>(1, 0), vec2<i32>(0), hi), size);
    let r = view_pos(clamp(p + vec2<i32>(1, 0), vec2<i32>(0), hi), size);
    let u = view_pos(clamp(p - vec2<i32>(0, 1), vec2<i32>(0), hi), size);
    let d = view_pos(clamp(p + vec2<i32>(0, 1), vec2<i32>(0), hi), size);
    let dx = select(r - c, c - l, abs(l.z - c.z) < abs(r.z - c.z));
    let dy = select(d - c, c - u, abs(u.z - c.z) < abs(d.z - c.z));
    var n = normalize(cross(dx, dy));
    if (dot(n, c) > 0.0) {
        n = -n;
    }
    let helper = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(0.0, 0.0, 1.0), abs(n.z) < 0.9);
    let t0 = normalize(cross(helper, n));
    let b0 = cross(n, t0);
    let a = 6.2831853 * fract(52.9829189 * fract(0.06711056 * f32(p.x & 3) + 0.00583715 * f32(p.y & 3)));
    let t = t0 * cos(a) + b0 * sin(a);
    let b = cross(n, t);
    let radius = ao.b.x;
    let z0 = -c.z;
    var occ = 0.0;
    for (var i = 0; i < 12; i = i + 1) {
        // Cosine-weighted directions; lengths on another order, so short
        // and long taps both reach every direction.
        let fi = (f32(i) + 0.5) / 12.0;
        let fl = (f32((i * 5) % 12) + 0.5) / 12.0;
        let phi = f32(i) * 2.39996323;
        let rxy = sqrt(fi);
        let dir = vec3<f32>(rxy * cos(phi), rxy * sin(phi), max(sqrt(1.0 - fi), 0.15));
        let s = c + (t * dir.x + b * dir.y + n * dir.z) * (radius * mix(0.1, 1.0, fl * fl));
        let sz = -s.z;
        if (sz > 1e-3) {
            let ndc = s.xy / (sz * ao.a.xy);
            let q = clamp(vec2<i32>(vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5) * size), vec2<i32>(0), hi);
            let zs = view_z(q);
            let near = smoothstep(0.0, 1.0, radius / max(abs(z0 - zs), 1e-4));
            occ = occ + select(0.0, near, zs < sz - 0.02 * radius);
        }
    }
    let fade = 1.0 - smoothstep(0.6 * ao.b.z, ao.b.z, z0);
    // A right-angle crease measures about 0.3: scaled so strength 1 takes
    // it near black.
    return vec4<f32>(1.0 - fade * min(1.6 * occ / 12.0, 1.0));
}

@fragment
fn fs_apply(in: VsOut) -> @location(0) vec4<f32> {
    let size = vec2<f32>(textureDimensions(ao_tex));
    let hi = vec2<i32>(size) - vec2<i32>(1);
    let p = clamp(vec2<i32>(in.uv * size), vec2<i32>(0), hi);
    let z0 = view_z(p);
    let tol = 0.03 * z0 + 0.01;
    var sum = 0.0;
    var wsum = 0.0;
    for (var j = 0; j < 16; j = j + 1) {
        let q = clamp(p + vec2<i32>(j % 4 - 2, j / 4 - 2), vec2<i32>(0), hi);
        let w = max(1.0 - abs(view_z(q) - z0) / tol, 0.0) + 1e-4;
        sum = sum + textureLoad(ao_tex, q, 0).x * w;
        wsum = wsum + w;
    }
    return vec4<f32>(vec3<f32>(mix(1.0, sum / wsum, ao.b.y)), 1.0);
}
