/**
 * world-taste grass + water + leaf ports via `@motion-sdk/shader` → `custom_shader`.
 * Colour / transmission / tip emissive / soft leaf alpha / dual-lobe glitter
 * mirror BladeMaterial + water.js + leafTexture TSL; lighting, shadows, fog and
 * tonemap stay in the engine.
 */
import {
  add,
  compileMaterial,
  dot,
  float,
  max,
  mix,
  mul,
  normalize,
  pow,
  smoothstep,
  sunColor,
  sunDir,
  swizzle,
  uv,
  vec3,
  viewDir,
  normal,
  type ShaderNode,
} from "../../../packages/shader/src/index.ts";
import type { Material, PostFx } from "@motion-sdk/scene";

/**
 * Backlit grass: tip colour mix + tip emissive via hooks.
 * Wind displace stays on outdoor `mesh.wind` (same tip bend as BladeMaterial TSL)
 * so we do not double-apply a UV displace on top of `wind_pos`.
 */
export function grassCustomMaterial(color: `#${string}` = "#7a8a38"): Material {
  const h = swizzle(uv(), "y");
  const compiled = compileMaterial({
    color: mix(
      vec3(0.17, 0.22, 0.08),
      mix(vec3(0.44, 0.49, 0.2), vec3(0.76, 0.7, 0.41), float(0.55)),
      h,
    ),
    emissive: mul(vec3(0.55, 0.58, 0.4), add(mul(h, float(0.2)), float(0.04))),
  });
  return {
    color,
    roughness: 0.88,
    double_sided: true,
    shading: "flat",
    // Thin lighting reads material.transmission (outdoor); TSL TX maps here.
    transmission: 0.88,
    custom_shader: compiled.custom_shader,
  };
}

/** Soft elliptical leaf-card alpha with a little hash break-up (leafTexture stand-in). */
function softLeafAlpha(): ShaderNode {
  return {
    type: "f32",
    emit: () =>
      `smoothstep(0.08,0.5,1.0-length((cs_uv(in.uv)-vec2<f32>(0.5))*vec2<f32>(1.05,1.4))*2.0)*mix(0.7,1.0,fract(sin(dot(cs_uv(in.uv),vec2<f32>(127.1,311.7)))*43758.5453))`,
  };
}

/**
 * Soft leaf-card crown: elliptical UV alpha (world-taste leafTexture coverage)
 * plus tip colour / transmission so near cards read as foliage, not shards.
 */
export function leafCustomMaterial(color: `#${string}`): Material {
  const h = swizzle(uv(), "y");
  const compiled = compileMaterial({
    alpha: softLeafAlpha(),
    transmission: mix(float(0.55), float(0.86), smoothstep(0.15, 0.9, h)),
  });
  return {
    color,
    roughness: 0.82,
    shading: "flat",
    double_sided: true,
    transmission: 0.78,
    alpha_cutoff: 0.14,
    custom_shader: {
      ...compiled.custom_shader,
      // Multiply species tint so cards keep their colour while tips lift.
      color:
        "base=base*mix(vec3<f32>(0.72,0.76,0.55),vec3<f32>(1.1,1.04,0.9),smoothstep(0.12,0.88,cs_uv(in.uv).y))",
    },
  };
}

/**
 * Deep body + bank fade colour, dual-lobe sun glitter via emissive node graph
 * (world-taste water.js: pow(N·H,900)*60 + pow(N·H,120)*1.2).
 */
export function waterCustomMaterial(): Material {
  const V = viewDir();
  const N = normal();
  const L = sunDir();
  const H = normalize(add(V, L));
  const nh = max(dot(N, H), float(0));
  const glitter = add(mul(pow(nh, float(900)), float(60)), mul(pow(nh, float(120)), float(1.2)));
  const sunVis = smoothstep(-0.02, 0.04, swizzle(L, "y"));
  // Compensate mesh.wgsl EMISSIVE_SCALE (0.22) so the lobe matches water.js addAssign.
  const compiled = compileMaterial({
    color: mix(vec3(0.106, 0.165, 0.165), vec3(0.353, 0.329, 0.251), float(0.08)),
    emissive: mul(sunColor(), mul(mul(glitter, sunVis), float(4.5))),
  });
  return {
    color: "#1b2a2a",
    roughness: 0.05,
    water: { waves: 0.09, scale: 9, speed: 0.55, reflect: 1 },
    custom_shader: compiled.custom_shader,
  };
}

/** Warm aerial lift as a live `post.passes` body (HDR → bloom → passes → composite). */
export function valleyPostPasses(): NonNullable<PostFx["passes"]> {
  // Tint the sampled HDR (`color` is already loaded in custom_post.wgsl).
  return [
    {
      name: "valley-warm-haze",
      order: 10,
      wgsl: "color=mix(color,vec3<f32>(1.04,0.98,0.9),0.12)",
    },
  ];
}
