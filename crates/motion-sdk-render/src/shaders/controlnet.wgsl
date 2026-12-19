// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.
// Synchronized ControlNet MRT shader: neutral clay actors on a charcoal studio
// cyclorama (set geometry folds into the cyc with a key pool, PCF shadows and
// soft contact occlusion), actor-prioritized inverse linear depth matte, and
// camera-space normal map.
// WebGL2-compatible: uniform buffers only, no storage buffers or multisampled textures.

const PI: f32 = 3.14159265;
const MAX_FEET: u32 = 8u;
const MAX_BODIES: u32 = 4u;

struct ControlNetUniform {
    view: mat4x4<f32>,
    proj: mat4x4<f32>,
    inv_vp: mat4x4<f32>,
    shadow_vp: mat4x4<f32>,
    cam_pos: vec4<f32>,      // xyz camera world pos, w mood (0 Studio, 1 Void, 2 Rembrandt, 3 Noir, 4 Overhead)
    key_dir: vec4<f32>,      // xyz direction TO key light, w inline_tonemap (1.0 on 1x/WebGL2, 0.0 on 4x HDR)
    depth_params: vec4<f32>, // x actor near, y actor span, z shadow_enabled (0/1), w shadow_texel
    scene_depth: vec4<f32>,  // x scene near, y scene span, z depth mode (0 matte, 1 raw)
    shadow_tile: vec4<f32>,  // xy atlas offset, z atlas scale of the cascade in shadow_vp
    stage: vec4<f32>,        // xyz actors' centre on the ground, w key pool radius
    viewport: vec4<f32>,     // xy width/height, zw 1/w, 1/h
    feet: array<vec4<f32>, 8>,   // xyz ankle world pos, w contact radius (0 = unused)
    bodies: array<vec4<f32>, 4>, // xyz pelvis world pos, w occlusion radius (0 = unused)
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

struct Cyc {
    top: vec3<f32>,
    horizon: vec3<f32>,
    pool: vec3<f32>,
};

// Linear (pre-tonemap) cyclorama tones per mood: dark sweep top, mid-gray
// horizon, and the lit floor pool under the actors.
fn cyc_palette(mood: u32) -> Cyc {
    var c: Cyc;
    c.top = vec3<f32>(0.036, 0.037, 0.040);
    c.horizon = vec3<f32>(0.105, 0.106, 0.110);
    c.pool = vec3<f32>(0.235, 0.234, 0.232);
    if (mood == 1u) {
        c.top = vec3<f32>(0.004, 0.004, 0.005);
        c.horizon = vec3<f32>(0.014, 0.014, 0.016);
        c.pool = vec3<f32>(0.050, 0.050, 0.052);
    } else if (mood == 2u) {
        c.top = vec3<f32>(0.012, 0.010, 0.009);
        c.horizon = vec3<f32>(0.050, 0.044, 0.038);
        c.pool = vec3<f32>(0.160, 0.140, 0.118);
    } else if (mood == 3u) {
        c.top = vec3<f32>(0.006, 0.007, 0.010);
        c.horizon = vec3<f32>(0.026, 0.030, 0.038);
        c.pool = vec3<f32>(0.100, 0.110, 0.130);
    } else if (mood == 4u) {
        c.top = vec3<f32>(0.070, 0.072, 0.076);
        c.horizon = vec3<f32>(0.170, 0.172, 0.176);
        c.pool = vec3<f32>(0.330, 0.330, 0.334);
    }
    return c;
}

fn vignette(frag_xy: vec2<f32>) -> f32 {
    let uv = frag_xy * u.viewport.zw;
    let d = (uv - vec2<f32>(0.5, 0.48)) * vec2<f32>(1.0, 0.85);
    return 1.0 - clamp(dot(d, d) * 1.25, 0.0, 0.45);
}

struct BackdropOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_backdrop(@builtin(vertex_index) vid: u32) -> BackdropOut {
    let x = select(-1.0, 3.0, vid == 1u);
    let y = select(-1.0, 3.0, vid == 2u);
    var out: BackdropOut;
    out.clip = vec4<f32>(x, y, 1.0, 1.0);
    out.ndc = vec2<f32>(x, y);
    return out;
}

@fragment
fn fs_backdrop(in: BackdropOut) -> MrtOut {
    let mood = u32(u.cam_pos.w + 0.5);
    let pal = cyc_palette(mood);
    // Sweep by the view ray's elevation so the backdrop's horizon meets the
    // set floor's far fade whatever the camera tilt.
    let far_h = u.inv_vp * vec4<f32>(in.ndc, 1.0, 1.0);
    let dir = normalize(far_h.xyz / max(far_h.w, 1e-6) - u.cam_pos.xyz);
    let up_t = smoothstep(0.0, 0.6, dir.y);
    let down_t = smoothstep(0.0, -0.6, dir.y);
    var col = mix(pal.horizon, pal.top, up_t);
    col = mix(col, pal.horizon * 1.15, down_t);
    let hdr = col * vignette(in.clip.xy);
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

fn shadow_atlas(uv01: vec2<f32>) -> vec2<f32> {
    return u.shadow_tile.xy + clamp(uv01, vec2<f32>(0.001), vec2<f32>(0.999)) * u.shadow_tile.z;
}

fn sample_shadow_pcf(world_pos: vec3<f32>, n: vec3<f32>) -> f32 {
    let bias_pos = world_pos + n * 0.018;
    let lp = u.shadow_vp * vec4<f32>(bias_pos, 1.0);
    let ndc = lp.xyz / max(lp.w, 1e-5);
    let uv01 = vec2<f32>(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
    let z = clamp(ndc.z - 0.0012, 0.0, 1.0);
    let tile_scale = max(u.shadow_tile.z, 1e-3);
    let texel = max(u.depth_params.w, 1.0 / 2048.0) * 1.65 / tile_scale;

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
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o0), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o1), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o2), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o3), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o4), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o5), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o6), z);
    acc += textureSampleCompare(shadow_tex, shadow_samp, shadow_atlas(uv01 + o7), z);
    let pcf = acc * 0.125;

    // Fade to lit towards the tile edge so the map's footprint never shows.
    let edge = min(min(uv01.x, 1.0 - uv01.x), min(uv01.y, 1.0 - uv01.y));
    let in_bounds = ndc.z >= 0.0 && ndc.z <= 1.0;
    let weight = select(0.0, smoothstep(0.0, 0.08, edge), u.depth_params.z > 0.5 && in_bounds);
    return mix(1.0, pcf, weight);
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

// Soft occlusion on the set from planted feet (tight, strong) and from each
// actor's body mass (wide, gentle), fading as the surface drops away below.
fn contact_occlusion(p: vec3<f32>, n: vec3<f32>) -> f32 {
    let facing_up = smoothstep(0.2, 0.7, n.y);
    var occ = 0.0;
    for (var i = 0u; i < MAX_FEET; i = i + 1u) {
        let f = u.feet[i];
        let d = p - f.xyz;
        let r = max(f.w, 1e-3);
        let horiz = dot(d.xz, d.xz) / (r * r);
        let lift = clamp(1.0 - (-d.y - 0.07) / 0.30, 0.0, 1.0);
        let below = select(0.0, 1.0, d.y < 0.05);
        occ = max(occ, exp(-horiz) * lift * below * select(0.0, 0.72, f.w > 0.0));
    }
    for (var i = 0u; i < MAX_BODIES; i = i + 1u) {
        let b = u.bodies[i];
        let d = p - b.xyz;
        let r = max(b.w, 1e-3);
        let horiz = dot(d.xz, d.xz) / (r * r);
        let lift = clamp(1.0 - (-d.y - 0.6) / 1.2, 0.0, 1.0);
        occ = max(occ, exp(-horiz) * lift * select(0.0, 0.42, b.w > 0.0));
    }
    return 1.0 - occ * facing_up;
}

fn shade_mesh(in: VsOut, front: bool, actor: bool) -> MrtOut {
    let shadow = sample_shadow_pcf(in.world_pos, normalize(in.world_n));
    if (in.alpha < 0.05) {
        discard;
    }

    let n_sign = select(-1.0, 1.0, front);
    let n = normalize(in.world_n) * n_sign;
    let vn = normalize(in.view_n) * n_sign;
    let v = normalize(u.cam_pos.xyz - in.world_pos);
    let mood = u32(u.cam_pos.w + 0.5);

    // Mood-specific studio rig (key, fill, rim, ambient).
    var key_dir = normalize(u.key_dir.xyz);
    var key_col = vec3<f32>(1.95, 1.90, 1.82);
    var fill_dir = normalize(vec3<f32>(-0.72, 0.35, 0.58));
    var fill_col = vec3<f32>(0.40, 0.42, 0.46);
    var rim_dir = normalize(vec3<f32>(-0.25, 0.55, -0.80));
    var rim_col = vec3<f32>(0.95, 0.97, 1.00);
    var amb_sky = vec3<f32>(0.15, 0.155, 0.165);
    var amb_gnd = vec3<f32>(0.07, 0.07, 0.07);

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

    let ndl = dot(n, key_dir);
    var hdr: vec3<f32>;
    if (actor) {
        // Neutral matte-gray clay: wrapped softbox key, cool fill, crisp rim.
        let clay_base = vec3<f32>(0.70, 0.695, 0.685);
        let wrap_key = max((ndl + 0.18) / 1.18, 0.0);
        let key_diff = clay_base * key_col * (wrap_key * mix(0.30, 1.0, shadow) / PI);
        let fill_diff = clay_base * fill_col * (max((dot(n, fill_dir) + 0.25) / 1.25, 0.0) / PI);
        let rim_ndl = max(dot(n, rim_dir), 0.0);
        let fres = pow(max(1.0 - max(dot(n, v), 0.0), 0.0), 3.0);
        let rim_term = rim_col * (rim_ndl * 0.20 + fres * 0.34);
        let amb = clay_base * mix(amb_gnd, amb_sky, n.y * 0.5 + 0.5);
        let spec_broad = ggx_spec(n, v, key_dir, 0.55) * 0.26;
        let spec_tight = ggx_spec(n, v, key_dir, 0.28) * 0.11;
        let spec = key_col * (spec_broad + spec_tight) * max(ndl, 0.0) * shadow;
        hdr = key_diff + fill_diff + amb + rim_term + spec;
    } else {
        // Set geometry folds into the cyclorama: floors take the key pool
        // around the actors and fade to the horizon tone; walls continue
        // that tone at their base and darken with height, so the
        // floor/wall seam reads as a sweep rather than a hard corner.
        let pal = cyc_palette(mood);
        let dxz = in.world_pos.xz - u.stage.xz;
        let pool = exp(-dot(dxz, dxz) / max(u.stage.w * u.stage.w, 1e-3));
        let floor_w = smoothstep(0.35, 0.85, n.y);
        let floor_col = mix(pal.horizon, pal.pool, pool);
        let rise = smoothstep(0.0, 4.5, in.world_pos.y - u.stage.y);
        let wall_col = mix(pal.horizon, pal.top, rise)
            * (0.88 + 0.12 * max((ndl + 0.3) / 1.3, 0.0));
        let base = mix(wall_col, floor_col, floor_w);
        // Cast shadows stay soft so they ground the actors without
        // competing with them; contact occlusion carries the planting.
        let lit = mix(0.62, 1.0, shadow);
        hdr = base * lit * contact_occlusion(in.world_pos, n) * vignette(in.clip.xy);
    }
    let clay_rgb = select(hdr, studio_finalize(hdr, in.clip.xy), u.key_dir.w > 0.5);

    // Inverse linear depth, near bright. Matte: actors fill the upper band
    // over their own extent and the set recedes in the lower band; raw: one
    // ramp over the whole scene.
    let view_depth = max(-in.view_pos.z, 0.0);
    let inv_scene = clamp(1.0 - (view_depth - u.scene_depth.x) / max(u.scene_depth.y, 0.1), 0.0, 1.0);
    let inv_actor = clamp(1.0 - (view_depth - u.depth_params.x) / max(u.depth_params.y, 0.1), 0.0, 1.0);
    let matte = select(mix(0.03, 0.40, inv_scene), mix(0.50, 1.0, inv_actor), actor);
    let raw = max(inv_scene, 0.02);
    let d = select(matte, raw, u.scene_depth.z > 0.5);

    // Camera-space unit normal mapped to [0, 1].
    let enc_n = clamp(vn * 0.5 + 0.5, vec3<f32>(0.0), vec3<f32>(1.0));

    var out: MrtOut;
    out.clay = vec4<f32>(clay_rgb, 1.0);
    out.depth = vec4<f32>(d, d, d, 1.0);
    out.normal = vec4<f32>(enc_n, 1.0);
    return out;
}

@fragment
fn fs_mesh_actor(in: VsOut, @builtin(front_facing) front: bool) -> MrtOut {
    return shade_mesh(in, front, true);
}

@fragment
fn fs_mesh_set(in: VsOut, @builtin(front_facing) front: bool) -> MrtOut {
    return shade_mesh(in, front, false);
}
