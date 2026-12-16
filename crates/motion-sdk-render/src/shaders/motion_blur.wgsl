// Real-time motion blur: per-object velocity, tile-max and a gather filter
// along the neighbourhood's strongest motion.

struct Params {
    a: vec4<f32>, // shutter, max samples, 1/width, 1/height
    view_proj: mat4x4<f32>,
    prev_view_proj: mat4x4<f32>,
};

@group(0) @binding(0) var<uniform> params: Params;

struct VelIn {
    @location(0) pos: vec3<f32>,
    @location(3) m0: vec4<f32>,
    @location(4) m1: vec4<f32>,
    @location(5) m2: vec4<f32>,
    @location(6) m3: vec4<f32>,
    @location(7) p0: vec4<f32>,
    @location(8) p1: vec4<f32>,
    @location(9) p2: vec4<f32>,
    @location(10) p3: vec4<f32>,
};

struct VelOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) cur: vec4<f32>,
    @location(1) prev: vec4<f32>,
};

@vertex
fn vs_velocity(in: VelIn) -> VelOut {
    let p = vec4<f32>(in.pos, 1.0);
    var out: VelOut;
    out.cur = params.view_proj * (mat4x4<f32>(in.m0, in.m1, in.m2, in.m3) * p);
    out.prev = params.prev_view_proj * (mat4x4<f32>(in.p0, in.p1, in.p2, in.p3) * p);
    out.pos = out.cur;
    return out;
}

// Screen-space motion over the shutter, in pixels (y down).
@fragment
fn fs_velocity(in: VelOut) -> @location(0) vec2<f32> {
    let c = in.cur.xy / max(in.cur.w, 1e-5);
    let p = in.prev.xy / max(in.prev.w, 1e-5);
    return (c - p) * vec2<f32>(0.5 / params.a.z, -0.5 / params.a.w) * params.a.x;
}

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

@group(0) @binding(0) var velocity_tex: texture_2d<f32>;

// Strongest velocity in each 20x20 tile.
@fragment
fn fs_tile_max(in: VsOut) -> @location(0) vec2<f32> {
    let dims = vec2<i32>(textureDimensions(velocity_tex));
    let base = vec2<i32>(in.pos.xy) * 20;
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

@group(0) @binding(1) var color_tex: texture_2d<f32>;
@group(0) @binding(2) var color_samp: sampler;
@group(0) @binding(3) var vel_tex: texture_2d<f32>;
@group(0) @binding(4) var tile_tex: texture_2d<f32>;

// How much a pixel moving `speed` pixels covers a point `dist` away; a
// still one covers only itself, so sharp edges near a smear stay sharp.
fn cover(dist: f32, speed: f32) -> f32 {
    return select(0.0, clamp(1.0 - dist / speed, 0.0, 1.0), speed >= 0.5);
}

@fragment
fn fs_blur(in: VsOut) -> @location(0) vec4<f32> {
    let px = vec2<i32>(in.pos.xy);
    let center = textureSampleLevel(color_tex, color_samp, in.uv, 0.0).rgb;
    // Dilate: the strongest motion among neighbouring tiles, so pixels just
    // outside a moving silhouette pick up its smear.
    let tiles = vec2<i32>(textureDimensions(tile_tex));
    let tile = px / 20;
    var vn = vec2<f32>(0.0);
    for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
            let t = clamp(tile + vec2<i32>(x, y), vec2<i32>(0), tiles - 1);
            let v = textureLoad(tile_tex, t, 0).xy;
            if (dot(v, v) > dot(vn, vn)) {
                vn = v;
            }
        }
    }
    let vn_len = length(vn);
    if (vn_len < 0.5) {
        return vec4<f32>(center, 1.0);
    }
    let vc_len = length(textureLoad(vel_tex, px, 0).xy);
    let n = u32(clamp(vn_len, 4.0, params.a.y));
    let dims = vec2<i32>(textureDimensions(vel_tex));
    var weight = 1.0 / max(vc_len, 1.0);
    var sum = center * weight;
    for (var i = 0u; i < n; i = i + 1u) {
        let t = (f32(i) + 0.5) / f32(n) - 0.5;
        let offset = vn * t;
        let uv = in.uv + offset * params.a.zw;
        let sp = clamp(px + vec2<i32>(round(offset)), vec2<i32>(0), dims - 1);
        let vs_len = length(textureLoad(vel_tex, sp, 0).xy);
        let dist = abs(t) * vn_len;
        // A sample counts if it moved across this pixel, or this pixel moved
        // across it.
        let w = cover(dist, vs_len) + cover(dist, vc_len);
        sum = sum + textureSampleLevel(color_tex, color_samp, uv, 0.0).rgb * w;
        weight = weight + w;
    }
    return vec4<f32>(sum / weight, 1.0);
}
