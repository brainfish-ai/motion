import {
  defineScene,
  mesh,
  track,
  key,
  type Node,
} from "@motion-sdk/scene";
import { asciiPost } from "@motion-sdk/shader";

const MODEL = "/showcase/cpp-styles/533.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 533 — Colour ASCII Cat
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Balanced vertical head placement matching LEFT (crown y≈74, eyes y≈150)!
nodes.catHead = { transform: { position: [0, -0.14, 0] } };

// Rounded tabby head + softly integrated warm ivory muzzle pads
nodes.skull = {
  parent: "catHead",
  mesh: mesh(part("cat_head"), { material: "tabbySand" }),
  transform: { position: [0, 0, 0], scale: [1.32, 1.28, 1.32] },
};
nodes.muzzlePatch = {
  parent: "catHead",
  mesh: mesh({ sphere: { radius: 0.56, segments: 18 } }, { material: "furOatmeal" }),
  transform: { position: [0, -0.44, 0.94], scale: [1.14, 0.72, 0.62] },
};

// Bold high-contrast dark-chocolate tabby forehead M-stripes & lateral cheek stripes!
const browStripes: Array<[number, number, number, number]> = [
  [-0.44, 0.62, 0.88, -18],
  [-0.22, 0.72, 0.94, -8],
  [0.0, 0.76, 0.96, 0],
  [0.22, 0.72, 0.94, 8],
  [0.44, 0.62, 0.88, 18],
];
browStripes.forEach(([sx, sy, sz, rz], i) => {
  nodes[`foreStripe_${i}`] = {
    parent: "catHead",
    mesh: mesh({ capsule: { radius: 0.068, length: 0.56 } }, { material: "tabbyDark" }),
    transform: { position: [sx, sy, sz], rotation: [-32, sx * 22, rz], scale: [1.0, 1.0, 0.34] },
  };
});
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  for (let c = 0; c < 3; c++) {
    nodes[`cheekStripe_${tag}_${c}`] = {
      parent: "catHead",
      mesh: mesh({ capsule: { radius: 0.062, length: 0.62 } }, { material: "tabbyDark" }),
      transform: {
        position: [side * 1.18, 0.08 - c * 0.24, 0.48 - c * 0.04],
        rotation: [0, side * 52, side * (80 + c * 5)],
        scale: [1.0, 1.0, 0.34],
      },
    };
  }
}

// Wide spread sculpted triangular feline ears (533.glb!)
nodes.earL = {
  parent: "catHead",
  mesh: mesh(part("cat_ear_l"), { material: "tabbyEar" }),
  transform: { position: [-0.88, 0.88, -0.02], scale: [1.45, 1.45, 1.3] },
};
nodes.earR = {
  parent: "catHead",
  mesh: mesh(part("cat_ear_r"), { material: "tabbyEar" }),
  transform: { position: [0.88, 0.88, -0.02], scale: [1.45, 1.45, 1.3] },
};
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  nodes[`earIn_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ cone: { radius: 0.32, height: 0.76, segments: 10 } }, { material: "earPink" }),
    transform: { position: [side * 0.96, 1.24, 0.12], rotation: [8, 0, -side * 24], scale: [0.95, 1.0, 0.28] },
  };
}

// Broad Luminous Mint-Emerald Almond Eyes with Heavy Curved Black Rims & Paired White Glints
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  nodes[`eyeRim_${tag}`] = {
    parent: "catHead",
    mesh: mesh(part("cat_eye_rim"), { material: "pupilBlack" }),
    transform: { position: [side * 0.55, -0.02, 1.1], rotation: [0, side * 14, side * 6], scale: [1.5, 1.42, 1.32] },
  };
  nodes[`eyeIris_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.44, segments: 24 } }, { material: "eyeEmerald" }),
    transform: { position: [side * 0.55, -0.02, 0.98], rotation: [0, side * 14, side * 6], scale: [1.18, 0.88, 0.42] },
  };
  nodes[`eyePupil_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.28, segments: 16 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.55, -0.02, 1.16], scale: [0.38, 1.1, 0.22] },
  };
  nodes[`eyeSpec_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.088, segments: 10 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 0.42, 0.12, 1.24] },
  };
  nodes[`eyeSpecSm_${tag}`] = {
    parent: "catHead",
    mesh: mesh({ sphere: { radius: 0.048, segments: 8 } }, { material: "whiskerWhite" }),
    transform: { position: [side * 0.68, -0.12, 1.22] },
  };
}

// Triangular pink nose + vertical philtrum + crisp connected cat mouth
nodes.nose = {
  parent: "catHead",
  mesh: mesh({ cone: { radius: 0.2, height: 0.24, segments: 4 } }, { material: "nosePink" }),
  transform: { position: [0, -0.44, 1.28], rotation: [180, 45, 0], scale: [1.18, 0.9, 0.56] },
};
nodes.mouthStem = {
  parent: "catHead",
  mesh: mesh({ capsule: { radius: 0.036, length: 0.2 } }, { material: "pupilBlack" }),
  transform: { position: [0, -0.64, 1.24] },
};
for (const side of [-1, 1] as const) {
  nodes[`mouthArc_${side < 0 ? "L" : "R"}`] = {
    parent: "catHead",
    mesh: mesh({ capsule: { radius: 0.036, length: 0.26 } }, { material: "pupilBlack" }),
    transform: { position: [side * 0.15, -0.7, 1.2], rotation: [0, side * 12, -side * 66] },
  };
}

// Long continuous curved cheek-attached whiskers fanning smoothly outward
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  for (let w = 0; w < 5; w++) {
    const spreadDeg = -14 + w * 7.5;
    const len = 1.66 + (w === 2 ? 0.22 : 0);
    nodes[`whisk_${tag}_${w}`] = {
      parent: "catHead",
      mesh: mesh({ cylinder: { radius: 0.015, height: len, segments: 6 } }, { material: "whiskerWhite" }),
      transform: {
        position: [side * (0.52 + len * 0.45), -0.48 - (w - 2) * 0.1, 1.02 - w * 0.02],
        rotation: [0, -side * 8, side * (90 - spreadDeg)],
      },
    };
  }
}

export default defineScene({
  camera: {
    position: [0, 0.16, 6.2],
    target: [0, -0.06, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#000000" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.26,
    lights: {
      key: {
        directional: {
          direction: [0.34, -0.48, -0.8],
          color: "#fff4de",
          intensity: 2.15,
        },
      },
      rim: {
        directional: {
          direction: [-0.68, 0.35, 0.48],
          color: "#9ce0c8",
          intensity: 0.52,
        },
      },
    },
  },
  materials: {
    // Luminous champagne-gold tabby fur (#C8A46C) + warm ivory muzzle (#E6D8BC) + soft mint-emerald irises
    tabbySand: { color: "#c8a46c", roughness: 0.92 },
    tabbyEar: { color: "#9e784c", roughness: 0.94 },
    tabbyDark: { color: "#1c120a", roughness: 0.96 },
    furOatmeal: { color: "#e6d8bc", roughness: 0.88 },
    earPink: { color: "#a66270", roughness: 0.88 },
    nosePink: { color: "#ea8886", roughness: 0.54 },
    eyeEmerald: { color: "#5ec89e", emissive: "#2ca07a", emissive_intensity: 0.68, roughness: 0.16 },
    pupilBlack: { color: "#020406", roughness: 0.22 },
    whiskerWhite: { color: "#f6f8f6", emissive: "#ffffff", emissive_intensity: 1.35, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.84,
    bloom: 0.05,
    passes: [
      asciiPost({
        cols: 192,
        color: 1.22,
        boost: 1.26,
        bg: [0.0005, 0.002, 0.003],
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Corrected pitch phase matching LEFT's nose heights (1.5s raised 3/4 -> 3.0s frontal nose lower -> 4.5s frontal slightly raised)!
      headYaw: track("catHead", "rotation", [
        key(0, [-4, -28, -2]),
        key(1.5, [-5, -24, -3], "ease_in_out_sine"),
        key(3.0, [11, 0, 0], "ease_in_out_sine"),
        key(4.5, [4, 2, 1], "ease_in_out_sine"),
        key(6.0, [-4, -28, -2], "ease_in_out_sine"),
      ]),
    },
  },
});
