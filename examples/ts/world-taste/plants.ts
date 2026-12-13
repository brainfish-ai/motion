import { grassNodes, treeStand } from "@motion-sdk/scene/kits";
import type { Material, Node } from "@motion-sdk/scene";
import { MEADOW, VALLEY } from "./land.ts";

const lakeKeepout = (center: [number, number], radius: number) => [{ center, radius }];

export function valleyPlants(): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const lake = VALLEY.lake;
  const grass = grassNodes("grass", {
    terrain: "ground",
    count: 2400,
    height: [0.32, 0.7],
    minY: lake.level + 0.25,
    maxSlope: 28,
    clump: 0.35,
    area: [180, 220],
    exclude: lakeKeepout(lake.center, lake.radius * 0.92),
    seed: 21,
  });
  const pine = treeStand("pine", {
    terrain: "ground",
    species: "pine",
    count: 40,
    minY: lake.level + 0.9,
    maxSlope: 26,
    clump: 0.7,
    exclude: lakeKeepout(lake.center, lake.radius * 1.1),
    seed: 11,
  });
  const spruce = treeStand("spruce", {
    terrain: "ground",
    species: "spruce",
    count: 22,
    minY: lake.level + 1.1,
    maxSlope: 28,
    clump: 0.75,
    exclude: lakeKeepout(lake.center, lake.radius * 1.25),
    seed: 13,
  });
  const birch = treeStand("birch", {
    terrain: "ground",
    species: "birch",
    count: 20,
    minY: lake.level + 0.55,
    maxY: 10,
    maxSlope: 22,
    clump: 0.5,
    area: [160, 180],
    seed: 17,
  });
  return {
    nodes: { ...grass, ...pine.nodes, ...spruce.nodes, ...birch.nodes },
    materials: { ...pine.materials, ...spruce.materials, ...birch.materials },
  };
}

export function meadowPlants(): { nodes: Record<string, Node>; materials: Record<string, Material> } {
  const lake = MEADOW.lake;
  const grass = grassNodes("grass", {
    terrain: "ground",
    count: 2000,
    height: [0.28, 0.62],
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
    count: 18,
    minY: lake.level + 0.8,
    maxSlope: 34,
    clump: 0.65,
    exclude: lakeKeepout(lake.center, lake.radius * 1.1),
    seed: 31,
  });
  const birch = treeStand("birch", {
    terrain: "ground",
    species: "birch",
    count: 14,
    minY: lake.level + 0.55,
    maxSlope: 26,
    clump: 0.5,
    area: [100, 100],
    seed: 33,
  });
  return {
    nodes: { ...grass, ...pine.nodes, ...birch.nodes },
    materials: { ...pine.materials, ...birch.materials },
  };
}
