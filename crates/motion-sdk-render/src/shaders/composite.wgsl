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
    // Stylise (see renderer.rs `stylise_uniform`).
    sty: array<vec4<f32>, 9>,
    // Pixel art (see renderer.rs `pixel_uniform`): (size, supersample,
    // levels, dither), (palette length, vote, outline, _), then per palette
    // colour its OKLab and its linear rgb.
    pix: array<vec4<f32>, 66>,
};

@group(0) @binding(0) var<uniform> post: Post;
@group(0) @binding(1) var hdr_tex: texture_2d<f32>;
@group(0) @binding(2) var bloom_tex: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;
@group(0) @binding(4) var dof_tex: texture_2d<f32>;
@group(0) @binding(5) var dof_blend: texture_2d<f32>;
// #if stylise
@group(0) @binding(6) var overlay_tex: texture_2d<f32>;
// #endif
@group(0) @binding(7) var light_tex: texture_2d<f32>;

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
    /*#if neutral*/
    if (mode == 1) { return tm_neutral(c); }
    /*#endif*/
    /*#if aces*/
    if (mode == 2) { return tm_aces(c); }
    /*#endif*/
    /*#if agx*/
    if (mode == 3) { return tm_agx(c); }
    /*#endif*/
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
    /*#if sky*/
    if (kind == 4) {
        return sky(view_dir(uv));
    }
    /*#endif*/
    var t = 0.0;
    /*#if gradient*/
    if (kind == 1) {
        let a = post.bg_params.y;
        t = clamp(dot(uv - 0.5, vec2<f32>(sin(a), cos(a))) + 0.5, 0.0, 1.0);
    } else if (kind == 2) {
        let aspect = post.bg_params.z;
        let p = (uv - 0.5) * vec2<f32>(aspect, 1.0);
        t = clamp(length(p) / (0.5 * length(vec2<f32>(aspect, 1.0))), 0.0, 1.0);
    }
    /*#endif*/
    let c = mix(post.bg_a.rgb, post.bg_b.rgb, t);
    /*#if legacy*/
    if (post.fx.w > 0.5) {
        // Legacy: the scene works in raw sRGB values too.
        return c;
    }
    /*#endif*/
    return srgb_to_linear(c);
}

fn hash(p: vec2<f32>, seed: f32) -> f32 {
    var q = fract(vec3<f32>(p.x, p.y, seed) * vec3<f32>(0.1031, 0.1030, 0.0973));
    q = q + dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

// Shot transition overlay (`Shot.transition`). This stub draws nothing;
// with the `motion-graphics` feature the renderer splices in
// transition.wgsl (kept out of the lean player).
fn transition(uv: vec2<f32>, c: vec4<f32>) -> vec4<f32> {
    return c;
}

// #if stylise
// Line boil: the whole frame is re-traced `boil_fps` times a second with a
// smooth, few-pixel wobble.
fn stylise_uv(uv: vec2<f32>) -> vec2<f32> {
    let amt = post.sty[3].y;
    if (amt <= 0.0) {
        return uv;
    }
    let s = post.sty[3].z;
    let k = post.size.y / 1080.0;
    let p = uv * post.size.xy / (k * 70.0);
    let o = vec2<f32>(vnoise(p + s * 7.13), vnoise(p.yx + vec2<f32>(s * 3.71 + 11.0, 5.3))) - 0.5;
    return uv + o * 2.0 * amt * k * post.size.zw;
}

fn sty_l(uv: vec2<f32>) -> f32 {
    let h = textureSampleLevel(hdr_tex, samp, uv, 0.0);
    return sqrt(max(luma(h.rgb * post.extra.z), 0.0)) + (1.0 - clamp(h.a, 0.0, 1.0)) * 0.25;
}

// One set of hand-drawn strokes at `ang` (rad): width grows with `dark`.
fn sty_strokes(px: vec2<f32>, ang: f32, scale: f32, dark: f32, s: f32) -> f32 {
    let cs = vec2<f32>(cos(ang), sin(ang));
    var q = vec2<f32>(dot(px, cs), dot(px, vec2<f32>(-cs.y, cs.x))) / scale;
    q.y = q.y + (vnoise(vec2<f32>(q.x * 0.06, q.y * 0.3) + s * 1.7) - 0.5) * 0.7;
    let fw = 0.8 / scale;
    let w = dark * 0.42;
    let line = 1.0 - smoothstep(w - fw, w + fw, abs(fract(q.y) - 0.5));
    // Strokes break where the pen lifted.
    let gap = smoothstep(0.18, 0.32, vnoise(vec2<f32>(q.x * 0.09, floor(q.y) * 3.1 + s)));
    return line * gap * step(0.001, dark);
}

fn stylise(uv: vec2<f32>, px_in: vec2<f32>, c_in: vec3<f32>) -> vec3<f32> {
    let st = post.sty[3].w;
    if (st < 0.5) {
        return c_in;
    }
    var c = c_in;
    let k = post.size.y / 1080.0;
    let px = px_in;
    let s = post.sty[3].z;
    let ink = post.sty[4].rgb;
    var lp = sqrt(max(luma(c), 0.0));
    if (post.sty[4].w > 0.0) {
        let g = mix(post.sty[7].rgb, post.sty[8].rgb, smoothstep(0.0, 1.0, lp));
        c = mix(c, g, post.sty[4].w);
        lp = sqrt(max(luma(c), 0.0));
    }
    let levels = post.sty[2].w;
    if (levels >= 2.0) {
        let e = pow(max(c, vec3<f32>(0.0)), vec3<f32>(1.0 / 2.2));
        let dn = (hash2(floor(px / max(k * 1.5, 1.0)) + s * 5.0) - 0.5) * post.sty[7].w;
        c = pow(floor(e * (levels - 1.0) + 0.5 + dn) / (levels - 1.0), vec3<f32>(2.2));
    }
    let ht = post.sty[2].y;
    if (ht > 0.0) {
        let cell = post.sty[2].z * k;
        let r45 = vec2<f32>(px.x + px.y, px.y - px.x) * 0.70710678 / cell;
        let f = fract(r45) - 0.5;
        let r = sqrt(clamp(1.0 - lp, 0.0, 1.0)) * 0.62 * smoothstep(0.95, 0.6, lp);
        let fw = 0.9 / cell;
        let dot_ = 1.0 - smoothstep(r - fw, r + fw, length(f));
        c = mix(c, c * 0.45, dot_ * ht);
    }
    let hatch = post.sty[0].x;
    if (hatch > 0.0) {
        let scale = post.sty[0].y * k;
        let thr = post.sty[0].w;
        let dark = clamp((thr - lp) / max(thr, 1e-3), 0.0, 1.0);
        let thr2 = post.sty[1].x;
        let dark2 = clamp((thr2 - lp) / max(thr2, 1e-3), 0.0, 1.0);
        var ang = post.sty[0].z;
        let follow = post.sty[8].w;
        if (follow > 0.0 && dark > 0.0) {
            // Strokes run along the iso-lines of a wide luminance gradient
            // (around shapes and through their shading).
            let r = scale * 2.5 * post.size.zw;
            let gx = sty_l(uv + vec2<f32>(r.x, 0.0)) - sty_l(uv - vec2<f32>(r.x, 0.0))
                + 0.5 * (sty_l(uv + vec2<f32>(2.0 * r.x, 0.0)) - sty_l(uv - vec2<f32>(2.0 * r.x, 0.0)));
            let gy = sty_l(uv + vec2<f32>(0.0, r.y)) - sty_l(uv - vec2<f32>(0.0, r.y))
                + 0.5 * (sty_l(uv + vec2<f32>(0.0, 2.0 * r.y)) - sty_l(uv - vec2<f32>(0.0, 2.0 * r.y)));
            let gl = length(vec2<f32>(gx, gy));
            let along = atan2(gy, gx) + 1.5707963;
            // Directions are mod pi: turn the base toward the contour the
            // short way round.
            var dlt = along - ang;
            dlt = dlt - 3.14159265 * round(dlt / 3.14159265);
            ang = ang + dlt * follow * smoothstep(0.02, 0.12, gl);
        }
        // Stripes at a per-pixel angle shear apart, so draw the two nearest
        // of six fixed directions and blend (a tonal art map by angle).
        let bin = 3.14159265 / 6.0;
        let fa = ang / bin;
        let a0 = floor(fa);
        let wa = fa - a0;
        var h = mix(sty_strokes(px, a0 * bin, scale, dark, s), sty_strokes(px, (a0 + 1.0) * bin, scale, dark, s + 9.0), smoothstep(0.3, 0.7, wa));
        h = max(h, sty_strokes(px, ang + 1.15, scale * 0.9, dark2, s + 3.0));
        c = mix(c, ink, h * hatch * 0.85);
    }
    let edge = post.sty[1].y;
    if (edge > 0.0) {
        let w = post.sty[1].z * k * post.size.zw;
        let gx = sty_l(uv + vec2<f32>(w.x, 0.0)) - sty_l(uv - vec2<f32>(w.x, 0.0));
        let gy = sty_l(uv + vec2<f32>(0.0, w.y)) - sty_l(uv - vec2<f32>(0.0, w.y));
        let g = length(vec2<f32>(gx, gy)) * (0.75 + 0.5 * vnoise(px / (k * 9.0) + s));
        c = mix(c, ink, smoothstep(0.1, 0.3, g) * edge);
    }
    let paper = post.sty[1].w;
    if (paper > 0.0) {
        let ps = post.sty[2].x * k;
        let blot = fbm(px / (ps * 220.0) + vec2<f32>(3.1, 7.7));
        let fib = vnoise(vec2<f32>(px.x / (ps * 1.6), px.y / (ps * 26.0))) * vnoise(vec2<f32>(px.y / (ps * 1.4), px.x / (ps * 31.0)) + 5.0);
        let grain = hash2(floor(px / max(ps, 1.0)) + s * 17.0);
        let tex = (blot - 0.5) * 0.55 + (fib - 0.25) * 0.35 + (grain - 0.5) * 0.18;
        c = c * (1.0 + tex * paper * 0.7);
        c = mix(c, c * vec3<f32>(1.02, 0.97, 0.87) + vec3<f32>(0.012, 0.01, 0.006), paper * 0.6);
    }
    return max(c, vec3<f32>(0.0));
}

// Light shafts: march from the pixel toward the light through the bright
// parts of the frame.
fn rays(uv: vec2<f32>) -> vec3<f32> {
    let r = post.sty[5];
    if (r.z <= 0.0) {
        return vec3<f32>(0.0);
    }
    let d = (r.xy - uv) * r.w / 40.0;
    var p = uv + d * hash2(uv * post.size.xy);
    var acc = vec3<f32>(0.0);
    var w = 1.0;
    for (var i = 0; i < 40; i = i + 1) {
        let h = textureSampleLevel(hdr_tex, samp, p, 0.0).rgb * post.extra.z;
        acc = acc + max(h - vec3<f32>(post.sty[6].w), vec3<f32>(0.0)) * w;
        w = w * 0.97;
        p = p + d;
    }
    return acc / 40.0 * r.z * post.sty[6].rgb;
}
// #endif

// Everything from the scene texture to the graded colour, for one sample:
// `uv` reads the scene, `guv` the (low-frequency) bloom and light shafts.
fn shade(uv: vec2<f32>, guv: vec2<f32>) -> vec4<f32> {
    var hdr = textureSampleLevel(hdr_tex, samp, uv, 0.0);
    /*#if ca*/
    let ca = post.fx.x * 0.006;
    if (ca > 0.0) {
        let dir = (uv - 0.5) * ca;
        hdr.r = textureSampleLevel(hdr_tex, samp, uv + dir, 0.0).r;
        hdr.b = textureSampleLevel(hdr_tex, samp, uv - dir, 0.0).b;
    }
    /*#endif*/
    /*#if dof*/
    if (post.extra.x > 0.5) {
        hdr = mix(hdr, textureSampleLevel(dof_tex, samp, uv, 0.0), textureSampleLevel(dof_blend, samp, uv, 0.0).r);
    }
    /*#endif*/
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
    /*#if light*/
    // Additive light where nothing covers the background: the scene target
    // weights everything by coverage, so it adds here (screen, like bloom).
    let lit = tonemap(textureSampleLevel(light_tex, samp, uv, 0.0).rgb * post.extra.z) * (1.0 - a);
    if (transparent) {
        let la = max(lit.r, max(lit.g, lit.b));
        color = (color * alpha + lit) / max(alpha + la, 1e-4);
        alpha = min(alpha + la, 1.0);
    } else {
        color = color + lit * (vec3<f32>(1.0) - color);
    }
    /*#endif*/
    /*#if bloom*/
    let bloom = textureSampleLevel(bloom_tex, samp, guv, 0.0).rgb * post.tm.y;
    let glow = vec3<f32>(1.0) - exp(-bloom);
    color = color + glow * (vec3<f32>(1.0) - color);
    if (transparent) {
        alpha = clamp(max(alpha, max(glow.r, max(glow.g, glow.b))), 0.0, 1.0);
    }
    /*#endif*/
    // #if stylise
    /*#if rays*/
    let shafts = vec3<f32>(1.0) - exp(-rays(guv));
    color = color + shafts * (vec3<f32>(1.0) - color);
    /*#endif*/
    // #endif
    /*#if grade*/
    if (post.extra.y > 0.5) {
        color = grade(color);
    }
    /*#endif*/
    return vec4<f32>(color, alpha);
}

// #if stylise
fn pa_oklab(c: vec3<f32>) -> vec3<f32> {
    let l = pow(max(dot(c, vec3<f32>(0.4122214708, 0.5363325363, 0.0514459929)), 0.0), 0.33333334);
    let m = pow(max(dot(c, vec3<f32>(0.2119034982, 0.6806995451, 0.1073969566)), 0.0), 0.33333334);
    let s = pow(max(dot(c, vec3<f32>(0.0883024619, 0.2817188376, 0.6299787005)), 0.0), 0.33333334);
    return vec3<f32>(
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s);
}

// 4x4 Bayer threshold in (0, 1) for an art pixel.
fn pa_bayer(p: vec2<f32>) -> f32 {
    let x = u32(p.x) & 3u;
    let y = u32(p.y) & 3u;
    let d = x ^ y;
    let i = ((d & 1u) << 3u) | ((y & 1u) << 2u) | (d & 2u) | ((y >> 1u) & 1u);
    return (f32(i) + 0.5) / 16.0;
}

// Snap a linear colour to the palette (or to `levels` steps per channel),
// ordered-dithering between the two nearest choices when `dither` > 0.
fn pa_snap(c: vec3<f32>, ap: vec2<f32>, dither: f32) -> vec3<f32> {
    let thr = mix(0.5, pa_bayer(ap), dither);
    let n = i32(post.pix[1].x + 0.5);
    if (n >= 2) {
        let o = pa_oklab(c);
        var d1 = 1e9;
        var d2 = 1e9;
        var i1 = 0;
        var i2 = 0;
        for (var i = 0; i < 32; i = i + 1) {
            if (i >= n) { break; }
            let e = o - post.pix[2 + 2 * i].xyz;
            let d = dot(e, e);
            if (d < d1) {
                d2 = d1;
                i2 = i1;
                d1 = d;
                i1 = i;
            } else if (d < d2) {
                d2 = d;
                i2 = i;
            }
        }
        let c1 = post.pix[3 + 2 * i1].xyz;
        if (dither <= 0.0) {
            return c1;
        }
        let o1 = post.pix[2 + 2 * i1].xyz;
        let seg = post.pix[2 + 2 * i2].xyz - o1;
        let t = clamp(dot(o - o1, seg) / max(dot(seg, seg), 1e-6), 0.0, 1.0);
        return select(c1, post.pix[3 + 2 * i2].xyz, t > thr);
    }
    let levels = post.pix[0].z;
    if (levels >= 2.0) {
        let e = pow(clamp(c, vec3<f32>(0.0), vec3<f32>(1.0)), vec3<f32>(1.0 / 2.2));
        return pow(floor(e * (levels - 1.0) + thr) / (levels - 1.0), vec3<f32>(2.2));
    }
    return c;
}

// One art pixel: `ss` x `ss` samples of the low-resolution scene, voted or
// averaged into a single colour, snapped to the palette and outlined.
// `pos` is the pixel's position in the art grid (`post.size`).
fn pixel_art(pos: vec2<f32>, cen: vec2<f32>) -> vec4<f32> {
    let ss = max(i32(post.pix[0].y + 0.5), 1);
    let g = post.size.xy;
    let ap = floor(pos);
    let dither = post.pix[0].w;
    var cs: array<vec3<f32>, 9>;
    var sum = vec3<f32>(0.0);
    var asum = 0.0;
    for (var j = 0; j < 3; j = j + 1) {
        if (j >= ss) { break; }
        for (var k = 0; k < 3; k = k + 1) {
            if (k >= ss) { break; }
            let suv = (ap + (vec2<f32>(f32(k), f32(j)) + 0.5) / f32(ss)) / g;
            let s = shade(suv, cen);
            cs[j * ss + k] = s.rgb;
            sum = sum + s.rgb;
            asum = asum + s.a;
        }
    }
    let n = ss * ss;
    let quant = post.pix[1].x >= 2.0 || post.pix[0].z >= 2.0;
    var color = sum / f32(n);
    if (post.pix[1].y > 0.5 && dither <= 0.0 && quant && n > 1) {
        for (var i = 0; i < 9; i = i + 1) {
            if (i >= n) { break; }
            cs[i] = pa_snap(cs[i], ap, 0.0);
        }
        var best = 0;
        var best_count = 0;
        for (var i = 0; i < 9; i = i + 1) {
            if (i >= n) { break; }
            var count = 0;
            for (var q = 0; q < 9; q = q + 1) {
                if (q >= n) { break; }
                let e = abs(cs[q] - cs[i]);
                count = count + select(0, 1, max(e.x, max(e.y, e.z)) < 1e-4);
            }
            if (count > best_count) {
                best_count = count;
                best = i;
            }
        }
        color = cs[best];
    } else {
        color = pa_snap(color, ap, dither);
    }
    let cover = asum / f32(n);
    let outline = post.pix[1].z;
    if (outline > 0.0 && textureSampleLevel(hdr_tex, samp, cen, 0.0).a >= 0.5) {
        let h = 1.0 / g;
        var edge = false;
        for (var i = 0; i < 4; i = i + 1) {
            let step_ = select(vec2<f32>(h.x, 0.0), vec2<f32>(0.0, h.y), i >= 2) * select(1.0, -1.0, (i & 1) == 1);
            let q = cen + step_;
            let inside = all(q > vec2<f32>(0.0)) && all(q < vec2<f32>(1.0));
            if (inside && textureSampleLevel(hdr_tex, samp, q, 0.0).a < 0.5) {
                edge = true;
            }
        }
        if (edge) {
            let ink = max(color * 0.4, vec3<f32>(0.02));
            color = mix(color, ink, outline);
        }
    }
    return vec4<f32>(color, cover);
}
// #endif

@fragment
fn fs_composite(in: VsOut) -> @location(0) vec4<f32> {
    // Lines between /*#if x*/ and /*#endif*/ are kept only when the effect
    // is on (see `composite_source`): a software rasterizer pays for every
    // branch of an uber-shader on every pixel.
    // #if stylise
    /*#if boil*/
    let uv = stylise_uv(in.uv);
    /*#else*/
    let uv = in.uv;
    /*#endif*/
    /*#if pixel*/
    let pa = pixel_art(in.pos.xy, uv);
    var color = pa.rgb;
    var alpha = pa.a;
    /*#else*/
    let sc = shade(uv, uv);
    var color = sc.rgb;
    var alpha = sc.a;
    /*#endif*/
    // #else
    let uv = in.uv;
    let sc = shade(uv, uv);
    var color = sc.rgb;
    var alpha = sc.a;
    // #endif
    // #if stylise
    /*#if stylise*/
    color = stylise(uv, in.pos.xy, color);
    /*#endif*/
    // #endif
    /*#if vignette*/
    let d = length((uv - 0.5) * vec2<f32>(post.size.x * post.size.w, 1.0)) / length(vec2<f32>(post.size.x * post.size.w, 1.0) * 0.5);
    color = color * mix(1.0, 1.0 - smoothstep(0.35, 1.15, d) * 0.85, post.tm.z);
    /*#endif*/
    /*#if grain*/
    if (post.tm.w > 0.0) {
        let n = hash(floor(in.pos.xy), post.fx.y + post.fx.z * 7.0) - 0.5;
        color = color + n * post.tm.w * 0.12 * sqrt(max(color, vec3<f32>(0.0)) + 0.02);
    }
    /*#endif*/
    color = max(color, vec3<f32>(0.0));
    // #if stylise
    /*#if overlay*/
    // Overlay nodes: crisp over the stylised, vignetted, grained frame.
    let o = textureSampleLevel(overlay_tex, samp, in.uv, 0.0);
    let oa = clamp(o.a, 0.0, 1.0);
    if (oa > 1e-4) {
        var oc = tonemap(o.rgb / oa * post.extra.z);
        if (post.extra.y > 0.5) {
            oc = grade(oc);
        }
        color = mix(color, oc, oa);
        alpha = max(alpha, oa);
    }
    /*#endif*/
    // #endif
    /*#if transition*/
    let tc = transition(uv, vec4<f32>(color, alpha));
    color = tc.rgb;
    alpha = tc.a;
    /*#endif*/
    /*#if legacy*/
    if (post.fx.w > 0.5) {
        // Legacy (three.js before r152): values were already display values;
        // undo the sRGB encode the output target applies.
        color = srgb_to_linear(min(color, vec3<f32>(1.0)));
    }
    /*#endif*/
    return vec4<f32>(color, alpha);
}
