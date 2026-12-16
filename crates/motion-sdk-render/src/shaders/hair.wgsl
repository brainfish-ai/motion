// Hair, appended to mesh.wgsl after skin_shading.wgsl (whose table holds the hair
// rows): strand grooms drawn as ribbons that face the camera (or the
// shadow light), and fibre shading after Marschner et al. 2003 for strands
// and hair cards: a white primary highlight shifted toward the root by the
// cuticle tilt, light passed through the fibre (forward, coloured), a
// coloured secondary highlight toward the tip, and light scattered among
// many fibres (once, and again inside dense volumes such as a crown or a
// bun), all dimmed by the groom's own transmittance toward each light,
// with a per-strand roughness and a soft occlusion at the roots. Native
// only.
//
// A strand vertex (|tangent.w| > 1.5): position on the curve, tangent =
// (curve direction, side * (2 + c0)) and normal = c1 for the groom's
// transmittance fit T(d) = c0 + c1.d, uv = (strand random or 2 + melanin,
// root-to-tip), uv1 = (radius, the groom's extinction there per metre).

/*#if hair*/

const HAIR_EU: vec3<f32> = vec3<f32>(0.419, 0.697, 1.37);
const HAIR_PHEO: vec3<f32> = vec3<f32>(0.187, 0.4, 1.05);

// Width in pixels a strand is drawn at least (the material's `min_width`).
fn hair_min_px(mi: u32) -> f32 {
    let p = skin_params(mi);
    return select(1.0, p.d.w, p.h.w > 2.5);
}

// How far to widen a strand of half-width `r` at `p` across `side` to
// reach half `hw_px` pixels of `vp`, and the coverage left to fade to.
fn hair_widen(vp: mat4x4<f32>, p: vec3<f32>, side: vec3<f32>, r: f32, hw: f32, inv: vec2<f32>) -> vec2<f32> {
    let c = vp * vec4<f32>(p, 1.0);
    let e = vp * vec4<f32>(p + side * r, 1.0);
    let px = length((e.xy / e.w - c.xy / c.w) * 0.5 / max(inv, vec2<f32>(1e-6)));
    if (px >= hw || c.w <= 0.0) {
        return vec2<f32>(1.0, 1.0);
    }
    return vec2<f32>(hw / max(px, 1e-6), max(px / hw, 1e-3));
}

fn hair_side(t: vec3<f32>, to: vec3<f32>) -> vec3<f32> {
    var side = cross(t, to);
    if (dot(side, side) < 1e-16) {
        side = cross(t, select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(1.0, 0.0, 0.0), abs(t.y) > 0.9));
    }
    return normalize(side);
}

fn hair_vs(v: VsIn, model: mat4x4<f32>) -> VsOut {
    let m3 = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz);
    let scale = pow(max(abs(determinant(m3)), 1e-30), 1.0 / 3.0);
    let p = (model * vec4<f32>(v.position, 1.0)).xyz;
    let t = normalize(m3 * v.tangent.xyz);
    let side = hair_side(t, frame.cam_pos.xyz - p);
    let r = v.uv1.x * scale;
    let k = hair_widen(frame.view_proj, p, side, r, 0.5 * hair_min_px(u32(v.params.x + 0.5)), frame.water.xy);
    let s = sign(v.tangent.w);
    let wp = p + side * (r * k.x * s);
    var out: VsOut;
    out.clip = frame.view_proj * vec4<f32>(wp, 1.0);
    out.world_pos = wp;
    out.normal = m3 * v.normal / scale;
    out.uv = vec2<f32>(v.uv1.y / scale, v.uv.y);
    out.uv1 = vec2<f32>(k.y, v.uv.x);
    out.tangent = vec4<f32>(t, abs(v.tangent.w));
    out.tint = v.tint;
    out.params = vec4<f32>(v.params.xyz, v.params.w);
    out.clip0 = v.clip0;
    out.clip1 = v.clip1;
    return out;
}

// A strand in the shadow pass: a ribbon facing the light, at least about a
// shadow texel wide (clip position and coverage).
fn hair_shadow_vs(v: VsIn, model: mat4x4<f32>) -> vec4<f32> {
    let m3 = mat3x3<f32>(model[0].xyz, model[1].xyz, model[2].xyz);
    let scale = pow(max(abs(determinant(m3)), 1e-30), 1.0 / 3.0);
    let p = (model * vec4<f32>(v.position, 1.0)).xyz;
    let t = normalize(m3 * v.tangent.xyz);
    let sm = frame.shadow_mat;
    let side = hair_side(t, vec3<f32>(sm[0].z, sm[1].z, sm[2].z));
    let texel = 4.0 * frame.shadow.z / max(length(vec3<f32>(sm[0].x, sm[1].x, sm[2].x)), 1e-6);
    let r = v.uv1.x * scale;
    let k = select(texel * 0.5 / max(r, 1e-9), 1.0, r >= texel * 0.5);
    return vec4<f32>(p + side * (r * k * sign(v.tangent.w)), min(1.0 / k, 1.0));
}

fn hair_gauss(x: f32, b: f32) -> f32 {
    return exp(-0.5 * x * x / (b * b)) / (2.5066283 * b);
}

fn hair_rand(x: f32) -> f32 {
    return fract(sin(x * 91.3458 + 17.17) * 47453.5453);
}

// Absorption per fibre radius from melanin (0..1, perceptual: blond 0.2,
// brown 0.5, black 0.9) and the red (pheomelanin) share of it, which
// absorbs less per unit and so takes more of it to look as deep.
fn hair_absorb(melanin: f32, redness: f32) -> vec3<f32> {
    let c = 8.0 * melanin * melanin;
    return c * ((1.0 - redness) * HAIR_EU + 2.0 * redness * HAIR_PHEO);
}

struct HairFibre {
    t: vec3<f32>,
    absorb: vec3<f32>,
    dye: vec3<f32>,
    b: f32,     // longitudinal roughness (radians) of the primary highlight
    b2: f32,    // and of the secondary
    radial: f32,
    shift: f32, // cuticle tilt (radians)
    ior: f32,
    scatter: f32,
};

// Light scattered by one fibre from `l` toward `v`, per unit irradiance
// across the fibre: single scattering (three lobes) and its colour.
fn hair_single(f: HairFibre, l: vec3<f32>, v: vec3<f32>) -> vec3<f32> {
    let si = clamp(dot(l, f.t), -0.999, 0.999);
    let so = clamp(dot(v, f.t), -0.999, 0.999);
    let ti = asin(si);
    let to = asin(so);
    let th = 0.5 * (ti + to);
    let td = 0.5 * (to - ti);
    let cd = max(cos(td), 0.05);
    let lp = l - f.t * si;
    let vp = v - f.t * so;
    let cphi = dot(lp, vp) * inverseSqrt(max(dot(lp, lp) * dot(vp, vp), 1e-12));
    let phi = acos(clamp(cphi, -1.0, 1.0));
    let f0 = pow((f.ior - 1.0) / (f.ior + 1.0), 2.0);
    // R: off the cuticle, white, toward the root.
    let fr = f0 + (1.0 - f0) * pow(1.0 - sqrt(clamp(0.5 + 0.5 * dot(l, v), 0.0, 1.0)), 5.0);
    let r = hair_gauss(th - f.shift, f.b) * 0.25 * cos(0.5 * phi) * fr;
    // TT and TRT: refracted into the fibre, coloured on the way through.
    let st = sin(td) / f.ior;
    let ct = sqrt(max(1.0 - st * st, 0.05));
    let through = exp(-f.absorb * (2.0 / ct)) * f.dye;
    let fd = f0 + (1.0 - f0) * pow(1.0 - cd, 5.0);
    let enter = (1.0 - fd) * (1.0 - fd);
    let s = 0.15 + 0.5 * f.radial;
    let tt = hair_gauss(th + 0.5 * f.shift, 0.5 * f.b) * hair_gauss(PI - phi, s) * enter * through;
    let glint = 1.0 + 1.5 * exp(-pow((phi - 0.75) / 0.3, 2.0));
    let trt = hair_gauss(th + 1.5 * f.shift, f.b2) * (glint / (2.0 * PI)) * enter * fd * through * through * f.dye;
    return (vec3<f32>(r) + tt + trt) / (cd * cd);
}

// The colour light takes on scattering among many fibres.
fn hair_albedo(f: HairFibre) -> vec3<f32> {
    return sqrt(exp(-f.absorb * 2.0)) * f.dye;
}

// Light bounced back and forth among fibres deep inside the groom (the
// higher orders of the dual-scattering series, summed): a lot for blond,
// little for black, where each bounce loses most of the light.
fn hair_dual_albedo(albedo: vec3<f32>) -> vec3<f32> {
    let a2 = albedo * albedo;
    return a2 / max(vec3<f32>(1.0) - 0.7 * a2, vec3<f32>(0.3));
}

// Light reaching `world` from the shadow light through a groom of
// extinction `sigma` (per metre): the depth behind the first thing the
// shadow map saw there, in metres, attenuated through the hair (a deep
// shadow estimate from the ordinary map). Below zero when the shadow is a
// perspective one (no metric depth to read).
fn hair_deep(world: vec3<f32>, sigma: f32) -> f32 {
// #if cascades
    let count = u32(frame.shadow.x + 0.5);
    let tiled = count > 1u;
    let margin = select(0.0, 0.03, tiled);
    var k = 0u;
    loop {
        if (k + 1u >= count) {
            break;
        }
        let q = cascade_mat(k) * vec4<f32>(world, 1.0);
        let t = q.xy / q.w * vec2<f32>(0.5, -0.5) + 0.5;
        if (all(t >= vec2<f32>(margin)) && all(t <= vec2<f32>(1.0 - margin))) {
            break;
        }
        k = k + 1u;
    }
    let m = cascade_mat(k);
    let q = m * vec4<f32>(world, 1.0);
    let uv01 = q.xy / q.w * vec2<f32>(0.5, -0.5) + 0.5;
    let tile = select(vec2<f32>(0.0), vec2<f32>(f32(k % 2u), f32(k / 2u)) * 0.5, tiled);
    let uv = tile + uv01 * select(1.0, 0.5, tiled);
// #else
    let m = frame.shadow_mat;
    let q = m * vec4<f32>(world, 1.0);
    let uv01 = q.xy / q.w * vec2<f32>(0.5, -0.5) + 0.5;
    let uv = uv01;
// #endif
    if (abs(q.w - 1.0) > 1e-3) {
        return -1.0;
    }
    if (any(uv01 < vec2<f32>(0.0)) || any(uv01 > vec2<f32>(1.0))) {
        return 1.0;
    }
    let per_m = max(length(vec3<f32>(m[0].z, m[1].z, m[2].z)), 1e-6);
    let size = vec2<i32>(textureDimensions(shadow_map));
    let c = vec2<i32>(uv * vec2<f32>(size));
    var sum = 0.0;
    for (var y = -1; y <= 1; y = y + 1) {
        for (var x = -1; x <= 1; x = x + 1) {
            let o = textureLoad(shadow_map, clamp(c + vec2<i32>(x, y), vec2<i32>(0), size - 1), 0);
            let d = max(q.z - o - frame.shadow.w, 0.0) / per_m;
            sum = sum + exp(-sigma * d);
        }
    }
    return sum / 9.0;
}

// The lit colour (rgb) and coverage (a) of a hair fragment.
fn hair_shade(mi: u32, in: VsOut, front: bool, dp_dx: vec3<f32>, dp_dy: vec3<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>, ao: f32) -> vec4<f32> {
    let p = skin_params(mi);
    let x = skin_x(mi);
    let strand = in.tangent.w > 1.5;
    var t: vec3<f32>;
    var along: f32;
    var rnd: f32;
    var c0 = 1.0;
    var c1 = vec3<f32>(0.0);
    var cover = 1.0;
    var sigma = 0.0;
    if (strand) {
        t = normalize(in.tangent.xyz);
        along = in.uv.y;
        rnd = in.uv1.y;
        c0 = in.tangent.w - 2.0;
        c1 = in.normal;
        cover = in.uv1.x;
        sigma = in.uv.x;
    } else {
        // Cards: strands run along the UV `flow` axis.
        let ng0 = normalize(in.normal);
        let tb = skin_frame(select(-ng0, ng0, front), in.tangent, dp_dx, dp_dy, duv_dx, duv_dy);
        let flow_v = p.e.x > 0.5;
        t = select(tb[0], -tb[1], flow_v);
        along = select(in.uv.x, in.uv.y, flow_v);
        rnd = hair_rand(floor(select(in.uv.y, in.uv.x, flow_v) * 97.0));
        c0 = ao;
    }
    var melanin = mix(p.a.x, p.c.z, clamp(along, 0.0, 1.0));
    if (rnd >= 2.0) {
        melanin = clamp(rnd - 2.0 + (p.c.z - p.a.x) * along, 0.0, 1.0);
        rnd = fract(rnd * 7.31);
    }
    melanin = clamp(melanin * (1.0 + p.d.x * (2.0 * rnd - 1.0)), 0.0, 1.0);
    // `roughness_jitter`: each strand a little rougher or smoother, from
    // its own random number.
    let rj = 2.0 * hair_rand(rnd * 311.0 + 5.0) - 1.0;
    let rough = clamp(mix(p.a.z, p.c.w, clamp(along, 0.0, 1.0)) * (1.0 + x.i.x * rj), 0.02, 1.0);
    // `root_occlusion`: the scalp and the hair around it shade the roots,
    // fading out over `root_fade` of the length.
    let root = 1.0 - x.i.z * (1.0 - smoothstep(0.0, x.i.w, along));
    var f: HairFibre;
    f.t = t;
    f.absorb = hair_absorb(melanin, p.a.y);
    f.dye = p.b.rgb;
    f.b = rough * 0.45;
    f.b2 = max(p.a.w, rough) * 0.45;
    f.radial = p.b.w;
    f.shift = p.c.x;
    f.ior = p.c.y;
    f.scatter = p.d.y;
    let v = normalize(frame.cam_pos.xyz - in.world_pos);
    let albedo = hair_albedo(f);
    let dual = hair_dual_albedo(albedo) * x.i.y;
    let count = min(u32(frame.env.y + 0.5), MAX_LIGHTS);
    let shadow_light = u32(frame.shadow.y + 0.5);
    let receives = (u32(in.params.w + 0.5) & 2u) != 0u;
    var color = vec3<f32>(0.0);
    for (var i = 0u; i < count; i = i + 1u) {
        let li = frame.lights[i];
        let la = light_at(li, in.world_pos);
        if (la.w <= 0.0) {
            continue;
        }
        let l = la.xyz;
        var sh = 1.0;
        var trans = pow(clamp(c0 + dot(c1, l), 0.02, 1.0), p.d.z);
        /*#if shadow*/
        if (i == shadow_light && frame.shadow.x > 0.5 && receives) {
            let deep = select(-1.0, hair_deep(in.world_pos, sigma * p.d.z), strand);
            if (deep >= 0.0) {
                // The map sees the strands too: it gives this light's
                // shadow from the head and the groom's own depth at once.
                trans = max(deep, 0.02);
            } else {
                sh = shadow_factor(in.world_pos + l * select(0.0, 0.015, strand), l);
            }
        }
        /*#endif*/
        let rad = li.color.rgb * la.w * frame.env.w * sh;
        let cos_i = sqrt(max(1.0 - dot(l, t) * dot(l, t), 0.0));
        // Light scattered on through many fibres: softer, tinted by each
        // pass, and only as much as reaches this deep (a dual-scattering
        // estimate: the forward-scattered share of the groom's
        // transmittance, spread round the fibre).
        let multi = albedo * f.scatter * pow(trans, 0.6) * (0.3 + 0.7 * cos_i) / PI;
        // `multiple_scatter`: light that has bounced round the inside of a
        // dense volume, reaching even where little gets straight through.
        let deep = dual * (0.25 + 0.75 * sqrt(trans)) * (0.5 + 0.5 * cos_i) / PI;
        color = color + rad * (hair_single(f, l, v) * cos_i * trans * sqrt(root) + (multi + deep) * root);
    }
    // The studio: scattered light from all round, and the primary
    // highlight's reflection off a normal facing the viewer.
    let env_k = frame.env.x;
    let nf = normalize(v - t * dot(v, t) + vec3<f32>(0.0, 1e-5, 0.0));
    let occ = clamp(c0 + 0.25, 0.0, 1.0);
    let irr = env_radiance(nf, 1.0) * env_k * 0.6 + frame.ambient.rgb;
    color = color + irr * (albedo * (0.35 + 0.65 * f.scatter) + dual * 0.4) * occ * root;
    let f0 = pow((f.ior - 1.0) / (f.ior + 1.0), 2.0);
    let nv = clamp(dot(nf, v), 1e-4, 1.0);
    color = color + env_radiance(reflect(-v, nf), clamp(rough + 0.2, 0.0, 1.0)) * env_brdf(vec3<f32>(f0), rough, nv) * env_k * occ * 0.5;
    return vec4<f32>(color, cover);
}

/*#endif*/
