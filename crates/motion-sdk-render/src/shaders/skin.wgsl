// Skinning and morph targets for one posed model (see skin_gpu.rs): morph
// offsets, then a blend of four matrices from the table in `pose`, written
// straight into the model's vertex buffer. Mirrors `Part::skinned` in
// model.rs.

struct Skin {
    joints: vec4<u32>,
    weights: vec4<f32>,
    // Start and count of this vertex's entries in `deltas`.
    morph: vec2<u32>,
}

struct Delta {
    p: vec3<f32>,
    // Scalar index of its weight in `pose`.
    k: u32,
    n: vec3<f32>,
}

// Per vertex: position.xyz normal.x | normal.yz uv | uv1 tangent.xy | tangent.zw.
@group(0) @binding(0) var<storage, read> rest: array<vec4<f32>>;
@group(0) @binding(1) var<storage, read> skin: array<Skin>;
@group(0) @binding(2) var<storage, read> deltas: array<Delta>;
// The matrix table (four columns each), then the morph weights.
@group(0) @binding(3) var<storage, read> pose: array<vec4<f32>>;
// The vertex buffer: 14 floats per vertex (geometry.rs `Vertex`).
@group(0) @binding(4) var<storage, read_write> out: array<f32>;

fn joint(j: u32) -> mat4x4<f32> {
    let b = j * 4u;
    return mat4x4<f32>(pose[b], pose[b + 1u], pose[b + 2u], pose[b + 3u]);
}

fn or_zero(v: vec3<f32>) -> vec3<f32> {
    let l = dot(v, v);
    return select(vec3<f32>(0.0), v * inverseSqrt(l), l > 0.0);
}

@compute @workgroup_size(64)
fn cs_skin(@builtin(global_invocation_id) id: vec3<u32>, @builtin(num_workgroups) groups: vec3<u32>) {
    let i = id.x + id.y * groups.x * 64u;
    if i >= arrayLength(&skin) {
        return;
    }
    let r0 = rest[i * 4u];
    let r1 = rest[i * 4u + 1u];
    let r2 = rest[i * 4u + 2u];
    let r3 = rest[i * 4u + 3u];
    let s = skin[i];
    var p = r0.xyz;
    var n = vec3<f32>(r0.w, r1.x, r1.y);
    for (var e = s.morph.x; e < s.morph.x + s.morph.y; e++) {
        let d = deltas[e];
        let k = pose[d.k / 4u][d.k % 4u];
        p += d.p * k;
        n += d.n * k;
    }
    var m = mat4x4<f32>(vec4<f32>(0.0), vec4<f32>(0.0), vec4<f32>(0.0), vec4<f32>(0.0));
    for (var k = 0u; k < 4u; k++) {
        if s.weights[k] != 0.0 {
            m += joint(s.joints[k]) * s.weights[k];
        }
    }
    let a = m[0].xyz;
    let b = m[1].xyz;
    let c = m[2].xyz;
    let det = dot(a, cross(b, c));
    // Inverse transpose times n, up to the scale normalizing removes; a
    // singular matrix gives a zero normal, as on the CPU.
    let wn = (cross(b, c) * n.x + cross(c, a) * n.y + cross(a, b) * n.z) * sign(det);
    let wp = (m * vec4<f32>(p, 1.0)).xyz;
    let nn = or_zero(wn);
    var t = vec4<f32>(r2.zw, r3.xy);
    if t.w != 0.0 {
        let tw = select(t.w, -t.w, det < 0.0);
        t = vec4<f32>(or_zero(mat3x3<f32>(a, b, c) * t.xyz), tw);
    }
    let o = i * 14u;
    out[o] = wp.x;
    out[o + 1u] = wp.y;
    out[o + 2u] = wp.z;
    out[o + 3u] = nn.x;
    out[o + 4u] = nn.y;
    out[o + 5u] = nn.z;
    out[o + 6u] = r1.z;
    out[o + 7u] = r1.w;
    out[o + 8u] = r2.x;
    out[o + 9u] = r2.y;
    out[o + 10u] = t.x;
    out[o + 11u] = t.y;
    out[o + 12u] = t.z;
    out[o + 13u] = t.w;
}
