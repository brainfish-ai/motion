// Final pass: background, tone mapping, bloom, vignette, grain, chromatic aberration.

struct Post {
    bg_a: vec4<f32>,      // sRGB
    bg_b: vec4<f32>,      // sRGB
    bg_params: vec4<f32>, // kind (0 solid, 1 linear, 2 radial, 3 transparent), angle (rad), aspect, _
    tm: vec4<f32>,        // tone map (0 none, 1 neutral, 2 aces, 3 agx), bloom, vignette, grain
    fx: vec4<f32>,        // chromatic aberration, seed, frame, legacy color management
    size: vec4<f32>,      // width, height, 1/width, 1/height
};

@group(0) @binding(0) var<uniform> post: Post;
@group(0) @binding(1) var hdr_tex: texture_2d<f32>;
@group(0) @binding(2) var bloom_tex: texture_2d<f32>;
@group(0) @binding(3) var samp: sampler;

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

fn background(uv: vec2<f32>) -> vec3<f32> {
    let kind = i32(post.bg_params.x + 0.5);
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
    let a = clamp(hdr.a, 0.0, 1.0);
    let scene = select(vec3<f32>(0.0), hdr.rgb / max(a, 1e-4), a > 1e-4);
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
    let d = length((uv - 0.5) * vec2<f32>(post.size.x * post.size.w, 1.0)) / length(vec2<f32>(post.size.x * post.size.w, 1.0) * 0.5);
    color = color * mix(1.0, 1.0 - smoothstep(0.35, 1.15, d) * 0.85, post.tm.z);
    if (post.tm.w > 0.0) {
        let n = hash(floor(in.pos.xy), post.fx.y + post.fx.z * 7.0) - 0.5;
        color = color + n * post.tm.w * 0.12 * sqrt(max(color, vec3<f32>(0.0)) + 0.02);
    }
    color = max(color, vec3<f32>(0.0));
    if (post.fx.w > 0.5) {
        // Legacy (three.js before r152): values were already display values;
        // undo the sRGB encode the output target applies.
        color = srgb_to_linear(min(color, vec3<f32>(1.0)));
    }
    return vec4<f32>(color, alpha);
}
