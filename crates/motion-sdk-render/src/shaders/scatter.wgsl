// Light scattered toward the camera by the fog between it and `pos`
// (appended to mesh.wgsl by the `fog-scatter` feature). Closed form of the
// line integral of each point/spot light's falloff, 1/(1+0.08 d^2), along
// the view ray; spots are masked by their cone at the ray's closest point.
fn fog_scatter(pos: vec3<f32>) -> vec3<f32> {
    if (frame.style.z <= 0.0) {
        return vec3<f32>(0.0);
    }
    let o = frame.cam_pos.xyz;
    let len = max(length(pos - o), 1e-4);
    let d = (pos - o) / len;
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    var acc = vec3<f32>(0.0);
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
        let kind = i32(li.pos_type.w + 0.5);
        if (kind < 2) {
            continue;
        }
        let lp = li.pos_type.xyz - o;
        let b = dot(lp, d);
        let hh = max(dot(lp, lp) - b * b, 0.0) + 12.5;
        let h = sqrt(hh);
        var s = (atan((len - b) / h) + atan(b / h)) / (0.08 * h);
        if (kind == 3) {
            let c = d * clamp(b, 0.0, len) - lp;
            s = s * smoothstep(li.cone.x, li.cone.y, dot(normalize(c), normalize(li.dir_range.xyz)));
        }
        acc = acc + li.color.rgb * s;
    }
    return acc * frame.style.z * frame.env.w * 0.0003;
}
