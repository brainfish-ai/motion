import type { Color, Geometry, Instances, Material, Node, Vec2 } from "../generated.ts";

export type TreeKind = "conifer" | "broadleaf";
export type TreeSpecies = "pine" | "spruce" | "birch" | "oak";
/** `simple` = trunk + one crown (lean). `layered` = multi-skirt / multi-ball crowns closer to world-taste solid LODs. */
export type TreeDetail = "simple" | "layered";

export interface TreeLook {
  kind: TreeKind;
  /** Height range in metres before per-copy scale. */
  height: [number, number];
  /** Crown height as a fraction of the tree. */
  crown: number;
  radius: number;
  leaf: Color;
  /** Drier / sun-bleached leaf tint mixed into layered crowns. */
  leafDry: Color;
  bark: Color;
}

/** Species sizes and colours from world-taste (MIT), drawn with cones and spheres. */
export const TREE_SPECIES: Record<TreeSpecies, TreeLook> = {
  pine: {
    kind: "conifer",
    height: [14, 22],
    crown: 0.72,
    radius: 0.2,
    leaf: "#3a4a26",
    leafDry: "#5d5a2c",
    bark: "#5a4636",
  },
  spruce: {
    kind: "conifer",
    height: [10, 18],
    crown: 0.86,
    radius: 0.24,
    leaf: "#26361f",
    leafDry: "#3a4628",
    bark: "#4a3a2e",
  },
  birch: {
    kind: "broadleaf",
    height: [9, 14],
    crown: 0.6,
    radius: 0.13,
    leaf: "#7f8a3a",
    leafDry: "#b59a48",
    bark: "#cfc8b8",
  },
  oak: {
    kind: "broadleaf",
    height: [10, 15],
    crown: 0.65,
    radius: 0.32,
    leaf: "#4e5e2a",
    leafDry: "#7a7334",
    bark: "#5b4d3f",
  },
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
  /** Crown complexity. Default `layered` (multi-part). Pass `simple` for a single cone/sphere. */
  detail?: TreeDetail;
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

function leafMat(color: Color): Material {
  return { color, roughness: 0.82, shading: "flat", double_sided: true };
}

/**
 * Trunk + crown as `on_terrain` draws that share a seed, so they sit on the
 * same spots. `layered` conifers get three ragged cone skirts (world-taste
 * solid LOD); broadleaves get a trunk plus three offset canopy balls.
 */
export function treeStand(
  id: string,
  o: TreeStandOptions,
): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const look = TREE_SPECIES[o.species];
  const detail: TreeDetail = o.detail ?? "layered";
  const h = mean(look.height);
  const trunkH = h * (1 - look.crown * 0.55);
  const crownH = h * look.crown;
  const bark = `${id}_bark`;
  const leaf = `${id}_leaf`;
  const leafDry = `${id}_leaf_dry`;
  const seed = o.seed ?? (o.species === "pine" ? 11 : o.species === "spruce" ? 13 : o.species === "birch" ? 17 : 19);
  const materials: Record<string, Material> = {
    [bark]: { preset: "gravel", color: look.bark, roughness: 0.95 },
    [leaf]: leafMat(look.leaf),
    [leafDry]: leafMat(look.leafDry),
  };
  const nodes: Record<string, Node> = {
    [`${id}_trunk`]: {
      parent: o.terrain,
      mesh: {
        geometry: { cone: { radius: look.radius, height: trunkH, segments: 7 } },
        material: bark,
        instances: scatter({ ...o, seed }, { sink: -trunkH * 0.45 }),
      },
    },
  };

  if (detail === "simple") {
    const crownGeom: Geometry =
      look.kind === "conifer"
        ? { cone: { radius: h * 0.18, height: crownH, segments: 8 } }
        : { sphere: { radius: h * 0.22, segments: 12 } };
    nodes[`${id}_crown`] = {
      parent: o.terrain,
      mesh: {
        geometry: crownGeom,
        material: leaf,
        cast_shadows: true,
        ...(o.wind ? { wind: true } : {}),
        instances: scatter({ ...o, seed }, { sink: -h * (look.kind === "conifer" ? 0.52 : 0.62) }),
      },
    };
    return { nodes, materials };
  }

  if (look.kind === "conifer") {
    // Three overlapping cone skirts, widest at the base — reads as a pine/spruce
    // silhouette instead of a single lollipop cone.
    const skirts: { r: number; hh: number; sinkFrac: number; mat: string; segs: number }[] = [
      { r: h * 0.22, hh: crownH * 0.55, sinkFrac: 0.42, mat: leaf, segs: 9 },
      { r: h * 0.16, hh: crownH * 0.48, sinkFrac: 0.58, mat: leafDry, segs: 8 },
      { r: h * 0.1, hh: crownH * 0.42, sinkFrac: 0.72, mat: leaf, segs: 7 },
    ];
    skirts.forEach((s, i) => {
      nodes[`${id}_skirt_${i}`] = {
        parent: o.terrain,
        mesh: {
          geometry: { cone: { radius: s.r, height: s.hh, segments: s.segs } },
          material: s.mat,
          cast_shadows: i === 0,
          ...(o.wind ? { wind: true } : {}),
          instances: scatter({ ...o, seed }, { sink: -h * s.sinkFrac }),
        },
      };
    });
  } else {
    // Lumpy broadleaf canopy: three overlapping balls at staggered heights.
    const balls: { r: number; sinkFrac: number; mat: string; segs: number }[] = [
      { r: h * 0.2, sinkFrac: 0.58, mat: leaf, segs: 12 },
      { r: h * 0.16, sinkFrac: 0.7, mat: leafDry, segs: 10 },
      { r: h * 0.14, sinkFrac: 0.5, mat: leaf, segs: 10 },
    ];
    balls.forEach((b, i) => {
      nodes[`${id}_canopy_${i}`] = {
        parent: o.terrain,
        mesh: {
          geometry: { sphere: { radius: b.r, segments: b.segs } },
          material: b.mat,
          cast_shadows: i === 0,
          ...(o.wind ? { wind: true } : {}),
          instances: scatter({ ...o, seed }, { sink: -h * b.sinkFrac }),
        },
      };
    });
  }

  return { nodes, materials };
}
