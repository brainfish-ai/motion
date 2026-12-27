// Film-grade cross-platform GPU path tracer compute shader.
//
// Portable WGSL with stackless PLOC BVH traversal (no ray-query extension
// required), targeting Metal, Vulkan, and DX12 via wgpu.
// Includes physical Rayleigh + Mie sky with energy-conserving sun disc,
// 3D tiling noise microstructure with normal perturbation, participating
// media with volumetric ellipsoid puffs and self-shadowing, underwater
// Beer-Lambert optics with Snell's window and caustics, and depth + variance
// AOV packing.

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
    sky_cloud_params: vec4<f32>,
    sky_cloud_col: vec4<f32>,
    sky_cloud_shade: vec4<f32>,
    fog_col_density: vec4<f32>,
    fog_amb_aniso: vec4<f32>,
    fog_params: vec4<f32>,
    fog_noise_params: vec4<f32>,
    uw_abs_enabled: vec4<f32>,
    uw_scatter_density: vec4<f32>,
    uw_params: vec4<f32>,
    params0: vec4<u32>,
    params1: vec4<u32>,
    params2: vec4<u32>,
    params3: vec4<u32>,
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
    proc_params: vec4<f32>,
    tex_ids: vec4<u32>,
}

struct FilmLight {
    pos_radius: vec4<f32>,
    color_range: vec4<f32>,
    spot_cos: vec4<f32>,
    kind_pen: vec4<f32>,
}

struct FilmPuff {
    center_falloff: vec4<f32>,
    radii_density: vec4<f32>,
    color_aniso: vec4<f32>,
    emit_noise: vec4<f32>,
    extra: vec4<f32>,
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
    metallic: f32,
    trans: f32,
    ior: f32,
    cc: f32,
    ccr: f32,
    sheen: f32,
    spec: f32,
    emissive: vec3<f32>,
    absorption: vec3<f32>,
    surface_kind: u32,
}

@group(0) @binding(0) var<uniform> u: FilmUniforms;
@group(0) @binding(1) var<storage, read> bvh_nodes: array<BvhNode>;
@group(0) @binding(2) var<storage, read> triangles: array<FilmTriangle>;
@group(0) @binding(3) var<storage, read> materials: array<FilmMaterial>;
@group(0) @binding(4) var<storage, read> lights: array<FilmLight>;
@group(0) @binding(5) var<storage, read_write> acc_aovs: array<vec4<f32>>;
@group(0) @binding(6) var noise_tex: texture_3d<f32>;
@group(0) @binding(7) var noise_samp: sampler;
@group(0) @binding(8) var<storage, read> puffs: array<FilmPuff>;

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

fn sample_noise(p: vec3<f32>) -> vec4<f32> {
    return textureSampleLevel(noise_tex, noise_samp, fract(p), 0.0);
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

fn rayleigh_phase(cos_t: f32) -> f32 {
    return (3.0 / (16.0 * PI)) * (1.0 + cos_t * cos_t);
}

fn water_wave_height(xz: vec2<f32>, time: f32) -> f32 {
    let t = time * 0.45;
    let n0 = sample_noise(vec3<f32>(xz.x * 0.08 + t * 0.04, t * 0.03, xz.y * 0.08 - t * 0.025));
    let n1 = sample_noise(vec3<f32>(xz.x * 0.24 - t * 0.06, xz.y * 0.24 + t * 0.05, t * 0.08));
    let swell = sin(xz.x * 0.65 + xz.y * 0.35 + t * 1.1 + n0.r * 2.4) * 0.45;
    let cross_w = sin(xz.x * -0.45 + xz.y * 0.92 - t * 0.85 + n0.a * 1.9) * 0.30;
    let cap = (n1.g - 0.5) * 0.35 + (n1.r - 0.5) * 0.25;
    return swell + cross_w + cap;
}

fn water_surface_normal(xz: vec2<f32>, time: f32, strength: f32) -> vec3<f32> {
    let e = 0.06;
    let h0 = water_wave_height(xz, time);
    let hx = water_wave_height(xz + vec2<f32>(e, 0.0), time);
    let hz = water_wave_height(xz + vec2<f32>(0.0, e), time);
    let dx = (hx - h0) / e * strength;
    let dz = (hz - h0) / e * strength;
    return normalize(vec3<f32>(-dx, 1.0, -dz));
}

fn eval_caustics(pos: vec3<f32>, water_y: f32, sun_dir: vec3<f32>, scale: f32, time: f32) -> f32 {
    let depth = max(water_y - pos.y, 0.0);
    let proj_xz = pos.xz - sun_dir.xz * (depth / max(sun_dir.y, 0.25));
    let t = time * 0.28;
    let p0 = vec3<f32>(proj_xz.x * scale * 0.22 + t * 0.08, t * 0.06, proj_xz.y * scale * 0.22 - t * 0.05);
    let p1 = vec3<f32>(proj_xz.x * scale * 0.34 - t * 0.06, proj_xz.y * scale * 0.34 + t * 0.09, t * 0.11);
    let c0 = sample_noise(p0).b;
    let c1 = sample_noise(p1).b;
    let ridge = 1.0 - abs(c0 - c1) * 1.45;
    let net = pow(clamp(ridge, 0.0, 1.0), 4.0);
    let cell = pow(clamp(1.0 - min(c0, c1), 0.0, 1.0), 3.0) * 0.85;
    return net + cell;
}

fn submerged_length(ro: vec3<f32>, rd: vec3<f32>, dist: f32, water_y: f32) -> f32 {
    if (dist <= 0.0) {
        return 0.0;
    }
    let y0 = ro.y;
    let y1 = y0 + rd.y * dist;
    if (y0 >= water_y && y1 >= water_y) {
        return 0.0;
    }
    if (y0 <= water_y && y1 <= water_y) {
        return dist;
    }
    let t_cross = (water_y - y0) / rd.y;
    if (y0 < water_y) {
        return clamp(t_cross, 0.0, dist);
    }
    return clamp(dist - t_cross, 0.0, dist);
}

// Physical Rayleigh + Mie sky with energy-conserving angular sun disc and
// optional layered procedural clouds.
fn eval_sky(rd: vec3<f32>, include_sun: bool) -> vec3<f32> {
    let is_sky = u.sun_col_issky.w > 0.5;
    let env_i = u.sky_ground_env.w;
    if (!is_sky) {
        return u.sky_horizon_hazeg.xyz * env_i;
    }
    let y = clamp(rd.y, -1.0, 1.0);
    let sun_dir = normalize(u.sun_dir_size.xyz);
    let sun_col = u.sun_col_issky.xyz;
    let haze = max(u.sky_zenith_haze.w, 0.0);
    let haze_g = u.sky_horizon_hazeg.w;
    let mu = dot(rd, sun_dir);

    let zenith_col = u.sky_zenith_haze.xyz;
    let horizon_col = u.sky_horizon_hazeg.xyz;
    let ground_col = u.sky_ground_env.xyz;

    // Optical depth approximation through a thin atmospheric shell.
    let cos_z = max(y, 0.025);
    let air_mass = 1.0 / (cos_z + 0.14 * pow(max(y * 90.0 + 3.8, 0.1), -1.253));
    let sun_elev = max(sun_dir.y, -0.05);
    let sun_mass = 1.0 / max(sun_elev + 0.18, 0.08);
    let beta_r = vec3<f32>(0.16, 0.36, 0.85);
    let ray_ext = exp(-beta_r * (sun_mass * 0.14));
    let ray_scat = (1.0 - exp(-beta_r * (air_mass * 0.22))) * ray_ext;
    let ray_lum = ray_scat * rayleigh_phase(mu) * 3.8;

    let up_mix = pow(max(y, 0.0), 0.52);
    var col = mix(horizon_col, zenith_col, up_mix);
    // Blend authored palette with physically scaled Rayleigh scattering.
    let sun_power = max(max(sun_col.x, sun_col.y), sun_col.z);
    let sky_tint = clamp(sun_col / max(sun_power, 0.5), vec3<f32>(0.35), vec3<f32>(1.2));
    col += ray_lum * sky_tint * (0.28 + 0.18 * clamp(sun_power * 0.2, 0.0, 1.5));

    // Warm horizon band driven by solar zenith angle.
    let low_sun = clamp(1.0 - sun_elev * 2.2, 0.0, 1.0);
    let horiz_band = exp(-abs(y) * (5.5 - 2.0 * low_sun));
    col += sun_col * (horiz_band * (0.04 + 0.09 * low_sun) * (0.35 + 0.65 * max(mu, 0.0)));

    if (y < 0.0) {
        let g_t = clamp(-y * 3.2, 0.0, 1.0);
        col = mix(horizon_col, ground_col, g_t);
    }

    // Mie forward-scattering aureole.
    if (haze > 0.0 && y > -0.15) {
        let mie_fade = smoothstep(-0.15, 0.05, y);
        let mie_p = hg_phase(mu, haze_g);
        let mie_soft = hg_phase(mu, min(haze_g * 0.55, 0.62));
        col += sun_col * (haze * mie_fade * (mie_p * 0.14 + mie_soft * 0.22));
    }

    // Optional layered procedural clouds projected on a dome slab.
    let cloud_cov = u.sky_cloud_params.x;
    if (cloud_cov > 0.01 && y > 0.02) {
        let c_scale = max(u.sky_cloud_params.y, 0.1) * 0.06;
        let t_drift = u.sky_cloud_params.z * 0.008;
        let dome_uv = rd.xz / (y + 0.16);
        let np0 = vec3<f32>(dome_uv.x * c_scale + t_drift, t_drift * 0.5, dome_uv.y * c_scale);
        let np1 = vec3<f32>(dome_uv.x * c_scale * 2.3 - t_drift * 0.7, dome_uv.y * c_scale * 2.3, 0.31);
        let c_macro = sample_noise(np0).r;
        let c_detail = sample_noise(np1).g;
        let thresh = mix(0.76, 0.34, cloud_cov);
        let d_raw = c_macro * 0.74 + c_detail * 0.26;
        let alpha = smoothstep(thresh, thresh + 0.24, d_raw) * smoothstep(0.02, 0.22, y) * 0.88;
        if (alpha > 0.005) {
            let sun_uv = sun_dir.xz / max(sun_dir.y + 0.25, 0.25);
            let n_lit = sample_noise(np0 + vec3<f32>(sun_uv.x, 0.0, sun_uv.y) * 0.055).r;
            let lit = clamp(1.0 - (n_lit - thresh) * 2.2, 0.18, 1.0);
            let silver = pow(max(mu, 0.0), 6.0) * 0.65;
            let c_top = u.sky_cloud_col.xyz * (0.9 + 0.12 * sun_col);
            let c_base = u.sky_cloud_shade.xyz;
            let cloud_rgb = mix(c_base, c_top, lit) + sun_col * (silver * (1.0 - alpha * 0.5) * 0.08);
            col = mix(col, cloud_rgb, alpha);
        }
    }

    // Energy-conserving angular sun disc: radiance = irradiance / solid_angle.
    if (include_sun && sun_power > 0.0) {
        let half_ang = clamp(u.sun_dir_size.w, 0.004, 0.35);
        let cos_disc = cos(half_ang);
        let solid_angle = max(2.0 * PI * (1.0 - cos_disc), 1e-4);
        let edge = max(half_ang * 0.18, 0.0012);
        let cos_edge = cos(half_ang + edge);
        if (mu > cos_edge) {
            let disc_mask = smoothstep(cos_edge, cos_disc, mu);
            let r_norm = clamp((1.0 - mu) / max(1.0 - cos_disc, 1e-5), 0.0, 1.0);
            let limb = 0.72 + 0.28 * sqrt(max(1.0 - r_norm, 0.0));
            let radiance = sun_col / solid_angle;
            // Keep peak safely bounded for indirect path stability while preserving crisp HDR glints.
            col += min(radiance * limb * disc_mask, vec3<f32>(320.0));
        }
    }
    return safe_color(col * env_i);
}

fn perturb_normal(n: vec3<f32>, t_b: vec3<f32>, b_b: vec3<f32>, h0: f32, ht: f32, hb: f32, eps: f32, strength: f32) -> vec3<f32> {
    let dt = (ht - h0) / eps * strength;
    let db = (hb - h0) / eps * strength;
    let cand = n - t_b * dt - b_b * db;
    let len2 = dot(cand, cand);
    if (len2 < 1e-6) {
        return n;
    }
    let out = cand * inverseSqrt(len2);
    if (dot(out, n) < 0.15) {
        return normalize(mix(n, out, 0.5));
    }
    return out;
}

fn rock_height(p: vec3<f32>) -> f32 {
    let n0 = sample_noise(p * 0.18);
    let n1 = sample_noise(p * 0.72);
    let strata_coord = p.y * 2.6 + n0.r * 1.45 + n0.a * 0.65;
    let strata = sin(strata_coord * 3.14) * 0.34 + sin(strata_coord * 7.2 + n0.g * 1.1) * 0.16;
    let crack = 1.0 - smoothstep(0.0, 0.18, 1.0 - n0.b);
    let grit = (n1.g - 0.5) * 0.32 + (n1.r - 0.5) * 0.18;
    return strata - crack * 0.58 + grit;
}

fn sand_height(p: vec3<f32>) -> f32 {
    let n0 = sample_noise(p * 0.14);
    let n1 = sample_noise(p * 1.85);
    let phase = p.x * 9.5 + p.z * 3.2 + n0.r * 4.4;
    let s0 = sin(phase);
    let primary = pow(max(0.5 + 0.5 * s0, 0.0), 1.8) * 0.55;
    let fine_phase = p.x * 23.0 + p.z * 7.8 + n0.a * 3.1;
    let secondary = sin(fine_phase) * 0.14;
    let grain = (n1.g - 0.5) * 0.12;
    return primary + secondary + grain;
}

fn panel_height(p: vec3<f32>) -> f32 {
    let q = fract(p * 1.35);
    let dx = min(q.x, 1.0 - q.x);
    let dz = min(q.z, 1.0 - q.z);
    let dy = min(q.y, 1.0 - q.y);
    let d_edge = min(min(dx, dz), max(dy, min(dx, dz)));
    let seam = -1.0 * (1.0 - smoothstep(0.008, 0.024, d_edge));
    // Micro-rivets placed just inside panel borders along X and Z.
    let edge_band = (1.0 - smoothstep(0.045, 0.075, abs(dx - 0.055))) * step(0.08, dz);
    let edge_band2 = (1.0 - smoothstep(0.045, 0.075, abs(dz - 0.055))) * step(0.08, dx);
    let rx = fract(p.x * 6.75) - 0.5;
    let rz = fract(p.z * 6.75) - 0.5;
    let rivet_z = 1.0 - smoothstep(0.11, 0.18, abs(rz));
    let rivet_x = 1.0 - smoothstep(0.11, 0.18, abs(rx));
    let rivet = max(edge_band * rivet_z, edge_band2 * rivet_x) * 0.32;
    return seam * 0.45 + rivet;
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
    let metallic = clamp(mat.pbr.x, 0.0, 1.0);
    var trans = clamp(mat.pbr.y, 0.0, 1.0);
    let ior = max(mat.pbr.z, 1.01);
    var cc = clamp(mat.pbr.w, 0.0, 1.0);
    var ccr = clamp(mat.extra.x, 0.02, 1.0);
    var sheen = clamp(mat.extra.y, 0.0, 1.0);
    let spec = clamp(mat.extra.z, 0.0, 1.0);
    let brushed = clamp(mat.extra.w, 0.0, 1.0);
    let weathering = clamp(mat.emissive_weather.w, 0.0, 1.0);
    let surface_kind = u32(mat.proc_params.x + 0.5);
    let p_scale = max(mat.proc_params.y, 0.05);
    let bump = max(mat.proc_params.z, 0.0);
    let waterline_y = mat.proc_params.w;
    let time = u.sky_cloud_params.z;

    var t_b: vec3<f32>;
    var b_b: vec3<f32>;
    build_basis(n, &t_b, &b_b);
    let sp = pos * p_scale;

    if (surface_kind == 1u) {
        // Rock: sedimentary strata, Worley cracks, desert varnish, fine grit, subtle lichen.
        let n0 = sample_noise(sp * 0.18);
        let n1 = sample_noise(sp * 0.72);
        let strata_v = 0.5 + 0.5 * sin((sp.y * 2.6 + n0.r * 1.45) * 3.14);
        let warm = albedo * vec3<f32>(1.24, 0.94, 0.72);
        let dark = albedo * vec3<f32>(0.52, 0.44, 0.39);
        albedo = mix(dark, warm, strata_v);
        let crack = 1.0 - smoothstep(0.0, 0.18, 1.0 - n0.b);
        albedo *= 1.0 - crack * 0.58;
        // Desert varnish darkening on exposed edges and subtle olive lichen on upward faces.
        let varnish = smoothstep(0.56, 0.84, n0.a) * smoothstep(0.15, 0.75, abs(n.x) + abs(n.z));
        albedo = mix(albedo, albedo * vec3<f32>(0.48, 0.36, 0.30), varnish * 0.45);
        let lichen_m = smoothstep(0.50, 0.82, n.y) * smoothstep(0.62, 0.82, n1.g * 0.65 + n0.a * 0.55);
        albedo = mix(albedo, vec3<f32>(0.36, 0.40, 0.25), lichen_m * 0.42);
        rough = clamp(rough + (n1.g - 0.5) * 0.22 + crack * 0.14 - varnish * 0.18, 0.38, 0.98);
        if (bump > 0.01) {
            let e = 0.025;
            let h0 = rock_height(sp);
            let ht = rock_height(sp + t_b * e);
            let hb = rock_height(sp + b_b * e);
            n = perturb_normal(n, t_b, b_b, h0, ht, hb, e, bump * 0.28);
        }
    } else if (surface_kind == 2u) {
        // Sand / Dune: multi-scale wind ripples, slip faces, mineral grain micro-normals.
        let n0 = sample_noise(sp * 0.14);
        let n1 = sample_noise(sp * 2.2);
        let phase = sp.x * 9.5 + sp.z * 3.2 + n0.r * 4.4;
        let ripple = 0.5 + 0.5 * sin(phase);
        let slip = smoothstep(-0.3, 0.6, cos(phase));
        let grain_var = (n1.g - 0.5) * 0.16;
        albedo = albedo * (0.86 + ripple * 0.24 - slip * 0.12 + grain_var);
        // Subtle quartz sparkle on sparse grains.
        let glint = step(0.86, n1.g * n1.a);
        rough = clamp(mix(rough + slip * 0.10 + (n1.r - 0.5) * 0.16, 0.24, glint * 0.7), 0.22, 0.98);
        if (bump > 0.01) {
            let e = 0.018;
            let h0 = sand_height(sp);
            let ht = sand_height(sp + t_b * e);
            let hb = sand_height(sp + b_b * e);
            n = perturb_normal(n, t_b, b_b, h0, ht, hb, e, bump * 0.26);
        }
    } else if (surface_kind == 3u) {
        // WetBeach: wind ripples, waterline darkening, wet glossy film, foam lace.
        let n0 = sample_noise(sp * 0.18);
        let n1 = sample_noise(sp * 1.9);
        let wet = 1.0 - smoothstep(waterline_y - 0.04, waterline_y + 0.62, pos.y + (n0.r - 0.5) * 0.26);
        let dry_col = albedo * (0.88 + 0.18 * (0.5 + 0.5 * sin(sp.x * 9.0 + sp.z * 3.0 + n0.r * 4.0)));
        albedo = mix(dry_col, dry_col * vec3<f32>(0.42, 0.40, 0.36), wet);
        rough = mix(clamp(rough + (n1.g - 0.5) * 0.15, 0.55, 0.96), 0.06, wet);
        cc = max(cc, wet * 0.85);
        ccr = mix(ccr, 0.04, wet);
        let sw_d = (pos.y - waterline_y - 0.04) / 0.16;
        let swash = exp(-(sw_d * sw_d));
        let lace = smoothstep(0.42, 0.72, 1.0 - n1.b) * swash;
        albedo = mix(albedo, vec3<f32>(0.88, 0.92, 0.94), lace * 0.82);
        rough = mix(rough, 0.62, lace * 0.8);
        if (bump > 0.01) {
            let e = 0.02;
            let h0 = sand_height(sp) * (1.0 - wet * 0.65);
            let ht = sand_height(sp + t_b * e) * (1.0 - wet * 0.65);
            let hb = sand_height(sp + b_b * e) * (1.0 - wet * 0.65);
            n = perturb_normal(n, t_b, b_b, h0, ht, hb, e, bump * 0.24);
        }
    } else if (surface_kind == 4u) {
        // Metal: tangent-space brushed anisotropy, micro-scratches, edge wear, tarnish.
        let b_strength = max(brushed, 0.35);
        let pt = dot(sp, t_b);
        let pb = dot(sp, b_b);
        let pn = dot(sp, n);
        let brush = sample_noise(vec3<f32>(pt * 0.45, pb * 6.8, pn * 0.85)).g - 0.5;
        let scratch = smoothstep(0.76, 0.94, sample_noise(vec3<f32>(sp.x * 2.1, sp.y * 0.9, sp.z * 2.1)).g);
        let n_pat = sample_noise(sp * 0.55);
        let tarnish = smoothstep(0.46, 0.78, n_pat.r * 0.7 + n_pat.a * 0.3) * weathering;
        let edge_wear = smoothstep(0.68, 0.90, n_pat.b);
        albedo *= 1.0 + brush * 0.14 * b_strength + scratch * 0.12 + edge_wear * 0.12;
        albedo = mix(albedo, albedo * vec3<f32>(0.54, 0.48, 0.40), tarnish * 0.52);
        rough = clamp(rough + brush * 0.14 * b_strength + scratch * 0.16 + tarnish * 0.38 - edge_wear * 0.12, 0.03, 0.92);
        n = normalize(n + b_b * ((brush * 0.08 * b_strength + scratch * 0.05) * max(bump, 0.25)));
    } else if (surface_kind == 5u) {
        // Ceramic: fine craquelure, subtle grime, clearcoat roughness modulation.
        let n0 = sample_noise(sp * 1.4);
        let n1 = sample_noise(sp * 0.5);
        let craq = 1.0 - smoothstep(0.0, 0.09, 1.0 - n0.b);
        let grime = smoothstep(0.55, 0.85, n1.a) * (0.25 + weathering * 0.6);
        albedo = mix(albedo, albedo * vec3<f32>(0.52, 0.48, 0.42), craq * 0.36 + grime * 0.24);
        rough = clamp(rough + craq * 0.28 + grime * 0.18 + (n0.g - 0.5) * 0.08, 0.06, 0.95);
        cc = clamp(cc * (1.0 - craq * 0.55 - grime * 0.35), 0.0, 1.0);
        ccr = clamp(ccr + (n0.g - 0.5) * 0.08 + grime * 0.08, 0.02, 0.5);
        if (bump > 0.01) {
            n = perturb_normal(
                n, t_b, b_b,
                -craq * 0.4 + n0.g * 0.1,
                -(1.0 - smoothstep(0.0, 0.09, 1.0 - sample_noise((sp + t_b * 0.02) * 1.4).b)) * 0.4,
                -(1.0 - smoothstep(0.0, 0.09, 1.0 - sample_noise((sp + b_b * 0.02) * 1.4).b)) * 0.4,
                0.02, bump * 0.16,
            );
        }
    } else if (surface_kind == 6u) {
        // Panel: machined panel seams, micro-rivets, subtle grime along seams.
        let e = 0.012;
        let h0 = panel_height(sp);
        let seam_ao = clamp(-h0 * 1.6, 0.0, 0.65);
        let rivet_hi = clamp(h0 * 2.2, 0.0, 0.45);
        let n_pat = sample_noise(sp * 0.65);
        let grime = smoothstep(0.45, 0.80, n_pat.r) * weathering;
        albedo = albedo * (1.0 - seam_ao * 0.65 + rivet_hi * 0.22);
        albedo = mix(albedo, albedo * vec3<f32>(0.60, 0.54, 0.46), grime * 0.44);
        rough = clamp(rough + seam_ao * 0.28 + grime * 0.34 - rivet_hi * 0.25, 0.08, 0.96);
        if (bump > 0.01) {
            let ht = panel_height(sp + t_b * e);
            let hb = panel_height(sp + b_b * e);
            n = perturb_normal(n, t_b, b_b, h0, ht, hb, e, bump * 0.22);
        }
    } else if (surface_kind == 7u) {
        // Coral: organic polyp cellular bump and warm/magenta translucency tint.
        let n0 = sample_noise(sp * 1.6);
        let n1 = sample_noise(sp * 0.45);
        let polyp = n0.b;
        albedo = mix(albedo * vec3<f32>(0.72, 0.52, 0.48), albedo * vec3<f32>(1.28, 1.05, 0.85), n1.r * 0.6 + polyp * 0.4);
        rough = clamp(rough + (0.5 - polyp) * 0.26, 0.35, 0.96);
        sheen = max(sheen, 0.45);
        if (bump > 0.01) {
            let e = 0.02;
            let ht = sample_noise((sp + t_b * e) * 1.6).b;
            let hb = sample_noise((sp + b_b * e) * 1.6).b;
            n = perturb_normal(n, t_b, b_b, polyp, ht, hb, e, bump * 0.28);
        }
    } else if (surface_kind == 8u) {
        // Kelp: elongated vein bump, wet mucilage sheen, backlit translucency.
        let n0 = sample_noise(vec3<f32>(sp.x * 2.2, sp.y * 0.6, sp.z * 2.2));
        let vein = sin(sp.y * 14.0 + n0.r * 3.0) * 0.5 + 0.5;
        albedo = albedo * (0.76 + 0.48 * vein) * mix(vec3<f32>(0.8, 0.92, 0.62), vec3<f32>(1.1, 0.98, 0.65), n0.a);
        rough = clamp(rough * 0.55 + (1.0 - vein) * 0.14, 0.14, 0.65);
        cc = max(cc, 0.48);
        ccr = min(ccr, 0.16);
        sheen = max(sheen, 0.52);
        if (bump > 0.01) {
            let e = 0.02;
            let vt = sin((sp.y + t_b.y * e) * 14.0 + n0.r * 3.0) * 0.5 + 0.5;
            let vb = sin((sp.y + b_b.y * e) * 14.0 + n0.r * 3.0) * 0.5 + 0.5;
            n = perturb_normal(n, t_b, b_b, vein, vt, vb, e, bump * 0.22);
        }
    } else if (surface_kind == 9u) {
        // Water: multi-octave swell + capillary normal perturbation and crest foam.
        let wh = water_wave_height(pos.xz * p_scale, time);
        let wn = water_surface_normal(pos.xz * p_scale, time, max(bump, 0.35) * 0.24);
        n = normalize(mix(n, wn, 0.9));
        let foam_n = sample_noise(vec3<f32>(pos.x * 0.45 + time * 0.05, 0.1, pos.z * 0.45 - time * 0.03)).g;
        let crest = smoothstep(0.55, 0.92, wh + foam_n * 0.28);
        albedo = mix(albedo, vec3<f32>(0.92, 0.96, 0.98), crest * 0.72);
        rough = mix(rough, 0.52, crest * 0.75);
        trans = mix(trans, 0.08, crest * 0.88);
    } else {
        // Standard material: optional brushed grain and weathering patina from 3D noise.
        if (brushed > 0.01) {
            let grain = sample_noise(vec3<f32>(sp.x * 0.35, sp.y * 4.2, sp.z * 4.2)).g - 0.5;
            rough = clamp(rough + grain * 0.14 * brushed, 0.04, 0.95);
            albedo *= 1.0 + grain * 0.08 * brushed;
            n = normalize(n + t_b * (grain * 0.06 * brushed));
        }
        if (weathering > 0.01) {
            let pat = sample_noise(sp * 0.42).r;
            let mask = smoothstep(0.42, 0.78, pat) * weathering;
            albedo = mix(albedo, albedo * vec3<f32>(0.62, 0.56, 0.48), mask * 0.48);
            rough = clamp(mix(rough, 0.82, mask * 0.42), 0.02, 1.0);
        }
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
        metallic,
        trans,
        ior,
        cc,
        ccr,
        sheen,
        spec,
        safe_color(mat.emissive_weather.xyz),
        max(mat.absorption.xyz, vec3<f32>(0.0)),
        surface_kind,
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

    let f0 = mix(vec3<f32>(0.04 * s.spec), s.albedo, s.metallic);
    let f = fresnel_schlick(vdh, f0);
    let a = max(s.rough * s.rough, 1e-3);
    let d = ggx_d(ndh, a);
    let g = smith_g1(ndv, a) * smith_g1(ndl, a);
    let spec_term = (f * d * g) / max(4.0 * ndv * ndl, 1e-4);

    let kd = (vec3<f32>(1.0) - f) * (1.0 - s.metallic) * (1.0 - s.trans);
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
    var sigma = u.fog_col_density.w * exp(-h / falloff);
    let n_amt = u.fog_noise_params.x;
    if (n_amt > 0.01 && sigma > 1e-5) {
        let n_scale = max(u.fog_noise_params.y, 0.02);
        let t_off = u.sky_cloud_params.z * 0.012;
        let nv = sample_noise(vec3<f32>(p.x * n_scale + t_off, p.y * n_scale * 0.6, p.z * n_scale)).r;
        sigma *= mix(1.0, 0.25 + 1.55 * nv, n_amt);
    }
    return sigma;
}

fn puff_density(puff: FilmPuff, p: vec3<f32>) -> f32 {
    let rad = max(puff.radii_density.xyz, vec3<f32>(0.01));
    let q = (p - puff.center_falloff.xyz) / rad;
    let r = length(q);
    if (r >= 1.0) {
        return 0.0;
    }
    let fall = max(puff.center_falloff.w, 0.5);
    var d = puff.radii_density.w * pow(1.0 - r, fall);
    let n_amt = puff.emit_noise.w;
    if (n_amt > 0.01) {
        let n_scale = max(puff.extra.x, 0.05);
        let nv = sample_noise(p * n_scale * 0.32).r;
        let erode = smoothstep(0.18, 0.85, nv + (1.0 - r) * 0.45);
        d *= mix(1.0, erode * 1.45, n_amt);
    }
    return max(d, 0.0);
}

fn intersect_ellipsoid(ro: vec3<f32>, rd: vec3<f32>, center: vec3<f32>, radii: vec3<f32>) -> vec2<f32> {
    let inv_r = 1.0 / max(radii, vec3<f32>(0.01));
    let oc = (ro - center) * inv_r;
    let rds = rd * inv_r;
    let a = dot(rds, rds);
    let b = dot(oc, rds);
    let c = dot(oc, oc) - 1.0;
    let disc = b * b - a * c;
    if (disc <= 0.0) {
        return vec2<f32>(1.0, -1.0);
    }
    let sq = sqrt(disc);
    return vec2<f32>((-b - sq) / a, (-b + sq) / a);
}

fn march_puffs(ro: vec3<f32>, rd: vec3<f32>, max_t: f32, rng: ptr<function, u32>, inscat_out: ptr<function, vec3<f32>>) -> f32 {
    let n_puffs = u.params3.x;
    if (n_puffs == 0u || u.params2.x == 0u) {
        *inscat_out = vec3<f32>(0.0);
        return 1.0;
    }
    let sun_dir = normalize(u.sun_dir_size.xyz);
    let has_sun = u.sun_col_issky.w > 0.5 && length(u.sun_col_issky.xyz) > 0.0;
    let sun_col = u.sun_col_issky.xyz;
    let amb = max(u.fog_amb_aniso.xyz, vec3<f32>(0.08));

    var trans = 1.0;
    var acc = vec3<f32>(0.0);
    let jitter = pcg_next(rng);

    for (var pi = 0u; pi < n_puffs; pi += 1u) {
        let puff = puffs[pi];
        let seg = intersect_ellipsoid(ro, rd, puff.center_falloff.xyz, puff.radii_density.xyz);
        let t0 = max(seg.x, 0.0);
        let t1 = min(seg.y, max_t);
        if (t1 <= t0 + 0.005) {
            continue;
        }
        let steps = 10u;
        let dt = (t1 - t0) / f32(steps);
        let p_col = puff.color_aniso.xyz;
        let p_g = puff.color_aniso.w;
        let p_emit = puff.emit_noise.xyz;
        let max_r = max(max(puff.radii_density.x, puff.radii_density.y), puff.radii_density.z);
        let sh_dt = (max_r * 1.1) / 4.0;

        for (var i = 0u; i < steps; i += 1u) {
            let t = t0 + (f32(i) + jitter) * dt;
            let p = ro + rd * t;
            let sigma = puff_density(puff, p);
            if (sigma > 1e-4) {
                let step_t = exp(-sigma * dt);
                var lum = amb;
                if (has_sun) {
                    // 4-tap chord self-shadowing through the puff toward the sun.
                    var tau_s = 0.0;
                    for (var si = 1u; si <= 4u; si += 1u) {
                        tau_s += puff_density(puff, p + sun_dir * (f32(si) * sh_dt)) * sh_dt;
                    }
                    let sh = exp(-tau_s * 1.15);
                    lum += sun_col * (sh * hg_phase(dot(rd, sun_dir), p_g) * 1.25);
                }
                let q = (p - puff.center_falloff.xyz) / max(puff.radii_density.xyz, vec3<f32>(0.01));
                let core = pow(max(1.0 - length(q), 0.0), 2.0);
                let sample_rad = p_col * lum + p_emit * core;
                acc += trans * (1.0 - step_t) * sample_rad;
                trans *= step_t;
                if (trans < 0.01) {
                    break;
                }
            }
        }
    }
    *inscat_out = safe_color(acc);
    return trans;
}

// Single-scattering height-fog march with 3D noise wisps, Henyey-Greenstein
// phase, shadow rays, and volumetric ellipsoid puffs.
fn march_fog(ro: vec3<f32>, rd: vec3<f32>, max_t: f32, rng: ptr<function, u32>, inscat_out: ptr<function, vec3<f32>>) -> f32 {
    *inscat_out = vec3<f32>(0.0);
    if (u.params2.x == 0u) {
        return 1.0;
    }
    var trans = 1.0;
    var acc = vec3<f32>(0.0);

    if (u.fog_col_density.w > 0.0) {
        let dist = min(max_t, u.fog_params.z);
        if (dist > 0.01) {
            let steps = max(u.params2.y, 4u);
            let dt = dist / f32(steps);
            let jitter = pcg_next(rng);
            let fog_col = u.fog_col_density.xyz;
            let fog_amb = u.fog_amb_aniso.xyz;
            let g = u.fog_amb_aniso.w;
            let n_lights = u.params1.y;
            let has_sun = u.sun_col_issky.w > 0.5 && length(u.sun_col_issky.xyz) > 0.0;
            let sun_dir = normalize(u.sun_dir_size.xyz);
            let uw_on = u.uw_abs_enabled.w > 0.5;
            let water_y = u.uw_params.x;

            for (var i = 0u; i < steps; i += 1u) {
                let t = (f32(i) + jitter) * dt;
                let p = ro + rd * t;
                let sigma = fog_density_at(p);
                if (sigma > 1e-5) {
                    let step_t = exp(-sigma * dt);
                    var lum = fog_amb;
                    if (has_sun && !trace_occluded(p, sun_dir, 140.0)) {
                        var s_col = u.sun_col_issky.xyz;
                        if (uw_on && p.y < water_y) {
                            let d_surf = (water_y - p.y) / max(sun_dir.y, 0.12);
                            s_col *= exp(-u.uw_abs_enabled.xyz * d_surf);
                        }
                        lum += s_col * (hg_phase(dot(rd, sun_dir), g) * 0.9);
                    }
                    for (var li = 0u; li < n_lights; li += 1u) {
                        let lgt = lights[li];
                        let kind = u32(lgt.kind_pen.x + 0.5);
                        if (kind == 0u) {
                            let ld = normalize(lgt.pos_radius.xyz);
                            if (!trace_occluded(p, ld, 140.0)) {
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
        }
    }

    var puff_in = vec3<f32>(0.0);
    let puff_t = march_puffs(ro, rd, max_t, rng, &puff_in);
    acc += trans * puff_in;
    trans *= puff_t;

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
    let uw_on = u.uw_abs_enabled.w > 0.5;
    let water_y = u.uw_params.x;
    let time = u.sky_cloud_params.z;

    for (var i = 0u; i < n_lights; i += 1u) {
        let lgt = lights[i];
        let kind = u32(lgt.kind_pen.x + 0.5);
        if (kind == 0u) {
            let axis = normalize(lgt.pos_radius.xyz);
            let cos_max = sqrt(max(1.0 - lgt.pos_radius.w * lgt.pos_radius.w, 0.0));
            let ld = cone_dir(axis, cos_max, pcg_next(rng), pcg_next(rng));
            let ndl = dot(s.ffn, ld);
            if (ndl > 0.0 && !trace_occluded(org, ld, INF)) {
                var lc = lgt.color_range.xyz;
                if (uw_on && s.pos.y < water_y) {
                    let d_surf = (water_y - s.pos.y) / max(ld.y, 0.12);
                    lc *= exp(-u.uw_abs_enabled.xyz * d_surf);
                    if (s.ffn.y > 0.05 && u.uw_params.y > 0.0) {
                        let ca = eval_caustics(s.pos, water_y, ld, u.uw_params.z, time);
                        lc *= 1.0 + ca * u.uw_params.y * s.ffn.y;
                    }
                }
                sum += eval_brdf(s, v, ld) * lc * ndl;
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

    // Analytical sky sun disc NEE (skipped when sky sun came from a directional light fallback).
    let sun_from_light = u.sky_cloud_params.w > 0.5;
    if (!sun_from_light && u.sun_col_issky.w > 0.5 && length(u.sun_col_issky.xyz) > 0.0) {
        let axis = normalize(u.sun_dir_size.xyz);
        let ld = cone_dir(axis, cos(u.sun_dir_size.w), pcg_next(rng), pcg_next(rng));
        let ndl = dot(s.ffn, ld);
        if (ndl > 0.0 && !trace_occluded(org, ld, INF)) {
            var lc = u.sun_col_issky.xyz;
            if (uw_on && s.pos.y < water_y) {
                let d_surf = (water_y - s.pos.y) / max(ld.y, 0.12);
                lc *= exp(-u.uw_abs_enabled.xyz * d_surf);
                if (s.ffn.y > 0.05 && u.uw_params.y > 0.0) {
                    let ca = eval_caustics(s.pos, water_y, ld, u.uw_params.z, time);
                    lc *= 1.0 + ca * u.uw_params.y * s.ffn.y;
                }
            }
            sum += eval_brdf(s, v, ld) * lc * ndl;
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
    let uw_on = u.uw_abs_enabled.w > 0.5;
    let uw_abs = u.uw_abs_enabled.xyz;
    let uw_scatter = u.uw_scatter_density.xyz;
    let uw_density = u.uw_scatter_density.w;
    let water_y = u.uw_params.x;
    let uw_ior = max(u.uw_params.w, 1.01);
    let time = u.sky_cloud_params.z;

    var sum_c = vec3<f32>(0.0);
    var sum_a = vec3<f32>(0.0);
    var sum_n = vec3<f32>(0.0);
    var sum_l2 = 0.0;
    var sum_d = 0.0;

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
        var aov_d = 1e5;
        var captured_aov = false;
        var specular_chain = true;

        for (var depth = 0u; depth < max_bounces; depth += 1u) {
            let hit = trace_closest(ro, rd, INF);
            if (!hit.hit) {
                var fog_in = vec3<f32>(0.0);
                let fog_t = march_fog(ro, rd, u.fog_params.z, &rng, &fog_in);
                var sky_col = eval_sky(rd, specular_chain || depth == 0u);

                // Underwater Snell's window refraction + TIR when looking up through water_y.
                if (uw_on && ro.y < water_y) {
                    if (rd.y > 0.002) {
                        let t_surf = (water_y - ro.y) / rd.y;
                        let p_surf = ro + rd * t_surf;
                        let wn_up = water_surface_normal(p_surf.xz, time, 0.22);
                        let wn_down = -wn_up;
                        let fr = fresnel_dielectric(clamp(dot(wn_down, -rd), 0.0, 1.0), uw_ior);
                        let refr = refract(rd, wn_down, uw_ior);
                        let uw_t = exp(-uw_abs * t_surf);
                        let uw_in = uw_scatter * (1.0 - exp(-uw_density * t_surf));
                        if (dot(refr, refr) > 1e-6 && fr < 0.999) {
                            let sky_above = eval_sky(normalize(refr), true);
                            let tir_col = uw_scatter * 0.55;
                            sky_col = uw_in + uw_t * mix(sky_above, tir_col, fr);
                        } else {
                            // Total internal reflection outside Snell's window.
                            sky_col = uw_in + uw_t * uw_scatter * 0.5;
                        }
                    } else {
                        sky_col = uw_scatter * 0.55;
                    }
                }

                rad += throughput * (fog_in + fog_t * sky_col);
                if (!captured_aov) {
                    aov_a = clamp(sky_col, vec3<f32>(0.0), vec3<f32>(1.0));
                    aov_n = vec3<f32>(0.0);
                    aov_d = 1e5;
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

            // Underwater Beer-Lambert absorption and in-scatter along submerged segment.
            if (uw_on) {
                let sub = submerged_length(ro, rd, hit.t, water_y);
                if (sub > 0.0) {
                    let uw_t = exp(-uw_abs * sub);
                    let uw_in = uw_scatter * (1.0 - exp(-uw_density * sub));
                    rad += throughput * uw_in;
                    throughput *= uw_t;
                }
            }

            let s = eval_surface(ro, rd, hit);
            if (!captured_aov) {
                aov_a = clamp(s.albedo, vec3<f32>(0.0), vec3<f32>(1.0));
                aov_n = s.ffn;
                aov_d = hit.t;
                captured_aov = true;
            }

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
                let f0 = mix(vec3<f32>(0.04 * s.spec), s.albedo, s.metallic);
                let f_est = fresnel_schlick(max(dot(s.ffn, v), 0.0), f0);
                let f_lum = dot(f_est, vec3<f32>(0.2126, 0.7152, 0.0722));
                let p_spec = clamp(mix(f_lum, 1.0, s.metallic * 0.85), 0.08, 0.95);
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
                    let kd = (vec3<f32>(1.0) - f_est) * (1.0 - s.metallic);
                    throughput *= (kd * s.albedo) / max(1.0 - p_spec, 1e-3);
                    rd = l;
                    ro = s.pos + s.ffn * (EPS * 2.0);
                    specular_chain = false;
                }
            }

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

        let final_rad = safe_color(rad);
        let lum = dot(final_rad, vec3<f32>(0.2126, 0.7152, 0.0722));
        sum_c += final_rad;
        sum_a += aov_a;
        sum_n += aov_n;
        sum_l2 += lum * lum;
        sum_d += aov_d;
    }

    if (sample_offset == 0u) {
        acc_aovs[px_idx] = vec4<f32>(sum_c, sum_l2);
        acc_aovs[px_count + px_idx] = vec4<f32>(sum_a, sum_d);
        acc_aovs[2u * px_count + px_idx] = vec4<f32>(sum_n, 0.0);
    } else {
        acc_aovs[px_idx] += vec4<f32>(sum_c, sum_l2);
        acc_aovs[px_count + px_idx] += vec4<f32>(sum_a, sum_d);
        acc_aovs[2u * px_count + px_idx] += vec4<f32>(sum_n, 0.0);
    }
}
