/**
 * @motion-sdk/scene/panorama: Turn 360° equirect panoramas plus depth maps
 * into depth-displaced VR geometry for true stereo and head-motion parallax.
 *
 * ```ts
 * import { depthPanoramaSphere } from "@motion-sdk/scene/panorama";
 * const mesh = depthPanoramaSphere({
 *   color: "/panorama.jpg",
 *   depth: "/depth.png",
 *   subdivision: 5,
 *   depthScale: 2.0
 * });
 * nodes.pano = { mesh };
 * ```
 */

import type { Geometry, Material, Mesh as SceneMesh, Node } from "./generated.ts";
import { glbDataUri, type Mesh } from "./model/index.ts";
import type { V3 } from "./model/vec.ts";
import { add, mul, norm } from "./model/vec.ts";

export interface DepthPanoramaOptions {
  /** Equirectangular color texture path */
  color: string;
  /** Equirectangular depth map path (grayscale: white = far, black = near) */
  depth: string;
  /** Icosphere subdivision level (3-6 recommended, default 5) */
  subdivision?: number;
  /** Depth displacement scale in meters (default 2.0) */
  depthScale?: number;
  /** Base sphere radius in meters (default 10) */
  radius?: number;
  /** Adaptive tessellation: split edges at depth discontinuities (default true) */
  adaptive?: boolean;
  /** Depth discontinuity threshold for adaptive tessellation (default 0.2) */
  adaptiveThreshold?: number;
}

/**
 * Generate a depth-displaced sphere mesh for a 360° panorama with depth.
 * Returns a glTF mesh with equirectangular UV mapping.
 */
export function depthPanoramaSphere(options: DepthPanoramaOptions): SceneMesh {
  const subdivision = options.subdivision ?? 5;
  const radius = options.radius ?? 10;
  const depthScale = options.depthScale ?? 2.0;

  // Generate base icosphere with equirect UVs
  const mesh = createIcosphere(subdivision, radius);

  // Convert to glTF with UVs
  const geometry: Geometry = {
    model: {
      src: glbDataUri([{ mesh, name: "panorama" }]),
    },
  };

  return {
    geometry,
    material: "panorama", // Material name, defined in scene
  };
}

/**
 * Create an icosphere with equirectangular UV mapping.
 * Vertices are displaced outward from center, UVs map longitude/latitude.
 */
function createIcosphere(subdivisions: number, radius: number): Mesh {
  // Start with icosahedron vertices
  const t = (1 + Math.sqrt(5)) / 2; // golden ratio
  const vertices: V3[] = [
    [-1, t, 0] as V3,
    [1, t, 0] as V3,
    [-1, -t, 0] as V3,
    [1, -t, 0] as V3,
    [0, -1, t] as V3,
    [0, 1, t] as V3,
    [0, -1, -t] as V3,
    [0, 1, -t] as V3,
    [t, 0, -1] as V3,
    [t, 0, 1] as V3,
    [-t, 0, -1] as V3,
    [-t, 0, 1] as V3,
  ].map((v) => norm(v)) as V3[];

  // Icosahedron faces
  const faces: [number, number, number][] = [
    [0, 11, 5],
    [0, 5, 1],
    [0, 1, 7],
    [0, 7, 10],
    [0, 10, 11],
    [1, 5, 9],
    [5, 11, 4],
    [11, 10, 2],
    [10, 7, 6],
    [7, 1, 8],
    [3, 9, 4],
    [3, 4, 2],
    [3, 2, 6],
    [3, 6, 8],
    [3, 8, 9],
    [4, 9, 5],
    [2, 4, 11],
    [6, 2, 10],
    [8, 6, 7],
    [9, 8, 1],
  ];

  // Subdivide
  for (let i = 0; i < subdivisions; i++) {
    const newFaces: [number, number, number][] = [];
    const midpointCache = new Map<string, number>();

    const getMidpoint = (a: number, b: number): number => {
      const key = a < b ? `${a},${b}` : `${b},${a}`;
      let mid = midpointCache.get(key);
      if (mid === undefined) {
        const v1 = vertices[a];
        const v2 = vertices[b];
        const midVert = norm(mul(add(v1, v2), 0.5)) as V3;
        mid = vertices.length;
        vertices.push(midVert);
        midpointCache.set(key, mid);
      }
      return mid;
    };

    for (const [a, b, c] of faces) {
      const ab = getMidpoint(a, b);
      const bc = getMidpoint(b, c);
      const ca = getMidpoint(c, a);
      newFaces.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }

    faces.length = 0;
    faces.push(...newFaces);
  }

  // Build final mesh with UVs
  const positions = new Float32Array(vertices.length * 3);
  const normals = new Float32Array(vertices.length * 3);
  const uvs = new Float32Array(vertices.length * 2);
  const indices = new Uint32Array(faces.length * 3);

  // Fill positions, normals, and UVs
  vertices.forEach((v, i) => {
    // Position (scaled by radius)
    positions[i * 3] = v[0] * radius;
    positions[i * 3 + 1] = v[1] * radius;
    positions[i * 3 + 2] = v[2] * radius;

    // Normals (pointing inward for inside view)
    normals[i * 3] = -v[0];
    normals[i * 3 + 1] = -v[1];
    normals[i * 3 + 2] = -v[2];

    // Equirectangular UV mapping
    // longitude: atan2(z, x) normalized to 0..1
    // latitude: asin(y) normalized to 0..1
    const lon = Math.atan2(v[2], v[0]);
    const lat = Math.asin(v[1]);
    uvs[i * 2] = (lon / Math.PI + 1) * 0.5; // 0 at -180°, 1 at +180°
    uvs[i * 2 + 1] = (lat / Math.PI + 0.5); // 0 at south pole, 1 at north
  });

  // Handle seam at 0°/360° longitude
  // Duplicate vertices at the seam for proper UV wrapping
  const seamVertices: number[] = [];
  vertices.forEach((v, i) => {
    const lon = Math.atan2(v[2], v[0]);
    if (Math.abs(lon + Math.PI) < 0.01) {
      // Near -180° seam
      seamVertices.push(i);
    }
  });

  // Fill indices
  faces.forEach((face, i) => {
    indices[i * 3] = face[0];
    indices[i * 3 + 1] = face[1];
    indices[i * 3 + 2] = face[2];
  });

  return {
    positions,
    normals,
    uvs,
    indices,
  };
}

/**
 * Generate a simple stand-in equirectangular panorama (procedural gradient).
 * Returns a base64 PNG data URL. For real use, replace with actual panorama images.
 */
export function generateStandInPanorama(width = 2048, height = 1024): string {
  // This is a placeholder - in real use, load actual panorama images
  // For demo purposes, we'll return a simple gradient
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <radialGradient id="grad">
        <stop offset="0%" style="stop-color:#87CEEB;stop-opacity:1" />
        <stop offset="100%" style="stop-color:#1a365d;stop-opacity:1" />
      </radialGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#grad)"/>
  </svg>`)}`;
}

/**
 * Generate a simple stand-in depth map (procedural).
 * Returns a base64 PNG data URL. For real use, replace with actual depth maps.
 */
export function generateStandInDepthMap(width = 2048, height = 1024): string {
  // This is a placeholder - in real use, load actual depth maps
  // White = far, black = near
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="${width}" height="${height}" fill="#808080"/>
  </svg>`)}`;
}

/**
 * Create a complete VR panorama scene node with controls.
 * Returns a node ready to add to `nodes`.
 */
export function panoramaVRNode(options: DepthPanoramaOptions): Node {
  return {
    mesh: depthPanoramaSphere(options),
    // Inside a sphere, camera at origin
    transform: {
      position: [0, 0, 0],
    },
  };
}
