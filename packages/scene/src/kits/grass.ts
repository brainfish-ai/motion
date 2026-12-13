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
}

const DEFAULT_COLORS: Color[] = ["#5c6e2e", "#6f7e32", "#8a8a38", "#4a5c24"];

/** One instanced grass draw: tapered `blade` cards on a terrain, optional wind. */
export function grassMesh(o: GrassOptions): Mesh {
  const [lo, hi] = o.height ?? [0.35, 0.75];
  return {
    geometry: { blade: { width: o.width ?? 0.07, height: 1, segments: 4 } },
    material: "grass",
    cast_shadows: false,
    receive_shadows: true,
    wind: o.wind !== false,
    instances: {
      on_terrain: {
        terrain: o.terrain,
        count: o.count ?? 1800,
        scale: [lo, hi],
        squash: 0.25,
        tilt: 8,
        sink: 0.02,
        max_slope: o.maxSlope ?? 35,
        clump: o.clump ?? 0.45,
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

export function grassMaterial(color: Color = "#6a7a32"): Material {
  return { color, roughness: 0.85, double_sided: true, shading: "flat" };
}
