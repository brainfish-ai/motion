import {
  ambientOcclusion,
  colorGrade,
  defineScene,
  key,
  mesh,
  riso,
  softShadows,
  track,
  type Node,
} from "@motion-sdk/scene";

/**
 * 470 — Risograph (Two-Drum Cobalt & Fluorescent Pink Portrait)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `riso()` two-drum spot-colour overprint with independent plate
 * misregistration offsets, multiply overprint darkening, and Risograph paper
 * grain on a profile portrait with oversized pink headphones.
 */

const nodes: Record<string, Node> = {};

nodes.portrait = { transform: { position: [-0.6, -0.35, 0] } };

// Neck & striped collar
nodes.neck = {
  parent: "portrait",
  mesh: mesh({ cylinder: { radius: 0.72, height: 2.0, segments: 20 } }, { material: "skinPale" }),
  transform: { position: [0.35, -2.05, -0.1] },
};
for (let c = 0; c < 3; c++) {
  nodes[`collar${c}`] = {
    parent: "portrait",
    mesh: mesh({ torus: { radius: 0.98 + c * 0.16, tube: 0.09 } }, { material: "inkBlue" }),
    transform: { position: [0.2, -2.65 - c * 0.22, 0.05], rotation: [14, 0, -6] },
  };
}

// Sculpted profile head (facing right +X)
nodes.skull = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 1.72, segments: 32 } }, { material: "skinPale" }),
  transform: { position: [0.45, 0.25, 0], scale: [1.08, 1.24, 0.95] },
};
// Profile nose bridge, closed serene eyelid, eyebrow, and bright pink lips
nodes.nose = {
  parent: "portrait",
  mesh: mesh({ cone: { radius: 0.42, height: 1.05, segments: 12 } }, { material: "skinPale" }),
  transform: { position: [2.22, -0.05, 0.15], rotation: [0, 0, -78] },
};
nodes.eyelid = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 0.56 } }, { material: "inkBlueMid" }),
  transform: { position: [1.52, 0.36, 1.12], scale: [1.18, 0.46, 0.52], rotation: [0, 22, -8] },
};
nodes.eyebrow = {
  parent: "portrait",
  mesh: mesh({ capsule: { radius: 0.08, length: 0.78 } }, { material: "inkBlue" }),
  transform: { position: [1.58, 0.96, 1.12], rotation: [0, 20, 74] },
};
nodes.lipUpper = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 0.24 } }, { material: "inkPink" }),
  transform: { position: [2.05, -0.82, 0.36], scale: [1.3, 0.55, 0.85] },
};
nodes.lipLower = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 0.22 } }, { material: "inkPink" }),
  transform: { position: [1.96, -1.04, 0.36], scale: [1.15, 0.55, 0.85] },
};
nodes.beautyMark = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 0.055 } }, { material: "inkBlue" }),
  transform: { position: [1.32, -0.68, 1.38] },
};

// Voluminous sculpted cobalt-blue updo hair enveloping the back & top of the head
const hairLobes: Array<[number, number, number, number, [number, number, number]]> = [
  [-0.35, 2.25, -0.1, 1.85, [1.45, 0.85, 1.0]],
  [-1.75, 1.25, -0.25, 1.65, [1.1, 1.25, 0.95]],
  [-2.55, -0.15, -0.35, 1.45, [0.95, 1.35, 0.9]],
  [-2.15, -2.05, -0.35, 1.55, [1.1, 1.25, 0.9]],
  [0.75, 1.95, -0.05, 1.35, [1.25, 0.72, 0.95]],
];
hairLobes.forEach(([x, y, z, r, sc], i) => {
  nodes[`hair${i}`] = {
    parent: "portrait",
    mesh: mesh({ sphere: { radius: r, segments: 24 } }, { material: "inkBlue" }),
    transform: { position: [x, y, z], scale: sc },
  };
});

// Oversized fluorescent-pink circular headphones + headband + concentric acoustic rings
nodes.headband = {
  parent: "portrait",
  mesh: mesh({ box: { size: [0.76, 2.5, 0.45] } }, { material: "inkPink" }),
  transform: { position: [-0.35, 2.15, 1.38] },
};
nodes.earcup = {
  parent: "portrait",
  mesh: mesh({ cylinder: { radius: 1.58, height: 0.52, segments: 32 } }, { material: "inkPink" }),
  transform: { position: [-0.35, -0.15, 1.55], rotation: [90, 0, 0] },
};
for (let r = 0; r < 3; r++) {
  nodes[`cupRing${r}`] = {
    parent: "portrait",
    mesh: mesh({ torus: { radius: 0.52 + r * 0.42, tube: 0.045 } }, { material: "inkPinkLight" }),
    transform: { position: [-0.35, -0.15, 1.84], rotation: [90, 0, 0] },
  };
}

// Ornate dangling cobalt-blue medallion earring below earcup
nodes.earring = {
  parent: "portrait",
  transform: { position: [0.05, -1.35, 1.98] },
};
nodes.earringStem = {
  parent: "earring",
  mesh: mesh({ cylinder: { radius: 0.1, height: 0.65, segments: 10 } }, { material: "inkBlue" }),
  transform: { position: [0, 0.2, 0] },
};
nodes.earringRing = {
  parent: "earring",
  mesh: mesh({ torus: { radius: 0.48, tube: 0.09 } }, { material: "inkBlue" }),
  transform: { position: [0, -0.42, 0], rotation: [90, 0, 0] },
};
nodes.earringDrop = {
  parent: "earring",
  mesh: mesh({ sphere: { radius: 0.2 } }, { material: "inkBlue" }),
  transform: { position: [0, -0.42, 0], scale: [0.85, 1.35, 0.6] },
};

// Hand resting gently on the pink earcup with 4 pink manicured nails!
nodes.hand = {
  parent: "portrait",
  transform: { position: [-1.18, -1.75, 2.12], rotation: [0, 0, -10] },
};
nodes.palm = {
  parent: "hand",
  mesh: mesh({ rounded_box: { size: [1.55, 1.8, 0.55], radius: 0.24 } }, { material: "skinPale" }),
  transform: { position: [0, 0, 0] },
};
nodes.thumb = {
  parent: "hand",
  mesh: mesh({ capsule: { radius: 0.28, length: 0.85 } }, { material: "skinPale" }),
  transform: { position: [-0.88, 0.35, 0.08], rotation: [0, 0, 26] },
};
const fingerSpec: Array<[number, number, number]> = [
  [-0.45, 1.45, 1.15],
  [-0.08, 1.72, 1.45],
  [0.32, 1.62, 1.35],
  [0.68, 1.28, 1.05],
];
fingerSpec.forEach(([fx, fy, fl], i) => {
  nodes[`finger${i}`] = {
    parent: "hand",
    mesh: mesh({ capsule: { radius: 0.19, length: fl } }, { material: "skinPale" }),
    transform: { position: [fx, fy, 0.06], rotation: [0, 0, -6] },
  };
  nodes[`nail${i}`] = {
    parent: "hand",
    mesh: mesh({ sphere: { radius: 0.14 } }, { material: "inkPink" }),
    transform: { position: [fx + 0.06, fy + fl * 0.44, 0.24], scale: [0.9, 1.25, 0.4] },
  };
});

export default defineScene({
  camera: {
    position: [0.2, 0.0, 9.6],
    target: [0.0, -0.1, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#faf4dc" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.2, softness: 1.4, strength: 0.78 }),
    lights: {
      amb: { ambient: { color: "#f6f2e4", intensity: 0.78 } },
      key: {
        directional: {
          direction: [-0.45, -0.5, -0.75],
          color: "#ffffff",
          intensity: 1.95,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.65, -0.2, -0.6],
          color: "#e6e8ff",
          intensity: 0.55,
        },
      },
    },
  },
  materials: {
    skinPale: { color: "#dce8ff", roughness: 0.86 },
    inkBlue: { color: "#003eff", roughness: 0.82 },
    inkBlueMid: { color: "#2864ff", roughness: 0.82 },
    inkPink: { color: "#ff0858", roughness: 0.76 },
    inkPinkLight: { color: "#ff6ea0", roughness: 0.78 },
  },
  nodes,
  post: {
    exposure: 0.48,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.05, radius: 0.85, bias: 0.03, power: 1.35, contactShadows: 0.5, contactLength: 0.5 }),
    grade: colorGrade({
      contrast: 1.08,
      saturation: 1.28,
      temperature: 0.0,
      shadows: "#1048ec",
      highlights: "#fff8e0",
      split: 0.24,
    }),
    stylise: {
      ...riso({
        paper: "#fcf6de",
        ink_a: "#1250fc",
        offset_a: [-3.0, 1.4],
        ink_b: "#f81862",
        offset_b: [3.0, -1.4],
        overprint: 1.12,
        grain: 0.34,
        paperTexture: 0.24,
      }),
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      headGroove: track("portrait", "rotation", [
        key(0, [0, 0, -2]),
        key(1.5, [0, 4, 3], "ease_in_out_sine"),
        key(3.0, [0, -3, -2], "ease_in_out_sine"),
        key(4.5, [0, 4, 3], "ease_in_out_sine"),
        key(6.0, [0, 0, -2], "ease_in_out_sine"),
      ]),
      handTap: track("hand", "rotation", [
        key(0, [0, 0, -10]),
        key(1.5, [0, 0, -4], "ease_in_out_sine"),
        key(3.0, [0, 0, -12], "ease_in_out_sine"),
        key(4.5, [0, 0, -4], "ease_in_out_sine"),
        key(6.0, [0, 0, -10], "ease_in_out_sine"),
      ]),
      earringSway: track("earring", "rotation", [
        key(0, [0, 0, 5]),
        key(1.5, [0, 0, -7], "ease_in_out_sine"),
        key(3.0, [0, 0, 6], "ease_in_out_sine"),
        key(4.5, [0, 0, -7], "ease_in_out_sine"),
        key(6.0, [0, 0, 5], "ease_in_out_sine"),
      ]),
    },
  },
});
