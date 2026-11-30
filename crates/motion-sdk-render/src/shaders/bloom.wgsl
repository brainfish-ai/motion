// Quarter-resolution bloom: soft-threshold prefilter, then separable blur.

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;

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

@fragment
fn fs_prefilter(in: VsOut) -> @location(0) vec4<f32> {
    // 4 bilinear taps cover the 4x4 source block (box downsample).
    let texel = 1.0 / vec2<f32>(textureDimensions(src));
    var c = vec3<f32>(0.0);
    c = c + textureSample(src, samp, in.uv + texel * vec2<f32>(-1.0, -1.0)).rgb;
    c = c + textureSample(src, samp, in.uv + texel * vec2<f32>(1.0, -1.0)).rgb;
    c = c + textureSample(src, samp, in.uv + texel * vec2<f32>(-1.0, 1.0)).rgb;
    c = c + textureSample(src, samp, in.uv + texel * vec2<f32>(1.0, 1.0)).rgb;
    c = c * 0.25;
    // Soft knee around 1.0 so only genuinely bright pixels glow.
    let threshold = 1.2;
    let knee = 0.3;
    let br = max(c.r, max(c.g, c.b));
    var soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee + 1e-4);
    let contrib = max(soft, br - threshold) / max(br, 1e-4);
    return vec4<f32>(min(c * contrib, vec3<f32>(16.0)), 1.0);
}

fn blur(uv: vec2<f32>, dir: vec2<f32>) -> vec4<f32> {
    // 9-tap Gaussian folded into 5 bilinear fetches, two passes give a wide, smooth glow.
    let texel = dir / vec2<f32>(textureDimensions(src));
    var c = textureSample(src, samp, uv).rgb * 0.2270270270;
    let o1 = 1.3846153846;
    let o2 = 3.2307692308;
    c = c + textureSample(src, samp, uv + texel * o1).rgb * 0.3162162162;
    c = c + textureSample(src, samp, uv - texel * o1).rgb * 0.3162162162;
    c = c + textureSample(src, samp, uv + texel * o2).rgb * 0.0702702703;
    c = c + textureSample(src, samp, uv - texel * o2).rgb * 0.0702702703;
    return vec4<f32>(c, 1.0);
}

@fragment
fn fs_blur_h(in: VsOut) -> @location(0) vec4<f32> {
    return blur(in.uv, vec2<f32>(1.0, 0.0));
}

@fragment
fn fs_blur_v(in: VsOut) -> @location(0) vec4<f32> {
    return blur(in.uv, vec2<f32>(0.0, 1.0));
}
