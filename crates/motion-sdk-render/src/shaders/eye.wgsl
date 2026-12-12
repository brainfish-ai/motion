// Eyes (`materials.<id>.eye`) and tear films (`materials.<id>.tear`),
// appended to mesh.wgsl after skin_shading.wgsl (whose table holds their rows).
// An eye is a clear cornea over a recessed, dished iris: the view refracts
// through the cornea and lands on the iris further in (parallax), light
// refracted the same way brightens the iris on the side away from it, and
// the cornea mirrors the lights as broad catchlights. Native only.

/*#if eye*/

// The tear film's fade toward both edges of its strip (UV v).
fn eye_tear_fade(mi: u32, uv: vec2<f32>) -> f32 {
    let f = skin_params(mi).a.z;
    if (f <= 0.0) {
        return 1.0;
    }
    return smoothstep(0.0, f, uv.y) * smoothstep(0.0, f, 1.0 - uv.y);
}

// Upper and lower lid shade at height `y` on the eyeball (-1..1 along the
// world's up), as a multiplier of the light.
fn eye_lid(p: SkinParams, y: f32) -> f32 {
    let upper = 1.0 - p.d.x * smoothstep(p.d.y, p.d.z, y);
    let lower = 1.0 - p.d.w * (1.0 - smoothstep(-p.d.z, -p.d.y, y));
    return upper * lower;
}

// The lit colour of an eye. `base_k` is the material colour (times the
// instance tint) that multiplies its colour map in `slot`.
fn eye_shade(mi: u32, slot: f32, base_k: vec3<f32>, uv: vec2<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>, inst: f32, world: vec3<f32>, normal: vec3<f32>, front: bool, dp_dx: vec3<f32>, dp_dy: vec3<f32>, ao: f32, receives: bool) -> vec3<f32> {
    let p = skin_params(mi);
    let ng0 = normalize(normal);
    let ng = select(-ng0, ng0, front);
    let v = normalize(frame.cam_pos.xyz - world);
    // +u along tb[0], +v along -tb[1].
    let tb = skin_frame(ng, vec4<f32>(0.0), dp_dx, dp_dy, duv_dx, duv_dy);
    let d = (uv - p.a.xy) / p.a.z;
    let r = length(d);
    let w = max(1.0 - r * r, 0.0);
    // The cornea's dome, h = bulge (1 - r^2)^2 in iris radii: its slope
    // tilts the normal toward the rim and vanishes at the limbus.
    let g = -4.0 * p.b.w * w * d;
    let nc = normalize(ng - (tb[0] * g.x - tb[1] * g.y));
    let ior = max(p.c.x, 1.0);
    let f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
    let nv = clamp(dot(nc, v), 1e-4, 1.0);
    // Follow the refracted view down to the iris, `depth` behind the
    // cornea at the centre and none at the limbus.
    let refr = refract(-v, nc, 1.0 / ior);
    let h = p.a.w * w;
    let down = max(dot(-refr, ng), 0.25);
    var iuv = uv + vec2<f32>(dot(refr, tb[0]), -dot(refr, tb[1])) * (h / down);
    var id = (iuv - p.a.xy) / p.a.z;
    let ir = length(id);
    if (ir > 0.98) {
        id = id * (0.98 / ir);
        iuv = p.a.xy + id * p.a.z;
    }
    let iris_c = sample_map(slot, iuv, duv_dx, duv_dy, inst).rgb * base_k;
    let white_c = sample_map(slot, uv, duv_dx, duv_dy, inst).rgb * base_k;
    // The limbus: the iris fades into the white over `limbus`, under a
    // soft dark ring.
    let lw = max(p.b.y, 0.01);
    let iris_w = 1.0 - smoothstep(1.0 - lw, 1.0 + lw * 0.5, r);
    let ring = p.b.z * exp(-pow((r - 1.0 + lw * 0.25) / (lw * 0.8), 2.0));
    // The iris dishes in: its normal leans toward the pupil.
    let ni = normalize(ng - p.b.x * 0.8 * (tb[0] * id.x - tb[1] * id.y));
    let lid = eye_lid(p, ng.y);
    let rough = p.c.y;
    let a = rough * rough;
    // Lights the size of a softbox spread the catchlight, not its energy.
    let al = min(sqrt(a * a + 0.25 * p.c.z * p.c.z), 1.0);
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    let shadow_light = u32(frame.shadow.y + 0.5);
    var shadow = 1.0;
    /*#if shadow*/
    if (frame.shadow.x > 0.5 && receives) {
        shadow = shadow_factor(world, ng);
    }
    /*#endif*/
    let fv = f0 + (1.0 - f0) * pow(1.0 - nv, 5.0);
    var white = vec3<f32>(0.0);
    var iris = vec3<f32>(0.0);
    var spec = vec3<f32>(0.0);
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
        let la = light_at(li, world);
        if (la.w <= 0.0) {
            continue;
        }
        let l = la.xyz;
        let sh = select(1.0, shadow, i == shadow_light);
        let rad = li.color.rgb * la.w * frame.env.w * sh;
        // The white scatters light a little past its terminator.
        let wrap = clamp((dot(ng, l) + 0.2) / 1.2, 0.0, 1.0);
        white = white + rad * wrap * wrap * lid;
        // Light refracted through the cornea onto the dished iris.
        let lin = -refract(-l, nc, 1.0 / ior);
        let fl = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(nc, l), 0.0, 1.0), 5.0);
        iris = iris + rad * max(dot(ni, lin), 0.0) * (1.0 - fl) * (1.0 - fv) * step(0.0, dot(nc, l)) * lid;
        let nl = dot(nc, l);
        if (nl > 0.0) {
            let hv = normalize(v + l);
            let f = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, hv), 0.0), 5.0);
            spec = spec + rad * f * d_ggx(max(dot(nc, hv), 0.0), al) * v_smith(nv, nl, al) * nl * mix(1.0, lid, 0.5);
        }
    }
    let env_k = frame.env.x;
    let irr = (env_radiance(ng, 1.0) * env_k * 0.6 + frame.ambient.rgb) * ao * lid;
    let iris_irr = (env_radiance(ni, 1.0) * env_k * 0.6 + frame.ambient.rgb) * ao * lid * (1.0 - fv);
    let sclera = white_c * (white / PI + irr);
    let iris_lit = iris_c * (iris / PI + iris_irr);
    var color = mix(sclera, iris_lit, iris_w) * (1.0 - ring);
    color = color + spec;
    color = color + env_radiance(reflect(-v, nc), rough) * env_brdf(vec3<f32>(f0), rough, nv) * env_k * ao * mix(1.0, lid, 0.6);
    return color;
}

/*#endif*/
