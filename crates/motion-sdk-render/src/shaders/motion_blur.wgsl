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

// Pixels per tile; the gather reaches one tile past a pixel's own, so a
// pixel's smear is capped at a tile either side.
const TILE: i32 = 32;

// Screen-space motion over the shutter in pixels (y down) and view depth.
@fragment
fn fs_velocity(in: VelOut) -> @location(0) vec4<f32> {
    let c = in.cur.xy / max(in.cur.w, 1e-5);
    let p = in.prev.xy / max(in.prev.w, 1e-5);
    let v = (c - p) * vec2<f32>(0.5 / params.a.z, -0.5 / params.a.w) * params.a.x;
    let cap = 2.0 * f32(TILE);
    return vec4<f32>(v * min(1.0, cap / max(length(v), 1e-5)), in.cur.w, 0.0);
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

// Strongest velocity in each tile.
@fragment
fn fs_tile_max(in: VsOut) -> @location(0) vec2<f32> {
    let dims = vec2<i32>(textureDimensions(velocity_tex));
    let base = vec2<i32>(in.pos.xy) * TILE;
    var max_vel = vec2<f32>(0.0);
    var max_len = 0.0;
    for (var y = 0; y < TILE; y = y + 1) {
        for (var x = 0; x < TILE; x = x + 1) {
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

// View depths closer than this count as level, so a surface blurs over
// itself.
const SOFT_Z: f32 = 0.5;

fn cone(dist: f32, half: f32) -> f32 {
    return clamp(1.0 - dist / half, 0.0, 1.0);
}

fn cylinder(dist: f32, half: f32) -> f32 {
    return 1.0 - smoothstep(0.95 * half, 1.05 * half, dist);
}

// 1 when depth `z` is in front of `other` or level with it.
fn in_front(z: f32, other: f32) -> f32 {
    return clamp(1.0 + (other - z) / SOFT_Z, 0.0, 1.0);
}

// Interleaved gradient noise from the pixel position alone, so the same
// frame always gets the same jitter.
fn ign(p: vec2<f32>) -> f32 {
    return fract(52.9829189 * fract(dot(floor(p), vec2<f32>(0.06711056, 0.00583715))));
}

// Averaging weight that keeps a lone bright tap (a highlight) from
// printing as a dot along the streak.
fn tone_weight(c: vec3<f32>) -> f32 {
    return 1.0 / (1.0 + dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)));
}

// Gathers along the neighbourhood's strongest motion. Each tap stands for an
// equal slice of the smear; a moving surface level with or in front of this
// pixel covers it for `vn_half / hs` of a slice when its smear reaches here.
// The rest of the shutter shows this pixel's own surface if it is still, or
// what lies behind it (the farther taps) if it moves away. Velocities are
// halved: a pixel smears half its motion either side of where it is now.
@fragment
fn fs_blur(in: VsOut) -> @location(0) vec4<f32> {
    let px = vec2<i32>(in.pos.xy);
    let center = textureSampleLevel(color_tex, color_samp, in.uv, 0.0).rgb;
    let tiles = vec2<i32>(textureDimensions(tile_tex));
    let tile = px / TILE;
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
    let vn_half = 0.5 * length(vn);
    if (vn_half < 0.5) {
        return vec4<f32>(center, 1.0);
    }
    let c = textureLoad(vel_tex, px, 0);
    let hc = 0.5 * length(c.xy);
    // One tap per two pixels of smear, within the quality setting.
    let n = u32(clamp(ceil(vn_half), 6.0, params.a.y));
    let jitter = ign(in.pos.xy);
    let dims = vec2<i32>(textureDimensions(vel_tex));
    var fg = vec3<f32>(0.0);
    var fg_k = 0.0;
    var covered = 0.0;
    var bg = vec3<f32>(0.0);
    var bg_k = 0.0;
    for (var i = 0u; i < n; i = i + 1u) {
        let t = (f32(i) + jitter) / f32(n) * 2.0 - 1.0;
        let offset = vn * (0.5 * t);
        let sp = clamp(px + vec2<i32>(floor(offset + 0.5)), vec2<i32>(0), dims - 1);
        let s = textureLoad(vel_tex, sp, 0);
        let hs = 0.5 * length(s.xy);
        let dist = abs(t) * vn_half;
        let col = textureSampleLevel(color_tex, color_samp, in.uv + offset * params.a.zw, 0.0).rgb;
        let k = tone_weight(col);
        let front = in_front(s.z, c.z);
        let f = select(0.0, front * cylinder(dist, hs) * vn_half / max(hs, 0.5), hs > 0.5);
        covered = covered + f;
        fg = fg + col * (f * k);
        fg_k = fg_k + f * k;
        let b = (1.0 - front) * cone(dist, max(hc, 0.5));
        bg = bg + col * (b * k);
        bg_k = bg_k + b * k;
    }
    let coverage = min(covered / f32(n), 1.0);
    let passing = select(center, fg / max(fg_k, 1e-6), fg_k > 1e-6);
    let behind = select(center, bg / max(bg_k, 1e-6), bg_k > 1e-6 && hc > 0.5);
    return vec4<f32>(mix(behind, passing, coverage), 1.0);
}
