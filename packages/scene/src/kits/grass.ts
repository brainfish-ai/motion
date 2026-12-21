import type { Color, Material, Mesh, Node, Vec2 } from "../generated.ts";

export interface GrassOptions {
  /** Id of the terrain node to scatter on. */
  terrain: string;
  count?: number;
  /** Blade height range in metres. */
  height?: [number, number];
  /** Blade width in metres. */
  width?: number;
  colors?: Color[];
  maxSlope?: number;
  minY?: number;
  maxY?: number;
  area?: Vec2;
  clump?: number;
  exclude?: { center: Vec2; radius: number }[];
  seed?: number;
  /** Bend in `environment.wind` (default true). */
  wind?: boolean;
  /** Blade geometry segments (default 4, matching world-taste). */
  segments?: number;
}

/** Grass colours from root to tip, then dry tones. Defaults from world-taste GRASS_PALETTE. */
export const GRASS_COLORS: Color[] = ["#2c3814", "#6f7d34", "#c2b46a", "#a48f52", "#5c6e2e"];

const DEFAULT_COLORS = GRASS_COLORS;

/** One instanced grass draw: tapered `blade` cards on a terrain, optional wind. */
export function grassMesh(o: GrassOptions): Mesh {
  const [lo, hi] = o.height ?? [0.3, 0.7];
  return {
    geometry: { blade: { width: o.width ?? 0.035, height: 1, segments: o.segments ?? 4 } },
    material: "grass",
    cast_shadows: false,
    receive_shadows: true,
    wind: o.wind !== false,
    instances: {
      on_terrain: {
        terrain: o.terrain,
        count: o.count ?? 4000,
        scale: [lo, hi],
        squash: 0.2,
        tilt: 10,
        sink: 0.04,
        max_slope: o.maxSlope ?? 32,
        clump: o.clump ?? 0.35,
        colors: o.colors ?? DEFAULT_COLORS,
        ...(o.minY !== undefined ? { min_y: o.minY } : {}),
        ...(o.maxY !== undefined ? { max_y: o.maxY } : {}),
        ...(o.area ? { area: o.area } : {}),
        ...(o.exclude?.length ? { exclude: o.exclude } : {}),
        ...(o.seed !== undefined ? { seed: o.seed } : {}),
      },
    },
  };
}

export function grassNodes(id: string, o: GrassOptions): Record<string, Node> {
  return { [id]: { parent: o.terrain, mesh: grassMesh(o) } };
}

/**
 * Dense meadow: several concentric rings with density falloff (world-taste
 * tile falloff), each as its own instanced draw so near blades stay thick.
 */
export function grassField(
  id: string,
  o: GrassOptions & { rings?: number; falloff?: number },
): Record<string, Node> {
  const rings = Math.max(1, o.rings ?? 3);
  const total = o.count ?? 12000;
  const [aw, ad] = o.area ?? [170, 170];
  const nodes: Record<string, Node> = {};
  let remaining = total;
  for (let i = 0; i < rings; i++) {
    const t = i / rings;
    const next = (i + 1) / rings;
    // Inner rings keep more blades (1 / (1+(d/18)^2)-style weight).
    const weight = Math.max(0.08, 1 / (1 + (t * 2.4) ** 2));
    const nextWeight = i === rings - 1 ? 0 : Math.max(0.08, 1 / (1 + (next * 2.4) ** 2));
    const share = i === rings - 1 ? remaining : Math.round(total * (weight - nextWeight) * (o.falloff ?? 1.15));
    const count = Math.max(80, Math.min(remaining, share));
    remaining -= count;
    const scale = 0.55 + next * 0.9;
    nodes[`${id}_${i}`] = {
      parent: o.terrain,
      mesh: grassMesh({
        ...o,
        count,
        area: [aw * scale, ad * scale],
        seed: (o.seed ?? 21) + i * 17,
        height: o.height ?? [0.3 + t * 0.08, 0.65 + t * 0.12],
        width: (o.width ?? 0.035) * (1 + t * 0.35),
      }),
    };
  }
  return nodes;
}

export function grassMaterial(color: Color = "#6f7d34"): Material {
  // `transmission` enables outdoor thin/rim backlighting on matte blades.
  return { color, roughness: 0.88, double_sided: true, shading: "flat", transmission: 0.88 };
}
