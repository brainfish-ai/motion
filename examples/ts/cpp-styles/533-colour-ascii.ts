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

nodes.catHead = { transform: { position: [0, 0.05, 0] } };

// Smooth sculpted feline cranium (slightly wider cheeks, gentle chin)
nodes.skull = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 1.24, segments: 28 } }, { material: "tabbyGold" }),
  transform: { position: [0, 0.0, 0], scale: [1.14, 0.92, 0.98] },
};
// Soft cream lower muzzle cheeks & chin blended smoothly into the skull
nodes.muzzleL = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.44, segments: 18 } }, { material: "furCream" }),
  transform: { position: [-0.3, -0.34, 0.92], scale: [1.15, 0.86, 0.72] },
};
nodes.muzzleR = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.44, segments: 18 } }, { material: "furCream" }),
  transform: { position: [0.3, -0.34, 0.92], scale: [1.15, 0.86, 0.72] },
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

// Large luminous emerald-turquoise almond eyes with dark eyeliner rims, vertical pupils & catchlights
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  nodes[`eyeRim_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.42, segments: 20 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.52, 0.06, 0.94], rotation: [0, side * 14, side * 8], scale: [1.14, 0.92, 0.42] },
  };
  nodes[`eyeIris_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.38, segments: 20 } }, { material: "eyeTeal" }),
    transform: { position: [side * 0.52, 0.06, 0.99], rotation: [0, side * 14, side * 8], scale: [1.08, 0.86, 0.38] },
  };
  nodes[`eyePupil_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.25, segments: 16 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.51, 0.06, 1.11], scale: [0.56, 1.08, 0.26] },
  };
  nodes[`eyeSpec_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.095, segments: 10 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 0.42, 0.18, 1.17] },
  };
  nodes[`eyeSpecSm_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.05, segments: 8 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 0.62, -0.02, 1.15] },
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
    tabbyGold: { color: "#d8a45e", roughness: 0.88 },
    tabbyEar: { color: "#b67e48", roughness: 0.9 },
    tabbyDark: { color: "#2d1d12", roughness: 0.92 },
    furCream: { color: "#f6ecdc", roughness: 0.86 },
    earPink: { color: "#d88496", roughness: 0.82 },
    nosePink: { color: "#f07c92", roughness: 0.52 },
    eyeTeal: { color: "#3ee8b8", emissive: "#1cb88e", emissive_intensity: 0.65, roughness: 0.18 },
    pupilBlack: { color: "#05070a", roughness: 0.25 },
    whiskerWhite: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 1.4, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.92,
    bloom: 0.08,
    passes: [
      asciiPost({
        cols: 168,
        color: 1.32,
        boost: 1.32,
        bg: [0.008, 0.012, 0.016],
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      headYaw: track("catHead", "rotation", [
        key(0, [2, -26, 0]),
        key(1.5, [4, -22, -3], "ease_in_out_sine"),
        key(3.0, [0, 0, 0], "ease_in_out_sine"),
        key(4.5, [4, 22, 3], "ease_in_out_sine"),
        key(6.0, [2, -26, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
