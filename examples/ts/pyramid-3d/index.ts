/**
 * HAND-AUTHORED scene: The Great Pyramid of Giza interior as a fully walkable
 * 3D world with procedural masonry geometry (not textured boxes).
 * 
 * Route: night exterior -> Descending Passage -> Ascending Passage -> 
 * Grand Gallery -> Antechamber -> King's Chamber.
 * 
 * First-person walk using the existing lib/walk.ts controller.
 * This is STREAM A's work (geometry + integration). STREAM B provides the look
 * (PBR materials, torch, lighting, particles) on branch feat/pyramid-3d-look.
 */

import { defineScene, key, track, type Node, type Material, type Vec3 } from "@motion-sdk/scene";
import {
  buildExterior,
  buildPassage,
  buildGrandGallery,
  buildKingsChamber,
} from "./geometry";
import { applyPyramidLook } from "./look";

const D = Math.PI / 180;

// Stages positioned along the route
type Stage = { id: string; time: [number, number]; origin: Vec3; axis: Vec3; walk: number; side: number; label: string };

const STAGES: Stage[] = [
  { id: "exterior", time: [0, 8], origin: [0, 1.7, 0], axis: [0, 0, -1], walk: 8, side: 2, label: "Night exterior" },
  { id: "descend", time: [8, 18], origin: [0, 1.7, -20], axis: [0, -0.447, -1], walk: 2.5, side: 0.4, label: "Descending Passage" },
  { id: "ascend", time: [18, 28], origin: [0, 0.5, -30], axis: [0, 0.491, -1], walk: 3.0, side: 0.4, label: "Ascending Passage" },
  { id: "gallery", time: [28, 45], origin: [0, 2.0, -45], axis: [0, 0.491, -1], walk: 4.5, side: 0.8, label: "Grand Gallery" },
  { id: "ante", time: [45, 52], origin: [0, 4.5, -60], axis: [0, 0, -1], walk: 1.5, side: 0.6, label: "Antechamber" },
  { id: "king", time: [52, 60], origin: [0, 4.5, -68], axis: [0, 0, -1], walk: 2.5, side: 1.2, label: "King's Chamber" },
];

const SPACING = 50; // space between stages
const DURATION = 60;

// Build geometry for all stages, tracking surface groups
const nodes: Record<string, Node> = {};
const surfaceGroups = {
  limestone: [] as string[],
  granite: [] as string[],
  floor: [] as string[],
  ceiling: [] as string[],
  exterior: [] as string[],
};
let nodeId = 0;

function addNode(id: string, node: Node, group: keyof typeof surfaceGroups): void {
  nodes[id] = node;
  surfaceGroups[group].push(id);
}

STAGES.forEach((stage, i) => {
  const baseZ = i * SPACING;
  const y = stage.origin[1];
  
  switch (stage.id) {
    case "exterior":
      buildExterior("limestone").forEach((node) => {
        const id = `${stage.id}_${nodeId++}`;
        const group = node.mesh?.material === "exterior" ? "exterior" : "limestone";
        addNode(id, {
          ...node,
          transform: {
            ...node.transform,
            position: [
              node.transform!.position![0],
              node.transform!.position![1],
              node.transform!.position![2] + baseZ,
            ],
          },
        }, group);
      });
      break;
      
    case "descend":
      buildPassage(15, 1.05, 1.2, -26.5, "limestone", 0.5, 1000 + i).forEach((node) => {
        const id = `${stage.id}_${nodeId++}`;
        const group = node.mesh?.material === "floor" ? "floor" : node.mesh?.material === "ceiling" ? "ceiling" : "limestone";
        addNode(id, {
          ...node,
          transform: {
            ...node.transform,
            position: [
              node.transform!.position![0],
              node.transform!.position![1] + 1.5,
              node.transform!.position![2] + baseZ,
            ],
          },
        }, group);
      });
      break;
      
    case "ascend":
      buildPassage(18, 1.05, 1.2, 26.1, "limestone", 0.5, 2000 + i).forEach((node) => {
        const id = `${stage.id}_${nodeId++}`;
        const group = node.mesh?.material === "floor" ? "floor" : node.mesh?.material === "ceiling" ? "ceiling" : "limestone";
        addNode(id, {
          ...node,
          transform: {
            ...node.transform,
            position: [
              node.transform!.position![0],
              node.transform!.position![1],
              node.transform!.position![2] + baseZ,
            ],
          },
        }, group);
      });
      break;
      
    case "gallery":
      buildGrandGallery(25, "limestone", 3000 + i).forEach((node) => {
        const id = `${stage.id}_${nodeId++}`;
        const group = node.mesh?.material === "floor" ? "floor" : node.mesh?.material === "ceiling" ? "ceiling" : "limestone";
        addNode(id, {
          ...node,
          transform: {
            ...node.transform,
            position: [
              node.transform!.position![0],
              node.transform!.position![1] + 1.5,
              node.transform!.position![2] + baseZ,
            ],
          },
        }, group);
      });
      break;
      
    case "ante":
      buildPassage(6, 1.65, 3.8, 0, "granite", 0.6, 4000 + i).forEach((node) => {
        const id = `${stage.id}_${nodeId++}`;
        const group = node.mesh?.material === "floor" ? "floor" : node.mesh?.material === "ceiling" ? "ceiling" : "granite";
        addNode(id, {
          ...node,
          transform: {
            ...node.transform,
            position: [
              node.transform!.position![0],
              node.transform!.position![1] + 4,
              node.transform!.position![2] + baseZ,
            ],
          },
        }, group);
      });
      break;
      
    case "king":
      buildKingsChamber(10.5, 5.8, 10, "granite", 5000 + i).forEach((node) => {
        const id = `${stage.id}_${nodeId++}`;
        const group = node.mesh?.material === "floor" ? "floor" : node.mesh?.material === "ceiling" ? "ceiling" : "granite";
        addNode(id, {
          ...node,
          transform: {
            ...node.transform,
            position: [
              node.transform!.position![0],
              node.transform!.position![1] + 4,
              node.transform!.position![2] + baseZ,
            ],
          },
        }, group);
      });
      break;
  }
});

// Player hand node (carries the torch)
nodes.hand = { transform: { position: STAGES[0].origin } };

// Scripted camera walk (for the guided tour)
const RATE = 10; // keys per second
const eyeKeys: ReturnType<typeof key<Vec3>>[] = [];
const lookKeys: ReturnType<typeof key<Vec3>>[] = [];
const handKeys: ReturnType<typeof key<Vec3>>[] = [];

const norm = (v: Vec3): Vec3 => {
  const len = Math.hypot(...v) || 1;
  return [v[0] / len, v[1] / len, v[2] / len];
};

STAGES.forEach((st, i) => {
  const [t0, t1] = st.time;
  const baseZ = i * SPACING;
  const ax = norm(st.axis);
  const baseYaw = Math.atan2(-ax[0], -ax[2]) / D;
  const basePitch = Math.asin(ax[1]) / D;
  
  for (let t = t0; t <= t1 + 0.01; t = +(t + 1 / RATE).toFixed(4)) {
    const u = (t - t0) / (t1 - t0);
    const s = st.walk * u;
    const eye: Vec3 = [
      st.origin[0] + ax[0] * s,
      st.origin[1] + ax[1] * s,
      st.origin[2] + ax[2] * s + baseZ,
    ];
    const yw = baseYaw * D;
    const pt = basePitch * D;
    const dir: Vec3 = [-Math.sin(yw) * Math.cos(pt), Math.sin(pt), -Math.cos(yw) * Math.cos(pt)];
    
    eyeKeys.push(key(t, eye, "linear"));
    lookKeys.push(key(t, [eye[0] + dir[0] * 4, eye[1] + dir[1] * 4, eye[2] + dir[2] * 4], "linear"));
    handKeys.push(key(t, eye, "linear"));
  }
});

// Base scene definition (before look is applied)
let scene = defineScene({
  seed: 42,
  meta: {
    title: "Pyramid 3D Walk",
    description:
      "Walk through the Great Pyramid of Giza as a fully 3D world with procedural masonry. First-person controls with real individual blocks.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  environment: {
    background: { solid: "#050505" },
    reflections: "none",
  },
  materials: {
    // Stub materials - STREAM B will enhance these with PBR textures
    limestone: { color: "#d4c5a9", roughness: 0.85, metalness: 0 },
    granite: { color: "#8b6f5c", roughness: 0.6, metalness: 0 },
    floor: { color: "#c4b5a0", roughness: 0.9, metalness: 0 },
    ceiling: { color: "#d0c1a5", roughness: 0.85, metalness: 0 },
    exterior: { color: "#1a1612", roughness: 1, metalness: 0 },
  },
  nodes,
  lighting: {
    rig: null,
    lights: {
      // Stub light - STREAM B will add torch model + flicker + shadows
      torch: {
        point: {
          parent: "hand",
          position: [0, 0.1, -0.3],
          color: "#ffc58a",
          intensity: 2.5,
          range: 10,
        },
      },
    },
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
    vignette: 0.35,
    grain: 0.08,
    msaa: 4,
    grade: { contrast: 1.12, saturation: 1, temperature: 0, tint: 0, split: 0 },
  },
  timeline: {
    duration: DURATION,
    loop: "loop",
    tracks: {
      eye: track("$camera", "position", eyeKeys),
      look: track("$camera", "look_at", lookKeys),
      hand: track("hand", "position", handKeys),
    },
  },
});

// Apply STREAM B's look system
scene = applyPyramidLook({
  scene,
  surfaceGroups,
  playerNode: "hand",
  quality: "high",
});

// Export walk config for lib/walk.ts
export const walk = {
  hand: "hand",
  fov: 70,
  speed: 1.5,
  yaw: 50,
  pitch: 40,
  stages: STAGES.map((st, i) => ({
    origin: [st.origin[0], st.origin[1], st.origin[2] + i * SPACING] as Vec3,
    axis: st.axis,
    length: st.walk,
    side: st.side,
    time: st.time,
    label: st.label,
  })),
};

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
