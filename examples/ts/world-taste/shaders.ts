/**
 * world-taste grass + water ports via `@motion-sdk/shader` → `custom_shader`.
 * Colour / transmission / tip emissive / wind displace and dual-lobe glitter
 * mirror BladeMaterial + water.js TSL; lighting, shadows, fog and tonemap
 * stay in the engine.
 */
import {
  add,
  compileMaterial,
  float,
  mix,
  mul,
  position,
  sin,
  swizzle,
  time,
  uv,
  vec3,
} from "../../../packages/shader/src/index.ts";
import type { Material } from "@motion-sdk/scene";

/** Backlit grass: tip colour mix, transmission, tip emissive, wind displace. */
export function grassCustomMaterial(color = "#7a8a38"): Material {
  const h = swizzle(uv(), "y");
  const gust = add(
    mul(time(), float(1.15)),
    add(mul(swizzle(position(), "x"), float(0.17)), mul(swizzle(position(), "z"), float(0.13))),
  );
  const compiled = compileMaterial({
    color: mix(
      vec3(0.17, 0.22, 0.08),
      mix(vec3(0.44, 0.49, 0.2), vec3(0.76, 0.7, 0.41), float(0.55)),
      h,
    ),
    emissive: mul(vec3(0.55, 0.58, 0.4), add(mul(h, float(0.2)), float(0.04))),
    displace: mul(vec3(1, 0, 0.45), mul(float(0.04), mul(mul(h, h), add(float(0.55), mul(float(0.45), sin(gust)))))),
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

/**
 * Deep body + bank fade via custom_shader; dual-lobe sun glitter stays in
 * outdoor water lighting (same math as world-taste water.js) so it shares
 * the specular path with reflections.
 */
export function waterCustomMaterial(): Material {
  return {
    color: "#1b2a2a",
    roughness: 0.05,
    water: { waves: 0.09, scale: 9, speed: 0.55, reflect: 1 },
    custom_shader: {
      color: "base=mix(vec3<f32>(0.106,0.165,0.165),vec3<f32>(0.353,0.329,0.251),0.08)",
    },
  };
}
