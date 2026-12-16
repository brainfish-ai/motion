//! Procedural noise functions for shader graphs.
//! Simple, deterministic noise that compiles to both WGSL and GLSL ES 3.0.

/// WGSL noise function implementations.
pub const WGSL_NOISE_FUNCTIONS: &str = r#"
// Hash function for noise
fn hash22(p: vec2<f32>) -> vec2<f32> {
    var p3 = fract(vec3<f32>(p.x, p.y, p.x) * vec3<f32>(0.1031, 0.1030, 0.0973));
    p3 = p3 + dot(p3, vec3<f32>(p3.y, p3.z, p3.x) + 33.33);
    return fract((vec2<f32>(p3.x, p3.x) + vec2<f32>(p3.y, p3.z)) * vec2<f32>(p3.z, p3.y));
}

fn hash33(p: vec3<f32>) -> vec3<f32> {
    var p3 = fract(p * vec3<f32>(0.1031, 0.1030, 0.0973));
    p3 = p3 + dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
}

// Value noise 2D
fn value_noise_2d(p: vec2<f32>, seed: u32) -> f32 {
    let offset = vec2<f32>(f32(seed) * 0.1, f32(seed) * 0.2);
    let i = floor(p + offset);
    let f = fract(p + offset);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(
            dot(hash22(i + vec2<f32>(0.0, 0.0)), vec2<f32>(1.0)),
            dot(hash22(i + vec2<f32>(1.0, 0.0)), vec2<f32>(1.0)),
            u.x
        ),
        mix(
            dot(hash22(i + vec2<f32>(0.0, 1.0)), vec2<f32>(1.0)),
            dot(hash22(i + vec2<f32>(1.0, 1.0)), vec2<f32>(1.0)),
            u.x
        ),
        u.y
    ) * 0.5 + 0.5;
}

// Value noise 3D
fn value_noise_3d(p: vec3<f32>, seed: u32) -> f32 {
    let offset = vec3<f32>(f32(seed) * 0.1, f32(seed) * 0.2, f32(seed) * 0.3);
    let i = floor(p + offset);
    let f = fract(p + offset);
    let u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(
            mix(
                dot(hash33(i + vec3<f32>(0.0, 0.0, 0.0)), vec3<f32>(1.0)),
                dot(hash33(i + vec3<f32>(1.0, 0.0, 0.0)), vec3<f32>(1.0)),
                u.x
            ),
            mix(
                dot(hash33(i + vec3<f32>(0.0, 1.0, 0.0)), vec3<f32>(1.0)),
                dot(hash33(i + vec3<f32>(1.0, 1.0, 0.0)), vec3<f32>(1.0)),
                u.x
            ),
            u.y
        ),
        mix(
            mix(
                dot(hash33(i + vec3<f32>(0.0, 0.0, 1.0)), vec3<f32>(1.0)),
                dot(hash33(i + vec3<f32>(1.0, 0.0, 1.0)), vec3<f32>(1.0)),
                u.x
            ),
            mix(
                dot(hash33(i + vec3<f32>(0.0, 1.0, 1.0)), vec3<f32>(1.0)),
                dot(hash33(i + vec3<f32>(1.0, 1.0, 1.0)), vec3<f32>(1.0)),
                u.x
            ),
            u.y
        ),
        u.z
    ) * 0.5 + 0.5;
}

// FBM (Fractal Brownian Motion)
fn fbm_2d(p: vec2<f32>, octaves: u32, seed: u32) -> f32 {
    var value = 0.0;
    var amplitude = 0.5;
    var frequency = 1.0;
    var pos = p;
    for (var i = 0u; i < octaves; i = i + 1u) {
        value = value + amplitude * value_noise_2d(pos * frequency, seed + i);
        amplitude = amplitude * 0.5;
        frequency = frequency * 2.0;
    }
    return value;
}

fn fbm_3d(p: vec3<f32>, octaves: u32, seed: u32) -> f32 {
    var value = 0.0;
    var amplitude = 0.5;
    var frequency = 1.0;
    var pos = p;
    for (var i = 0u; i < octaves; i = i + 1u) {
        value = value + amplitude * value_noise_3d(pos * frequency, seed + i);
        amplitude = amplitude * 0.5;
        frequency = frequency * 2.0;
    }
    return value;
}

// HSV to RGB conversion
fn hsv_to_rgb(c: vec3<f32>) -> vec3<f32> {
    let k = vec4<f32>(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    let p = abs(fract(vec3<f32>(c.x) + k.xyz) * 6.0 - vec3<f32>(k.w));
    return c.z * mix(vec3<f32>(k.x), clamp(p - vec3<f32>(k.x), vec3<f32>(0.0), vec3<f32>(1.0)), c.y);
}
"#;

/// GLSL ES 3.0 noise function implementations.
pub const GLSL_NOISE_FUNCTIONS: &str = r#"
// Hash function for noise
vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.x, p.y, p.x) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
}

vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
}

// Value noise 2D
float value_noise_2d(vec2 p, uint seed) {
    vec2 offset = vec2(float(seed) * 0.1, float(seed) * 0.2);
    vec2 i = floor(p + offset);
    vec2 f = fract(p + offset);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(
            dot(hash22(i + vec2(0.0, 0.0)), vec2(1.0)),
            dot(hash22(i + vec2(1.0, 0.0)), vec2(1.0)),
            u.x
        ),
        mix(
            dot(hash22(i + vec2(0.0, 1.0)), vec2(1.0)),
            dot(hash22(i + vec2(1.0, 1.0)), vec2(1.0)),
            u.x
        ),
        u.y
    ) * 0.5 + 0.5;
}

// Value noise 3D
float value_noise_3d(vec3 p, uint seed) {
    vec3 offset = vec3(float(seed) * 0.1, float(seed) * 0.2, float(seed) * 0.3);
    vec3 i = floor(p + offset);
    vec3 f = fract(p + offset);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(
            mix(
                dot(hash33(i + vec3(0.0, 0.0, 0.0)), vec3(1.0)),
                dot(hash33(i + vec3(1.0, 0.0, 0.0)), vec3(1.0)),
                u.x
            ),
            mix(
                dot(hash33(i + vec3(0.0, 1.0, 0.0)), vec3(1.0)),
                dot(hash33(i + vec3(1.0, 1.0, 0.0)), vec3(1.0)),
                u.x
            ),
            u.y
        ),
        mix(
            mix(
                dot(hash33(i + vec3(0.0, 0.0, 1.0)), vec3(1.0)),
                dot(hash33(i + vec3(1.0, 0.0, 1.0)), vec3(1.0)),
                u.x
            ),
            mix(
                dot(hash33(i + vec3(0.0, 1.0, 1.0)), vec3(1.0)),
                dot(hash33(i + vec3(1.0, 1.0, 1.0)), vec3(1.0)),
                u.x
            ),
            u.y
        ),
        u.z
    ) * 0.5 + 0.5;
}

// FBM (Fractal Brownian Motion)
float fbm_2d(vec2 p, uint octaves, uint seed) {
    float value = 0.0;
    float amplitude = 0.5;
    float frequency = 1.0;
    vec2 pos = p;
    for (uint i = 0u; i < octaves; i++) {
        value += amplitude * value_noise_2d(pos * frequency, seed + i);
        amplitude *= 0.5;
        frequency *= 2.0;
    }
    return value;
}

float fbm_3d(vec3 p, uint octaves, uint seed) {
    float value = 0.0;
    float amplitude = 0.5;
    float frequency = 1.0;
    vec3 pos = p;
    for (uint i = 0u; i < octaves; i++) {
        value += amplitude * value_noise_3d(pos * frequency, seed + i);
        amplitude *= 0.5;
        frequency *= 2.0;
    }
    return value;
}

// HSV to RGB conversion
vec3 hsv_to_rgb(vec3 c) {
    vec4 k = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(vec3(c.x) + k.xyz) * 6.0 - vec3(k.w));
    return c.z * mix(vec3(k.x), clamp(p - vec3(k.x), vec3(0.0), vec3(1.0)), c.y);
}
"#;
