import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  tiltShift,
  track,
  type Instance,
  type Node,
} from "@motion-sdk/scene";

/**
 * 271 — Tilt-Shift Miniatures (Busy Cyclist Street & Spilled Oranges)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Uses animated camera push-in tracking the red-jersey hero cyclist across
 * the crosswalk (wide 1.5s -> medium 3.0s -> ~2.8x close-up 4.5s), warm
 * golden-hour directional sunlight casting long crisp upper-right PCSS
 * shadows, `tiltShift()` miniature bokeh, `ambientOcclusion()` contact
 * grounding, and GPU-instanced stalls, awnings, shoppers & spilled oranges.
 */

const nodes: Record<string, Node> = {};

// Street root rotated ~14° diagonally across the frame
nodes.street = { transform: { position: [0, 0, 0], rotation: [0, 14, 0] } };

// Warm sandy-taupe sun-baked asphalt (uniform granular surface, no dark banding!)
nodes.road = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.2, 8.6] } }, { material: "asphalt", cast_shadows: false }),
  transform: { position: [0, -0.1, 0.15] },
};
nodes.curbTop = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.24, 0.42] } }, { material: "curbStone" }),
  transform: { position: [0, 0.08, -4.18] },
};
nodes.sidewalkTop = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.24, 4.6] } }, { material: "sidewalk", cast_shadows: false }),
  transform: { position: [0, 0.06, -6.5] },
};
nodes.curbBot = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.24, 0.42] } }, { material: "curbStone" }),
  transform: { position: [0, 0.08, 4.48] },
};
nodes.sidewalkBot = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.24, 5.2] } }, { material: "sidewalk", cast_shadows: false }),
  transform: { position: [0, 0.06, 7.2] },
};

// Warm creamy-ivory zebra crosswalk + dashed center line (GPU-instanced)
const zebraList: Instance[] = [];
for (let z = 0; z < 6; z++) {
  zebraList.push({ position: [-3.2, 0.015, -3.1 + z * 1.24], scale: [3.6, 0.02, 0.68] });
}
const dashList: Instance[] = [];
for (let d = -10; d <= 10; d++) {
  if (d >= -3 && d <= -1) continue;
  dashList.push({ position: [d * 1.75, 0.015, 0.05], scale: [0.95, 0.02, 0.13] });
}
nodes.roadMarkings = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "roadCream", cast_shadows: false, instances: { list: [...zebraList, ...dashList] } }),
};

// GPU-instanced upper market stalls (vivid emerald/red/cobalt/gold striped awnings + dark structural posts)
const topStallPalette = ["#d49a18", "#187a78", "#205494", "#b82834", "#d85018", "#247e34", "#c42424"] as const;
const producePalette = ["#d42818", "#348824", "#ec7610", "#ddb01c", "#a42854", "#449830"] as const;
const counterInst: Instance[] = [];
const backInst: Instance[] = [];
const postInst: Instance[] = [];
const binInst: Instance[] = [];
const awningInst: Instance[] = [];
const valanceInst: Instance[] = [];

for (let si = 0; si < 7; si++) {
  const sx = -12.4 + si * 4.1;
  const col = topStallPalette[si % topStallPalette.length];
  counterInst.push({ position: [sx, 0.68, -5.6], scale: [3.65, 1.05, 1.6] });
  backInst.push({ position: [sx, 1.32, -6.9], scale: [3.65, 2.35, 0.3] });
  postInst.push(
    { position: [sx - 1.72, 1.25, -4.75], scale: [0.14, 2.5, 0.14] },
    { position: [sx + 1.72, 1.25, -4.75], scale: [0.14, 2.5, 0.14] },
  );
  for (let b = 0; b < 4; b++) {
    binInst.push({
      position: [sx - 1.28 + b * 0.85, 1.18, -5.12],
      scale: [0.76, 0.42, 0.82],
      color: producePalette[(si * 3 + b) % producePalette.length],
    });
  }
  for (let st = 0; st < 8; st++) {
    const c = st % 2 === 0 ? col : "#f2ead8";
    awningInst.push({
      position: [sx - 1.58 + st * 0.45, 2.48, -6.0],
      rotation: [19, 0, 0],
      scale: [0.45, 0.12, 2.95],
      color: c,
    });
    valanceInst.push({
      position: [sx - 1.58 + st * 0.45, 1.9, -4.64],
      scale: [0.45, 0.32, 0.08],
      color: c,
    });
  }
}

// Foreground bottom-edge stalls + vivid vermilion/terracotta roofs (cropped out by 4.5s close-up!)
const botStallPalette = ["#247c32", "#d84c18", "#c6241e", "#dfa01c", "#205494", "#187a78"] as const;
const roofInst: Instance[] = [];
for (let si = 0; si < 6; si++) {
  const sx = -11.5 + si * 4.7;
  const col = botStallPalette[si % botStallPalette.length];
  roofInst.push({ position: [sx, 2.45, 8.85], rotation: [-10, 0, 0], scale: [4.7, 1.85, 4.4] });
  for (let st = 0; st < 9; st++) {
    awningInst.push({
      position: [sx - 2.0 + st * 0.5, 2.15, 5.7],
      rotation: [-18, 0, 0],
      scale: [0.5, 0.12, 2.45],
      color: st % 2 === 0 ? col : "#f2ead8",
    });
  }
}

nodes.stallCounters = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "woodCrate", instances: { list: counterInst } }),
};
nodes.stallBacks = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "woodDark", instances: { list: backInst } }),
};
nodes.stallPosts = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "woodDark", instances: { list: postInst } }),
};
nodes.produceBins = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "whiteFabric", instances: { list: binInst } }),
};
nodes.stallAwnings = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "whiteFabric", instances: { list: [...awningInst, ...valanceInst] } }),
};
nodes.foregroundRoofs = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "terracotta", instances: { list: roofInst } }),
};

// Sidewalk shoppers (12 browsing pedestrians)
const shopperTorsos: Instance[] = [];
const shopperHeads: Instance[] = [];
const shopperLegs: Instance[] = [];
const coatColors = ["#284e78", "#a83028", "#3a6e38", "#c88e24", "#583c78", "#1e6e78"] as const;
for (let p = 0; p < 12; p++) {
  const px = -10.8 + p * 1.95 + ((p * 17) % 5) * 0.12;
  const pz = -4.25 + ((p * 11) % 3) * 0.18;
  shopperLegs.push({ position: [px, 0.42, pz], scale: [0.22, 0.62, 0.22] });
  shopperTorsos.push({ position: [px, 0.96, pz], scale: [0.3, 0.56, 0.24], color: coatColors[p % coatColors.length] });
  shopperHeads.push({ position: [px, 1.42, pz], scale: [0.16, 0.17, 0.16] });
}
nodes.shopperLegs = {
  parent: "street",
  mesh: mesh({ capsule: { radius: 0.5, length: 0.6 } }, { material: "riderPants", instances: { list: shopperLegs } }),
};
nodes.shopperTorsos = {
  parent: "street",
  mesh: mesh({ capsule: { radius: 0.5, length: 0.65 } }, { material: "whiteFabric", instances: { list: shopperTorsos } }),
};
nodes.shopperHeads = {
  parent: "street",
  mesh: mesh({ sphere: { radius: 1.0, segments: 8 } }, { material: "skin", instances: { list: shopperHeads } }),
};

// Fallen yellow-clad cyclist beside overturned wooden crate + irregular trail of 34 spilled oranges
nodes.fallenRider = {
  parent: "street",
  transform: { position: [-3.4, 0.22, -0.35], rotation: [0, 22, 0] },
};
nodes.fallenTorso = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.2, length: 0.58 } }, { material: "stallYellow" }),
  transform: { position: [0, 0.18, 0], rotation: [0, 12, 82] },
};
nodes.fallenLegA = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.1, length: 0.52 } }, { material: "riderPants" }),
  transform: { position: [-0.46, 0.14, 0.16], rotation: [14, 20, 74] },
};
nodes.fallenLegB = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.1, length: 0.5 } }, { material: "riderPants" }),
  transform: { position: [-0.42, 0.24, -0.14], rotation: [-24, -15, 62] },
};
nodes.fallenHead = {
  parent: "fallenRider",
  mesh: mesh({ sphere: { radius: 0.19, segments: 12 } }, { material: "skin" }),
  transform: { position: [0.46, 0.24, 0.08] },
};
nodes.fallenHelmet = {
  parent: "fallenRider",
  mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "woodDark" }),
  transform: { position: [0.44, 0.3, 0.06], scale: [1.05, 0.72, 1.0] },
};
nodes.tippedCrate = {
  parent: "street",
  mesh: mesh({ box: { size: [0.95, 0.52, 0.68] } }, { material: "woodCrate" }),
  transform: { position: [-3.25, 0.26, 0.28], rotation: [14, -22, 20] },
};
nodes.fallenBikeWheel = {
  parent: "street",
  mesh: mesh({ torus: { radius: 0.38, tube: 0.045 } }, { material: "tireBlack" }),
  transform: { position: [-4.15, 0.09, -0.55], rotation: [82, 12, 0] },
};

// Asymmetrical trailing scatter of spilled oranges rolling across & past the crosswalk
const orangeTrail: Array<[number, number, number]> = [
  [-2.6, 0.13, 0.15], [-2.35, 0.13, 0.42], [-2.1, 0.13, -0.12], [-1.95, 0.13, 0.68],
  [-1.72, 0.13, 0.28], [-1.5, 0.13, 0.92], [-1.38, 0.13, 0.52], [-1.15, 0.13, 1.18],
  [-0.95, 0.13, 0.74], [-0.72, 0.13, 1.38], [-0.48, 0.13, 0.95], [-0.25, 0.13, 1.52],
  [0.05, 0.13, 1.12], [0.35, 0.13, 1.65], [-2.85, 0.13, 0.62], [-2.52, 0.13, 0.96],
  [-2.22, 0.13, 1.24], [-1.85, 0.13, 1.48], [-1.58, 0.13, 1.72], [-1.22, 0.13, 1.88],
  [-0.88, 0.13, 2.02], [-2.95, 0.13, -0.25], [-2.45, 0.13, -0.42], [-1.9, 0.13, -0.35],
  [-1.4, 0.13, -0.05], [-0.85, 0.13, 0.35], [-0.35, 0.13, 0.58], [0.18, 0.13, 0.85],
  [0.65, 0.13, 1.28], [0.95, 0.13, 1.72], [-3.05, 0.13, 0.92], [-2.68, 0.13, 1.45],
  [-2.18, 0.13, 1.78], [1.28, 0.13, 1.48],
];
const orangeInst: Instance[] = orangeTrail.map((pos, i) => {
  const s = 0.88 + (i % 4) * 0.08;
  return { position: pos, scale: [s, s * 0.95, s] };
});
nodes.spilledOranges = {
  parent: "street",
  mesh: mesh({ sphere: { radius: 0.135, segments: 10 } }, { material: "orangeFruit", instances: { list: orangeInst } }),
};

// Detailed articulated miniature cyclist builder (proper bicycle diamond triangle, metallic rims & spokes, forward-leaning posture, fitted helmet)
function addCyclist(id: string, x: number, z: number, yaw: number, shirtMat: string, frameMat: string, helmetMat: string) {
  nodes[id] = { parent: "street", transform: { position: [x, 0, z], rotation: [0, yaw, 0] } };
  // Tires + shiny silver rims + spoke crosses
  for (const [tag, wx] of [["B", -0.62], ["F", 0.64]] as const) {
    nodes[`${id}_w${tag}`] = {
      parent: id,
      mesh: mesh({ torus: { radius: 0.4, tube: 0.048 } }, { material: "tireBlack" }),
      transform: { position: [wx, 0.42, 0] },
    };
    nodes[`${id}_rim${tag}`] = {
      parent: id,
      mesh: mesh({ torus: { radius: 0.34, tube: 0.022 } }, { material: "silver" }),
      transform: { position: [wx, 0.42, 0] },
    };
    nodes[`${id}_sp1${tag}`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.012, height: 0.68, segments: 6 } }, { material: "silver" }),
      transform: { position: [wx, 0.42, 0], rotation: [0, 0, 30] },
    };
    nodes[`${id}_sp2${tag}`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.012, height: 0.68, segments: 6 } }, { material: "silver" }),
      transform: { position: [wx, 0.42, 0], rotation: [0, 0, -30] },
    };
  }
  // Proper diamond bicycle frame (top tube, down tube, seat tube, fork, handlebars & saddle)
  nodes[`${id}_topTube`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.036, height: 0.92, segments: 8 } }, { material: frameMat }),
    transform: { position: [0.02, 0.88, 0], rotation: [0, 0, 86] },
  };
  nodes[`${id}_downTube`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.036, height: 0.86, segments: 8 } }, { material: frameMat }),
    transform: { position: [0.16, 0.64, 0], rotation: [0, 0, -48] },
  };
  nodes[`${id}_seatTube`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.036, height: 0.72, segments: 8 } }, { material: frameMat }),
    transform: { position: [-0.24, 0.66, 0], rotation: [0, 0, 18] },
  };
  nodes[`${id}_fork`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.034, height: 0.76, segments: 8 } }, { material: frameMat }),
    transform: { position: [0.52, 0.68, 0], rotation: [0, 0, 22] },
  };
  nodes[`${id}_bar`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.028, height: 0.56, segments: 8 } }, { material: "silver" }),
    transform: { position: [0.46, 1.02, 0], rotation: [90, 0, 0] },
  };
  nodes[`${id}_saddle`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.28, 0.07, 0.14] } }, { material: "tireBlack" }),
    transform: { position: [-0.32, 0.98, 0] },
  };
  // Forward-crouched articulated rider (hips, leaning torso, bent thighs & calves, reaching arms, head + elongated fitted helmet)
  nodes[`${id}_torso`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.21, length: 0.56 } }, { material: shirtMat }),
    transform: { position: [-0.08, 1.32, 0], rotation: [0, 0, -42] },
  };
  nodes[`${id}_thighL`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.1, length: 0.36 } }, { material: "riderPants" }),
    transform: { position: [-0.14, 0.92, 0.14], rotation: [0, 0, -52] },
  };
  nodes[`${id}_calfL`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.085, length: 0.38 } }, { material: "riderPants" }),
    transform: { position: [-0.02, 0.6, 0.14], rotation: [0, 0, 14] },
  };
  nodes[`${id}_thighR`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.1, length: 0.36 } }, { material: "riderPants" }),
    transform: { position: [-0.22, 0.82, -0.14], rotation: [0, 0, -24] },
  };
  nodes[`${id}_calfR`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.085, length: 0.38 } }, { material: "riderPants" }),
    transform: { position: [-0.18, 0.5, -0.14], rotation: [0, 0, 26] },
  };
  nodes[`${id}_armL`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.08, length: 0.52 } }, { material: shirtMat }),
    transform: { position: [0.24, 1.24, 0.2], rotation: [14, 0, -56] },
  };
  nodes[`${id}_armR`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.08, length: 0.52 } }, { material: shirtMat }),
    transform: { position: [0.24, 1.24, -0.2], rotation: [-14, 0, -56] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.18, segments: 12 } }, { material: "skin" }),
    transform: { position: [0.18, 1.66, 0] },
  };
  nodes[`${id}_helmet`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.21, segments: 12 } }, { material: helmetMat }),
    transform: { position: [0.16, 1.74, 0], rotation: [0, 0, -14], scale: [1.22, 0.78, 0.98] },
  };
}

// 10 animated cyclists (matching original ~10-12 rider cast; cyc4 is the hero red-jersey / yellow-helmet / turquoise-bike rider!)
addCyclist("cyc1", -6.2, 0.25, 10, "stallOrange", "stallBlue", "awningCream");
addCyclist("cyc2", -5.8, -2.5, -148, "stallGreen", "stallRed", "strawHat");
addCyclist("cyc3", -2.0, -2.65, -162, "stallRed", "stallPink", "strawHat");
addCyclist("cyc4", -1.1, 1.75, 12, "stallRed", "stallTeal", "stallYellow");
addCyclist("cyc5", 2.2, -0.75, 174, "stallTeal", "stallYellow", "awningCream");
addCyclist("cyc6", 5.4, 0.35, 178, "stallPink", "stallGreen", "awningCream");
addCyclist("cyc7", 5.8, 2.25, 182, "stallRed", "stallGreen", "awningCream");
addCyclist("cyc8", -9.2, -1.8, -152, "stallBlue", "silver", "awningCream");
addCyclist("cyc9", -8.8, 1.45, 8, "stallYellow", "stallOrange", "stallRed");
addCyclist("cyc10", 8.8, 1.0, 176, "stallTeal", "stallBlue", "strawHat");

export default defineScene({
  camera: {
    position: [0.6, 10.6, 11.2],
    target: [-0.4, 0.3, 0.2],
    fov: 36,
  },
  environment: {
    background: { solid: "#b5a082" },
    fog: atmosphericFog({
      color: "#ebd9bc",
      density: 0.008,
      height: 0.5,
      heightFalloff: 6.0,
      start: 24.0,
      maxOpacity: 0.14,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 0.42, softness: 0.65, strength: 0.96 }),
    lights: {
      amb: { ambient: { color: "#ffe4be", intensity: 0.48 } },
      sun: {
        directional: {
          direction: [0.72, -0.44, -0.54],
          color: "#ffe0a8",
          intensity: 4.5,
          cast_shadows: true,
        },
      },
      skyFill: {
        directional: {
          direction: [-0.55, -0.45, 0.65],
          color: "#b4c8e2",
          intensity: 0.28,
        },
      },
    },
  },
  materials: {
    asphalt: { color: "#7f7668", roughness: 0.93, surface: { pattern: "gravel", bump: 0.55, scale: 6.2, contrast: 0.28 } },
    curbStone: { color: "#9c907e", roughness: 0.88 },
    sidewalk: { color: "#8e8270", roughness: 0.91, surface: { pattern: "stucco", bump: 0.35, scale: 5.0, contrast: 0.24 } },
    roadCream: { color: "#ede4d0", roughness: 0.86 },
    whiteFabric: { color: "#f4ecdc", roughness: 0.78 },
    awningCream: { color: "#f0e6d0", roughness: 0.8 },
    woodCrate: { color: "#a86428", roughness: 0.84 },
    woodDark: { color: "#4a3018", roughness: 0.88 },
    terracotta: { color: "#cc4e22", roughness: 0.78 },
    skin: { color: "#eebc90", roughness: 0.66 },
    silver: { color: "#dce4ec", roughness: 0.18, metalness: 0.88 },
    strawHat: { color: "#e8be48", roughness: 0.76 },
    orangeFruit: { color: "#ff8c12", roughness: 0.28, metalness: 0.05 },
    tireBlack: { color: "#1c1c20", roughness: 0.78 },
    riderPants: { color: "#1e2a3c", roughness: 0.84 },
    stallOrange: { color: "#f05e14", roughness: 0.44, metalness: 0.08 },
    stallRed: { color: "#df281c", roughness: 0.42, metalness: 0.1 },
    stallGreen: { color: "#329428", roughness: 0.44, metalness: 0.08 },
    stallTeal: { color: "#1492a0", roughness: 0.34, metalness: 0.22 },
    stallBlue: { color: "#2064b4", roughness: 0.42, metalness: 0.12 },
    stallYellow: { color: "#f4bc1c", roughness: 0.36, metalness: 0.08 },
    stallPink: { color: "#d83280", roughness: 0.42, metalness: 0.1 },
  },
  nodes,
  post: {
    bloom: 0.05,
    exposure: 0.32,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.68, radius: 0.65, bias: 0.03, power: 1.35, contactShadows: 0.74, contactLength: 0.55 }),
    dof: tiltShift({
      tilt: [-0.24, 0.97],
      center: [0.5, 0.52],
      distance: 14.5,
      range: 0.13,
      aperture: 1.85,
      maxBlur: 0.058,
    }),
    grade: colorGrade({
      contrast: 1.14,
      saturation: 1.16,
      temperature: 0.1,
      shadows: "#342c24",
      highlights: "#fff0d2",
      split: 0.22,
      lut: "kodak_warm",
      lutStrength: 0.54,
    }),
    vignette: 0.15,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Wide at 1.5s -> medium tracking at 3.0s -> tight ~2.6x close-up on hero rider at 4.5s!
      camPos: track("$camera", "position", [
        key(0, [0.4, 11.2, 11.8]),
        key(1.5, [0.6, 10.6, 11.2], "ease_in_out_sine"),
        key(3.0, [1.3, 9.4, 9.8], "ease_in_out_sine"),
        key(4.5, [2.9, 4.4, 5.1], "ease_in_out_cubic"),
        key(6.0, [0.4, 11.2, 11.8], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.6, 0.3, 0.1]),
        key(1.5, [-0.3, 0.35, 0.25], "ease_in_out_sine"),
        key(3.0, [0.35, 0.35, 0.6], "ease_in_out_sine"),
        key(4.5, [2.15, 0.6, 1.25], "ease_in_out_cubic"),
        key(6.0, [-0.6, 0.3, 0.1], "ease_in_out_cubic"),
      ]),
      camFov: track("$camera", "fov", [
        key(0, 36),
        key(1.5, 36, "ease_in_out_sine"),
        key(3.0, 34, "ease_in_out_sine"),
        key(4.5, 25, "ease_in_out_cubic"),
        key(6.0, 36, "ease_in_out_cubic"),
      ]),
      cyc1Move: track("cyc1", "position", [
        key(0, [-8.6, 0, 0.1]),
        key(3.0, [-5.6, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [-2.6, 0, 0.65], "ease_in_out_sine"),
      ]),
      cyc2Move: track("cyc2", "position", [
        key(0, [-3.4, 0, -2.55]),
        key(3.0, [-5.9, 0, -2.45], "ease_in_out_sine"),
        key(6.0, [-8.4, 0, -2.35], "ease_in_out_sine"),
      ]),
      cyc3Move: track("cyc3", "position", [
        key(0, [0.8, 0, -2.7]),
        key(3.0, [-2.2, 0, -2.65], "ease_in_out_sine"),
        key(6.0, [-5.2, 0, -2.55], "ease_in_out_sine"),
      ]),
      cyc4Move: track("cyc4", "position", [
        key(0, [-5.2, 0, 2.25]),
        key(1.5, [-2.8, 0, 2.0], "linear"),
        key(3.0, [0.1, 0, 1.65], "linear"),
        key(4.5, [2.35, 0, 1.25], "linear"),
        key(6.0, [4.6, 0, 0.9], "linear"),
      ]),
      cyc5Move: track("cyc5", "position", [
        key(0, [5.4, 0, -0.75]),
        key(3.0, [1.9, 0, -0.65], "ease_in_out_sine"),
        key(6.0, [-1.4, 0, -0.85], "ease_in_out_sine"),
      ]),
      cyc6Move: track("cyc6", "position", [
        key(0, [8.6, 0, 0.1]),
        key(3.0, [5.2, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [1.8, 0, 0.55], "ease_in_out_sine"),
      ]),
      cyc7Move: track("cyc7", "position", [
        key(0, [9.2, 0, 2.35]),
        key(3.0, [5.6, 0, 2.3], "ease_in_out_sine"),
        key(6.0, [2.0, 0, 2.15], "ease_in_out_sine"),
      ]),
    },
  },
});
