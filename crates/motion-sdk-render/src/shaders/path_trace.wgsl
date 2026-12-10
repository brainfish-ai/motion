// Progressive path tracer compute shader.
//
// Traces rays through a BVH-accelerated scene, accumulating radiance samples
// with importance sampling for lights and materials. Uses the same PBR model
// as the raster pass for consistency.

struct Uniforms {
    view_proj_inv: mat4x4<f32>,
    camera_pos: vec4<f32>,
    params0: vec4<u32>,  // width, height, samples_per_pixel, max_bounces
    params1: vec4<u32>,  // num_triangles, num_lights, unused, unused
    ambient: vec4<f32>,
    env_params: vec4<f32>,  // env_intensity, unused, unused, unused
}

struct BvhNode {
    min: vec3<f32>,
    is_leaf: f32,
    max: vec3<f32>,
    right_offset_or_count: f32,
    first_prim: f32,
    _pad0: f32,
    _pad1: f32,
    _pad2: f32,
}

struct Triangle {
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
    _padding: u32,
}

struct Material {
    base: vec4<f32>,
    pbr: vec4<f32>,
    extra: vec4<f32>,
    emissive: vec4<f32>,
    outline: vec4<f32>,
    tex: vec4<f32>,
    water: vec4<f32>,
    layer: vec4<f32>,
}

struct Ray {
    origin: vec3<f32>,
    direction: vec3<f32>,
}

struct HitInfo {
    t: f32,
    tri_idx: u32,
    uv: vec2<f32>,
    hit: bool,
}

@group(0) @binding(0) var<uniform> uniforms: Uniforms;
@group(0) @binding(1) var<storage, read> bvh_nodes: array<BvhNode>;
@group(0) @binding(2) var<storage, read> triangles: array<Triangle>;
@group(0) @binding(3) var<storage, read> materials: array<Material>;
@group(0) @binding(4) var output: texture_storage_2d<rgba8unorm, write>;
@group(0) @binding(5) var hit_mask: texture_storage_2d<r32uint, write>;

const PI: f32 = 3.14159265359;
const INV_PI: f32 = 0.31830988618;
const MAX_DIST: f32 = 1e10;

// PCG random number generator.
var<private> rng_state: u32;

fn init_rng(pixel: vec2<u32>, sample: u32) {
    rng_state = pixel.x + pixel.y * 1920u + sample * 719393u;
}

fn rand_u32() -> u32 {
    let state = rng_state;
    rng_state = rng_state * 747796405u + 2891336453u;
    let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
    return (word >> 22u) ^ word;
}

fn rand_f32() -> f32 {
    return clamp(f32(rand_u32()) / 4294967296.0, 0.0, 1.0);
}

fn rand_in_unit_disk() -> vec2<f32> {
    let theta = 2.0 * PI * rand_f32();
    let r = sqrt(rand_f32());
    return vec2(r * cos(theta), r * sin(theta));
}

fn rand_cosine_hemisphere() -> vec3<f32> {
    let disk = rand_in_unit_disk();
    let z = sqrt(max(0.0, 1.0 - dot(disk, disk)));
    return vec3(disk.x, disk.y, z);
}

// Ray-AABB intersection.
fn intersect_aabb(ray: Ray, aabb_min: vec3<f32>, aabb_max: vec3<f32>) -> bool {
    let inv_dir = 1.0 / ray.direction;
    let t0 = (aabb_min - ray.origin) * inv_dir;
    let t1 = (aabb_max - ray.origin) * inv_dir;
    let tmin = min(t0, t1);
    let tmax = max(t0, t1);
    let t_near = max(max(tmin.x, tmin.y), tmin.z);
    let t_far = min(min(tmax.x, tmax.y), tmax.z);
    return t_near <= t_far && t_far > 0.0;
}

// Möller-Trumbore ray-triangle intersection.
fn intersect_triangle(ray: Ray, tri: Triangle, t_max: f32) -> HitInfo {
    var hit: HitInfo;
    hit.hit = false;
    hit.t = t_max;

    let v0 = tri.v0.xyz;
    let v1 = tri.v1.xyz;
    let v2 = tri.v2.xyz;

    let edge1 = v1 - v0;
    let edge2 = v2 - v0;
    let h = cross(ray.direction, edge2);
    let a = dot(edge1, h);

    if (abs(a) < 1e-8) {
        return hit;
    }

    let f = 1.0 / a;
    let s = ray.origin - v0;
    let u = f * dot(s, h);

    if (u < 0.0 || u > 1.0) {
        return hit;
    }

    let q = cross(s, edge1);
    let v = f * dot(ray.direction, q);

    if (v < 0.0 || u + v > 1.0) {
        return hit;
    }

    let t = f * dot(edge2, q);

    if (t > 0.001 && t < t_max) {
        hit.hit = true;
        hit.t = t;
        hit.uv = vec2(u, v);
    }

    return hit;
}

// BVH traversal.
fn intersect_scene(ray: Ray) -> HitInfo {
    var closest: HitInfo;
    closest.hit = false;
    closest.t = MAX_DIST;

    if (arrayLength(&bvh_nodes) == 0u) {
        return closest;
    }

    var stack: array<u32, 32>;
    var stack_ptr = 0;
    stack[0] = 0u;

    while (stack_ptr >= 0) {
        let node_idx = stack[stack_ptr];
        stack_ptr -= 1;

        if (node_idx >= arrayLength(&bvh_nodes)) {
            continue;
        }

        let node = bvh_nodes[node_idx];

        if (!intersect_aabb(ray, node.min, node.max)) {
            continue;
        }

        if (node.is_leaf > 0.5) {
            let prim_count = u32(node.right_offset_or_count);
            let first_prim = u32(node.first_prim);

            for (var i = 0u; i < prim_count; i++) {
                let tri_idx = first_prim + i;
                if (tri_idx < arrayLength(&triangles)) {
                    let hit = intersect_triangle(ray, triangles[tri_idx], closest.t);
                    if (hit.hit) {
                        closest = hit;
                        closest.tri_idx = tri_idx;
                    }
                }
            }
        } else {
            let right_idx = u32(node.right_offset_or_count);
            stack_ptr += 1;
            if (stack_ptr < 32) {
                stack[stack_ptr] = node_idx + 1u;
            }
            stack_ptr += 1;
            if (stack_ptr < 32) {
                stack[stack_ptr] = right_idx;
            }
        }
    }

    return closest;
}

// Create orthonormal basis from normal.
fn make_basis(n: vec3<f32>) -> mat3x3<f32> {
    let sign = select(-1.0, 1.0, n.z >= 0.0);
    let a = -1.0 / (sign + n.z);
    let b = n.x * n.y * a;
    let tangent = vec3(1.0 + sign * n.x * n.x * a, sign * b, -sign * n.x);
    let bitangent = vec3(b, sign + n.y * n.y * a, -n.y);
    return mat3x3(tangent, bitangent, n);
}

// GGX/Trowbridge-Reitz normal distribution.
fn ggx_d(n_dot_h: f32, roughness: f32) -> f32 {
    let a = roughness * roughness;
    let a2 = a * a;
    let denom = n_dot_h * n_dot_h * (a2 - 1.0) + 1.0;
    return a2 / (PI * denom * denom);
}

// Fresnel-Schlick approximation.
fn fresnel_schlick(cos_theta: f32, f0: vec3<f32>) -> vec3<f32> {
    return f0 + (1.0 - f0) * pow(1.0 - cos_theta, 5.0);
}

// Sample cosine-weighted hemisphere for diffuse.
fn sample_diffuse(normal: vec3<f32>) -> vec3<f32> {
    let local = rand_cosine_hemisphere();
    let basis = make_basis(normal);
    return basis * local;
}

// Evaluate PBR BRDF.
fn eval_brdf(
    wo: vec3<f32>,
    wi: vec3<f32>,
    normal: vec3<f32>,
    albedo: vec3<f32>,
    metallic: f32,
    roughness: f32,
) -> vec3<f32> {
    let n_dot_l = max(dot(normal, wi), 0.0);
    let n_dot_v = max(dot(normal, wo), 0.0);

    if (n_dot_l <= 0.0 || n_dot_v <= 0.0) {
        return vec3(0.0);
    }

    let h = normalize(wi + wo);
    let n_dot_h = max(dot(normal, h), 0.0);
    let v_dot_h = max(dot(wo, h), 0.0);

    let f0 = mix(vec3(0.04), albedo, metallic);
    let f = fresnel_schlick(v_dot_h, f0);

    let d = ggx_d(n_dot_h, roughness);
    let k = roughness + 1.0;
    let k2 = (k * k) / 8.0;
    let g1 = n_dot_l / (n_dot_l * (1.0 - k2) + k2);
    let g2 = n_dot_v / (n_dot_v * (1.0 - k2) + k2);
    let g = g1 * g2;

    let specular = f * d * g / max(4.0 * n_dot_l * n_dot_v, 0.001);
    let diffuse = (1.0 - f) * (1.0 - metallic) * albedo * INV_PI;

    return (diffuse + specular) * n_dot_l;
}

// Path trace one sample.
fn trace_path(ray_in: Ray) -> vec3<f32> {
    var ray = ray_in;
    var radiance = vec3(0.0);
    var throughput = vec3(1.0);

    for (var bounce = 0u; bounce < uniforms.params0.w; bounce++) {
        let hit = intersect_scene(ray);

        if (!hit.hit) {
            // Ray missed all geometry - sample environment
            // Use scene's background color (from uniforms.ambient which holds bg color)
            let bg_linear = uniforms.ambient.rgb;
            radiance += throughput * bg_linear * uniforms.env_params.x;
            break;
        }

        let tri = triangles[hit.tri_idx];
        let mat = materials[tri.material_idx];

        let w = 1.0 - hit.uv.x - hit.uv.y;
        let p = tri.v0.xyz * w + tri.v1.xyz * hit.uv.x + tri.v2.xyz * hit.uv.y;
        let n = normalize(tri.n0.xyz * w + tri.n1.xyz * hit.uv.x + tri.n2.xyz * hit.uv.y);

        let albedo = mat.base.rgb;
        let metallic = mat.pbr.x;
        let roughness = max(mat.pbr.y, 0.001);
        let emissive = mat.emissive.rgb;

        radiance += throughput * emissive;

        let wo = -ray.direction;
        let wi = sample_diffuse(n);

        let brdf = eval_brdf(wo, wi, n, albedo, metallic, roughness);
        let pdf = max(dot(n, wi), 0.0) * INV_PI;

        if (pdf < 0.001) {
            break;
        }

        throughput *= brdf / pdf;

        if (max(max(throughput.r, throughput.g), throughput.b) < 0.001) {
            break;
        }

        ray.origin = p + n * 0.001;
        ray.direction = wi;
    }

    return radiance;
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) global_id: vec3<u32>) {
    let dims = textureDimensions(output);
    let pixel = global_id.xy;

    if (pixel.x >= dims.x || pixel.y >= dims.y) {
        return;
    }

    // Render multiple samples per pixel and average
    var accum = vec3f(0.0);
    var first_hit = false;
    
    for (var s = 0u; s < uniforms.params0.z; s++) {
        // Initialize RNG for this sample
        init_rng(pixel, s);
        
        // Jitter the pixel for antialiasing (no jitter on first sample to match raster)
        let jitter = select(vec2f(0.0), vec2f(rand_f32() - 0.5, rand_f32() - 0.5), s > 0u);
        let px = vec2<f32>(pixel) + 0.5 + jitter;
        
        // NDC: image row 0 is top, following wgpu/DirectX convention
        let ndc_x = 2.0 * px.x / f32(dims.x) - 1.0;
        let ndc_y = 1.0 - 2.0 * px.y / f32(dims.y);
        
        // Unproject at near and slightly forward (DirectX forward depth: z=0 near, z=1 far)
        let near_clip = vec4f(ndc_x, ndc_y, 0.0, 1.0);
        let mid_clip = vec4f(ndc_x, ndc_y, 0.01, 1.0);
        
        let near_world_h = uniforms.view_proj_inv * near_clip;
        let mid_world_h = uniforms.view_proj_inv * mid_clip;
        
        // Guard w to avoid NaN
        let w_near = max(abs(near_world_h.w), 1e-8);
        let w_mid = max(abs(mid_world_h.w), 1e-8);
        let near_world = near_world_h.xyz / w_near;
        let mid_world = mid_world_h.xyz / w_mid;
        
        var ray: Ray;
        ray.origin = near_world;
        ray.direction = normalize(mid_world - near_world);
        
        // Store hit mask for first sample only
        if (s == 0u) {
            let primary_hit = intersect_scene(ray);
            first_hit = primary_hit.hit;
        }
        
        accum += trace_path(ray);
    }
    
    // Write hit mask (1 if hit, 0 if miss)
    textureStore(hit_mask, pixel, vec4u(select(0u, 1u, first_hit)));
    accum /= f32(uniforms.params0.z);
    
    // Guard against NaN/inf/negative from bad samples
    // select() properly removes NaN (clamp doesn't)
    accum = select(accum, vec3(0.0), accum != accum);
    accum = min(accum, vec3(100.0));

    // Match raster renderer: exposure (default 1.0) + tm_neutral tonemap
    let exposure = 1.0;  // exp2(0.0) default from post.exposure
    let scene = accum * exposure;
    
    // tm_neutral (exact copy from composite.wgsl)
    let start = 0.8 - 0.04;
    let desat = 0.15;
    let x = min(scene.r, min(scene.g, scene.b));
    let offset = select(0.04, x - 6.25 * x * x, x < 0.08);
    var c = scene - offset;
    let peak = max(c.r, max(c.g, c.b));
    var tone_mapped = c;
    if (peak >= start) {
        let d = 1.0 - start;
        let new_peak = 1.0 - d * d / (peak + d - start);
        c = c * (new_peak / peak);
        let g = 1.0 - 1.0 / (desat * (peak - new_peak) + 1.0);
        tone_mapped = mix(c, vec3<f32>(new_peak), g);
    }
    
    // Output to Rgba8Unorm requires manual sRGB encoding to match raster Rgba8UnormSrgb
    // sRGB has a linear segment near zero, then gamma 2.4
    let linear = clamp(tone_mapped, vec3(0.0), vec3(1.0));
    let lo = linear * 12.92;
    let hi = 1.055 * pow(linear, vec3(1.0 / 2.4)) - 0.055;
    let srgb = select(hi, lo, linear <= vec3(0.0031308));

    textureStore(output, pixel, vec4(srgb, 1.0));
}
