// ControlNet browser/surface presenter: displays the synchronized 2x2 quad
// (Clay / Depth / Normal / OpenPose) or any single ControlNet pass on the
// active output surface.

struct PresentUniform {
    params: vec4<f32>, // x mode (0 Quad, 1 Clay, 2 Depth, 3 Normal, 4 Pose), y srgb_surface (1/0), zw viewport w,h
};

@group(0) @binding(0) var<uniform> p: PresentUniform;
@group(0) @binding(1) var clay_tex: texture_2d<f32>;
@group(0) @binding(2) var depth_tex: texture_2d<f32>;
@group(0) @binding(3) var normal_tex: texture_2d<f32>;
@group(0) @binding(4) var pose_tex: texture_2d<f32>;
@group(0) @binding(5) var lin_samp: sampler;

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_present(@builtin(vertex_index) vid: u32) -> VsOut {
    let x = select(-1.0, 3.0, vid == 1u);
    let y = select(-1.0, 3.0, vid == 2u);
    var out: VsOut;
    out.clip = vec4<f32>(x, y, 0.0, 1.0);
    out.uv = vec2<f32>(x * 0.5 + 0.5, 0.5 - y * 0.5);
    return out;
}

fn srgb_to_linear_vec(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow(max((c + 0.055) / 1.055, vec3<f32>(0.0)), vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

@fragment
fn fs_present(in: VsOut) -> @location(0) vec4<f32> {
    let mode = u32(p.params.x + 0.5);
    let quad_uv = fract(in.uv * 2.0);
    let sample_uv = select(in.uv, quad_uv, mode == 0u);

    // Sample all four passes unconditionally for uniform WebGL2/Tint control flow.
    let c_clay = textureSample(clay_tex, lin_samp, sample_uv).rgb;
    let c_depth = textureSample(depth_tex, lin_samp, sample_uv).rgb;
    let c_normal = textureSample(normal_tex, lin_samp, sample_uv).rgb;
    let c_pose = textureSample(pose_tex, lin_samp, sample_uv).rgb;

    var rgb = c_clay;
    if (mode == 0u) {
        let right = in.uv.x >= 0.5;
        let bottom = in.uv.y >= 0.5;
        let top_row = select(c_clay, c_depth, right);
        let bot_row = select(c_normal, c_pose, right);
        rgb = select(top_row, bot_row, bottom);

        // Crisp 2px dark gutter separating the four synchronized passes.
        let gx = abs(in.uv.x - 0.5) * p.params.z;
        let gy = abs(in.uv.y - 0.5) * p.params.w;
        if (gx < 1.5 || gy < 1.5) {
            rgb = vec3<f32>(24.0 / 255.0);
        }
    } else if (mode == 2u) {
        rgb = c_depth;
    } else if (mode == 3u) {
        rgb = c_normal;
    } else if (mode == 4u) {
        rgb = c_pose;
    }

    // Stored ControlNet textures are already encoded in sRGB/display byte space;
    // convert to linear when presenting into an *Srgb swapchain target so hardware
    // sRGB encode reproduces exact bytes.
    let out_rgb = select(rgb, srgb_to_linear_vec(rgb), p.params.y > 0.5);
    return vec4<f32>(out_rgb, 1.0);
}
