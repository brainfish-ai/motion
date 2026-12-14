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
  type Instance,
  type Node,
} from "@motion-sdk/scene";

/**
 * 449 — Editorial Halftone (Umbrella Walk)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Soft Low-Contrast Aged-Ivory Classical Colonnade Steps (receding gently into paper!) ---
for (let s = 0; s < 8; s++) {
  nodes[`step${s}`] = {
    mesh: mesh({ box: { size: [22, 0.26, 0.72] } }, { material: s % 2 === 0 ? "marbleStep" : "marbleStepSoft", cast_shadows: false }),
    transform: { position: [0.4, -2.1 + s * 0.28, -5.2 - s * 0.48] },
  };
}
for (let c = 0; c < 4; c++) {
  const x = -5.2 + c * 3.4;
  nodes[`col${c}`] = {
    mesh: mesh({ cylinder: { radius: 0.76, height: 8.0, segments: 18 } }, { material: "marbleCol", cast_shadows: false }),
    transform: { position: [x, 3.6, -9.0] },
  };
}

// --- Root Rig for Father + Child Riding on Shoulders (shifts slightly leftward & turns 3/4 across 1.5 -> 4.5s!) ---
nodes.duo = { transform: { position: [0.25, -2.08, 0.4], rotation: [0, 8, 0] } };

// --- Broad Hunched Adult Father (~1.8x wider rounded navy-ink coat!) ---
nodes.dadTorso = {
  parent: "duo",
  mesh: mesh({ sphere: { radius: 1.48, segments: 18 } }, { material: "navyCoat" }),
  transform: { position: [0, 0.22, 0], scale: [1.38, 1.12, 0.74] },
};
nodes.dadShoulderL = {
  parent: "duo",
  mesh: mesh({ sphere: { radius: 0.72, segments: 12 } }, { material: "navyCoat" }),
  transform: { position: [-1.36, 0.88, 0.08], scale: [1.22, 0.88, 0.78] },
};
nodes.dadShoulderR = {
  parent: "duo",
  mesh: mesh({ sphere: { radius: 0.72, segments: 12 } }, { material: "navyCoat" }),
  transform: { position: [1.36, 0.88, 0.08], scale: [1.22, 0.88, 0.78] },
};
nodes.dadNeckRed = {
  parent: "duo",
  mesh: mesh({ torus: { radius: 0.62, tube: 0.24 } }, { material: "spotVermilion" }),
  transform: { position: [0, 1.38, 0.14], rotation: [8, 0, 0] },
};

// Wide continuous undulating vermilion scarf trailing to lower right!
nodes.scarfRoot = {
  parent: "duo",
  transform: { position: [0.58, 1.24, -0.02] },
};
for (let i = 0; i < 6; i++) {
  const u = i / 5;
  nodes[`scarf${i}`] = {
    parent: "scarfRoot",
    mesh: mesh({ capsule: { radius: 0.34 - u * 0.06, length: 0.72 } }, { material: "spotVermilion" }),
    transform: {
      position: [0.32 + i * 0.56, -0.22 + Math.sin(u * Math.PI * 1.8) * 0.38 - i * 0.09, -0.06 - i * 0.04],
      rotation: [0, 0, 74 + Math.cos(u * Math.PI * 1.8) * 28],
      scale: [1.0, 1.0, 0.28],
    },
  };
}

// Sculpted father face (prominent nose, cheeks, glasses, swept hair & curled moustache)
nodes.dadHead = { parent: "duo", transform: { position: [0.02, 2.02, 0.16] } };
nodes.dadSkull = {
  parent: "dadHead",
  mesh: mesh({ sphere: { radius: 0.64, segments: 16 } }, { material: "paleSkin" }),
  transform: { position: [0, 0, 0], scale: [0.96, 1.08, 0.9] },
};
nodes.dadNose = {
  parent: "dadHead",
  mesh: mesh({ capsule: { radius: 0.11, length: 0.26 } }, { material: "paleSkin" }),
  transform: { position: [0.06, -0.02, 0.6], rotation: [76, 0, -10] },
};
nodes.dadHair = {
  parent: "dadHead",
  mesh: mesh({ sphere: { radius: 0.62, segments: 14 } }, { material: "navyInk" }),
  transform: { position: [-0.04, 0.44, -0.06], scale: [1.06, 0.56, 0.9] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`dadStache_${s}`] = {
    parent: "dadHead",
    mesh: mesh({ capsule: { radius: 0.11, length: 0.34 } }, { material: "navyInk" }),
    transform: { position: [side * 0.22, -0.24, 0.58], rotation: [0, 0, 90 - side * 18] },
  };
  nodes[`glass${s}`] = {
    parent: "dadHead",
    mesh: mesh({ torus: { radius: 0.19, tube: 0.036 } }, { material: "navyInk" }),
    transform: { position: [side * 0.23, 0.08, 0.58], rotation: [90, 0, 0] },
  };
  nodes[`dadPupil${s}`] = {
    parent: "dadHead",
    mesh: mesh({ sphere: { radius: 0.056, segments: 8 } }, { material: "navyInk" }),
    transform: { position: [side * 0.23, 0.08, 0.56] },
  };
  // Dad's sculpted white gloved hands with fingers gripping child's legs
  nodes[`dadHand${s}`] = {
    parent: "duo",
    mesh: mesh({ rounded_box: { size: [0.64, 0.46, 0.34], radius: 0.14 } }, { material: "paleSkin" }),
    transform: { position: [side * 1.18, 0.76, 0.92], rotation: [0, 0, side * -16] },
  };
}
nodes.glassBridge = {
  parent: "dadHead",
  mesh: mesh({ box: { size: [0.14, 0.04, 0.04] } }, { material: "navyInk" }),
  transform: { position: [0, 0.08, 0.58] },
};

// --- Child perched on father's shoulders (bright warm vermilion coat, asymmetric beret, hanging pigtails) ---
nodes.kid = {
  parent: "duo",
  transform: { position: [0, 2.22, 0.0] },
};
nodes.kidCoat = {
  parent: "kid",
  mesh: mesh({ cone: { radius: 0.86, height: 1.56, segments: 16 } }, { material: "spotVermilion" }),
  transform: { position: [0, 0.58, 0], scale: [1.08, 1.0, 0.76] },
};
nodes.kidCollar = {
  parent: "kid",
  mesh: mesh({ torus: { radius: 0.44, tube: 0.14 } }, { material: "navyInk" }),
  transform: { position: [0, 1.28, 0.04] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`kidLeg${s}`] = {
    parent: "kid",
    mesh: mesh({ capsule: { radius: 0.3, length: 1.02 } }, { material: "navyCoat" }),
    transform: { position: [side * 0.94, -0.68, 0.28], rotation: [0, 0, side * 22] },
  };
}
// Left arm gripping umbrella handle
nodes.kidArmL = {
  parent: "kid",
  mesh: mesh({ capsule: { radius: 0.21, length: 0.98 } }, { material: "spotVermilion" }),
  transform: { position: [-0.94, 0.96, 0.18], rotation: [0, 0, -54] },
};
nodes.kidHandL = {
  parent: "kid",
  mesh: mesh({ sphere: { radius: 0.18, segments: 10 } }, { material: "paleSkin" }),
  transform: { position: [-1.28, 1.38, 0.3] },
};
// Right arm & pointing index finger (animates up & right at 4.5s!)
nodes.kidArmRPivot = {
  parent: "kid",
  transform: { position: [0.62, 1.0, 0.16], rotation: [0, 0, -52] },
};
nodes.kidArmR = {
  parent: "kidArmRPivot",
  mesh: mesh({ capsule: { radius: 0.2, length: 1.05 } }, { material: "spotVermilion" }),
  transform: { position: [0.54, 0, 0], rotation: [0, 0, 90] },
};
nodes.kidHandR = {
  parent: "kidArmRPivot",
  mesh: mesh({ sphere: { radius: 0.17, segments: 10 } }, { material: "paleSkin" }),
  transform: { position: [1.14, 0, 0.04] },
};
nodes.kidPointFinger = {
  parent: "kidArmRPivot",
  mesh: mesh({ capsule: { radius: 0.055, length: 0.34 } }, { material: "paleSkin" }),
  transform: { position: [1.38, 0.04, 0.06], rotation: [0, 0, 90] },
};

// Child head (animates turning right toward pointing target at 4.5s!)
nodes.kidHead = { parent: "kid", transform: { position: [0, 1.82, 0.1] } };
nodes.kidSkull = {
  parent: "kidHead",
  mesh: mesh({ sphere: { radius: 0.52, segments: 14 } }, { material: "paleSkin" }),
  transform: { position: [0, 0, 0], scale: [0.96, 1.02, 0.9] },
};
nodes.kidNose = {
  parent: "kidHead",
  mesh: mesh({ sphere: { radius: 0.085, segments: 8 } }, { material: "paleSkin" }),
  transform: { position: [0.02, -0.02, 0.48] },
};
nodes.kidBangs = {
  parent: "kidHead",
  mesh: mesh({ sphere: { radius: 0.46, segments: 12 } }, { material: "navyInk" }),
  transform: { position: [0, 0.28, 0.12], scale: [1.08, 0.44, 0.88] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`kidEye${s}`] = {
    parent: "kidHead",
    mesh: mesh({ sphere: { radius: 0.058, segments: 8 } }, { material: "navyInk" }),
    transform: { position: [side * 0.18, 0.06, 0.44] },
  };
  // Hanging curved pigtails (hanging DOWN, not pointing up!)
  nodes[`pigtail${s}`] = {
    parent: "kidHead",
    mesh: mesh({ capsule: { radius: 0.15, length: 0.48 } }, { material: "navyInk" }),
    transform: { position: [side * 0.56, -0.22, -0.06], rotation: [0, 0, side * 14] },
  };
  nodes[`tie${s}`] = {
    parent: "kidHead",
    mesh: mesh({ sphere: { radius: 0.085, segments: 8 } }, { material: "spotVermilion" }),
    transform: { position: [side * 0.52, 0.04, 0.0] },
  };
}
nodes.kidBeret = {
  parent: "kidHead",
  mesh: mesh({ sphere: { radius: 0.62, segments: 14 } }, { material: "spotVermilion" }),
  transform: { position: [-0.14, 0.5, 0.04], scale: [1.24, 0.36, 1.08], rotation: [0, 0, 16] },
};
nodes.kidBeretStem = {
  parent: "kidHead",
  mesh: mesh({ capsule: { radius: 0.04, length: 0.14 } }, { material: "navyInk" }),
  transform: { position: [-0.16, 0.72, 0.04], rotation: [0, 0, 16] },
};

// --- Domed Scalloped Navy-and-Ivory Printed Umbrella (Dramatic Foreground-to-Overhead Reveal!) ---
nodes.umbrella = {
  parent: "kid",
  transform: { position: [-1.24, 1.38, 0.48], rotation: [42, 0, 14] },
};
nodes.umbShaft = {
  parent: "umbrella",
  mesh: mesh({ cylinder: { radius: 0.05, height: 3.6, segments: 10 } }, { material: "navyInk" }),
  transform: { position: [0, 1.35, 0] },
};
nodes.umbHook = {
  parent: "umbrella",
  mesh: mesh({ torus: { radius: 0.18, tube: 0.05 } }, { material: "navyInk" }),
  transform: { position: [-0.16, -0.45, 0], rotation: [90, 0, 0] },
};
// Deeply curved domed navy canopy punctured by bold cream diamond/polka halftone openings!
nodes.umbDome = {
  parent: "umbrella",
  mesh: mesh({ sphere: { radius: 2.85, segments: 18 } }, { material: "umbNavy" }),
  transform: { position: [0, 2.35, 0], scale: [1.08, 0.44, 1.08] },
};
nodes.umbTrimRim = {
  parent: "umbrella",
  mesh: mesh({ torus: { radius: 2.95, tube: 0.07 } }, { material: "navyInk" }),
  transform: { position: [0, 2.22, 0] },
};
// Prominent ivory-cream printed halftone openings & curved radial ribs across the domed canopy!
const umbOpenings: Instance[] = [];
const umbRibs: Instance[] = [];
for (let r = 0; r < 12; r++) {
  const a = (r / 12) * Math.PI * 2;
  umbRibs.push({
    position: [Math.cos(a) * 1.48, 2.28, Math.sin(a) * 1.48],
    rotation: [0, (-a * 180) / Math.PI, 90],
    scale: [0.045, 3.0, 0.045],
  });
  for (let ring = 0; ring < 3; ring++) {
    const rad = 0.8 + ring * 0.82;
    const da = a + (ring % 2) * 0.26;
    const yDomeTop = 2.35 + Math.cos((rad / 3.05) * Math.PI * 0.48) * 1.24;
    const yDomeBot = 2.32 - Math.cos((rad / 3.05) * Math.PI * 0.48) * 1.16;
    umbOpenings.push({
      position: [Math.cos(da) * rad, yDomeTop, Math.sin(da) * rad],
      rotation: [0, (-da * 180) / Math.PI, 45],
      scale: [0.34, 0.22, 0.34],
    });
    umbOpenings.push({
      position: [Math.cos(da) * rad, yDomeBot, Math.sin(da) * rad],
      rotation: [0, (-da * 180) / Math.PI, 45],
      scale: [0.34, 0.22, 0.34],
    });
  }
}
nodes.umbRibInst = {
  parent: "umbrella",
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 6 } }, { material: "navyInk", instances: { list: umbRibs } }),
};
nodes.umbDotInst = {
  parent: "umbrella",
  mesh: mesh({ sphere: { radius: 1, segments: 6 } }, { material: "paperIvory", instances: { list: umbOpenings } }),
};

export default defineScene({
  camera: {
    position: [0.0, 1.15, 9.2],
    target: [-0.05, 0.95, 0],
    fov: 39,
  },
  environment: {
    background: { solid: "#fbf6e8" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.2, softness: 1.5, strength: 0.74 }),
    lights: {
      amb: { ambient: { color: "#fbf6e8", intensity: 0.94 } },
      key: {
        directional: {
          direction: [-0.4, -0.68, -0.6],
          color: "#fffdf6",
          intensity: 2.4,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.6, -0.2, -0.55],
          color: "#faf4e6",
          intensity: 0.76,
        },
      },
    },
  },
  materials: {
    marbleStep: { color: "#f6efe0", roughness: 0.96, unlit: true },
    marbleStepSoft: { color: "#ece3d0", roughness: 0.96, unlit: true },
    marbleCol: { color: "#faf4e6", roughness: 0.95, unlit: true },
    paperIvory: { color: "#fbf6e8", roughness: 0.92, unlit: true },
    paleSkin: {
      ...cel({ color: "#faf4e6", thresholds: [0.36, 0.72], shadow_color: "#c8bfa8", softness: 0.05 }),
    },
    navyCoat: {
      ...cel({ color: "#1c2444", thresholds: [0.35, 0.7], shadow_color: "#0e1328", softness: 0.05 }),
    },
    umbNavy: {
      ...cel({ color: "#182242", thresholds: [0.32, 0.68], shadow_color: "#0d1228", softness: 0.05 }),
    },
    navyInk: { color: "#11162c", roughness: 0.88 },
    spotVermilion: {
      ...cel({ color: "#ee3c2c", thresholds: [0.28, 0.68], shadow_color: "#c2241a", softness: 0.04 }),
      emissive: "#e23222",
      emissive_intensity: 0.24,
    },
  },
  nodes,
  post: {
    exposure: 0.96,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.52, radius: 0.75, bias: 0.03, power: 1.3, contactShadows: 0.42, contactLength: 0.45 }),
    grade: colorGrade({
      contrast: 1.14,
      saturation: 1.14,
      temperature: 0.06,
      shadows: "#141a34",
      highlights: "#fcf7ea",
      split: 0.14,
      lut: "newsprint",
      lutStrength: 0.25,
    }),
    stylise: {
      ...inkLines({
        mode: "silhouette",
        width: 2.0,
        color: "#12172e",
        depthThreshold: 0.095,
      }),
      ...halftone({
        mode: "light",
        scale: 5.2,
        angle: 35,
        strength: 0.54,
        dotColor: "#141a34",
      }),
      paper: 0.14,
      paper_scale: 1.8,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Lateral leftward walk + developing 3/4 character view by 4.5s!
      duoMove: track("duo", "position", [
        key(0, [0.42, -2.1, 0.4]),
        key(1.5, [0.32, -2.02, 0.4], "ease_in_out_sine"),
        key(3.0, [-0.08, -2.08, 0.42], "ease_in_out_sine"),
        key(4.5, [-0.36, -2.02, 0.45], "ease_in_out_sine"),
        key(6.0, [0.42, -2.1, 0.4], "ease_in_out_cubic"),
      ]),
      duoTurn: track("duo", "rotation", [
        key(0, [0, 4, 0]),
        key(1.5, [0, 8, 0], "ease_in_out_sine"),
        key(3.0, [0, 16, 0], "ease_in_out_sine"),
        key(4.5, [0, 24, 0], "ease_in_out_sine"),
        key(6.0, [0, 4, 0], "ease_in_out_cubic"),
      ]),
      // Dramatic umbrella excursion: 1.5s upper-left foreground canopy -> 3.0s rising -> 4.5s high overhead exposing handle!
      umbPos: track("umbrella", "position", [
        key(0, [-2.05, 0.65, 1.15]),
        key(1.5, [-1.95, 0.72, 1.05], "ease_in_out_sine"),
        key(3.0, [-1.22, 1.48, 0.45], "ease_in_out_cubic"),
        key(4.5, [-1.26, 2.55, 0.22], "ease_out_cubic"),
        key(6.0, [-2.05, 0.65, 1.15], "ease_in_out_cubic"),
      ]),
      umbRot: track("umbrella", "rotation", [
        key(0, [32, -8, 22]),
        key(1.5, [28, -6, 20], "ease_in_out_sine"),
        key(3.0, [10, 2, 16], "ease_in_out_cubic"),
        key(4.5, [-4, 8, 12], "ease_out_cubic"),
        key(6.0, [32, -8, 22], "ease_in_out_cubic"),
      ]),
      // Child turns head & points full arm + extended index finger upper-right at 4.5s!
      kidPoint: track("kidArmRPivot", "rotation", [
        key(0, [0, 0, -54]),
        key(1.5, [0, 0, -48], "ease_in_out_sine"),
        key(3.0, [0, 0, -24], "ease_in_out_sine"),
        key(4.5, [0, -14, 34], "ease_out_cubic"),
        key(6.0, [0, 0, -54], "ease_in_out_cubic"),
      ]),
      kidHeadTurn: track("kidHead", "rotation", [
        key(0, [0, 0, 0]),
        key(1.5, [0, -4, 0], "ease_in_out_sine"),
        key(3.0, [0, 12, -2], "ease_in_out_sine"),
        key(4.5, [-6, 32, -4], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      scarfWave: track("scarfRoot", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [0, 0, 10], "ease_in_out_sine"),
        key(3.0, [0, 0, -8], "ease_in_out_sine"),
        key(4.5, [0, 0, 12], "ease_in_out_sine"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
    },
  },
});
