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
  type Node,
} from "@motion-sdk/scene";

/**
 * 370 — Claymation (Circus Strongman)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases animate-on-twos (`onTwos(12)`) stop-motion timing with matte
 * handcrafted terracotta-clay shading, circus big-top backdrop, glowing gold
 * marquee stage bulbs, and a flexing mustachioed strongman in a red fez.
 */

const nodes: Record<string, Node> = {};

// Circus big-top striped tent backdrop + draped pink/gold bulb string
for (let c = 0; c < 11; c++) {
  nodes[`curtain${c}`] = {
    mesh: mesh({ cylinder: { radius: 0.85, height: 10, segments: 12 } }, { material: c % 2 === 0 ? "tentNavy" : "tentTeal" }),
    transform: { position: [-7.5 + c * 1.5, 1.5, -5.2] },
  };
}
// Red/cream striped tent canopy overhead + crimson draped fairy-light swags!
for (let r = 0; r < 11; r++) {
  nodes[`canopy${r}`] = {
    mesh: mesh({ box: { size: [1.55, 1.0, 2.6] } }, { material: r % 2 === 0 ? "tentCrimson" : "tentCream" }),
    transform: { position: [-7.5 + r * 1.5, 4.95, -4.4], rotation: [30, 0, 0] },
  };
}
// Draped crimson ribbon & warm glowing circus bulbs behind strongman
for (let b = 0; b < 17; b++) {
  const bx = -6.8 + b * 0.85;
  const by = 1.95 - Math.sin((b / 16) * Math.PI * 2) * 0.75;
  nodes[`swagRib${b}`] = {
    mesh: mesh({ box: { size: [0.95, 0.24, 0.08] } }, { material: "fezRed" }),
    transform: { position: [bx, by + 0.14, -3.7], rotation: [0, 0, -Math.cos((b / 16) * Math.PI * 2) * 26] },
  };
  nodes[`fairy${b}`] = {
    mesh: mesh({ sphere: { radius: 0.14 } }, { material: "bulbGlow" }),
    transform: { position: [bx, by, -3.55] },
  };
}

// Gold proscenium stage columns framing left & right edges with glowing marquee bulbs
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`frame${s}`] = {
    mesh: mesh({ box: { size: [0.58, 9.5, 0.55] } }, { material: "goldFrame" }),
    transform: { position: [side * 4.82, 0.5, 2.2] },
  };
  for (let m = 0; m < 6; m++) {
    nodes[`marq_${s}_${m}`] = {
      mesh: mesh({ sphere: { radius: 0.22 } }, { material: "bulbGlow" }),
      transform: { position: [side * 4.65, -2.2 + m * 1.05, 2.52] },
    };
  }
}
nodes.stageLedge = {
  mesh: mesh({ box: { size: [14, 0.5, 1.2] } }, { material: "stageWood" }),
  transform: { position: [0, -3.25, 2.0] },
};

// --- Sculpted Claymation Strongman ---
nodes.strongman = { transform: { position: [0, -1.8, 0] } };

// Navy & cream vertically striped singlet torso + red shoulder straps & gold buttons
nodes.torso = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 1.85, segments: 24 } }, { material: "singletCream" }),
  transform: { position: [0, 0.55, 0], scale: [1.18, 1.28, 0.78] },
};
for (let st = -2; st <= 2; st++) {
  nodes[`singletStripe${st + 2}`] = {
    parent: "strongman",
    mesh: mesh({ box: { size: [0.38, 2.75, 2.95] } }, { material: "singletNavy" }),
    transform: { position: [st * 0.72, 0.25, 0.08] },
  };
}
// Clay chest & neckline
nodes.chest = {
  parent: "strongman",
  mesh: mesh({ sphere: { radius: 1.48 } }, { material: "claySkin" }),
  transform: { position: [0, 1.75, 0.18], scale: [1.28, 0.75, 0.78] },
};
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`strap${s}`] = {
    parent: "strongman",
    mesh: mesh({ capsule: { radius: 0.22, length: 0.9 } }, { material: "fezRed" }),
    transform: { position: [side * 1.26, 1.58, 1.15], rotation: [0, 0, side * 16] },
  };
  nodes[`btn${s}`] = {
    parent: "strongman",
    mesh: mesh({ cylinder: { radius: 0.16, height: 0.12, segments: 12 } }, { material: "goldFrame" }),
    transform: { position: [side * 1.14, 1.15, 1.38], rotation: [90, 0, 0] },
  };
}

// Huge flexing sculpted clay biceps & forearms (left + right arms!)
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`arm${s}`] = {
    parent: "strongman",
    transform: { position: [side * 1.72, 1.78, 0.1], rotation: [0, 0, side * 12] },
  };
  nodes[`deltoid${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.74 } }, { material: "claySkin" }),
    transform: { position: [side * 0.25, 0.1, 0.1] },
  };
  nodes[`bicep${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ sphere: { radius: 0.92 } }, { material: "claySkin" }),
    transform: { position: [side * 1.15, 0.25, 0.16], scale: [1.18, 0.98, 0.85] },
  };
  nodes[`forearm${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ capsule: { radius: 0.48, length: 1.15 } }, { material: "claySkin" }),
    transform: { position: [side * 2.05, 0.88, 0.2], rotation: [0, 0, side * 14] },
  };
  nodes[`wristband${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ cylinder: { radius: 0.52, height: 0.34, segments: 16 } }, { material: "singletNavy" }),
    transform: { position: [side * 2.18, 1.48, 0.2], rotation: [0, 0, side * 14] },
  };
  nodes[`wristGold${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ cylinder: { radius: 0.54, height: 0.08, segments: 16 } }, { material: "goldFrame" }),
    transform: { position: [side * 2.18, 1.48, 0.2], rotation: [0, 0, side * 14] },
  };
  nodes[`fist${s}`] = {
    parent: `arm${s}`,
    mesh: mesh({ rounded_box: { size: [1.02, 0.88, 0.85], radius: 0.28 } }, { material: "claySkin" }),
    transform: { position: [side * 2.18, 2.12, 0.22], rotation: [0, 0, side * 8] },
  };
}

// Expressive sculpted clay head, big cheeks, eyes, rosy nose, giant handlebar mustache & red fez!
nodes.head = { parent: "strongman", transform: { position: [0, 2.95, 0.28] } };
nodes.face = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 1.05 } }, { material: "claySkin" }),
  transform: { scale: [1.15, 1.08, 0.92] },
};
nodes.jaw = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.92 } }, { material: "claySkin" }),
  transform: { position: [0.1, -0.58, 0.25], scale: [1.35, 0.72, 0.82] },
};
nodes.mouth = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.44 } }, { material: "mouthDark" }),
  transform: { position: [0, -0.62, 0.85], scale: [1.05, 0.9, 0.45] },
};
nodes.teeth = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [0.58, 0.16, 0.16], radius: 0.05 } }, { material: "clayWhite" }),
  transform: { position: [0, -0.4, 1.02] },
};
nodes.tongue = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.28 } }, { material: "fezRed" }),
  transform: { position: [0, -0.82, 1.02], scale: [1.0, 0.65, 0.5] },
};
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`hairSide${s}`] = {
    parent: "head",
    mesh: mesh({ capsule: { radius: 0.24, length: 0.85 } }, { material: "clayBlack" }),
    transform: { position: [side * 0.98, 0.46, 0.3], rotation: [0, 0, side * 14] },
  };
  nodes[`cheekRosy${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.28 } }, { material: "clayNose" }),
    transform: { position: [side * 0.72, -0.05, 0.82], scale: [1.1, 0.85, 0.6] },
  };
  nodes[`eyeW${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.42 } }, { material: "clayWhite" }),
    transform: { position: [side * 0.42, 0.36, 0.82], scale: [0.85, 1.12, 0.65] },
  };
  nodes[`pupil${s}`] = {
    parent: "head",
    mesh: mesh({ sphere: { radius: 0.14 } }, { material: "clayBlack" }),
    transform: { position: [side * 0.36, 0.36, 1.1] },
  };
  nodes[`stache${s}`] = {
    parent: "head",
    mesh: mesh({ capsule: { radius: 0.26, length: 0.95 } }, { material: "clayBlack" }),
    transform: { position: [side * 0.66, -0.22, 1.02], rotation: [0, 0, side * -78] },
  };
  nodes[`stacheCurl${s}`] = {
    parent: "head",
    mesh: mesh({ capsule: { radius: 0.16, length: 0.48 } }, { material: "clayBlack" }),
    transform: { position: [side * 1.24, -0.02, 1.0], rotation: [0, 0, side * -18] },
  };
}
nodes.brow = {
  parent: "head",
  mesh: mesh({ rounded_box: { size: [1.75, 0.28, 0.45], radius: 0.1 } }, { material: "clayBlack" }),
  transform: { position: [0, 0.88, 0.88] },
};
nodes.nose = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.32 } }, { material: "clayNose" }),
  transform: { position: [0.06, 0.08, 1.14], scale: [0.95, 1.15, 0.9] },
};
// Red fez with gold crescent & tassel
nodes.fez = {
  parent: "head",
  mesh: mesh({ cylinder: { radius: 0.68, height: 1.05, segments: 18 } }, { material: "fezRed" }),
  transform: { position: [0.12, 1.48, 0.12], rotation: [0, 0, -10] },
};
nodes.fezEmblem = {
  parent: "head",
  mesh: mesh({ sphere: { radius: 0.22 } }, { material: "goldFrame" }),
  transform: { position: [0.22, 1.54, 0.78], scale: [1, 1, 0.35] },
};
nodes.fezTrim = {
  parent: "head",
  mesh: mesh({ torus: { radius: 0.72, tube: 0.06 } }, { material: "goldFrame" }),
  transform: { position: [0.04, 1.0, 0.12], rotation: [0, 0, -10] },
};

export default defineScene({
  camera: {
    position: [0, 0.55, 10.6],
    target: [0, 0.45, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#0f1222" },
    fog: atmosphericFog({
      color: "#1a1428",
      density: 0.02,
      height: 0.5,
      heightFalloff: 5.5,
      start: 6.5,
      maxOpacity: 0.34,
      shafts: 0.18,
      shaftColor: "#ffce84",
      anisotropy: 0.65,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.8, softness: 1.6, strength: 0.92 }),
    lights: {
      amb: { ambient: { color: "#4e4464", intensity: 0.34 } },
      spot: {
        directional: {
          direction: [-0.25, -0.58, -0.78],
          color: "#ffe2b0",
          intensity: 2.45,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [0.65, -0.15, 0.75],
          color: "#ff9c4c",
          intensity: 0.85,
        },
      },
    },
  },
  materials: {
    tentNavy: { color: "#0e1326", roughness: 0.96 },
    tentTeal: { color: "#16223a", roughness: 0.96 },
    tentCrimson: { color: "#4e1422", roughness: 0.95 },
    tentCream: { color: "#6e524c", roughness: 0.95 },
    goldFrame: { color: "#dca222", roughness: 0.32, metalness: 0.48 },
    stageWood: { color: "#521c14", roughness: 0.92 },
    bulbGlow: { color: "#fff8d4", emissive: "#ffe082", emissive_intensity: 3.4 },
    claySkin: { color: "#cc7a38", roughness: 0.96, surface: { pattern: "stucco", bump: 0.88, scale: 12, contrast: 0.2, roughness_variation: 0.26 } },
    clayNose: { color: "#c85426", roughness: 0.95, surface: { pattern: "stucco", bump: 0.75, scale: 12, contrast: 0.16, roughness_variation: 0.22 } },
    clayWhite: { color: "#e6dfd2", roughness: 0.94, surface: { pattern: "stucco", bump: 0.5, scale: 14, contrast: 0.1, roughness_variation: 0.2 } },
    clayBlack: { color: "#18141a", roughness: 0.94, surface: { pattern: "stucco", bump: 0.62, scale: 14, contrast: 0.12, roughness_variation: 0.2 } },
    mouthDark: { color: "#220e14", roughness: 0.95 },
    fezRed: { color: "#cc2a24", roughness: 0.94, surface: { pattern: "stucco", bump: 0.62, scale: 14, contrast: 0.14, roughness_variation: 0.22 } },
    singletCream: { color: "#d8cfc0", roughness: 0.95, surface: { pattern: "stucco", bump: 0.5, scale: 14, contrast: 0.1, roughness_variation: 0.2 } },
    singletNavy: { color: "#151c32", roughness: 0.95, surface: { pattern: "stucco", bump: 0.5, scale: 14, contrast: 0.1, roughness_variation: 0.2 } },
  },
  nodes,
  post: {
    exposure: 0.38,
    bloom: 0.38,
    bloom_threshold: 0.92,
    grain: 0.22,
    vignette: 0.4,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.48, radius: 0.78, bias: 0.025, power: 1.65, contactShadows: 0.86, contactLength: 0.58 }),
    grade: colorGrade({
      contrast: 1.18,
      saturation: 1.08,
      temperature: 0.15,
      shadows: "#181024",
      highlights: "#ffe2b0",
      split: 0.28,
      lut: "kodak_warm",
      lutStrength: 0.52,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    ...onTwos(12),
    tracks: {
      armLFlex: track("armL", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [0, 0, -24], "ease_out_cubic"),
        key(3.0, [0, 0, -12], "ease_in_out_sine"),
        key(4.5, [0, 0, -26], "ease_out_cubic"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
      armRFlex: track("armR", "rotation", [
        key(0, [0, 0, 4]),
        key(1.5, [0, 0, 24], "ease_out_cubic"),
        key(3.0, [0, 0, 12], "ease_in_out_sine"),
        key(4.5, [0, 0, 26], "ease_out_cubic"),
        key(6.0, [0, 0, 4], "ease_in_out_sine"),
      ]),
      bicepLPump: track("bicepL", "scale", [
        key(0, [1.05, 0.85, 0.85]),
        key(1.5, [1.26, 1.18, 0.92], "ease_out_cubic"),
        key(3.0, [1.18, 1.02, 0.88], "ease_in_out_sine"),
        key(4.5, [1.3, 1.22, 0.95], "ease_out_cubic"),
        key(6.0, [1.05, 0.85, 0.85], "ease_in_out_sine"),
      ]),
      bicepRPump: track("bicepR", "scale", [
        key(0, [1.05, 0.85, 0.85]),
        key(1.5, [1.26, 1.18, 0.92], "ease_out_cubic"),
        key(3.0, [1.18, 1.02, 0.88], "ease_in_out_sine"),
        key(4.5, [1.3, 1.22, 0.95], "ease_out_cubic"),
        key(6.0, [1.05, 0.85, 0.85], "ease_in_out_sine"),
      ]),
      headBoast: track("head", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [-4, 6, 5], "ease_in_out_sine"),
        key(3.0, [2, -6, -3], "ease_in_out_sine"),
        key(4.5, [-4, 6, 5], "ease_in_out_sine"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
    },
  },
});
