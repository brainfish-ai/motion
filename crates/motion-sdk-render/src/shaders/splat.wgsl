// Gaussian splats: one instanced quad per splat. The vertex stage projects
// the splat's 3D covariance to a screen-space ellipse (EWA splatting, as in
// the 3D Gaussian Splatting paper) and the fragment stage evaluates the
// Gaussian. Solid splats (falloff 0) are opaque discs that write depth.

struct U {
    view: mat4x4<f32>,
    proj: mat4x4<f32>,
    model: mat4x4<f32>,
    // viewport width, height, falloff, opacity
    params: vec4<f32>,
    // size multiplier, fog start distance
    extra: vec4<f32>,
    // tint * 2^exposure (rgb), saturation
    look: vec4<f32>,
    // fog colour (rgb), density (0: none)
    fog: vec4<f32>,
};
@group(0) @binding(0) var<uniform> u: U;

struct VOut {
    @builtin(position) pos: vec4<f32>,
    // Position in the splat's standard deviations.
    @location(0) q: vec2<f32>,
    @location(1) color: vec4<f32>,
};

@vertex
fn vs_splat(
    @builtin(vertex_index) vi: u32,
    @location(0) c: vec3<f32>,
    @location(1) ca: vec3<f32>,
    @location(2) cb: vec3<f32>,
    @location(3) col: vec4<f32>,
) -> VOut {
    var o: VOut;
    // Outside the depth range, so the primitive is clipped away.
    o.pos = vec4<f32>(0.0, 0.0, 2.0, 1.0);
    o.q = vec2<f32>(0.0);
    o.color = col;
    let mvm = u.view * u.model;
    let mv = mvm * vec4<f32>(c, 1.0);
    // Look: saturation around luminance, then tint and exposure; then the
    // scene's squared-exponential fog, as on meshes.
    let lum = dot(col.rgb, vec3<f32>(0.2126, 0.7152, 0.0722));
    var rgb = max(mix(vec3<f32>(lum), col.rgb, u.look.w), vec3<f32>(0.0)) * u.look.rgb;
    let fd = u.fog.w * max(length(mv.xyz) - u.extra.y, 0.0);
    rgb = mix(rgb, u.fog.rgb, 1.0 - exp(-fd * fd));
    o.color = vec4<f32>(rgb, col.a);
    let clip = u.proj * mv;
    if (clip.w <= 1e-4 || clip.z < 0.0 || clip.z > clip.w || abs(clip.x) > 1.5 * clip.w || abs(clip.y) > 1.5 * clip.w) {
        return o;
    }
    let m3 = mat3x3<f32>(mvm[0].xyz, mvm[1].xyz, mvm[2].xyz);
    let s = u.extra.x;
    let cov = mat3x3<f32>(
        vec3<f32>(ca.x, ca.y, ca.z),
        vec3<f32>(ca.y, cb.x, cb.y),
        vec3<f32>(ca.z, cb.y, cb.z),
    ) * (s * s);
    let t = m3 * cov * transpose(m3);
    let fx = u.proj[0][0] * u.params.x * 0.5;
    let fy = u.proj[1][1] * u.params.y * 0.5;
    var j0 = vec3<f32>(fx, 0.0, 0.0);
    var j1 = vec3<f32>(0.0, fy, 0.0);
    if (u.proj[3][3] < 0.5) {
        let iz = 1.0 / (-mv.z);
        j0 = vec3<f32>(fx * iz, 0.0, fx * mv.x * iz * iz);
        j1 = vec3<f32>(0.0, fy * iz, fy * mv.y * iz * iz);
    }
    // Screen-space covariance in pixels, plus a small low-pass.
    let a = dot(j0, t * j0) + 0.3;
    let b = dot(j0, t * j1);
    let d = dot(j1, t * j1) + 0.3;
    let mid = 0.5 * (a + d);
    let r = sqrt(max(mid * mid - (a * d - b * b), 1e-4));
    let l1 = mid + r;
    let l2 = max(mid - r, 1e-3);
    var v1 = vec2<f32>(select(0.0, 1.0, a >= d), select(1.0, 0.0, a >= d));
    let raw = vec2<f32>(b, l1 - a);
    if (dot(raw, raw) > 1e-12) {
        v1 = normalize(raw);
    }
    let v2 = vec2<f32>(-v1.y, v1.x);
    var corner = vec2<f32>(-1.0, -1.0);
    if (vi == 1u) { corner = vec2<f32>(1.0, -1.0); }
    if (vi == 2u) { corner = vec2<f32>(-1.0, 1.0); }
    if (vi == 3u) { corner = vec2<f32>(1.0, 1.0); }
    let reach = select(3.0, 2.0, u.params.z <= 0.0);
    let q = corner * reach;
    let off = q.x * sqrt(l1) * v1 + q.y * sqrt(l2) * v2;
    let ndc = clip.xy / clip.w + off * 2.0 / u.params.xy;
    o.pos = vec4<f32>(ndc, clip.z / clip.w, 1.0);
    o.q = q;
    return o;
}

@fragment
fn fs_splat(in: VOut) -> @location(0) vec4<f32> {
    let r2 = dot(in.q, in.q);
    if (r2 > 9.0) {
        discard;
    }
    let disc = select(0.0, 1.0, r2 <= 4.0);
    let a = in.color.a * u.params.w * mix(disc, exp(-0.5 * r2), u.params.z);
    return vec4<f32>(in.color.rgb * a, a);
}

@fragment
fn fs_hard(in: VOut) -> @location(0) vec4<f32> {
    if (dot(in.q, in.q) > 4.0) {
        discard;
    }
    let a = in.color.a * u.params.w;
    return vec4<f32>(in.color.rgb * a, a);
}
