// Sprites: glyph quads (text) and camera-facing particle billboards.
// One pipeline; premultiplied blending, additive sprites write reduced alpha.

struct Frame {
    view_proj: mat4x4<f32>,
    cam_pos: vec4<f32>,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(1) @binding(0) var atlas: texture_2d<f32>;
@group(1) @binding(1) var samp: sampler;

struct VsIn {
    @builtin(vertex_index) vi: u32,
    @location(0) m0: vec4<f32>,
    @location(1) m1: vec4<f32>,
    @location(2) m2: vec4<f32>,
    @location(3) m3: vec4<f32>,
    @location(4) rect: vec4<f32>,  // local x0, y0, x1, y1 (text) | size, rotation (particles)
    @location(5) uv: vec4<f32>,    // atlas u0, v0, u1, v1
    @location(6) color: vec4<f32>, // linear rgb, alpha
    @location(8) clip0: vec4<f32>, // 2D clip (see mesh.wgsl `clipped`)
    @location(9) clip1: vec4<f32>,
    @location(7) style: vec4<f32>, // kind (0 glyph, 1 glow, 2 confetti, 3 bokeh, 4 smoke, 5 star, 6 streak), additive, scale, y-offset (glyphs) | stretch (particles)
};

struct VsOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) uv: vec2<f32>,
    @location(1) local: vec2<f32>,
    @location(2) @interpolate(flat) color: vec4<f32>,
    @location(3) @interpolate(flat) style: vec4<f32>,
    @location(4) world: vec2<f32>,
    @location(5) @interpolate(flat) clip0: vec4<f32>,
    @location(6) @interpolate(flat) clip1: vec4<f32>,
};

// 2D clip region (node `clip`): c0 = centre xy, unit x axis; c1 = half
// size, corner radius, enabled. True when `p` (world xy) is outside it.
fn clipped(p: vec2<f32>, c0: vec4<f32>, c1: vec4<f32>) -> bool {
    if (c1.w < 0.5) {
        return false;
    }
    let d = p - c0.xy;
    let l = vec2<f32>(dot(d, c0.zw), dot(d, vec2<f32>(-c0.w, c0.z)));
    let q = abs(l) - c1.xy + vec2<f32>(c1.z);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - c1.z > 0.0;
}


fn corner(vi: u32) -> vec2<f32> {
    // Two triangles: (0,0) (1,0) (0,1) / (0,1) (1,0) (1,1)
    var c = array<vec2<f32>, 6>(
        vec2<f32>(0.0, 0.0), vec2<f32>(1.0, 0.0), vec2<f32>(0.0, 1.0),
        vec2<f32>(0.0, 1.0), vec2<f32>(1.0, 0.0), vec2<f32>(1.0, 1.0));
    return c[vi];
}

@vertex
fn vs_sprite(v: VsIn) -> VsOut {
    let c = corner(v.vi);
    var out: VsOut;
    let kind = i32(v.style.x + 0.5);
    var world: vec3<f32>;
    if (kind == 0) {
        // Glyph quad in node space, scaled about its center for pop/flip.
        let mn = v.rect.xy;
        let mx = v.rect.zw;
        let center = (mn + mx) * 0.5;
        var p = mix(mn, mx, c);
        p = center + (p - center) * vec2<f32>(v.style.z, v.style.z * v.m3.w);
        p.y = p.y + v.style.w;
        let model = mat4x4<f32>(v.m0, v.m1, v.m2, vec4<f32>(v.m3.xyz, 1.0));
        world = (model * vec4<f32>(p, 0.0, 1.0)).xyz;
        out.uv = mix(v.uv.xy, v.uv.zw, vec2<f32>(c.x, 1.0 - c.y));
    } else if (kind == 6) {
        // Streak: from the particle back along its velocity (m0.xyz) as seen
        // by the camera, `stretch` (style.w) seconds of travel, soft head.
        let center = v.m3.xyz;
        let dir = normalize(center - frame.cam_pos.xyz);
        let vel = v.m0.xyz;
        let along = vel - dir * dot(vel, dir);
        let l = length(along);
        var ax = cross(dir, vec3<f32>(0.0, 1.0, 0.0));
        if (l > 1e-5) {
            ax = along / l;
        } else if (dot(ax, ax) < 1e-6) {
            ax = vec3<f32>(1.0, 0.0, 0.0);
        }
        ax = normalize(ax);
        let side = normalize(cross(dir, ax));
        let q = c - 0.5;
        let len = l * v.style.w + v.rect.x * 2.0;
        world = center + ax * (q.x - 0.5 + v.rect.x / len) * len + side * q.y * v.rect.x * 2.0;
        out.uv = vec2<f32>(0.0);
    } else {
        // Camera-facing billboard at m3.xyz with size rect.x, rotation rect.y.
        let center = v.m3.xyz;
        let dir = normalize(center - frame.cam_pos.xyz);
        var right = cross(dir, vec3<f32>(0.0, 1.0, 0.0));
        if (dot(right, right) < 1e-6) {
            right = vec3<f32>(1.0, 0.0, 0.0);
        }
        right = normalize(right);
        let up = cross(right, dir);
        let q = c - 0.5;
        let s = sin(v.rect.y);
        let k = cos(v.rect.y);
        var r = vec2<f32>(q.x * k - q.y * s, q.x * s + q.y * k);
        if (kind == 2) {
            // Confetti: flat rectangles that tumble (width oscillates).
            r.x = r.x * (0.35 + 0.65 * abs(sin(v.rect.y * 1.7 + v.rect.z)));
            r.y = r.y * 0.6;
        }
        // Glow-style sprites get a larger quad so the halo is not clipped.
        let quad = select(1.0, 4.0, kind == 1);
        world = center + (right * r.x + up * r.y) * v.rect.x * quad;
        out.uv = vec2<f32>(0.0);
    }
    out.local = c - 0.5;
    out.clip = frame.view_proj * vec4<f32>(world, 1.0);
    out.color = v.color;
    out.style = v.style;
    out.world = world.xy;
    out.clip0 = v.clip0;
    out.clip1 = v.clip1;
    return out;
}

@fragment
fn fs_sprite(in: VsOut) -> @location(0) vec4<f32> {
    let kind = i32(in.style.x + 0.5);
    let d = length(in.local) * 2.0;
    var cov = 1.0;
    if (kind == 0) {
        cov = textureSampleLevel(atlas, samp, in.uv, 0.0).r;
    } else if (kind == 1) {
        // Glow dot with a faint cross flare.
        let core = exp(-d * d * 60.0) + exp(-d * d * 12.0) * 0.25;
        let flare = exp(-abs(in.local.x) * 90.0) * exp(-abs(in.local.y) * 9.0)
                  + exp(-abs(in.local.y) * 90.0) * exp(-abs(in.local.x) * 9.0);
        cov = clamp(core + flare * 0.35, 0.0, 1.0);
    } else if (kind == 2) {
        cov = 1.0;
    } else if (kind == 3) {
        // Bokeh disc with a brighter rim.
        cov = (smoothstep(1.0, 0.9, d) * (0.55 + 0.45 * smoothstep(0.5, 0.95, d)));
    } else if (kind == 4) {
        cov = pow(clamp(1.0 - d, 0.0, 1.0), 2.0) * 0.6;
    } else if (kind == 6) {
        let w = in.local.y * 2.0;
        cov = exp(-w * w * 6.0) * smoothstep(-0.5, 0.2, in.local.x) * smoothstep(0.5, 0.3, in.local.x);
    } else {
        cov = smoothstep(1.0, 0.0, d);
    }
    let a = in.color.a * cov;
    if (a <= 0.002 || clipped(in.world, in.clip0, in.clip1)) {
        discard;
    }
    // Additive sprites write partial coverage so they still show over the
    // background (which is composited later) while mostly adding light.
    let additive = in.style.y > 0.5;
    return vec4<f32>(in.color.rgb * a, select(a, a * 0.5, additive));
}
