import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  key,
  mesh,
  onTwos,
  softShadows,
  track,
  type Instance,
  type Node,
} from "@motion-sdk/scene";

const MODEL = "/showcase/cpp-styles/370.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 370 — Claymation (Circus Strongman)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Deep Ink-Blue Draped Circus Tent Backdrop (subtle burgundy accents, no rigid gold crossbar!) ---
for (let c = 0; c < 13; c++) {
  nodes[`curtain${c}`] = {
    mesh: mesh({ cylinder: { radius: 0.85, height: 12, segments: 12 } }, { material: c % 4 === 1 ? "tentBurgundy" : "tentMidnight", cast_shadows: false }),
    transform: { position: [-8.8 + c * 1.48, 1.4, -5.6] },
  };
}

// --- Deep Radial Burgundy & Ochre Big-Top Tent Canopy Overhead (revealed strongly at 4.5s!) ---
for (let r = 0; r < 16; r++) {
  const a = -72 + r * 9.6;
  const rad = (a * Math.PI) / 180;
  nodes[`radCanopy_${r}`] = {
    mesh: mesh({ cone: { radius: 1.5, height: 11.5, segments: 4 } }, { material: r % 2 === 0 ? "tentCrimson" : "tentOchre", cast_shadows: false }),
    transform: {
      position: [Math.sin(rad) * 4.4, 5.8, -2.0 + Math.cos(rad) * 1.2],
      rotation: [58, a, 0],
      scale: [0.9, 1.0, 0.16],
    },
  };
}

// --- Enlarged Softly Defocused Festoon Circus Bulbs with Warm Halos ---
const fairyBulbs: Instance[] = [];
const swagRibbons: Instance[] = [];
for (let b = 0; b < 23; b++) {
  const u = b / 22;
  const bx = -7.2 + u * 14.4;
  const by = 2.6 - Math.sin(u * Math.PI * 2) * 0.9;
  swagRibbons.push({
    position: [bx, by + 0.14, -3.9],
    rotation: [0, 0, -Math.cos(u * Math.PI * 2) * 22],
    scale: [0.72, 0.18, 0.06],
  });
  fairyBulbs.push({ position: [bx, by, -3.72], scale: [0.18, 0.18, 0.18] });
}
nodes.swagCord = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "fezRed", instances: { list: swagRibbons } }),
};
nodes.fairyLights = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "bulbGlow", instances: { list: fairyBulbs } }),
};

// --- Subtly Angled Theatrical Marquee Columns + Lower Sloping Stage Lip ---
const marqBulbs: Instance[] = [];
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`frame${s}`] = {
    mesh: mesh({ box: { size: [0.36, 12.0, 0.45] } }, { material: "goldFrame" }),
    transform: { position: [side * 4.95, 1.0, 2.1], rotation: [0, 0, side * 3.5] },
  };
  for (let m = 0; m < 8; m++) {
    marqBulbs.push({ position: [side * 4.82, -2.5 + m * 0.96, 2.38], scale: [0.18, 0.18, 0.18] });
  }
}
nodes.marqBulbs = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "bulbGlow", instances: { list: marqBulbs } }),
};
nodes.stageLip = {
  mesh: mesh({ box: { size: [14, 0.5, 2.2] } }, { material: "tentBurgundy" }),
  transform: { position: [0, -2.95, 1.9], rotation: [12, 0, 0] },
};

// --- Sculpted Claymation Strongman (SDF V-tapered torso, blended deltoid/bicep/tricep arms, knuckled fists, square-jaw head) ---
nodes.strongman = { transform: { position: [0, -1.95, 0] } };

// V-tapered SDF muscular torso + ivory/midnight singlet stripes
nodes.torso = {
  parent: "strongman",
  mesh: mesh(part("strongman_torso"), { material: "singletCream" }),
  transform: { position: [0, 0.72, 0], scale: [1.55, 1.48, 1.42] },
};
for (let st = -2; st <= 2; st++) {
  nodes[`singletStripe${st + 2}`] = {
    parent: "strongman",
    mesh: mesh({ box: { size: [0.3, 2.3, 2.3] } }, { material: "singletNavy" }),
    transform: { position: [st * 0.62, -0.02, 0.1] },
  };
}
// Exposed reddish-terracotta sculpted pecs & deep crimson piping straps
nodes.chestL = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 0.9, segments: 14 } }, { material: "claySkin" }),
  transform: { position: [-0.62, 1.72, 0.54], scale: [1.14, 0.72, 0.68] },
};
nodes.chestR = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 0.9, segments: 14 } }, { material: "claySkin" }),
  transform: { position: [0.62, 1.72, 0.54], scale: [1.14, 0.72, 0.68] },
};
nodes.neckTrim = {
  parent: "strongman",
  mesh: mesh({ torus: { radius: 1.0, tube: 0.095 } }, { material: "coralTrim" }),
  transform: { position: [0, 1.56, 1.04], rotation: [64, 0, 0], scale: [1.06, 1.0, 0.8] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`strap${s}`] = {
    parent: "strongman",
    mesh: mesh({ capsule: { radius: 0.18, length: 0.96 } }, { material: "coralTrim" }),
    transform: { position: [side * 1.18, 1.64, 1.02], rotation: [0, 0, side * 14] },
  };
  nodes[`btn${s}`] = {
    parent: "strongman",
    mesh: mesh({ cylinder: { radius: 0.14, height: 0.1, segments: 12 } }, { material: "goldFrame" }),
    transform: { position: [side * 1.08, 1.12, 1.32], rotation: [90, 0, 0] },
  };
}

// --- SDF-Sculpted Deltoid/Bicep/Tricep Arms + Tapered Forearms + Chunky Knuckled Fists (seamless joint bridge!) ---
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`arm${s}`] = {
    parent: "strongman",
    transform: { position: [side * 1.24, 1.88, 0.18], rotation: [0, 0, side * 6] },
  };
  nodes[`shoulderCap${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.62, segments: 12 } }, { material: "claySkin" }),
    transform: { position: [0, 0.04, 0], scale: [1.1, 0.94, 0.92] },
  };
  nodes[`upperArm${s}`] = {
    parent: `arm${s}`,
    mesh: mesh(part("strongman_arm"), { material: "claySkin" }),
    transform: { position: [side * 0.12, 0.02, 0], scale: [side * 1.38, 1.36, 1.3] },
  };
  nodes[`elbow${s}`] = {
    parent: `arm${s}`,
    transform: { position: [side * 1.56, 0.1, 0.12], rotation: [0, 0, side * 8] },
  };
  nodes[`elbowJoint${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ sphere: { radius: 0.44, segments: 10 } }, { material: "claySkin" }),
    transform: { position: [0, 0.06, 0] },
  };
  nodes[`forearm${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh(part("strongman_forearm"), { material: "claySkin" }),
    transform: { position: [0, 0.02, 0], scale: [side * 1.62, 1.55, 1.52] },
  };
  nodes[`wristband${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ cylinder: { radius: 0.44, height: 0.34, segments: 14 } }, { material: "singletNavy" }),
    transform: { position: [side * 0.04, 1.32, 0.04] },
  };
  nodes[`wristGold${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ cylinder: { radius: 0.47, height: 0.09, segments: 14 } }, { material: "goldFrame" }),
    transform: { position: [side * 0.04, 1.32, 0.04] },
  };
  nodes[`fist${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh(part("strongman_fist"), { material: "claySkin" }),
    transform: { position: [side * 0.04, 1.88, 0.06], scale: [side * 1.36, 1.36, 1.36] },
  };
}

// --- Sculpted Square-Jaw Claymation Head + Sweeping Curled Moustache + Animated Eyelids ---
nodes.head = { parent: "strongman", transform: { position: [0, 3.02, 0.36] } };
nodes.face = {
  parent: "head",
  mesh: mesh(part("strongman_head"), { material: "claySkin" }),
  transform: { position: [0, -0.05, 0], scale: [2.25, 2.25, 2.15] },
};
nodes.stache = {
  parent: "head",
  mesh: mesh(part("strongman_stache"), { material: "clayBlack" }),
  transform: { position: [0, -0.26, 1.02], scale: [2.45, 2.45, 2.3] },
};
nodes.mouth = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.44, segments: 12 } }, { material: "mouthDark" }),
  transform: { position: [0, -0.64, 0.88], scale: [1.15, 0.56, 0.44] },
};
nodes.teeth = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [0.68, 0.2, 0.18], radius: 0.05 } }, { material: "clayWhite" }),
  transform: { position: [0, -0.48, 1.05] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`cheek${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.38, segments: 12 } }, { material: "clayRosy" }),
    transform: { position: [side * 0.72, -0.06, 0.8], scale: [1.1, 0.82, 0.62] },
  };
  nodes[`eyeW${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.38, segments: 12 } }, { material: "clayWhite" }),
    transform: { position: [side * 0.4, 0.36, 0.82], scale: [0.88, 1.12, 0.62] },
  };
  nodes[`pupil${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.13, segments: 8 } }, { material: "clayBlack" }),
    transform: { position: [side * 0.36, 0.36, 1.07] },
  };
  nodes[`eyelid${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.42, segments: 12 } }, { material: "claySkin" }),
    transform: { position: [side * 0.4, 0.38, 0.86], scale: [0.98, 0.74, 0.72] },
  };
}
nodes.brow = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [1.78, 0.28, 0.44], radius: 0.1 } }, { material: "clayBlack" }),
  transform: { position: [0, 0.86, 0.88] },
};

// Detachable Ornate Red Fez (perched on head at 1.5s/3.0s -> launched onto massive inflated right bicep at 4.5s!)
nodes.fez = {
  parent: "strongman",
  transform: { position: [0.08, 4.18, 0.46], rotation: [0, 0, -10] },
};
nodes.fezBody = {
  parent: "fez",
  mesh: mesh(part("fez"), { material: "fezRed" }),
  transform: { position: [0, 0, 0], scale: [2.0, 1.9, 2.0] },
};
nodes.fezBand = {
  parent: "fez",
  mesh: mesh({ torus: { radius: 0.66, tube: 0.068 } }, { material: "goldFrame" }),
  transform: { position: [0, 0.08, 0] },
};
nodes.fezStar = {
  parent: "fez",
  mesh: mesh({ sphere: { radius: 0.13, segments: 8 } }, { material: "goldFrame" }),
  transform: { position: [0.06, 0.56, 0.62], scale: [1.3, 1.0, 0.4] },
};
nodes.fezTassel = {
  parent: "fez",
  mesh: mesh({ cone: { radius: 0.16, height: 0.52, segments: 8 } }, { material: "goldFrame" }),
  transform: { position: [-0.74, 0.52, 0.22], rotation: [0, 0, 26] },
};

export default defineScene({
  camera: {
    position: [0, 0.58, 7.1],
    target: [0, 0.45, 0],
    fov: 40,
  },
  environment: {
    background: { solid: "#0e152c" },
    fog: atmosphericFog({
      color: "#161d38",
      density: 0.01,
      height: 0.6,
      heightFalloff: 6.5,
      start: 8.5,
      maxOpacity: 0.2,
      shafts: 0.14,
      shaftColor: "#ffd284",
      anisotropy: 0.6,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.2, softness: 1.4, strength: 0.72 }),
    lights: {
      amb: { ambient: { color: "#886c82", intensity: 0.68 } },
      spot: {
        directional: {
          direction: [-0.22, -0.48, -0.84],
          color: "#ffebd0",
          intensity: 2.65,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [0.68, -0.18, 0.72],
          color: "#ffb478",
          intensity: 1.05,
        },
      },
    },
  },
  materials: {
    tentMidnight: { color: "#111b38", roughness: 0.97 },
    tentBurgundy: { color: "#281a38", roughness: 0.97 },
    tentCrimson: { color: "#761e30", roughness: 0.96 },
    tentOchre: { color: "#a8784c", roughness: 0.96 },
    goldFrame: { color: "#f0b438", roughness: 0.36, metalness: 0.42 },
    bulbGlow: { color: "#fff6d6", emissive: "#ffd878", emissive_intensity: 5.2, unlit: true },
    // Luminous warm peach-gold modelling clay (#ECA463) lifted ~0.8 EV so musculature glows warmly!
    claySkin: {
      color: "#f2aa68",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.95, scale: 28, contrast: 0.28, roughness_variation: 0.34 },
    },
    clayRosy: {
      color: "#e67c56",
      roughness: 0.94,
      surface: { pattern: "stucco", bump: 0.9, scale: 24, contrast: 0.24, roughness_variation: 0.32 },
    },
    clayWhite: {
      color: "#fbf4e6",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.65, scale: 22, contrast: 0.16, roughness_variation: 0.26 },
    },
    clayBlack: {
      color: "#1a1420",
      roughness: 0.95,
      surface: { pattern: "stucco", bump: 0.85, scale: 22, contrast: 0.2, roughness_variation: 0.26 },
    },
    mouthDark: { color: "#2c0e18", roughness: 0.96 },
    fezRed: {
      color: "#e2342c",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.82, scale: 22, contrast: 0.22, roughness_variation: 0.26 },
    },
    coralTrim: {
      color: "#ea4236",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.8, scale: 22, contrast: 0.2, roughness_variation: 0.26 },
    },
    singletCream: {
      color: "#f6ecd8",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.72, scale: 22, contrast: 0.18, roughness_variation: 0.24 },
    },
    singletNavy: {
      color: "#141b36",
      roughness: 0.95,
      surface: { pattern: "stucco", bump: 0.72, scale: 22, contrast: 0.18, roughness_variation: 0.24 },
    },
  },
  nodes,
  post: {
    exposure: 0.62,
    bloom: 0.42,
    bloom_threshold: 1.35,
    grain: 0.24,
    vignette: 0.34,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.72, radius: 0.68, bias: 0.026, power: 1.3, contactShadows: 0.46, contactLength: 0.42 }),
    grade: colorGrade({
      contrast: 1.08,
      saturation: 1.12,
      temperature: 0.12,
      shadows: "#28162c",
      highlights: "#ffe2a6",
      split: 0.24,
      lut: "kodak_warm",
      lutStrength: 0.36,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    ...onTwos(12),
    tracks: {
      // Closer low-angle portrait at 1.5s (~14% larger) -> dramatic upward tilt revealing radial tent ceiling at 4.5s!
      camPos: track("$camera", "position", [
        key(0, [0, 0.45, 8.85]),
        key(1.5, [0, 0.48, 8.8], "ease_in_out_sine"),
        key(3.0, [0.1, 0.62, 9.05], "ease_in_out_sine"),
        key(4.5, [0.22, 0.38, 9.6], "ease_in_out_cubic"),
        key(6.0, [0, 0.45, 8.85], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [0, 0.5, 0]),
        key(1.5, [0, 0.54, 0], "ease_in_out_sine"),
        key(3.0, [0.05, 0.72, 0], "ease_in_out_sine"),
        key(4.5, [0.35, 2.25, 0], "ease_in_out_cubic"),
        key(6.0, [0, 0.5, 0], "ease_in_out_cubic"),
      ]),
      // 1.5s symmetrical power-flex -> 3.0s modest left hand dip (~50px, elbow bent!) -> 4.5s extreme upper-right fist + inflated bicep!
      armLRot: track("armL", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [0, 0, -10], "ease_out_cubic"),
        key(3.0, [0, 0, 18], "ease_in_out_cubic"),
        key(4.5, [0, 0, 16], "ease_in_out_cubic"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
      elbowLRot: track("elbowL", "rotation", [
        key(0, [0, 0, -8]),
        key(1.5, [0, 0, -10], "ease_out_cubic"),
        key(3.0, [0, 0, 12], "ease_in_out_cubic"),
        key(4.5, [0, 0, 8], "ease_in_out_cubic"),
        key(6.0, [0, 0, -8], "ease_in_out_sine"),
      ]),
      armRRot: track("armR", "rotation", [
        key(0, [0, 0, 6]),
        key(1.5, [0, 0, 10], "ease_out_cubic"),
        key(3.0, [0, 0, 22], "ease_in_out_sine"),
        key(4.5, [0, 0, 44], "ease_out_cubic"),
        key(6.0, [0, 0, 6], "ease_in_out_sine"),
      ]),
      elbowRRot: track("elbowR", "rotation", [
        key(0, [0, 0, 8]),
        key(1.5, [0, 0, 10], "ease_out_cubic"),
        key(3.0, [0, 0, 12], "ease_in_out_sine"),
        key(4.5, [0, 0, -24], "ease_out_cubic"),
        key(6.0, [0, 0, 8], "ease_in_out_sine"),
      ]),
      upperArmRScale: track("upperArmR", "scale", [
        key(0, [1.38, 1.36, 1.3]),
        key(1.5, [1.44, 1.44, 1.32], "ease_out_cubic"),
        key(3.0, [1.42, 1.4, 1.3], "ease_in_out_sine"),
        key(4.5, [1.85, 2.08, 1.56], "ease_out_cubic"),
        key(6.0, [1.38, 1.36, 1.3], "ease_in_out_sine"),
      ]),
      headPos: track("head", "position", [
        key(0, [0, 3.02, 0.36]),
        key(1.5, [-0.04, 2.98, 0.38], "ease_in_out_sine"),
        key(3.0, [0.12, 3.08, 0.38], "ease_in_out_sine"),
        key(4.5, [-0.72, 2.66, 0.4], "ease_in_out_cubic"),
        key(6.0, [0, 3.02, 0.36], "ease_in_out_cubic"),
      ]),
      headRot: track("head", "rotation", [
        key(0, [0, 0, -2]),
        key(1.5, [-4, 6, 4], "ease_in_out_sine"),
        key(3.0, [6, -10, -8], "ease_in_out_cubic"),
        key(4.5, [-8, 16, 14], "ease_out_cubic"),
        key(6.0, [0, 0, -2], "ease_in_out_sine"),
      ]),
      // Fez launches off head onto top of giant inflated right bicep at 4.5s!
      fezPos: track("fez", "position", [
        key(0, [0.08, 4.18, 0.46]),
        key(1.5, [0.06, 4.14, 0.48], "ease_in_out_sine"),
        key(3.0, [0.18, 4.24, 0.48], "ease_in_out_sine"),
        key(4.5, [2.15, 4.65, 0.65], "ease_out_cubic"),
        key(6.0, [0.08, 4.18, 0.46], "ease_in_out_cubic"),
      ]),
      fezRot: track("fez", "rotation", [
        key(0, [0, 0, -10]),
        key(1.5, [0, 0, -8], "ease_in_out_sine"),
        key(3.0, [0, 0, -16], "ease_in_out_sine"),
        key(4.5, [10, 0, -28], "ease_out_cubic"),
        key(6.0, [0, 0, -10], "ease_in_out_cubic"),
      ]),
      // Eyes clamped shut at 1.5s & 4.5s, towering wide open in surprise at 3.0s!
      eyelidLPos: track("eyelidL", "position", [
        key(0, [-0.4, 0.36, 0.86]),
        key(1.5, [-0.4, 0.34, 0.88], "ease_out_cubic"),
        key(3.0, [-0.4, 0.72, 0.8], "ease_out_cubic"),
        key(4.5, [-0.4, 0.34, 0.88], "ease_out_cubic"),
        key(6.0, [-0.4, 0.36, 0.86], "ease_in_out_sine"),
      ]),
      eyelidRPos: track("eyelidR", "position", [
        key(0, [0.4, 0.36, 0.86]),
        key(1.5, [0.4, 0.34, 0.88], "ease_out_cubic"),
        key(3.0, [0.4, 0.72, 0.8], "ease_out_cubic"),
        key(4.5, [0.4, 0.34, 0.88], "ease_out_cubic"),
        key(6.0, [0.4, 0.36, 0.86], "ease_in_out_sine"),
      ]),
      mouthScale: track("mouth", "scale", [
        key(0, [1.1, 0.48, 0.44]),
        key(1.5, [1.2, 0.44, 0.44], "ease_in_out_sine"),
        key(3.0, [1.12, 1.38, 0.44], "ease_out_cubic"),
        key(4.5, [1.24, 0.56, 0.44], "ease_out_cubic"),
        key(6.0, [1.1, 0.48, 0.44], "ease_in_out_sine"),
      ]),
    },
  },
});
