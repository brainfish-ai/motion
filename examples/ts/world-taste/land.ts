import type { Node } from "@motion-sdk/scene";

/**
 * Full world-taste valley proportions (LAKE radius 120, grass radius 85,
 * cameras out to ~520 m). Terrain spans the far ridges the director sees.
 */
export const VALLEY = {
  size: [1600, 2200] as [number, number],
  lake: { center: [30, 120] as [number, number], radius: 120, level: -1.2 },
  grass: { center: [10, 0] as [number, number], radius: 85 },
};

export const MEADOW = {
  size: [220, 220] as [number, number],
  lake: { center: [8, -12] as [number, number], radius: 38, level: -4.6 },
};

export function valleyGround(): Node {
  return {
    mesh: {
      geometry: {
        terrain: {
          size: VALLEY.size,
          resolution: 280,
          // Floor noise stays a few metres (cameras sit at FLOOR≈3.2 + eye).
          height: 3.2,
          scale: 48,
          octaves: 5,
          seed: 1,
          // Full-scale walls / wander (world-taste heightAt proportions).
          valley: { width: 140, walls: 95, rise: 280, wander: 70 },
          bowl: {
            center: VALLEY.lake.center,
            radius: VALLEY.lake.radius * 1.15,
            depth: 12,
            falloff: 48,
          },
        },
      },
      material: "soil",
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
