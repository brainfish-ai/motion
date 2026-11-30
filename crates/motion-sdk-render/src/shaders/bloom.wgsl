// Bloom pyramid: a soft-threshold prefilter into half resolution, 13-tap
// downsamples to about 1/64, then tent upsamples that blend each level with
// the wider one below (`radius`), so glows have a tight core and long tails.
// The prefilter also adds `mist`, a little of the whole image, for a
// diffusion-filter haze.

struct Params {
    a: vec4<f32>, // threshold, knee, bloom strength, mist
    b: vec4<f32>, // radius, exposure multiplier, _, _
};

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> params: Params;
// The level being upsampled into (upsample passes only).
@group(0) @binding(3) var base: texture_2d<f32>;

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

fn tap(uv: vec2<f32>) -> vec3<f32> {
    return textureSampleLevel(src, samp, uv, 0.0).rgb;
}

// Jimenez's 13-tap downsample (Call of Duty: AW): a 4x4 box made of five
// overlapping 2x2 boxes, which stops aliasing and shimmer as things move.
fn down13(uv: vec2<f32>) -> vec3<f32> {
    let t = 1.0 / vec2<f32>(textureDimensions(src));
    let a = tap(uv + t * vec2<f32>(-2.0, -2.0));
    let b = tap(uv + t * vec2<f32>(0.0, -2.0));
    let c = tap(uv + t * vec2<f32>(2.0, -2.0));
    let d = tap(uv + t * vec2<f32>(-1.0, -1.0));
    let e = tap(uv + t * vec2<f32>(1.0, -1.0));
    let f = tap(uv + t * vec2<f32>(-2.0, 0.0));
    let g = tap(uv);
    let h = tap(uv + t * vec2<f32>(2.0, 0.0));
    let i = tap(uv + t * vec2<f32>(-1.0, 1.0));
    let j = tap(uv + t * vec2<f32>(1.0, 1.0));
    let k = tap(uv + t * vec2<f32>(-2.0, 2.0));
    let l = tap(uv + t * vec2<f32>(0.0, 2.0));
    let m = tap(uv + t * vec2<f32>(2.0, 2.0));
    return (d + e + i + j) * 0.125 + (a + b + f + g) * 0.03125 + (b + c + g + h) * 0.03125
        + (f + g + k + l) * 0.03125 + (g + h + l + m) * 0.03125;
}

@fragment
fn fs_prefilter(in: VsOut) -> @location(0) vec4<f32> {
    let c = min(down13(in.uv) * params.b.y, vec3<f32>(64.0));
    // Soft knee so only genuinely bright pixels glow.
    let threshold = params.a.x;
    let knee = max(params.a.y, 1e-4);
    let br = max(c.r, max(c.g, c.b));
    var soft = clamp(br - threshold + knee, 0.0, 2.0 * knee);
    soft = soft * soft / (4.0 * knee);
    let contrib = max(soft, br - threshold) / max(br, 1e-4);
    // Mist takes the whole image, highlights compressed so lights halo
    // without blowing out.
    let mist = c / (1.0 + br * 0.5) * params.a.w * 0.6;
    return vec4<f32>(min(c * contrib * params.a.z * 1.2 + mist, vec3<f32>(16.0)), 1.0);
}

@fragment
fn fs_down(in: VsOut) -> @location(0) vec4<f32> {
    return vec4<f32>(down13(in.uv), 1.0);
}

@fragment
fn fs_up(in: VsOut) -> @location(0) vec4<f32> {
    // 3x3 tent over the smaller level, blended with this level's own blur.
    let t = 1.0 / vec2<f32>(textureDimensions(src));
    var c = tap(in.uv) * 4.0;
    c = c + (tap(in.uv + vec2<f32>(t.x, 0.0)) + tap(in.uv - vec2<f32>(t.x, 0.0))
        + tap(in.uv + vec2<f32>(0.0, t.y)) + tap(in.uv - vec2<f32>(0.0, t.y))) * 2.0;
    c = c + tap(in.uv + t) + tap(in.uv - t) + tap(in.uv + vec2<f32>(t.x, -t.y))
        + tap(in.uv + vec2<f32>(-t.x, t.y));
    // Additive: every level keeps its energy, wider levels weighted by
    // radius, so the core stays and the tails grow with radius.
    let own = textureSampleLevel(base, samp, in.uv, 0.0).rgb;
    return vec4<f32>(own + c / 16.0 * params.b.x, 1.0);
}
