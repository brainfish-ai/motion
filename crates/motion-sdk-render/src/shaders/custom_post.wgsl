// Opt-in full-screen custom post pass (shader-graph / authoring / print bundles).
// The host splices user WGSL that assigns `color` from `uv` / `tex`.

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) i: u32) -> VsOut {
    var out: VsOut;
    let x = f32(i32(i & 1u) * 4 - 1);
    let y = f32(i32(i >> 1u) * 4 - 1);
    out.clip = vec4<f32>(x, y, 0.0, 1.0);
    out.uv = vec2<f32>(x * 0.5 + 0.5, 0.5 - y * 0.5);
    return out;
}

@group(0) @binding(0) var tex: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
// #if print
struct PostPassU {
    size: vec4<f32>, // width, height, 1/width, 1/height
    timing: vec4<f32>, // time, frame, seed, stage (0 hdr, 1 post)
    p0: vec4<f32>,   // params[0..4]
    p1: vec4<f32>,   // params[4..8]
};
@group(0) @binding(2) var<uniform> post_u: PostPassU;
@group(0) @binding(3) var gbuf_norm: texture_2d<f32>;  // world normal xyz, object id w
@group(0) @binding(4) var gbuf_local: texture_2d<f32>; // local pos xyz, linear depth w (0 = bg)
@group(0) @binding(5) var extra_tex: texture_2d<f32>;

fn pp_sample(p: vec2<f32>) -> vec4<f32> {
    return textureSampleLevel(tex, samp, clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
}
fn pp_norm(p: vec2<f32>) -> vec4<f32> {
    return textureSampleLevel(gbuf_norm, samp, clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
}
fn pp_local(p: vec2<f32>) -> vec4<f32> {
    return textureSampleLevel(gbuf_local, samp, clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
}
fn pp_extra(p: vec2<f32>) -> vec4<f32> {
    return textureSampleLevel(extra_tex, samp, clamp(p, vec2<f32>(0.0), vec2<f32>(1.0)), 0.0);
}
// #endif

@fragment
fn fs_custom(in: VsOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let sample = textureSampleLevel(tex, samp, uv, 0.0);
    var color = sample.rgb;
    /*CS_POST*/
    return vec4<f32>(color, sample.a);
}
