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

/**
 * 470 — Risograph (Two-Drum Cobalt & Fluorescent Pink Portrait)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Shifted right & up and scaled up to match reference portrait crop & proportions!
nodes.portrait = { transform: { position: [0.35, 0.35, 0], scale: [1.14, 1.14, 1.14] } };

// --- Sculpted Neck, Striped Collar & Shoulder Silhouette ---
nodes.neck = {
  parent: "portrait",
  mesh: mesh({ cylinder: { radius: 0.68, height: 2.3, segments: 20 } }, { material: "skinIvory" }),
  transform: { position: [0.15, -2.05, -0.1] },
};
nodes.shoulders = {
  parent: "portrait",
  mesh: mesh({ sphere: { radius: 1.8, segments: 18 } }, { material: "skinShadowBlue" }),
  transform: { position: [-0.2, -3.55, -0.25], scale: [1.35, 0.65, 0.72] },
};
for (let c = 0; c < 5; c++) {
  nodes[`collar${c}`] = {
    parent: "portrait",
    mesh: mesh({ torus: { radius: 0.92 + c * 0.16, tube: 0.085 } }, { material: c % 2 === 0 ? "inkCobalt" : "inkRaspberry" }),
    transform: { position: [0.08, -2.42 - c * 0.22, 0.08], rotation: [14, 0, -6] },
  };
}

// --- Sculpted Profile Head (Defined Cheekbone, Nasal Bridge, Jaw & Projecting Chin!) ---
nodes.headRig = { parent: "portrait", transform: { position: [0.32, 0.2, 0], rotation: [0, 0, 0] } };
nodes.skull = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 1.66, segments: 28 } }, { material: "skinIvory" }),
  transform: { position: [0.1, 0.18, 0], scale: [1.06, 1.2, 0.94] },
};
nodes.cheekbone = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.72, segments: 16 } }, { material: "skinIvory" }),
  transform: { position: [0.98, -0.18, 0.96], scale: [1.05, 0.88, 0.76] },
};
nodes.jawChin = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.64, segments: 16 } }, { material: "skinShadowBlue" }),
  transform: { position: [1.18, -1.24, 0.18], scale: [1.22, 0.86, 0.78] },
};
nodes.noseBridge = {
  parent: "headRig",
  mesh: mesh({ capsule: { radius: 0.24, length: 0.78 } }, { material: "skinIvory" }),
  transform: { position: [1.62, 0.06, 0.18], rotation: [0, 0, 26] },
};
nodes.noseTip = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.24, segments: 12 } }, { material: "skinIvory" }),
  transform: { position: [1.88, -0.26, 0.18], scale: [1.12, 0.86, 0.82] },
};

// Expressive Almond Eye: Visible Sclera + Cobalt Iris + White Glint + Animated Eyelid (Open -> Closed -> Open Upward!)
nodes.eyeSclera = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.44, segments: 14 } }, { material: "eyeWhite" }),
  transform: { position: [1.26, 0.34, 1.06], scale: [1.26, 0.72, 0.48], rotation: [0, 22, -4] },
};
nodes.eyeIris = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.24, segments: 12 } }, { material: "inkCobalt" }),
  transform: { position: [1.46, 0.34, 1.24], scale: [0.95, 1.05, 0.4] },
};
nodes.eyeGlint = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.075, segments: 8 } }, { material: "eyeWhite" }),
  transform: { position: [1.54, 0.44, 1.32] },
};
nodes.eyelash = {
  parent: "headRig",
  mesh: mesh({ capsule: { radius: 0.065, length: 0.88 } }, { material: "inkCobaltDark" }),
  transform: { position: [1.28, 0.62, 1.18], rotation: [0, 22, 82] },
};
// Animated closing eyelid (lifted open at 1.5s & 4.5s, lowered closed over eye at 3.0s!)
nodes.eyelid = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.49, segments: 14 } }, { material: "skinShadowBlue" }),
  transform: { position: [1.26, 0.72, 1.12], scale: [1.28, 0.46, 0.56], rotation: [0, 22, -6] },
};
nodes.eyebrow = {
  parent: "headRig",
  mesh: mesh({ capsule: { radius: 0.075, length: 0.88 } }, { material: "inkCobalt" }),
  transform: { position: [1.28, 1.02, 1.14], rotation: [0, 22, 74] },
};

// Shaped raspberry lips & under-eye freckles
nodes.lipUpper = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.24, segments: 12 } }, { material: "inkRaspberry" }),
  transform: { position: [1.82, -0.82, 0.36], scale: [1.35, 0.52, 0.85] },
};
nodes.lipLower = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 0.22, segments: 12 } }, { material: "inkRaspberry" }),
  transform: { position: [1.74, -1.04, 0.36], scale: [1.18, 0.54, 0.85] },
};
const freckles: Instance[] = [
  { position: [1.05, -0.35, 1.38], scale: [0.05, 0.05, 0.05] },
  { position: [1.24, -0.52, 1.36], scale: [0.045, 0.045, 0.045] },
  { position: [0.88, -0.48, 1.38], scale: [0.04, 0.04, 0.04] },
  { position: [1.15, -0.74, 1.32], scale: [0.055, 0.055, 0.055] },
];
nodes.freckles = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 1, segments: 6 } }, { material: "inkCobalt", instances: { list: freckles } }),
};

// --- 11 Layered Overlapping Ultramarine-Cobalt Hair Curls & Segmented Rear Braid ---
const hairCurls: Array<[number, number, number, number, [number, number, number], string]> = [
  [0.55, 1.95, 0.15, 1.18, [1.25, 0.72, 0.92], "inkCobaltLight"],
  [-0.45, 2.24, -0.05, 1.48, [1.38, 0.78, 0.96], "inkCobalt"],
  [-1.55, 1.72, -0.15, 1.26, [1.18, 0.95, 0.92], "inkCobaltLight"],
  [-2.25, 0.72, -0.22, 1.18, [1.05, 1.1, 0.9], "inkCobalt"],
  [-2.58, -0.45, -0.25, 1.08, [0.95, 1.12, 0.88], "inkCobaltLight"],
  [-2.35, -1.55, -0.26, 1.02, [0.95, 1.08, 0.88], "inkCobalt"],
  [-1.95, -2.55, -0.28, 0.96, [0.98, 1.05, 0.85], "inkCobaltLight"],
  [-1.35, 1.25, 0.55, 0.88, [1.12, 0.78, 0.76], "inkCobalt"],
  [-0.08, 1.68, 0.86, 0.82, [1.18, 0.62, 0.68], "inkCobaltLight"],
  [0.98, 1.56, 0.68, 0.72, [1.22, 0.56, 0.65], "inkCobalt"],
  [-1.55, -0.85, 0.45, 0.92, [0.95, 1.05, 0.76], "inkCobalt"],
];
hairCurls.forEach(([x, y, z, r, sc, mat], i) => {
  nodes[`curl_${i}`] = {
    parent: "headRig",
    mesh: mesh({ sphere: { radius: r, segments: 14 } }, { material: mat }),
    transform: { position: [x, y, z], scale: sc },
  };
});

// --- Dimensional Raspberry-Pink Headphones with Stepped Housing, Cable & 36-Dot Perforated Grille! ---
nodes.headband = {
  parent: "headRig",
  mesh: mesh({ box: { size: [0.72, 2.5, 0.42] } }, { material: "inkRaspberry" }),
  transform: { position: [-0.52, 2.1, 1.32] },
};
nodes.earcupOuter = {
  parent: "headRig",
  mesh: mesh({ cylinder: { radius: 1.52, height: 0.44, segments: 28 } }, { material: "inkRaspberry" }),
  transform: { position: [-0.52, -0.08, 1.48], rotation: [90, 0, 0] },
};
nodes.earcupStep = {
  parent: "headRig",
  mesh: mesh({ cylinder: { radius: 1.18, height: 0.24, segments: 24 } }, { material: "inkRaspberryLight" }),
  transform: { position: [-0.52, -0.08, 1.72], rotation: [90, 0, 0] },
};
// 36 discrete dark acoustic grille perforations (revealed cleanly when hand exits at 4.5s!)
const grilleDots: Instance[] = [];
for (let ring = 0; ring < 3; ring++) {
  const count = ring === 0 ? 6 : ring === 1 ? 12 : 18;
  const rad = 0.26 + ring * 0.34;
  for (let d = 0; d < count; d++) {
    const a = (d / count) * Math.PI * 2;
    grilleDots.push({
      position: [-0.52 + Math.cos(a) * rad, -0.08 + Math.sin(a) * rad, 1.87],
      scale: [0.068, 0.068, 0.03],
    });
  }
}
nodes.grillePerfs = {
  parent: "headRig",
  mesh: mesh({ sphere: { radius: 1, segments: 6 } }, { material: "inkCobaltDark", instances: { list: grilleDots } }),
};
nodes.hpCable = {
  parent: "headRig",
  mesh: mesh({ capsule: { radius: 0.065, length: 2.8 } }, { material: "inkCobalt" }),
  transform: { position: [-0.52, -2.5, 1.42], rotation: [0, 0, 8] },
};

// --- Intricate Pendant Earring with Nested Ring & 3 Dangling Drops ---
nodes.earring = { parent: "headRig", transform: { position: [-0.1, -1.45, 1.88] } };
nodes.earStem = {
  parent: "earring",
  mesh: mesh({ cylinder: { radius: 0.065, height: 0.56, segments: 10 } }, { material: "inkCobalt" }),
  transform: { position: [0, 0.18, 0] },
};
nodes.earOuterRing = {
  parent: "earring",
  mesh: mesh({ torus: { radius: 0.42, tube: 0.055 } }, { material: "inkCobalt" }),
  transform: { position: [0, -0.34, 0], rotation: [90, 0, 0] },
};
nodes.earInnerRing = {
  parent: "earring",
  mesh: mesh({ torus: { radius: 0.2, tube: 0.04 } }, { material: "inkRaspberry" }),
  transform: { position: [0, -0.34, 0.04], rotation: [90, 0, 0] },
};
for (const [dx, dy, tag] of [
  [-0.24, -0.84, "L"],
  [0.0, -0.96, "C"],
  [0.24, -0.84, "R"],
] as const) {
  nodes[`earDrop_${tag}`] = {
    parent: "earring",
    mesh: mesh({ cone: { radius: 0.095, height: 0.34, segments: 8 } }, { material: "inkCobalt" }),
    transform: { position: [dx, dy, 0.02], rotation: [0, 0, 180] },
  };
}

// --- Sculpted Tapered Hand (Presses Headphone at 1.5s & 3.0s, COMPLETELY EXITS FRAME BY 4.5s!) ---
nodes.hand = {
  parent: "portrait",
  transform: { position: [-1.02, -1.35, 2.25], rotation: [0, 0, -10] },
};
nodes.wrist = {
  parent: "hand",
  mesh: mesh({ capsule: { radius: 0.46, length: 1.8 } }, { material: "skinIvory" }),
  transform: { position: [-0.22, -1.45, -0.04], rotation: [0, 0, 8] },
};
nodes.palm = {
  parent: "hand",
  mesh: mesh({ sphere: { radius: 0.88, segments: 14 } }, { material: "skinIvory" }),
  transform: { position: [0, 0, 0], scale: [0.95, 1.15, 0.45] },
};
nodes.thumb = {
  parent: "hand",
  mesh: mesh({ capsule: { radius: 0.22, length: 0.85 } }, { material: "skinIvory" }),
  transform: { position: [-0.82, 0.38, 0.08], rotation: [0, 0, 28] },
};
const fingerSpec: Array<[number, number, number, number]> = [
  [-0.44, 1.38, 1.08, 4],
  [-0.08, 1.72, 1.4, -2],
  [0.28, 1.64, 1.32, -8],
  [0.62, 1.24, 0.98, -14],
];
fingerSpec.forEach(([fx, fy, fl, rot], i) => {
  nodes[`finger${i}`] = {
    parent: "hand",
    mesh: mesh({ cone: { radius: 0.19, height: fl, segments: 10 } }, { material: "skinIvory" }),
    transform: { position: [fx, fy, 0.06], rotation: [0, 0, rot] },
  };
  nodes[`nail${i}`] = {
    parent: "hand",
    mesh: mesh({ sphere: { radius: 0.11, segments: 8 } }, { material: "inkRaspberry" }),
    transform: { position: [fx - Math.sin((rot * Math.PI) / 180) * fl * 0.42, fy + fl * 0.42, 0.18], scale: [0.85, 1.25, 0.4] },
  };
});

export default defineScene({
  camera: {
    position: [0.1, 0.15, 9.2],
    target: [0.05, 0.1, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#fff9e1" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.2, softness: 1.4, strength: 0.78 }),
    lights: {
      amb: { ambient: { color: "#eef2fc", intensity: 0.86 } },
      key: {
        directional: {
          direction: [-0.4, -0.45, -0.8],
          color: "#ffffff",
          intensity: 2.05,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.65, -0.2, -0.6],
          color: "#8ab8ff",
          intensity: 0.82,
        },
      },
    },
  },
  materials: {
    // True two-ink riso palette: luminous ultramarine cobalt, vivid raspberry pink, warm ivory & cool periwinkle skin shadows!
    skinIvory: { color: "#fff8e4", roughness: 0.86 },
    skinShadowBlue: { color: "#90b4f2", roughness: 0.88 },
    eyeWhite: { color: "#ffffff", emissive: "#fffef8", emissive_intensity: 0.35, unlit: true },
    inkCobalt: { color: "#1d56d8", roughness: 0.82 },
    inkCobaltLight: { color: "#487ee8", roughness: 0.84 },
    inkCobaltDark: { color: "#103ba8", roughness: 0.82 },
    inkRaspberry: { color: "#ea2476", roughness: 0.76 },
    inkRaspberryLight: { color: "#ff62a2", roughness: 0.78 },
  },
  nodes,
  post: {
    exposure: 0.4,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.85, radius: 0.82, bias: 0.03, power: 1.3, contactShadows: 0.48, contactLength: 0.48 }),
    grade: colorGrade({
      contrast: 1.12,
      saturation: 1.2,
      temperature: -0.02,
      shadows: "#1d50d6",
      highlights: "#fffbe6",
      split: 0.24,
    }),
    stylise: {
      ...riso({
        paper: "#fff9e1",
        ink_a: "#1c54d8",
        offset_a: [-2.6, 1.2],
        ink_b: "#ea2476",
        offset_b: [2.6, -1.2],
        overprint: 1.1,
        grain: 0.46,
        paperTexture: 0.24,
      }),
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Head pitch/yaw & horizontal nose excursion: 1.5s forward-right -> 3.0s dipped -> 4.5s lifted & rotated upward!
      headPos: track("headRig", "position", [
        key(0, [0.42, 0.24, 0]),
        key(1.5, [0.44, 0.24, 0], "ease_in_out_sine"),
        key(3.0, [0.06, -0.22, 0], "ease_in_out_cubic"),
        key(4.5, [-0.04, 0.36, 0], "ease_in_out_cubic"),
        key(6.0, [0.42, 0.24, 0], "ease_in_out_cubic"),
      ]),
      headRot: track("headRig", "rotation", [
        key(0, [0, 3, -2]),
        key(1.5, [0, 5, -1], "ease_in_out_sine"),
        key(3.0, [6, -6, -7], "ease_in_out_cubic"),
        key(4.5, [-8, -6, 10], "ease_in_out_cubic"),
        key(6.0, [0, 3, -2], "ease_in_out_cubic"),
      ]),
      // Eye: OPEN at 1.5s -> CLOSED at 3.0s -> OPEN looking upward at 4.5s!
      eyelidAnim: track("eyelid", "position", [
        key(0, [1.26, 0.62, 1.06]),
        key(1.5, [1.26, 0.62, 1.06]),
        key(2.5, [1.26, 0.34, 1.28], "ease_in_out_cubic"),
        key(3.3, [1.26, 0.34, 1.28]),
        key(4.1, [1.26, 0.64, 1.06], "ease_out_cubic"),
        key(6.0, [1.26, 0.62, 1.06]),
      ]),
      // Hand pressed on headphone at 1.5s & 3.0s -> WITHDRAWS COMPLETELY OUT OF FRAME BY 4.5s exposing perforated grille!
      handPos: track("hand", "position", [
        key(0, [-0.95, -1.35, 2.25]),
        key(1.5, [-0.92, -1.28, 2.25], "ease_in_out_sine"),
        key(3.0, [-1.25, -1.65, 2.25], "ease_in_out_sine"),
        key(4.5, [-1.85, -6.2, 2.25], "ease_in_out_cubic"),
        key(6.0, [-0.95, -1.35, 2.25], "ease_in_out_cubic"),
      ]),
      earringSway: track("earring", "rotation", [
        key(0, [0, 0, 5]),
        key(1.5, [0, 0, -4], "ease_in_out_sine"),
        key(3.0, [0, 0, 10], "ease_in_out_sine"),
        key(4.5, [0, 0, -14], "ease_in_out_sine"),
        key(6.0, [0, 0, 5], "ease_in_out_sine"),
      ]),
    },
  },
});
