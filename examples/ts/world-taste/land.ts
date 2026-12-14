/**
 * Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx) —
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak).
 */
import type { Node } from "@motion-sdk/scene";
import { glbDataUri, toGlb, type Mesh } from "@motion-sdk/scene/model";
import { clamp, GRASS_PATCH, heightAt, LAKE, normalAt } from "./core.ts";

/**
 * Full world-taste valley proportions (9000 m warped terrain, LAKE radius 120,
 * grass radius 85, cameras out to ~520 m, alpine walls + ridged peaks).
 */
export const VALLEY = {
  size: [9000, 9000] as [number, number],
  lake: { center: LAKE.center, radius: LAKE.radius, level: LAKE.level },
  grass: { center: GRASS_PATCH.center, radius: GRASS_PATCH.radius },
  detail: 0.08,
};

export const MEADOW = {
  size: [220, 220] as [number, number],
  lake: { center: [8, -12] as [number, number], radius: 38, level: -4.6 },
};

/** Exact world-taste valley heightAt(x, z). */
export function valleyHeightAt(x: number, z: number): number {
  return heightAt(x, z);
}

/**
 * Build the exact world-taste warped 9000x9000m terrain mesh as a binary glTF
 * (quantize: false so analytical mountain normals stay exact).
 * Dense near `GRASS_PATCH.center` (~2.4m spacing), reaching ±4500m peaks.
 */
export function valleyGround(segments = 224): Node {
  const n = segments + 1;
  const half = VALLEY.size[0] / 2;
  const A = VALLEY.detail;
  const [cx, cz] = VALLEY.grass.center;
  const warp = (u: number) => half * (A * u + (1 - A) * u * u * u);

  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const v = j / segments;
    const z = cz + warp(v * 2 - 1);
    for (let i = 0; i < n; i++) {
      const u = i / segments;
      const x = cx + warp(u * 2 - 1);
      const idx = j * n + i;
      const p3 = idx * 3;
      const p2 = idx * 2;
      positions[p3] = x;
      positions[p3 + 1] = heightAt(x, z);
      positions[p3 + 2] = z;
      const nor = normalAt(x, z);
      normals[p3] = nor[0];
      normals[p3 + 1] = nor[1];
      normals[p3 + 2] = nor[2];
      uvs[p2] = u;
      uvs[p2 + 1] = v;
    }
  }
  const indices = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  const mesh: Mesh = { positions, normals, uvs, indices };
  const src = glbDataUri(toGlb([{ name: "valley_terrain", mesh }], { quantize: false }));
  return {
    mesh: {
      geometry: { model: { src } },
      material: "soil",
      // Ground receives tree shadows; distant closing peaks must not cast a 4 km
      // shadow across the entire valley floor (world-taste limits shadow margin to 750 m).
      cast_shadows: false,
      receive_shadows: true,
    },
  };
}

/**
 * Depth-encoded 440x440m lake mesh (world-taste WATER.bounds).
 * Local y = 0 so node transform.position.y = level sets the planar mirror plane
 * at exact `LAKE.level`. `uv.x` encodes `(level - heightAt) / 10` for exact
 * shallow/deep body colour and `smoothstep(0, 0.35, depth)` bank fade.
 */
export function valleyLake(segments = 96): Node {
  const n = segments + 1;
  const half = 220;
  const [cx, cz] = LAKE.center;
  const positions = new Float32Array(n * n * 3);
  const normals = new Float32Array(n * n * 3);
  const uvs = new Float32Array(n * n * 2);
  for (let j = 0; j < n; j++) {
    const v = j / segments;
    const lz = (v * 2 - 1) * half;
    const wz = cz + lz;
    for (let i = 0; i < n; i++) {
      const u = i / segments;
      const lx = (u * 2 - 1) * half;
      const wx = cx + lx;
      const idx = j * n + i;
      const p3 = idx * 3;
      const p2 = idx * 2;
      positions[p3] = lx;
      positions[p3 + 1] = 0;
      positions[p3 + 2] = lz;
      normals[p3] = 0;
      normals[p3 + 1] = 1;
      normals[p3 + 2] = 0;
      const depth = LAKE.level - heightAt(wx, wz);
      uvs[p2] = clamp(depth / 10, -0.5, 1.5);
      uvs[p2 + 1] = v;
    }
  }
  const indices = new Uint32Array(segments * segments * 6);
  let k = 0;
  for (let j = 0; j < segments; j++) {
    for (let i = 0; i < segments; i++) {
      const a = j * n + i;
      const b = a + 1;
      const c = a + n;
      const d = c + 1;
      indices[k++] = a;
      indices[k++] = c;
      indices[k++] = b;
      indices[k++] = b;
      indices[k++] = c;
      indices[k++] = d;
    }
  }
  const mesh: Mesh = { positions, normals, uvs, indices };
  const src = glbDataUri(toGlb([{ name: "valley_water", mesh }], { quantize: false }));
  return {
    transform: { position: [cx, LAKE.level, cz] },
    mesh: {
      geometry: { model: { src } },
      material: "water",
      cast_shadows: false,
      receive_shadows: false,
    },
  };
}

export function meadowGround(): Node {
  return {
    mesh: {
      geometry: {
        terrain: {
          size: MEADOW.size,
          resolution: 140,
          height: 4.5,
          scale: 22,
          octaves: 5,
          seed: 4,
          bowl: {
            center: MEADOW.lake.center,
            radius: MEADOW.lake.radius * 0.7,
            depth: 7.5,
            falloff: 16,
          },
        },
      },
      material: "soil",
    },
  };
}

export function lake(level: number, size: [number, number], center: [number, number] = [0, 0]): Node {
  return {
    transform: { position: [center[0], level, center[1]], rotation: [-90, 0, 0] },
    mesh: {
      geometry: { plane: { size } },
      material: "water",
      cast_shadows: false,
    },
  };
}
