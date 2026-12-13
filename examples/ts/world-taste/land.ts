import type { Node } from "@motion-sdk/scene";

export const VALLEY = {
  size: [320, 420] as [number, number],
  lake: { center: [18, 72] as [number, number], radius: 40, level: -4.2 },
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
          resolution: 160,
          height: 2.4,
          scale: 28,
          octaves: 5,
          seed: 1,
          valley: { width: 52, walls: 18, rise: 90, wander: 22 },
          bowl: {
            center: VALLEY.lake.center,
            radius: VALLEY.lake.radius * 0.78,
            depth: 6.5,
            falloff: 18,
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
