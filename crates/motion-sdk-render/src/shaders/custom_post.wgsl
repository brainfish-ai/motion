// Opt-in full-screen custom post pass (shader-graph / authoring bundles).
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

@fragment
fn fs_custom(in: VsOut) -> @location(0) vec4<f32> {
    let uv = in.uv;
    let sample = textureSampleLevel(tex, samp, uv, 0.0);
    var color = sample.rgb;
    /*CS_POST*/
    return vec4<f32>(color, sample.a);
}
