// Depth of field at half resolution: a 24-tap golden-angle gather whose taps
// count when their own circle of confusion reaches the centre. Farther taps
// are clipped to the centre's blur, so a blurry background never smears
// over a sharp subject, while a blurry foreground still spreads over what
// is behind it. Writes the blurred colour and how much of it to use.

struct Dof {
    a: vec4<f32>, // near, far, perspective (1) or orthographic (0), CoC px per |z - s| / z (ortho: per |z - s|)
    b: vec4<f32>, // focus distance, max CoC px (full resolution), sharp range, tilt mode (0 depth, 1 screen tilt, 2 world plane)
    // #if print
    c: vec4<f32>, // tilt_x, tilt_y, center_x, center_y
    d: vec4<f32>, // plane_nx, plane_ny, plane_nz, _
    focus_world: vec4<f32>,
    inv_vp: mat4x4<f32>,
    // #endif
};

@group(0) @binding(0) var<uniform> dof: Dof;
@group(0) @binding(1) var color_tex: texture_2d<f32>;
@group(0) @binding(2) var depth_tex: texture_depth_2d;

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

// (CoC in full-resolution pixels, linear depth) at a pixel.
fn coc_at(p: vec2<i32>, full: vec2<f32>) -> vec2<f32> {
    let d = textureLoad(depth_tex, p, 0);
    let n = dof.a.x;
    let f = dof.a.y;
    let z = select(n + d * (f - n), n * f / (f - d * (f - n)), dof.a.z > 0.5);
    // #if print
    if (dof.b.w > 0.5 && dof.b.w < 1.5) {
        // Screen-space tilt-shift: steep real-lens optical ramp away from the
        // tilted sharp band passing through `tilt_center`.
        let uv = (vec2<f32>(p) + 0.5) / full;
        let band = max(abs(dot(uv - dof.c.zw, dof.c.xy)) - dof.b.z, 0.0);
        let c = clamp(band * dof.b.y * 4.4, 0.0, dof.b.y);
        return vec2<f32>(c, z);
    }
    if (dof.b.w >= 1.5) {
        // World-space Scheimpflug tilted focus plane.
        let uv = (vec2<f32>(p) + 0.5) / full;
        let ndc = vec4<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, d, 1.0);
        let wp = dof.inv_vp * ndc;
        let world = wp.xyz / max(abs(wp.w), 1e-5);
        let gap = max(abs(dot(world - dof.focus_world.xyz, dof.d.xyz)) - dof.b.z, 0.0);
        let c = clamp(dof.a.w * gap / select(1.0, max(z, 1e-4), dof.a.z > 0.5), 0.0, dof.b.y);
        return vec2<f32>(c, z);
    }
    // #endif
    // Perspective CoC falls off with distance; orthographic is the plain gap.
    let gap = max(abs(z - dof.b.x) - dof.b.z, 0.0);
    let c = clamp(dof.a.w * gap / select(1.0, max(z, 1e-4), dof.a.z > 0.5), 0.0, dof.b.y);
    return vec2<f32>(c, z);
}

struct Out {
    @location(0) color: vec4<f32>,
    @location(1) blend: vec4<f32>,
};

@fragment
fn fs_dof(in: VsOut) -> Out {
    let full = vec2<f32>(textureDimensions(depth_tex));
    let hi = vec2<i32>(full) - vec2<i32>(1);
    let p0 = clamp(vec2<i32>(in.uv * full), vec2<i32>(0), hi);
    let c0 = coc_at(p0, full);
    // Point loads at the texel each CoC comes from: a filtered read would
    // mix a sharp foreground edge into the blurred background beside it.
    var sum = textureLoad(color_tex, p0, 0);
    var wsum = 1.0;
    // Own blur: the sharpest texel around (the composite upsamples the blend,
    // so this keeps blurred background from bleeding over a sharp edge).
    var own = c0.x;
    for (var j = 0; j < 16; j = j + 1) {
        let q = clamp(p0 + vec2<i32>(j % 4 - 1, j / 4 - 1), vec2<i32>(0), hi);
        own = min(own, coc_at(q, full).x);
    }
    var spread = own;
    let radius = dof.b.y;
    // #if print
    if (dof.b.w > 0.5) {
        // Smooth 64-tap disk gather scaled to the local tilt-shift CoC so the
        // top and bottom blur into creamy miniature bokeh with zero sparse taps.
        let cr = max(c0.x, 0.0);
        if (cr > 0.4) {
            for (var i = 0; i < 64; i = i + 1) {
                let fi = f32(i) + 0.5;
                let rn = sqrt(fi / 64.0);
                let r = rn * cr;
                let ang = fi * 2.39996323;
                let uv = in.uv + vec2<f32>(cos(ang), sin(ang)) * r / full;
                let pi = clamp(vec2<i32>(uv * full), vec2<i32>(0), hi);
                let ci = coc_at(pi, full);
                let w = smoothstep(1.05, 0.55, rn) * smoothstep(0.25, 1.5, ci.x);
                sum = sum + textureLoad(color_tex, pi, 0) * w;
                wsum = wsum + w;
            }
            spread = cr;
        }
    } else {
        for (var i = 0; i < 24; i = i + 1) {
            let fi = f32(i) + 0.5;
            let r = sqrt(fi / 24.0) * radius;
            let ang = fi * 2.39996323;
            let uv = in.uv + vec2<f32>(cos(ang), sin(ang)) * r / full;
            let pi = clamp(vec2<i32>(uv * full), vec2<i32>(0), hi);
            let ci = coc_at(pi, full);
            let nearer = ci.y < c0.y;
            let coc = select(min(ci.x, c0.x), ci.x, nearer);
            let w = clamp(coc - r + 1.0, 0.0, 1.0);
            sum = sum + textureLoad(color_tex, pi, 0) * w;
            wsum = wsum + w;
            if (nearer) {
                spread = max(spread, coc * w);
            }
        }
    }
    // #else
    for (var i = 0; i < 24; i = i + 1) {
        let fi = f32(i) + 0.5;
        let r = sqrt(fi / 24.0) * radius;
        let ang = fi * 2.39996323;
        let uv = in.uv + vec2<f32>(cos(ang), sin(ang)) * r / full;
        let pi = clamp(vec2<i32>(uv * full), vec2<i32>(0), hi);
        let ci = coc_at(pi, full);
        let nearer = ci.y < c0.y;
        let coc = select(min(ci.x, c0.x), ci.x, nearer);
        let w = clamp(coc - r + 1.0, 0.0, 1.0);
        sum = sum + textureLoad(color_tex, pi, 0) * w;
        wsum = wsum + w;
        if (nearer) {
            spread = max(spread, coc * w);
        }
    }
    // #endif
    var out: Out;
    out.color = sum / wsum;
    out.blend = vec4<f32>(smoothstep(0.5, 2.0, spread));
    return out;
}
