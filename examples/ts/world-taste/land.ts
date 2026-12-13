import type { Node } from "@motion-sdk/scene";

/**
 * Valley proportions scaled from the world-taste template (~0.55×): lake
 * radius 120 → 66, walls and wander kept so the hero still looks up a long
 * valley into the sun.
 */
export const VALLEY = {
  size: [720, 980] as [number, number],
  lake: { center: [20, 80] as [number, number], radius: 66, level: -1.8 },
  grass: { center: [8, 0] as [number, number], radius: 95 },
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
          resolution: 220,
          height: 3.2,
          scale: 36,
          octaves: 5,
          seed: 1,
          valley: { width: 78, walls: 52, rise: 160, wander: 36 },
          bowl: {
            center: VALLEY.lake.center,
            radius: VALLEY.lake.radius * 1.05,
            depth: 10,
            falloff: 28,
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
