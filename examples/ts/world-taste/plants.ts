import { grassField, grassNodes, treeStand } from "@motion-sdk/scene/kits";
import type { Material, Node } from "@motion-sdk/scene";
import { valleyLodCenters } from "./cameras.ts";
import { MEADOW, VALLEY } from "./land.ts";

const lakeKeepout = (center: [number, number], radius: number) => [{ center, radius }];

export function valleyPlants(): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const lake = VALLEY.lake;
  // ~64k blades: dense near the cameras + wider rings (world-taste density≈34).
  const grassNear = grassNodes("grass_near", {
    terrain: "ground",
    count: 28000,
    height: [0.3, 0.75],
    width: 0.032,
    minY: lake.level + 0.3,
    maxSlope: 26,
    clump: 0.28,
    area: [VALLEY.grass.radius * 1.1, VALLEY.grass.radius * 1.1],
    exclude: lakeKeepout(lake.center, lake.radius * 0.95),
    seed: 21,
  });
  const grass = grassField("grass", {
    terrain: "ground",
    count: 36000,
    rings: 4,
    height: [0.3, 0.7],
    width: 0.03,
    minY: lake.level + 0.3,
    maxSlope: 28,
    clump: 0.32,
    area: [VALLEY.grass.radius * 2.4, VALLEY.grass.radius * 2.4],
    exclude: lakeKeepout(lake.center, lake.radius * 0.95),
    seed: 29,
  });

  const lod = { near: 250, solid: 550, centers: valleyLodCenters };
  const keep = lakeKeepout(lake.center, lake.radius * 1.35);

  // ~12k trees across species with leaf-card near/mid + solid far LOD
  // (world-taste TREES spacing≈11 over the full valley).
  const pine = treeStand("pine", {
    terrain: "ground",
    species: "pine",
    count: 7000,
    detail: "cards",
    lod,
    minY: lake.level + 0.9,
    maxSlope: 30,
    clump: 1,
    area: [2200, 2800],
    exclude: keep,
    seed: 11,
    wind: true,
  });
  const spruce = treeStand("spruce", {
    terrain: "ground",
    species: "spruce",
    count: 3000,
    detail: "cards",
    lod,
    minY: lake.level + 1.1,
    maxSlope: 32,
    clump: 1,
    area: [2200, 2800],
    exclude: lakeKeepout(lake.center, lake.radius * 1.5),
    seed: 13,
    wind: true,
  });
  const birch = treeStand("birch", {
    terrain: "ground",
    species: "birch",
    count: 2000,
    detail: "cards",
    lod,
    minY: lake.level + 0.55,
    maxY: 45,
    maxSlope: 24,
    clump: 0.85,
    area: [520, 620],
    seed: 17,
    wind: true,
  });
  return {
    nodes: { ...grassNear, ...grass, ...pine.nodes, ...spruce.nodes, ...birch.nodes },
    materials: { ...pine.materials, ...spruce.materials, ...birch.materials },
  };
}

export function meadowPlants(): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const lake = MEADOW.lake;
  const grass = grassNodes("grass", {
    terrain: "ground",
    count: 6000,
    height: [0.28, 0.62],
    width: 0.034,
    minY: lake.level + 0.3,
    maxSlope: 30,
    clump: 0.35,
    area: [70, 70],
    exclude: lakeKeepout(lake.center, lake.radius * 1.08),
    seed: 8,
  });
  const pine = treeStand("pine", {
    terrain: "ground",
    species: "pine",
    count: 28,
    detail: "layered",
    minY: lake.level + 0.8,
    maxSlope: 34,
    clump: 0.65,
    exclude: lakeKeepout(lake.center, lake.radius * 1.1),
    seed: 31,
    wind: true,
  });
  const birch = treeStand("birch", {
    terrain: "ground",
    species: "birch",
    count: 18,
    detail: "layered",
    minY: lake.level + 0.55,
    maxSlope: 26,
    clump: 0.5,
    area: [100, 100],
    seed: 33,
    wind: true,
  });
  return {
    nodes: { ...grass, ...pine.nodes, ...birch.nodes },
    materials: { ...pine.materials, ...birch.materials },
  };
}
