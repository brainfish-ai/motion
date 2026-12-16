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

const MODEL = "/showcase/cpp-styles/449.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 449 — Editorial Halftone (Umbrella Walk)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Oblique Classical Colonnade Steps & Columns (subtle perspective angle, screened into newsprint!) ---
nodes.bgArch = { transform: { position: [0.3, -2.05, -5.6], rotation: [0, 14, 0] } };
for (let s = 0; s < 7; s++) {
  nodes[`step${s}`] = {
    parent: "bgArch",
    mesh: mesh({ box: { size: [26, 0.28, 0.8] } }, { material: s % 2 === 0 ? "marbleStep" : "marbleStepSoft", cast_shadows: false }),
    transform: { position: [0, s * 0.3, -s * 0.52] },
  };
}
for (let c = 0; c < 5; c++) {
  const x = -7.2 + c * 3.6;
  nodes[`col${c}`] = {
    parent: "bgArch",
    mesh: mesh({ cylinder: { radius: 0.78, height: 8.6, segments: 16 } }, { material: "marbleCol", cast_shadows: false }),
    transform: { position: [x, 5.2, -4.0] },
  };
}

// --- Father + Child Riding on Shoulders (baked 449.glb sculpted heads, coats, beret, Verlet scarf & scalloped umbrella!) ---
nodes.duo = { transform: { position: [0.2, -2.1, 0.4], rotation: [0, 10, 0] } };

// Broad hunched adult overcoat
nodes.dadCoat = {
  parent: "duo",
  mesh: mesh(part("adult_coat"), { material: "navyCoat" }),
  transform: { position: [0, -0.35, 0], scale: [1.58, 0.96, 1.35] },
};
nodes.dadNeckRed = {
  parent: "duo",
  mesh: mesh({ torus: { radius: 0.56, tube: 0.2 } }, { material: "spotVermilion" }),
  transform: { position: [0, 1.56, 0.16], rotation: [8, 0, 0] },
};

// Verlet-relaxed undulating vermilion scarf ribbon trailing to lower-right!
nodes.scarfRoot = {
  parent: "duo",
  transform: { position: [0.46, 1.44, 0.04] },
};
nodes.scarfMesh = {
  parent: "scarfRoot",
  mesh: mesh(part("scarf"), { material: "spotVermilion" }),
  transform: { position: [0, 0, 0], scale: [1.85, 1.85, 1.85] },
};

// Full bright ivory-cream sculpted adult face (prominent nose, cheekbones, hairline, curled moustache & spectacles!)
nodes.dadHead = { parent: "duo", transform: { position: [0.02, 2.08, 0.34] } };
nodes.dadSkull = {
  parent: "dadHead",
  mesh: mesh(part("adult_head"), { material: "paleSkin" }),
  transform: { position: [0, 0, 0], scale: [1.55, 1.48, 1.45] },
};
nodes.dadHair = {
  parent: "dadHead",
  mesh: mesh({ sphere: { radius: 0.58, segments: 14 } }, { material: "navyInk" }),
  transform: { position: [-0.04, 0.44, -0.06], scale: [1.05, 0.52, 0.92] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`dadStache_${s}`] = {
    parent: "dadHead",
    mesh: mesh({ capsule: { radius: 0.09, length: 0.32 } }, { material: "navyInk" }),
    transform: { position: [side * 0.2, -0.22, 0.56], rotation: [0, 0, 90 - side * 16] },
  };
  nodes[`glass${s}`] = {
    parent: "dadHead",
    mesh: mesh({ torus: { radius: 0.17, tube: 0.032 } }, { material: "navyInk" }),
    transform: { position: [side * 0.21, 0.08, 0.58], rotation: [90, 0, 0] },
  };
  nodes[`dadPupil${s}`] = {
    parent: "dadHead",
    mesh: mesh({ sphere: { radius: 0.048, segments: 8 } }, { material: "navyInk" }),
    transform: { position: [side * 0.21, 0.08, 0.56] },
  };
  // Adult bent arms gripping child's legs
  nodes[`dadArm_${s}`] = {
    parent: "duo",
    mesh: mesh(part("adult_arm"), { material: "navyCoat" }),
    transform: { position: [side * 1.15, 1.56, 0.2], scale: [side * 1.25, 1.25, 1.25] },
  };
}
nodes.glassBridge = {
  parent: "dadHead",
  mesh: mesh({ box: { size: [0.14, 0.036, 0.036] } }, { material: "navyInk" }),
  transform: { position: [0, 0.08, 0.58] },
};

// --- Child perched on father's shoulders (sculpted A-line coat, beret, pigtails & articulated face) ---
nodes.kid = {
  parent: "duo",
  transform: { position: [0, 2.32, 0.08] },
};
nodes.kidCoat = {
  parent: "kid",
  mesh: mesh(part("child_coat"), { material: "spotVermilion" }),
  transform: { position: [0, -0.04, 0], scale: [1.32, 1.28, 1.24] },
};
nodes.kidCollar = {
  parent: "kid",
  mesh: mesh({ torus: { radius: 0.42, tube: 0.13 } }, { material: "navyInk" }),
  transform: { position: [0, 1.32, 0.04] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`kidLeg${s}`] = {
    parent: "kid",
    mesh: mesh({ capsule: { radius: 0.28, length: 0.98 } }, { material: "navyCoat" }),
    transform: { position: [side * 0.9, -0.64, 0.3], rotation: [0, 0, side * 20] },
  };
}
// Left arm firmly gripping umbrella shaft
nodes.kidArmL = {
  parent: "kid",
  mesh: mesh(part("adult_arm"), { material: "spotVermilion" }),
  transform: { position: [-0.62, 1.18, 0.16], rotation: [0, 0, -56], scale: [0.95, 0.95, 0.95] },
};
// Right arm & pointing hand (animates out & upper-right at 4.5s!)
nodes.kidArmRPivot = {
  parent: "kid",
  transform: { position: [0.58, 1.06, 0.18], rotation: [0, 0, -48] },
};
nodes.kidArmR = {
  parent: "kidArmRPivot",
  mesh: mesh(part("adult_arm"), { material: "spotVermilion" }),
  transform: { position: [0, 0, 0], rotation: [0, 0, 72], scale: [-1.08, 1.08, 1.08] },
};

// Child head (sculpted ivory face, hanging pigtails & asymmetrically tilted beret)
nodes.kidHead = { parent: "kid", transform: { position: [0, 1.88, 0.14] } };
nodes.kidSkull = {
  parent: "kidHead",
  mesh: mesh(part("child_head"), { material: "paleSkin" }),
  transform: { position: [0, 0, 0], scale: [1.46, 1.44, 1.4] },
};
nodes.kidBangs = {
  parent: "kidHead",
  mesh: mesh({ sphere: { radius: 0.44, segments: 12 } }, { material: "navyInk" }),
  transform: { position: [0, 0.28, 0.1], scale: [1.08, 0.42, 0.88] },
};
for (const side of [-1, 1] as const) {
  const s = side < 0 ? "L" : "R";
  nodes[`kidEye${s}`] = {
    parent: "kidHead",
    mesh: mesh({ sphere: { radius: 0.056, segments: 8 } }, { material: "navyInk" }),
    transform: { position: [side * 0.17, 0.06, 0.46] },
  };
  nodes[`pigtail${s}`] = {
    parent: "kidHead",
    mesh: mesh({ capsule: { radius: 0.14, length: 0.46 } }, { material: "navyInk" }),
    transform: { position: [side * 0.54, -0.22, -0.05], rotation: [0, 0, side * 14] },
  };
}
nodes.kidBeret = {
  parent: "kidHead",
  mesh: mesh(part("child_beret"), { material: "spotVermilion" }),
  transform: { position: [-0.1, 0.44, 0.04], rotation: [0, 0, 14], scale: [1.45, 1.38, 1.4] },
};

// --- Thin 8-Panel Scalloped Ribbed Umbrella (baked 449.glb, deep coverage at 1.5s -> high lift at 4.5s!) ---
nodes.umbrella = {
  parent: "kid",
  transform: { position: [-1.18, 0.35, 1.35], rotation: [38, 0, 16] },
};
nodes.umbCanopy = {
  parent: "umbrella",
  mesh: mesh(part("umbrella_canopy"), { material: "umbNavy" }),
  transform: { position: [0, 1.55, 0], scale: [1.24, 1.18, 1.24] },
};
nodes.umbRibs = {
  parent: "umbrella",
  mesh: mesh(part("umbrella_ribs"), { material: "navyInk" }),
  transform: { position: [0, 1.55, 0], scale: [1.24, 1.18, 1.24] },
};
nodes.umbHandle = {
  parent: "umbrella",
  mesh: mesh(part("umbrella_handle"), { material: "navyInk" }),
  transform: { position: [0, 0.72, 0], scale: [1.0, 1.12, 1.0] },
};

export default defineScene({
  camera: {
    position: [-0.08, 1.05, 7.6],
    target: [-0.04, 0.85, 0.1],
    fov: 38,
  },
  environment: {
    background: { solid: "#f7f2e6" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.4, strength: 0.7 }),
    lights: {
      amb: { ambient: { color: "#f6f0e2", intensity: 1.05 } },
      key: {
        directional: {
          direction: [-0.45, -0.68, -0.58],
          color: "#fffbf0",
          intensity: 2.35,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.58, -0.18, -0.58],
          color: "#f2ece0",
          intensity: 0.85,
        },
      },
    },
  },
  materials: {
    marbleStep: { color: "#f0eadc", roughness: 0.98, unlit: true },
    marbleStepSoft: { color: "#e8e1d2", roughness: 0.98, unlit: true },
    marbleCol: { color: "#f4eee2", roughness: 0.98, unlit: true },
    paleSkin: {
      ...cel({ color: "#faf6ec", thresholds: [0.34, 0.72], shadow_color: "#c8c2b6", softness: 0.04 }),
      roughness: 0.98,
    },
    navyCoat: {
      ...cel({ color: "#323b52", thresholds: [0.32, 0.68], shadow_color: "#151a2c", softness: 0.04 }),
      roughness: 0.98,
    },
    // Lifted mid-slate umbrella albedo (#546078) so screen-space halftone dots visibly punch through the canopy!
    umbNavy: {
      ...cel({ color: "#546078", thresholds: [0.3, 0.65], shadow_color: "#22293c", softness: 0.05 }),
      roughness: 0.98,
    },
    navyInk: { color: "#141a2b", roughness: 0.98 },
    // Vivid saturated vermilion (#E8382E) instead of dark oxblood!
    spotVermilion: {
      ...cel({ color: "#e8382e", emissive: "#b82018", emissiveIntensity: 0.18, thresholds: [0.28, 0.66], shadow_color: "#a81d18", softness: 0.04 }),
      roughness: 0.94,
    },
  },
  nodes,
  post: {
    exposure: 1.0,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.42, radius: 0.7, bias: 0.03, power: 1.25, contactShadows: 0.4, contactLength: 0.4 }),
    grade: colorGrade({
      contrast: 1.26,
      saturation: 1.1,
      temperature: 0.04,
      shadows: "#111728",
      highlights: "#f7f2e6",
      split: 0.14,
      lut: "newsprint",
      lutStrength: 0.32,
    }),
    stylise: {
      ...inkLines({
        strength: 0.85,
        mode: "silhouette",
        width: 2.1,
        color: "#111728",
        depthThreshold: 0.09,
      }),
      ...halftone({
        mode: "light",
        scale: 4.5,
        angle: 35,
        strength: 0.95,
        dotColor: "#111728",
      }),
      paper: 0.24,
      paper_scale: 2.2,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      duoMove: track("duo", "position", [
        key(0, [0.35, -2.35, 0.4]),
        key(1.5, [0.25, -2.28, 0.4], "ease_in_out_sine"),
        key(3.0, [-0.06, -2.32, 0.42], "ease_in_out_sine"),
        key(4.5, [-0.32, -2.28, 0.45], "ease_in_out_sine"),
        key(6.0, [0.35, -2.35, 0.4], "ease_in_out_cubic"),
      ]),
      duoTurn: track("duo", "rotation", [
        key(0, [0, 0, 0]),
        key(1.5, [0, 2, 0], "ease_in_out_sine"),
        key(3.0, [0, 6, 0], "ease_in_out_sine"),
        key(4.5, [0, 24, 0], "ease_in_out_sine"),
        key(6.0, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      // Calibrated reveal: 1.5s leaves lower face/scarf/hands visible -> 3.0s retains overhead patterned canopy -> 4.5s lifted cleanly!
      umbPos: track("umbrella", "position", [
        key(0, [-1.05, 0.55, 1.15]),
        key(1.5, [-1.08, 0.78, 1.05], "ease_in_out_sine"),
        key(3.0, [-1.22, 1.25, 0.56], "ease_in_out_cubic"),
        key(4.5, [-1.24, 2.05, 0.34], "ease_out_cubic"),
        key(6.0, [-1.05, 0.55, 1.15], "ease_in_out_cubic"),
      ]),
      umbRot: track("umbrella", "rotation", [
        key(0, [34, -6, 16]),
        key(1.5, [28, -4, 14], "ease_in_out_sine"),
        key(3.0, [14, 2, 12], "ease_in_out_cubic"),
        key(4.5, [-4, 8, 8], "ease_out_cubic"),
        key(6.0, [34, -6, 16], "ease_in_out_cubic"),
      ]),
      kidPoint: track("kidArmRPivot", "rotation", [
        key(0, [0, 0, -56]),
        key(1.5, [0, 0, -50], "ease_in_out_sine"),
        key(3.0, [0, 0, -28], "ease_in_out_sine"),
        key(4.5, [0, -10, 62], "ease_out_cubic"),
        key(6.0, [0, 0, -56], "ease_in_out_cubic"),
      ]),
      kidHeadTurn: track("kidHead", "rotation", [
        key(0, [0, 0, 0]),
        key(1.5, [0, -4, 0], "ease_in_out_sine"),
        key(3.0, [0, 14, -2], "ease_in_out_sine"),
        key(4.5, [-6, 36, -4], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      dadHeadTurn: track("dadHead", "rotation", [
        key(0, [0, 0, 0]),
        key(1.5, [0, -4, 0], "ease_in_out_sine"),
        key(3.0, [-4, 12, 0], "ease_in_out_sine"),
        key(4.5, [-8, 26, -4], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_cubic"),
      ]),
      scarfWave: track("scarfRoot", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [0, 0, 10], "ease_in_out_sine"),
        key(3.0, [0, 0, -6], "ease_in_out_sine"),
        key(4.5, [0, 0, 14], "ease_in_out_sine"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
    },
  },
});
