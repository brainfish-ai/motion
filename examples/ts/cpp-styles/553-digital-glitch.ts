import {
  defineScene,
  mesh,
  track,
  key,
  type Node,
} from "@motion-sdk/scene";
import { glitchPost } from "@motion-sdk/shader";

/**
 * 553 — Digital Glitch (Sliced Crimson Sphere in Slat Rack)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `glitchPost()` from `@motion-sdk/shader` (zero-wasm `stage: "post"`
 * custom WGSL pass) delivering time-driven horizontal row offsets and RGB
 * cyan/red channel separation over a pale slate studio scene.
 */

const nodes: Record<string, Node> = {};

// Pale icy-slate studio cyclorama floor & backdrop with crisp white lines
nodes.floor = {
  mesh: mesh({ plane: { size: [40, 30] } }, { material: "studioFloor" }),
  transform: { position: [0, -3.15, 0], rotation: [-90, 0, 0] },
};
nodes.backWall = {
  mesh: mesh({ plane: { size: [40, 24] } }, { material: "studioWall" }),
  transform: { position: [0, 5.5, -8.5] },
};
// Subtle diagonal shadow bands on studio cyclorama
for (let b = 0; b < 4; b++) {
  nodes[`diagBand${b}`] = {
    mesh: mesh({ box: { size: [2.4, 22, 0.08] } }, { material: "studioBand" }),
    transform: { position: [-8.5 + b * 5.6, 5.0, -8.2], rotation: [0, 0, -18] },
  };
}
// Crisp white architectural floor lines
for (const z of [2.1, 3.8]) {
  nodes[`line_${z}`] = {
    mesh: mesh({ box: { size: [36, 0.02, 0.06] } }, { material: "whiteLine" }),
    transform: { position: [0, -3.12, z], rotation: [0, 4, 0] },
  };
}

// Tall matte-black vertical slat rack
nodes.rack = { transform: { position: [-0.25, 0.0, 0], rotation: [0, 18, 0] } };
nodes.rackSpine = {
  parent: "rack",
  mesh: mesh({ box: { size: [0.36, 6.45, 0.45] } }, { material: "matteBlack" }),
  transform: { position: [0.45, 0.1, -0.45] },
};
nodes.rackFoot = {
  parent: "rack",
  mesh: mesh({ box: { size: [1.65, 0.24, 1.95] } }, { material: "matteBlack" }),
  transform: { position: [-0.05, -3.02, 0.15] },
};
for (let s = 0; s < 17; s++) {
  const y = -2.65 + s * 0.36;
  nodes[`slat${s}`] = {
    parent: "rack",
    mesh: mesh({ box: { size: [1.35, 0.1, 1.45] } }, { material: s === 16 ? "matteBlack" : "slatGrey" }),
    transform: { position: [-0.12, y, 0.12] },
  };
}

// Sliced crimson-and-slate sphere hovering inside the slat rack + cyan glitch shards
nodes.sphereRig = { transform: { position: [-0.15, 0.25, 0.15] } };
const sliceCount = 10;
for (let i = 0; i < sliceCount; i++) {
  const u = (i + 0.5) / sliceCount;
  const yNorm = u * 2 - 1; // -1..1
  const r = Math.sqrt(Math.max(0.05, 1 - yNorm * yNorm)) * 2.18;
  const y = yNorm * 1.92;
  const jitterX = Math.sin(i * 2.7) * 0.55;
  nodes[`slice${i}`] = {
    parent: "sphereRig",
    mesh: mesh({ cylinder: { radius: r, height: 0.2, segments: 28 } }, { material: i % 3 === 1 ? "sliceSlate" : "crimsonRed" }),
    transform: { position: [jitterX, y, 0] },
  };
  // Bright cyan & crimson horizontal glitch bars flanking the slices
  nodes[`cyanShard${i}`] = {
    parent: "sphereRig",
    mesh: mesh({ box: { size: [0.55 + (i % 3) * 0.35, 0.11, 0.18] } }, { material: "glitchCyan" }),
    transform: { position: [jitterX + r * 0.88 + 0.35, y + 0.04, 0.35] },
  };
  nodes[`redShard${i}`] = {
    parent: "sphereRig",
    mesh: mesh({ box: { size: [0.48 + ((i + 1) % 3) * 0.3, 0.1, 0.16] } }, { material: "glitchRed" }),
    transform: { position: [jitterX - r * 0.9 - 0.3, y - 0.03, 0.35] },
  };
}

export default defineScene({
  camera: {
    position: [0.2, 0.4, 11.4],
    target: [-0.1, 0.1, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#d2dce6" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.48,
    lights: {
      key: {
        directional: {
          direction: [-0.45, -0.78, -0.45],
          color: "#f4f8fc",
          intensity: 1.15,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [0.65, -0.25, -0.65],
          color: "#8ce4ff",
          intensity: 0.45,
        },
      },
    },
  },
  materials: {
    studioFloor: { color: "#b6c2ce", roughness: 0.82 },
    studioWall: { color: "#aebbc8", roughness: 0.95 },
    studioBand: { color: "#9ba9b8", roughness: 0.95 },
    whiteLine: { color: "#eef4fa", emissive: "#dce6f0", emissive_intensity: 0.2 },
    matteBlack: { color: "#0c1016", roughness: 0.65 },
    slatGrey: { color: "#28303b", roughness: 0.55, metalness: 0.25 },
    crimsonRed: { color: "#d83816", roughness: 0.42, metalness: 0.1 },
    sliceSlate: { color: "#586878", roughness: 0.42, metalness: 0.35 },
    glitchCyan: { color: "#12dcff", emissive: "#00c8f4", emissive_intensity: 1.1 },
    glitchRed: { color: "#f41628", emissive: "#e80c20", emissive_intensity: 1.0 },
  },
  nodes,
  post: {
    exposure: 0.82,
    passes: [
      glitchPost({
        amount: 0.52,
        chromaShift: 0.015,
        bands: 44,
        scanlines: 0.05,
        rate: 10,
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      spherePass: track("sphereRig", "position", [
        key(0, [-2.4, 0.25, 0.15]),
        key(1.5, [-1.2, 0.25, 0.15], "ease_in_out_sine"),
        key(3.0, [-0.15, 0.25, 0.15], "ease_in_out_sine"),
        key(4.5, [1.2, 0.25, 0.15], "ease_in_out_sine"),
        key(6.0, [2.4, 0.25, 0.15], "ease_in_out_sine"),
      ]),
      sphereSpin: track("sphereRig", "rotation", [
        key(0, [0, 0, 0]),
        key(6, [0, 360, 0]),
      ]),
      slice2Shift: track("slice2", "position", [
        key(0, [-0.55, -0.96, 0]),
        key(1.5, [0.65, -0.96, 0], "ease_in_out_cubic"),
        key(3.0, [-0.45, -0.96, 0], "ease_in_out_cubic"),
        key(4.5, [0.55, -0.96, 0], "ease_in_out_cubic"),
        key(6.0, [-0.55, -0.96, 0], "ease_in_out_cubic"),
      ]),
      slice5Shift: track("slice5", "position", [
        key(0, [0.52, 0.19, 0]),
        key(1.5, [-0.62, 0.19, 0], "ease_in_out_cubic"),
        key(3.0, [0.48, 0.19, 0], "ease_in_out_cubic"),
        key(4.5, [-0.52, 0.19, 0], "ease_in_out_cubic"),
        key(6.0, [0.52, 0.19, 0], "ease_in_out_cubic"),
      ]),
      slice7Shift: track("slice7", "position", [
        key(0, [-0.42, 0.96, 0]),
        key(1.5, [0.52, 0.96, 0], "ease_in_out_cubic"),
        key(3.0, [-0.48, 0.96, 0], "ease_in_out_cubic"),
        key(4.5, [0.42, 0.96, 0], "ease_in_out_cubic"),
        key(6.0, [-0.42, 0.96, 0], "ease_in_out_cubic"),
      ]),
    },
  },
});
