// Skin (`materials.<id>.skin`), spliced into the surface variant of
// mesh.wgsl (`skin::source`): pre-integrated scattering (a diffusion
// profile integrated over curvature, in `skin_lut`), per-channel normals,
// light through thin flesh, tiling pores with their slope variance folded
// into the roughness, two specular lobes, wet lips with vertical creases and
// a rolled edge, enamel, and the mouth's occlusion; cavities, facial oil
// zones, red back scatter through thin flesh, and wet mucosa. Native only.

/*#if skin*/

struct SkinParams {
    a: vec4<f32>, // scatter, radius, translucency, thickness (mm)
    b: vec4<f32>, // light through flesh (rgb), pore strength
    c: vec4<f32>, // pore tiles per UV, oil, matte, gloss
    d: vec4<f32>, // lip roughness, wet, creases, edge
    e: vec4<f32>, // creases per UV, mouth line (radians), mouth depth, enamel
    f: vec4<f32>, // map slots: regions, shape, wrinkles, wrinkle mask
    g: vec4<f32>, // this frame: brow, squint, smile (times strength), open
    h: vec4<f32>, // oil lobe roughness (0 relative), oil mask drive, thin transmission, kind (0 skin, 1 eye, 2 tear, 3 hair)
};

struct Skins {
    s: array<SkinParams, MAX_MATERIALS>,
};

// The rest of a material's face parameters (`skin::SkinExtra`): the first
// table fills a uniform binding. All zero is off.
struct SkinExtra {
    i: vec4<f32>, // skin: cavity rim block, specular lost, ambient lost, shadow offset; eye: coat roughness, catchlight shape, light extent w, h; hair: roughness jitter, multiple scatter, root occlusion, root fade
    j: vec4<f32>, // skin: cavity map slot, zones map slot, cavity occlusion level, back scatter; eye: sclera scatter, radius, lash shade, lash width
    k: vec4<f32>, // skin: oil in the T-zone, nose tip, lower lids, teeth scatter; eye: sclera tint
    l: vec4<f32>, // skin: mucosa roughness (0 none), mouth aperture, edge translucency, warm occlusion
    m: vec4<f32>, // skin: micro strength, micro tiles per UV, crosshatch depth, crosshatch lines per UV
};

struct SkinExtras {
    s: array<SkinExtra, MAX_MATERIALS>,
};

@group(0) @binding(11) var<uniform> skins: Skins;
@group(0) @binding(12) var skin_lut: texture_2d<f32>;
@group(0) @binding(13) var skin_pores: texture_2d<f32>;
@group(0) @binding(14) var<uniform> skin_extra: SkinExtras;

struct Skin {
    on: bool,
    lips: f32,
    oil: f32,
    enamel: f32,
    wet: f32,
    thick: f32,
    lut_v: f32,
    scatter: f32,
    pore: f32,
    occ: f32,
    edge: vec2<f32>,
    slope_var: f32,
    open: f32,
    cav: f32,
    zone: f32,
    back: f32,
    mucosa: f32,
    thin: f32,
    ng: vec3<f32>,
    n: vec3<f32>,
};

// Mean free path of red, green and blue light in skin (mm).
const SKIN_MFP: vec3<f32> = vec3<f32>(3.67, 1.37, 0.68);
const SKIN_EDGE_STEP: f32 = 0.0012;

// Red travels furthest through thin flesh lit from behind (ears).
const SKIN_BACK_MFP: vec3<f32> = vec3<f32>(5.5, 1.6, 0.7);

fn skin_params(mi: u32) -> SkinParams {
    return skins.s[min(mi, MAX_MATERIALS - 1u)];
}

fn skin_x(mi: u32) -> SkinExtra {
    return skin_extra.s[min(mi, MAX_MATERIALS - 1u)];
}

// The material's row kind: 0 skin (or nothing), 1 eye, 2 tear film, 3 hair.
fn face_kind(mi: u32) -> u32 {
    return u32(skin_params(mi).h.w + 0.5);
}

// Maps and per-pixel inputs. Takes derivatives, so it runs in uniform
// control flow at the top of the fragment shader.
fn skin_in(mi: u32, uv: vec2<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>, inst: f32, world: vec3<f32>, normal: vec3<f32>) -> Skin {
    let p = skin_params(mi);
    let curv_est = length(fwidth(normal)) / max(length(fwidth(world)), 1e-7) * 0.001;
    var s: Skin;
    s.on = p.a.y > 0.0 && p.h.w < 0.5;
    s.occ = 1.0;
    s.lips = 0.0;
    s.oil = 0.5;
    s.enamel = 0.0;
    s.wet = 0.0;
    s.thick = p.a.w;
    s.scatter = p.a.x;
    s.pore = 1.0;
    s.edge = vec2<f32>(0.0);
    s.slope_var = 0.0;
    s.open = 0.0;
    s.cav = 0.0;
    s.zone = 1.0;
    s.back = 0.0;
    s.mucosa = 0.0;
    s.thin = 1.0;
    s.ng = normal;
    s.n = normal;
    var curv = curv_est;
    if (!s.on) {
        return s;
    }
    let x = skin_x(mi);
    if (x.j.x >= 0.0) {
        s.cav = data_texel(sample_map(x.j.x, uv, duv_dx, duv_dy, inst).rgb).r;
    }
    var thin_mask = 1.0;
    if (x.j.y >= 0.0) {
        let z = sample_map(x.j.y, uv, duv_dx, duv_dy, inst);
        s.zone = max(1.0 + dot(data_texel(z.rgb), x.k.xyz - vec3<f32>(1.0)), 0.0);
        thin_mask = z.a;
    }
    var depth = 0.0;
    if (p.f.x >= 0.0) {
        let r = sample_map(p.f.x, uv, duv_dx, duv_dy, inst);
        let rgb = data_texel(r.rgb);
        s.lips = rgb.r;
        s.oil = rgb.g;
        s.enamel = rgb.b;
        depth = r.a;
        if (p.d.w > 0.0) {
            let h = SKIN_EDGE_STEP;
            let du = vec2<f32>(h, 0.0);
            let dv = vec2<f32>(0.0, h);
            let x0 = data_texel(sample_map(p.f.x, uv - du, duv_dx, duv_dy, inst).rgb).r;
            let x1 = data_texel(sample_map(p.f.x, uv + du, duv_dx, duv_dy, inst).rgb).r;
            let y0 = data_texel(sample_map(p.f.x, uv - dv, duv_dx, duv_dy, inst).rgb).r;
            let y1 = data_texel(sample_map(p.f.x, uv + dv, duv_dx, duv_dy, inst).rgb).r;
            s.edge = vec2<f32>(x1 - x0, y1 - y0) / (2.0 * h);
        }
    }
    if (p.f.y >= 0.0) {
        let m = sample_map(p.f.y, uv, duv_dx, duv_dy, inst);
        let rgb = data_texel(m.rgb);
        s.thick = max(rgb.r * p.a.w, 0.2);
        if (rgb.g > 0.0) {
            curv = rgb.g * 0.1;
        }
        s.scatter = p.a.x * rgb.b;
        s.pore = m.a;
    }
    let inside = depth * (1.0 - s.enamel);
    s.wet = max(s.lips, smoothstep(0.0, 0.08, inside)) * p.d.y;
    s.mucosa = select(0.0, smoothstep(0.0, 0.08, inside) * (1.0 - s.lips), x.l.x > 0.0);
    s.back = x.j.w * thin_mask;
    s.thin = thin_mask;
    s.pore = s.pore * (1.0 - s.lips) * (1.0 - s.enamel) * (1.0 - smoothstep(0.0, 0.05, depth));
    let open = clamp(p.g.w, 0.0, 1.0);
    // Light gets in through the gap between the lips: everything inside
    // loses some when the mouth is nearly shut, and more the deeper it is.
    let slit = 1.0 - 0.45 * (1.0 - open) * smoothstep(0.0, 0.05, depth) * min(p.e.z, 1.0);
    s.occ = exp(-depth * p.e.z * 4.0 * (1.0 - 0.6 * open)) * slit;
    // `aperture`: the cavity behind a narrow gap goes darker still.
    s.occ = s.occ * (1.0 - x.l.y * 0.85 * smoothstep(0.0, 0.1, depth) * pow(1.0 - open, 1.5));
    s.open = open;
    s.lut_v = sqrt(clamp(curv * p.a.y, 0.0, 1.0));
    return s;
}

// The tangent frame normal maps use: +u, and -v (glTF's up).
fn skin_frame(ng: vec3<f32>, tangent: vec4<f32>, dp_dx: vec3<f32>, dp_dy: vec3<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>) -> mat2x3<f32> {
    var t = tangent.xyz;
    var b = cross(ng, t) * select(1.0, -1.0, tangent.w < 0.0);
    if (dot(t, t) < 1e-12) {
        let p2 = cross(dp_dy, ng);
        let p1 = cross(ng, dp_dx);
        t = -(p2 * duv_dx.x + p1 * duv_dy.x);
        b = p2 * duv_dx.y + p1 * duv_dy.y;
    }
    return mat2x3<f32>(normalize(t + ng * 1e-9), normalize(b + ng * 1e-9));
}

// Wrinkles, pores, lip creases and the lip edge over `n` (already facing
// the viewer). Slopes are dimensionless (rise over run in metres).
fn skin_detail(s0: Skin, mi: u32, n: vec3<f32>, normal: vec3<f32>, tangent: vec4<f32>, front: bool, dp_dx: vec3<f32>, dp_dy: vec3<f32>, uv: vec2<f32>, duv_dx: vec2<f32>, duv_dy: vec2<f32>, inst: f32) -> Skin {
    var s = s0;
    s.n = n;
    if (!s.on) {
        return s;
    }
    let p = skin_params(mi);
    let ng = normalize(normal);
    s.ng = select(-ng, ng, front);
    let tb = skin_frame(ng, tangent, dp_dx, dp_dy, duv_dx, duv_dy);
    // Metres per UV unit, for slopes given in UV space.
    let m_per_uv = max(length(dp_dx) + length(dp_dy), 1e-9) / max(length(duv_dx) + length(duv_dy), 1e-9);
    // Slope along +u and +v.
    var slope = vec2<f32>(0.0);
    var var_add = 0.0;
    var wrinkle_off = vec2<f32>(0.0);
    if (p.f.z >= 0.0) {
        var w = max(p.g.x, max(p.g.y, p.g.z));
        if (p.f.w >= 0.0) {
            let k = data_texel(sample_map(p.f.w, uv, duv_dx, duv_dy, inst).rgb);
            w = dot(k, p.g.xyz);
        }
        if (w > 0.0) {
            let tc = data_texel(sample_map(p.f.z, uv, duv_dx, duv_dy, inst).rgb) * 2.0 - 1.0;
            wrinkle_off = tc.xy / max(tc.z, 0.2) * min(w, 2.0);
        }
    }
    if (p.b.w > 0.0 && s.pore > 0.0) {
        let k = p.c.x;
        let t = textureSampleGrad(skin_pores, tex_samp, uv * k, duv_dx * k, duv_dy * k);
        let g = (t.rg * 2.0 - 1.0) * p.b.w * s.pore;
        slope = slope + g;
        let m2 = t.a * 2.0 * p.b.w * p.b.w * s.pore * s.pore;
        var_add = var_add + max(m2 - dot(g, g), 0.0);
    }
    let xm = skin_x(mi);
    if (xm.m.x > 0.0 && s.pore > 0.0) {
        // Filtered by the sharper axis of the pixel's footprint (at most
        // 3:1 against the other): a footprint stretched toward the
        // silhouette would otherwise blur the detail to a smooth patch.
        let lx = length(duv_dx);
        let ly = length(duv_dy);
        let fp = max(min(lx, ly), max(lx, ly) / 3.0);
        let gx = duv_dx * (fp / max(lx, 1e-12));
        let gy = duv_dy * (fp / max(ly, 1e-12));
        let k1 = xm.m.y;
        let t1 = textureSampleGrad(skin_pores, tex_samp, uv * k1, gx * k1, gy * k1);
        // The finer layer, turned 37 degrees and offset so the tiles never align.
        let k2 = k1 * 2.7;
        let rot = mat2x2<f32>(0.799, 0.602, -0.602, 0.799);
        let t2 = textureSampleGrad(skin_pores, tex_samp, rot * uv * k2 + vec2<f32>(0.37, 0.71), rot * gx * k2, rot * gy * k2);
        let amp = xm.m.x * s.pore;
        let g1 = (t1.rg * 2.0 - 1.0) * amp;
        let g2 = transpose(rot) * (t2.rg * 2.0 - 1.0) * amp * 0.6;
        slope = slope + g1 + g2;
        var_add = var_add + max(t1.a * 2.0 * amp * amp - dot(g1, g1), 0.0) + max(t2.a * 0.72 * amp * amp - dot(g2, g2), 0.0);
        if (xm.m.z > 0.0) {
            // Two families of shallow diagonal lines, gently wandering;
            // finer than about two pixels they fade into roughness.
            let f = xm.m.w;
            let d1 = vec2<f32>(0.7071, 0.7071);
            let d2 = vec2<f32>(0.7071, -0.7071);
            let a1 = dot(uv, d1) * f;
            let a2 = dot(uv, d2) * f;
            let w1 = a1 + 0.35 * sin(a2 * 0.083 + 1.7);
            let w2 = a2 + 0.35 * sin(a1 * 0.071 + 0.4);
            let keep = 1.0 - smoothstep(0.25, 0.5, fp * f);
            let ha = xm.m.z * 0.05 * s.pore;
            slope = slope + (d1 * cos(w1 * 6.2832) + d2 * cos(w2 * 6.2832) * 0.8) * ha * keep;
            var_add = var_add + (1.0 - keep) * ha * ha * 0.82;
        }
    }
    if (s.lips > 0.0 && p.d.z > 0.0) {
        let dir = vec2<f32>(cos(p.e.y), sin(p.e.y));
        let across = vec2<f32>(-dir.y, dir.x);
        let x = dot(uv, dir) * p.e.x;
        let y = dot(uv, across) * p.e.x;
        let w = x + 0.55 * sin(x * 0.31 + 1.3) + 0.35 * sin(y * 0.17 + x * 0.05);
        let dw = 1.0 + 0.17 * cos(x * 0.31 + 1.3) + 0.0175 * cos(y * 0.17 + x * 0.05);
        let f = fract(w) - 0.5;
        let prof = exp(-f * f / 0.018);
        let amp = (0.6 + 0.4 * sin(x * 0.23 + 2.0 * sin(x * 0.071))) * p.d.z * 6e-5 * s.lips * s.lips;
        // d(height)/d(x) in metres per metre along the mouth line.
        let dh = amp * prof * (2.0 * f / 0.018) * dw * p.e.x / m_per_uv;
        // Finer than about three pixels a crease: fade it into roughness.
        let fw = max(length(duv_dx), length(duv_dy)) * p.e.x;
        let keep = 1.0 - smoothstep(0.2, 0.45, fw);
        slope = slope + dir * dh * keep;
        let rms = amp * 2.0 * p.e.x / m_per_uv;
        var_add = var_add + (1.0 - keep) * rms * rms;
    }
    if (p.d.w > 0.0) {
        let m = s.lips;
        let rise = p.d.w * 4e-4 * (3.0 - 4.0 * m);
        slope = slope + s.edge * rise / m_per_uv;
    }
    // +u is t, +v is -b.
    let nf = select(-n, n, front);
    let off = tb[0] * (wrinkle_off.x - slope.x) + tb[1] * (wrinkle_off.y + slope.y);
    let nn = normalize(nf + off);
    s.slope_var = var_add;
    s.n = select(-nn, nn, front);
    return s;
}

// Cavities from the baked occlusion (`cavity.from_occlusion`): fully at
// or below the level, fading out by twice it.
fn skin_cavity(s0: Skin, mi: u32, ao: f32) -> Skin {
    var s = s0;
    if (!s.on) {
        return s;
    }
    let lvl = skin_x(mi).j.z;
    if (lvl > 0.0) {
        s.cav = max(s.cav, 1.0 - smoothstep(lvl, 2.0 * lvl, ao));
    }
    return s;
}

// Share of the highlights a cavity keeps.
fn skin_spec_keep(s: Skin, mi: u32) -> f32 {
    return 1.0 - s.cav * skin_x(mi).i.y;
}

// How much of light `l` reaches a cavity: only light from straight in
// front gets down a nostril, not a grazing rim light.
fn skin_block(s: Skin, mi: u32, l: vec3<f32>) -> f32 {
    if (!s.on || s.cav <= 0.0) {
        return 1.0;
    }
    return mix(1.0, smoothstep(0.15, 0.75, dot(s.ng, l)), s.cav * skin_x(mi).i.x);
}

// The normal the shadow lookup is offset along: the geometric one, and a
// shorter step, inside a cavity, so the lookup doesn't land out in the
// light past a nostril's edge.
fn skin_shadow_normal(s: Skin, mi: u32, n: vec3<f32>) -> vec3<f32> {
    if (!s.on || s.cav <= 0.0) {
        return n;
    }
    let k = s.cav;
    return normalize(mix(n, s.ng, k)) * mix(1.0, skin_x(mi).i.w, k);
}

// Share of the ambient light a cavity loses.
fn skin_ambient_loss(s: Skin, mi: u32) -> f32 {
    return s.cav * skin_x(mi).i.z;
}

// Roughness: oily against matte areas, the lips, enamel, wet tissue, and the
// slope variance of detail too fine to draw.
fn skin_rough(s: Skin, mi: u32, rough: f32) -> f32 {
    if (!s.on) {
        return rough;
    }
    let p = skin_params(mi);
    var r = rough * mix(p.c.z, p.c.y, s.oil);
    r = mix(r, p.d.x, max(s.lips, step(0.001, s.wet) * (1.0 - s.lips) * (1.0 - s.enamel)));
    let x = skin_x(mi);
    if (x.l.x > 0.0) {
        r = mix(r, x.l.x, s.mucosa * (1.0 - s.enamel));
    }
    r = mix(r, 0.28, s.enamel);
    let a = r * r;
    return sqrt(sqrt(a * a + s.slope_var));
}

fn skin_lut_at(nl: vec3<f32>, v: f32) -> vec3<f32> {
    let dims = vec2<f32>(textureDimensions(skin_lut));
    let y = clamp(v, 0.5 / dims.y, 1.0 - 0.5 / dims.y);
    let x = clamp(nl * 0.5 + 0.5, vec3<f32>(0.5 / dims.x), vec3<f32>(1.0 - 0.5 / dims.x));
    let r = textureSampleLevel(skin_lut, tex_samp, vec2<f32>(x.r, y), 0.0).r;
    let g = textureSampleLevel(skin_lut, tex_samp, vec2<f32>(x.g, y), 0.0).g;
    let b = textureSampleLevel(skin_lut, tex_samp, vec2<f32>(x.b, y), 0.0).b;
    // Stored as square roots, for precision near the terminator.
    return vec3<f32>(r * r, g * g, b * b);
}

// Diffuse light (as a multiplier of the albedo over pi) from direction `l`
// with this light's shadow factor `sh`.
fn skin_diffuse(s: Skin, mi: u32, n: vec3<f32>, l: vec3<f32>, sh: f32) -> vec3<f32> {
    let k = s.scatter;
    let nr = normalize(mix(n, s.ng, 0.75 * k));
    let ngr = normalize(mix(n, s.ng, 0.35 * k));
    let c = vec3<f32>(dot(nr, l), dot(ngr, l), dot(n, l));
    let lam = max(c, vec3<f32>(0.0));
    let d = mix(lam, skin_lut_at(c, s.lut_v), k);
    // Red light reaches further into the shadow's edge.
    let shc = mix(vec3<f32>(sh), pow(vec3<f32>(max(sh, 0.0)), vec3<f32>(0.5, 0.82, 0.95)), k);
    // Enamel wraps light around the tooth; `teeth_scatter` lets red reach
    // further, as through the dentin underneath.
    let tw = vec3<f32>(0.35) + skin_x(mi).k.w * vec3<f32>(0.45, 0.3, 0.18);
    let wrap = clamp((vec3<f32>(c.b) + tw) / (vec3<f32>(1.0) + tw), vec3<f32>(0.0), vec3<f32>(1.0));
    return mix(d * shc, wrap * wrap * sh, s.enamel);
}

// `back_scatter`: light from behind crossing thin flesh, red far more
// than blue, brightest looking toward the light. A multiplier of the
// albedo over pi.
fn skin_back(s: Skin, mi: u32, l: vec3<f32>, v: vec3<f32>, sh: f32) -> vec3<f32> {
    if (!s.on || s.back <= 0.0) {
        return vec3<f32>(0.0);
    }
    let p = skin_params(mi);
    let t = exp(-s.thick / (SKIN_BACK_MFP * max(p.a.y, 0.1)));
    let back = clamp((0.25 - dot(s.ng, l)) / 1.25, 0.0, 1.0);
    let fwd = pow(clamp(dot(v, -l), 0.0, 1.0), 3.0);
    return s.back * t * back * (0.5 + 1.5 * fwd) * mix(0.4, 1.0, sh) * mix(vec3<f32>(1.0), p.b.rgb, 0.5);
}

// `edge_translucency`: toward the silhouette of thin flesh (a finger's
// sides, the webbing), light that entered elsewhere comes back out,
// tinted by the flesh. Weakest from a light straight in front, which
// lights that side directly. A multiplier of the albedo over pi.
fn skin_edge(s: Skin, mi: u32, l: vec3<f32>, v: vec3<f32>, sh: f32) -> vec3<f32> {
    let e = skin_x(mi).l.z;
    if (!s.on || e <= 0.0) {
        return vec3<f32>(0.0);
    }
    let p = skin_params(mi);
    let rim = pow(1.0 - clamp(dot(s.ng, v), 0.0, 1.0), 2.0);
    let side = clamp((0.7 - dot(s.ng, l)) / 1.7, 0.0, 1.0);
    let t = exp(-s.thick / (SKIN_BACK_MFP * 3.0 * max(p.a.y, 0.1)));
    return e * s.thin * rim * side * t * mix(0.5, 1.0, sh) * mix(vec3<f32>(1.0), p.b.rgb, 0.6);
}

// `warm_occlusion`: what the baked occlusion leaves of the ambient light,
// per channel, as a multiplier of the plain (grey) occlusion `ao`.
fn skin_warm_ao(s: Skin, mi: u32, ao: f32) -> vec3<f32> {
    let w = skin_x(mi).l.w;
    if (!s.on || w <= 0.0) {
        return vec3<f32>(1.0);
    }
    let e = mix(vec3<f32>(1.0), vec3<f32>(0.55, 0.9, 1.2), w);
    return pow(vec3<f32>(clamp(ao, 1e-3, 1.0)), e - vec3<f32>(1.0));
}

// Light through thin flesh and enamel edges, lit from behind.
fn skin_through(s: Skin, mi: u32, l: vec3<f32>, v: vec3<f32>, albedo: vec3<f32>) -> vec3<f32> {
    let p = skin_params(mi);
    let back = clamp(0.3 - dot(s.ng, l), 0.0, 1.3) / 1.3;
    let view = 0.35 + 0.65 * pow(clamp(dot(v, -l), 0.0, 1.0), 2.0);
    let flesh = exp(-s.thick / (SKIN_MFP * p.a.y)) * p.b.rgb * p.a.z;
    // Behind the teeth is the mouth: light only comes through them from
    // there when it is open.
    let enamel = exp(-1.2 / vec3<f32>(2.6, 2.3, 1.9)) * vec3<f32>(1.0, 0.97, 0.9) * p.e.w * s.open * (1.0 + skin_x(mi).k.w);
    let t = mix(flesh * (1.0 - s.lips * 0.5), enamel, s.enamel);
    return t * back * view * mix(vec3<f32>(1.0), albedo, 0.6) / PI;
}

// Weight of the oil highlight: `gloss`, drawn toward the oily areas of the
// regions map by `gloss_mask` (its green is 0.5 where there is no map).
fn skin_oil_weight(s: Skin, p: SkinParams) -> f32 {
    return clamp(p.c.w * mix(1.0, clamp(s.oil * 2.0, 0.0, 1.0), p.h.y) * s.zone, 0.0, 1.0) * (1.0 - s.enamel);
}

// Two GGX lobes: the broad one and a sharper oil highlight (`gloss`), at
// `gloss_roughness` or else a third of the broad roughness.
fn skin_spec(s: Skin, mi: u32, nh: f32, nv: f32, nl: f32, a: f32) -> f32 {
    let broad = d_ggx(nh, a) * v_smith(nv, nl, a);
    if (!s.on) {
        return broad;
    }
    let p = skin_params(mi);
    let a2 = select(max(a * 0.3, 0.002), p.h.x * p.h.x, p.h.x > 0.0);
    return mix(broad, d_ggx(nh, a2) * v_smith(nv, nl, a2), skin_oil_weight(s, p)) * skin_spec_keep(s, mi);
}

fn skin_env(s: Skin, mi: u32, r: vec3<f32>, rough: f32) -> vec3<f32> {
    let broad = env_radiance(r, rough);
    if (!s.on) {
        return broad;
    }
    let p = skin_params(mi);
    let r2 = select(rough * 0.55, p.h.x, p.h.x > 0.0);
    return mix(broad, env_radiance(r, r2), skin_oil_weight(s, p)) * skin_spec_keep(s, mi);
}

// Thin flesh (`thin_transmission`): how much light gets straight through,
// tinted by the flesh it crossed. Full under 1.5 mm (an ear's rim, a
// nostril wing), gone past 6 mm.
fn skin_thin(s: Skin, p: SkinParams) -> vec3<f32> {
    let thin = 1.0 - smoothstep(1.5, 6.0, s.thick);
    return p.h.z * thin * exp(-s.thick / (SKIN_MFP * max(p.a.y, 0.1))) * mix(vec3<f32>(1.0), p.b.rgb, 0.5);
}

// Diffuse light through thin flesh from a light behind it (the far side
// of an ear or nostril glows), as a multiplier of the albedo over pi.
fn skin_thin_light(s: Skin, mi: u32, l: vec3<f32>, sh: f32) -> vec3<f32> {
    let p = skin_params(mi);
    if (!s.on || p.h.z <= 0.0) {
        return vec3<f32>(0.0);
    }
    let back = clamp((0.2 - dot(s.ng, l)) / 1.2, 0.0, 1.0);
    // Shadowed light still crosses the flesh nearest the lit side.
    return skin_thin(s, p) * back * mix(0.35, 1.0, sh);
}

// The studio behind thin flesh, seen through it.
fn skin_thin_env(s: Skin, mi: u32) -> vec3<f32> {
    let p = skin_params(mi);
    if (!s.on || p.h.z <= 0.0) {
        return vec3<f32>(0.0);
    }
    return skin_thin(s, p) * env_radiance(-s.ng, 1.0) * 0.6;
}

// A thin wet film over the lips and inside the mouth: water's Fresnel and
// a sharp lobe of its own.
const SKIN_WET_A: f32 = 0.012;

fn skin_wet(s: Skin, mi: u32, n: vec3<f32>, v: vec3<f32>, l: vec3<f32>) -> vec3<f32> {
    let nl = dot(n, l);
    if (s.wet <= 0.0 || nl <= 0.0) {
        return vec3<f32>(0.0);
    }
    let h = normalize(v + l);
    let cv = clamp(abs(dot(n, v)), 1e-4, 1.0);
    let fc = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
    return vec3<f32>(s.wet * fc * d_ggx(max(dot(n, h), 0.0), SKIN_WET_A) * v_smith(cv, nl, SKIN_WET_A) * nl) * skin_spec_keep(s, mi);
}

fn skin_wet_env(s: Skin, mi: u32, n: vec3<f32>, v: vec3<f32>) -> vec3<f32> {
    if (s.wet <= 0.0) {
        return vec3<f32>(0.0);
    }
    let cv = clamp(abs(dot(n, v)), 1e-4, 1.0);
    let fc = 0.02 + 0.98 * pow(1.0 - cv, 5.0);
    return env_radiance(reflect(-v, n), 0.11) * s.wet * fc * skin_spec_keep(s, mi);
}
/*#endif*/
