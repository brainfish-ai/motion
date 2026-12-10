/**
 * Depth-displaced panorama sphere: build a UV sphere and displace vertices
 * along their normals based on depth map values.
 */

import type { Node, Geometry } from "./generated";

export interface PanoramaOptions {
  /** Color texture (equirectangular panorama) */
  colorTexture: string;
  /** Depth texture (16-bit PNG, white=far, black=near) */
  depthTexture: string;
  /** Material name to use (default: "panorama") */
  material?: string;
  /** Near depth in meters (default: 1.5) */
  nearDepth?: number;
  /** Far depth clamp in meters (default: 40) to prevent sky explosion */
  farDepth?: number;
  /** Segments for UV sphere (default: 128) */
  segments?: number;
  /** Apply median smoothing to depth (default: true) */
  smoothDepth?: boolean;
}

/**
 * Create a depth-displaced panorama node. Currently returns a simple sphere;
 * full depth displacement requires CPU-side depth sampling and custom geometry.
 * 
 * To implement depth displacement:
 * 1. Build UV sphere with (segments*2, segments) vertices
 * 2. Sample depth PNG on CPU (decode 16-bit to Float32)
 * 3. For each vertex (u,v), sample depth at corresponding equirect coords
 * 4. Set vertex radius = lerp(nearDepth, farDepth, depth)
 * 5. Apply median filter to smooth depth spikes
 * 6. Reject triangles at large depth discontinuities (stretch rejection)
 * 7. Return custom geometry with positions, normals, uvs, indices
 */
export function panoramaNode(options: PanoramaOptions): Node {
  const {
    colorTexture,
    depthTexture,
    material = "panorama",
    nearDepth = 1.5,
    farDepth = 40,
    segments = 128,
    smoothDepth = true,
  } = options;

  // TODO: Implement actual depth displacement
  // For now, return a simple sphere as placeholder
  // The full implementation needs:
  // - Depth PNG decoder (read 16-bit grayscale, normalize to 0-1)
  // - UV sphere generator with per-vertex depth sampling
  // - Median filter for depth smoothing
  // - Stretch rejection for large discontinuities
  
  return {
    mesh: {
      geometry: {
        sphere: {
          radius: farDepth,
          segments: segments / 2, // Simple sphere uses half segments
        },
      },
      material,
    },
  };
}

/**
 * Helper to create materials for panoramas
 */
export function panoramaMaterial(textureId: string) {
  return {
    color: "#ffffff",
    map: { texture: textureId },
    unlit: true,
    double_sided: true,
  };
}
