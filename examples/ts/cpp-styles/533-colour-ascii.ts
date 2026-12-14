import {
  defineScene,
  mesh,
  track,
  key,
  type Node,
} from "@motion-sdk/scene";
import { asciiPost } from "@motion-sdk/shader";

/**
 * 533 — Colour ASCII Cat
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Uses zero-wasm `asciiPost()` (`@motion-sdk/shader`, `stage: "post"`) with a
 * fine 168-column 5×7 monospace bitmap grid and sub-cell peak detection so
 * soft tabby fur shading, luminous emerald eyes, and 12 delicate sweeping
 * whiskers all render cleanly as full-colour ASCII characters.
 */

const nodes: Record<string, Node> = {};

nodes.catHead = { transform: { position: [0, -0.14, 0] } };

// Smooth sculpted feline cranium (broader cheeks, tapered chin, pronounced bilateral muzzle!)
nodes.skull = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 1.3, segments: 28 } }, { material: "tabbyGold" }),
  transform: { position: [0, 0.02, 0], scale: [1.24, 0.94, 1.0] },
};
// Soft cream lower muzzle cheeks & chin blended smoothly into the skull
nodes.muzzleL = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.48, segments: 18 } }, { material: "furCream" }),
  transform: { position: [-0.34, -0.34, 0.96], scale: [1.18, 0.88, 0.78] },
};
nodes.muzzleR = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.48, segments: 18 } }, { material: "furCream" }),
  transform: { position: [0.34, -0.34, 0.96], scale: [1.18, 0.88, 0.78] },
};
nodes.chin = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.42, segments: 16 } }, { material: "furCream" }),
  transform: { position: [0, -0.66, 0.72], scale: [1.28, 0.62, 0.72] },
};
nodes.noseBridge = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.34, segments: 16 } }, { material: "furCream" }),
  transform: { position: [0, -0.04, 1.04], scale: [0.68, 1.18, 0.5] },
};

// Flush curved dark-espresso tabby forehead M-stripes & cheek stripes (hugging skull surface!)
const browAngles: Array<[number, number, number, number]> = [
  [-0.3, 0.68, 0.88, -14],
  [-0.1, 0.74, 0.92, -4],
  [0.1, 0.74, 0.92, 4],
  [0.3, 0.68, 0.88, 14],
];
browAngles.forEach(([sx, sy, sz, rz], i) => {
  nodes[`foreStripe_${i}`] = {
    parent: "catHead",
    mesh: mesh({ capsule: { radius: 0.055, length: 0.46 } }, { material: "tabbyDark" }),
    transform: { position: [sx, sy, sz], rotation: [-34, sx * 24, rz], scale: [1.0, 1.0, 0.38] },
  };
});
// Curved horizontal tabby cheek stripes on both sides
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  for (let c = 0; c < 3; c++) {
    nodes[`cheekStripe_${tag}_${c}`] = {
      parent: "catHead",
      mesh: mesh({ capsule: { radius: 0.05, length: 0.52 } }, { material: "tabbyDark" }),
      transform: {
        position: [side * 1.14, 0.16 - c * 0.22, 0.44 - c * 0.04],
        rotation: [0, side * 52, side * (80 + c * 5)],
        scale: [1.0, 1.0, 0.35],
      },
    };
  }
}

// Pointed tabby ears with soft rose-pink inner ear hollows
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  nodes[`earOut_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ cone: { radius: 0.54, height: 1.18, segments: 12 } }, { material: "tabbyEar" }),
    transform: { position: [side * 0.86, 1.14, -0.04], rotation: [8, 0, -side * 18], scale: [1.0, 1.0, 0.56] },
  };
  nodes[`earIn_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ cone: { radius: 0.36, height: 0.88, segments: 12 } }, { material: "earPink" }),
    transform: { position: [side * 0.84, 1.12, 0.12], rotation: [8, 0, -side * 18], scale: [1.0, 1.0, 0.36] },
  };
}

// Large luminous emerald-mint almond eyes with deep dark sockets, vertical pupils & catchlights
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  nodes[`eyeRim_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.48, segments: 20 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.56, 0.08, 0.96], rotation: [0, side * 14, side * 8], scale: [1.16, 0.94, 0.44] },
  };
  nodes[`eyeIris_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.43, segments: 20 } }, { material: "eyeTeal" }),
    transform: { position: [side * 0.56, 0.08, 1.02], rotation: [0, side * 14, side * 8], scale: [1.1, 0.88, 0.4] },
  };
  nodes[`eyePupil_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.28, segments: 16 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.55, 0.08, 1.15], scale: [0.54, 1.08, 0.26] },
  };
  nodes[`eyeSpec_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.075, segments: 10 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 0.45, 0.2, 1.21] },
  };
  nodes[`eyeSpecSm_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.04, segments: 8 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 0.66, -0.02, 1.19] },
  };
}

// Triangular pink nose & dark smiling cat mouth
nodes.nose = {
  parent: "catHead",
  mesh: mesh({ cone: { radius: 0.18, height: 0.22, segments: 4 } }, { material: "nosePink" }),
  transform: { position: [0, -0.25, 1.24], rotation: [180, 45, 0], scale: [1.18, 0.9, 0.6] },
};
nodes.mouthStem = {
  parent: "catHead",
  mesh: mesh({ capsule: { radius: 0.032, length: 0.18 } }, { material: "pupilBlack" }),
  transform: { position: [0, -0.44, 1.21] },
};
for (const side of [-1, 1] as const) {
  nodes[`mouthArc_${side < 0 ? "L" : "R"}`] = {
    parent: "catHead",
    mesh: mesh({ capsule: { radius: 0.032, length: 0.24 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.14, -0.5, 1.18], rotation: [0, side * 12, -side * 66] },
  };
}

// 5 long graceful bright white whiskers per side fanning smoothly outward across the dark frame!
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  for (let w = 0; w < 5; w++) {
    const spreadDeg = -10 + w * 6.5;
    const len = 1.9 + (w === 2 ? 0.22 : 0);
    nodes[`whisk_${tag}_${w}`] = {
      parent: "catHead",
      mesh: mesh({ cylinder: { radius: 0.012, height: len, segments: 6 } }, { material: "whiskerWhite" }),
      transform: {
        position: [side * (0.48 + len * 0.48), -0.38 - (w - 2) * 0.1, 1.06 - w * 0.02],
        rotation: [0, -side * 6, side * (90 - spreadDeg)],
      },
    };
  }
}

export default defineScene({
  camera: {
    position: [0, 0.12, 6.25],
    target: [0, 0.06, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#000000" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.35,
    lights: {
      key: {
        directional: {
          direction: [0.32, -0.45, -0.82],
          color: "#fff5e0",
          intensity: 2.05,
        },
      },
      rim: {
        directional: {
          direction: [-0.65, 0.35, 0.5],
          color: "#b4e8d8",
          intensity: 0.65,
        },
      },
    },
  },
  materials: {
    tabbyGold: { color: "#b68046", roughness: 0.9 },
    tabbyEar: { color: "#8e5e32", roughness: 0.92 },
    tabbyDark: { color: "#24160e", roughness: 0.94 },
    furCream: { color: "#e4d8c2", roughness: 0.88 },
    earPink: { color: "#c47482", roughness: 0.84 },
    nosePink: { color: "#e8788a", roughness: 0.52 },
    eyeTeal: { color: "#36dc98", emissive: "#1aa872", emissive_intensity: 0.58, roughness: 0.18 },
    pupilBlack: { color: "#040608", roughness: 0.25 },
    whiskerWhite: { color: "#f6f8f6", emissive: "#ffffff", emissive_intensity: 1.3, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.86,
    bloom: 0.06,
    passes: [
      asciiPost({
        cols: 192,
        color: 1.24,
        boost: 1.28,
        bg: [0.002, 0.006, 0.008],
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // 1.5s: 3/4 left with upward pitch -> 3.0s: frontal gaze down -> 4.5s: HOLDS frontal yaw near 0° with slight upward pitch!
      headYaw: track("catHead", "rotation", [
        key(0, [8, -28, -2]),
        key(1.5, [10, -24, -4], "ease_in_out_sine"),
        key(3.0, [-8, 0, 0], "ease_in_out_sine"),
        key(4.5, [5, 2, 1], "ease_in_out_sine"),
        key(6.0, [8, -28, -2], "ease_in_out_sine"),
      ]),
    },
  },
});
