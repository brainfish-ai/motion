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

/**
 * 370 — Claymation (Circus Strongman)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Midnight-blue & burgundy draped circus tent backdrop ---
for (let c = 0; c < 13; c++) {
  nodes[`curtain${c}`] = {
    mesh: mesh({ cylinder: { radius: 0.78, height: 11, segments: 12 } }, { material: c % 2 === 0 ? "tentMidnight" : "tentBurgundy" }),
    transform: { position: [-8.4 + c * 1.4, 1.5, -5.4] },
  };
}

// --- Radial Striped Big-Top Tent Canopy Overhead (seamless pitched circus ceiling revealed at 4.5s!) ---
for (let r = 0; r < 14; r++) {
  const x = -9.1 + r * 1.4;
  nodes[`radCanopy_${r}`] = {
    mesh: mesh({ box: { size: [1.42, 0.18, 8.8] } }, { material: r % 2 === 0 ? "tentCrimson" : "tentCream" }),
    transform: {
      position: [x, 5.75, -1.2],
      rotation: [26, (x / 10) * -22, 0],
    },
  };
}
nodes.canopyTrim = {
  mesh: mesh({ box: { size: [18, 0.34, 0.3] } }, { material: "goldFrame" }),
  transform: { position: [0, 4.18, -4.4] },
};

// --- Dense Festoon Circus Bulbs (27 small warm glowing bulbs along crimson swags) ---
const fairyBulbs: Instance[] = [];
const swagRibbons: Instance[] = [];
for (let b = 0; b < 27; b++) {
  const u = b / 26;
  const bx = -7.2 + u * 14.4;
  const by = 2.55 - Math.sin(u * Math.PI * 2) * 0.85;
  swagRibbons.push({
    position: [bx, by + 0.12, -3.7],
    rotation: [0, 0, -Math.cos(u * Math.PI * 2) * 22],
    scale: [0.64, 0.16, 0.06],
  });
  fairyBulbs.push({ position: [bx, by, -3.55], scale: [0.105, 0.105, 0.105] });
}
nodes.swagCord = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "fezRed", instances: { list: swagRibbons } }),
};
nodes.fairyLights = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "bulbGlow", instances: { list: fairyBulbs } }),
};

// --- Narrower Peripheral Marquee Columns (~50% slimmer, cropped naturally at screen edges!) ---
const marqBulbs: Instance[] = [];
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`frame${s}`] = {
    mesh: mesh({ box: { size: [0.34, 11.5, 0.42] } }, { material: "goldFrame" }),
    transform: { position: [side * 5.25, 1.1, 2.2] },
  };
  for (let m = 0; m < 8; m++) {
    marqBulbs.push({ position: [side * 5.12, -2.5 + m * 0.96, 2.46], scale: [0.16, 0.16, 0.16] });
  }
}
nodes.marqBulbs = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "bulbGlow", instances: { list: marqBulbs } }),
};

// --- Sculpted Claymation Strongman ---
nodes.strongman = { transform: { position: [0, -1.85, 0] } };

// Tapered navy/ivory striped singlet with deep curved coral-red neckline & exposed muscular chest
nodes.torso = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 1.82, segments: 20 } }, { material: "singletCream" }),
  transform: { position: [0, 0.42, 0], scale: [1.14, 1.24, 0.78] },
};
for (let st = -2; st <= 2; st++) {
  nodes[`singletStripe${st + 2}`] = {
    parent: "strongman",
    mesh: mesh({ box: { size: [0.35, 2.55, 2.86] } }, { material: "singletNavy" }),
    transform: { position: [st * 0.7, 0.08, 0.06] },
  };
}
// Exposed peach-clay sculpted pecs & deep curved coral piping collar!
nodes.chestL = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 0.96, segments: 16 } }, { material: "claySkin" }),
  transform: { position: [-0.64, 1.72, 0.44], scale: [1.16, 0.76, 0.74] },
};
nodes.chestR = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 0.96, segments: 16 } }, { material: "claySkin" }),
  transform: { position: [0.64, 1.72, 0.44], scale: [1.16, 0.76, 0.74] },
};
nodes.neckTrim = {
  parent: "strongman",
  mesh: mesh({ torus: { radius: 1.05, tube: 0.1 } }, { material: "coralTrim" }),
  transform: { position: [0, 1.56, 1.06], rotation: [64, 0, 0], scale: [1.08, 1.0, 0.82] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`strap${s}`] = {
    parent: "strongman",
    mesh: mesh({ capsule: { radius: 0.2, length: 0.98 } }, { material: "coralTrim" }),
    transform: { position: [side * 1.22, 1.66, 1.04], rotation: [0, 0, side * 14] },
  };
  nodes[`btn${s}`] = {
    parent: "strongman",
    mesh: mesh({ cylinder: { radius: 0.16, height: 0.1, segments: 12 } }, { material: "goldFrame" }),
    transform: { position: [side * 1.12, 1.12, 1.38], rotation: [90, 0, 0] },
  };
}

// --- Articulated Overlapping Muscular Arms & 4-Finger Curled Clay Fists ---
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`arm${s}`] = {
    parent: "strongman",
    transform: { position: [side * 1.76, 1.84, 0.12], rotation: [0, 0, side * 10] },
  };
  nodes[`deltoid${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.78, segments: 14 } }, { material: "claySkin" }),
    transform: { position: [side * 0.22, 0.12, 0.08], scale: [1.18, 0.94, 0.88] },
  };
  // Layered sculpted bicep + tricep bulge (asymmetric peak, NOT a single smooth sphere!)
  nodes[`bicep${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.96, segments: 14 } }, { material: "claySkin" }),
    transform: { position: [side * 1.12, 0.34, 0.16], scale: [1.14, 1.06, 0.86] },
  };
  nodes[`bicepPeak${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.58, segments: 12 } }, { material: "claySkin" }),
    transform: { position: [side * 1.08, 0.82, 0.28], scale: [1.15, 0.82, 0.78] },
  };
  nodes[`tricep${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.64, segments: 12 } }, { material: "clayShadow" }),
    transform: { position: [side * 1.28, -0.22, 0.06], scale: [1.22, 0.76, 0.78] },
  };
  // Forearm pivot for independent elbow bend!
  nodes[`elbow${s}`] = {
    parent: `arm${s}`,
    transform: { position: [side * 1.98, 0.12, 0.18], rotation: [0, 0, side * 14] },
  };
  nodes[`forearm${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ capsule: { radius: 0.48, length: 1.12 } }, { material: "claySkin" }),
    transform: { position: [side * 0.1, 0.74, 0], scale: [1.04, 1.0, 0.9] },
  };
  nodes[`wristband${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ cylinder: { radius: 0.52, height: 0.34, segments: 14 } }, { material: "singletNavy" }),
    transform: { position: [side * 0.12, 1.38, 0] },
  };
  nodes[`wristGold${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ cylinder: { radius: 0.55, height: 0.09, segments: 14 } }, { material: "goldFrame" }),
    transform: { position: [side * 0.12, 1.38, 0] },
  };
  // Articulated 4-finger curled fist + thumb!
  nodes[`palm${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ sphere: { radius: 0.52, segments: 12 } }, { material: "claySkin" }),
    transform: { position: [side * 0.12, 1.96, 0.04], scale: [1.08, 0.92, 0.88] },
  };
  for (let fi = 0; fi < 4; fi++) {
    nodes[`finger_${s}_${fi}`] = {
      parent: `elbow${s}`,
      mesh: mesh({ capsule: { radius: 0.15, length: 0.36 } }, { material: "claySkin" }),
      transform: {
        position: [side * (0.04 + (fi - 1.5) * 0.25), 2.18, 0.36],
        rotation: [72, 0, side * -8],
      },
    };
  }
  nodes[`thumb_${s}`] = {
    parent: `elbow${s}`,
    mesh: mesh({ capsule: { radius: 0.16, length: 0.42 } }, { material: "claySkin" }),
    transform: { position: [-side * 0.36, 1.94, 0.46], rotation: [18, 0, side * 78] },
  };
}

// --- Expressive Sculpted Clay Head with Broad Jaw, Layered Cheeks, Animated Eyelids & Ornate Fez ---
nodes.head = { parent: "strongman", transform: { position: [0, 3.05, 0.3] } };
nodes.face = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 1.06, segments: 18 } }, { material: "claySkin" }),
  transform: { scale: [1.18, 1.06, 0.94] },
};
nodes.jaw = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [1.72, 0.92, 1.1], radius: 0.38 } }, { material: "claySkin" }),
  transform: { position: [0.04, -0.62, 0.26] },
};
nodes.mouth = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.46, segments: 12 } }, { material: "mouthDark" }),
  transform: { position: [0, -0.62, 0.86], scale: [1.15, 0.6, 0.45] },
};
nodes.teeth = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [0.72, 0.2, 0.18], radius: 0.05 } }, { material: "clayWhite" }),
  transform: { position: [0, -0.46, 1.04] },
};
nodes.tongue = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.26, segments: 10 } }, { material: "coralTrim" }),
  transform: { position: [0, -0.78, 1.0], scale: [1.0, 0.55, 0.45] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`hairSide${s}`] = {
    parent: "head",
    mesh: mesh({ capsule: { radius: 0.26, length: 0.88 } }, { material: "clayBlack" }),
    transform: { position: [side * 1.02, 0.46, 0.28], rotation: [0, 0, side * 14] },
  };
  nodes[`cheek${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.42, segments: 12 } }, { material: "clayRosy" }),
    transform: { position: [side * 0.76, -0.06, 0.8], scale: [1.12, 0.84, 0.65] },
  };
  nodes[`eyeW${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.4, segments: 12 } }, { material: "clayWhite" }),
    transform: { position: [side * 0.42, 0.36, 0.82], scale: [0.88, 1.08, 0.62] },
  };
  nodes[`pupil${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.14, segments: 8 } }, { material: "clayBlack" }),
    transform: { position: [side * 0.38, 0.36, 1.08] },
  };
  // Animated sculpted clay eyelids (squeezed shut at 1.5s & 4.5s, wide open at 3.0s!)
  nodes[`eyelid${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.43, segments: 12 } }, { material: "claySkin" }),
    transform: { position: [side * 0.42, 0.48, 0.86], scale: [0.95, 0.62, 0.68] },
  };
  nodes[`stache${s}`] = {
    parent: "head",
    mesh: mesh({ capsule: { radius: 0.27, length: 1.0 } }, { material: "clayBlack" }),
    transform: { position: [side * 0.68, -0.22, 1.04], rotation: [0, 0, side * -78] },
  };
  nodes[`stacheCurl${s}`] = {
    parent: "head",
    mesh: mesh({ cone: { radius: 0.22, height: 0.56, segments: 8 } }, { material: "clayBlack" }),
    transform: { position: [side * 1.32, 0.04, 1.02], rotation: [0, 0, side * -28] },
  };
}
nodes.brow = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [1.82, 0.28, 0.45], radius: 0.1 } }, { material: "clayBlack" }),
  transform: { position: [0, 0.86, 0.9] },
};
nodes.nose = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.34, segments: 12 } }, { material: "clayRosy" }),
  transform: { position: [0.05, 0.08, 1.18], scale: [0.98, 1.14, 0.92] },
};

// Ornate Red Fez with Gold Band, Crescent Emblem & Dangling Tassel!
nodes.fez = {
  parent: "head",
  transform: { position: [0.1, 1.48, 0.12], rotation: [0, 0, -10] },
};
nodes.fezBody = {
  parent: "fez",
  mesh: mesh({ cylinder: { radius: 0.68, height: 1.05, segments: 18 } }, { material: "fezRed" }),
  transform: { position: [0, 0, 0] },
};
nodes.fezBand = {
  parent: "fez",
  mesh: mesh({ torus: { radius: 0.72, tube: 0.075 } }, { material: "goldFrame" }),
  transform: { position: [0, -0.44, 0] },
};
nodes.fezCrescent = {
  parent: "fez",
  mesh: mesh({ torus: { radius: 0.22, tube: 0.065 } }, { material: "goldFrame" }),
  transform: { position: [0.06, 0.06, 0.68], rotation: [90, 0, 18] },
};
nodes.fezTasselCord = {
  parent: "fez",
  mesh: mesh({ capsule: { radius: 0.045, length: 0.72 } }, { material: "goldFrame" }),
  transform: { position: [-0.66, 0.22, 0.18], rotation: [0, 0, 32] },
};
nodes.fezTassel = {
  parent: "fez",
  mesh: mesh({ cone: { radius: 0.16, height: 0.44, segments: 8 } }, { material: "goldFrame" }),
  transform: { position: [-0.86, -0.18, 0.22], rotation: [0, 0, 18] },
};

export default defineScene({
  camera: {
    position: [0, 0.6, 10.2],
    target: [0, 0.55, 0],
    fov: 40,
  },
  environment: {
    background: { solid: "#10162c" },
    fog: atmosphericFog({
      color: "#1b1c36",
      density: 0.016,
      height: 0.5,
      heightFalloff: 6.0,
      start: 7.5,
      maxOpacity: 0.28,
      shafts: 0.18,
      shaftColor: "#ffda98",
      anisotropy: 0.64,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.6, softness: 1.5, strength: 0.84 }),
    lights: {
      amb: { ambient: { color: "#685878", intensity: 0.46 } },
      spot: {
        directional: {
          direction: [-0.22, -0.52, -0.82],
          color: "#ffe8bc",
          intensity: 2.75,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [0.65, -0.15, 0.75],
          color: "#ffb472",
          intensity: 0.92,
        },
      },
    },
  },
  materials: {
    tentMidnight: { color: "#121b38", roughness: 0.96 },
    tentBurgundy: { color: "#36142a", roughness: 0.96 },
    tentCrimson: { color: "#761c2e", roughness: 0.95 },
    tentCream: { color: "#a88878", roughness: 0.95 },
    goldFrame: { color: "#e6ae2c", roughness: 0.34, metalness: 0.46 },
    bulbGlow: { color: "#fff8d8", emissive: "#ffe48c", emissive_intensity: 3.4, unlit: true },
    // Luminous peach-apricot handcrafted clay with strong granular surface relief!
    claySkin: {
      color: "#f2ae70",
      roughness: 0.94,
      surface: { pattern: "stucco", bump: 1.0, scale: 22, contrast: 0.28, roughness_variation: 0.34 },
    },
    clayShadow: {
      color: "#db8d56",
      roughness: 0.96,
      surface: { pattern: "stucco", bump: 1.0, scale: 22, contrast: 0.26, roughness_variation: 0.32 },
    },
    clayRosy: {
      color: "#e67c52",
      roughness: 0.94,
      surface: { pattern: "stucco", bump: 0.92, scale: 20, contrast: 0.24, roughness_variation: 0.3 },
    },
    clayWhite: {
      color: "#f6eee0",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.62, scale: 20, contrast: 0.16, roughness_variation: 0.25 },
    },
    clayBlack: {
      color: "#1b1620",
      roughness: 0.94,
      surface: { pattern: "stucco", bump: 0.85, scale: 20, contrast: 0.2, roughness_variation: 0.26 },
    },
    mouthDark: { color: "#280e18", roughness: 0.95 },
    fezRed: {
      color: "#d82c26",
      roughness: 0.93,
      surface: { pattern: "stucco", bump: 0.84, scale: 20, contrast: 0.2, roughness_variation: 0.26 },
    },
    coralTrim: {
      color: "#e84638",
      roughness: 0.92,
      surface: { pattern: "stucco", bump: 0.8, scale: 20, contrast: 0.18, roughness_variation: 0.24 },
    },
    singletCream: {
      color: "#f0e4d2",
      roughness: 0.94,
      surface: { pattern: "stucco", bump: 0.72, scale: 20, contrast: 0.16, roughness_variation: 0.24 },
    },
    singletNavy: {
      color: "#141a34",
      roughness: 0.94,
      surface: { pattern: "stucco", bump: 0.72, scale: 20, contrast: 0.16, roughness_variation: 0.24 },
    },
  },
  nodes,
  post: {
    exposure: 0.58,
    bloom: 0.36,
    bloom_threshold: 0.92,
    grain: 0.26,
    vignette: 0.36,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.32, radius: 0.72, bias: 0.025, power: 1.55, contactShadows: 0.8, contactLength: 0.52 }),
    grade: colorGrade({
      contrast: 1.15,
      saturation: 1.12,
      temperature: 0.12,
      shadows: "#281428",
      highlights: "#ffdf9e",
      split: 0.26,
      lut: "kodak_warm",
      lutStrength: 0.44,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    ...onTwos(12),
    tracks: {
      // Camera reframes upward at 4.5s to reveal radial big-top canopy & lower strongman's head!
      camPos: track("$camera", "position", [
        key(0, [0, 0.55, 10.1]),
        key(1.5, [0, 0.58, 10.1], "ease_in_out_sine"),
        key(3.0, [0.15, 0.75, 10.2], "ease_in_out_sine"),
        key(4.5, [0.2, 1.35, 10.6], "ease_in_out_cubic"),
        key(6.0, [0, 0.55, 10.1], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [0, 0.52, 0]),
        key(1.5, [0, 0.56, 0], "ease_in_out_sine"),
        key(3.0, [0.05, 0.78, 0], "ease_in_out_sine"),
        key(4.5, [0.25, 1.72, 0], "ease_in_out_cubic"),
        key(6.0, [0, 0.52, 0], "ease_in_out_cubic"),
      ]),
      // 3 distinct asymmetric poses: 1.5s uneven flex -> 3.0s dropped left arm + shock -> 4.5s extreme overhead right biceps!
      armLRot: track("armL", "rotation", [
        key(0, [0, 0, -6]),
        key(1.5, [0, 0, -22], "ease_out_cubic"),
        key(3.0, [0, 0, 48], "ease_in_out_cubic"),
        key(4.5, [0, 0, 22], "ease_in_out_cubic"),
        key(6.0, [0, 0, -6], "ease_in_out_sine"),
      ]),
      elbowLRot: track("elbowL", "rotation", [
        key(0, [0, 0, -10]),
        key(1.5, [0, 0, -16], "ease_out_cubic"),
        key(3.0, [0, 0, 46], "ease_in_out_cubic"),
        key(4.5, [0, 0, 12], "ease_in_out_cubic"),
        key(6.0, [0, 0, -10], "ease_in_out_sine"),
      ]),
      armRRot: track("armR", "rotation", [
        key(0, [0, 0, 8]),
        key(1.5, [0, 0, 14], "ease_out_cubic"),
        key(3.0, [0, 0, 26], "ease_in_out_sine"),
        key(4.5, [0, 0, 52], "ease_out_cubic"),
        key(6.0, [0, 0, 8], "ease_in_out_sine"),
      ]),
      bicepRPump: track("bicepR", "scale", [
        key(0, [1.1, 1.0, 0.85]),
        key(1.5, [1.24, 1.18, 0.9], "ease_out_cubic"),
        key(3.0, [1.18, 1.1, 0.88], "ease_in_out_sine"),
        key(4.5, [1.56, 1.54, 1.08], "ease_out_cubic"),
        key(6.0, [1.1, 1.0, 0.85], "ease_in_out_sine"),
      ]),
      headPos: track("head", "position", [
        key(0, [0, 3.05, 0.3]),
        key(1.5, [-0.08, 3.0, 0.32], "ease_in_out_sine"),
        key(3.0, [0.16, 3.12, 0.32], "ease_in_out_sine"),
        key(4.5, [-0.62, 2.74, 0.36], "ease_in_out_cubic"),
        key(6.0, [0, 3.05, 0.3], "ease_in_out_cubic"),
      ]),
      headRot: track("head", "rotation", [
        key(0, [0, 0, -3]),
        key(1.5, [-6, 8, 6], "ease_in_out_sine"),
        key(3.0, [8, -10, -10], "ease_in_out_cubic"),
        key(4.5, [-10, 14, 12], "ease_out_cubic"),
        key(6.0, [0, 0, -3], "ease_in_out_sine"),
      ]),
      // Eyelids squeezed shut at 1.5s & 4.5s, wide open in surprise at 3.0s!
      eyelidLPos: track("eyelidL", "position", [
        key(0, [-0.42, 0.56, 0.86]),
        key(1.5, [-0.42, 0.38, 0.88], "ease_out_cubic"),
        key(3.0, [-0.42, 0.68, 0.82], "ease_out_cubic"),
        key(4.5, [-0.42, 0.38, 0.88], "ease_out_cubic"),
        key(6.0, [-0.42, 0.56, 0.86], "ease_in_out_sine"),
      ]),
      eyelidRPos: track("eyelidR", "position", [
        key(0, [0.42, 0.56, 0.86]),
        key(1.5, [0.42, 0.38, 0.88], "ease_out_cubic"),
        key(3.0, [0.42, 0.68, 0.82], "ease_out_cubic"),
        key(4.5, [0.42, 0.38, 0.88], "ease_out_cubic"),
        key(6.0, [0.42, 0.56, 0.86], "ease_in_out_sine"),
      ]),
      mouthScale: track("mouth", "scale", [
        key(0, [1.1, 0.55, 0.45]),
        key(1.5, [1.22, 0.48, 0.45], "ease_in_out_sine"),
        key(3.0, [1.08, 1.24, 0.45], "ease_out_cubic"),
        key(4.5, [1.26, 0.62, 0.45], "ease_out_cubic"),
        key(6.0, [1.1, 0.55, 0.45], "ease_in_out_sine"),
      ]),
    },
  },
});
