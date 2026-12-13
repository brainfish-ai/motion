import type { Color, Geometry, Instances, Material, Node, Vec2 } from "../generated.ts";

export type TreeKind = "conifer" | "broadleaf";
export type TreeSpecies = "pine" | "spruce" | "birch" | "oak";

export interface TreeLook {
  kind: TreeKind;
  /** Height range in metres before per-copy scale. */
  height: [number, number];
  /** Crown height as a fraction of the tree. */
  crown: number;
  radius: number;
  leaf: Color;
  bark: Color;
}

/** Species sizes and colours from world-taste (MIT), drawn with cones and spheres. */
export const TREE_SPECIES: Record<TreeSpecies, TreeLook> = {
  pine: { kind: "conifer", height: [14, 22], crown: 0.72, radius: 0.2, leaf: "#3a4a26", bark: "#5a4636" },
  spruce: { kind: "conifer", height: [10, 18], crown: 0.86, radius: 0.24, leaf: "#26361f", bark: "#4a3a2e" },
  birch: { kind: "broadleaf", height: [9, 14], crown: 0.6, radius: 0.2, leaf: "#7f8a3a", bark: "#cfc8b8" },
  oak: { kind: "broadleaf", height: [10, 15], crown: 0.65, radius: 0.32, leaf: "#4e5e2a", bark: "#5b4d3f" },
};

export interface TreeStandOptions {
  terrain: string;
  species: TreeSpecies;
  count?: number;
  maxSlope?: number;
  minY?: number;
  maxY?: number;
  area?: Vec2;
  clump?: number;
  exclude?: { center: Vec2; radius: number }[];
  seed?: number;
  wind?: boolean;
}

function mean(a: [number, number]): number {
  return (a[0] + a[1]) * 0.5;
}

function scatter(o: TreeStandOptions, extra: { sink?: number } = {}): Instances {
  return {
    on_terrain: {
      terrain: o.terrain,
      count: o.count ?? 40,
      scale: [0.85, 1.15],
      tilt: 0,
      align: false,
      max_slope: o.maxSlope ?? 38,
      clump: o.clump ?? 0.7,
      sink: extra.sink ?? 0,
      ...(o.minY !== undefined ? { min_y: o.minY } : {}),
      ...(o.maxY !== undefined ? { max_y: o.maxY } : {}),
      ...(o.area ? { area: o.area } : {}),
      ...(o.exclude?.length ? { exclude: o.exclude } : {}),
      ...(o.seed !== undefined ? { seed: o.seed } : {}),
    },
  };
}

/**
 * Trunk + crown as two `on_terrain` draws that share a seed, so they sit on
 * the same spots. Conifers are stacked cones; broadleaves a cone trunk and a
 * sphere crown. Origins are centred, so `sink` lifts them to stand on the ground.
 */
export function treeStand(id: string, o: TreeStandOptions): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const look = TREE_SPECIES[o.species];
  const h = mean(look.height);
  const trunkH = h * (1 - look.crown * 0.55);
  const crownH = h * look.crown;
  const bark = `${id}_bark`;
  const leaf = `${id}_leaf`;
  const trunkGeom: Geometry = { cone: { radius: look.radius, height: trunkH, segments: 6 } };
  const crownGeom: Geometry =
    look.kind === "conifer"
      ? { cone: { radius: h * 0.18, height: crownH, segments: 7 } }
      : { sphere: { radius: h * 0.22, segments: 12 } };
  const seed = o.seed ?? (o.species === "pine" ? 11 : o.species === "spruce" ? 13 : o.species === "birch" ? 17 : 19);
  return {
    materials: {
      [bark]: { preset: "gravel", color: look.bark, roughness: 0.95 },
      [leaf]: { color: look.leaf, roughness: 0.88, shading: "flat", double_sided: true },
    },
    nodes: {
      [`${id}_trunk`]: {
        parent: o.terrain,
        mesh: {
          geometry: trunkGeom,
          material: bark,
          instances: scatter({ ...o, seed }, { sink: -trunkH * 0.45 }),
        },
      },
      [`${id}_crown`]: {
        parent: o.terrain,
        mesh: {
          geometry: crownGeom,
          material: leaf,
          cast_shadows: true,
          ...(o.wind ? { wind: true } : {}),
          instances: scatter({ ...o, seed }, { sink: -h * (look.kind === "conifer" ? 0.52 : 0.62) }),
        },
      },
    },
  };
}
