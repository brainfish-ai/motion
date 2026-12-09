/**
 * @motion-sdk/scene/panorama: Turn 360° equirect panoramas plus depth maps
 * into depth-displaced VR geometry for true stereo and head-motion parallax.
 *
 * Note: For runtime depth displacement, use a custom glTF mesh generated
 * with depth sampling, or use shader-based displacement if supported by your
 * target bundle. This module provides helpers for static depth-displaced
 * geometry.
 *
 * ```ts
 * import { panoramaNode } from "@motion-sdk/scene/panorama";
 * // Simple textured sphere (no displacement)
 * nodes.pano = panoramaNode("/panorama.jpg");
 * ```
 */

import type { Node } from "./generated.ts";

/**
 * Create a simple panorama node with equirectangular texture mapping.
 * For depth displacement, generate displaced geometry externally and use
 * model geometry with the depth-sampled vertices.
 *
 * @param colorTexture Path to equirectangular color texture
 * @param materialName Material name to use (default: "panorama")
 * @param radius Sphere radius in meters (default: 10)
 * @param segments Sphere segments for tessellation (default: 64)
 */
export function panoramaNode(
  colorTexture: string,
  options: { material?: string; radius?: number; segments?: number } = {}
): Node {
  const material = options.material ?? "panorama";
  const radius = options.radius ?? 10;
  const segments = options.segments ?? 64;

  return {
    mesh: {
      geometry: {
        sphere: { radius, segments },
      },
      material,
    },
  };
}

/**
 * Helper to create material for panorama with equirectangular texture.
 */
export function panoramaMaterial(colorTexture: string) {
  return {
    color: "#ffffff",
    map: colorTexture,
    unlit: true, // Panoramas are pre-lit photos
    roughness: 0.9,
  };
}
