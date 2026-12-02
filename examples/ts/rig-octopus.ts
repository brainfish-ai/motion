/**
 * Procedural skeletal rig: an octopus with eight skinned capsule tentacles,
 * each driven by a chain of four bone nodes swaying out of phase in a 4s loop.
 */
import { defineScene, key, mesh, track, type Node, type Track, type Vec3 } from "@motion-sdk/scene";

const DUR = 4;
const ARMS = 8;
const BONES = 4;
const SEG = 0.55;
const round2 = (n: number) => Math.round(n * 100) / 100;

const nodes: Record<string, Node> = {
  body: {
    transform: { position: [0, 2.3, 0], scale: [1, 1.15, 1] },
    mesh: mesh({ sphere: { radius: 0.8 } }, { material: "skin" }),
  },
  sand: {
    transform: { rotation: [-90, 0, 0] },
    mesh: mesh({ plane: { size: [40, 40] } }, { material: "sand" }),
  },
};

for (const side of [-1, 1] as const) {
  nodes[`eye_${side}`] = {
    parent: "body",
    transform: { position: [0.32 * side, 0.1, 0.68] },
    mesh: mesh({ sphere: { radius: 0.14 } }, { material: "eye" }),
  };
  nodes[`pupil_${side}`] = {
    parent: `eye_${side}`,
    transform: { position: [0, 0, 0.1] },
    mesh: mesh({ sphere: { radius: 0.07 } }, { material: "pupil" }),
  };
}

const tracks: Record<string, Track> = {
  bob: track("body", "position", [
    key(0, [0, 2.3, 0], "ease_in_out_sine"),
    key(DUR / 2, [0, 2.55, 0], "ease_in_out_sine"),
    key(DUR, [0, 2.3, 0]),
  ]),
};

for (let a = 0; a < ARMS; a++) {
  const yaw = (a * 360) / ARMS + 22.5;
  const rad = (yaw * Math.PI) / 180;
  const root = `arm${a}`;
  nodes[root] = {
    parent: "body",
    transform: {
      position: [0.55 * Math.sin(rad), -0.55, 0.55 * Math.cos(rad)],
      rotation: [0, yaw, 0],
      scale: [1, 1 / 1.15, 1],
    },
  };

  let parent = root;
  const bones: string[] = [];
  for (let b = 0; b < BONES; b++) {
    const bid = `arm${a}_b${b}`;
    const rot: Vec3 = b === 0 ? [-62, 0, 0] : [12, 0, 0];
    nodes[bid] = {
      parent,
      transform: { position: [0, b === 0 ? 0 : -SEG, 0], rotation: rot },
    };
    bones.push(bid);
    parent = bid;

    const amp = 8 + 6 * b;
    const keyframes = Array.from({ length: 5 }, (_, k) => {
      const phase = 2 * Math.PI * (k / 4) - b * 0.9 - a * 0.8;
      return key((k * DUR) / 4, [round2(rot[0] + amp * Math.sin(phase)), round2(6 * Math.cos(phase)), 0] as Vec3);
    });
    tracks[`sway_${a}_${b}`] = track(bid, "rotation", keyframes, { curve: "smooth" });
  }

  nodes[`tentacle${a}`] = {
    parent: `arm${a}_b0`,
    transform: { position: [0, (-SEG * BONES) / 2 + 0.1, 0] },
    mesh: mesh({ capsule: { radius: 0.13, length: SEG * BONES } }, { material: "skin", skin: { bones } }),
  };
}

export const scene = defineScene({
  version: "0.1",
  meta: {
    title: "Rigged octopus",
    description:
      "Procedural rigs: eight capsule tentacles, each bent by a chain of four bone nodes that sway out of phase while the body bobs.",
  },
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: { position: [0, 2.4, 7.5], target: [0, 1.5, 0], fov: 40 },
  lighting: { rig: "studio_soft", rig_intensity: 1.1 },
  environment: {
    background: { linear_gradient: { from: "#0b3a52", to: "#06202f", angle: 0 } },
    fog: { color: "#0a3348", density: 0.05 },
    reflections: "studio",
  },
  materials: {
    skin: {
      color: "#d0583a",
      roughness: 0.45,
      surface: { pattern: "noise", color: "#a8402c", scale: 3, contrast: 0.6 },
    },
    eye: { color: "#f4efe4", roughness: 0.2 },
    pupil: { color: "#101010", roughness: 0.1 },
    sand: { color: "#c9b48a", roughness: 0.95 },
  },
  nodes,
  timeline: { duration: DUR, tracks },
});

export default scene;
