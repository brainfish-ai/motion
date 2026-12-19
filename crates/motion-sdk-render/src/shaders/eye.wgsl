// Eyes (`materials.<id>.eye`) and tear films (`materials.<id>.tear`),
// appended to mesh.wgsl after skin_shading.wgsl (whose table holds their rows).
// An eye is a clear cornea over a recessed, dished iris: the view refracts
// through the cornea and lands on the iris further in (parallax), light
// refracted the same way brightens the iris on the side away from it, and
// the cornea mirrors the lights as broad catchlights (or as the shapes of
// the sources, sized by their distance), the white scatters warm light
// past its terminator, and the lashes shade a band under the lid. Native
// only.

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

// The lashes' soft shadow under the upper lid's edge: full at the edge,
// fading out over twice the penumbra `w` (eyeball heights) below it, and
// pushed down by light from above (`ly`).
fn eye_lash(p: SkinParams, x: SkinExtra, y: f32, ly: f32) -> f32 {
    if (x.j.z <= 0.0) {
        return 1.0;
    }
    let w = x.j.w;
    let s = max(ly, 0.0) * w * 0.5;
    return 1.0 - x.j.z * smoothstep(p.d.y - 2.0 * w - s, p.d.y - s, y);
}

// Light past the white's terminator: a warm wrap, wider in red, for
// light diffusing under the sclera (`sclera`), or the plain wrap.
fn eye_white_wrap(x: SkinExtra, nl: f32) -> vec3<f32> {
    if (x.j.x <= 0.0) {
        let wrap = clamp((nl + 0.2) / 1.2, 0.0, 1.0);
        return vec3<f32>(wrap * wrap);
    }
    let wc = min(vec3<f32>(0.2) + x.j.x * x.j.y / 0.5 * vec3<f32>(0.2, 0.1, 0.06), vec3<f32>(0.9));
    let ww = clamp((vec3<f32>(nl) + wc) / (vec3<f32>(1.0) + wc), vec3<f32>(0.0), vec3<f32>(1.0));
    let band = clamp(ww.r - max(nl, 0.0), 0.0, 1.0);
    return ww * ww * mix(vec3<f32>(1.0), x.k.rgb, clamp(x.j.x * (0.08 + 0.9 * band), 0.0, 1.0));
}

// Angular half sizes (radians) of light `li` seen from `world`: from
// `light_extent` for point and spot lights, else `light_size`.
fn eye_light_half(li: Light, x: SkinExtra, world: vec3<f32>, size: f32) -> vec2<f32> {
    if (x.i.z > 0.0 && li.pos_type.w > 1.5) {
        let d = max(distance(li.pos_type.xyz, world), 1e-3);
        return atan(0.5 * x.i.zw / d);
    }
    return vec2<f32>(0.5 * size);
}

// A catchlight the shape of its source: a mirror image of a disc or a
// rectangle (upright, its width level) around light direction `l`, seen
// along the reflected view `rv`, blurred by roughness `a`. Returns the
// window over the source's solid angle, so the source's energy is kept
// whatever its size.
fn eye_catchlight(shape: f32, rv: vec3<f32>, l: vec3<f32>, hsz: vec2<f32>, a: f32) -> f32 {
    if (dot(rv, l) <= 0.0) {
        return 0.0;
    }
    var right = cross(vec3<f32>(0.0, 1.0, 0.0), l);
    if (dot(right, right) < 1e-6) {
        right = vec3<f32>(1.0, 0.0, 0.0);
    }
    right = normalize(right);
    let up = cross(l, right);
    let o = vec2<f32>(dot(rv, right), dot(rv, up));
    let s = max(1.5 * a, 0.01);
    if (shape > 1.5) {
        let wx = 1.0 - smoothstep(hsz.x - s, hsz.x + s, abs(o.x));
        let wy = 1.0 - smoothstep(hsz.y - s, hsz.y + s, abs(o.y));
        return wx * wy / (4.0 * max(hsz.x, s) * max(hsz.y, s));
    }
    let hr = sqrt(hsz.x * hsz.y);
    return (1.0 - smoothstep(hr - s, hr + s, length(o))) / (PI * max(hr, s) * max(hr, s));
}

// The lit colour of an eye. `base_k` is the material colour (times the
// instance tint) that multiplies its colour map in `slot`.
fn eye_shade(mi: u32, slot: f32, base_k: vec3<f32>, uv: vec2<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>, inst: f32, world: vec3<f32>, normal: vec3<f32>, front: bool, dp_dx: vec3<f32>, dp_dy: vec3<f32>, ao: f32, receives: bool) -> vec3<f32> {
    let p = skin_params(mi);
    let x = skin_x(mi);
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
    // `coat_roughness`: a sharper lobe of the cornea's own over the iris.
    let cw = select(0.0, iris_w, x.i.x > 0.0);
    let ac = x.i.x * x.i.x;
    let shape = x.i.y;
    let rv = reflect(-v, nc);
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
        let lash = eye_lash(p, x, ng.y, l.y);
        white = white + rad * eye_white_wrap(x, dot(ng, l)) * lid * lash;
        // Light refracted through the cornea onto the dished iris.
        let lin = -refract(-l, nc, 1.0 / ior);
        let fl = f0 + (1.0 - f0) * pow(1.0 - clamp(dot(nc, l), 0.0, 1.0), 5.0);
        iris = iris + rad * max(dot(ni, lin), 0.0) * (1.0 - fl) * (1.0 - fv) * step(0.0, dot(nc, l)) * lid * lash;
        let nl = dot(nc, l);
        if (nl > 0.0) {
            let hv = normalize(v + l);
            let f = f0 + (1.0 - f0) * pow(1.0 - max(dot(v, hv), 0.0), 5.0);
            let shade = mix(1.0, lid * lash, 0.5);
            let hsz = eye_light_half(li, x, world, p.c.z);
            if (shape > 0.5) {
                spec = spec + rad * fv * eye_catchlight(shape, rv, l, hsz, mix(a, ac, cw)) * shade;
            } else {
                // Lights the size of a softbox spread the catchlight, not
                // its energy.
                let sz = 2.0 * max(hsz.x, hsz.y);
                let ab = min(sqrt(a * a + 0.25 * sz * sz), 1.0);
                let nh = max(dot(nc, hv), 0.0);
                var lobe = d_ggx(nh, ab) * v_smith(nv, nl, ab);
                if (cw > 0.0) {
                    let acl = min(sqrt(ac * ac + 0.25 * sz * sz), 1.0);
                    lobe = mix(lobe, d_ggx(nh, acl) * v_smith(nv, nl, acl), cw);
                }
                spec = spec + rad * f * lobe * nl * shade;
            }
        }
    }
    let env_k = frame.env.x;
    let irr = (env_radiance(ng, 1.0) * env_k * 0.6 + frame.ambient.rgb) * ao * lid;
    let iris_irr = (env_radiance(ni, 1.0) * env_k * 0.6 + frame.ambient.rgb) * ao * lid * (1.0 - fv);
    let sclera = white_c * (white / PI + irr * mix(vec3<f32>(1.0), x.k.rgb, x.j.x * 0.1) * eye_lash(p, x, ng.y, 0.3));
    let iris_lit = iris_c * (iris / PI + iris_irr);
    var color = mix(sclera, iris_lit, iris_w) * (1.0 - ring);
    color = color + spec;
    let env_rough = mix(rough, x.i.x, cw);
    color = color + env_radiance(rv, env_rough) * env_brdf(vec3<f32>(f0), env_rough, nv) * env_k * ao * mix(1.0, lid, 0.6);
    return color;
}

/*#endif*/
