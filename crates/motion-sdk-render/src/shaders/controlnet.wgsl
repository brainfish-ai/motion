// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.
// Synchronized ControlNet MRT shader: warm sculpted studio clay + cyclorama cove,
// adaptive inverse linear depth, and camera-space normal map.
// WebGL2-compatible: uniform buffers only, no storage buffers or multisampled textures.

const PI: f32 = 3.14159265;

struct ControlNetUniform {
    view: mat4x4<f32>,
    proj: mat4x4<f32>,
    inv_vp: mat4x4<f32>,
    shadow_vp: mat4x4<f32>,
    cam_pos: vec4<f32>,      // xyz camera world pos, w mood (0 Studio, 1 Void, 2 Rembrandt, 3 Noir, 4 Overhead)
    key_dir: vec4<f32>,      // xyz direction TO key light, w inline_tonemap (1.0 on 1x/WebGL2, 0.0 on 4x HDR)
    depth_params: vec4<f32>, // x d_near, y d_span, z shadow_enabled (0/1), w shadow_texel
    viewport: vec4<f32>,     // xy width/height, zw 1/w, 1/h
};

@group(0) @binding(0) var<uniform> u: ControlNetUniform;
@group(0) @binding(1) var shadow_tex: texture_depth_2d;
@group(0) @binding(2) var shadow_samp: sampler_comparison;

struct MrtOut {
    @location(0) clay: vec4<f32>,
    @location(1) depth: vec4<f32>,
    @location(2) normal: vec4<f32>,
};

fn aces_studio(x: vec3<f32>) -> vec3<f32> {
    let v = max(x, vec3<f32>(0.0));
    let a = 2.51;
    let b = 0.03;
    let c = 2.43;
    let d = 0.59;
    let e = 0.14;
    return clamp((v * (a * v + b)) / (v * (c * v + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn linear_to_srgb_vec(c: vec3<f32>) -> vec3<f32> {
    let lo = c * 12.92;
    let hi = 1.055 * pow(max(c, vec3<f32>(0.0031308)), vec3<f32>(1.0 / 2.4)) - 0.055;
    return select(hi, lo, c <= vec3<f32>(0.0031308));
}

fn ign(p: vec2<f32>) -> f32 {
    return fract(52.9829189 * fract(dot(p, vec2<f32>(0.06711056, 0.00583715))));
}

fn studio_finalize(hdr: vec3<f32>, frag_xy: vec2<f32>) -> vec3<f32> {
    let mapped = aces_studio(hdr * 1.05);
    let srgb = linear_to_srgb_vec(mapped);
    let dither = (ign(frag_xy) + ign(frag_xy + vec2<f32>(17.0, 31.0)) - 1.0) / 255.0;
    return clamp(srgb + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn eval_studio_cove(uv: vec2<f32>, mood: u32) -> vec3<f32> {
    // Void backdrop: near-black editorial stage.
    if (mood == 1u) {
        let r2 = dot(uv - vec2<f32>(0.5, 0.56), uv - vec2<f32>(0.5, 0.56));
        return vec3<f32>(0.014, 0.015, 0.018) * (1.0 - 0.35 * clamp(r2 * 1.6, 0.0, 1.0));
    }

    // Studio cyclorama vertical gradient + key pool + subtle vignette.
    let y = clamp(1.0 - uv.y, 0.0, 1.0);
    let d = uv - vec2<f32>(0.5, 0.52);
    let vig = 1.0 - clamp(dot(d, d) * 0.95, 0.0, 0.55);

    var wall_top = vec3<f32>(0.18, 0.19, 0.21);
    var wall_mid = vec3<f32>(0.30, 0.31, 0.33);
    var floor_col = vec3<f32>(0.22, 0.22, 0.23);
    var spot_pos = vec2<f32>(0.52, 0.44);
    var spot_gain = 0.22;

    if (mood == 2u) {
        // Rembrandt: warm chiaroscuro studio sweep.
        wall_top = vec3<f32>(0.08, 0.075, 0.072);
        wall_mid = vec3<f32>(0.17, 0.155, 0.14);
        floor_col = vec3<f32>(0.11, 0.10, 0.095);
        spot_pos = vec2<f32>(0.42, 0.40);
        spot_gain = 0.26;
    } else if (mood == 3u) {
        // Noir: high-contrast cool slate backdrop.
        wall_top = vec3<f32>(0.035, 0.04, 0.05);
        wall_mid = vec3<f32>(0.085, 0.095, 0.115);
        floor_col = vec3<f32>(0.05, 0.055, 0.065);
        spot_pos = vec2<f32>(0.50, 0.38);
        spot_gain = 0.18;
    } else if (mood == 4u) {
        // Overhead: bright softbox cyclorama.
        wall_top = vec3<f32>(0.26, 0.27, 0.29);
        wall_mid = vec3<f32>(0.40, 0.41, 0.43);
        floor_col = vec3<f32>(0.30, 0.31, 0.32);
        spot_pos = vec2<f32>(0.50, 0.32);
        spot_gain = 0.24;
    }

    let cove_t = smoothstep(0.08, 0.48, y);
    let wall_t = smoothstep(0.45, 0.96, y);
    var col = mix(floor_col, wall_mid, cove_t);
    col = mix(col, wall_top, wall_t);

    let sd = uv - spot_pos;
    let spot = exp(-dot(sd, sd) * 5.0) * spot_gain;
    return (col + vec3<f32>(spot * 1.02, spot * 0.98, spot * 0.92)) * vig;
}

struct BackdropOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_backdrop(@builtin(vertex_index) vid: u32) -> BackdropOut {
    let x = select(-1.0, 3.0, vid == 1u);
    let y = select(-1.0, 3.0, vid == 2u);
    var out: BackdropOut;
    out.clip = vec4<f32>(x, y, 1.0, 1.0);
    out.uv = vec2<f32>(x * 0.5 + 0.5, 0.5 - y * 0.5);
    return out;
}

@fragment
fn fs_backdrop(in: BackdropOut) -> MrtOut {
    let mood = u32(u.cam_pos.w + 0.5);
    let hdr = eval_studio_cove(in.uv, mood);
    let clay_rgb = select(hdr, studio_finalize(hdr, in.clip.xy), u.key_dir.w > 0.5);
    var out: MrtOut;
    out.clay = vec4<f32>(clay_rgb, 1.0);
    out.depth = vec4<f32>(0.0, 0.0, 0.0, 1.0);
    out.normal = vec4<f32>(0.5, 0.5, 1.0, 1.0);
    return out;
}

struct VsIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(3) m0: vec4<f32>,
    @location(4) m1: vec4<f32>,
    @location(5) m2: vec4<f32>,
    @location(6) m3: vec4<f32>,
    @location(7) tint: vec4<f32>,
    @location(8) params: vec4<f32>,
};

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) world_n: vec3<f32>,
    @location(2) view_pos: vec3<f32>,
    @location(3) view_n: vec3<f32>,
    @location(4) alpha: f32,
};

@vertex
fn vs_mesh(v: VsIn) -> VsOut {
    let model = mat4x4<f32>(v.m0, v.m1, v.m2, v.m3);
    let world = model * vec4<f32>(v.position, 1.0);
    let s2 = vec3<f32>(dot(v.m0.xyz, v.m0.xyz), dot(v.m1.xyz, v.m1.xyz), dot(v.m2.xyz, v.m2.xyz));
    let wn_raw = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz) * (v.normal / max(s2, vec3<f32>(1e-12)));
    let wn = wn_raw / max(length(wn_raw), 1e-5);
    let vp = u.view * world;
    let vn_raw = (u.view * vec4<f32>(wn, 0.0)).xyz;
    let vn = vn_raw / max(length(vn_raw), 1e-5);

    var out: VsOut;
    out.clip = u.proj * vp;
    out.world_pos = world.xyz;
    out.world_n = wn;
    out.view_pos = vp.xyz;
    out.view_n = vn;
    out.alpha = v.tint.a;
    return out;
}

fn sample_shadow_pcf(world_pos: vec3<f32>, n: vec3<f32>) -> f32 {
    let bias_pos = world_pos + n * 0.018;
    let lp = u.shadow_vp * vec4<f32>(bias_pos, 1.0);
    let ndc = lp.xyz / max(lp.w, 1e-5);
    let uv = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let z = clamp(ndc.z - 0.0012, 0.0, 1.0);
    let texel = max(u.depth_params.w, 1.0 / 2048.0) * 1.65;

    let o0 = vec2<f32>(-0.326, -0.406) * texel;
    let o1 = vec2<f32>(-0.840, -0.074) * texel;
    let o2 = vec2<f32>(-0.696,  0.457) * texel;
    let o3 = vec2<f32>(-0.203,  0.621) * texel;
    let o4 = vec2<f32>( 0.962, -0.195) * texel;
    let o5 = vec2<f32>( 0.473, -0.480) * texel;
    let o6 = vec2<f32>( 0.519,  0.767) * texel;
    let o7 = vec2<f32>( 0.185, -0.893) * texel;

    // Unconditional samples keep control flow uniform for Chrome Tint and WebGL2.
    var acc = 0.0;
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o0, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o1, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o2, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o3, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o4, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o5, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o6, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, clamp(uv + o7, vec2<f32>(0.0), vec2<f32>(1.0)), z);
    let pcf = acc * 0.125;

    let in_bounds = uv.x >= 0.002 && uv.x <= 0.998 && uv.y >= 0.002 && uv.y <= 0.998 && ndc.z >= 0.0 && ndc.z <= 1.0;
    let enabled = u.depth_params.z > 0.5 && in_bounds;
    return select(1.0, pcf, enabled);
}

fn ggx_spec(n: vec3<f32>, v: vec3<f32>, l: vec3<f32>, rough: f32) -> f32 {
    let h = normalize(v + l);
    let ndh = max(dot(n, h), 0.0);
    let ndv = max(dot(n, v), 0.001);
    let ndl = max(dot(n, l), 0.001);
    let a = rough * rough;
    let a2 = a * a;
    let d_denom = ndh * ndh * (a2 - 1.0) + 1.0;
    let d = a2 / (PI * d_denom * d_denom + 1e-5);
    let k = (rough + 1.0) * (rough + 1.0) * 0.125;
    let gv = ndv / (ndv * (1.0 - k) + k);
    let gl = ndl / (ndl * (1.0 - k) + k);
    let vdh = max(dot(v, h), 0.0);
    let f = 0.035 + 0.965 * pow(max(1.0 - vdh, 0.0), 5.0);
    return (d * gv * gl * f) / (4.0 * ndv * ndl + 1e-4);
}

@fragment
fn fs_mesh(in: VsOut, @builtin(front_facing) front: bool) -> MrtOut {
    let shadow = sample_shadow_pcf(in.world_pos, normalize(in.world_n));
    if (in.alpha < 0.05) {
        discard;
    }

    let n_sign = select(-1.0, 1.0, front);
    let n = normalize(in.world_n) * n_sign;
    let vn = normalize(in.view_n) * n_sign;
    let v = normalize(u.cam_pos.xyz - in.world_pos);
    let mood = u32(u.cam_pos.w + 0.5);

    // Sculpted warm clay albedo with subtle upward bounce modulation.
    let clay_base = vec3<f32>(0.68, 0.65, 0.61);

    // Mood-specific studio rig (key, fill, rim, ambient).
    var key_dir = normalize(u.key_dir.xyz);
    var key_col = vec3<f32>(1.95, 1.84, 1.68);
    var fill_dir = normalize(vec3<f32>(-0.72, 0.35, 0.58));
    var fill_col = vec3<f32>(0.42, 0.48, 0.58);
    var rim_dir = normalize(vec3<f32>(-0.25, 0.55, -0.80));
    var rim_col = vec3<f32>(0.85, 0.90, 1.00);
    var amb_sky = vec3<f32>(0.18, 0.20, 0.24);
    var amb_gnd = vec3<f32>(0.10, 0.09, 0.08);

    if (mood == 2u) {
        // Rembrandt: stronger warm key, deeper shadow side.
        key_col = vec3<f32>(2.35, 2.02, 1.65);
        fill_col = vec3<f32>(0.22, 0.26, 0.34);
        rim_col = vec3<f32>(0.75, 0.72, 0.68);
        amb_sky = vec3<f32>(0.10, 0.10, 0.12);
        amb_gnd = vec3<f32>(0.06, 0.05, 0.045);
    } else if (mood == 3u) {
        // Noir: hard cool key + razor rim.
        key_col = vec3<f32>(2.25, 2.30, 2.45);
        fill_col = vec3<f32>(0.12, 0.15, 0.22);
        rim_col = vec3<f32>(1.25, 1.35, 1.55);
        amb_sky = vec3<f32>(0.06, 0.07, 0.09);
        amb_gnd = vec3<f32>(0.03, 0.03, 0.04);
    } else if (mood == 4u) {
        // Overhead: top softbox key + generous bounce.
        key_dir = normalize(vec3<f32>(0.18, 0.95, 0.26));
        key_col = vec3<f32>(2.05, 2.02, 1.98);
        fill_col = vec3<f32>(0.50, 0.52, 0.56);
        amb_sky = vec3<f32>(0.25, 0.26, 0.28);
        amb_gnd = vec3<f32>(0.15, 0.14, 0.13);
    }

    // Wrap diffuse softens studio softbox terminator on sculpted forms.
    let ndl = dot(n, key_dir);
    let wrap_key = max((ndl + 0.18) / 1.18, 0.0);
    let key_diff = clay_base * key_col * (wrap_key * mix(0.28, 1.0, shadow) / PI);

    let fill_diff = clay_base * fill_col * (max((dot(n, fill_dir) + 0.25) / 1.25, 0.0) / PI);
    let rim_ndl = max(dot(n, rim_dir), 0.0);
    let fres = pow(max(1.0 - max(dot(n, v), 0.0), 0.0), 3.2);
    let rim_term = rim_col * (rim_ndl * 0.22 + fres * 0.42);

    // Hemisphere studio ambient + floor bounce.
    let hemi = mix(amb_gnd, amb_sky, n.y * 0.5 + 0.5);
    let amb = clay_base * hemi;

    // Dual-lobe clay sheen (broad satin + subtle studio softbox highlight).
    let spec_broad = ggx_spec(n, v, key_dir, 0.54) * 0.45;
    let spec_tight = ggx_spec(n, v, key_dir, 0.26) * 0.22;
    let spec = key_col * (spec_broad + spec_tight) * max(ndl, 0.0) * shadow;

    let hdr = key_diff + fill_diff + amb + rim_term + spec;
    let clay_rgb = select(hdr, studio_finalize(hdr, in.clip.xy), u.key_dir.w > 0.5);

    // Adaptive ControlNet inverse linear depth: bright near, dark far.
    let view_depth = max(-in.view_pos.z, 0.0);
    let d_near = u.depth_params.x;
    let d_span = max(u.depth_params.y, 0.5);
    let inv_depth = clamp(1.0 - (view_depth - d_near) / d_span, 0.02, 1.0);

    // Camera-space unit normal mapped to [0, 1].
    let enc_n = clamp(vn * 0.5 + 0.5, vec3<f32>(0.0), vec3<f32>(1.0));

    var out: MrtOut;
    out.clay = vec4<f32>(clay_rgb, 1.0);
    out.depth = vec4<f32>(inv_depth, inv_depth, inv_depth, 1.0);
    out.normal = vec4<f32>(enc_n, 1.0);
    return out;
}
