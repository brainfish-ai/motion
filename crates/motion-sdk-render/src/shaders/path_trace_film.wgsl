// Film-grade cross-platform GPU path tracer compute shader.
//
// Core sampling, thin-lens iris aperture, GGX VNDF microfacet BRDF,
// analytical atmospheric sky, and height-fog scattering techniques adapted
// from mechanical-evolution (MIT License, Copyright (c) 2026 pradeepxkapoor).
//
// Portable WGSL with stackless PLOC BVH traversal (no ray-query extension
// required), targeting Metal, Vulkan, and DX12 via wgpu.

const PI: f32 = 3.14159265359;
const TAU: f32 = 6.28318530718;
const INV_PI: f32 = 0.31830988618;
const INF: f32 = 1e30;
const EPS: f32 = 1e-4;

struct FilmUniforms {
    cam_pos_aperture: vec4<f32>,
    cam_right_tanx: vec4<f32>,
    cam_up_tany: vec4<f32>,
    cam_fwd_focus: vec4<f32>,
    sky_zenith_haze: vec4<f32>,
    sky_horizon_hazeg: vec4<f32>,
    sky_ground_env: vec4<f32>,
    sun_dir_size: vec4<f32>,
    sun_col_issky: vec4<f32>,
    fog_col_density: vec4<f32>,
    fog_amb_aniso: vec4<f32>,
    fog_params: vec4<f32>,
    params0: vec4<u32>,
    params1: vec4<u32>,
    params2: vec4<u32>,
}

struct BvhNode {
    min_b: vec3<f32>,
    link: u32,
    max_b: vec3<f32>,
    count: u32,
}

struct FilmTriangle {
    v0: vec4<f32>,
    v1: vec4<f32>,
    v2: vec4<f32>,
    n0: vec4<f32>,
    n1: vec4<f32>,
    n2: vec4<f32>,
    uv0: vec2<f32>,
    uv1: vec2<f32>,
    uv2: vec2<f32>,
    material_idx: u32,
    _pad: u32,
}

struct FilmMaterial {
    base_rough: vec4<f32>,
    pbr: vec4<f32>,
    extra: vec4<f32>,
    emissive_weather: vec4<f32>,
    absorption: vec4<f32>,
}

struct FilmLight {
    pos_radius: vec4<f32>,
    color_range: vec4<f32>,
    spot_cos: vec4<f32>,
    kind_pen: vec4<f32>,
}

struct Hit {
    hit: bool,
    t: f32,
    tri: u32,
    bary: vec2<f32>,
}

struct SampleEval {
    pos: vec3<f32>,
    n: vec3<f32>,
    ffn: vec3<f32>,
    front: bool,
    uv: vec2<f32>,
    albedo: vec3<f32>,
    rough: f32,
    kind_penllic: f32,
    trans: f32,
    ior: f32,
    cc: f32,
    ccr: f32,
    sheen: f32,
    spec: f32,
    emissive: vec3<f32>,
    absorption: vec3<f32>,
}

@group(0) @binding(0) var<uniform> u: FilmUniforms;
@group(0) @binding(1) var<storage, read> bvh_nodes: array<BvhNode>;
@group(0) @binding(2) var<storage, read> triangles: array<FilmTriangle>;
@group(0) @binding(3) var<storage, read> materials: array<FilmMaterial>;
@group(0) @binding(4) var<storage, read> lights: array<FilmLight>;
@group(0) @binding(5) var<storage, read_write> acc_aovs: array<vec4<f32>>;

// Stratified R2 + PCG hybrid RNG adapted from mechanical-evolution (MIT).
fn hash3u(v_in: vec3<u32>) -> vec3<u32> {
    var v = v_in * 1664525u + 1013904223u;
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    v = v ^ (v >> vec3<u32>(16u));
    v.x += v.y * v.z;
    v.y += v.z * v.x;
    v.z += v.x * v.y;
    return v;
}

fn pcg_next(state: ptr<function, u32>) -> f32 {
    let s = (*state) * 747796405u + 2891336453u;
    *state = s;
    let w = ((s >> ((s >> 28u) + 4u)) ^ s) * 277803737u;
    return f32((w >> 22u) ^ w) * (1.0 / 4294967296.0);
}

fn rng_init(px: u32, py: u32, s: u32, seed: u32) -> u32 {
    let h = hash3u(vec3<u32>(px, py, s + seed * 1973u));
    return h.x ^ h.y ^ h.z ^ 0x9e3779b9u;
}

fn r2_jitter(px: u32, py: u32, s: u32, seed: u32) -> vec2<f32> {
    let h = vec2<f32>(hash3u(vec3<u32>(px, py, seed)).xy) * (1.0 / 4294967296.0);
    let r2 = vec2<f32>(0.7548776662, 0.5698402910) * f32(s + 1u);
    return fract(h + r2);
}

fn hash_f32(p_in: vec3<f32>) -> f32 {
    var p = fract(p_in * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
}

fn value_noise(p: vec3<f32>) -> f32 {
    let i = floor(p);
    let f = fract(p);
    let w = f * f * (3.0 - 2.0 * f);
    let n000 = hash_f32(i + vec3<f32>(0.0, 0.0, 0.0));
    let n100 = hash_f32(i + vec3<f32>(1.0, 0.0, 0.0));
    let n010 = hash_f32(i + vec3<f32>(0.0, 1.0, 0.0));
    let n110 = hash_f32(i + vec3<f32>(1.0, 1.0, 0.0));
    let n001 = hash_f32(i + vec3<f32>(0.0, 0.0, 1.0));
    let n101 = hash_f32(i + vec3<f32>(1.0, 0.0, 1.0));
    let n011 = hash_f32(i + vec3<f32>(0.0, 1.0, 1.0));
    let n111 = hash_f32(i + vec3<f32>(1.0, 1.0, 1.0));
    let x00 = mix(n000, n100, w.x);
    let x10 = mix(n010, n110, w.x);
    let x01 = mix(n001, n101, w.x);
    let x11 = mix(n011, n111, w.x);
    let y0 = mix(x00, x10, w.y);
    let y1 = mix(x01, x11, w.y);
    return mix(y0, y1, w.z);
}

fn fbm3(p: vec3<f32>) -> f32 {
    var sum = 0.0;
    var amp = 0.5;
    var freq = 1.0;
    for (var i = 0; i < 3; i += 1) {
        sum += amp * value_noise(p * freq);
        freq *= 2.03;
        amp *= 0.5;
    }
    return sum;
}

fn safe_color(c: vec3<f32>) -> vec3<f32> {
    let lo = vec3<f32>(0.0);
    let hi = vec3<f32>(1e4);
    let clean = select(c, lo, c != c);
    return clamp(clean, lo, hi);
}

fn build_basis(n: vec3<f32>, t_out: ptr<function, vec3<f32>>, b_out: ptr<function, vec3<f32>>) {
    let s = select(-1.0, 1.0, n.z >= 0.0);
    let a = -1.0 / (s + n.z);
    let b = n.x * n.y * a;
    *t_out = vec3<f32>(1.0 + s * n.x * n.x * a, s * b, -s * n.x);
    *b_out = vec3<f32>(b, s + n.y * n.y * a, -n.y);
}

fn cos_dir(n: vec3<f32>, u1: f32, u2: f32) -> vec3<f32> {
    let r = sqrt(max(u1, 0.0));
    let phi = TAU * u2;
    var t: vec3<f32>;
    var b: vec3<f32>;
    build_basis(n, &t, &b);
    return normalize(t * (r * cos(phi)) + b * (r * sin(phi)) + n * sqrt(max(1.0 - u1, 0.0)));
}

fn cone_dir(axis: vec3<f32>, cos_max: f32, u1: f32, u2: f32) -> vec3<f32> {
    let c = mix(cos_max, 1.0, u1);
    let s = sqrt(max(1.0 - c * c, 0.0));
    let phi = TAU * u2;
    var t: vec3<f32>;
    var b: vec3<f32>;
    build_basis(axis, &t, &b);
    return normalize(t * (s * cos(phi)) + b * (s * sin(phi)) + axis * c);
}

// Polygonal 7-blade aperture sampling for macro bokeh (adapted from mechanical-evolution, MIT).
fn sample_iris(u1: f32, u2: f32) -> vec2<f32> {
    let blades = 7.0;
    let r = sqrt(max(u1, 0.0));
    let a = u2 * TAU;
    let sec = TAU / blades;
    let k = (a - floor(a / sec) * sec) - sec * 0.5;
    let poly = cos(sec * 0.5) / max(cos(k), 0.1);
    let pr = r * poly;
    return vec2<f32>(cos(a), sin(a)) * pr;
}

fn intersect_aabb(ro: vec3<f32>, inv_d: vec3<f32>, bmin: vec3<f32>, bmax: vec3<f32>, t_max: f32) -> bool {
    let t0 = (bmin - ro) * inv_d;
    let t1 = (bmax - ro) * inv_d;
    let tmin_v = min(t0, t1);
    let tmax_v = max(t0, t1);
    let tmin = max(max(tmin_v.x, tmin_v.y), max(tmin_v.z, 0.0));
    let tmax = min(min(tmax_v.x, tmax_v.y), min(tmax_v.z, t_max));
    return tmax >= tmin;
}

fn intersect_tri(ro: vec3<f32>, rd: vec3<f32>, idx: u32, t_max: f32) -> Hit {
    var out = Hit(false, t_max, idx, vec2<f32>(0.0));
    let tri = triangles[idx];
    let v0 = tri.v0.xyz;
    let e1 = tri.v1.xyz - v0;
    let e2 = tri.v2.xyz - v0;
    let p = cross(rd, e2);
    let det = dot(e1, p);
    if (abs(det) < 1e-8) {
        return out;
    }
    let inv = 1.0 / det;
    let tv = ro - v0;
    let bu = dot(tv, p) * inv;
    if (bu < 0.0 || bu > 1.0) {
        return out;
    }
    let q = cross(tv, e1);
    let bv = dot(rd, q) * inv;
    if (bv < 0.0 || bu + bv > 1.0) {
        return out;
    }
    let t = dot(e2, q) * inv;
    if (t > EPS && t < t_max) {
        out.hit = true;
        out.t = t;
        out.bary = vec2<f32>(bu, bv);
    }
    return out;
}

fn trace_closest(ro: vec3<f32>, rd: vec3<f32>, t_limit: f32) -> Hit {
    var best = Hit(false, t_limit, 0u, vec2<f32>(0.0));
    let n_nodes = u.params1.x;
    if (n_nodes == 0u) {
        return best;
    }
    let inv_d = vec3<f32>(
        select(1.0 / rd.x, 1e30, abs(rd.x) < 1e-8),
        select(1.0 / rd.y, 1e30, abs(rd.y) < 1e-8),
        select(1.0 / rd.z, 1e30, abs(rd.z) < 1e-8),
    );
    var idx = 0u;
    loop {
        if (idx >= n_nodes) {
            break;
        }
        let node = bvh_nodes[idx];
        if (intersect_aabb(ro, inv_d, node.min_b, node.max_b, best.t)) {
            if (node.count > 0u) {
                for (var k = 0u; k < node.count; k += 1u) {
                    let h = intersect_tri(ro, rd, node.link + k, best.t);
                    if (h.hit) {
                        best = h;
                    }
                }
                idx += 1u;
            } else {
                idx += 1u;
            }
        } else {
            if (node.count > 0u) {
                idx += 1u;
            } else {
                idx = node.link;
            }
        }
    }
    return best;
}

fn trace_occluded(ro: vec3<f32>, rd: vec3<f32>, t_limit: f32) -> bool {
    let n_nodes = u.params1.x;
    if (n_nodes == 0u) {
        return false;
    }
    let inv_d = vec3<f32>(
        select(1.0 / rd.x, 1e30, abs(rd.x) < 1e-8),
        select(1.0 / rd.y, 1e30, abs(rd.y) < 1e-8),
        select(1.0 / rd.z, 1e30, abs(rd.z) < 1e-8),
    );
    var idx = 0u;
    loop {
        if (idx >= n_nodes) {
            break;
        }
        let node = bvh_nodes[idx];
        if (intersect_aabb(ro, inv_d, node.min_b, node.max_b, t_limit)) {
            if (node.count > 0u) {
                for (var k = 0u; k < node.count; k += 1u) {
                    let h = intersect_tri(ro, rd, node.link + k, t_limit);
                    if (h.hit) {
                        let mat = materials[triangles[h.tri].material_idx];
                        if (mat.pbr.y < 0.75) {
                            return true;
                        }
                    }
                }
                idx += 1u;
            } else {
                idx += 1u;
            }
        } else {
            if (node.count > 0u) {
                idx += 1u;
            } else {
                idx = node.link;
            }
        }
    }
    return false;
}

fn hg_phase(cos_t: f32, g: f32) -> f32 {
    let g2 = g * g;
    let denom = pow(max(1.0 + g2 - 2.0 * g * cos_t, 1e-3), 1.5);
    return (1.0 - g2) / (4.0 * PI * denom);
}

fn eval_sky(rd: vec3<f32>, include_sun: bool) -> vec3<f32> {
    let is_sky = u.sun_col_issky.w > 0.5;
    let env_i = u.sky_ground_env.w;
    if (!is_sky) {
        return u.sky_horizon_hazeg.xyz * env_i;
    }
    let y = clamp(rd.y, -1.0, 1.0);
    let up = pow(max(y, 0.0), 0.55);
    var col = mix(u.sky_horizon_hazeg.xyz, u.sky_zenith_haze.xyz, up);
    if (y < 0.0) {
        col = mix(u.sky_horizon_hazeg.xyz, u.sky_ground_env.xyz, clamp(-y * 3.0, 0.0, 1.0));
    }
    let sun_dir = normalize(u.sun_dir_size.xyz);
    let sun_col = u.sun_col_issky.xyz;
    let haze = u.sky_zenith_haze.w;
    let haze_g = u.sky_horizon_hazeg.w;
    let cos_s = dot(rd, sun_dir);
    if (haze > 0.0) {
        col += sun_col * (haze * hg_phase(cos_s, haze_g) * 0.25);
    }
    if (include_sun && length(sun_col) > 0.0) {
        let cos_disc = cos(u.sun_dir_size.w);
        if (cos_s > cos_disc) {
            col += sun_col * 8.0;
        }
    }
    return safe_color(col * env_i);
}

fn eval_surface(ro: vec3<f32>, rd: vec3<f32>, hit: Hit) -> SampleEval {
    let tri = triangles[hit.tri];
    let w = 1.0 - hit.bary.x - hit.bary.y;
    let pos = ro + rd * hit.t;
    var n = normalize(tri.n0.xyz * w + tri.n1.xyz * hit.bary.x + tri.n2.xyz * hit.bary.y);
    let uv = tri.uv0 * w + tri.uv1 * hit.bary.x + tri.uv2 * hit.bary.y;
    let mat = materials[tri.material_idx];

    var albedo = mat.base_rough.xyz;
    var rough = clamp(mat.base_rough.w, 0.02, 1.0);
    let kind_penllic = clamp(mat.pbr.x, 0.0, 1.0);
    let trans = clamp(mat.pbr.y, 0.0, 1.0);
    let ior = max(mat.pbr.z, 1.01);
    let cc = clamp(mat.pbr.w, 0.0, 1.0);
    let ccr = clamp(mat.extra.x, 0.02, 1.0);
    let sheen = clamp(mat.extra.y, 0.0, 1.0);
    let spec = clamp(mat.extra.z, 0.0, 1.0);
    let brushed = clamp(mat.extra.w, 0.0, 1.0);
    let weathering = clamp(mat.emissive_weather.w, 0.0, 1.0);

    // Subtle procedural brushed-kind_penl grain and weathering patina variation.
    if (brushed > 0.01) {
        let grain = value_noise(vec3<f32>(pos.x * 95.0, pos.y * 8.0, pos.z * 95.0)) - 0.5;
        rough = clamp(rough + grain * 0.14 * brushed, 0.04, 0.95);
        albedo *= 1.0 + grain * 0.08 * brushed;
        var t_b: vec3<f32>;
        var b_b: vec3<f32>;
        build_basis(n, &t_b, &b_b);
        n = normalize(n + t_b * (grain * 0.06 * brushed));
    }
    if (weathering > 0.01) {
        let pat = fbm3(pos * 4.5);
        let mask = smoothstep(0.42, 0.78, pat) * weathering;
        albedo = mix(albedo, albedo * vec3<f32>(0.62, 0.56, 0.48), mask * 0.48);
        rough = clamp(mix(rough, 0.82, mask * 0.42), 0.02, 1.0);
    }

    let front = dot(n, rd) < 0.0;
    let ffn = select(-n, n, front);

    return SampleEval(
        pos,
        n,
        ffn,
        front,
        uv,
        safe_color(albedo),
        rough,
        kind_penllic,
        trans,
        ior,
        cc,
        ccr,
        sheen,
        spec,
        safe_color(mat.emissive_weather.xyz),
        max(mat.absorption.xyz, vec3<f32>(0.0)),
    );
}

fn fresnel_schlick(cos_t: f32, f0: vec3<f32>) -> vec3<f32> {
    let x = clamp(1.0 - cos_t, 0.0, 1.0);
    let x2 = x * x;
    return f0 + (vec3<f32>(1.0) - f0) * (x2 * x2 * x);
}

fn fresnel_dielectric(cos_i: f32, eta: f32) -> f32 {
    let sin_t2 = eta * eta * max(0.0, 1.0 - cos_i * cos_i);
    if (sin_t2 >= 1.0) {
        return 1.0;
    }
    let cos_t = sqrt(1.0 - sin_t2);
    let rs = (eta * cos_i - cos_t) / (eta * cos_i + cos_t);
    let rp = (cos_i - eta * cos_t) / (cos_i + eta * cos_t);
    return 0.5 * (rs * rs + rp * rp);
}

fn ggx_d(ndh: f32, a: f32) -> f32 {
    let a2 = a * a;
    let d = ndh * ndh * (a2 - 1.0) + 1.0;
    return a2 / max(PI * d * d, 1e-6);
}

fn smith_g1(ndv: f32, a: f32) -> f32 {
    let a2 = a * a;
    return (2.0 * ndv) / max(ndv + sqrt(a2 + (1.0 - a2) * ndv * ndv), 1e-6);
}

// GGX VNDF importance sampling (adapted from mechanical-evolution, MIT).
fn sample_ggx_vndf(ve: vec3<f32>, a: f32, u1: f32, u2: f32) -> vec3<f32> {
    let vh = normalize(vec3<f32>(a * ve.x, a * ve.y, ve.z));
    let lensq = vh.x * vh.x + vh.y * vh.y;
    let t1 = select(vec3<f32>(1.0, 0.0, 0.0), vec3<f32>(-vh.y, vh.x, 0.0) / sqrt(lensq), lensq > 1e-7);
    let t2 = cross(vh, t1);
    let r = sqrt(max(u1, 0.0));
    let phi = TAU * u2;
    let p1 = r * cos(phi);
    var p2 = r * sin(phi);
    let s = 0.5 * (1.0 + vh.z);
    p2 = mix(sqrt(max(1.0 - p1 * p1, 0.0)), p2, s);
    let nh = p1 * t1 + p2 * t2 + sqrt(max(1.0 - p1 * p1 - p2 * p2, 0.0)) * vh;
    return normalize(vec3<f32>(a * nh.x, a * nh.y, max(nh.z, 1e-5)));
}

fn eval_brdf(s: SampleEval, v: vec3<f32>, l: vec3<f32>) -> vec3<f32> {
    let ndl = dot(s.ffn, l);
    let ndv = dot(s.ffn, v);
    if (ndl <= 0.0 || ndv <= 0.0) {
        return vec3<f32>(0.0);
    }
    let h = normalize(v + l);
    let ndh = max(dot(s.ffn, h), 0.0);
    let vdh = max(dot(v, h), 0.0);

    let f0 = mix(vec3<f32>(0.04 * s.spec), s.albedo, s.kind_penllic);
    let f = fresnel_schlick(vdh, f0);
    let a = max(s.rough * s.rough, 1e-3);
    let d = ggx_d(ndh, a);
    let g = smith_g1(ndv, a) * smith_g1(ndl, a);
    let spec_term = (f * d * g) / max(4.0 * ndv * ndl, 1e-4);

    let kd = (vec3<f32>(1.0) - f) * (1.0 - s.kind_penllic) * (1.0 - s.trans);
    var out = kd * s.albedo * INV_PI + spec_term;

    if (s.cc > 0.0) {
        let ca = max(s.ccr * s.ccr, 1e-3);
        let cd = ggx_d(ndh, ca);
        let cg = smith_g1(ndv, ca) * smith_g1(ndl, ca);
        let cf = fresnel_schlick(vdh, vec3<f32>(0.04)).x;
        out += vec3<f32>(s.cc * cf * cd * cg / max(4.0 * ndv * ndl, 1e-4));
    }
    if (s.sheen > 0.0) {
        let rim = pow(clamp(1.0 - vdh, 0.0, 1.0), 5.0);
        out += s.albedo * (s.sheen * rim * INV_PI);
    }
    return out;
}

fn fog_density_at(p: vec3<f32>) -> f32 {
    let base_y = u.fog_params.x;
    let falloff = max(u.fog_params.y, 0.5);
    let h = max(p.y - base_y, 0.0);
    return u.fog_col_density.w * exp(-h / falloff);
}

// Single-scattering height-fog march with Henyey-Greenstein phase and shadow rays.
fn march_fog(ro: vec3<f32>, rd: vec3<f32>, max_t: f32, rng: ptr<function, u32>, inscat_out: ptr<function, vec3<f32>>) -> f32 {
    *inscat_out = vec3<f32>(0.0);
    if (u.params2.x == 0u || u.fog_col_density.w <= 0.0) {
        return 1.0;
    }
    let dist = min(max_t, u.fog_params.z);
    if (dist <= 0.01) {
        return 1.0;
    }
    let steps = max(u.params2.y, 4u);
    let dt = dist / f32(steps);
    let jitter = pcg_next(rng);
    let fog_col = u.fog_col_density.xyz;
    let fog_amb = u.fog_amb_aniso.xyz;
    let g = u.fog_amb_aniso.w;
    let n_lights = u.params1.y;
    let has_sun = u.sun_col_issky.w > 0.5 && length(u.sun_col_issky.xyz) > 0.0;
    let sun_dir = normalize(u.sun_dir_size.xyz);

    var trans = 1.0;
    var acc = vec3<f32>(0.0);
    for (var i = 0u; i < steps; i += 1u) {
        let t = (f32(i) + jitter) * dt;
        let p = ro + rd * t;
        let sigma = fog_density_at(p);
        if (sigma > 1e-5) {
            let step_t = exp(-sigma * dt);
            var lum = fog_amb;
            if (has_sun) {
                if (!trace_occluded(p, sun_dir, 100.0)) {
                    lum += u.sun_col_issky.xyz * (hg_phase(dot(rd, sun_dir), g) * 0.9);
                }
            }
            for (var li = 0u; li < n_lights; li += 1u) {
                let lgt = lights[li];
                let kind = u32(lgt.kind_pen.x + 0.5);
                if (kind == 0u) {
                    let ld = normalize(lgt.pos_radius.xyz);
                    if (!trace_occluded(p, ld, 100.0)) {
                        lum += lgt.color_range.xyz * (hg_phase(dot(rd, ld), g) * 1.4);
                    }
                } else {
                    let to_l = lgt.pos_radius.xyz - p;
                    let d2 = dot(to_l, to_l);
                    let d = sqrt(max(d2, 1e-5));
                    if (lgt.color_range.w > 0.0 && d > lgt.color_range.w) {
                        continue;
                    }
                    let ld = to_l / d;
                    var atten = 1.0 / max(d2, 0.25);
                    if (kind == 2u) {
                        let c = dot(-ld, normalize(lgt.spot_cos.xyz));
                        if (c < lgt.spot_cos.w) {
                            continue;
                        }
                        let edge = mix(1.0, lgt.spot_cos.w, max(lgt.kind_pen.y, 0.01));
                        atten *= clamp((c - lgt.spot_cos.w) / max(edge - lgt.spot_cos.w, 1e-3), 0.0, 1.0);
                    }
                    if (!trace_occluded(p, ld, d - 0.02)) {
                        lum += lgt.color_range.xyz * (atten * hg_phase(dot(rd, ld), g) * 1.6);
                    }
                }
            }
            acc += trans * (1.0 - step_t) * fog_col * lum;
            trans *= step_t;
            if (trans < 0.01) {
                break;
            }
        }
    }
    *inscat_out = safe_color(acc);
    return trans;
}

fn eval_nee(s: SampleEval, v: vec3<f32>, rng: ptr<function, u32>) -> vec3<f32> {
    if (s.trans > 0.8) {
        return vec3<f32>(0.0);
    }
    var sum = vec3<f32>(0.0);
    let org = s.pos + s.ffn * (EPS * 2.0);
    let n_lights = u.params1.y;

    for (var i = 0u; i < n_lights; i += 1u) {
        let lgt = lights[i];
        let kind = u32(lgt.kind_pen.x + 0.5);
        if (kind == 0u) {
            let axis = normalize(lgt.pos_radius.xyz);
            let cos_max = sqrt(max(1.0 - lgt.pos_radius.w * lgt.pos_radius.w, 0.0));
            let ld = cone_dir(axis, cos_max, pcg_next(rng), pcg_next(rng));
            let ndl = dot(s.ffn, ld);
            if (ndl > 0.0 && !trace_occluded(org, ld, INF)) {
                sum += eval_brdf(s, v, ld) * lgt.color_range.xyz * ndl;
            }
        } else {
            let to_l = lgt.pos_radius.xyz - s.pos;
            let dist = length(to_l);
            if (dist < 1e-4) {
                continue;
            }
            if (lgt.color_range.w > 0.0 && dist > lgt.color_range.w) {
                continue;
            }
            let axis = to_l / dist;
            let sin_r = clamp(lgt.pos_radius.w / dist, 0.0, 0.99);
            let cos_max = sqrt(max(1.0 - sin_r * sin_r, 0.0));
            let ld = cone_dir(axis, cos_max, pcg_next(rng), pcg_next(rng));
            let ndl = dot(s.ffn, ld);
            if (ndl <= 0.0) {
                continue;
            }
            var atten = 1.0 / max(dist * dist, 0.05);
            if (lgt.color_range.w > 0.0) {
                let r = clamp(1.0 - pow(dist / lgt.color_range.w, 4.0), 0.0, 1.0);
                atten *= r * r;
            }
            if (kind == 2u) {
                let c = dot(-ld, normalize(lgt.spot_cos.xyz));
                if (c < lgt.spot_cos.w) {
                    continue;
                }
                let inner = mix(1.0, lgt.spot_cos.w, max(1.0 - lgt.kind_pen.y, 0.01));
                atten *= clamp((c - lgt.spot_cos.w) / max(inner - lgt.spot_cos.w, 1e-3), 0.0, 1.0);
            }
            if (!trace_occluded(org, ld, max(dist - lgt.pos_radius.w * 0.5, EPS))) {
                sum += eval_brdf(s, v, ld) * lgt.color_range.xyz * (ndl * atten);
            }
        }
    }

    // Analytical sky sun disc NEE.
    if (u.sun_col_issky.w > 0.5 && length(u.sun_col_issky.xyz) > 0.0) {
        let axis = normalize(u.sun_dir_size.xyz);
        let ld = cone_dir(axis, cos(u.sun_dir_size.w), pcg_next(rng), pcg_next(rng));
        let ndl = dot(s.ffn, ld);
        if (ndl > 0.0 && !trace_occluded(org, ld, INF)) {
            sum += eval_brdf(s, v, ld) * u.sun_col_issky.xyz * ndl;
        }
    }
    return safe_color(sum);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
    let w = u.params0.x;
    let h = u.params0.y;
    if (gid.x >= w || gid.y >= h) {
        return;
    }
    let px = gid.x;
    let py = gid.y;
    let px_idx = py * w + px;
    let px_count = w * h;
    let batch = u.params0.z;
    let max_bounces = u.params0.w;
    let sample_offset = u.params1.z;
    let seed = u.params1.w;
    let clamp_max = u.fog_params.w;

    var sum_c = vec3<f32>(0.0);
    var sum_a = vec3<f32>(0.0);
    var sum_n = vec3<f32>(0.0);

    for (var b = 0u; b < batch; b += 1u) {
        let si = sample_offset + b;
        var rng = rng_init(px, py, si, seed);
        let jit = r2_jitter(px, py, si, seed);
        let u_ndc = (f32(px) + jit.x) / f32(w) * 2.0 - 1.0;
        let v_ndc = 1.0 - (f32(py) + jit.y) / f32(h) * 2.0;

        var ro = u.cam_pos_aperture.xyz;
        var rd = normalize(
            u.cam_fwd_focus.xyz
            + u.cam_right_tanx.xyz * (u_ndc * u.cam_right_tanx.w)
            + u.cam_up_tany.xyz * (v_ndc * u.cam_up_tany.w)
        );
        let aperture = u.cam_pos_aperture.w;
        if (aperture > 0.0) {
            let focus_p = ro + rd * (u.cam_fwd_focus.w / max(dot(rd, u.cam_fwd_focus.xyz), 0.1));
            let disk = sample_iris(pcg_next(&rng), pcg_next(&rng)) * aperture;
            ro = ro + u.cam_right_tanx.xyz * disk.x + u.cam_up_tany.xyz * disk.y;
            rd = normalize(focus_p - ro);
        }

        var throughput = vec3<f32>(1.0);
        var rad = vec3<f32>(0.0);
        var aov_a = vec3<f32>(0.0);
        var aov_n = vec3<f32>(0.0);
        var captured_aov = false;
        var specular_chain = true;

        for (var depth = 0u; depth < max_bounces; depth += 1u) {
            let hit = trace_closest(ro, rd, INF);
            if (!hit.hit) {
                var fog_in = vec3<f32>(0.0);
                let fog_t = march_fog(ro, rd, u.fog_params.z, &rng, &fog_in);
                let sky_col = eval_sky(rd, specular_chain || depth == 0u);
                rad += throughput * (fog_in + fog_t * sky_col);
                if (!captured_aov) {
                    aov_a = clamp(sky_col, vec3<f32>(0.0), vec3<f32>(1.0));
                    aov_n = vec3<f32>(0.0);
                    captured_aov = true;
                }
                break;
            }

            if (depth == 0u) {
                var fog_in = vec3<f32>(0.0);
                let fog_t = march_fog(ro, rd, hit.t, &rng, &fog_in);
                rad += throughput * fog_in;
                throughput *= fog_t;
            }

            let s = eval_surface(ro, rd, hit);
            if (!captured_aov) {
                aov_a = clamp(s.albedo, vec3<f32>(0.0), vec3<f32>(1.0));
                aov_n = s.ffn;
                captured_aov = true;
            }

            // Beer-Lambert absorption when exiting refractive media.
            if (!s.front && s.trans > 0.0) {
                throughput *= exp(-s.absorption * hit.t);
            }

            let v = -rd;
            rad += throughput * s.emissive;
            var direct = eval_nee(s, v, &rng);
            if (depth > 0u && clamp_max > 0.0) {
                direct = min(direct, vec3<f32>(clamp_max));
            }
            rad += throughput * direct;

            // Choose bounce: refractive glass, specular VNDF, or cosine diffuse.
            if (s.trans > 0.0 && pcg_next(&rng) < s.trans) {
                let eta = select(s.ior, 1.0 / s.ior, s.front);
                let ndv = clamp(dot(s.ffn, v), 0.0, 1.0);
                let fr = fresnel_dielectric(ndv, eta);
                var n_jit = s.ffn;
                if (s.rough > 0.03) {
                    var tb: vec3<f32>;
                    var bb: vec3<f32>;
                    build_basis(s.ffn, &tb, &bb);
                    let a = s.rough * s.rough;
                    let ve = vec3<f32>(dot(v, tb), dot(v, bb), max(ndv, 1e-4));
                    let hl = sample_ggx_vndf(ve, a, pcg_next(&rng), pcg_next(&rng));
                    n_jit = normalize(tb * hl.x + bb * hl.y + s.ffn * hl.z);
                }
                if (pcg_next(&rng) < fr) {
                    rd = reflect(rd, n_jit);
                    ro = s.pos + s.ffn * (EPS * 2.0);
                } else {
                    let refr = refract(rd, n_jit, eta);
                    if (dot(refr, refr) < 1e-6) {
                        rd = reflect(rd, n_jit);
                        ro = s.pos + s.ffn * (EPS * 2.0);
                    } else {
                        rd = normalize(refr);
                        ro = s.pos - s.ffn * (EPS * 2.0);
                        throughput *= mix(vec3<f32>(1.0), s.albedo, 0.15);
                    }
                }
                specular_chain = true;
            } else {
                let f0 = mix(vec3<f32>(0.04 * s.spec), s.albedo, s.kind_penllic);
                let f_est = fresnel_schlick(max(dot(s.ffn, v), 0.0), f0);
                let f_lum = dot(f_est, vec3<f32>(0.2126, 0.7152, 0.0722));
                let p_spec = clamp(mix(f_lum, 1.0, s.kind_penllic * 0.85), 0.08, 0.95);
                let u_lobe = pcg_next(&rng);

                if (u_lobe < p_spec) {
                    var tb: vec3<f32>;
                    var bb: vec3<f32>;
                    build_basis(s.ffn, &tb, &bb);
                    let ndv = max(dot(s.ffn, v), 1e-4);
                    let ve = vec3<f32>(dot(v, tb), dot(v, bb), ndv);
                    let a = max(s.rough * s.rough, 1e-3);
                    let hl = sample_ggx_vndf(ve, a, pcg_next(&rng), pcg_next(&rng));
                    let h = normalize(tb * hl.x + bb * hl.y + s.ffn * hl.z);
                    let l = reflect(-v, h);
                    let ndl = dot(s.ffn, l);
                    if (ndl <= 0.0) {
                        break;
                    }
                    let vdh = max(dot(v, h), 1e-4);
                    let f = fresnel_schlick(vdh, f0);
                    let g1l = smith_g1(ndl, a);
                    throughput *= (f * g1l) / max(p_spec, 1e-3);
                    rd = l;
                    ro = s.pos + s.ffn * (EPS * 2.0);
                    specular_chain = s.rough < 0.2;
                } else {
                    let l = cos_dir(s.ffn, pcg_next(&rng), pcg_next(&rng));
                    let kd = (vec3<f32>(1.0) - f_est) * (1.0 - s.kind_penllic);
                    throughput *= (kd * s.albedo) / max(1.0 - p_spec, 1e-3);
                    rd = l;
                    ro = s.pos + s.ffn * (EPS * 2.0);
                    specular_chain = false;
                }
            }

            // Indirect bounce firefly clamp.
            if (clamp_max > 0.0) {
                let m = max(max(rad.x, rad.y), rad.z);
                if (m > clamp_max * 4.0) {
                    rad *= (clamp_max * 4.0) / m;
                }
            }

            if (depth >= 3u) {
                let surv = clamp(max(max(throughput.x, throughput.y), throughput.z), 0.08, 0.95);
                if (pcg_next(&rng) > surv) {
                    break;
                }
                throughput /= surv;
            }
        }

        sum_c += safe_color(rad);
        sum_a += aov_a;
        sum_n += aov_n;
    }

    if (sample_offset == 0u) {
        acc_aovs[px_idx] = vec4<f32>(sum_c, 0.0);
        acc_aovs[px_count + px_idx] = vec4<f32>(sum_a, 0.0);
        acc_aovs[2u * px_count + px_idx] = vec4<f32>(sum_n, 0.0);
    } else {
        acc_aovs[px_idx] += vec4<f32>(sum_c, 0.0);
        acc_aovs[px_count + px_idx] += vec4<f32>(sum_a, 0.0);
        acc_aovs[2u * px_count + px_idx] += vec4<f32>(sum_n, 0.0);
    }
}
