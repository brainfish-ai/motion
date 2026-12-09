/**
 * Testbed for pyramid-3d look development: a simple corbelled corridor
 * and granite chamber to verify materials, torch lighting, atmosphere.
 */
import { defineScene, mesh, node, type Scene } from "@motion-sdk/scene";
import { applyPyramidLook, type PyramidLookContext } from "./look.ts";

// Simple test geometry: corbelled passage and a chamber
const nodes: Record<string, any> = {
  // Corbelled corridor (Grand Gallery style): limestone blocks
  floor_corridor: {
    transform: { position: [0, 0, 0] },
    mesh: mesh({ box: { size: [2, 0.2, 10] } }),
    tags: ["limestone", "floor"],
  },
  wall_left_1: {
    transform: { position: [-0.6, 0.6, 0] },
    mesh: mesh({ box: { size: [0.2, 1, 10] } }),
    tags: ["limestone"],
  },
  wall_right_1: {
    transform: { position: [0.6, 0.6, 0] },
    mesh: mesh({ box: { size: [0.2, 1, 10] } }),
    tags: ["limestone"],
  },
  corbel_left_2: {
    transform: { position: [-0.5, 1.2, 0] },
    mesh: mesh({ box: { size: [0.15, 0.3, 10] } }),
    tags: ["limestone"],
  },
  corbel_right_2: {
    transform: { position: [0.5, 1.2, 0] },
    mesh: mesh({ box: { size: [0.15, 0.3, 10] } }),
    tags: ["limestone"],
  },
  corbel_left_3: {
    transform: { position: [-0.4, 1.6, 0] },
    mesh: mesh({ box: { size: [0.12, 0.3, 10] } }),
    tags: ["limestone"],
  },
  corbel_right_3: {
    transform: { position: [0.4, 1.6, 0] },
    mesh: mesh({ box: { size: [0.12, 0.3, 10] } }),
    tags: ["limestone"],
  },
  ceiling_corridor: {
    transform: { position: [0, 2.0, 0] },
    mesh: mesh({ box: { size: [0.6, 0.2, 10] } }),
    tags: ["limestone", "ceiling"],
  },

  // King's Chamber end: granite
  floor_chamber: {
    transform: { position: [0, 0, -7] },
    mesh: mesh({ box: { size: [5, 0.3, 4] } }),
    tags: ["granite", "floor"],
  },
  wall_chamber_back: {
    transform: { position: [0, 2, -9] },
    mesh: mesh({ box: { size: [5, 4, 0.3] } }),
    tags: ["granite"],
  },
  wall_chamber_left: {
    transform: { position: [-2.5, 2, -7] },
    mesh: mesh({ box: { size: [0.3, 4, 4] } }),
    tags: ["granite"],
  },
  wall_chamber_right: {
    transform: { position: [2.5, 2, -7] },
    mesh: mesh({ box: { size: [0.3, 4, 4] } }),
    tags: ["granite"],
  },
  ceiling_chamber: {
    transform: { position: [0, 4, -7] },
    mesh: mesh({ box: { size: [5, 0.3, 4] } }),
    tags: ["granite", "ceiling"],
  },

  // Coffer (simple granite box)
  coffer: {
    transform: { position: [-1.5, 0.5, -8] },
    mesh: mesh({ box: { size: [1, 0.5, 0.6] } }),
    tags: ["granite"],
  },

  // Decals (alpha-masked overlays)
  decal_soot_1: {
    transform: { 
      position: [0, 1.95, 2],
      rotation: [90, 0, 0], // Face down on ceiling
    },
    mesh: mesh({ plane: { size: [0.6, 0.8] } }),
    tags: ["decal_soot"],
  },
  
  decal_crack_1: {
    transform: { 
      position: [-0.59, 0.8, -2],
      rotation: [0, 90, 0], // Face right on left wall
    },
    mesh: mesh({ plane: { size: [0.4, 0.5] } }),
    tags: ["decal_crack"],
  },
  
  decal_chisel_1: {
    transform: { 
      position: [0.59, 1.0, 1],
      rotation: [0, -90, 0], // Face left on right wall
    },
    mesh: mesh({ plane: { size: [0.3, 0.3] } }),
    tags: ["decal_chisel"],
  },

  // Player camera rig (first person)
  player: {
    transform: { position: [0, 1.5, 3] },
  },
};

const baseScene: Scene = defineScene({
  seed: 42,
  meta: {
    title: "Pyramid 3D Look Testbed",
    description: "Test scene for torch-lit pyramid materials and atmosphere",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: {
    position: [0, 1.5, 3],
    target: [0, 1.5, 0],
    fov: 60,
    near: 0.1,
    far: 100,
  },
  nodes,
  timeline: {
    duration: 10,
    loop: "loop",
  },
});

// Apply the look system
const ctx: PyramidLookContext = {
  scene: baseScene,
  surfaceGroups: {
    limestone: Object.keys(nodes).filter((k) => nodes[k].tags?.includes("limestone")),
    granite: Object.keys(nodes).filter((k) => nodes[k].tags?.includes("granite")),
    floor: Object.keys(nodes).filter((k) => nodes[k].tags?.includes("floor")),
    ceiling: Object.keys(nodes).filter((k) => nodes[k].tags?.includes("ceiling")),
    exterior: [],
  },
  playerNode: "player",
  quality: "high",
};

const scene = applyPyramidLook(ctx);

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
