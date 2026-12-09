/**
 * HAND-AUTHORED: Great Pyramid 3D walkable world (STREAM A).
 * 
 * ONE continuous connected interior: exterior -> Descending Passage -> 
 * Ascending Passage -> Grand Gallery -> Antechamber -> King's Chamber.
 * GPU-instanced masonry (one shared block mesh, <100 draw calls).
 * First-person controller with collision, slopes, gravity.
 * 
 * Integration with STREAM B's look system for PBR materials/lighting.
 */

import { defineScene, key, track, wiggle, type Node, type Vec3, type Scene } from "@motion-sdk/scene";
import { modelMesh } from "@motion-sdk/scene/model";
import {
  createBlockMesh,
  buildPassageInstanced,
  buildGalleryInstanced,
  buildChamberInstanced,
} from "./geometry-instanced.ts";
import { batchInstances } from "./geometry-batched.ts";
import { createCorridorSegmentMesh, createCorbelledGallerySegmentMesh } from "./geometry-corridor.ts";
import { instancesToBoxNodes } from "./geometry-boxes.ts";
import { WORLD_LAYOUT, getCollisionBoxes } from "./world-layout.ts";
import { applyPyramidLook, type PyramidLookContext } from "./look.ts";
import {
  createScarabMesh,
  generateBeetlePositions,
  createBeetleMaterial,
  batchBeetles,
  type BeetleInstance,
} from "./beetles.ts";

const D2R = Math.PI / 180;

// Helper to convert object Vec3 to array
const v3 = (v: { x: number; y: number; z: number }): Vec3 => [v.x, v.y, v.z];

// Vector helper functions
const normalize = (v: Vec3): Vec3 => {
  const len = Math.hypot(...v);
  return len > 0 ? v.map(x => x / len) as Vec3 : v;
};

const computeAxis = (start: Vec3, end: Vec3): Vec3 => {
  return normalize([end[0] - start[0], end[1] - start[1], end[2] - start[2]]);
};

const computeLength = (start: Vec3, end: Vec3): number => {
  return Math.hypot(end[0] - start[0], end[1] - start[1], end[2] - start[2]);
};

// Create shared block mesh (used for batching)
const sharedBlockMesh = createBlockMesh();

// Track instances by material/section for batching
const batches: Record<string, any[]> = {
  limestone_descend: [],
  floor_descend: [],
  ceiling_descend: [],
  limestone_ascend: [],
  floor_ascend: [],
  ceiling_ascend: [],
  limestone_gallery: [],
  floor_gallery: [],
  ceiling_gallery: [],
  granite_ante: [],
  floor_ante: [],
  ceiling_ante: [],
  granite_kings: [],
  floor_kings: [],
  ceiling_kings: [],
  limestone_entrance: [],
};

const surfaceGroups = {
  limestone: [] as string[],
  granite: [] as string[],
  floor: [] as string[],
  ceiling: [] as string[],
  exterior: [] as string[],
};

// Build exterior (ground plane + entrance blocks)
// Convert object Vec3 to array for walk path calculations
const exteriorStart = v3(WORLD_LAYOUT.exterior.start);
const entrance = v3(WORLD_LAYOUT.exterior.end);

// Simple entrance blocks
for (let y = 0; y < 3; y += 0.6) {
  for (let x = -2; x < 2; x += 1.0) {
    batches.limestone_entrance.push({
      position: [x, entrance[1] + y, entrance[2] - 0.4],
      scale: [1.0, 0.6, 0.8],
    });
  }
}

// Build all passages in continuous layout  
const passages = WORLD_LAYOUT.passages;

// Descending Passage
const descend = buildPassageInstanced(
  v3(passages[0].start),
  v3(passages[0].end),
  passages[0].width,
  passages[0].height,
  0.5,
  "limestone",
  1000
);
descend.instances.forEach((inst, i) => {
  const id = descend.nodeIds[i];
  if (id.startsWith("limestone")) batches.limestone_descend.push(inst);
  else if (id.startsWith("floor")) batches.floor_descend.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_descend.push(inst);
});

// Ascending Passage
const ascend = buildPassageInstanced(
  v3(passages[1].start),
  v3(passages[1].end),
  passages[1].width,
  passages[1].height,
  0.5,
  "limestone",
  2000
);
ascend.instances.forEach((inst, i) => {
  const id = ascend.nodeIds[i];
  if (id.startsWith("limestone")) batches.limestone_ascend.push(inst);
  else if (id.startsWith("floor")) batches.floor_ascend.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_ascend.push(inst);
});

// Grand Gallery (corbelled)
const gallery = buildGalleryInstanced(
  v3(passages[2].start),
  v3(passages[2].end),
  2.1,
  8.6,
  7, // 7 corbel courses
  0.5,
  3000
);
gallery.instances.forEach((inst, i) => {
  const id = gallery.nodeIds[i];
  if (id.startsWith("limestone")) batches.limestone_gallery.push(inst);
  else if (id.startsWith("floor")) batches.floor_gallery.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_gallery.push(inst);
});

// Antechamber
const ante = buildPassageInstanced(
  v3(passages[3].start),
  v3(passages[3].end),
  passages[3].width,
  passages[3].height,
  0.6,
  "granite",
  4000
);
ante.instances.forEach((inst, i) => {
  const id = ante.nodeIds[i];
  if (id.startsWith("granite")) batches.granite_ante.push(inst);
  else if (id.startsWith("floor")) batches.floor_ante.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_ante.push(inst);
});

// King's Chamber
const kingsRoom = WORLD_LAYOUT.rooms[0];
const kings = buildChamberInstanced(
  v3(kingsRoom.center),
  kingsRoom.width,
  kingsRoom.height,
  kingsRoom.depth,
  0.6,
  "granite",
  5000
);
kings.instances.forEach((inst, i) => {
  const id = kings.nodeIds[i];
  if (id.startsWith("granite")) batches.granite_kings.push(inst);
  else if (id.startsWith("floor")) batches.floor_kings.push(inst);
  else if (id.startsWith("ceiling")) batches.ceiling_kings.push(inst);
});

// Batch all instances into merged meshes
const nodes: Record<string, Node> = {};

// Batch each section
Object.entries(batches).forEach(([batchName, instances]) => {
  if (instances.length === 0) return;
  
  const material = batchName.includes("limestone") ? "limestone" 
    : batchName.includes("granite") ? "granite"
    : batchName.includes("floor") ? "sand"
    : "limestone";
  
  // Use built-in box primitives instead of batched GLB (textures work correctly)
  const boxNodes = instancesToBoxNodes(instances, material, batchName);
  Object.assign(nodes, boxNodes);
  
  // Track for surface groups (add all individual box node IDs)
  const boxNodeIds = Object.keys(boxNodes);
  if (material === "limestone") surfaceGroups.limestone.push(...boxNodeIds);
  else if (material === "granite") surfaceGroups.granite.push(...boxNodeIds);
  else if (material === "sand") surfaceGroups.floor.push(...boxNodeIds);
  else surfaceGroups.ceiling.push(...boxNodeIds);
});

// Ground plane
nodes.ground = {
  transform: { position: [0, -0.5, 10], rotation: [-90, 0, 0] },
  mesh: {
    geometry: { plane: { size: [60, 60] } },
    material: "exterior",
    cast_shadows: false,
    receive_shadows: true,
  },
};

// Scarab beetles - large, visible, moving in torch pools at t15 (z≈-5 to -15) and t32 (z≈-25 to -35)
// Seeded RNG for deterministic placement (from beetles.ts)
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

const beetleInstances: Array<{ position: Vec3; rotation: Vec3; scale: Vec3 }> = [];
const rng = seededRandom(42);

// Helper to calculate floor height along sloped descending passage
const descendSlope = (passages[0].end.y - passages[0].start.y) / (passages[0].end.z - passages[0].start.z);
const floorAtZ = (z: number): number => {
  if (z >= passages[0].start.z) return 0; // Exterior floor
  if (z >= passages[0].end.z) {
    // Descending passage slope
    return passages[0].start.y + (z - passages[0].start.z) * descendSlope + 0.015; // Beetle height offset
  }
  // Deeper in pyramid
  return passages[0].end.y + 0.015;
};

// Beetles at entrance/early descending (t15, visible in walk view)
// Place near z=-5 to -15 (entrance torch pools)
for (let i = 0; i < 15; i++) {
  const z = -5 - (i / 15) * 10; // Spread from -5 to -15
  const x = (Math.sin(i * 2.1) * 0.4); // Lateral spread within passage
  const y = floorAtZ(z); // Sample floor height along slope
  beetleInstances.push({
    position: [x, y, z],
    rotation: [0, rng() * 360, 0],
    scale: [1, 1, 1],
  });
}

// Beetles in descending passage (t32, visible in walk view)
// Place near z=-25 to -35 (deeper passage)
for (let i = 0; i < 15; i++) {
  const z = -25 - (i / 15) * 10; // Spread from -25 to -35
  const x = (Math.sin(i * 1.7 + 1.0) * 0.4);
  const y = floorAtZ(z); // Sample floor height along slope
  beetleInstances.push({
    position: [x, y, z],
    rotation: [0, rng() * 360, 0],
    scale: [1, 1, 1],
  });
}

// Add beetle nodes with large keyframed scuttle paths (0.8-1.2m movement over 0.8-1.2s)
const beetleTracks: Record<string, any> = {};
beetleInstances.forEach((beetle, i) => {
  const beetleId = `beetle_${i}`;
  nodes[beetleId] = {
    transform: {
      position: beetle.position,
      rotation: beetle.rotation,
      scale: [15, 15, 15] as Vec3, // Scale up beetle mesh (original is ~1.2cm, scale to ~18cm)
    },
    mesh: modelMesh(createScarabMesh(), {
      material: "beetle",
      cast_shadows: true,
      receive_shadows: true,
    }),
  };
  
  // Large keyframed scuttle paths for visible movement (show 2 frames 300ms apart with clear motion)
  const loopDuration = 0.8 + (i % 4) * 0.1; // Fast loops: 0.8-1.1s
  const moveDistance = 0.5 + (i % 3) * 0.15; // Movement: 0.5-0.8m (keep on floor)
  const angle = i * 0.618; // Golden angle
  const moveDir: Vec3 = [Math.sin(angle) * moveDistance, 0, Math.cos(angle) * moveDistance];
  
  // Calculate floor heights for movement path
  const y1 = floorAtZ(beetle.position[2] + moveDir[2] * 0.5);
  const y2 = floorAtZ(beetle.position[2] + moveDir[2]);
  
  // 4-point path for more visible scuttling (stays on floor)
  beetleTracks[`${beetleId}_scuttle`] = track(
    beetleId,
    "position",
    [
      key(0, beetle.position, "linear"),
      key(loopDuration * 0.33, [
        beetle.position[0] + moveDir[0] * 0.5,
        y1,
        beetle.position[2] + moveDir[2] * 0.5,
      ] as Vec3, "linear"),
      key(loopDuration * 0.67, [
        beetle.position[0] + moveDir[0],
        y2,
        beetle.position[2] + moveDir[2],
      ] as Vec3, "linear"),
      key(loopDuration, beetle.position, "linear"),
    ]
  );
});

// Coffer
const kingsCenter = v3(kingsRoom.center);
nodes.coffer = {
  transform: {
    position: [
      kingsCenter[0] - kingsRoom.width/2 + 1.5,
      kingsCenter[1],
      kingsCenter[2],
    ],
  },
  mesh: {
    geometry: { box: { size: [2.28, 1.05, 0.98] } },
    material: "granite",
    cast_shadows: true,
    receive_shadows: true,
  },
};

// Player/hand node for torch attachment
nodes.player = {
  transform: { position: [0, 1.7, exteriorStart[2]] },
};

// Scripted camera path for guided walk (must reach t=90)
const DURATION = 90;
const RATE = 10;
const eyeKeys: ReturnType<typeof key<Vec3>>[] = [];
const lookKeys: ReturnType<typeof key<Vec3>>[] = [];

// Generate keyframes for each stage matching walkConfig
const dt = 1 / RATE;

// Stage 0: Exterior approach (t=0 to t=10)
for (let t = 0; t <= 10; t += dt) {
  const u = Math.min(1, t / 10);
  const eye: Vec3 = [0, 1.7, exteriorStart[2] + (entrance[2] - exteriorStart[2]) * u];
  eyeKeys.push(key(t, eye, "linear"));
  lookKeys.push(key(t, [eye[0], eye[1], eye[2] - 2], "linear"));
}

// Stage 1: Descending Passage (t=10 to t=25)
const descendingPath = passages[0];
for (let t = 10; t <= 25; t += dt) {
  const u = Math.min(1, (t - 10) / 15);
  const start = v3(descendingPath.start);
  const end = v3(descendingPath.end);
  const eye: Vec3 = [
    start[0] + (end[0] - start[0]) * u,
    start[1] + (end[1] - start[1]) * u + 1.0, // Eye height
    start[2] + (end[2] - start[2]) * u,
  ];
  const dirX = end[0] - start[0];
  const dirY = end[1] - start[1];
  const dirZ = end[2] - start[2];
  const len = Math.sqrt(dirX*dirX + dirY*dirY + dirZ*dirZ) || 1;
  eyeKeys.push(key(t, eye, "linear"));
  lookKeys.push(key(t, [eye[0] + dirX/len*2, eye[1] + dirY/len*2, eye[2] + dirZ/len*2], "linear"));
}

// Stage 2: Ascending Passage (t=25 to t=40)
const ascendingPath = passages[1];
for (let t = 25; t <= 40; t += dt) {
  const u = Math.min(1, (t - 25) / 15);
  const start = v3(ascendingPath.start);
  const end = v3(ascendingPath.end);
  const eye: Vec3 = [
    start[0] + (end[0] - start[0]) * u,
    start[1] + (end[1] - start[1]) * u + 1.0,
    start[2] + (end[2] - start[2]) * u,
  ];
  const dirX = end[0] - start[0];
  const dirY = end[1] - start[1];
  const dirZ = end[2] - start[2];
  const len = Math.sqrt(dirX*dirX + dirY*dirY + dirZ*dirZ) || 1;
  eyeKeys.push(key(t, eye, "linear"));
  lookKeys.push(key(t, [eye[0] + dirX/len*2, eye[1] + dirY/len*2, eye[2] + dirZ/len*2], "linear"));
}

// Stage 3: Grand Gallery (t=40 to t=60)
const galleryPath = passages[2];
for (let t = 40; t <= 60; t += dt) {
  const u = Math.min(1, (t - 40) / 20);
  const start = v3(galleryPath.start);
  const end = v3(galleryPath.end);
  const eye: Vec3 = [
    start[0] + (end[0] - start[0]) * u,
    start[1] + (end[1] - start[1]) * u + 1.0,
    start[2] + (end[2] - start[2]) * u,
  ];
  const dirX = end[0] - start[0];
  const dirY = end[1] - start[1];
  const dirZ = end[2] - start[2];
  const len = Math.sqrt(dirX*dirX + dirY*dirY + dirZ*dirZ) || 1;
  eyeKeys.push(key(t, eye, "linear"));
  lookKeys.push(key(t, [eye[0] + dirX/len*2, eye[1] + dirY/len*2, eye[2] + dirZ/len*2], "linear"));
}

// Stage 4: Antechamber (t=60 to t=70)
const antechamberPath = passages[3];
for (let t = 60; t <= 70; t += dt) {
  const u = Math.min(1, (t - 60) / 10);
  const start = v3(antechamberPath.start);
  const end = v3(antechamberPath.end);
  const eye: Vec3 = [
    start[0] + (end[0] - start[0]) * u,
    start[1] + (end[1] - start[1]) * u + 1.0,
    start[2] + (end[2] - start[2]) * u,
  ];
  const dirX = end[0] - start[0];
  const dirY = end[1] - start[1];
  const dirZ = end[2] - start[2];
  const len = Math.sqrt(dirX*dirX + dirY*dirY + dirZ*dirZ) || 1;
  eyeKeys.push(key(t, eye, "linear"));
  lookKeys.push(key(t, [eye[0] + dirX/len*2, eye[1] + dirY/len*2, eye[2] + dirZ/len*2], "linear"));
}

// Stage 5: King's Chamber (t=70 to t=90)
for (let t = 70; t <= 90; t += dt) {
  const u = Math.min(1, (t - 70) / 20);
  const eye: Vec3 = [
    kingsCenter[0],
    kingsCenter[1],
    kingsCenter[2] + kingsRoom.depth/2 - kingsRoom.depth * u,
  ];
  eyeKeys.push(key(t, eye, "linear"));
  lookKeys.push(key(t, [kingsCenter[0], kingsCenter[1], kingsCenter[2]], "linear"));
}

// Base scene (before look is applied)
let scene: Scene = defineScene({
  seed: 42,
  meta: {
    title: "Pyramid 3D Walk",
    description: "Walk through the Great Pyramid interior as one continuous 3D world. GPU-instanced masonry, first-person controls.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: {
    background: { solid: "#050a15" },
    reflections: "none",
  },
  materials: {
    // Stub materials - look system will enhance
    limestone: { color: "#c8b89a", roughness: 0.85, metalness: 0 },
    granite: { color: "#6b5248", roughness: 0.7, metalness: 0 },
    floor: { color: "#d4a874", roughness: 0.9, metalness: 0 },
    ceiling: { color: "#c8b89a", roughness: 0.85, metalness: 0 },
    exterior: { color: "#1a1612", roughness: 1, metalness: 0 },
    beetle: createBeetleMaterial(),
  },
  nodes,
  lighting: {
    rig: null,
    lights: {},
  },
  camera: {
    position: eyeKeys[0].value,
    target: lookKeys[0].value,
    fov: 70,
    near: 0.05,
    far: 150,
  },
  post: {
    bloom: 0.15,
    vignette: 0.3,
    grain: 0.06,
    msaa: 4,
  },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      eye: track("$camera", "position", eyeKeys),
      look: track("$camera", "look_at", lookKeys),
      ...beetleTracks,
    },
  },
});

// Apply STREAM B's look system
const ctx: PyramidLookContext = {
  scene,
  surfaceGroups,
  playerNode: "player",
  quality: "high", // TODO: detect from device
};

scene = applyPyramidLook(ctx);

// Export collision boxes for first-person controller
export const collisionBoxes = getCollisionBoxes();

// Export controller config (used by demo stage)
export const controllerConfig = {
  collisionBoxes,
  startPos: { x: 0, y: 0, z: exteriorStart[2] },
  handNode: "player",
  fov: 70,
};

// Export walk configuration for docs site (/demos stage)
// Based on pyramid-torch-walk pattern
export const walk = {
  hand: "player",
  veil: null, // No veil/dip card in this scene
  hide: [], // No nodes to hide
  fov: 70,
  speed: 1.2, // Default walking speed
  yaw: 40, // Max yaw deviation from route
  pitch: 35, // Max pitch deviation from passage slope (absolute pitch stays reasonable)
  stages: [
    // Exterior approach
    {
      origin: exteriorStart,
      axis: [0, 0, -1] as Vec3,
      length: Math.abs(entrance[2] - exteriorStart[2]),
      side: 3.0, // Wide open area
      time: [0, 10] as [number, number],
      label: "Exterior approach",
      height: 10.0, // Open sky
    },
    // Descending Passage
    {
      origin: v3(passages[0].start),
      axis: computeAxis(v3(passages[0].start), v3(passages[0].end)),
      length: computeLength(v3(passages[0].start), v3(passages[0].end)),
      side: passages[0].width / 2 - 0.1, // Stay within passage
      time: [10, 25] as [number, number],
      label: "Descending Passage",
      height: passages[0].height, // 1.2m
    },
    // Ascending Passage
    {
      origin: v3(passages[1].start),
      axis: computeAxis(v3(passages[1].start), v3(passages[1].end)),
      length: computeLength(v3(passages[1].start), v3(passages[1].end)),
      side: passages[1].width / 2 - 0.1,
      time: [25, 40] as [number, number],
      label: "Ascending Passage",
      height: passages[1].height, // 1.2m
    },
    // Grand Gallery
    {
      origin: v3(passages[2].start),
      axis: computeAxis(v3(passages[2].start), v3(passages[2].end)),
      length: computeLength(v3(passages[2].start), v3(passages[2].end)),
      side: 0.8, // Wider gallery
      time: [40, 60] as [number, number],
      label: "Grand Gallery",
      height: passages[2].height, // 8.6m
    },
    // Antechamber (portcullis slabs visible)
    {
      origin: [0, passages[3].start.y + 0.3, passages[3].start.z + 1.0] as Vec3, // Positioned to view portcullis
      axis: [0, 0, -1] as Vec3,
      length: computeLength(v3(passages[3].start), v3(passages[3].end)) - 1.0, // End before King's entrance
      side: passages[3].width / 2 - 0.1,
      time: [60, 70] as [number, number],
      label: "Antechamber",
      height: passages[3].height, // 3.8m
    },
    // King's Chamber (granite chamber and sarcophagus visible) - positioned well inside the chamber
    {
      origin: [0, kingsRoom.center.y, kingsRoom.center.z + kingsRoom.depth / 2 - 1.0] as Vec3, // Start from entrance, looking in
      axis: [0, 0, -1] as Vec3,
      length: kingsRoom.depth - 1.5, // Walk into the chamber toward sarcophagus
      side: kingsRoom.width / 2 - 1.0,
      time: [70, 90] as [number, number],
      label: "King's Chamber",
      height: kingsRoom.height, // 5.8m
    }
  ]
};

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
