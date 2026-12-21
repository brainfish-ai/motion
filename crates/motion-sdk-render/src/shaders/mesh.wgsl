// PBR mesh pass: GGX direct lighting, procedural studio environments,
// clearcoat, thin-film iridescence and transmission approximations.
// WebGL2-compatible: uniform buffers only, no storage buffers.

const PI: f32 = 3.14159265;
const MAX_LIGHTS: u32 = 8u;
const MAX_MATERIALS: u32 = 128u;
const EMISSIVE_SCALE: f32 = 0.22;
const MAX_TEX_SLOTS: u32 = 64u;

struct Light {
    pos_type: vec4<f32>,  // xyz position, w type (1 directional, 2 point, 3 spot, 4 hemisphere)
    dir_range: vec4<f32>, // xyz direction of travel, w range (0 = infinite)
    color: vec4<f32>,     // rgb linear * intensity
    cone: vec4<f32>,      // cos outer, cos inner
};

struct Frame {
    view_proj: mat4x4<f32>,
    cam_pos: vec4<f32>,   // xyz, time
    ambient: vec4<f32>,   // rgb ambient irradiance, env kind
    env: vec4<f32>,       // env intensity, light count, fog density, light scale
    fog_color: vec4<f32>,
    shadow_mat: mat4x4<f32>,
    shadow: vec4<f32>,    // enabled, light index, texel size, depth bias
    style: vec4<f32>,     // shadow softness, shadow strength, fog scatter, MSAA samples (face) | wind amount
    lights: array<Light, MAX_LIGHTS>,
    water: vec4<f32>,     // 1/width, 1/height, mode (1 reflect, 2 mirrored pass), level
    cascades: array<mat4x4<f32>, 3>, // shadow matrices of cascades 1..3
    cascade_texel: vec4<f32>,        // world size of a shadow texel per cascade
    sky: array<vec4<f32>, 5>,        // sky env: zenith, horizon + fog height, ground + fog falloff, sun dir + glow, sun colour
    rim: array<vec4<f32>, 2>,        // open water: centre xz, x axis xz; 1/half size, on, wind speed
    // #if face
    aux: vec4<f32>,                  // wind amount
    // #endif
    // #if print
    pfx: array<vec4<f32>, 3>,        // [light_size, fog_start, fog_max_op, fog_shafts], [fog_h, fog_hf, aniso, has_h], [shaft_rgb, _]
    // #endif
};

struct Material {
    base: vec4<f32>,     // linear rgb, opacity
    pbr: vec4<f32>,      // metalness, roughness, transmission, ior
    extra: vec4<f32>,    // clearcoat, iridescence, unlit, shading (0 pbr, 1 flat, n>=2 toon bands)
    emissive: vec4<f32>, // linear rgb, intensity
    outline: vec4<f32>,  // rgb, width (0 = none)
    tex: vec4<f32>,      // map slot, emissive map slot (-1 none), additive, occlusion + 1 (uv1) + 128 * (alpha map + 1)
    water: vec4<f32>,    // waves (-1 not water), scale, speed, reflect
    layer: vec4<f32>,    // sheen rgb (packed, 0 none), sheen|clearcoat roughness (packed), specular, specular rgb (packed)
};

// One texture map: a 2x3 UV matrix (rows u, v) and its array layer.
struct TexSlot {
    u: vec4<f32>, // row 0, layer
    v: vec4<f32>, // row 1, flags (1 legacy colour, 2 clamp to the edge)
};

struct TexSlots {
    s: array<TexSlot, MAX_TEX_SLOTS>,
};

struct Materials {
    m: array<Material, MAX_MATERIALS>,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> materials: Materials;
@group(0) @binding(2) var shadow_map: texture_depth_2d;
@group(0) @binding(3) var shadow_samp: sampler_comparison;
@group(0) @binding(5) var<uniform> tex_slots: TexSlots;
@group(0) @binding(6) var tex_array: texture_2d_array<f32>;
@group(0) @binding(7) var tex_samp: sampler;
@group(0) @binding(8) var refl_tex: texture_2d<f32>;
// Textures with a `size` above 1024 (slot flag 4).
@group(0) @binding(9) var tex_array_hi: texture_2d_array<f32>;
// Anisotropic sampler for the large array (close-up atlases).
@group(0) @binding(10) var tex_samp_hi: sampler;
// #if print
struct PrintMat {
    // Cel: x = mode (0 off, 1 custom cel), y = softness, z = thr0 (<0 none), w = thr1 (<0 none)
    cel_a: vec4<f32>,
    // Cel: x = thr2 (<0 none), y = spec_cutoff, z = spec_strength, w = spec_power
    cel_b: vec4<f32>,
    // Cel: x = rim_strength, y = rim_threshold, z = ramp_count (0, 2..4), w = has_shadow_color
    cel_c: vec4<f32>,
    // Cel packed RGBs: x = ramp0/shadow, y = ramp1, z = ramp2, w = ramp3
    cel_col: vec4<f32>,
    // Non-water hidden-line: x = mode (0 off, 1 grid, 2 edges, 3 blueprint), y = width, z = glow, w = has_back
    // Water wet-street:      x = roughness_stretch, y = ripples, z = puddles, w = 0
    hl_a: vec4<f32>,
    // Hidden-line: x = div_u, y = div_v, z = dash_on, w = dash_gap
    hl_b: vec4<f32>,
    // Packed RGBs: x = hl_color, y = hl_fill, z = hl_back_color, w = rim_color
    hl_col: vec4<f32>,
};
struct PrintMaterials {
    m: array<PrintMat, MAX_MATERIALS>,
};
@group(0) @binding(15) var<uniform> print_mats: PrintMaterials;
// dpdx(n) + dpdy(n) for the cel branch in matte(), set by fs_matte while
// control flow is still uniform (Tint rejects derivatives inside branches
// on per-material values).
var<private> cel_dn: vec3<f32>;

// Concentric animated raindrop ripples on a horizontal XZ wet surface.
fn rain_ripple_grad(p: vec2<f32>, t: f32) -> vec2<f32> {
    let q = p * 1.45;
    let base = floor(q);
    var g = vec2<f32>(0.0);
    for (var dy = -1; dy <= 1; dy = dy + 1) {
        for (var dx = -1; dx <= 1; dx = dx + 1) {
            let cell = base + vec2<f32>(f32(dx), f32(dy));
            let h1 = fract(sin(dot(cell, vec2<f32>(127.1, 311.7))) * 43758.5453);
            let h2 = fract(sin(dot(cell, vec2<f32>(269.5, 183.3))) * 43758.5453);
            let h3 = fract(sin(dot(cell, vec2<f32>(419.2, 371.9))) * 43758.5453);
            let age = fract(t * (0.65 + 0.45 * h3) + h1);
            let center = cell + vec2<f32>(0.18 + 0.64 * h2, 0.18 + 0.64 * h3);
            let d = q - center;
            let dist = length(d);
            let radius = age * 0.52;
            let band = dist - radius;
            let env = exp(-band * band * 160.0) * (1.0 - age) * (1.0 - age) * smoothstep(0.02, 0.08, dist);
            let wave = cos(band * 46.0) * env;
            g = g + (d / max(dist, 1e-4)) * wave;
        }
    }
    return g;
}

fn wet_puddle_mask(p: vec2<f32>) -> f32 {
    let q = p * 0.35;
    let a = sin(q.x * 1.7 + cos(q.y * 1.3)) * 0.5 + 0.5;
    let b = cos(q.y * 2.3 - sin(q.x * 2.1 + 1.4)) * 0.5 + 0.5;
    return smoothstep(0.32, 0.68, a * 0.55 + b * 0.45);
}
// #endif

// #if fur
struct FurMat {
    // x = mode (0 off, 1 shell fur, 2 fin fur), y = density, z = rim_sheen, w = wind_strength
    a: vec4<f32>,
    // xyz = wind_dir, w = wind_speed
    b: vec4<f32>,
    // rgb = root_color (linear), w = 0
    root_col: vec4<f32>,
    // rgb = tip_color (linear), w = 0
    tip_col: vec4<f32>,
};
struct FurMaterials {
    m: array<FurMat, MAX_MATERIALS>,
};
@group(0) @binding(16) var<uniform> fur_mats: FurMaterials;

fn fur_hash2(p: vec2<f32>) -> vec2<f32> {
    let q = vec2<f32>(dot(p, vec2<f32>(127.1, 311.7)), dot(p, vec2<f32>(269.5, 183.3)));
    return fract(sin(q) * 43758.5453);
}

fn fur_wind_offset(world_p: vec3<f32>, uv1: vec2<f32>, fm: FurMat) -> vec3<f32> {
    if (fm.a.x < 0.5) {
        return vec3<f32>(0.0);
    }
    let h = clamp(uv1.x, 0.0, 1.0);
    let h2 = h * h;
    let t = frame.cam_pos.w * fm.b.w;
    let ph = uv1.y * 6.2831853 + world_p.x * 4.5 + world_p.y * 3.2;
    let gust = 0.52 + 0.32 * sin(t + ph) + 0.16 * sin(t * 2.37 - ph * 1.6);
    let flutter = 0.22 * cos(t * 3.9 + ph * 2.1);
    let wdir = fm.b.xyz;
    let perp = vec3<f32>(-wdir.z, 0.25, wdir.x);
    return (wdir * gust + perp * flutter) * (fm.a.w * h2) + vec3<f32>(0.0, -0.006 * h2, 0.0);
}
// #endif

// Water surface normal: four travelling waves, each shorter and faster.
fn water_normal(p: vec2<f32>, w: vec4<f32>, dist: f32) -> vec3<f32> {
    let t = frame.cam_pos.w * w.z;
    let q = p / max(w.y, 0.01) * 6.2831853;
    var dirs = array<vec2<f32>, 4>(
        vec2<f32>(0.8, 0.6), vec2<f32>(-0.6, 0.8), vec2<f32>(0.96, -0.28), vec2<f32>(-0.2, -0.98));
    var g = vec2<f32>(0.0);
    var amp = 1.0;
    var freq = 1.0;
    for (var i = 0; i < 4; i = i + 1) {
        let d = dirs[i];
        let ph = dot(d, q) * freq + t * sqrt(freq) * 1.3 + f32(i) * 1.7;
        g = g + d * cos(ph) * amp * freq;
        amp = amp * 0.55;
        freq = freq * 1.9;
    }
    // Calmer with distance (in wavelengths), so far water does not alias.
    let k = w.x * 0.18 / (1.0 + dist / (max(w.y, 0.01) * 12.0));
    return normalize(vec3<f32>(-g.x * k, 1.0, -g.y * k));
}

// In the mirrored pass, drop what lies under the water (and the water itself).
fn mirror_clip(y: f32, water: f32) -> bool {
    return frame.water.z > 1.5 && (y < frame.water.w - 0.02 || water >= 0.0);
}

// One layer of the small array, or of the large one (flag 4).
fn sample_layer(st: vec2<f32>, layer: i32, dx: vec2<f32>, dy: vec2<f32>, flags: u32) -> vec4<f32> {
    if ((flags & 4u) != 0u) {
        return textureSampleGrad(tex_array_hi, tex_samp_hi, st, layer, dx, dy);
    }
    return textureSampleGrad(tex_array, tex_samp, st, layer, dx, dy);
}

// Material tex.w holds two slots: occlusion map (uv1) and alpha map.
fn occlusion_slot(w: f32) -> f32 {
    return f32(u32(w) & 127u) - 1.0;
}

fn alpha_slot(w: f32) -> f32 {
    return f32(u32(w) >> 7u) - 1.0;
}

// A data map's texel as stored (normal and metal/rough maps): the texture
// array decodes sRGB when sampling and `sample_map` re-encodes data maps
// with pow(1/2.2); undo that and apply the exact sRGB curve instead.
fn data_texel(c: vec3<f32>) -> vec3<f32> {
    let l = pow(max(c, vec3<f32>(0.0)), vec3<f32>(2.2));
    return select(1.055 * pow(l, vec3<f32>(1.0 / 2.4)) - 0.055, l * 12.92, l <= vec3<f32>(0.0031308));
}

// Sample texture slot `slot` (white when < 0). Explicit gradients, so it is
// safe in non-uniform control flow; take duv_dx/duv_dy at the top of the
// fragment shader. Linear colour unless the material is legacy. `inst` is
// the instance's flags (`params.w`), which carry the camera's direction
// around it for angle-keyed flipbooks.
fn sample_map(slot: f32, uv: vec2<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>, inst: f32) -> vec4<f32> {
    if (slot < 0.0) {
        return vec4<f32>(1.0);
    }
    let t = tex_slots.s[min(u32(slot + 0.5), MAX_TEX_SLOTS - 1u)];
    var m = mat2x2<f32>(vec2<f32>(t.u.x, t.v.x), vec2<f32>(t.u.y, t.v.y));
    var cell = vec2<f32>(0.0);
    /*#if flipbook*/
    // Flipbook slots (mode 1 time, 2 angle): u = (1/columns, fps, offset,
    // layer), v = (start * 4097 + frames, 1/rows, offset, flags).
    let fb = u32(t.v.w + 0.5);
    let mode = (fb >> 3u) & 3u;
    if (mode != 0u) {
        m = mat2x2<f32>(vec2<f32>(t.u.x, 0.0), vec2<f32>(0.0, t.v.y));
        let start = floor(t.v.x / 4097.0);
        let n = max(t.v.x - start * 4097.0, 1.0);
        var f = start + floor(frame.cam_pos.w * t.u.y);
        if (mode == 2u) {
            f = floor(f32(u32(inst) >> 4u) / 4096.0 * n + 0.5);
        }
        f = f - n * floor(f / n);
        let cols = f32(((fb >> 5u) & 63u) + 1u);
        let row = floor(f / cols);
        cell = vec2<f32>((f - row * cols) * t.u.x, row * t.v.y);
    }
    /*#endif*/
// #if motion-graphics
    var st = m * uv + vec2<f32>(t.u.z, t.v.z) + cell;
    let flags = u32(t.v.w + 0.5) & 7u;
    // Generated gradients don't tile: hold samples half a texel inside the
    // edge, so filtering never blends in the far side. Trilinear filtering
    // also reads the next coarser mip, whose half texel is one pixel's
    // footprint.
    if ((flags & 2u) != 0u) {
        let h = max(max(length(m * duv_dx), length(m * duv_dy)), 0.5 / 1024.0);
        st = clamp(st, vec2<f32>(h), vec2<f32>(1.0 - h));
    }
    var c = sample_layer(st, i32(t.u.w + 0.5), m * duv_dx, m * duv_dy, flags);
    if ((flags & 1u) != 0u) {
// #else
    let st = m * uv + vec2<f32>(t.u.z, t.v.z) + cell;
    let flags = u32(t.v.w + 0.5) & 7u;
    var c = sample_layer(st, i32(t.u.w + 0.5), m * duv_dx, m * duv_dy, flags);
    if ((flags & 1u) != 0u) {
// #endif
        c = vec4<f32>(pow(c.rgb, vec3<f32>(1.0 / 2.2)), c.a);
    }
    return c;
}

struct VsIn {
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) m0: vec4<f32>,
    @location(4) m1: vec4<f32>,
    @location(5) m2: vec4<f32>,
    @location(6) m3: vec4<f32>,
    @location(7) tint: vec4<f32>,   // rgb, opacity
    @location(8) params: vec4<f32>, // material index, emissive override (<0 none), replace color flag, shadow flags (1 cast, 2 receive)
    @location(9) clip0: vec4<f32>,  // 2D clip: centre xy, x axis
    @location(10) clip1: vec4<f32>, // half size, radius, enabled
    @location(11) uv1: vec2<f32>,   // second UV set (occlusion map)
    @location(12) tangent: vec4<f32>, // tangent, bitangent sign (normal map)
};

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) uv: vec2<f32>,
    @location(3) @interpolate(flat) tint: vec4<f32>,
    @location(4) @interpolate(flat) params: vec4<f32>,
    @location(6) @interpolate(flat) clip0: vec4<f32>,
    @location(7) @interpolate(flat) clip1: vec4<f32>,
    @location(8) uv1: vec2<f32>, // 5 is the surface variant's origin
    /*#if pbrmaps*/
    @location(9) tangent: vec4<f32>,
    /*#endif*/
};

// 2D clip region (node `clip`). This stub never clips; with the
// `motion-graphics` feature `crate::clip::splice` swaps in clip.wgsl.
fn clipped(p: vec2<f32>, c0: vec4<f32>, c1: vec4<f32>) -> bool {
    return false;
}


// The instance's model matrix. Billboards (flag 8, +16 cylindrical) keep
// their position and axis lengths and turn +z to the camera: fully, or
// only about their own +y.
fn inst_model(v: VsIn) -> mat4x4<f32> {
    // #if billboard
    let f = u32(v.params.w + 0.5);
    if ((f & 8u) != 0u) {
        let up = normalize(v.m1.xyz);
        var z = frame.cam_pos.xyz - v.m3.xyz;
        if ((f & 16u) != 0u) {
            z = z - up * dot(z, up);
        }
        let x = cross(up, z);
        if (dot(x, x) > 1e-12) {
            let zn = normalize(z);
            let xn = normalize(x);
            return mat4x4<f32>(vec4<f32>(xn * length(v.m0.xyz), 0.0), vec4<f32>(cross(zn, xn) * length(v.m1.xyz), 0.0), vec4<f32>(zn * length(v.m2.xyz), 0.0), v.m3);
        }
    }
    // #endif
    return mat4x4<f32>(v.m0, v.m1, v.m2, v.m3);
}

// #if outdoor
// Flag 32 (`mesh.wind`): bend vertices above the root in the global wind.
fn wind_pos(v: VsIn) -> vec3<f32> {
    let y = max(v.position.y, 0.0);
    // #if face
    let a = frame.aux.x;
    // #else
    let a = frame.style.w;
    // #endif
    let b = select(0.0, a * y * y * (0.55 + 0.45 * sin(frame.cam_pos.w * frame.rim[1].w + v.m3.x * 0.17 + v.m3.z * 0.13)), (u32(v.params.w + 0.5) & 32u) != 0u);
    return v.position + vec3<f32>(b, 0.0, b * 0.45);
}
// #endif

@vertex
fn vs_mesh(v: VsIn) -> VsOut {
    let model = inst_model(v);
    // #if face
    /*#if hair*/
    if (abs(v.tangent.w) > 1.5) {
        return hair_vs(v, model);
    }
    /*#endif*/
    // #endif
    // #if outdoor
    // #if shader-graph
    var local_pos = wind_pos(v);
    /*CS_DISPLACE*/
    var world = model * vec4<f32>(local_pos, 1.0);
    // #else
    var world = model * vec4<f32>(wind_pos(v), 1.0);
    // #endif
    // #else
    var world = model * vec4<f32>(v.position, 1.0);
    // #endif
    // #if fur
    world = vec4<f32>(world.xyz + fur_wind_offset(world.xyz, v.uv1, fur_mats.m[u32(v.params.x + 0.5)]), 1.0);
    // #endif
    // Inverse-transpose for TRS without shear: divide by squared axis scale.
    let s2 = vec3<f32>(dot(v.m0.xyz, v.m0.xyz), dot(v.m1.xyz, v.m1.xyz), dot(v.m2.xyz, v.m2.xyz));
    let n = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz) * (v.normal / max(s2, vec3<f32>(1e-12)));
    var out: VsOut;
    out.clip = frame.view_proj * world;
    out.world_pos = world.xyz;
    out.normal = n;
    out.uv = v.uv;
    out.uv1 = v.uv1;
    /*#if pbrmaps*/
    // Tangents turn with the model (not its inverse-transpose); a
    // mirroring transform flips the bitangent.
    let m3 = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz);
    let mirrored = dot(m3[0], cross(m3[1], m3[2])) < 0.0;
    out.tangent = vec4<f32>(m3 * v.tangent.xyz, select(v.tangent.w, -v.tangent.w, mirrored));
    /*#endif*/
// #if film
    // A world-mapped finish (`outline.x` = 1 / tile metres on a material
    // without an outline): UVs from world position on the plane the normal
    // faces most, so walls of any size share one brick scale. The normal
    // map's frame then comes from screen derivatives, not the tangents.
    let fm = materials.m[u32(v.params.x + 0.5)];
    if (fm.outline.w <= 0.0 && fm.outline.x > 0.0) {
        let an = abs(n);
        var wuv = world.xz;
        if (an.x >= an.y && an.x >= an.z) {
            wuv = vec2<f32>(world.z, -world.y);
        } else if (an.z >= an.y) {
            wuv = vec2<f32>(world.x, -world.y);
        }
        out.uv = wuv * fm.outline.x;
        /*#if pbrmaps*/
        out.tangent = vec4<f32>(0.0);
        /*#endif*/
    }
// #endif
    out.tint = v.tint;
    out.params = v.params;
    /*#if flipbook*/
    // The camera's direction around the object (0..1 counter-clockwise from
    // its +z, seen from above), in 4096 steps above the flag bits, for
    // angle-keyed flipbooks.
    let to_cam = frame.cam_pos.xyz - v.m3.xyz;
    let lx = dot(to_cam, v.m0.xyz) / max(dot(v.m0.xyz, v.m0.xyz), 1e-12);
    let lz = dot(to_cam, v.m2.xyz) / max(dot(v.m2.xyz, v.m2.xyz), 1e-12);
    let az = fract(atan2(lx, lz) / (2.0 * PI) + 1.0);
    out.params.w = f32(u32(v.params.w + 0.5) & 15u) + 16.0 * min(floor(az * 4096.0), 4095.0);
    /*#endif*/
// #if motion-graphics
    if (v.params.z > 1.5) {
        // A batch of shapes: the colour is packed into the uv (16 bits per channel).
        let xh = floor(v.uv.x / 256.0);
        let yh = floor(v.uv.y / 65536.0);
        out.tint = vec4<f32>(xh, (v.uv.x - xh * 256.0) * 256.0 + yh, v.uv.y - yh * 65536.0, 65535.0 * v.tint.w) / 65535.0;
        out.uv = vec2<f32>(0.0);
        out.params.z = 1.0;
    }
// #endif
    out.clip0 = v.clip0;
    out.clip1 = v.clip1;
    return out;
}

@vertex
fn vs_shadow(v: VsIn) -> @builtin(position) vec4<f32> {
    let flags = u32(v.params.w + 0.5);
    if ((flags & 1u) == 0u) {
        // Not a caster: collapse outside the clip volume.
        return vec4<f32>(2.0, 2.0, 2.0, 1.0);
    }
    // #if face
    /*#if hair*/
    if (abs(v.tangent.w) > 1.5) {
        return frame.shadow_mat * vec4<f32>(hair_shadow_vs(v, inst_model(v)).xyz, 1.0);
    }
    /*#endif*/
    // #endif
    // #if outdoor
    return frame.shadow_mat * inst_model(v) * vec4<f32>(wind_pos(v), 1.0);
    // #else
    return frame.shadow_mat * inst_model(v) * vec4<f32>(v.position, 1.0);
    // #endif
}

// Cut-out shadows (`alpha_cutoff`): depth only, with the material's holes.
struct ShadowCut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) @interpolate(flat) params: vec4<f32>,
};

@vertex
fn vs_shadow_mask(v: VsIn) -> ShadowCut {
    var out: ShadowCut;
    out.clip = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    if ((u32(v.params.w + 0.5) & 1u) != 0u) {
        // #if outdoor
        out.clip = frame.shadow_mat * inst_model(v) * vec4<f32>(wind_pos(v), 1.0);
        // #else
        out.clip = frame.shadow_mat * inst_model(v) * vec4<f32>(v.position, 1.0);
        // #endif
    }
    out.uv = v.uv;
    out.params = vec4<f32>(v.params.x, v.tint.a, 0.0, 0.0);
    // #if face
    /*#if hair*/
    if (abs(v.tangent.w) > 1.5 && (u32(v.params.w + 0.5) & 1u) != 0u) {
        let h = hair_shadow_vs(v, inst_model(v));
        out.clip = frame.shadow_mat * vec4<f32>(h.xyz, 1.0);
        out.params.z = h.w;
    }
    /*#endif*/
    // #endif
    return out;
}

@fragment
fn fs_shadow_mask(in: ShadowCut) {
    let mat = materials.m[u32(in.params.x + 0.5)];
    let a = sample_map(mat.tex.x, in.uv, dpdx(in.uv), dpdy(in.uv), 0.0).a * sample_map(alpha_slot(mat.tex.w), in.uv, dpdx(in.uv), dpdy(in.uv), 0.0).r;
    // #if face
    /*#if coverage*/
    // Soft cut-outs and strands cast a dithered shadow as dense as their
    // coverage; the shadow's filtering smooths it.
    let sa = mat.base.a * in.params.y * a;
    let sw = fwidth(sa);
    if (mat.tex.z > 3.5) {
        let k = select(1.0, in.params.z, in.params.z > 0.0);
        if (soft_alpha(sa, sw, mat.tex.z) * k <= soft_dither(in.clip.xy)) {
            discard;
        }
        return;
    }
    /*#endif*/
    // #endif
    cut(mat.tex.z, mat.base.a * in.params.y * a);
}

// Alpha mode (material tex.z): 0 normal, 1 additive, 2 + t a cut-out at
// threshold t, which drops pixels below t and draws the rest opaque.
fn cut(z: f32, a: f32) -> f32 {
    // #if face
    if (z > 3.5) {
        return a;
    }
    // #endif
    if (z > 1.5) {
        if (a < z - 2.0) {
            discard;
        }
        return 1.0;
    }
    return a;
}

// Output coverage: additive light has none.
fn coverage(z: f32) -> f32 {
    return select(1.0 - z, 1.0, z > 1.5);
}

// #if face
/*#if coverage*/
// Soft cut-out (z = 4 + threshold): alpha `a` turned into coverage across
// about a pixel at the threshold (`w` is its screen derivative), so the
// edge is as soft as the map is sharp at this distance.
fn soft_alpha(a: f32, w: f32, z: f32) -> f32 {
    return clamp((a - (z - 4.0)) / max(w, 1e-4) + 0.5, 0.0, 1.0);
}

// A stable per-pixel threshold (interleaved gradient noise).
fn soft_dither(p: vec2<f32>) -> f32 {
    return fract(52.9829189 * fract(dot(floor(p), vec2<f32>(0.06711056, 0.00583715))));
}

// Output of a soft cut-out: unblended colour with its coverage as alpha
// (the pipeline turns it into MSAA samples), or without MSAA a dither.
fn soft_out(rgb: vec3<f32>, a: f32, w: f32, z: f32, pix: vec2<f32>, k: f32) -> vec4<f32> {
    let c = soft_alpha(a, w, z) * k;
    if (frame.style.w < 1.5) {
        if (c <= soft_dither(pix)) {
            discard;
        }
        return vec4<f32>(rgb, 1.0);
    }
    return vec4<f32>(rgb, c);
}
/*#endif*/
// #endif

// #if cascades
fn cascade_mat(k: u32) -> mat4x4<f32> {
    if (k == 0u) {
        return frame.shadow_mat;
    }
    return frame.cascades[k - 1u];
}
// #endif

fn shadow_factor(world_pos: vec3<f32>, n: vec3<f32>) -> f32 {
    let texel = frame.shadow.z;
    let soft = frame.style.x;
// #if cascades
    // The first (sharpest) cascade that covers this point, keeping clear of
    // its edges so the blur stays inside its tile of the atlas.
    let count = u32(frame.shadow.x + 0.5);
    let tiled = count > 1u;
    let margin = select(0.0, 0.03, tiled);
    var k = 0u;
    loop {
        if (k + 1u >= count) {
            break;
        }
        let q = cascade_mat(k) * vec4<f32>(world_pos, 1.0);
        let t = q.xy / q.w * vec2<f32>(0.5, -0.5) + 0.5;
        if (all(t >= vec2<f32>(margin)) && all(t <= vec2<f32>(1.0 - margin))) {
            break;
        }
        k = k + 1u;
    }
    let offset = max(0.02, frame.cascade_texel[k] * 1.5);
    let p = cascade_mat(k) * vec4<f32>(world_pos + n * offset, 1.0);
    let ndc = p.xyz / p.w;
    let uv01 = ndc.xy * vec2<f32>(0.5, -0.5) + 0.5;
    let tile = select(vec2<f32>(0.0), vec2<f32>(f32(k % 2u), f32(k / 2u)) * 0.5, tiled);
    let uv = tile + uv01 * select(1.0, 0.5, tiled);
// #else
    // The lean player draws one shadow map.
    let p = frame.shadow_mat * vec4<f32>(world_pos + n * 0.02, 1.0);
    let ndc = p.xyz / p.w;
    let uv = ndc.xy * vec2<f32>(0.5, -0.5) + 0.5;
// #endif
    let depth = ndc.z - frame.shadow.w;
    var sum = 0.0;
    var taps = 0.0;
    // #if print
    // #if webgl
    // #else
    let light_sz = frame.pfx[0].x;
    if (light_sz > 0.001) {
        // 2-stage PCSS: Vogel-disk blocker search + distance-scaled penumbra PCF.
        let dims = vec2<f32>(textureDimensions(shadow_map));
        let ang = fract(sin(dot(world_pos.xz * 73.1 + world_pos.xy * 19.7, vec2<f32>(12.9898, 78.233))) * 43758.5453) * 6.2831853;
        let search_r = texel * light_sz * 10.0;
        var b_sum = 0.0;
        var b_cnt = 0.0;
        for (var i = 0; i < 16; i = i + 1) {
            let fi = f32(i);
            let r = sqrt((fi + 0.5) / 16.0);
            let a = fi * 2.3999632 + ang;
            let o = vec2<f32>(cos(a), sin(a)) * (r * search_r);
            let suv = clamp(uv + o, vec2<f32>(0.0), vec2<f32>(0.9999));
            let tc = clamp(vec2<i32>(suv * dims), vec2<i32>(0), vec2<i32>(dims) - vec2<i32>(1));
            let sd = textureLoad(shadow_map, tc, 0);
            if (sd < depth - 0.0005) {
                b_sum = b_sum + sd;
                b_cnt = b_cnt + 1.0;
            }
        }
        if (b_cnt < 0.5) {
            return 1.0;
        }
        let avg_b = b_sum / b_cnt;
        let pen = clamp((depth - avg_b) * light_sz * 160.0, 0.8, 42.0) * texel * max(soft, 0.5);
        for (var i = 0; i < 24; i = i + 1) {
            let fi = f32(i);
            let r = sqrt((fi + 0.5) / 24.0);
            let a = fi * 2.3999632 + ang + 1.1;
            let o = vec2<f32>(cos(a), sin(a)) * (r * pen);
            sum = sum + textureSampleCompareLevel(shadow_map, shadow_samp, uv + o, depth);
        }
        taps = 24.0;
    } else
    // #endif
    // #endif
    if (soft <= 2.5) {
        // 3x3 bilinear PCF, spread with softness (the default look at 1).
        for (var y = -1; y <= 1; y = y + 1) {
            for (var x = -1; x <= 1; x = x + 1) {
                let o = vec2<f32>(f32(x), f32(y)) * texel * 1.5 * soft;
                sum = sum + textureSampleCompareLevel(shadow_map, shadow_samp, uv + o, depth);
            }
        }
        taps = 9.0;
    } else {
        // Very soft: a wider, denser 5x5 kernel so the penumbra stays smooth.
        for (var y = -2; y <= 2; y = y + 1) {
            for (var x = -2; x <= 2; x = x + 1) {
                let o = vec2<f32>(f32(x), f32(y)) * texel * 0.75 * soft;
                sum = sum + textureSampleCompareLevel(shadow_map, shadow_samp, uv + o, depth);
            }
        }
        taps = 25.0;
    }
// #if cascades
    let inside = all(uv01 >= vec2<f32>(margin)) && all(uv01 <= vec2<f32>(1.0 - margin)) && ndc.z <= 1.0 && p.w > 0.0;
// #else
    let inside = all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0)) && ndc.z <= 1.0 && p.w > 0.0;
// #endif
    return select(1.0, mix(1.0, sum / taps, frame.style.y), inside);
}

// Direction to light `li` (xyz) and its attenuation (w) at `pos`.
fn light_at(li: Light, pos: vec3<f32>) -> vec4<f32> {
    let kind = i32(li.pos_type.w + 0.5);
    if (kind == 1) {
        return vec4<f32>(-normalize(li.dir_range.xyz), 1.0);
    }
    let to = li.pos_type.xyz - pos;
    let dist = length(to);
    let l = to / max(dist, 1e-4);
    var atten = 1.0 / (1.0 + 0.08 * dist * dist);
    if (li.dir_range.w > 0.0) {
        atten = atten * pow(clamp(1.0 - pow(dist / li.dir_range.w, 4.0), 0.0, 1.0), 2.0);
    }
    if (kind == 3) {
        atten = atten * smoothstep(li.cone.x, li.cone.y, dot(-l, normalize(li.dir_range.xyz)));
    }
    return vec4<f32>(l, atten);
}

fn apply_fog(premul: vec3<f32>, alpha: f32, world_pos: vec3<f32>) -> vec3<f32> {
    // #if print
    if (frame.env.z <= 0.0 && frame.pfx[0].w <= 0.0) {
        return premul;
    }
    // #else
    if (frame.env.z <= 0.0) {
        return premul;
    }
    // #endif
    /*#if fog*/
    let dist = length(frame.cam_pos.xyz - world_pos);
    // #if print
    let p_start_raw = frame.pfx[0].y;
    let p_max_op = frame.pfx[0].z;
    let p_shafts = frame.pfx[0].w;
    let p_has_h = frame.pfx[1].w > 0.5;
    if (p_has_h || p_shafts > 0.001 || p_start_raw >= 0.0 || p_max_op < 0.999) {
        let rd = (world_pos - frame.cam_pos.xyz) / max(dist, 1e-4);
        let fstart = select(select(frame.fog_color.w, 0.0, p_has_h), p_start_raw, p_start_raw >= 0.0);
        let deff = max(dist - fstart, 0.0);
        var tau = frame.env.z * deff;
        if (p_has_h) {
            let h0 = frame.pfx[1].x;
            let inv_hf = 1.0 / max(frame.pfx[1].y, 0.05);
            let y0 = frame.cam_pos.y + rd.y * fstart;
            let y1 = world_pos.y;
            let dy = (y1 - y0) * inv_hf;
            let e0 = exp(-max(y0 - h0, 0.0) * inv_hf);
            let e1 = exp(-max(y1 - h0, 0.0) * inv_hf);
            let h_avg = select(0.5 * (e0 + e1), abs(e0 - e1) / max(abs(dy), 1e-3), abs(dy) > 0.05 && y0 >= h0 && y1 >= h0);
            // Subtle organic horizontal mist-band drift.
            let drift = 0.85 + 0.15 * sin(world_pos.x * 0.28 + frame.cam_pos.w * 0.45 + world_pos.z * 0.19);
            tau = frame.env.z * deff * clamp(h_avg * drift, 0.0, 2.0);
        }
        let fog_f = min(1.0 - exp(-tau), p_max_op);
        var haze = frame.fog_color.rgb;
        var shaft_rgb = vec3<f32>(0.0);
        // Primary directional light for Mie phase & shadow-occluded volumetric shafts.
        let s_idx = u32(clamp(frame.shadow.y, 0.0, f32(MAX_LIGHTS - 1u)));
        var ldir = normalize(vec3<f32>(0.4, 0.8, 0.4));
        if (frame.env.y > 0.5) {
            let li = frame.lights[s_idx];
            if (abs(li.pos_type.w - 1.0) < 0.5) {
                ldir = -normalize(li.dir_range.xyz);
            }
        }
        let g = frame.pfx[1].z;
        let cos_t = dot(rd, ldir);
        let hg = (1.0 - g * g) / max(4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * cos_t, 0.05), 1.5), 1e-3);
        if (p_shafts > 0.001) {
            let t0 = max(fstart, 0.25);
            let t1 = min(dist, 42.0);
            if (t1 > t0) {
                let jitter = fract(sin(dot(world_pos.xy * 17.3 + world_pos.z * 5.7, vec2<f32>(12.9898, 78.233))) * 43758.5453);
                var lit_acc = 0.0;
                let steps = 12;
                let dt = (t1 - t0) / f32(steps);
                for (var s = 0; s < steps; s = s + 1) {
                    let ts = t0 + (f32(s) + jitter) * dt;
                    let sp = frame.cam_pos.xyz + rd * ts;
                    var vis = 1.0;
                    if (frame.shadow.x > 0.5) {
                        let lp = frame.shadow_mat * vec4<f32>(sp, 1.0);
                        let lndc = lp.xyz / max(lp.w, 1e-5);
                        var suv = lndc.xy * vec2<f32>(0.5, -0.5) + 0.5;
                        // #if cascades
                        if (frame.shadow.x > 1.5) {
                            suv = suv * 0.5;
                        }
                        // #endif
                        let ok = all(suv >= vec2<f32>(0.0)) && all(suv <= vec2<f32>(1.0)) && lndc.z <= 1.0 && lp.w > 0.0;
                        if (ok) {
                            vis = textureSampleCompareLevel(shadow_map, shadow_samp, suv, lndc.z - frame.shadow.w);
                        }
                    }
                    var h_w = 1.0;
                    if (p_has_h) {
                        h_w = exp(-max(sp.y - frame.pfx[1].x, 0.0) / max(frame.pfx[1].y, 0.05));
                    }
                    lit_acc = lit_acc + vis * h_w * exp(-frame.env.z * ts * 0.35);
                }
                let opt_d = clamp(max(frame.env.z, 0.015) * (t1 - t0) * 1.35, 0.0, 1.0);
                let beam = (lit_acc / f32(steps)) * opt_d * (0.28 + 0.72 * min(hg * 3.0, 2.2));
                shaft_rgb = frame.pfx[2].rgb * (p_shafts * beam * 0.28);
            }
        } else {
            // Subtle Mie forward tint in atmospheric fog even without ray-marched shafts.
            haze = haze + frame.pfx[2].rgb * min(hg, 1.5) * 0.12 * fog_f;
        }
        let print_fog_res = mix(premul, haze * alpha, fog_f) + shaft_rgb * alpha;
        return print_fog_res;
    }
    // #endif
    // #if outdoor
    // Height fog (`fog.height_falloff > 0`): world-taste spectral aerial +
    // analytical valley mist. Plain uniform fog (`height_falloff == 0`) falls
    // through to standard FogExp2 so non-valley scenes (slide_hero, films) stay
    // unchanged. Non-outdoor bundles omit the outdoor branch entirely.
    let f = frame.sky[2].w;
    if (f > 0.0) {
        let h = frame.sky[1].w;
        let rd = (world_pos - frame.cam_pos.xyz) / max(dist, 1e-4);
        let air = max(dist - 35.0, 0.0);
        let aerial = frame.env.z * air;
        let k = 1.0 / max(f, 1e-3);
        let x = clamp(k * rd.y * dist, -40.0, 40.0);
        let e0 = min(-k * (frame.cam_pos.y - h), 2.2);
        let e1 = min(e0 - x, 10.0);
        let v_int = select(exp(e0) * (1.0 - 0.5 * x), (exp(e0) - exp(e1)) / x, abs(x) >= 1e-3);
        let valley_opt = frame.env.z * 9.5 * max(v_int, 0.0) * dist * smoothstep(20.0, 220.0, dist);
        let depth = aerial + valley_opt;
        let T = exp(-vec3<f32>(0.9, 1.0, 1.16) * depth);
        var haze = frame.fog_color.rgb;
        if (frame.sky[4].w > 0.5) {
            let sun = normalize(frame.sky[3].xyz + vec3<f32>(1e-5, 0.0, 0.0));
            let flat = normalize(rd.xz + vec2<f32>(1e-5, 0.0));
            let sun_flat = normalize(sun.xz + vec2<f32>(1e-5, 0.0));
            let side = pow(max(dot(flat, sun_flat), 0.0), 3.0);
            haze = mix(frame.fog_color.rgb, frame.sky[1].rgb, side);
            let mu = max(dot(rd, sun), 0.0);
            haze = haze + frame.sky[4].rgb * (pow(mu, 14.0) * 0.14 + pow(mu, 48.0) * 0.45) * frame.sky[3].w;
        }
        let fog_rgb = haze * (vec3<f32>(1.0) - T);
        return premul * T + fog_rgb * alpha;
    }
    // #endif
    // Squared exponential (like three.js FogExp2), starting at the
    // camera's focus distance (fog_color.w): crisp subject, soft horizon.
    let fd = frame.env.z * max(dist - frame.fog_color.w, 0.0);
    let fog = 1.0 - exp(-fd * fd);
    return mix(premul, frame.fog_color.rgb * alpha, fog);
    /*#else*/
    return premul;
    /*#endif*/
}

// ---------------------------------------------------------------- outlines

struct OutlineOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) world_pos: vec3<f32>,
    @location(1) @interpolate(flat) color: vec3<f32>,
};

@vertex
fn vs_outline(v: VsIn) -> OutlineOut {
    var out: OutlineOut;
    let mat = materials.m[u32(v.params.x + 0.5)];
    let w = mat.outline.w;
    if (w <= 0.0) {
        out.clip = vec4<f32>(2.0, 2.0, 2.0, 1.0);
        return out;
    }
    let model = inst_model(v);
    var world = (model * vec4<f32>(v.position, 1.0)).xyz;
    let flags = u32(v.params.w + 0.5);
    if ((flags & 4u) != 0u) {
        // Box: push along the box axes by the signs of the corner, so every
        // face moves out by `w` and the corners stay welded.
        let s = sign(v.position);
        world = world + (normalize(model[0].xyz) * s.x + normalize(model[1].xyz) * s.y + normalize(model[2].xyz) * s.z) * w;
    } else {
        let s2 = vec3<f32>(dot(v.m0.xyz, v.m0.xyz), dot(v.m1.xyz, v.m1.xyz), dot(v.m2.xyz, v.m2.xyz));
        let n = normalize(mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz) * (v.normal / max(s2, vec3<f32>(1e-12))));
        world = world + n * w;
    }
    out.clip = frame.view_proj * vec4<f32>(world, 1.0);
    out.world_pos = world;
    out.color = mat.outline.rgb;
    return out;
}

@fragment
fn fs_outline(in: OutlineOut) -> @location(0) vec4<f32> {
    return vec4<f32>(apply_fog(in.color, 1.0, in.world_pos), 1.0);
}

// ---------------------------------------------------------------- environment

fn lobe(d: vec3<f32>, l: vec3<f32>, sharp: f32, rough: f32) -> f32 {
    // Glossy lobe that widens and dims with roughness (roughly energy-preserving).
    let k = mix(sharp, 2.5, sqrt(rough));
    let peak = k / sharp;
    return exp(k * (dot(d, normalize(l)) - 1.0)) * mix(1.0, peak * 6.0, sqrt(rough)) ;
}

fn strip(d: vec3<f32>, l: vec3<f32>, rough: f32) -> f32 {
    // Soft rectangular softbox: tight vertically elongated highlight.
    let ln = normalize(l);
    let side = normalize(cross(ln, vec3<f32>(0.0, 1.0, 0.0)));
    let up = cross(side, ln);
    let x = dot(d, side);
    let y = dot(d, up);
    let z = dot(d, ln);
    let w = mix(0.06, 0.9, rough);
    let h = mix(0.35, 1.2, rough);
    let m = smoothstep(w, w * 0.5, abs(x)) * smoothstep(h, h * 0.6, abs(y)) * step(0.0, z);
    return m * mix(1.0, 0.25, rough);
}

fn env_radiance(d: vec3<f32>, rough: f32) -> vec3<f32> {
    let kind = i32(frame.ambient.w + 0.5);
    let y = d.y;
    /*#if env1*/
    if (kind == 1) {
        // Studio: soft gray cyclorama, two strip boxes and an overhead key.
        var c = mix(vec3<f32>(0.10, 0.10, 0.11), vec3<f32>(0.55, 0.57, 0.62), smoothstep(-0.4, 0.8, y));
        c = c + vec3<f32>(3.2) * strip(d, vec3<f32>(-0.8, 0.25, 0.55), rough);
        c = c + vec3<f32>(2.4, 2.5, 2.8) * strip(d, vec3<f32>(0.85, 0.15, 0.5), rough);
        c = c + vec3<f32>(2.0) * lobe(d, vec3<f32>(0.0, 1.0, 0.2), 40.0, rough);
        return c;
    }
    /*#endif*/
    /*#if env2*/
    if (kind == 2) {
        // Sunset: warm horizon, purple zenith, low sun.
        var c = mix(vec3<f32>(1.1, 0.45, 0.2), vec3<f32>(0.18, 0.12, 0.35), smoothstep(0.0, 0.7, y));
        c = mix(vec3<f32>(0.08, 0.05, 0.06), c, smoothstep(-0.15, 0.02, y));
        c = c + vec3<f32>(9.0, 5.0, 2.2) * lobe(d, vec3<f32>(0.6, 0.12, -0.8), 900.0, rough);
        return c;
    }
    /*#endif*/
    /*#if env3*/
    if (kind == 3) {
        // City: cool overcast sky, bright horizon band, warm street glow.
        var c = mix(vec3<f32>(0.12, 0.12, 0.14), vec3<f32>(0.45, 0.52, 0.62), smoothstep(-0.2, 0.6, y));
        c = c + vec3<f32>(0.9, 0.95, 1.0) * smoothstep(0.25, 0.0, abs(y - 0.05)) * mix(1.0, 0.5, rough);
        c = c + vec3<f32>(1.6, 1.0, 0.5) * lobe(d, vec3<f32>(-0.7, -0.05, 0.7), 120.0, rough);
        return c;
    }
    /*#endif*/
    /*#if env4*/
    if (kind == 4) {
        // Night: deep navy with magenta and cyan neon reflections.
        var c = mix(vec3<f32>(0.01, 0.01, 0.02), vec3<f32>(0.03, 0.035, 0.08), smoothstep(-0.3, 0.8, y));
        c = c + vec3<f32>(3.0, 0.4, 2.2) * strip(d, vec3<f32>(-0.9, 0.2, 0.4), rough);
        c = c + vec3<f32>(0.3, 2.2, 3.0) * strip(d, vec3<f32>(0.9, 0.1, 0.3), rough);
        c = c + vec3<f32>(0.8, 0.8, 1.2) * lobe(d, vec3<f32>(0.0, 1.0, -0.3), 60.0, rough);
        return c;
    }
    /*#endif*/
    /*#if env5*/
    if (kind == 5) {
        // Procedural sky (like three.js lighting from a PMREM'd Sky): the
        // background sky's gradient, blurred toward its average as
        // roughness grows, plus the sun's scattered glow and its disc as a
        // glossy lobe.
        let zen = frame.sky[0].rgb;
        let hor = frame.sky[1].rgb;
        let up = 1.0 - pow(1.0 - clamp(y, 0.0, 1.0), mix(6.0, 1.5, rough));
        var c = mix(hor, zen, up);
        c = mix(c, frame.sky[2].rgb, smoothstep(0.0, mix(0.18, 0.9, rough), -y));
        c = mix(c, hor * 1.15 + vec3<f32>(0.04), exp(-abs(y) * mix(14.0, 3.0, rough)) * frame.sky[0].w * 0.7);
        let sun = frame.sky[4];
        if (sun.w > 0.5) {
            let sd = normalize(frame.sky[3].xyz);
            let m = max(dot(d, sd), 0.0);
            c = c + sun.rgb * frame.sky[3].w * (0.35 * pow(m, 4.0) + 0.6 * lobe(d, sd, 48.0, rough) * 0.15);
            c = c + sun.rgb * 6.0 * lobe(d, sd, 2000.0, rough) * (1.0 - rough);
        }
        return c;
    }
    /*#endif*/
    // None: a dim neutral ambience so metals are not black.
    return mix(vec3<f32>(0.05), vec3<f32>(0.2), smoothstep(-0.5, 0.8, y));
}

// ---------------------------------------------------------------- BRDF

fn d_ggx(nh: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = nh * nh * (a2 - 1.0) + 1.0;
    return a2 / (PI * d * d);
}

fn v_smith(nv: f32, nl: f32, a: f32) -> f32 {
    // Height-correlated Smith visibility (includes the 1/(4 nl nv) term).
    let a2 = a * a;
    let gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
    let gl = nv * sqrt(nl * nl * (1.0 - a2) + a2);
    return 0.5 / max(gv + gl, 1e-5);
}

// Three 8-bit channels packed into one exactly-representable float (an
// integer below 2^24: adding 0.5 there would round up and overflow).
fn unpack_rgb(p: f32) -> vec3<f32> {
    let u = u32(p);
    return vec3<f32>(f32((u >> 16u) & 255u), f32((u >> 8u) & 255u), f32(u & 255u)) / 255.0;
}

// Two 0..1 values stored as 12-bit codes (k / 4000) in one float.
fn unpack_hi(p: f32) -> f32 {
    return f32(u32(p) >> 12u) / 4000.0;
}

fn unpack_lo(p: f32) -> f32 {
    return f32(u32(p) & 4095u) / 4000.0;
}

// Charlie sheen distribution (Estevez & Kulla 2017) and Neubelt's
// visibility, as in KHR_materials_sheen.
fn d_charlie(nh: f32, r: f32) -> f32 {
    let inv = 1.0 / max(r * r, 1e-3);
    let s2 = max(1.0 - nh * nh, 0.0078125);
    return (2.0 + inv) * pow(s2, inv * 0.5) / (2.0 * PI);
}

fn v_neubelt(nv: f32, nl: f32) -> f32 {
    return clamp(1.0 / (4.0 * (nl + nv - nl * nv)), 0.0, 1.0);
}

fn f_schlick(f0: vec3<f32>, vh: f32) -> vec3<f32> {
    return f0 + (vec3<f32>(1.0) - f0) * pow(1.0 - vh, 5.0);
}

fn env_brdf(f0: vec3<f32>, rough: f32, nv: f32) -> vec3<f32> {
    // Karis' analytic fit of the split-sum BRDF.
    let c0 = vec4<f32>(-1.0, -0.0275, -0.572, 0.022);
    let c1 = vec4<f32>(1.0, 0.0425, 1.04, -0.04);
    let r = rough * c0 + c1;
    let a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
    let ab = vec2<f32>(-1.04, 1.04) * a004 + r.zw;
    return f0 * ab.x + ab.y;
}

fn thin_film(nv: f32) -> vec3<f32> {
    let phase = 1.6 * (1.0 - nv) + 0.15;
    return 0.5 + 0.5 * cos(2.0 * PI * (vec3<f32>(0.0, 0.33, 0.67) + phase));
}

fn luminance(c: vec3<f32>) -> f32 {
    return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// Matte shading: `flat` (one normal per face) or `toon` (banded light).
fn matte(in: VsOut, n_in: vec3<f32>, base: vec3<f32>, opacity: f32, emissive: vec3<f32>, shading: f32) -> vec4<f32> {
    let n = n_in;
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    let receives = (u32(in.params.w + 0.5) & 2u) != 0u;
    var shadow = 1.0;
    /*#if shadow*/
    if (frame.shadow.x > 0.5 && receives) {
        shadow = shadow_factor(in.world_pos, n);
    }
    /*#endif*/
    let shadow_light = u32(frame.shadow.y + 0.5);
    let bands = shading;
    // #if print
    let pm_idx = u32(in.params.x + 0.5);
    let pm = print_mats.m[pm_idx];
    if (pm.cel_a.x > 0.5) {
        let view_p = normalize(frame.cam_pos.xyz - in.world_pos);
        let has_sh = pm.cel_c.w >= 1.5;
        let ns = clamp(select(pm.cel_c.w, pm.cel_c.w - 2.0, has_sh), 0.0, 1.0);
        var n_cel = n;
        if (ns > 0.001) {
            let q_smooth = normalize(n - 0.35 * cel_dn);
            let macro_n = normalize(mix(q_smooth, normalize(view_p * 0.55 + vec3<f32>(0.0, 0.45, 0.0)), ns * 0.35));
            n_cel = normalize(mix(n, macro_n, ns));
        }
        var ndotl_sum = 0.0;
        var lit_col = vec3<f32>(0.0);
        var lit_w = 0.0;
        var spec_max = 0.0;
        for (var i = 0u; i < count; i = i + 1u) {
            let li = frame.lights[i];
            // #if outdoor
            if (li.pos_type.w > 3.5) { continue; }
            // #endif
            let la = light_at(li, in.world_pos);
            let raw_nd = dot(n_cel, la.xyz);
            let k_raw = mix(max(raw_nd, 0.0), clamp(raw_nd * 0.5 + 0.5, 0.0, 1.0), ns * 0.35);
            var k = k_raw * la.w;
            /*#if shadow*/
            if (i == shadow_light) {
                k = k * shadow;
            }
            /*#endif*/
            let lum = max(luminance(li.color.rgb), 1e-4);
            ndotl_sum = ndotl_sum + k * lum;
            lit_col = lit_col + li.color.rgb * k;
            lit_w = lit_w + lum;
            if (pm.cel_b.y > 0.001 && k > 0.0) {
                let h = normalize(la.xyz + view_p);
                let sp = pow(max(dot(n_cel, h), 0.0), max(pm.cel_b.w, 2.0)) * la.w * select(1.0, shadow, i == shadow_light);
                spec_max = max(spec_max, sp);
            }
        }
        let nd = clamp(ndotl_sum / max(lit_w, 1e-4), 0.0, 1.0);
        let sf = max(pm.cel_a.y, 0.001);
        let ramp_n = u32(pm.cel_c.z + 0.5);
        var cel_rgb: vec3<f32>;
        if (pm.cel_a.z >= 0.0) {
            let b0 = smoothstep(pm.cel_a.z - sf, pm.cel_a.z + sf, nd);
            let has1 = pm.cel_a.w >= 0.0;
            let b1 = select(0.0, smoothstep(pm.cel_a.w - sf, pm.cel_a.w + sf, nd), has1);
            let has2 = pm.cel_b.x >= 0.0;
            let b2 = select(0.0, smoothstep(pm.cel_b.x - sf, pm.cel_b.x + sf, nd), has2);
            if (ramp_n >= 2u) {
                let c0 = unpack_rgb(pm.cel_col.x);
                let c1 = unpack_rgb(pm.cel_col.y);
                let c2 = select(c1, unpack_rgb(pm.cel_col.z), ramp_n >= 3u);
                let c3 = select(c2, unpack_rgb(pm.cel_col.w), ramp_n >= 4u);
                cel_rgb = mix(c0, c1, b0);
                if (has1) { cel_rgb = mix(cel_rgb, c2, b1); }
                if (has2) { cel_rgb = mix(cel_rgb, c3, b2); }
            } else {
                let sh_col = select(base * 0.36, unpack_rgb(pm.cel_col.x), has_sh);
                let mid_col = select(base * 0.85, base, !has1);
                let hi_col = base * 1.15;
                cel_rgb = mix(sh_col, mid_col, b0);
                if (has1) { cel_rgb = mix(cel_rgb, hi_col, b1); }
                if (has2) { cel_rgb = mix(cel_rgb, base * 1.32, b2); }
            }
        } else {
            let nb = max(bands, 2.0);
            let q = min(floor(nd * nb) / (nb - 1.0), 1.0);
            if (ramp_n >= 2u) {
                let c0 = unpack_rgb(pm.cel_col.x);
                let c1 = unpack_rgb(pm.cel_col.y);
                let c2 = select(c1, unpack_rgb(pm.cel_col.z), ramp_n >= 3u);
                cel_rgb = select(mix(c0, c1, q * 2.0), mix(c1, c2, (q - 0.5) * 2.0), q > 0.5);
            } else {
                let sh_col = select(base * 0.36, unpack_rgb(pm.cel_col.x), has_sh);
                cel_rgb = mix(sh_col, base * 1.08, q);
            }
        }
        let light_tint = select(vec3<f32>(1.0), lit_col / max(luminance(lit_col), 1e-4), luminance(lit_col) > 1e-4);
        var c_out = cel_rgb * mix(vec3<f32>(1.0), light_tint, 0.35);
        if (pm.cel_b.y > 0.001) {
            let sp_band = smoothstep(pm.cel_b.y - sf, pm.cel_b.y + sf, spec_max) * pm.cel_b.z;
            c_out = c_out + light_tint * sp_band;
        }
        if (pm.cel_c.x > 0.001) {
            let fres = 1.0 - clamp(abs(dot(n_cel, view_p)), 0.0, 1.0);
            let rm_band = smoothstep(pm.cel_c.y - sf, pm.cel_c.y + sf, fres) * pm.cel_c.x;
            c_out = c_out + unpack_rgb(pm.hl_col.w) * rm_band;
        }
        c_out = c_out + emissive * EMISSIVE_SCALE;
        return vec4<f32>(apply_fog(c_out * opacity, opacity, in.world_pos), opacity);
    }
    // #endif
    var direct = vec3<f32>(0.0);
    // #if outdoor
    // Foliage thin lighting (`material.transmission`): sun shines through
    // blades/leaf cards when looking toward it; tips catch a warm rim.
    let mat = materials.m[u32(in.params.x + 0.5)];
    let thin = clamp(mat.pbr.z, 0.0, 1.0);
    let blade_h = clamp(in.uv.y, 0.0, 1.0);
    let view = normalize(frame.cam_pos.xyz - in.world_pos);
    // #endif
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
        // #if outdoor
        // Hemisphere: sky colour (rgb) from above, ground (dir_range) from below.
        if (li.pos_type.w > 3.5) {
            direct += base / PI * mix(li.dir_range.xyz, li.color.rgb, n.y * 0.5 + 0.5) * frame.env.w;
            continue;
        }
        // #endif
        let la = light_at(li, in.world_pos);
        var k = max(dot(n, la.xyz), 0.0) * la.w;
        /*#if shadow*/
        if (i == shadow_light) {
            k = k * shadow;
        }
        /*#endif*/
        if (bands >= 2.0) {
            k = min(floor(k * bands) / (bands - 1.0), 1.0);
        }
        direct = direct + base / PI * li.color.rgb * k * frame.env.w;
        // #if outdoor
        if (thin > 0.001 && la.w > 0.0) {
            let l = la.xyz;
            let through = pow(clamp(dot(view, -l), 0.0, 1.0), 3.0);
            let back = clamp(-dot(n, l) * 0.7 + 0.3, 0.0, 1.0);
            let wrap = 0.24;
            // Transmission + rim tuned to world-taste BladeMaterial / ThinMaterial.
            let transmit = base * vec3<f32>(1.45, 1.18, 0.48) * (pow(blade_h, 2.0) * 0.85) * thin;
            direct = direct + li.color.rgb * transmit * (through + back * wrap) * la.w * frame.env.w;
            let into = pow(clamp(dot(normalize(in.world_pos - frame.cam_pos.xyz), l), 0.0, 1.0), 4.0);
            let low_sun = 1.0 + 1.5 * smoothstep(0.2, 0.03, l.y);
            let rim = base * vec3<f32>(1.85, 1.35, 0.5) * 0.85 * into * pow(blade_h, 2.4) * low_sun * thin;
            direct = direct + li.color.rgb * rim * la.w * frame.env.w;
        }
        // #endif
    }
    var sky = env_radiance(n, 1.0);
    if (bands >= 2.0) {
        // Toon: one flat ambient level (average of sky and ground) so only
        // the light bands shape the form.
        sky = 0.5 * (env_radiance(vec3<f32>(0.0, 1.0, 0.0), 1.0) + env_radiance(vec3<f32>(0.0, -1.0, 0.0), 1.0));
    }
    let irradiance = sky * frame.env.x * 0.6 + frame.ambient.rgb;
    // #if outdoor
    // Roots sit in their own shade; tips stay brighter (world-taste AO).
    let ao = select(1.0, mix(0.42, 1.0, smoothstep(0.0, 0.7, blade_h)), thin > 0.001);
    // Tip fill like world-taste emissiveNode: soft warm lift toward the sun.
    var tip = emissive * EMISSIVE_SCALE;
    if (thin > 0.001) {
        tip = tip + base * mix(sky, frame.sky[4].rgb, 0.45 * frame.sky[3].w) * (0.22 * blade_h + 0.05) * thin;
    }
    let color = (direct + base * irradiance) * ao + tip;
    // #else
    let color = direct + base * irradiance + emissive * EMISSIVE_SCALE;
    // #endif
    return vec4<f32>(apply_fog(color * opacity, opacity, in.world_pos), opacity);
}

// Flat/toon materials get their own entry point (and pipelines), so the
// PBR path in fs_mesh pays nothing for them.
@fragment
fn fs_matte(in: VsOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    // Face normal from screen-space derivatives (must run in uniform
    // control flow, so before any branching).
    let face = cross(dpdx(in.world_pos), dpdy(in.world_pos));
    let duv_dx = dpdx(in.uv);
    let duv_dy = dpdy(in.uv);
    let mat = materials.m[u32(in.params.x + 0.5)];
    if (mirror_clip(in.world_pos.y, mat.water.x) || clipped(in.world_pos.xy, vec4<f32>(0.0), vec4<f32>(0.0))) {
        discard;
    }
    let map = sample_map(mat.tex.x, in.uv, duv_dx, duv_dy, in.params.w);
    let mask = sample_map(alpha_slot(mat.tex.w), in.uv, duv_dx, duv_dy, in.params.w).r;
    var base = mat.base.rgb;
    if (in.params.z > 0.5) {
        base = in.tint.rgb;
    } else {
        base = base * in.tint.rgb;
    }
    base = base * map.rgb;
    // Writable so outdoor custom_shader.alpha can reshape coverage before cut.
    var opacity = clamp(mat.base.a * in.tint.a * map.a * mask, 0.0, 1.0);
    var emissive_k = mat.emissive.w;
    if (in.params.y >= 0.0) {
        emissive_k = in.params.y;
    }
    var emissive = mat.emissive.rgb * emissive_k * sample_map(mat.tex.y, in.uv, duv_dx, duv_dy, in.params.w).rgb;
    let v = normalize(frame.cam_pos.xyz - in.world_pos);
    var n = normalize(in.normal);
    if (!front) {
        n = -n;
    }
    let shading = mat.extra.w;
    if (shading < 1.5) {
        let fl = normalize(face);
        n = select(-fl, fl, dot(fl, v) >= 0.0);
    }
    // #if print
    // The cel and hidden-line branches below depend on per-material values,
    // so their derivatives are taken here, in uniform control flow.
    cel_dn = dpdx(n) + dpdy(n);
    let fw_n = fwidth(n);
    let fw_uv = fwidth(in.uv);
    // #endif
    // #if outdoor
    // #if shader-graph
    var sg_t = mat.pbr.z;
    /*CS_FRAG*/
    _ = sg_t;
    // #endif
    // #endif
    opacity = cut(mat.tex.z, opacity);
    // #if print
    let pm_hl = print_mats.m[u32(in.params.x + 0.5)];
    if (pm_hl.hl_a.x > 0.5) {
        let mode = u32(pm_hl.hl_a.x + 0.5);
        let w = max(pm_hl.hl_a.y, 0.3);
        let line_col = unpack_rgb(pm_hl.hl_col.x) * max(pm_hl.hl_a.z, 0.1);
        let fill_col = unpack_rgb(pm_hl.hl_col.y);
        let nv_abs = abs(dot(n, v));
        var edge = 0.0;
        if (mode == 1u) {
            // Meridian / parallel parametric wireframe grid + grazing silhouette rim.
            let g_div = max(pm_hl.hl_b.xy, vec2<f32>(1.0));
            let guv = in.uv * g_div;
            let df = max(fw_uv * g_div, vec2<f32>(1e-4));
            let d = abs(fract(guv + 0.5) - 0.5) / df;
            let grid_l = 1.0 - smoothstep(w * 0.35, w * 0.9, min(d.x, d.y));
            let sil_l = smoothstep(0.2 + w * 0.05, 0.04, nv_abs);
            edge = max(grid_l, sil_l * 0.95);
        } else {
            // Feature silhouette + crease edges (edges / engineering blueprint).
            let sil_l = smoothstep(0.24 + w * 0.06, 0.05, nv_abs);
            let crease_l = smoothstep(0.18, 0.55, length(fw_n) * (0.85 + 0.45 * w));
            edge = clamp(max(sil_l, crease_l), 0.0, 1.0);
            if (pm_hl.hl_b.x > 0.5 && pm_hl.hl_b.y > 0.5) {
                let guv = in.uv * pm_hl.hl_b.xy;
                let df = max(fw_uv * pm_hl.hl_b.xy, vec2<f32>(1e-4));
                let d = abs(fract(guv + 0.5) - 0.5) / df;
                let gl = 1.0 - smoothstep(w * 0.25, w * 0.65, min(d.x, d.y));
                edge = max(edge, gl * 0.55);
            }
        }
        let hl_rgb = mix(fill_col, line_col, edge);
        return vec4<f32>(apply_fog(hl_rgb * opacity, opacity, in.world_pos), opacity * coverage(mat.tex.z));
    }
    // #endif
    let o = matte(in, n, base, opacity, emissive, max(shading, 1.0));
    // Additive: premultiplied colour with zero coverage adds light.
    return vec4<f32>(o.rgb, o.a * coverage(mat.tex.z));
}

// #if print
// Occluded dashed back-line pass for engineering blueprints (`hidden_line.back_color`).
@fragment
fn fs_hidden_back(in: VsOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    let pm = print_mats.m[u32(in.params.x + 0.5)];
    if (pm.hl_a.x < 0.5 || pm.hl_a.w < 0.5) {
        discard;
    }
    let v = normalize(frame.cam_pos.xyz - in.world_pos);
    var n = normalize(in.normal);
    if (!front) {
        n = -n;
    }
    let w = max(pm.hl_a.y, 0.3);
    let sil_l = smoothstep(0.24 + w * 0.06, 0.05, abs(dot(n, v)));
    let crease_l = smoothstep(0.2, 0.58, length(fwidth(n)) * (0.85 + 0.45 * w));
    let edge = clamp(max(sil_l, crease_l), 0.0, 1.0);
    if (edge < 0.05) {
        discard;
    }
    let dash_on = max(pm.hl_b.z, 2.0);
    let dash_gap = max(pm.hl_b.w, 2.0);
    let period = dash_on + dash_gap;
    let phase = fract((in.clip.x + in.clip.y) / period);
    if (phase > dash_on / period) {
        discard;
    }
    let col = unpack_rgb(pm.hl_col.z) * max(pm.hl_a.z, 0.5);
    let a = edge * 0.62;
    return vec4<f32>(col * a, a);
}
// #endif

// #if ao
// Single-sample G-buffer pass for AO and `print` effects: world normal +
// object ID, local position + linear depth (`0.0` = background).
struct GbufOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) normal: vec3<f32>,
    @location(1) local_pos: vec3<f32>,
    @location(2) world_pos: vec3<f32>,
    @location(3) uv: vec2<f32>,
    @location(4) @interpolate(flat) ginfo: vec4<f32>, // mat_idx, obj_id, linear_depth_ortho_flag, flags
};

struct GbufFrag {
    @location(0) norm_id: vec4<f32>,
    @location(1) local_depth: vec4<f32>,
};

@vertex
fn vs_gbuf(v: VsIn, @builtin(instance_index) inst_id: u32) -> GbufOut {
    let model = inst_model(v);
    // #if outdoor
    let lpos = wind_pos(v);
    // #else
    let lpos = v.position;
    // #endif
    let world = model * vec4<f32>(lpos, 1.0);
    let s2 = vec3<f32>(dot(v.m0.xyz, v.m0.xyz), dot(v.m1.xyz, v.m1.xyz), dot(v.m2.xyz, v.m2.xyz));
    let n = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz) * (v.normal / max(s2, vec3<f32>(1e-12)));
    var out: GbufOut;
    out.clip = frame.view_proj * world;
    out.normal = n;
    out.local_pos = lpos;
    out.world_pos = world.xyz;
    out.uv = v.uv;
    let obj_seed = v.m0.xyz + v.m1.xyz * 1.7 + v.m2.xyz * 2.3 + v.m3.xyz * 3.1;
    let obj_h = u32(fract(sin(dot(obj_seed, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453) * 63.0);
    let obj_slot = (obj_h % 63u) + 1u;
    let mat_slot = (u32(v.params.x + 0.5) % 31u) + 1u;
    let oid = f32((obj_slot << 5u) | mat_slot);
    let is_ortho = select(0.0, 1.0, abs(frame.view_proj[3][3] - 1.0) < 1e-4 && abs(frame.view_proj[0][3]) < 1e-4 && abs(frame.view_proj[1][3]) < 1e-4 && abs(frame.view_proj[2][3]) < 1e-4);
    out.ginfo = vec4<f32>(v.params.x, oid, is_ortho, v.params.w);
    return out;
}

@fragment
fn fs_gbuf(in: GbufOut, @builtin(front_facing) front: bool) -> GbufFrag {
    let face = cross(dpdx(in.world_pos), dpdy(in.world_pos));
    let mat = materials.m[u32(in.ginfo.x + 0.5)];
    let v = normalize(frame.cam_pos.xyz - in.world_pos);
    var n = normalize(in.normal);
    if (!front) {
        n = -n;
    }
    if (mat.extra.w > 0.5 && mat.extra.w < 1.5) {
        let fl = normalize(face);
        n = select(-fl, fl, dot(fl, v) >= 0.0);
    }
    let lin_depth = select(1.0 / max(in.clip.w, 1e-5), 0.5 + in.clip.z * 100.0, in.ginfo.z > 0.5);
    var out: GbufFrag;
    out.norm_id = vec4<f32>(n, in.ginfo.y);
    out.local_depth = vec4<f32>(in.local_pos, max(lin_depth, 1e-3));
    return out;
}
// #endif

@fragment
fn fs_mesh(in: VsOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    let duv_dx = dpdx(in.uv);
    let duv_dy = dpdy(in.uv);
    let duv1_dx = dpdx(in.uv1);
    let duv1_dy = dpdy(in.uv1);
    /*#if pbrmaps*/
    let dp_dx = dpdx(in.world_pos);
    let dp_dy = dpdy(in.world_pos);
    /*#endif*/
    // #if face
    /*#if skin*/
    // Skin reads its maps (and takes derivatives) in uniform control flow.
    let sk_i = u32(in.params.x + 0.5);
    var sk = skin_in(sk_i, in.uv, duv_dx, duv_dy, in.params.w, in.world_pos, in.normal);
    /*#endif*/
    // #endif
    let mat = materials.m[u32(in.params.x + 0.5)];
    let map = sample_map(mat.tex.x, in.uv, duv_dx, duv_dy, in.params.w);
    let mask = sample_map(alpha_slot(mat.tex.w), in.uv, duv_dx, duv_dy, in.params.w).r;
    // Baked ambient occlusion (red channel, glTF convention) on uv1: dims
    // only indirect light (environment and ambient), like three.js aoMap.
    let ao = sample_map(occlusion_slot(mat.tex.w), in.uv1, duv1_dx, duv1_dy, in.params.w).r;
    // #if face
    /*#if coverage*/
    let cov_a = clamp(mat.base.a * in.tint.a * map.a * mask, 0.0, 1.0);
    let cov_w = fwidth(cov_a);
    /*#endif*/
    // #endif
    var base = mat.base.rgb;
    if (in.params.z > 0.5) {
        base = in.tint.rgb;
    } else {
        base = base * in.tint.rgb;
    }
    base = base * map.rgb;
    // Writable so outdoor custom_shader.alpha can reshape coverage before cut.
    var opacity = clamp(mat.base.a * in.tint.a * map.a * mask, 0.0, 1.0);
    var emissive_k = mat.emissive.w;
    if (in.params.y >= 0.0) {
        emissive_k = in.params.y;
    }
    var emissive = mat.emissive.rgb * emissive_k * sample_map(mat.tex.y, in.uv, duv_dx, duv_dy, in.params.w).rgb;
    if (mirror_clip(in.world_pos.y, mat.water.x) || clipped(in.world_pos.xy, in.clip0, in.clip1)) {
        discard;
    }

    if (mat.extra.z > 0.5) {
        // Unlit returns before the late `opacity = cut` (after CS_FRAG / normals).
        // Apply the cut-out here so alpha_cutoff still punches holes.
        opacity = cut(mat.tex.z, opacity);
        let c = base + emissive * EMISSIVE_SCALE;
        return vec4<f32>(c * opacity, opacity * coverage(mat.tex.z));
    }
    // #if wireframe
    if (mat.extra.w < -0.5) {
        return vec4<f32>(apply_fog(vec3<f32>(0.015, 0.021, 0.030), 1.0, in.world_pos), 1.0);
    }
    // #endif
    // #if fur
    let fur_m = fur_mats.m[u32(in.params.x + 0.5)];
    if (fur_m.a.x > 0.5) {
        return fur_shade(in, mat, fur_m, front, map);
    }
    // #endif
    // #if face
    /*#if hair*/
    if (face_kind(u32(in.params.x + 0.5)) == 3u) {
        let hc = hair_shade(u32(in.params.x + 0.5), in, front, dp_dx, dp_dy, duv_dx, duv_dy, ao);
        return soft_out(apply_fog(hc.rgb + emissive * EMISSIVE_SCALE, 1.0, in.world_pos), cov_a, cov_w, mat.tex.z, in.clip.xy, hc.a);
    }
    /*#endif*/
    /*#if eye*/
    if (face_kind(u32(in.params.x + 0.5)) == 1u) {
        let base_k = select(mat.base.rgb * in.tint.rgb, in.tint.rgb, in.params.z > 0.5);
        let receives_eye = (u32(in.params.w + 0.5) & 2u) != 0u;
        let ec = eye_shade(u32(in.params.x + 0.5), mat.tex.x, base_k, in.uv, duv_dx, duv_dy, in.params.w, in.world_pos, in.normal, front, dp_dx, dp_dy, ao, receives_eye);
        return vec4<f32>(apply_fog(ec + emissive * EMISSIVE_SCALE, 1.0, in.world_pos), coverage(mat.tex.z));
    }
    /*#endif*/
    // #endif

    let v = normalize(frame.cam_pos.xyz - in.world_pos);
    var n = normalize(in.normal);
    if (!front) {
        n = -n;
    }
    // #if face
    /*#if hair*/
    // A strand under a material without `hair`: lit as a ribbon facing
    // the viewer.
    if (in.tangent.w > 1.5) {
        let st = normalize(in.tangent.xyz);
        n = normalize(v - st * dot(v, st) + vec3<f32>(0.0, 1e-5, 0.0));
    }
    /*#endif*/
    // #endif
    let is_water = mat.water.x >= 0.0;
    // Lines between /*#if x*/ and /*#endif*/ are kept only when the scene
    // uses that feature (see `MeshPass::specialize`): a software rasterizer
    // pays for every branch of an uber-shader on every pixel.
    /*#if water*/
    if (is_water) {
        n = water_normal(in.world_pos.xz, mat.water, distance(frame.cam_pos.xyz, in.world_pos));
    }
    /*#endif*/
    var pm_metal = 1.0;
    var pm_rough = 1.0;
    /*#if pbrmaps*/
    // Not water: water.y = normal_scale, water.z = normal map slot + 1
    // and metal/rough map slot + 1 (7 bits each).
    if (!is_water) {
        let pm = u32(mat.water.z + 0.5);
        // glTF metallicRoughnessTexture: green roughness, blue metalness.
        let mr = data_texel(sample_map(f32(pm >> 7u) - 1.0, in.uv, duv_dx, duv_dy, in.params.w).rgb);
        pm_rough = mr.g;
        pm_metal = mr.b;
        let ns = f32(pm & 127u) - 1.0;
        if (ns >= 0.0) {
            // Tangent-space normal (glTF / Blender, +Y up), scaled in XY, in
            // the interpolated, unnormalized frame of the vertex tangents.
            // Without tangents (built-in shapes) the frame comes from the
            // screen-space derivatives of position and UV.
            var t = in.tangent.xyz;
            var b = cross(in.normal, t) * select(1.0, -1.0, in.tangent.w < 0.0);
            if (dot(t, t) < 1e-12) {
                let p2 = cross(dp_dy, in.normal);
                let p1 = cross(in.normal, dp_dx);
                // (Framebuffer y runs down, which flips both axes of the
                // usual formula; V is flipped so green is up.)
                t = -(p2 * duv_dx.x + p1 * duv_dy.x);
                b = p2 * duv_dx.y + p1 * duv_dy.y;
                let k = inverseSqrt(max(max(dot(t, t), dot(b, b)), 1e-20));
                t = t * k;
                b = b * k;
            }
            let tc = data_texel(sample_map(ns, in.uv, duv_dx, duv_dy, in.params.w).rgb) * 2.0 - 1.0;
            let mapped = normalize(tc.x * mat.water.y * t + tc.y * mat.water.y * b + tc.z * in.normal);
            n = select(-mapped, mapped, front);
        }
    }
    /*#endif*/
    // #if face
    /*#if skin*/
    sk = skin_detail(sk, sk_i, n, in.normal, in.tangent, front, dp_dx, dp_dy, in.uv, duv_dx, duv_dy, in.params.w);
    sk = skin_cavity(sk, sk_i, ao);
    n = sk.n;
    pm_rough = skin_rough(sk, sk_i, mat.pbr.y * pm_rough) / max(mat.pbr.y, 1e-6);
    /*#endif*/
    // #endif
// #if film
    // Rain-wet (`outline.y` on a material without an outline): faces that
    // look up darken, gloss over and lose their bumps as water fills them;
    // walls stay dry, so no clear-coat sparkle on bumpy plaster.
    if (mat.outline.w <= 0.0 && mat.outline.y > 0.0 && !is_water) {
        let gn = select(-normalize(in.normal), normalize(in.normal), front);
        let w = mat.outline.y * smoothstep(0.55, 0.9, gn.y);
        base = base * (1.0 - 0.45 * w);
        pm_rough = pm_rough * (1.0 - 0.6 * w);
        n = normalize(mix(n, gn, 0.9 * w));
    }
// #endif
    // #if outdoor
    // Writable transmission target for custom_shader.transmission (`sg_t=`).
    var sg_t = mat.pbr.z;
    // #if shader-graph
    /*CS_FRAG*/
    // #endif
    // #endif
    opacity = cut(mat.tex.z, opacity);
    let nv = clamp(abs(dot(n, v)), 1e-4, 1.0);
    let metal = clamp(mat.pbr.x * pm_metal, 0.0, 1.0);
    let rough = clamp(mat.pbr.y * pm_rough, 0.03, 1.0);
    let a = rough * rough;
    // #if outdoor
    let transmission = select(clamp(sg_t, 0.0, 1.0), 0.0, mat.pbr.z <= 0.001);
    // #else
    let transmission = clamp(mat.pbr.z, 0.0, 1.0);
    // #endif
    let ior = max(mat.pbr.w, 1.0);
    let clearcoat = clamp(mat.extra.x, 0.0, 1.0);
    let irid = clamp(mat.extra.y, 0.0, 1.0);

    let dielectric = pow((ior - 1.0) / (ior + 1.0), 2.0);
    // KHR_materials_specular: tint and scale a non-metal's reflections.
    var spec_w = mix(clamp(mat.layer.z, 0.0, 1.0), 1.0, metal);
    var f0 = mix(min(vec3<f32>(dielectric) * unpack_rgb(mat.layer.w), vec3<f32>(1.0)), base, metal);
    /*#if water*/
    if (is_water) {
        // Water is IOR 1.33 (F0 0.02) for the sun's glint too, as for its
        // reflections below, not the material's glass-like 1.5.
        f0 = vec3<f32>(0.02);
        spec_w = 1.0;
    }
    /*#endif*/
    /*#if irid*/
    f0 = mix(f0, thin_film(nv) * mix(0.6, 1.0, metal), irid * 0.85);
    /*#endif*/
    let diffuse_color = base * (1.0 - metal) * (1.0 - transmission);
    let light_scale = frame.env.w;

    var direct = vec3<f32>(0.0);
    var spec_sum = vec3<f32>(0.0);
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    let receives = (u32(in.params.w + 0.5) & 2u) != 0u;
    var shadow = 1.0;
    /*#if shadow*/
    if (frame.shadow.x > 0.5 && receives) {
        // #if face
        /*#if skin*/
        shadow = shadow_factor(in.world_pos, skin_shadow_normal(sk, sk_i, n));
        /*#else*/
        shadow = shadow_factor(in.world_pos, n);
        /*#endif*/
        // #else
        shadow = shadow_factor(in.world_pos, n);
        // #endif
    }
    /*#endif*/
    let shadow_light = u32(frame.shadow.y + 0.5);
    /*#if sheen*/
    let sheen = unpack_rgb(mat.layer.x);
    let sheen_rough = max(unpack_hi(mat.layer.y), 0.07);
    let has_sheen = mat.layer.x > 0.5;
    var sheen_light = vec3<f32>(0.0);
    /*#endif*/
    /*#if clearcoat*/
    let cc_a = max(unpack_lo(mat.layer.y), 0.03) * max(unpack_lo(mat.layer.y), 0.03);
    /*#endif*/
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
        // #if outdoor
        if (li.pos_type.w > 3.5) {
            direct += diffuse_color / PI * mix(li.dir_range.xyz, li.color.rgb, n.y * 0.5 + 0.5) * light_scale;
            continue;
        }
        // #endif
        let la = light_at(li, in.world_pos);
        let l = la.xyz;
        var atten = la.w;
        /*#if shadow*/
        if (i == shadow_light) {
            atten = atten * shadow;
        }
        /*#endif*/
        // #if face
        /*#if skin*/
        // Skin takes its light here, unshadowed light past the terminator too.
        let block = skin_block(sk, sk_i, l);
        atten = atten * block;
        if (sk.on && la.w > 0.0) {
            let sh = select(1.0, shadow, i == shadow_light);
            let ra = li.color.rgb * la.w * block * light_scale;
            let lit = (skin_diffuse(sk, sk_i, n, l, sh) + skin_thin_light(sk, sk_i, l, sh) + skin_back(sk, sk_i, l, v, sh)) * diffuse_color * (vec3<f32>(1.0) - f0 * spec_w) / PI;
            direct = direct + (lit + skin_through(sk, sk_i, l, v, diffuse_color)) * ra;
            spec_sum = spec_sum + skin_wet(sk, sk_i, n, v, l) * ra * sh;
        }
        /*#endif*/
        // #endif
        // #if outdoor
        if (mat.pbr.z <= 0.001 && atten > 0.0) {
            if (sg_t > 0.001) {
                let through = pow(max(dot(v, -l), 0.0), 3.0);
                let back = clamp(-dot(n, l) * 0.7 + 0.3, 0.0, 1.0);
                let thin_tint = base * vec3<f32>(1.45, 1.34, 0.52);
                direct = direct + li.color.rgb * atten * light_scale * thin_tint * sg_t * (through + back * 0.24);
            } else if (sg_t < -0.001 && i == shadow_light) {
                let lift = -sg_t;
                let extra = max(lift - max(dot(n, l), 0.0), 0.0) / PI;
                let into = pow(max(dot(-v, l), 0.0), 5.0);
                direct = direct + li.color.rgb * atten * light_scale * diffuse_color * (extra + into * lift * 0.16);
            }
        }
        // #endif
        let nl = dot(n, l);
        if (nl <= 0.0 || atten <= 0.0) {
            continue;
        }
        let h = normalize(v + l);
        let nh = max(dot(n, h), 0.0);
        let vh = max(dot(v, h), 0.0);
        let f = f_schlick(f0, vh) * spec_w;
        // #if face
        /*#if skin*/
        let spec = f * skin_spec(sk, sk_i, nh, nv, nl, a);
        /*#else*/
        let spec = f * d_ggx(nh, a) * v_smith(nv, nl, a);
        /*#endif*/
        // #else
        let spec = f * d_ggx(nh, a) * v_smith(nv, nl, a);
        // #endif
        var cc = 0.0;
        /*#if clearcoat*/
        if (clearcoat > 0.0) {
            let fc = 0.04 + 0.96 * pow(1.0 - vh, 5.0);
            cc = clearcoat * fc * d_ggx(nh, cc_a) * v_smith(nv, nl, cc_a);
        }
        /*#endif*/
        let radiance = li.color.rgb * atten * nl * light_scale;
        let kd = (vec3<f32>(1.0) - f);
        // #if face
        /*#if skin*/
        direct = direct + kd * diffuse_color / PI * radiance * f32(!sk.on);
        /*#else*/
        direct = direct + kd * diffuse_color / PI * radiance;
        /*#endif*/
        // #else
        direct = direct + kd * diffuse_color / PI * radiance;
        // #endif
        spec_sum = spec_sum + (spec + vec3<f32>(cc)) * radiance;
        /*#if sheen*/
        if (has_sheen) {
            sheen_light = sheen_light + sheen * d_charlie(nh, sheen_rough) * v_neubelt(nv, nl) * radiance;
        }
        /*#endif*/
    }

    let env_k = frame.env.x;
    let r = reflect(-v, n);
    // #if face
    /*#if skin*/
    let spec_env = skin_env(sk, sk_i, r, rough) * env_brdf(f0, rough, nv) * spec_w * env_k * ao;
    /*#else*/
    let spec_env = env_radiance(r, rough) * env_brdf(f0, rough, nv) * spec_w * env_k * ao;
    /*#endif*/
    // #else
    let spec_env = env_radiance(r, rough) * env_brdf(f0, rough, nv) * spec_w * env_k * ao;
    // #endif
    let irradiance = (env_radiance(n, 1.0) * env_k * 0.6 + frame.ambient.rgb) * ao;
    var color = direct + diffuse_color * irradiance;
    spec_sum = spec_sum + spec_env;
    /*#if sheen*/
    if (has_sheen) {
        // The sheen layer sits on top and takes some light from the base
        // (a constant albedo estimate stands in for the Khronos lookup
        // table). Ambient sheen grows toward grazing angles.
        let keep = 1.0 - max(sheen.r, max(sheen.g, sheen.b)) * 0.18;
        let rim = 0.12 + 0.5 * pow(1.0 - nv, 3.0);
        color = color * keep + sheen_light + sheen * irradiance * rim * mix(0.6, 1.0, sheen_rough);
        spec_sum = spec_sum * keep;
    }
    /*#endif*/
    /*#if water*/
    if (is_water) {
        // Fresnel-weighted mirror image of the scene above (the mirrored pass
        // is flipped in x), rippled by the waves.
        var fres = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
        // #if print
        let pm_w = print_mats.m[u32(in.params.x + 0.5)];
        let w_stretch = pm_w.hl_a.x;
        let w_ripples = pm_w.hl_a.y;
        let w_puddles = pm_w.hl_a.z;
        var wet_k = 1.0;
        var wn = n;
        var rip_glint = 0.0;
        if (w_ripples > 0.001) {
            let rg = rain_ripple_grad(in.world_pos.xz, frame.cam_pos.w);
            wn = normalize(wn + vec3<f32>(rg.x, 0.0, rg.y) * w_ripples * 0.48);
            rip_glint = clamp(length(rg) * w_ripples * 0.65, 0.0, 1.0);
        }
        if (w_puddles > 0.001) {
            let pm_mask = wet_puddle_mask(in.world_pos.xz);
            wet_k = mix(1.0, mix(0.22, 1.0, pm_mask), w_puddles);
            let grit = sin(in.world_pos.x * 53.0) * cos(in.world_pos.z * 47.0) * (1.0 - pm_mask) * w_puddles * 0.12;
            wn = normalize(wn + vec3<f32>(grit, 0.0, -grit));
            color = color * mix(0.62, 0.22, pm_mask * w_puddles);
        }
        if (w_stretch > 0.001) {
            fres = mix(0.22, 0.98, pow(1.0 - nv, 1.65)) * mix(0.32, 1.0, wet_k);
        }
        // #endif
        // #if outdoor
        var refl = env_radiance(vec3<f32>(r.x, max(r.y, 0.002), r.z), rough) * env_k;
        // #else
        var refl = env_radiance(r, rough) * env_k;
        // #endif
        if (frame.water.z > 0.5 && frame.water.z < 1.5) {
            var uv = in.clip.xy * frame.water.xy;
            uv.x = 1.0 - uv.x;
            // #if print
            if (w_stretch > 0.001) {
                let jitter = vec2<f32>(wn.x * 0.055, wn.z * 0.048);
                let step_y = 0.015 * w_stretch * (1.0 + 1.15 * (1.0 - wet_k));
                var rsum = vec3<f32>(0.0);
                var asum = 0.0;
                var wtot = 0.0;
                for (var si = -4; si <= 4; si = si + 1) {
                    let wt = exp(-f32(si * si) * 0.16);
                    let suv = clamp(uv + jitter + vec2<f32>(0.0, f32(si) * step_y), vec2<f32>(0.002), vec2<f32>(0.998));
                    let m = textureSampleLevel(refl_tex, tex_samp, suv, 0.0);
                    rsum = rsum + m.rgb * wt;
                    asum = asum + m.a * wt;
                    wtot = wtot + wt;
                }
                let mrgb = rsum / wtot;
                let ma = asum / wtot;
                refl = mrgb * (1.0 + rip_glint * 0.45) + frame.fog_color.rgb * (1.0 - ma) * 0.55;
            } else {
            // #endif
            // #if outdoor
            uv = clamp(uv + vec2<f32>(n.x * 0.05, n.z * 0.24), vec2<f32>(0.002), vec2<f32>(0.998));
            let m = textureSampleLevel(refl_tex, tex_samp, uv, 0.0);
            let sky_r = select(frame.fog_color.rgb, env_radiance(vec3<f32>(r.x, max(r.y, 0.002), r.z), 0.0), frame.ambient.w > 4.5);
            refl = m.rgb + sky_r * (1.0 - m.a);
            color = color * (1.0 - fres);
            // #else
            uv = clamp(uv + n.xz * 0.05, vec2<f32>(0.002), vec2<f32>(0.998));
            // Where nothing is mirrored the water shows the sky near the
            // horizon (the fog colour), not the studio environment.
            let m = textureSampleLevel(refl_tex, tex_samp, uv, 0.0);
            refl = m.rgb + frame.fog_color.rgb * (1.0 - m.a);
            // #endif
            // #if print
            }
            // #endif
        }
        spec_sum = spec_sum - spec_env + refl * fres * mat.water.w;
    }
    /*#endif*/
    /*#if clearcoat*/
    if (clearcoat > 0.0) {
        let fc = 0.04 + 0.96 * pow(1.0 - nv, 5.0);
        spec_sum = spec_sum + env_radiance(r, max(unpack_lo(mat.layer.y), 0.03)) * fc * clearcoat * env_k;
    }
    /*#endif*/
    // #if face
    /*#if skin*/
    if (sk.on) {
        spec_sum = spec_sum + skin_wet_env(sk, sk_i, n, v) * env_k * ao;
        color = color + skin_thin_env(sk, sk_i) * diffuse_color * env_k * ao;
        color = color - diffuse_color * irradiance * skin_ambient_loss(sk, sk_i);
        // The mouth's inside, darker the deeper it goes.
        color = color * sk.occ;
        spec_sum = spec_sum * sk.occ;
    }
    /*#endif*/
    // #endif

    var alpha = opacity;
    /*#if transmission*/
    if (transmission > 0.0) {
        // See-through body: refracted environment tinted by the base color,
        // with coverage rising toward grazing angles (Fresnel).
        let fres = dielectric + (1.0 - dielectric) * pow(1.0 - nv, 5.0);
        let refr = refract(-v, n, 1.0 / ior);
        let body = env_radiance(refr, rough) * base * env_k * (1.0 - fres);
        let coverage = mix(0.06 + 0.25 * rough, 1.0, fres);
        color = color + body * transmission * coverage;
        alpha = alpha * mix(1.0, coverage, transmission);
    }
    /*#endif*/

    // Emission reads as a glowing tube: brightest facing the camera, falling
    // off toward silhouettes so shape survives tone mapping.
    color = color + emissive * (0.3 + 0.7 * sqrt(nv)) * EMISSIVE_SCALE;
// #if film
    // Glow (`water.w` on a non-water material): a soft fresnel rim of the
    // emissive colour, so a glowing prop keeps a bright halo at its edges.
    if (!is_water && mat.water.w > 0.5) {
        let rim = pow(1.0 - nv, unpack_lo(mat.water.w) * 8.0);
        color = color + emissive * unpack_hi(mat.water.w) * 4.0 * rim * EMISSIVE_SCALE;
    }
// #endif
    // #if face
    /*#if eye*/
    if (face_kind(u32(in.params.x + 0.5)) == 2u) {
        spec_sum = spec_sum * eye_tear_fade(u32(in.params.x + 0.5), in.uv);
    }
    /*#endif*/
    // #endif
    // Premultiplied output; bright reflections count as coverage so glass
    // highlights survive compositing over any background.
    var premul = color * alpha + spec_sum;
    alpha = clamp(max(alpha, luminance(spec_sum)), 0.0, 1.0);
    /*#if water*/
    if (is_water && frame.rim[1].z > 0.5) {
        // Open water fades out toward its rim, along a circle, into the
        // sky or background behind it, so a big sea plane never shows a
        // square edge.
        let d = in.world_pos.xz - frame.rim[0].xy;
        let u = frame.rim[0].zw;
        let q = vec2<f32>(dot(d, u), dot(d, vec2<f32>(-u.y, u.x))) * frame.rim[1].xy;
        let keep = 1.0 - smoothstep(0.6, 0.97, length(q));
        premul = premul * keep;
        alpha = alpha * keep;
    }
    /*#endif*/

    premul = apply_fog(premul, alpha, in.world_pos);
    // #if face
    /*#if coverage*/
    if (mat.tex.z > 3.5) {
        var soft_k = 1.0;
        /*#if hair*/
        if (in.tangent.w > 1.5) {
            soft_k = in.uv1.x;
        }
        /*#endif*/
        return soft_out(apply_fog(color + spec_sum, 1.0, in.world_pos), cov_a, cov_w, mat.tex.z, in.clip.xy, soft_k);
    }
    /*#endif*/
    // #endif
    return vec4<f32>(premul, alpha * coverage(mat.tex.z));
}

// #if fur
fn fur_shade(in: VsOut, mat: Material, fm: FurMat, front: bool, sampled_rgba: vec4<f32>) -> vec4<f32> {
    let h = clamp(in.uv1.x, 0.0, 1.0);
    var strand_var = 0.5;
    var clump_var = 0.5;
    if (fm.a.x < 1.5) {
        // Multi-layer clumped shell fur: macro tufts pull strands together into
        // organic pointed wolf-fur locks rather than uniform stippled noise.
        let t = frame.cam_pos.w * fm.b.w;
        let wind_uv = vec2<f32>(
            0.015 * sin(t + in.uv1.y * 6.28318),
            0.007 * cos(t * 1.6 + in.uv.x * 4.5),
        ) * h * h;
        let base_uv = in.uv + wind_uv;
        // Macro clump grid: bold, cohesive Arctic wolf-fur tufts
        let cp = base_uv * vec2<f32>(fm.a.y * 0.26, fm.a.y * 0.20);
        let ccell = floor(cp);
        let cf = fract(cp);
        var c_md = 8.0;
        var c_vec = vec2<f32>(0.0);
        var c_seed = 0.5;
        for (var cdy = -1; cdy <= 1; cdy = cdy + 1) {
            for (var cdx = -1; cdx <= 1; cdx = cdx + 1) {
                let g = vec2<f32>(f32(cdx), f32(cdy));
                let o = fur_hash2(ccell + g);
                let diff = g + o - cf;
                let d = length(diff);
                if (d < c_md) {
                    c_md = d;
                    c_vec = diff;
                    c_seed = o.x;
                }
            }
        }
        // Pull fine hair coordinates firmly toward the parent tuft tip for chunky, cohesive locks
        let pulled_uv = base_uv + c_vec * (h * 0.52 / vec2<f32>(fm.a.y * 0.26, fm.a.y * 0.20));
        let p = pulled_uv * vec2<f32>(fm.a.y * 0.62, fm.a.y * 0.48);
        let cell = floor(p);
        let f = fract(p);
        var md = 8.0;
        var seed = 0.5;
        for (var dy = -1; dy <= 1; dy = dy + 1) {
            for (var dx = -1; dx <= 1; dx = dx + 1) {
                let g = vec2<f32>(f32(dx), f32(dy));
                let o = fur_hash2(cell + g);
                let d = length(g + o - f);
                if (d < md) {
                    md = d;
                    seed = o.x;
                }
            }
        }
        // Dense continuous underfur (h < 0.32) tapering cleanly into soft cohesive clumps
        let clump_mask = clamp(1.0 - c_md * 0.48, 0.48, 1.0);
        let max_h = clamp((0.62 + 0.42 * c_seed) * (0.82 + 0.24 * seed) * clump_mask, 0.32, 1.06);
        let radius = clamp((max_h - h * 0.84) * 1.02, 0.0, 0.94);
        if (h > 0.26 && md > radius) {
            discard;
        }
        strand_var = seed;
        clump_var = c_seed;
    } else {
        if (sampled_rgba.a < 0.22) {
            discard;
        }
        let fin_luma = dot(sampled_rgba.rgb, vec3<f32>(0.299, 0.587, 0.114));
        strand_var = clamp(fin_luma * 1.05, 0.25, 0.92);
        clump_var = clamp(fin_luma, 0.25, 0.92);
    }
    let v = normalize(frame.cam_pos.xyz - in.world_pos);
    var n = normalize(in.normal);
    if (!front) {
        n = -n;
    }
    let fnv = clamp(abs(dot(n, v)), 1e-4, 1.0);
    // Natural 3-stop Arctic wolf/coyote fur melanin gradient; strictly neutral in CLAY mode
    let sat_hint = max(max(fm.tip_col.r, fm.tip_col.g), fm.tip_col.b) - min(min(fm.tip_col.r, fm.tip_col.g), fm.tip_col.b);
    let warm_w = smoothstep(0.05, 0.14, sat_hint);
    let mid_tint = mix(vec3<f32>(1.0, 1.0, 1.0), vec3<f32>(1.08, 0.96, 0.84), warm_w);
    let mid_col = mix(fm.root_col.rgb, fm.tip_col.rgb, 0.52) * mid_tint;
    var albedo = mix(fm.root_col.rgb, mid_col, smoothstep(0.0, 0.54, h));
    albedo = mix(albedo, fm.tip_col.rgb, smoothstep(0.48, 0.98, h));
    // Soft restrained tonal variation across clumps (no speckled noise)
    let tone_var = mix(1.0, (0.82 + 0.28 * clump_var) * (0.93 + 0.14 * strand_var), mix(0.25, 1.0, warm_w));
    albedo = albedo * tone_var * mat.base.rgb;
    let fur_ao = mix(mix(0.68, 0.28, warm_w), 1.0, pow(h, 0.88));
    let light_scale = frame.env.w;
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    var direct = vec3<f32>(0.0);
    let rim_tint = mix(albedo, fm.tip_col.rgb, 0.42);
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
        let la = light_at(li, in.world_pos);
        let l = la.xyz;
        let atten = la.w;
        if (atten <= 0.0) {
            continue;
        }
        let wrap = clamp((dot(n, l) + 0.38) / 1.38, 0.0, 1.0);
        let back = pow(clamp(dot(v, -l), 0.0, 1.0), 3.0) * (0.20 + 0.80 * h);
        let rim = pow(1.0 - fnv, 2.8) * fm.a.z * (0.22 + 0.78 * h);
        direct = direct + li.color.rgb * atten * light_scale * (albedo * wrap * 0.68 + rim_tint * (back * 0.16 + rim * 0.16));
    }
    let env_k = frame.env.x;
    let amb = (env_radiance(n, 1.0) * env_k * 0.34 + frame.ambient.rgb * 0.75) * albedo;
    let rim_env = pow(1.0 - fnv, 3.2) * fm.a.z * (0.20 + 0.80 * h) * rim_tint * (0.08 + 0.12 * env_k);
    let col = (direct + amb + rim_env) * fur_ao;
    let premul = apply_fog(col, 1.0, in.world_pos);
    return vec4<f32>(premul, 1.0);
}
// #endif

// #if wireframe
struct WireOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) @interpolate(flat) color: vec3<f32>,
    @location(1) facing: f32,
};

@vertex
fn vs_wire(v: VsIn) -> WireOut {
    let mat = materials.m[u32(v.params.x + 0.5)];
    var out: WireOut;
    if (mat.extra.w > -0.5) {
        out.clip = vec4<f32>(2.0, 2.0, 2.0, 1.0);
        out.color = vec3<f32>(0.0);
        out.facing = 0.0;
        return out;
    }
    let model = inst_model(v);
    var world = model * vec4<f32>(v.position, 1.0);
    // #if fur
    world = vec4<f32>(world.xyz + fur_wind_offset(world.xyz, v.uv1, fur_mats.m[u32(v.params.x + 0.5)]), 1.0);
    // #endif
    var clip = frame.view_proj * world;
    clip.z = clip.z - 0.00045 * clip.w;
    let s2 = vec3<f32>(dot(v.m0.xyz, v.m0.xyz), dot(v.m1.xyz, v.m1.xyz), dot(v.m2.xyz, v.m2.xyz));
    let n = normalize(mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz) * (v.normal / max(s2, vec3<f32>(1e-12))));
    let view_dir = normalize(frame.cam_pos.xyz - world.xyz);
    out.clip = clip;
    out.color = mat.base.rgb * v.tint.rgb;
    out.facing = abs(dot(n, view_dir));
    return out;
}

@fragment
fn fs_wire(in: WireOut) -> @location(0) vec4<f32> {
    let shade = mix(0.42, 1.05, pow(in.facing, 0.55));
    return vec4<f32>(in.color * shade, 1.0);
}
// #endif
