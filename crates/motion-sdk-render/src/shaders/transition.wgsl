// Shot transition overlay (`Shot.transition`), spliced into composite.wgsl
// when the `motion-graphics` feature is on. post.trans: kind (1 cover,
// 2 wipe on, 3 wipe off), amount, angle; post.trans_color: colour + alpha.
fn transition_overlay(uv: vec2<f32>, c: vec4<f32>) -> vec4<f32> {
    let tk = i32(post.trans.x + 0.5);
    if (tk <= 0) {
        return c;
    }
    var cover = post.trans.y;
    if (tk > 1) {
        // Position along the sweep, 0..1 corner to corner.
        let dir = vec2<f32>(cos(post.trans.z), sin(post.trans.z));
        let s = dot(uv - 0.5, dir) / (abs(dir.x) + abs(dir.y)) + 0.5;
        let edge = 0.004;
        if (tk == 2) {
            cover = 1.0 - smoothstep(post.trans.y - edge, post.trans.y + edge, s);
        } else {
            cover = smoothstep(post.trans.y - edge, post.trans.y + edge, s);
        }
    }
    cover = cover * post.trans_color.a;
    return vec4<f32>(mix(c.rgb, post.trans_color.rgb, cover), mix(c.a, 1.0, cover));
}
