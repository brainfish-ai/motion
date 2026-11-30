// 2D clip region (node `clip`), spliced into mesh.wgsl and sprite.wgsl by
// `crate::clip::splice` when the `motion-graphics` feature is on.
// c0 = centre xy, unit x axis; c1 = half size, corner radius, enabled.
// True when `p` (world xy) is outside it.
fn clip_outside(p: vec2<f32>, c0: vec4<f32>, c1: vec4<f32>) -> bool {
    if (c1.w < 0.5) {
        return false;
    }
    let d = p - c0.xy;
    let l = vec2<f32>(dot(d, c0.zw), dot(d, vec2<f32>(-c0.w, c0.z)));
    let q = abs(l) - c1.xy + vec2<f32>(c1.z);
    return length(max(q, vec2<f32>(0.0))) + min(max(q.x, q.y), 0.0) - c1.z > 0.0;
}
