// Studio 4-view preview: clay shading with camera-fixed key and fill
// lights. One `View` per quadrant, picked by a dynamic uniform offset.
// `studio::shade` (CPU fallback) mirrors `shade` term for term.

struct View {
    view_proj: mat4x4<f32>,
    forward: vec4<f32>,
    key: vec4<f32>,
    fill: vec4<f32>,
    top: vec4<f32>,
    bottom: vec4<f32>,
}

@group(0) @binding(0) var<uniform> view: View;

struct MeshOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) normal: vec3<f32>,
    @location(1) color: vec3<f32>,
}

@vertex
fn vs_mesh(
    @location(0) position: vec3<f32>,
    @location(1) normal: vec3<f32>,
    @location(2) m0: vec4<f32>,
    @location(3) m1: vec4<f32>,
    @location(4) m2: vec4<f32>,
    @location(5) m3: vec4<f32>,
    @location(6) n0: vec4<f32>,
    @location(7) n1: vec4<f32>,
    @location(8) n2: vec4<f32>,
    @location(9) color: vec4<f32>,
) -> MeshOut {
    var out: MeshOut;
    let world = mat4x4<f32>(m0, m1, m2, m3) * vec4<f32>(position, 1.0);
    out.clip = view.view_proj * world;
    out.normal = mat3x3<f32>(n0.xyz, n1.xyz, n2.xyz) * normal;
    out.color = color.rgb;
    return out;
}

fn shade(n: vec3<f32>, base: vec3<f32>) -> vec3<f32> {
    let hemi = n.y * 0.5 + 0.5;
    let k = max(dot(n, view.key.xyz), 0.0);
    let f = max(dot(n, view.fill.xyz), 0.0);
    let edge = 1.0 - abs(dot(n, view.forward.xyz));
    let rim = edge * edge * edge;
    let ambient = mix(vec3<f32>(0.16, 0.15, 0.14), vec3<f32>(0.34, 0.36, 0.40), hemi);
    let light = ambient + vec3<f32>(1.0, 0.96, 0.90) * (0.8 * k) + vec3<f32>(0.55, 0.62, 0.75) * (0.35 * f);
    return base * light + vec3<f32>(0.2 * rim);
}

@fragment
fn fs_mesh(in: MeshOut, @builtin(front_facing) front: bool) -> @location(0) vec4<f32> {
    let len = length(in.normal);
    var n = -view.forward.xyz;
    if (len > 1e-6) {
        n = in.normal / len;
    }
    if (!front) {
        n = -n;
    }
    return vec4<f32>(shade(n, in.color), 1.0);
}

struct BackdropOut {
    @builtin(position) clip: vec4<f32>,
    @location(0) t: f32,
}

@vertex
fn vs_backdrop(@builtin(vertex_index) i: u32) -> BackdropOut {
    var out: BackdropOut;
    let x = f32((i << 1u) & 2u) * 2.0 - 1.0;
    let y = f32(i & 2u) * 2.0 - 1.0;
    out.clip = vec4<f32>(x, y, 1.0, 1.0);
    out.t = y * 0.5 + 0.5;
    return out;
}

@fragment
fn fs_backdrop(in: BackdropOut) -> @location(0) vec4<f32> {
    return vec4<f32>(mix(view.bottom.rgb, view.top.rgb, in.t), 1.0);
}
