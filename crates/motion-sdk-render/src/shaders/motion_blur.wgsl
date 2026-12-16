// Real-time motion blur: velocity buffer from camera motion, tile-max
// optimization, and a reconstruction filter.

struct Params {
    a: vec4<f32>, // shutter scale, max samples, 1/width, 1/height
    // Columns of previous view-projection * current inverse view-projection
    // (transforms current NDC to previous NDC).
    prev_vp_0: vec4<f32>,
    prev_vp_1: vec4<f32>,
    prev_vp_2: vec4<f32>,
    prev_vp_3: vec4<f32>,
};

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var depth_tex: texture_depth_2d;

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

// Velocity pass: camera-motion velocity from depth and matrix history.
@fragment
fn fs_velocity(in: VsOut) -> @location(0) vec2<f32> {
    let d = textureLoad(depth_tex, vec2<i32>(in.pos.xy), 0);
    // Current pixel in NDC (homogeneous).
    let ndc = vec4<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0, d, 1.0);
    // Transform to previous frame's NDC.
    let prev = mat4x4<f32>(
        params.prev_vp_0,
        params.prev_vp_1,
        params.prev_vp_2,
        params.prev_vp_3,
    ) * ndc;
    let prev_ndc = prev.xy / max(prev.w, 1e-5);
    // Velocity in screen space (pixels per frame).
    let vel = (ndc.xy - prev_ndc) * vec2<f32>(0.5 / params.a.z, -0.5 / params.a.w);
    return vel * params.a.x;
}

// Tile max pass: find maximum velocity magnitude in each tile for culling.
@group(0) @binding(0) var velocity_tex: texture_2d<f32>;
@group(0) @binding(1) var tile_out: texture_storage_2d<rg16float, write>;

// Compute shader version (WebGPU/native)
@compute @workgroup_size(8, 8)
fn cs_tile_max(@builtin(global_invocation_id) id: vec3<u32>) {
    let tile = vec2<i32>(id.xy);
    let dims = vec2<i32>(textureDimensions(velocity_tex));
    let base = tile * 20;
    var max_vel = vec2<f32>(0.0);
    var max_len = 0.0;
    for (var y = 0; y < 20; y = y + 1) {
        for (var x = 0; x < 20; x = x + 1) {
            let p = base + vec2<i32>(x, y);
            if (p.x < dims.x && p.y < dims.y) {
                let v = textureLoad(velocity_tex, p, 0).xy;
                let len = dot(v, v);
                if (len > max_len) {
                    max_vel = v;
                    max_len = len;
                }
            }
        }
    }
    textureStore(tile_out, tile, vec4<f32>(max_vel, 0.0, 0.0));
}

// Fragment shader version (WebGL2 fallback, no compute shaders)
@fragment
fn fs_tile_max(in: VsOut) -> @location(0) vec2<f32> {
    let dims = vec2<i32>(textureDimensions(velocity_tex));
    let tile_pos = vec2<i32>(in.pos.xy);
    let base = tile_pos * 20;
    var max_vel = vec2<f32>(0.0);
    var max_len = 0.0;
    for (var y = 0; y < 20; y = y + 1) {
        for (var x = 0; x < 20; x = x + 1) {
            let p = base + vec2<i32>(x, y);
            if (p.x < dims.x && p.y < dims.y) {
                let v = textureLoad(velocity_tex, p, 0).xy;
                let len = dot(v, v);
                if (len > max_len) {
                    max_vel = v;
                    max_len = len;
                }
            }
        }
    }
    return max_vel;
}

// Blur pass: reconstruct motion blur from HDR + velocity + tile velocities.
@group(0) @binding(0) var<uniform> blur_params: Params;
@group(0) @binding(1) var color_tex: texture_2d<f32>;
@group(0) @binding(2) var color_samp: sampler;
@group(0) @binding(3) var vel_tex: texture_2d<f32>;
@group(0) @binding(4) var tile_tex: texture_2d<f32>;

fn sample_color(uv: vec2<f32>) -> vec3<f32> {
    return textureSample(color_tex, color_samp, uv).rgb;
}

@fragment
fn fs_blur(in: VsOut) -> @location(0) vec4<f32> {
    let vel = textureLoad(vel_tex, vec2<i32>(in.pos.xy), 0).xy;
    let tile_id = vec2<i32>(in.pos.xy) / 20;
    let tile_vel = textureLoad(tile_tex, tile_id, 0).xy;
    // Use the tile's max velocity for the sample count (early-out for static tiles).
    let vel_len = length(tile_vel);
    if (vel_len < 0.5) {
        return vec4<f32>(sample_color(in.uv), 1.0);
    }
    // Sample count: proportional to velocity, clamped to max_samples.
    let n = u32(clamp(vel_len * 2.0, 1.0, blur_params.a.y));
    var sum = vec3<f32>(0.0);
    var weight = 0.0;
    // Gather along the motion vector, centered on the current pixel.
    for (var i = 0u; i < n; i = i + 1u) {
        let t = (f32(i) + 0.5) / f32(n) - 0.5;
        let offset = vel * t * vec2<f32>(blur_params.a.z, blur_params.a.w);
        let uv = in.uv + offset;
        // Weight falls off away from the centre.
        let w = 1.0 - abs(t * 2.0);
        sum = sum + sample_color(uv) * w;
        weight = weight + w;
    }
    return vec4<f32>(sum / weight, 1.0);
}
