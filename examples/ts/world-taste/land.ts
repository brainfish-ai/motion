import type { Node } from "@motion-sdk/scene";

/**
 * Full world-taste valley proportions (LAKE radius 120, grass radius 85,
 * cameras out to ~520 m, walls ~240 m). Terrain spans the far ridges.
 */
export const VALLEY = {
  size: [4200, 5200] as [number, number],
  lake: { center: [30, 120] as [number, number], radius: 120, level: -1.2 },
  grass: { center: [10, 0] as [number, number], radius: 85 },
};

export const MEADOW = {
  size: [220, 220] as [number, number],
  lake: { center: [8, -12] as [number, number], radius: 38, level: -4.6 },
};

/** Approximate Motion terrain height under (x,z) for camera seating. */
export function valleyHeightAt(x: number, z: number): number {
  const height = 6;
  const scale = 170;
  const walls = 240;
  const width = 90;
  const rise = 420;
  const wander = 110;
  // Cheap stand-in for fbm wander along Z (seed 1); good enough to seat eyes.
  const wave = (width + rise) * 4;
  const mid = Math.sin(z / wave + 0.37) * wander * 0.55;
  const across = Math.abs(x - mid);
  const t = Math.min(1, Math.max(0, (across - width) / Math.max(rise, 1e-3)));
  const wall = t * t * (3 - 2 * t) * walls;
  const n = Math.sin(x / scale) * Math.cos(z / scale) * 0.35 + 0.15;
  let h = n * height + wall;
  const lake = VALLEY.lake;
  const d = Math.hypot(x - lake.center[0], z - lake.center[1]);
  // Soft bowl near the lake.
  if (d < lake.radius * 1.25 + 60) {
    const u = Math.min(1, Math.max(0, 1 - (d - lake.radius * 1.25) / 60));
    const b = u * u * (3 - 2 * u);
    h -= b * 12;
  }
  return h;
}

export function valleyGround(): Node {
  return {
    mesh: {
      geometry: {
        terrain: {
          size: VALLEY.size,
          resolution: 256,
          // Floor noise a few metres; walls carry the mountain scale.
          height: 6,
          scale: 170,
          octaves: 5,
          seed: 1,
          // world-taste heightAt: width≈90, walls≈240, rise≈420, wander≈110.
          valley: { width: 90, walls: 240, rise: 420, wander: 110 },
          bowl: {
            center: VALLEY.lake.center,
            radius: VALLEY.lake.radius * 1.25,
            depth: 12,
            falloff: 60,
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
