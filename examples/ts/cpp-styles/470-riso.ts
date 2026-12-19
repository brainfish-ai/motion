import {
  ambientOcclusion,
  colorGrade,
  defineScene,
  key,
  mesh,
  riso,
  softShadows,
  track,
  type Instance,
  type Node,
} from "@motion-sdk/scene";

const MODEL = "/showcase/cpp-styles/470.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 470 — Risograph (Two-Drum Electric Cobalt & Vivid Raspberry Portrait)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Lowered slightly so facial features & striped collar sit cleanly matching LEFT!
nodes.portrait = { transform: { position: [0.15, 0.05, 0], scale: [1.08, 1.08, 1.08] } };

// --- Sculpted Neck, Prominent Striped High Collar & Shoulder ---
nodes.neck = {
  parent: "portrait",
  mesh: mesh({ cylinder: { radius: 0.66, height: 2.3, segments: 20 } }, { material: "skinShadowBlue" }),
  transform: { position: [0.05, -2.05, -0.1] },
};
nodes.shoulders = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 1.85, segments: 18 } }, { material: "inkCobalt" }),
  transform: { position: [-0.25, -3.45, -0.25], scale: [1.4, 0.68, 0.75] },
};
for (let c = 0; c < 6; c++) {
  nodes[`collar${c}`] = {
    parent: "portrait",
    mesh: mesh({ torus: { radius: 0.88 + c * 0.14, tube: 0.095 } }, { material: c % 2 === 0 ? "inkCobalt" : "skinIvory" }),
    transform: { position: [0.04, -2.18 - c * 0.2, 0.08], rotation: [14, 0, -6] },
  };
}

// --- Sculpted 3/4-Profile Head + Swept Layered Hair Curls (baked 470.glb!) ---
nodes.headRig = { parent: "portrait", transform: { position: [0.35, -0.05, 0], rotation: [0, 0, 0] } };
nodes.skull = {
  parent: "headRig",
  mesh: mesh(part("riso_head"), { material: "skinIvory" }),
  transform: { position: [0.15, 0.12, 0], scale: [1.06, 1.06, 1.06] },
};
// Swept voluminous electric cobalt hair curls extending wide left!
nodes.hairCurls = {
  parent: "headRig",
  mesh: mesh(part("riso_hair"), { material: "inkCobalt" }),
  transform: { position: [-0.22, 0.14, -0.08], scale: [1.32, 1.14, 1.08] },
};

// Crisp Sculpted Almond Eye + Tapered Blue Eyelid (Open -> Closed -> Open!)
nodes.eyeSclera = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.36, segments: 14 } }, { material: "eyeWhite" }),
  transform: { position: [1.2, 0.24, 0.96], scale: [1.22, 0.68, 0.45], rotation: [0, 24, -4] },
};
nodes.eyeIris = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.2, segments: 12 } }, { material: "inkCobalt" }),
  transform: { position: [1.38, 0.24, 1.12], scale: [0.95, 1.05, 0.38] },
};
nodes.eyeGlint = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.068, segments: 8 } }, { material: "eyeWhite" }),
  transform: { position: [1.45, 0.33, 1.2] },
};
nodes.eyelash = {
  parent: "headRig",
  mesh: mesh({ capsule: { radius: 0.036, length: 0.78 } }, { material: "inkCobaltDark" }),
  transform: { position: [1.22, 0.48, 1.08], rotation: [0, 24, 82] },
};
nodes.eyelid = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.42, segments: 14 } }, { material: "skinShadowBlue" }),
  transform: { position: [1.2, 0.56, 1.02], scale: [1.26, 0.42, 0.52], rotation: [0, 24, -6] },
};
nodes.eyebrow = {
  parent: "headRig",
  mesh: mesh({ capsule: { radius: 0.045, length: 0.8 } }, { material: "inkCobalt" }),
  transform: { position: [1.22, 0.86, 1.04], rotation: [0, 24, 74] },
};
nodes.lipUpper = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.21, segments: 12 } }, { material: "inkRaspberry" }),
  transform: { position: [1.66, -0.78, 0.3], scale: [1.28, 0.46, 0.8] },
};
nodes.lipLower = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.19, segments: 12 } }, { material: "inkRaspberry" }),
  transform: { position: [1.58, -0.98, 0.3], scale: [1.14, 0.48, 0.8] },
};
const freckles: Instance[] = [
  { position: [1.0, -0.32, 1.26], scale: [0.038, 0.038, 0.038] },
  { position: [1.18, -0.46, 1.24], scale: [0.034, 0.034, 0.034] },
  { position: [0.85, -0.42, 1.26], scale: [0.032, 0.032, 0.032] },
  { position: [1.1, -0.64, 1.2], scale: [0.038, 0.038, 0.038] },
];
nodes.freckles = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 1, segments: 6 } }, { material: "inkCobalt", instances: { list: freckles } }),
};

// --- Obliquely Angled Stepped Cylindrical Raspberry Headphone (baked riso_headphone) + 84 Fine Micro-Grille Dots! ---
nodes.headphoneRig = {
  parent: "headRig",
  transform: { position: [-0.55, -0.14, 1.26], rotation: [0, 32, -6] },
};
nodes.headband = {
  parent: "headphoneRig",
  mesh: mesh({ box: { size: [0.58, 2.35, 0.34] } }, { material: "inkRaspberry" }),
  transform: { position: [0, 1.95, -0.12] },
};
nodes.earcup = {
  parent: "headphoneRig",
  mesh: mesh(part("riso_headphone"), { material: "inkRaspberry" }),
  transform: { position: [0, 0, 0], scale: [1.36, 1.36, 1.35] },
};
// Delicate small magenta-tinted grille perforations inside central speaker circle
const grilleDots: Instance[] = [];
for (let ring = 0; ring < 4; ring++) {
  const count = ring === 0 ? 6 : ring === 1 ? 14 : ring === 2 ? 24 : 36;
  const rad = 0.14 + ring * 0.16;
  for (let d = 0; d < count; d++) {
    const a = (d / count) * Math.PI * 2;
    grilleDots.push({
      position: [Math.cos(a) * rad, Math.sin(a) * rad, 0.62],
      scale: [0.017, 0.017, 0.015],
    });
  }
}
nodes.grillePerfs = {
  parent: "headphoneRig",
  mesh: mesh({ sphere: { radius: 1, segments: 6 } }, { material: "inkRaspberryDark", instances: { list: grilleDots } }),
};
nodes.hpCable = {
  parent: "headphoneRig",
  mesh: mesh({ capsule: { radius: 0.055, length: 2.7 } }, { material: "inkRaspberry" }),
  transform: { position: [0, -2.3, -0.05], rotation: [0, 0, 8] },
};

// Delicate fine-wire pendant earring + 3 beads
nodes.earring = { parent: "headRig", transform: { position: [-0.08, -1.48, 1.65] } };
nodes.earOuterRing = {
  parent: "earring",
  mesh: mesh({ torus: { radius: 0.34, tube: 0.028 } }, { material: "inkCobalt" }),
  transform: { position: [0, -0.3, 0], rotation: [90, 0, 0] },
};
nodes.earInnerRing = {
  parent: "earring",
  mesh: mesh({ torus: { radius: 0.16, tube: 0.024 } }, { material: "inkRaspberry" }),
  transform: { position: [0, -0.3, 0.03], rotation: [90, 0, 0] },
};
for (const [dx, dy, tag] of [
  [-0.2, -0.74, "L"],
  [0.0, -0.84, "C"],
  [0.2, -0.74, "R"],
] as const) {
  nodes[`earDrop_${tag}`] = {
    parent: "earring",
    mesh: mesh({ sphere: { radius: 0.068, segments: 8 } }, { material: "inkCobalt" }),
    transform: { position: [dx, dy, 0.02] },
  };
}

// --- Sculpted Articulated Rounded Hand (baked riso_hand with 4 curved fingers — withdraws cleanly by 4.5s!) ---
nodes.hand = {
  parent: "portrait",
  transform: { position: [-0.85, -1.55, 2.25], rotation: [0, 12, -12] },
};
nodes.handMesh = {
  parent: "hand",
  mesh: mesh(part("riso_hand"), { material: "skinShadowBlue" }),
  transform: { position: [0, 0.35, 0], scale: [1.18, 1.18, 1.18] },
};

export default defineScene({
  camera: {
    position: [0.05, 0.08, 9.2],
    target: [0.0, 0.02, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#fff9df" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.35, strength: 0.72 }),
    lights: {
      amb: { ambient: { color: "#e6f0ff", intensity: 1.15 } },
      key: {
        directional: {
          direction: [-0.42, -0.45, -0.78],
          color: "#ffffff",
          intensity: 2.2,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.65, -0.2, -0.6],
          color: "#8ab8ff",
          intensity: 1.25,
        },
      },
    },
  },
  materials: {
    // Luminous lifted two-drum riso inks: saturated cobalt (#245BD5), vivid hot raspberry (#EC2E78), cool periwinkle skin (#9AB4F2)!
    skinIvory: { color: "#fdf8ec", roughness: 0.9 },
    skinShadowBlue: { color: "#9ab4f2", roughness: 0.9 },
    eyeWhite: { color: "#ffffff", emissive: "#fffef8", emissive_intensity: 0.35, unlit: true },
    inkCobalt: { color: "#2c64e4", emissive: "#163ca8", emissive_intensity: 0.25, roughness: 0.86 },
    inkCobaltDark: { color: "#1c48bc", roughness: 0.86 },
    inkRaspberry: { color: "#ee2e78", emissive: "#a81450", emissive_intensity: 0.24, roughness: 0.82 },
    inkRaspberryDark: { color: "#a81856", roughness: 0.84 },
  },
  nodes,
  post: {
    exposure: 0.72,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.56, radius: 0.78, bias: 0.028, power: 1.25, contactShadows: 0.4, contactLength: 0.46 }),
    grade: colorGrade({
      contrast: 1.12,
      saturation: 1.28,
      temperature: -0.05,
      shadows: "#2252d0",
      highlights: "#fffbe8",
      split: 0.22,
    }),
    stylise: {
      ...riso({
        paper: "#fff9df",
        ink_a: "#245bd5",
        offset_a: [-2.2, 1.0],
        ink_b: "#e82874",
        offset_b: [2.2, -1.0],
        overprint: 1.05,
        grain: 0.52,
        paperTexture: 0.28,
      }),
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Increased net leftward travel (~50px) & lowered final 4.5s head/eye height matching LEFT!
      headPos: track("headRig", "position", [
        key(0, [0.46, 0.02, 0]),
        key(1.5, [0.48, 0.0, 0], "ease_in_out_sine"),
        key(3.0, [-0.08, -0.34, 0], "ease_in_out_cubic"),
        key(4.5, [-0.42, -0.14, 0], "ease_in_out_cubic"),
        key(6.0, [0.46, 0.02, 0], "ease_in_out_cubic"),
      ]),
      headRot: track("headRig", "rotation", [
        key(0, [0, 3, -2]),
        key(1.5, [0, 5, -1], "ease_in_out_sine"),
        key(3.0, [6, -6, -6], "ease_in_out_cubic"),
        key(4.5, [-4, -8, 4], "ease_in_out_cubic"),
        key(6.0, [0, 3, -2], "ease_in_out_cubic"),
      ]),
      eyelidAnim: track("eyelid", "position", [
        key(0, [1.2, 0.56, 1.02]),
        key(1.5, [1.2, 0.56, 1.02]),
        key(2.5, [1.2, 0.24, 1.2], "ease_in_out_cubic"),
        key(3.3, [1.2, 0.24, 1.2]),
        key(4.1, [1.2, 0.56, 1.02], "ease_out_cubic"),
        key(6.0, [1.2, 0.56, 1.02]),
      ]),
      handPos: track("hand", "position", [
        key(0, [-0.88, -1.55, 2.25]),
        key(1.5, [-0.85, -1.48, 2.25], "ease_in_out_sine"),
        key(3.0, [-1.3, -1.85, 2.25], "ease_in_out_sine"),
        key(4.5, [-1.85, -6.5, 2.25], "ease_in_out_cubic"),
        key(6.0, [-0.88, -1.55, 2.25], "ease_in_out_cubic"),
      ]),
      earringSway: track("earring", "rotation", [
        key(0, [0, 0, 5]),
        key(1.5, [0, 0, -4], "ease_in_out_sine"),
        key(3.0, [0, 0, 10], "ease_in_out_sine"),
        key(4.5, [0, 0, -12], "ease_in_out_sine"),
        key(6.0, [0, 0, 5], "ease_in_out_sine"),
      ]),
    },
  },
});
