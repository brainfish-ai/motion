/**
 * world-taste valley shaders ported via `@motion-sdk/shader` and `custom_shader` WGSL hooks.
 * Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak):
 * - SunlitGroundMaterial (multi-scale procedural turf/bracken/scrub/rock/wet + low-sun lift)
 * - BladeMaterial (grass palette, root AO, unflipped upward normals, rolling gusts, backlit TX/rim)
 * - ThinMaterial (leaf-card atlas mip-alpha + unflipped crown volume normals + backlit TX + sway)
 * - water.js (organic 2-layer ripples, depth-based deep/shallow bed, bank fade, dual-lobe glitter)
 */
import {
  add,
  compileMaterial,
  dot,
  float,
  max,
  mul,
  normal,
  normalize,
  pow,
  smoothstep,
  sunColor,
  sunDir,
  swizzle,
  viewDir,
} from "../../../packages/shader/src/index.ts";
import type { Color, Material, PostFx } from "@motion-sdk/scene";
import { SUN_AZIMUTH_RAD } from "./core.ts";

const SUN_FX = Math.sin(SUN_AZIMUTH_RAD).toFixed(4);
const SUN_FZ = Math.cos(SUN_AZIMUTH_RAD).toFixed(4);

/** Inline smooth 2D hash value noise snippet binding `outVar` from `coordExpr`. */
function vnoise2(outVar: string, coordExpr: string, tag: string): string {
  return [
    `let _p${tag} = ${coordExpr};`,
    `let _i${tag} = floor(_p${tag});`,
    `let _f${tag} = fract(_p${tag});`,
    `let _u${tag} = _f${tag} * _f${tag} * (3.0 - 2.0 * _f${tag});`,
    `let _h00${tag} = fract(sin(dot(_i${tag}, vec2<f32>(127.1, 311.7))) * 43758.5453);`,
    `let _h10${tag} = fract(sin(dot(_i${tag} + vec2<f32>(1.0, 0.0), vec2<f32>(127.1, 311.7))) * 43758.5453);`,
    `let _h01${tag} = fract(sin(dot(_i${tag} + vec2<f32>(0.0, 1.0), vec2<f32>(127.1, 311.7))) * 43758.5453);`,
    `let _h11${tag} = fract(sin(dot(_i${tag} + vec2<f32>(1.0, 1.0), vec2<f32>(127.1, 311.7))) * 43758.5453);`,
    `let ${outVar} = mix(mix(_h00${tag}, _h10${tag}, _u${tag}.x), mix(_h01${tag}, _h11${tag}, _u${tag}.x), _u${tag}.y);`,
  ].join("\n");
}

/**
 * Multi-scale world-space ground shader matching world-taste terrain.js + SunlitGroundMaterial.
 */
export function terrainCustomMaterial(): Material {
  return {
    color: "#ffffff",
    map: { texture: "terrain_albedo" },
    roughness: 0.96,
    metalness: 0.0,
    specular: 0.07,
    custom_shader: {
      color: [
        "let pxz = in.world_pos.xz;",
        "let sl = 1.0 - clamp(in.normal.y, 0.0, 1.0);",
        "let above = in.world_pos.y + 1.2;",
        "let wet = smoothstep(1.4, 0.15, above);",
        "let shore = smoothstep(3.2, 0.6, above);",
        "let rock = smoothstep(0.18, 0.34, sl);",
        "let soil = clamp(smoothstep(0.1, 0.2, sl) * (1.0 - rock) * 0.6 + shore * 0.8, 0.0, 1.0);",
        "let grass = clamp(1.0 - rock - soil, 0.0, 1.0);",
        vnoise2("n8", "pxz * 0.125", "a"),
        vnoise2("n32", "pxz * 0.03125", "b"),
        vnoise2("tA", "vec2<f32>(pxz.x + pxz.y * 2.0, pxz.x * 2.0 - pxz.y) * 0.004", "c"),
        vnoise2("tB", "vec2<f32>(pxz.x * 3.0 - pxz.y, pxz.x + pxz.y * 3.0) * 0.007", "d"),
        vnoise2("bed", "vec2<f32>((pxz.x + pxz.y) * 0.009, in.world_pos.y * 0.025)", "e"),
        "base = base * (1.0 + (n32 - 0.5) * 0.24) * (1.0 + (tB - 0.5) * 0.28);",
        "let tuft = (n8 - 0.5) * 0.65;",
        "base = base * (1.0 + tuft * grass);",
        "let straw = tB * 0.62 + tA * 0.38;",
        "base = mix(base, base * vec3<f32>(1.34, 1.16, 0.68), smoothstep(0.50, 0.72, straw) * grass * 0.55);",
        "base = mix(base, base * vec3<f32>(0.74, 0.90, 0.62), smoothstep(0.53, 0.72, tA) * grass * 0.45);",
        "let steep = smoothstep(0.03, 0.16, sl) * min(grass + soil, 1.0);",
        "base = mix(base, vec3<f32>(0.17, 0.082, 0.021) * (n8 + 0.5), smoothstep(0.54, 0.70, tB * 0.55 + n32 * 0.45) * steep * 0.55);",
        "base = mix(base, vec3<f32>(0.036, 0.047, 0.013) * (n8 * 1.2 + 0.4), smoothstep(0.56, 0.72, n32 * 0.5 + tA * 0.5) * steep * 0.65);",
        "base = mix(base, vec3<f32>(0.20, 0.18, 0.15) * (n8 + 0.4), smoothstep(0.64, 0.78, tA * 0.6 + tB * 0.4) * steep * 0.65);",
        // Subtle organic geological variation on steep rock faces.
        "base = mix(base, base * (bed * 0.16 + 0.92), rock);",
        "base = mix(base, vec3<f32>(0.21, 0.20, 0.17), smoothstep(0.64, 0.86, n8) * rock * 0.4);",
        "let cam_d = length(frame.cam_pos.xyz - in.world_pos);",
        "let under = grass * smoothstep(75.0, 24.0, cam_d);",
        "base = base * mix(vec3<f32>(1.0), vec3<f32>(0.6, 0.62, 0.5), under);",
        "base = base * (1.0 - wet * 0.35);",
      ].join("\n"),
      normal: [
        "let gxz = in.world_pos.xz;",
        "let gd = length(frame.cam_pos.xyz - in.world_pos);",
        "let near_k = smoothstep(320.0, 30.0, gd);",
        "let sl_n = 1.0 - clamp(in.normal.y, 0.0, 1.0);",
        "let rock_n = smoothstep(0.18, 0.34, sl_n);",
        "let grass_n = clamp(1.0 - rock_n - smoothstep(3.2, 0.6, in.world_pos.y + 1.2) * 0.8, 0.0, 1.0);",
        vnoise2("rn0", "gxz * 0.16", "na"),
        vnoise2("rn1", "gxz * 0.16 + vec2<f32>(0.35, 0.0)", "nb"),
        vnoise2("rn2", "gxz * 0.16 + vec2<f32>(0.0, 0.35)", "nc"),
        "let bx = (rn1 - rn0) * 0.55 * near_k;",
        "let bz = (rn2 - rn0) * 0.55 * near_k;",
        `n = normalize(n + vec3<f32>(bx, 0.0, bz) * (0.55 + rock_n * 1.3) + vec3<f32>(${SUN_FX}, 0.0, ${SUN_FZ}) * (grass_n * 0.33));`,
      ].join("\n"),
      transmission: [
        "let sl_t = 1.0 - clamp(in.normal.y, 0.0, 1.0);",
        "let rock_t = smoothstep(0.18, 0.34, sl_t);",
        "let wet_t = smoothstep(1.4, 0.15, in.world_pos.y + 1.2);",
        "let grass_t = clamp(1.0 - rock_t - smoothstep(3.2, 0.6, in.world_pos.y + 1.2) * 0.8, 0.0, 1.0);",
        "sg_t = -mix(0.13, 0.40, grass_t) * (1.0 - rock_t) * (1.0 - wet_t * 0.6);",
      ].join("\n"),
      emissive: "emissive = base * vec3<f32>(0.36, 0.22, 0.09);",
    },
  };
}

/**
 * Backlit grass matching world-taste BladeMaterial:
 * - Unflipped upward-biased normals (`n = normalize(in.normal)`) so back faces
 *   shade as a continuous sunlit meadow instead of dark flipped strips!
 * - Coherent world-direction rolling wind gusts + gentle flutter (`displace`)
 * - Exact GRASS_PALETTE root->mid/dry->tip gradient + root AO
 * - Luminous shadowed golden backlit transmission & sunward rim (`sg_t > 0`)
 */
export function grassCustomMaterial(): Material {
  return {
    color: "#ffffff",
    roughness: 0.96,
    metalness: 0.0,
    specular: 0.0,
    double_sided: true,
    custom_shader: {
      displace: [
        "let gh = v.uv.y;",
        "let gcur = gh * gh;",
        "let gt = cs_time();",
        "let gw = v.m3.xz;",
        "let gust = clamp(0.38 + 0.34 * sin(gw.x * 0.055 - gt * 0.85 + sin(gw.y * 0.048 - gt * 0.55)) + 0.20 * sin(gw.x * 0.17 + gw.y * 0.13 - gt * 1.55), 0.0, 1.0);",
        "let swell = sin(dot(gw, vec2<f32>(0.86, 0.51)) * 0.42 - gt * 2.5 + gw.x * 0.7) * 0.09;",
        "let flt = sin(gt * 3.4 + gw.x * 2.9 + gw.y * 2.3) * 0.035;",
        "let bend = (gust * 0.26 + swell + flt) * gcur;",
        "let ax = normalize(v.m0.xz + vec2<f32>(1e-5, 0.0));",
        "let az = normalize(v.m2.xz + vec2<f32>(1e-5, 0.0));",
        "let wd = vec2<f32>(0.86, 0.51);",
        "disp = vec3<f32>(dot(wd, ax) * bend, -bend * bend * 0.22, dot(wd, az) * bend);",
      ].join("\n"),
      // Keep upward-biased blade normal on both front and back faces (no backface flip).
      normal: "n = normalize(in.normal);",
      color: [
        "let gh = cs_uv(in.uv).y;",
        "let root_c = vec3<f32>(0.025, 0.040, 0.007);",
        // in.tint carries per-blade mid->dry linear colour (around #6f7d34..#a48f52).
        "let mid_c = in.tint.rgb;",
        "let tip_c = vec3<f32>(0.539, 0.456, 0.144);",
        "var gc = mix(root_c, mid_c, smoothstep(0.0, 0.55, gh));",
        "gc = mix(gc, tip_c, smoothstep(0.6, 1.0, gh) * 0.55);",
        "let gao = mix(0.42, 1.0, smoothstep(0.0, 0.7, gh));",
        "base = gc * gao;",
      ].join("\n"),
      transmission: [
        "let gh_t = cs_uv(in.uv).y;",
        "let ginto = pow(clamp(dot(normalize(in.world_pos - cs_cam()), cs_sun()), 0.0, 1.0), 4.0);",
        "sg_t = pow(gh_t, 2.0) * 0.45 + pow(gh_t, 2.4) * 0.55 * ginto;",
      ].join("\n"),
      emissive:
        "let gh_e = cs_uv(in.uv).y; emissive = base * vec3<f32>(0.55, 0.52, 0.38) * (0.20 + 0.80 * gh_e) * 0.62;",
    },
  };
}

/**
 * Leaf-card crown material matching world-taste trees.js ThinMaterial:
 * - Unflipped spherical volume normal (`n = normalize(in.normal)`) so back-facing cards
 *   NEVER flip inward or self-shadow!
 * - Real procedural conifer/broadleaf PNG atlas (`map`) + `alpha_cutoff: 0.45`
 * - Exact `shade = tex.r * 1.1 + 0.25` floor + mip-compensated alpha + backlit TX + sway
 */
export function leafCardCustomMaterial(kind: "conifer" | "broadleaf", color: Color): Material {
  const tex = kind === "conifer" ? "leaf_conifer" : "leaf_broadleaf";
  return {
    color,
    map: { texture: tex },
    roughness: 0.84,
    metalness: 0.0,
    specular: 0.12,
    double_sided: true,
    alpha_cutoff: 0.45,
    custom_shader: {
      displace: [
        "let ty = max(local_pos.y, 0.0);",
        "let ph = v.m3.x * 0.37 + v.m3.z * 0.53;",
        "let dx = (sin(cs_time() * 0.9 + ph) + 0.25 * sin(cs_time() * 2.3 + ph * 3.0 + local_pos.x * 9.0)) * ty * ty * 0.011;",
        "disp = vec3<f32>(dx * 0.86, 0.0, dx * 0.51);",
      ].join("\n"),
      // Preserve outward spherical crown normal on both front and back faces!
      normal: "n = normalize(in.normal);",
      alpha: [
        "let tl = max(length(duv_dx * 256.0), length(duv_dy * 256.0));",
        "let mip = max(log2(max(tl, 1e-4)), 0.0);",
        "opacity = clamp(opacity * (1.0 + mip * 0.28), 0.0, 1.0);",
      ].join("\n"),
      // Match trees.js shade = tex.r * 1.1 + 0.25 with rich olive core & sunlit top.
      color: [
        "let ny = smoothstep(-0.5, 0.7, n.y);",
        "let shade_c = base * 1.05 + in.tint.rgb * 0.16;",
        "base = shade_c * mix(0.48, 1.08, ny);",
      ].join("\n"),
      transmission:
        "let linto = pow(clamp(dot(normalize(in.world_pos - cs_cam()), cs_sun()), 0.0, 1.0), 3.0); sg_t = 0.78 * (linto * 1.15 + 0.22);",
    },
  };
}

/** Far solid low-poly crown material matching world-taste solid() LOD. */
export function leafSolidCustomMaterial(color: Color): Material {
  return {
    color,
    roughness: 0.84,
    metalness: 0.0,
    specular: 0.12,
    double_sided: false,
    custom_shader: {
      displace: [
        "let ty = max(local_pos.y, 0.0);",
        "let ph = v.m3.x * 0.37 + v.m3.z * 0.53;",
        "let dx = sin(cs_time() * 0.9 + ph) * ty * ty * 0.010;",
        "disp = vec3<f32>(dx * 0.86, 0.0, dx * 0.51);",
      ].join("\n"),
      color: "base = base * mix(0.55, 1.18, smoothstep(-0.4, 0.7, n.y));",
      transmission:
        "let linto = pow(clamp(dot(normalize(in.world_pos - cs_cam()), cs_sun()), 0.0, 1.0), 3.0); sg_t = 1.15 * (linto * 1.15 + 0.22);",
    },
  };
}

/** Bark material matching world-taste trees.js barkMaterial (root darkening + streaks). */
export function barkCustomMaterial(color: Color): Material {
  return {
    color,
    roughness: 0.95,
    metalness: 0.0,
    specular: 0.05,
    custom_shader: {
      color:
        "let bu = cs_uv(in.uv); base = base * mix(0.55, 1.0, smoothstep(0.0, 0.4, bu.y)) * (0.94 + 0.12 * sin(bu.x * 43.0 + sin(bu.y * 17.0) * 2.0));",
    },
  };
}

/**
 * Water matching world-taste water.js:
 * - Organic 2-layer scrolling value-noise ripple normals (eliminates periodic wave stripes!)
 * - Planar mirror with soft vertical ripple streaks & sky reflection
 * - Depth-based deep (#1b2a2a) to shallow bed (#5a5440) body via `in.uv.x * 10`
 * - Smooth shoreline bank fade `smoothstep(0, 0.45, depth)`
 * - Dual-lobe sun glitter (`pow(N·H, 900)*60 + pow(N·H, 120)*1.2`) via `@motion-sdk/shader`
 */
export function waterCustomMaterial(): Material {
  const V = viewDir();
  const N = normal();
  const L = sunDir();
  const H = normalize(add(V, L));
  const nh = max(dot(N, H), float(0));
  const glitter = add(mul(pow(nh, float(900)), float(60)), mul(pow(nh, float(120)), float(1.2)));
  const sunVis = smoothstep(-0.02, 0.04, swizzle(L, "y"));
  const compiled = compileMaterial({
    emissive: mul(sunColor(), mul(mul(glitter, sunVis), float(7.5))),
  });
  return {
    color: "#1b2a2a",
    roughness: 0.04,
    metalness: 0.0,
    // Keep water.waves tiny because custom_shader.normal supplies organic 2-layer noise ripples.
    water: { waves: 0.01, scale: 14, speed: 0.35, reflect: 1 },
    custom_shader: {
      normal: [
        "let wt = cs_time();",
        "let wxz = in.world_pos.xz;",
        "let wa = wxz * 0.42 + vec2<f32>(wt * 0.14, wt * 0.09);",
        "let wb = vec2<f32>(wxz.x * 0.7 - wxz.y * 0.7, wxz.x * 0.7 + wxz.y * 0.7) * 0.19 - vec2<f32>(wt * 0.08, -wt * 0.11);",
        vnoise2("ra0", "wa", "wa0"),
        vnoise2("rax", "wa + vec2<f32>(0.25, 0.0)", "wax"),
        vnoise2("raz", "wa + vec2<f32>(0.0, 0.25)", "waz"),
        vnoise2("rb0", "wb", "wb0"),
        vnoise2("rbx", "wb + vec2<f32>(0.25, 0.0)", "wbx"),
        vnoise2("rbz", "wb + vec2<f32>(0.0, 0.25)", "wbz"),
        "let sx = ((rax - ra0) * 0.6 + (rbx - rb0)) * 0.11;",
        "let sz = ((raz - ra0) * 0.6 + (rbz - rb0)) * 0.11;",
        "n = normalize(vec3<f32>(sx, 1.0, sz));",
      ].join("\n"),
      color: [
        "let wd = max(in.uv.x * 10.0, 0.0);",
        "let sh = exp(-0.9 * wd);",
        "let deep_c = vec3<f32>(0.011, 0.023, 0.023) * vec3<f32>(0.38, 0.42, 0.54);",
        "let bed_c = vec3<f32>(0.102, 0.089, 0.051) * vec3<f32>(0.52, 0.38, 0.25);",
        "base = mix(deep_c, bed_c, sh);",
      ].join("\n"),
      alpha: "opacity = smoothstep(0.0, 0.45, in.uv.x * 10.0);",
      emissive: compiled.custom_shader.emissive,
    },
  };
}

/** Gentle alpha-preserving warm finish via `post.passes` (matches world.GRADE gain [1.02, 1.0, 0.97]). */
export function valleyPostPasses(): NonNullable<PostFx["passes"]> {
  return [
    {
      name: "valley-warm-finish",
      order: 10,
      wgsl: "color = color * vec3<f32>(1.01, 1.0, 0.985);",
    },
  ];
}
