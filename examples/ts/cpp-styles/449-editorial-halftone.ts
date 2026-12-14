import {
  ambientOcclusion,
  cel,
  colorGrade,
  defineScene,
  halftone,
  inkLines,
  key,
  mesh,
  softShadows,
  track,
  type Node,
} from "@motion-sdk/scene";

/**
 * 449 — Editorial Halftone (Umbrella Walk)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases object/light-space halftone shading (`halftone({ mode: "light" })`)
 * combined with monochrome-plus-spot-red editorial illustration styling and
 * depth+normal ink contours.
 */

const nodes: Record<string, Node> = {};

// Classical colonnade steps & fluted columns in soft warm off-white
for (let s = 0; s < 10; s++) {
  nodes[`step${s}`] = {
    mesh: mesh({ box: { size: [18, 0.24, 0.65] } }, { material: "marbleStep" }),
    transform: { position: [0, -2.2 + s * 0.22, -4.0 - s * 0.42] },
  };
}
for (let c = 0; c < 5; c++) {
  const x = -5.6 + c * 2.8;
  nodes[`col${c}`] = {
    mesh: mesh({ cylinder: { radius: 0.72, height: 7.5, segments: 18 } }, { material: "marbleCol" }),
    transform: { position: [x, 3.2, -7.8] },
  };
  nodes[`colBase${c}`] = {
    mesh: mesh({ box: { size: [1.75, 0.45, 1.75] } }, { material: "marbleCol" }),
    transform: { position: [x, -0.35, -7.8] },
  };
}

// Root rig for father + child riding on shoulders
nodes.duo = { transform: { position: [-0.2, -2.05, 0.4] } };

// --- Father (bottom center, monochrome charcoal + white hands + glasses + mustache) ---
nodes.dadTorso = {
  parent: "duo",
  mesh: mesh({ capsule: { radius: 0.88, length: 0.85 } }, { material: "charcoal" }),
  transform: { position: [0, 0.12, 0], scale: [1.24, 1.0, 0.72] },
};
nodes.dadButton = {
  parent: "duo",
  mesh: mesh({ sphere: { radius: 0.08 } }, { material: "paperWhite" }),
  transform: { position: [0.06, 0.25, 0.72] },
};
nodes.dadNeckRed = {
  parent: "duo",
  mesh: mesh({ cylinder: { radius: 0.46, height: 0.36, segments: 16 } }, { material: "spotRed" }),
  transform: { position: [0, 1.4, 0.14] },
};
// Streaming red scarf trailing to lower right
nodes.scarfRoot = {
  parent: "duo",
  transform: { position: [0.42, 1.18, -0.05] },
};
for (let i = 0; i < 6; i++) {
  nodes[`scarf${i}`] = {
    parent: "scarfRoot",
    mesh: mesh({ box: { size: [0.72, 0.36 - i * 0.03, 0.08] } }, { material: "spotRed" }),
    transform: {
      position: [0.42 + i * 0.54, -0.25 + Math.sin(i * 1.05) * 0.26 - i * 0.08, -0.15 - i * 0.04],
      rotation: [0, 0, -14 + Math.cos(i * 1.1) * 24],
    },
  };
}

nodes.dadHead = {
  parent: "duo",
  mesh: mesh({ sphere: { radius: 0.62 } }, { material: "paleSkin" }),
  transform: { position: [0, 1.98, 0.16], scale: [0.92, 1.05, 0.88] },
};
nodes.dadHair = {
  parent: "duo",
  mesh: mesh({ sphere: { radius: 0.58 } }, { material: "inkBlack" }),
  transform: { position: [0, 2.48, -0.04], scale: [0.98, 0.52, 0.86] },
};
nodes.dadMustache = {
  parent: "duo",
  mesh: mesh({ capsule: { radius: 0.09, length: 0.28 } }, { material: "inkBlack" }),
  transform: { position: [0, 1.74, 0.74], rotation: [0, 0, 90] },
};
// Round glasses
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`glass${s}`] = {
    parent: "duo",
    mesh: mesh({ torus: { radius: 0.18, tube: 0.036 } }, { material: "inkBlack" }),
    transform: { position: [side * 0.22, 2.04, 0.72], rotation: [90, 0, 0] },
  };
  nodes[`dadPupil${s}`] = {
    parent: "duo",
    mesh: mesh({ sphere: { radius: 0.055 } }, { material: "inkBlack" }),
    transform: { position: [side * 0.22, 2.04, 0.7] },
  };
  // Dad's white gloved hands gripping child's legs on his shoulders
  nodes[`dadHand${s}`] = {
    parent: "duo",
    mesh: mesh({ rounded_box: { size: [0.56, 0.42, 0.32], radius: 0.12 } }, { material: "paleSkin" }),
    transform: { position: [side * 1.02, 0.72, 0.56], rotation: [0, 0, side * -18] },
  };
}
nodes.glassBridge = {
  parent: "duo",
  mesh: mesh({ box: { size: [0.14, 0.04, 0.04] } }, { material: "inkBlack" }),
  transform: { position: [0, 2.04, 0.72] },
};

// --- Child perched on father's shoulders (vivid red coat, red beret, pigtails) ---
nodes.kid = {
  parent: "duo",
  transform: { position: [0, 2.15, -0.02] },
};
nodes.kidCoat = {
  parent: "kid",
  mesh: mesh({ capsule: { radius: 0.58, length: 0.9 } }, { material: "spotRed" }),
  transform: { position: [0, 0.62, 0], scale: [1.08, 1.0, 0.72] },
};
nodes.kidCollar = {
  parent: "kid",
  mesh: mesh({ torus: { radius: 0.42, tube: 0.13 } }, { material: "inkBlack" }),
  transform: { position: [0, 1.24, 0.05] },
};
// Child legs draped down father's shoulders
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`kidLeg${s}`] = {
    parent: "kid",
    mesh: mesh({ capsule: { radius: 0.28, length: 0.95 } }, { material: "charcoal" }),
    transform: { position: [side * 0.76, -0.68, 0.22], rotation: [0, 0, side * 24] },
  };
}
// Child arms (left arm holding umbrella handle, right arm resting)
nodes.kidArmL = {
  parent: "kid",
  mesh: mesh({ capsule: { radius: 0.2, length: 0.95 } }, { material: "spotRed" }),
  transform: { position: [-0.88, 0.92, 0.16], rotation: [0, 0, -52] },
};
nodes.kidHandL = {
  parent: "kid",
  mesh: mesh({ sphere: { radius: 0.17 } }, { material: "paleSkin" }),
  transform: { position: [-1.22, 1.32, 0.28] },
};
nodes.kidArmRPivot = {
  parent: "kid",
  transform: { position: [0.56, 0.96, 0.14], rotation: [0, 0, -56] },
};
nodes.kidArmR = {
  parent: "kidArmRPivot",
  mesh: mesh({ capsule: { radius: 0.19, length: 0.95 } }, { material: "spotRed" }),
  transform: { position: [0.5, 0, 0], rotation: [0, 0, 90] },
};
nodes.kidHandR = {
  parent: "kidArmRPivot",
  mesh: mesh({ sphere: { radius: 0.16 } }, { material: "paleSkin" }),
  transform: { position: [1.05, 0, 0.04] },
};

// Child head, pigtails, red beret
nodes.kidHead = {
  parent: "kid",
  mesh: mesh({ sphere: { radius: 0.5 } }, { material: "paleSkin" }),
  transform: { position: [0, 1.78, 0.08], scale: [0.95, 1.0, 0.88] },
};
nodes.kidBangs = {
  parent: "kid",
  mesh: mesh({ box: { size: [0.76, 0.22, 0.3] } }, { material: "inkBlack" }),
  transform: { position: [0, 2.08, 0.36] },
};
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  nodes[`kidEye${s}`] = {
    parent: "kid",
    mesh: mesh({ sphere: { radius: 0.055 } }, { material: "inkBlack" }),
    transform: { position: [side * 0.17, 1.84, 0.5] },
  };
  nodes[`pigtail${s}`] = {
    parent: "kid",
    mesh: mesh({ capsule: { radius: 0.16, length: 0.36 } }, { material: "inkBlack" }),
    transform: { position: [side * 0.64, 1.66, -0.04], rotation: [0, 0, side * -28] },
  };
  nodes[`tie${s}`] = {
    parent: "kid",
    mesh: mesh({ sphere: { radius: 0.08 } }, { material: "spotRed" }),
    transform: { position: [side * 0.5, 1.84, 0.04] },
  };
}
nodes.kidSmile = {
  parent: "kid",
  mesh: mesh({ capsule: { radius: 0.035, length: 0.16 } }, { material: "inkBlack" }),
  transform: { position: [0, 1.56, 0.52], rotation: [0, 0, 90] },
};
nodes.kidBeret = {
  parent: "kid",
  mesh: mesh({ sphere: { radius: 0.54 } }, { material: "spotRed" }),
  transform: { position: [-0.04, 2.26, 0.06], scale: [1.14, 0.38, 1.02], rotation: [0, 0, 8] },
};

// --- Tilted white polka-dot umbrella with dark ribs ---
nodes.umbrella = {
  parent: "kid",
  transform: { position: [-1.22, 1.32, 0.26], rotation: [4, 0, 20] },
};
nodes.umbShaft = {
  parent: "umbrella",
  mesh: mesh({ cylinder: { radius: 0.045, height: 2.5, segments: 10 } }, { material: "inkBlack" }),
  transform: { position: [0, 0.9, 0] },
};
nodes.umbHook = {
  parent: "umbrella",
  mesh: mesh({ torus: { radius: 0.16, tube: 0.045 } }, { material: "inkBlack" }),
  transform: { position: [-0.14, -0.35, 0], rotation: [90, 0, 0] },
};
nodes.umbCanopy = {
  parent: "umbrella",
  mesh: mesh({ cone: { radius: 3.25, height: 1.15, segments: 10 } }, { material: "umbrellaWhite" }),
  transform: { position: [0, 2.32, 0] },
};
for (let r = 0; r < 10; r++) {
  const a = (r / 10) * Math.PI * 2;
  nodes[`umbRib${r}`] = {
    parent: "umbrella",
    mesh: mesh({ cylinder: { radius: 0.042, height: 3.3, segments: 6 } }, { material: "inkBlack" }),
    transform: {
      position: [Math.cos(a) * 1.62, 1.72, Math.sin(a) * 1.62],
      rotation: [0, (-a * 180) / Math.PI, 90],
    },
  };
  // Crisp black polka dots dotted across the visible underside of the airy white umbrella canopy!
  for (let d = 0; d < 3; d++) {
    const rad = 0.72 + d * 0.92;
    const da = a + 0.18 + d * 0.12;
    nodes[`umbDot_${r}_${d}`] = {
      parent: "umbrella",
      mesh: mesh({ sphere: { radius: 0.11, segments: 6 } }, { material: "inkBlack" }),
      transform: { position: [Math.cos(da) * rad, 1.7, Math.sin(da) * rad], scale: [1, 0.3, 1] },
    };
  }
}

export default defineScene({
  camera: {
    position: [0, 1.05, 9.6],
    target: [-0.1, 0.85, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#f6f4ec" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.2, softness: 1.4, strength: 0.85 }),
    lights: {
      amb: { ambient: { color: "#f6f4ec", intensity: 0.82 } },
      key: {
        directional: {
          direction: [-0.45, -0.7, -0.55],
          color: "#ffffff",
          intensity: 2.35,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.6, -0.25, -0.5],
          color: "#f0f0ea",
          intensity: 0.65,
        },
      },
    },
  },
  materials: {
    marbleStep: { color: "#f2f0e6", roughness: 0.95 },
    marbleCol: { color: "#faf8f0", roughness: 0.92 },
    paperWhite: { color: "#fcfaf2", roughness: 0.9 },
    paleSkin: {
      ...cel({ color: "#f8f6ee", thresholds: [0.35, 0.72], shadow_color: "#c0c0ba", softness: 0.06 }),
    },
    charcoal: {
      ...cel({ color: "#222630", thresholds: [0.35, 0.72], shadow_color: "#0e1015", softness: 0.06 }),
    },
    inkBlack: { color: "#121418", roughness: 0.85 },
    spotRed: {
      ...cel({ color: "#ff2614", thresholds: [0.28, 0.68], shadow_color: "#cc1810", softness: 0.05 }),
      emissive: "#d81e10",
      emissive_intensity: 0.28,
    },
    umbrellaWhite: { color: "#faf8f0", roughness: 0.92, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.72,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.25, radius: 0.95, bias: 0.03, power: 1.5, contactShadows: 0.72, contactLength: 0.6 }),
    grade: colorGrade({
      contrast: 1.16,
      saturation: 1.15,
      lut: "newsprint",
      lutStrength: 0.88,
    }),
    stylise: {
      ...inkLines({
        mode: "silhouette",
        width: 1.85,
        color: "#14161b",
        depthThreshold: 0.055,
      }),
      ...halftone({
        mode: "light",
        scale: 11.0,
        angle: 35,
        strength: 0.54,
        dotColor: "#14161b",
      }),
      paper: 0.22,
      paper_scale: 2.0,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      duoWalkY: track("duo", "position", [
        key(0, [-0.2, -2.1, 0.4]),
        key(0.75, [-0.12, -1.96, 0.4], "ease_in_out_sine"),
        key(1.5, [-0.2, -2.1, 0.4], "ease_in_out_sine"),
        key(2.25, [-0.28, -1.96, 0.4], "ease_in_out_sine"),
        key(3.0, [-0.2, -2.1, 0.4], "ease_in_out_sine"),
        key(3.75, [-0.12, -1.96, 0.4], "ease_in_out_sine"),
        key(4.5, [-0.2, -2.1, 0.4], "ease_in_out_sine"),
        key(5.25, [-0.28, -1.96, 0.4], "ease_in_out_sine"),
        key(6.0, [-0.2, -2.1, 0.4], "ease_in_out_sine"),
      ]),
      umbTilt: track("umbrella", "rotation", [
        key(0, [26, 0, 12]),
        key(1.5, [22, 6, 15], "ease_in_out_sine"),
        key(3.0, [4, -4, 18], "ease_in_out_cubic"),
        key(4.5, [2, 6, 14], "ease_in_out_sine"),
        key(6.0, [26, 0, 12], "ease_in_out_cubic"),
      ]),
      kidPoint: track("kidArmRPivot", "rotation", [
        key(0, [0, 0, -58]),
        key(3.0, [0, 0, -52], "ease_in_out_sine"),
        key(4.3, [0, 0, 18], "ease_out_cubic"),
        key(5.2, [0, 0, 12], "ease_in_out_sine"),
        key(6.0, [0, 0, -58], "ease_in_out_cubic"),
      ]),
      scarfWave: track("scarfRoot", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [0, 0, 8], "ease_in_out_sine"),
        key(3.0, [0, 0, -6], "ease_in_out_sine"),
        key(4.5, [0, 0, 7], "ease_in_out_sine"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
    },
  },
});
