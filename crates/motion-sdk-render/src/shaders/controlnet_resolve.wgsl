// Portions based on misen by feifeifeimoon (https://github.com/feifeifeimoon/misen), MIT licensed.
// 4x MSAA ControlNet resolve: averages linear HDR clay across all 4 samples
// (with studio ACES filmic tonemap + sRGB + triangular IGN dither) while
// selecting the nearest foreground hardware-depth sample for depth and normal
// maps so silhouettes stay razor-sharp without blended halos.
// Compiled only on non-WebGL2 4x MSAA devices (WebGL2 uses single-sample MRT).

@group(0) @binding(0) var clay_ms: texture_multisampled_2d<f32>;
@group(0) @binding(1) var depth_ms: texture_multisampled_2d<f32>;
@group(0) @binding(2) var normal_ms: texture_multisampled_2d<f32>;
@group(0) @binding(3) var hw_depth_ms: texture_depth_multisampled_2d;

struct ResolveOut {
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

@vertex
fn vs_resolve(@builtin(vertex_index) vid: u32) -> @builtin(position) vec4<f32> {
    let x = select(-1.0, 3.0, vid == 1u);
    let y = select(-1.0, 3.0, vid == 2u);
    return vec4<f32>(x, y, 0.0, 1.0);
}

@fragment
fn fs_resolve(@builtin(position) pos: vec4<f32>) -> ResolveOut {
    let coord = vec2<i32>(pos.xy);

    // 4-sample average for anti-aliased studio clay.
    let c0 = textureLoad(clay_ms, coord, 0).rgb;
    let c1 = textureLoad(clay_ms, coord, 1).rgb;
    let c2 = textureLoad(clay_ms, coord, 2).rgb;
    let c3 = textureLoad(clay_ms, coord, 3).rgb;
    let avg_hdr = (c0 + c1 + c2 + c3) * 0.25;

    let mapped = aces_studio(avg_hdr * 1.05);
    let srgb = linear_to_srgb_vec(mapped);
    let dither = (ign(pos.xy) + ign(pos.xy + vec2<f32>(17.0, 31.0)) - 1.0) / 255.0;
    let clay_out = clamp(srgb + vec3<f32>(dither), vec3<f32>(0.0), vec3<f32>(1.0));

    // Nearest foreground sample for depth and normal eliminates halo artifacts.
    var best_s: i32 = 0;
    var best_z: f32 = textureLoad(hw_depth_ms, coord, 0);
    let z1 = textureLoad(hw_depth_ms, coord, 1);
    if (z1 < best_z) { best_z = z1; best_s = 1; }
    let z2 = textureLoad(hw_depth_ms, coord, 2);
    if (z2 < best_z) { best_z = z2; best_s = 2; }
    let z3 = textureLoad(hw_depth_ms, coord, 3);
    if (z3 < best_z) { best_z = z3; best_s = 3; }

    var out: ResolveOut;
    out.clay = vec4<f32>(clay_out, 1.0);
    out.depth = textureLoad(depth_ms, coord, best_s);
    out.normal = textureLoad(normal_ms, coord, best_s);
    return out;
}
