// Sprites: glyph quads (text) and camera-facing particle billboards.
// One pipeline; premultiplied blending, additive sprites write reduced alpha.

// #if lit-particles
const PI: f32 = 3.14159265;
const MAX_LIGHTS: u32 = 8u;

struct Light {
    pos_type: vec4<f32>,
    dir_range: vec4<f32>,
    color: vec4<f32>,
    cone: vec4<f32>,
};
// #endif

struct Frame {
    view_proj: mat4x4<f32>,
    cam_pos: vec4<f32>,
// #if lit-particles
    ambient: vec4<f32>,
    env: vec4<f32>,
    fog_color: vec4<f32>,
    shadow_mat: mat4x4<f32>,
    shadow: vec4<f32>,
    style: vec4<f32>,
    lights: array<Light, MAX_LIGHTS>,
    water: vec4<f32>,
    cascades: array<mat4x4<f32>, 3>,
    cascade_texel: vec4<f32>,
    sky: array<vec4<f32>, 5>,
// #endif
};

@group(0) @binding(0) var<uniform> frame: Frame;
// #if lit-particles
@group(0) @binding(1) var shadow_map: texture_depth_2d;
@group(0) @binding(2) var shadow_samp: sampler_comparison;
// #endif
@group(1) @binding(0) var atlas: texture_2d<f32>;
@group(1) @binding(1) var samp: sampler;
// #if lit-particles
// #if print
@group(1) @binding(2) var depth_tex: texture_2d<f32>;
// #endif
// #endif

struct VsIn {
    @builtin(vertex_index) vi: u32,
    @location(0) m0: vec4<f32>,
    @location(1) m1: vec4<f32>,
    @location(2) m2: vec4<f32>,
    @location(3) m3: vec4<f32>,
    @location(4) rect: vec4<f32>,
    @location(5) uv: vec4<f32>,
    @location(6) color: vec4<f32>,
    @location(8) clip0: vec4<f32>,
    @location(9) clip1: vec4<f32>,
    @location(7) style: vec4<f32>,
};

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) local: vec2<f32>,
    @location(2) @interpolate(flat) color: vec4<f32>,
    @location(3) @interpolate(flat) style: vec4<f32>,
    @location(4) world: vec3<f32>,
    @location(5) @interpolate(flat) clip0: vec4<f32>,
    @location(6) @interpolate(flat) clip1: vec4<f32>,
// #if lit-particles
    @location(7) @interpolate(flat) pmeta: vec4<f32>,
// #endif
};

fn clipped(p: vec2<f32>, c0: vec4<f32>, c1: vec4<f32>) -> bool {
    return false;
}

fn corner(vi: u32) -> vec2<f32> {
    var c = array<vec2<f32>, 6>(
        vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0),
        vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0));
    return c[vi];
}

fn right_of(d: vec3<f32>) -> vec3<f32> {
    let r = cross(d, vec3<f32>(0.0, 1.0, 0.0));
    return normalize(select(vec3<f32>(1.0, 0.0, 0.0), r, dot(r, r) > 1e-6));
}

// #if lit-particles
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
    let p = frame.shadow_mat * vec4<f32>(world_pos + n * 0.02, 1.0);
    let ndc = p.xyz / p.w;
    let uv = ndc.xy * vec2<f32>(0.5, -0.5) + 0.5;
// #endif
    let depth = ndc.z - frame.shadow.w;
    var sum = 0.0;
    for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
            let o = vec2<f32>(f32(x), f32(y)) * texel * 1.5 * soft;
            sum = sum + textureSampleCompareLevel(shadow_map, shadow_samp, uv + o, depth);
        }
    }
    let taps = 9.0;
// #if cascades
    let inside = all(uv01 >= vec2<f32>(margin)) && all(uv01 <= vec2<f32>(1.0 - margin)) && ndc.z <= 1.0 && p.w > 0.0;
// #else
    let inside = all(uv >= vec2<f32>(0.0)) && all(uv <= vec2<f32>(1.0)) && ndc.z <= 1.0 && p.w > 0.0;
// #endif
    return select(1.0, mix(1.0, sum / taps, frame.style.y), inside);
}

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

fn shade_lit(albedo: vec3<f32>, world_pos: vec3<f32>, r: vec2<f32>, wisp: f32, cov: f32) -> vec3<f32> {
    let dir = normalize(world_pos - frame.cam_pos.xyz);
    let right = right_of(dir);
    let up = cross(right, dir);
    let z = sqrt(max(0.04, 1.0 - min(dot(r, r), 0.96)));
    let b = (wisp - 0.5) * 0.85;
    let n = normalize(right * (r.x + b * 0.8) + up * (r.y + b) - dir * z);
    var direct = vec3<f32>(0.0);
    var amb = frame.ambient.rgb;
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    let shadow_light = u32(frame.shadow.y + 0.5);
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
// #if outdoor
        if (li.pos_type.w > 3.5) {
            amb = amb + mix(li.dir_range.xyz, li.color.rgb, n.y * 0.5 + 0.5) * 0.52;
            continue;
        }
// #endif
        let la = light_at(li, world_pos);
        let l = la.xyz;
        var atten = la.w;
        if (frame.shadow.x > 0.5 && i == shadow_light) {
            atten = atten * shadow_factor(world_pos, l);
        }
        let w = clamp((dot(n, l) + 0.52) / 1.52, 0.0, 1.0);
        let wrap = mix(0.14, 0.96, w * w * (3.0 - 2.0 * w));
        var hg = 0.0;
        if (li.pos_type.w < 1.5) {
            let dn = max(1.2304 - 0.96 * dot(dir, l), 0.10);
            hg = min(0.085 / (dn * sqrt(dn)), 0.42) * (0.25 + 0.70 * (1.0 - cov));
        }
        direct = direct + li.color.rgb * atten * (wrap + hg);
    }
    if (frame.ambient.w > 4.5) {
        let top = mix(frame.sky[1].rgb, frame.sky[0].rgb, max(n.y, 0.0));
        amb = amb + mix(frame.sky[2].rgb, top, n.y * 0.5 + 0.5) * frame.env.x * 0.36;
    }
    let self_occ = mix(0.72, 1.06, n.y * 0.5 + 0.5) * mix(0.78, 1.12, wisp);
    var rgb = albedo * (direct / PI * frame.env.w + amb) * self_occ;
    if (frame.env.z > 0.0) {
        rgb = mix(rgb, frame.fog_color.rgb, clamp(1.0 - exp(-frame.env.z * length(frame.cam_pos.xyz - world_pos)), 0.0, 0.9));
    }
    return rgb;
}
// #endif

@vertex
fn vs_sprite(v: VsIn) -> VsOut {
    let c = corner(v.vi);
    var out: VsOut;
    let kind = i32(v.style.x + 0.5);
    var world: vec3<f32>;
    if (kind == 0) {
        let mn = v.rect.xy;
        let mx = v.rect.zw;
        let center = (mn + mx) * 0.5;
        var p = center + (mix(mn, mx, c) - center) * vec2<f32>(v.style.z, v.style.z * v.m3.w);
        p.y = p.y + v.style.w;
        world = (mat4x4<f32>(v.m0, v.m1, v.m2, vec4<f32>(v.m3.xyz, 1.0)) * vec4<f32>(p, 0.0, 1.0)).xyz;
        out.uv = mix(v.uv.xy, v.uv.zw, vec2<f32>(c.x, 1.0 - c.y));
    } else if (kind == 6) {
        let center = v.m3.xyz;
        let dir = normalize(center - frame.cam_pos.xyz);
        let along = v.m0.xyz - dir * dot(v.m0.xyz, dir);
        let l = length(along);
        let ax = select(right_of(dir), along / l, l > 1e-5);
        let side = normalize(cross(dir, ax));
        let q = c - 0.5;
        let len = l * v.style.w + v.rect.x * 2.0;
        world = center + ax * (q.x - 0.5 + v.rect.x / len) * len + side * q.y * v.rect.x * 2.0;
        out.uv = vec2<f32>(0.0);
    } else {
        let center = v.m3.xyz;
        let dir = normalize(center - frame.cam_pos.xyz);
        let right = right_of(dir);
        let up = cross(right, dir);
        let q = c - 0.5;
        let s = sin(v.rect.y);
        let k = cos(v.rect.y);
        var r = vec2<f32>(q.x * k - q.y * s, q.x * s + q.y * k);
        if (kind == 2) {
            r.x = r.x * (0.35 + 0.65 * abs(sin(v.rect.y * 1.7 + v.rect.z)));
            r.y = r.y * 0.6;
        }
        let quad = select(select(1.0, 1.35, kind == 7), 4.0, kind == 1);
        world = center + (right * r.x + up * r.y) * v.rect.x * quad;
        out.uv = r * 2.0;
    }
    out.local = c - 0.5;
    out.clip = frame.view_proj * vec4<f32>(world, 1.0);
    out.color = v.color;
    out.style = v.style;
    out.world = world;
    out.clip0 = v.clip0;
    out.clip1 = v.clip1;
// #if lit-particles
    out.pmeta = v.rect;
// #endif
    return out;
}

@fragment
fn fs_sprite(in: VsOut) -> @location(0) vec4<f32> {
    let kind = i32(in.style.x + 0.5);
    let d = length(in.local) * 2.0;
    var cov = 1.0;
// #if lit-particles
    var wisp = 0.5;
// #endif
    if (kind == 0) {
        cov = textureSampleLevel(atlas, samp, in.uv, 0.0).r;
    } else if (kind == 1) {
        let core = exp(-d * d * 60.0) + exp(-d * d * 12.0) * 0.25;
        let flare = exp(-abs(in.local.x) * 90.0) * exp(-abs(in.local.y) * 9.0)
                  + exp(-abs(in.local.y) * 90.0) * exp(-abs(in.local.x) * 9.0);
        cov = clamp(core + flare * 0.35, 0.0, 1.0);
    } else if (kind == 2) {
        cov = 1.0;
    } else if (kind == 3) {
        cov = smoothstep(1.0, 0.9, d) * (0.55 + 0.45 * smoothstep(0.5, 0.95, d));
    } else if (kind == 4) {
        cov = pow(clamp(1.0 - d, 0.0, 1.0), 2.0) * 0.6;
    } else if (kind == 6) {
        let w = in.local.y * 2.0;
        cov = exp(-w * w * 6.0) * smoothstep(-0.5, 0.2, in.local.x) * smoothstep(0.5, 0.3, in.local.x);
// #if lit-particles
    } else if (kind == 7) {
        if (d >= 1.0) { discard; }
        let su = vec2<f32>(in.pmeta.z * 7.3, in.pmeta.z * 11.7);
        let n1 = fbm(in.local * 3.6 + su + vec2<f32>(0.0, -in.pmeta.w * 0.7));
        let n2 = fbm(in.local * 7.2 - su * 0.7 + vec2<f32>(n1 * 1.2, in.pmeta.w * 0.4));
        wisp = clamp(n1 * 0.58 + n2 * 0.42, 0.0, 1.0);
        let rad = clamp(1.0 - d, 0.0, 1.0);
        cov = smoothstep(0.14, 0.84, rad * (0.28 + 1.32 * wisp)) * rad * (0.35 + 0.65 * wisp);
// #if print
        let gd = textureLoad(depth_tex, vec2<i32>(in.clip.xy), 0).w;
        if (gd > 0.001) {
            cov = cov * smoothstep(0.0, max(in.pmeta.x * 0.55, 0.35), gd - 1.0 / max(in.clip.w, 1e-5));
        }
// #endif
// #endif
    } else {
        cov = smoothstep(1.0, 0.0, d);
    }
    let a = in.color.a * cov;
    if (a <= 0.002 || clipped(in.world.xy, in.clip0, in.clip1)) { discard; }
    var rgb = in.color.rgb;
// #if lit-particles
    if (kind != 0 && in.style.z > 0.5) {
        rgb = shade_lit(rgb, in.world, in.uv, wisp, cov);
    }
// #endif
    return vec4<f32>(rgb * a, select(a, a * 0.5, in.style.y > 0.5));
}
