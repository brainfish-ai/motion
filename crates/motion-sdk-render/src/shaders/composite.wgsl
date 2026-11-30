// Final pass: background, tone mapping, bloom, vignette, grain, chromatic aberration.

struct Post {
    bg_a: vec4<f32>,      // sRGB
    bg_b: vec4<f32>,      // sRGB
    bg_params: vec4<f32>, // kind (0 solid, 1 linear, 2 radial, 3 transparent), angle (rad), aspect, _
    tm: vec4<f32>,        // tone map (0 none, 1 neutral, 2 aces, 3 agx), bloom, vignette, grain
    fx: vec4<f32>,        // chromatic aberration, seed, frame, legacy color management
    size: vec4<f32>,      // width, height, 1/width, 1/height
    inv_vp: mat4x4<f32>,  // inverse view-projection (sky view rays)
    cam: vec4<f32>,       // camera position, ambient time
    // Sky: zenith+haze, horizon+has_sun, ground+has_clouds, sun dir+cos(radius),
    // sun color+glow, cloud color+coverage, shade+scale, underlight+speed,
    // (sun intensity, layers, seed, _), horizon glow color+intensity,
    // (glow azimuth x, z, half width rad, sin height).
    sky: array<vec4<f32>, 11>,
    // Grade: (contrast, saturation, temperature, tint), (shadows rgb,
    // split), (highlights rgb, _).
    grade: array<vec4<f32>, 3>,
    extra: vec4<f32>,     // dof on, grade on, exposure multiplier, _
    trans: vec4<f32>,     // shot transition: kind (1 cover, 2 wipe on, 3 wipe off), amount, angle, _
    trans_color: vec4<f32>,
};

@group(0) @binding(0) var<uniform> post: Post;
@group(0) @binding(1) var hdr_tex: texture_2d<f32>;
@group(0) @binding(2) var bloom_tex: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var dof_tex: texture_2d<f32>;
@group(0) @binding(5) var dof_blend: texture_2d<f32>;

fn luma(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// Colour grade in display-linear space (after tone mapping).
fn grade(c_in: vec3<f32>) -> vec3<f32> {
    let g = post.grade[0];
    // White balance, normalised so brightness holds.
    let wb = vec3<f32>(1.0 + 0.2 * g.z, 1.0 - 0.12 * g.w, 1.0 - 0.2 * g.z);
    var c = c_in * wb / luma(wb);
    c = 0.18 * pow(max(c, vec3<f32>(1e-6)) / 0.18, vec3<f32>(g.x));
    var l = luma(c);
    c = max(mix(vec3<f32>(l), c, g.y), vec3<f32>(0.0));
    // Split toning: shadows and highlights take on their hues.
    let sh = post.grade[1];
    let hi = post.grade[2];
    l = luma(c);
    let ws = (1.0 - smoothstep(0.0, 0.45, l)) * sh.w;
    let wh = smoothstep(0.3, 1.0, l) * sh.w;
    c = c * mix(vec3<f32>(1.0), sh.rgb / max(luma(sh.rgb), 1e-3), ws);
    c = c * mix(vec3<f32>(1.0), hi.rgb / max(luma(hi.rgb), 1e-3), wh);
    return c;
}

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

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow((c + 0.055) / 1.055, vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

fn tm_neutral(c_in: vec3<f32>) -> vec3<f32> {
    let start = 0.8 - 0.04;
    let desat = 0.15;
    let x = min(c_in.r, min(c_in.g, c_in.b));
    let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
    var c = c_in - offset;
    let peak = max(c.r, max(c.g, c.b));
    if (peak < start) {
        return c;
    }
    let d = 1.0 - start;
    let new_peak = 1.0 - d * d / (peak + d - start);
    c = c * (new_peak / peak);
    let g = 1.0 - 1.0 / (desat * (peak - new_peak) + 1.0);
    return mix(c, vec3<f32>(new_peak), g);
}

fn tm_aces(c: vec3<f32>) -> vec3<f32> {
    let x = c * 0.8;
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn agx_contrast(x: vec3<f32>) -> vec3<f32> {
    let x2 = x * x;
    let x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn tm_agx(c: vec3<f32>) -> vec3<f32> {
    let m = mat3x3<f32>(
        vec3<f32>(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
        vec3<f32>(0.0784335999999992, 0.878468636469772, 0.0784336),
        vec3<f32>(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
    let m_inv = mat3x3<f32>(
        vec3<f32>(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
        vec3<f32>(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
        vec3<f32>(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
    let min_ev = -12.47393;
    let max_ev = 4.026069;
    var v = m * c;
    v = clamp(log2(max(v, vec3<f32>(1e-10))), vec3<f32>(min_ev), vec3<f32>(max_ev));
    v = (v - min_ev) / (max_ev - min_ev);
    v = agx_contrast(v);
    v = m_inv * v;
    return pow(max(v, vec3<f32>(0.0)), vec3<f32>(2.2));
}

fn tonemap(c: vec3<f32>) -> vec3<f32> {
    let mode = i32(post.tm.x + 0.5);
    if (mode == 1) { return tm_neutral(c); }
    if (mode == 2) { return tm_aces(c); }
    if (mode == 3) { return tm_agx(c); }
    return clamp(c, vec3<f32>(0.0), vec3<f32>(1.0));
}

fn lin(c: vec3<f32>) -> vec3<f32> {
    return select(srgb_to_linear(c), c, post.fx.w > 0.5);
}

fn hash2(p: vec2<f32>) -> f32 {
    var q = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
    q = q + dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

fn vnoise(p: vec2<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let u = f * f * (3.0 - 2.0 * f);
    let a = hash2(i);
    let b = hash2(i + vec2<f32>(1.0, 0.0));
    let c = hash2(i + vec2<f32>(0.0, 1.0));
    let d = hash2(i + vec2<f32>(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm(p_in: vec2<f32>) -> f32 {
    var p = p_in;
    var v = 0.0;
    var amp = 0.5;
    let rot = mat2x2<f32>(vec2<f32>(0.8, 0.6), vec2<f32>(-0.6, 0.8));
    for (var i = 0; i < 5; i = i + 1) {
        v = v + amp * vnoise(p);
        p = rot * p * 2.03 + vec2<f32>(17.1, 9.3);
        amp = amp * 0.5;
    }
    return v;
}

fn view_dir(uv: vec2<f32>) -> vec3<f32> {
    let ndc = vec2<f32>(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
    let near = post.inv_vp * vec4<f32>(ndc, 0.0, 1.0);
    let far = post.inv_vp * vec4<f32>(ndc, 1.0, 1.0);
    return normalize(far.xyz / far.w - near.xyz / near.w);
}

fn sky(dir: vec3<f32>) -> vec3<f32> {
    let horizon = lin(post.sky[1].rgb);
    let haze = post.sky[0].w;
    let h = dir.y;
    // Blend the gradient in sRGB like the other backgrounds, then linearise.
    var g = mix(post.sky[1].rgb, post.sky[0].rgb, 1.0 - pow(1.0 - clamp(h, 0.0, 1.0), 6.0));
    g = mix(g, post.sky[2].rgb, smoothstep(0.0, 0.18, -h));
    var c = lin(g);
    // Bright, desaturated haze band hugging the horizon.
    let band = exp(-abs(h) * 14.0) * haze;
    c = mix(c, horizon * 1.15 + vec3<f32>(0.04), band * 0.7);
    // Emissive horizon glow (city light dome), fading up and away from its azimuth.
    let gi = post.sky[9].w;
    if (gi > 0.0) {
        let gp = post.sky[10];
        let ang = acos(clamp(dot(normalize(dir.xz + vec2<f32>(1e-6, 0.0)), gp.xy), -1.0, 1.0));
        let side = select(pow(clamp(1.0 - ang / gp.z, 0.0, 1.0), 1.5), 1.0, gp.z > 3.1);
        let up = exp(-max(h, 0.0) / max(gp.w, 1e-3)) * smoothstep(-0.04, 0.0, h);
        c = c + lin(post.sky[9].rgb) * gi * side * up;
    }
    var mu = 0.0;
    var sun_col = vec3<f32>(0.0);
    let has_sun = post.sky[1].w > 0.5;
    if (has_sun) {
        let sd = normalize(post.sky[3].xyz);
        mu = dot(dir, sd);
        sun_col = lin(post.sky[4].rgb);
        let glow = post.sky[4].w;
        // Sunset scattering: wide warm wash plus a tight aureole, both
        // stronger near the horizon where the light path is longest.
        let m = max(mu, 0.0);
        let low = 1.0 - smoothstep(-0.05, 0.6, h);
        c = c + sun_col * glow * (0.35 * pow(m, 4.0) * (0.4 + low) + 0.6 * pow(m, 48.0));
    }
    let has_clouds = post.sky[2].w > 0.5;
    var clear = 1.0;
    if (has_clouds && h > 0.0) {
        let cover = post.sky[5].w;
        let lit = lin(post.sky[5].rgb);
        let shade = lin(post.sky[6].rgb);
        let under = lin(post.sky[7].rgb);
        let scale = post.sky[6].w;
        let drift = post.sky[7].w * post.cam.w;
        let seed = post.sky[8].z;
        let layers = i32(post.sky[8].y + 0.5);
        let toward = select(0.0, pow(max(mu, 0.0), 3.0), has_sun);
        for (var l = 0; l < 3; l = l + 1) {
            if (l >= layers) { break; }
            let fl = f32(l);
            // Project the ray onto a cloud plane; higher layers are thinner.
            let height = 1.0 + fl * 0.7;
            let p = dir.xz / (h + 0.06) * height * scale * (0.9 - fl * 0.25)
                + vec2<f32>(drift * (1.0 + fl * 0.6), drift * 0.3) + vec2<f32>(seed * 0.37 + fl * 41.0, seed * 0.11);
            var stretch = vec2<f32>(1.0, 1.0 + fl * 1.5);
            let n = fbm(p * stretch);
            let thr = 1.0 - cover * (1.0 - fl * 0.25);
            var a = smoothstep(thr - 0.08, thr + 0.22, n) * (1.0 - fl * 0.3);
            a = a * smoothstep(0.0, 0.12, h);
            // Denser cores are darker underneath; a low sun warms the edges.
            let core = smoothstep(thr, thr + 0.35, n);
            var col = mix(lit, shade, core * 0.75);
            col = col + under * (0.12 + 1.5 * toward) * (1.0 - smoothstep(0.0, 0.5, h)) * (1.0 - core * 0.5) * post.sky[4].w;
            col = mix(col, horizon, haze * (1.0 - smoothstep(0.0, 0.35, h)) * 0.6);
            c = mix(c, col, a);
            clear = clear * (1.0 - a);
        }
    }
    if (has_sun) {
        let edge = post.sky[3].w;
        let disc = smoothstep(edge - 0.00004, edge + 0.00002, mu);
        c = c + sun_col * post.sky[8].x * disc * clear;
    }
    return c;
}

fn background(uv: vec2<f32>) -> vec3<f32> {
    let kind = i32(post.bg_params.x + 0.5);
    if (kind == 4) {
        return sky(view_dir(uv));
    }
    var t = 0.0;
    if (kind == 1) {
        let a = post.bg_params.y;
        t = clamp(dot(uv - 0.5, vec2<f32>(sin(a), cos(a))) + 0.5, 0.0, 1.0);
    } else if (kind == 2) {
        let aspect = post.bg_params.z;
        let p = (uv - 0.5) * vec2<f32>(aspect, 1.0);
        t = clamp(length(p) / (0.5 * length(vec2<f32>(aspect, 1.0))), 0.0, 1.0);
    }
    let c = mix(post.bg_a.rgb, post.bg_b.rgb, t);
    if (post.fx.w > 0.5) {
        // Legacy: the scene works in raw sRGB values too.
        return c;
    }
    return srgb_to_linear(c);
}

fn hash(p: vec2<f32>, seed: f32) -> f32 {
    var q = fract(vec3<f32>(p.x, p.y, seed) * vec3<f32>(0.1031, 0.1030, 0.0973));
    q = q + dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

@fragment
fn fs_composite(in: VsOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let ca = post.fx.x * 0.006;
    var hdr = textureSample(hdr_tex, samp, uv);
    if (ca > 0.0) {
        let dir = (uv - 0.5) * ca;
        hdr.r = textureSample(hdr_tex, samp, uv + dir).r;
        hdr.b = textureSample(hdr_tex, samp, uv - dir).b;
    }
    if (post.extra.x > 0.5) {
        hdr = mix(hdr, textureSample(dof_tex, samp, uv), textureSample(dof_blend, samp, uv).r);
    }
    let a = clamp(hdr.a, 0.0, 1.0);
    let scene = select(vec3<f32>(0.0), hdr.rgb / max(a, 1e-4), a > 1e-4) * post.extra.z;
    let mapped = tonemap(scene);
    let transparent = i32(post.bg_params.x + 0.5) == 3;
    var color: vec3<f32>;
    var alpha = 1.0;
    if (transparent) {
        color = mapped;
        alpha = a;
    } else {
        color = mix(background(uv), mapped, a);
    }
    let bloom = textureSample(bloom_tex, samp, uv).rgb * post.tm.y;
    let glow = vec3<f32>(1.0) - exp(-bloom);
    color = color + glow * (vec3<f32>(1.0) - color);
    if (transparent) {
        alpha = clamp(max(alpha, max(glow.r, max(glow.g, glow.b))), 0.0, 1.0);
    }
    if (post.extra.y > 0.5) {
        color = grade(color);
    }
    let d = length((uv - 0.5) * vec2<f32>(post.size.x * post.size.w, 1.0)) / length(vec2<f32>(post.size.x * post.size.w, 1.0) * 0.5);
    color = color * mix(1.0, 1.0 - smoothstep(0.35, 1.15, d) * 0.85, post.tm.z);
    if (post.tm.w > 0.0) {
        let n = hash(floor(in.pos.xy), post.fx.y + post.fx.z * 7.0) - 0.5;
        color = color + n * post.tm.w * 0.12 * sqrt(max(color, vec3<f32>(0.0)) + 0.02);
    }
    color = max(color, vec3<f32>(0.0));
    let tk = i32(post.trans.x + 0.5);
    if (tk > 0) {
        var cover = post.trans.y;
        if (tk > 1) {
            // Position along the sweep, 0..1 corner to corner.
            let dir = vec2<f32>(cos(post.trans.z), sin(post.trans.z));
            let s = dot(uv - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5;
            let edge = 0.004;
            if (tk == 2) {
                cover = 1.0 - smoothstep(post.trans.y - edge, post.trans.y + edge, s);
            } else {
                cover = smoothstep(post.trans.y - edge, post.trans.y + edge, s);
            }
        }
        cover = cover * post.trans_color.a;
        color = mix(color, post.trans_color.rgb, cover);
        alpha = mix(alpha, 1.0, cover);
    }
    if (post.fx.w > 0.5) {
        // Legacy (three.js before r152): values were already display values;
        // undo the sRGB encode the output target applies.
        color = srgb_to_linear(min(color, vec3<f32>(1.0)));
    }
    return vec4<f32>(color, alpha);
}
