import {
  ambientOcclusion,
  atmosphericFog,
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

const MODEL = "/showcase/cpp-styles/496.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 496 — Comic Book Workshop
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

nodes.stage = { transform: { position: [0, 0, 0], rotation: [0, 0, 0] } };

// --- Dusty Amber-Ochre Factory Wall + Cool Mottled Petroleum-Teal Floor (#356778!) ---
nodes.wall = {
  parent: "stage",
  mesh: mesh({ box: { size: [34, 18, 0.6] } }, { material: "amberWall", cast_shadows: false }),
  transform: { position: [0, 4.2, -6.2] },
};
nodes.floor = {
  parent: "stage",
  mesh: mesh({ box: { size: [34, 0.5, 18] } }, { material: "tealFloor", cast_shadows: false }),
  transform: { position: [0, -2.55, 0] },
};
const barrierStripes: Instance[] = [];
const beamInsts: Instance[] = [];
for (let i = 0; i < 16; i++) {
  barrierStripes.push({ position: [-11.2 + i * 1.5, -1.9, -5.0], rotation: [0, 0, -28], scale: [0.46, 1.32, 0.14] });
}
for (let i = 0; i < 7; i++) {
  beamInsts.push({ position: [-9.6 + i * 3.2, 2.2, -5.6], scale: [0.28, 10.5, 0.3] });
}
nodes.hazardBase = {
  parent: "stage",
  mesh: mesh({ box: { size: [28, 1.22, 0.18] } }, { material: "navyDark" }),
  transform: { position: [0, -1.9, -5.1] },
};
nodes.hazardStripes = {
  parent: "stage",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "mechYellow", instances: { list: barrierStripes } }),
};
nodes.wallBeams = {
  parent: "stage",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "gearBronze", instances: { list: beamInsts } }),
};

// Layered workshop railing & yellow floor markings
nodes.railBarTop = {
  parent: "stage",
  mesh: mesh({ box: { size: [26, 0.12, 0.12] } }, { material: "navyDark" }),
  transform: { position: [0, -0.32, -3.0] },
};
nodes.railBarMid = {
  parent: "stage",
  mesh: mesh({ box: { size: [26, 0.07, 0.09] } }, { material: "navyDark" }),
  transform: { position: [0, -1.05, -3.0] },
};
const railPosts: Instance[] = [];
const floorMarks: Instance[] = [];
for (let i = 0; i < 16; i++) {
  railPosts.push({ position: [-10.5 + i * 1.4, -1.32, -3.0], scale: [0.09, 2.05, 0.09] });
}
for (let i = 0; i < 10; i++) {
  floorMarks.push({ position: [-6.8 + i * 1.55, -2.28, 1.45], scale: [0.75, 0.03, 0.16] });
}
nodes.railPosts = {
  parent: "stage",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "navyDark", instances: { list: railPosts } }),
};
nodes.floorSafety = {
  parent: "stage",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "mechYellow", instances: { list: floorMarks } }),
};

for (let i = 0; i < 5; i++) {
  const x = -5.6 + i * 2.8;
  nodes[`cord${i}`] = {
    parent: "stage",
    mesh: mesh({ cylinder: { radius: 0.035, height: 3.4, segments: 8 } }, { material: "inkNavy" }),
    transform: { position: [x, 5.1, -2.4 - (i % 2) * 1.2] },
  };
  nodes[`shade${i}`] = {
    parent: "stage",
    mesh: mesh({ cone: { radius: 0.58, height: 0.4, segments: 14 } }, { material: "lampShade" }),
    transform: { position: [x, 3.45, -2.4 - (i % 2) * 1.2] },
  };
  nodes[`bulb${i}`] = {
    parent: "stage",
    mesh: mesh({ sphere: { radius: 0.2 } }, { material: "lampGlow" }),
    transform: { position: [x, 3.22, -2.4 - (i % 2) * 1.2] },
  };
}

// --- 8 Layered Background Workshop Gears softened into Dusty Amber Haze ---
function addGear(id: string, x: number, y: number, z: number, radius: number, teeth: number, mat: string) {
  nodes[id] = { parent: "stage", transform: { position: [x, y, z] } };
  nodes[`${id}Rim`] = {
    parent: id,
    mesh: mesh({ torus: { radius, tube: radius * 0.2 } }, { material: mat }),
    transform: { rotation: [90, 0, 0] },
  };
  nodes[`${id}Hub`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: radius * 0.32, height: 0.28, segments: 12 } }, { material: mat }),
    transform: { rotation: [90, 0, 0] },
  };
  const toothList: Instance[] = [];
  for (let t = 0; t < teeth; t++) {
    const a = (t / teeth) * Math.PI * 2;
    toothList.push({
      position: [Math.cos(a) * (radius * 1.18), Math.sin(a) * (radius * 1.18), 0],
      rotation: [0, 0, (a * 180) / Math.PI],
      scale: [radius * 0.22, radius * 0.26, 0.24],
    });
  }
  nodes[`${id}Teeth`] = {
    parent: id,
    mesh: mesh({ box: { size: [1, 1, 1] } }, { material: mat, instances: { list: toothList } }),
  };
}
addGear("gear0", -6.8, 0.5, -4.9, 2.0, 14, "gearBronze");
addGear("gear1", -4.2, -0.4, -4.4, 1.35, 12, "gearGold");
addGear("gear2", -1.6, 1.2, -5.0, 1.65, 14, "gearBronze");
addGear("gear3", 0.9, -0.3, -4.5, 1.5, 12, "gearGold");
addGear("gear4", 3.2, 1.4, -5.1, 1.85, 16, "gearBronze");
addGear("gear5", 5.8, -0.2, -4.5, 1.75, 14, "gearGold");
addGear("gear6", 8.0, 1.2, -5.0, 1.4, 12, "gearBronze");
addGear("gear7", -2.8, -1.2, -4.8, 0.95, 10, "gearGold");

// --- Left: Sculpted Mechanic Operator (shifted slightly left at 1.5s, sculpted head, brass goggles, overalls & bent limbs!) ---
nodes.mechanic = { parent: "stage", transform: { position: [-5.55, -2.3, 0.45], rotation: [0, 26, 0] } };
nodes.mechTorso = {
  parent: "mechanic",
  mesh: mesh(part("worker_torso"), { material: "overallsBlue" }),
  transform: { position: [0, 1.35, 0], scale: [1.38, 1.32, 1.28] },
};
nodes.mechShirt = {
  parent: "mechanic",
  mesh: mesh({ sphere: { radius: 0.72, segments: 12 } }, { material: "mechYellow" }),
  transform: { position: [0, 2.86, 0.02], scale: [1.14, 0.78, 0.85] },
};
nodes.mechBandana = {
  parent: "mechanic",
  mesh: mesh({ torus: { radius: 0.42, tube: 0.14 } }, { material: "paintScarlet" }),
  transform: { position: [0.02, 3.45, 0.1] },
};
nodes.mechHead = {
  parent: "mechanic",
  mesh: mesh(part("worker_head"), { material: "warmSkin" }),
  transform: { position: [0.06, 3.92, 0.1], scale: [1.28, 1.26, 1.24] },
};
nodes.mechCap = {
  parent: "mechanic",
  mesh: mesh({ sphere: { radius: 0.62, segments: 12 } }, { material: "overallsBlue" }),
  transform: { position: [-0.04, 4.38, 0.02], scale: [1.16, 0.54, 1.04], rotation: [0, 0, 12] },
};
for (const [tag, x] of [
  ["L", 0.12],
  ["R", 0.44],
] as const) {
  nodes[`mechGogRim_${tag}`] = {
    parent: "mechanic",
    mesh: mesh({ torus: { radius: 0.19, tube: 0.048 } }, { material: "gearGold" }),
    transform: { position: [x, 4.02, 0.56], rotation: [90, 0, 0] },
  };
  nodes[`mechGogGlass_${tag}`] = {
    parent: "mechanic",
    mesh: mesh({ cylinder: { radius: 0.16, height: 0.05, segments: 12 } }, { material: "goggleCyan" }),
    transform: { position: [x, 4.02, 0.56], rotation: [90, 0, 0] },
  };
}
nodes.mechStache = {
  parent: "mechanic",
  mesh: mesh({ capsule: { radius: 0.12, length: 0.58 } }, { material: "inkNavy" }),
  transform: { position: [0.3, 3.66, 0.62], rotation: [0, 0, 82] },
};
nodes.mechLegL = {
  parent: "mechanic",
  mesh: mesh(part("worker_limb"), { material: "overallsBlue" }),
  transform: { position: [-0.36, 1.56, 0.08], scale: [1.48, 1.65, 1.48] },
};
nodes.mechLegR = {
  parent: "mechanic",
  mesh: mesh(part("worker_limb"), { material: "overallsBlue" }),
  transform: { position: [0.34, 1.56, -0.06], rotation: [0, 0, 10], scale: [-1.48, 1.65, 1.48] },
};
nodes.mechBootL = {
  parent: "mechanic",
  mesh: mesh(part("worker_boot"), { material: "inkNavy" }),
  transform: { position: [-0.36, 0.0, 0.3], scale: [0.9, 0.9, 0.9] },
};
nodes.mechBootR = {
  parent: "mechanic",
  mesh: mesh(part("worker_boot"), { material: "inkNavy" }),
  transform: { position: [0.36, 0.0, 0.18], scale: [0.9, 0.9, 0.9] },
};
nodes.mechArmR = {
  parent: "mechanic",
  mesh: mesh(part("worker_limb"), { material: "mechYellow" }),
  transform: { position: [0.68, 3.16, 0.18], rotation: [0, 0, 118], scale: [1.35, 1.55, 1.35] },
};

// --- Curved Articulated Press Arm (baked press_arm mesh) + Flared Paint Can with Drips ---
nodes.pressFoot = {
  parent: "stage",
  mesh: mesh({ box: { size: [1.85, 0.32, 1.3] } }, { material: "navyDark" }),
  transform: { position: [-3.7, -2.14, 0.2] },
};
nodes.pressPillar = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.3, height: 5.2, segments: 12 } }, { material: "navyDark" }),
  transform: { position: [-3.7, 0.55, 0.2] },
};
nodes.pressShoulder = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.44, height: 0.62, segments: 14 } }, { material: "gearGold" }),
  transform: { position: [-3.7, 3.1, 0.2], rotation: [90, 0, 0] },
};
nodes.robotArm = {
  parent: "stage",
  transform: { position: [-3.7, 3.1, 0.2], rotation: [0, 0, 8] },
};
nodes.pressArmMesh = {
  parent: "robotArm",
  mesh: mesh(part("press_arm"), { material: "navyDark" }),
  transform: { position: [0, 0, 0], scale: [0.96, 1.0, 1.0] },
};
for (let sp = 0; sp < 4; sp++) {
  nodes[`spring_${sp}`] = {
    parent: "robotArm",
    mesh: mesh({ torus: { radius: 0.22, tube: 0.048 } }, { material: "gearGold" }),
    transform: { position: [2.48, -0.78 - sp * 0.2, 0] },
  };
}
nodes.robotPlunger = {
  parent: "robotArm",
  mesh: mesh({ cylinder: { radius: 0.32, height: 1.35, segments: 14 } }, { material: "navyDark" }),
  transform: { position: [2.48, -2.02, 0] },
};

// Paint barrel with label stripes & red rim drips
nodes.barrel = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.98, height: 1.76, segments: 18 } }, { material: "navyDark" }),
  transform: { position: [-1.25, -1.42, 0.35] },
};
nodes.barrelRimTop = {
  parent: "stage",
  mesh: mesh({ torus: { radius: 1.02, tube: 0.075 } }, { material: "creamWhite" }),
  transform: { position: [-1.25, -0.52, 0.35] },
};
nodes.barrelBandA = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 1.01, height: 0.24, segments: 18 } }, { material: "creamWhite" }),
  transform: { position: [-1.25, -1.04, 0.35] },
};
nodes.barrelBandB = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 1.01, height: 0.16, segments: 18 } }, { material: "mechYellow" }),
  transform: { position: [-1.25, -1.78, 0.35] },
};
nodes.barrelPaint = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.92, height: 0.16, segments: 18 } }, { material: "paintScarlet" }),
  transform: { position: [-1.25, -0.52, 0.35] },
};
// Rim paint drips down barrel side
const barrelDrips: Instance[] = [];
for (let d = 0; d < 7; d++) {
  const a = -0.7 + d * 0.28;
  const h = 0.26 + ((d * 3) % 4) * 0.14;
  barrelDrips.push({
    position: [-1.25 + Math.sin(a) * 1.02, -0.58 - h * 0.5, 0.35 + Math.cos(a) * 1.02],
    scale: [0.06, h, 0.06],
  });
}
nodes.barrelDrips = {
  parent: "stage",
  mesh: mesh({ capsule: { radius: 0.5, length: 0.8 } }, { material: "paintScarlet", instances: { list: barrelDrips } }),
};

// --- Continuous Curling Fluid Paint Splash Ribbon (baked paint_splash mesh) + Satellite Droplets ---
nodes.splash = { parent: "stage", transform: { position: [-1.05, -0.45, 0.45], scale: [0.01, 0.01, 0.01] } };
nodes.splashMesh = {
  parent: "splash",
  mesh: mesh(part("paint_splash"), { material: "paintScarlet" }),
  transform: { position: [0, 0, 0], scale: [1.15, 1.15, 1.15] },
};
// Falling droplets hanging beneath the lifted boot at 4.5s!
const airDrops: Instance[] = [];
for (let d = 0; d < 14; d++) {
  airDrops.push({
    position: [1.6 + ((d * 19) % 10) * 0.16, -0.5 - ((d * 11) % 7) * 0.22, 0.72 + ((d * 7) % 5) * 0.1],
    scale: [0.075, 0.14, 0.075],
  });
}
nodes.airDrops = {
  parent: "stage",
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "paintScarlet", instances: { list: airDrops } }),
  transform: { position: [0, 0, 0], scale: [0.01, 0.01, 0.01] },
};

// --- Irregular Scalloped Floor Puddle (baked paint_puddle mesh) ---
nodes.puddle = { parent: "stage", transform: { position: [2.0, -2.26, 0.9], scale: [0.01, 0.01, 0.01] } };
nodes.puddleMesh = {
  parent: "puddle",
  mesh: mesh(part("paint_puddle"), { material: "paintScarlet" }),
  transform: { position: [0, 0, 0], scale: [1.1, 1.0, 0.82] },
};
nodes.puddleGlint = {
  parent: "puddle",
  mesh: mesh({ cylinder: { radius: 0.55, height: 0.02, segments: 12 } }, { material: "paintHotPink" }),
  transform: { position: [-0.35, 0.03, 0.2], rotation: [0, 14, 0], scale: [1.0, 1.0, 0.26] },
};

// --- Right: Sculpted Recoiling Inspector (+20% presence at 3.0s, dominant foreground boot at 4.5s!) ---
nodes.hero = { parent: "stage", transform: { position: [2.65, -2.3, 0.65], scale: [1.02, 1.04, 1.0] } };
nodes.bootR = {
  parent: "hero",
  mesh: mesh(part("worker_boot"), { material: "creamWhite" }),
  transform: { position: [0.86, 0.0, -0.04], rotation: [0, -18, 0], scale: [1.32, 1.24, 1.38] },
};
nodes.legR = {
  parent: "hero",
  mesh: mesh(part("worker_limb"), { material: "navyDark" }),
  transform: { position: [0.46, 2.0, 0.0], rotation: [0, 0, 16], scale: [1.65, 1.9, 1.65] },
};
// Independently animated lifted left leg + chunky sculpted work boot!
nodes.leftLegRig = {
  parent: "hero",
  transform: { position: [-0.42, 2.0, 0.22], rotation: [0, 0, 0] },
};
nodes.legL = {
  parent: "leftLegRig",
  mesh: mesh(part("worker_limb"), { material: "navyDark" }),
  transform: { position: [0, 0, 0], rotation: [0, 0, -12], scale: [-1.65, 1.9, 1.65] },
};
nodes.bootL = {
  parent: "leftLegRig",
  mesh: mesh(part("worker_boot"), { material: "creamWhite" }),
  transform: { position: [-0.45, -1.94, 0.28], rotation: [0, 20, 0], scale: [1.46, 1.34, 1.52] },
};
nodes.torso = {
  parent: "hero",
  mesh: mesh(part("inspector_jacket"), { material: "creamWhite" }),
  transform: { position: [0.04, 1.68, 0.04], scale: [1.05, 1.0, 1.05] },
};
nodes.tie = {
  parent: "hero",
  mesh: mesh({ cone: { radius: 0.22, height: 0.86, segments: 6 } }, { material: "paintScarlet" }),
  transform: { position: [-0.06, 3.38, 0.62], rotation: [0, 0, 180] },
};
nodes.heroArmL = {
  parent: "hero",
  mesh: mesh(part("worker_limb"), { material: "creamWhite" }),
  transform: { position: [-0.72, 3.68, 0.26], rotation: [0, 0, 22], scale: [1.3, 1.35, 1.3] },
};
nodes.heroArmR = {
  parent: "hero",
  mesh: mesh(part("worker_limb"), { material: "creamWhite" }),
  transform: { position: [0.76, 3.68, 0.26], rotation: [0, 0, -24], scale: [-1.3, 1.35, 1.3] },
};
nodes.heroHead = {
  parent: "hero",
  mesh: mesh(part("inspector_head"), { material: "warmSkin" }),
  transform: { position: [-0.08, 4.44, 0.16], scale: [1.18, 1.18, 1.16] },
};
nodes.heroHair = {
  parent: "hero",
  mesh: mesh(part("inspector_hair"), { material: "inkNavy" }),
  transform: { position: [-0.02, 4.62, 0.12], scale: [1.15, 1.15, 1.15] },
};
for (const [tag, x] of [
  ["L", -0.36],
  ["R", -0.02],
] as const) {
  nodes[`eyeW${tag}`] = {
    parent: "hero",
    mesh: mesh({ sphere: { radius: 0.18, segments: 10 } }, { material: "creamWhite" }),
    transform: { position: [x, 4.54, 0.64] },
  };
  nodes[`eyeP${tag}`] = {
    parent: "hero",
    mesh: mesh({ sphere: { radius: 0.08, segments: 8 } }, { material: "inkNavy" }),
    transform: { position: [x - 0.04, 4.54, 0.8] },
  };
}
nodes.mustacheL = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.12, length: 0.4 } }, { material: "inkNavy" }),
  transform: { position: [-0.46, 4.18, 0.72], rotation: [0, 0, 72] },
};
nodes.mustacheR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.12, length: 0.4 } }, { material: "inkNavy" }),
  transform: { position: [0.02, 4.22, 0.72], rotation: [0, 0, -70] },
};

export default defineScene({
  camera: {
    position: [-2.8, 1.0, 8.2],
    target: [-2.7, 0.9, 0.2],
    fov: 42,
  },
  environment: {
    background: { solid: "#dda34d" },
    fog: atmosphericFog({
      color: "#d99f4c",
      density: 0.032,
      height: 1.5,
      heightFalloff: 5.5,
      start: 6.2,
      maxOpacity: 0.46,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.6, softness: 1.1, strength: 0.92 }),
    lights: {
      amb: { ambient: { color: "#dec8a8", intensity: 0.52 } },
      key: {
        directional: {
          direction: [-0.32, -0.72, -0.61],
          color: "#fff0cc",
          intensity: 2.5,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.55, -0.2, -0.6],
          color: "#8eb2be",
          intensity: 0.46,
        },
      },
    },
  },
  materials: {
    // Luminous golden honey-ochre workshop wall (#F0B254) + saturated petrol-teal floor (#226A7E)!
    amberWall: { color: "#f0b254", roughness: 0.92 },
    tealFloor: {
      color: "#226a7e",
      roughness: 0.88,
      surface: { pattern: "stucco", bump: 0.45, scale: 6.0, contrast: 0.22 },
    },
    gearBronze: {
      ...cel({ color: "#a4743c", thresholds: [0.35, 0.7], shadow_color: "#523624" }),
    },
    gearGold: {
      ...cel({ color: "#c89448", thresholds: [0.35, 0.7], shadow_color: "#6a4626" }),
    },
    navyDark: {
      ...cel({ color: "#1a243a", thresholds: [0.34, 0.72], shadow_color: "#0b0e1c", rim: 0.24 }),
    },
    overallsBlue: {
      ...cel({ color: "#2c649c", thresholds: [0.34, 0.72], shadow_color: "#152b4e" }),
    },
    goggleCyan: { color: "#68edf8", emissive: "#38d6e8", emissive_intensity: 0.75, unlit: true },
    mechYellow: {
      ...cel({ color: "#e8ba3a", thresholds: [0.3, 0.68], shadow_color: "#9a6c1c" }),
    },
    paintScarlet: {
      ...cel({
        color: "#dc242c",
        thresholds: [0.28, 0.64],
        shadow_color: "#680c1c",
        specular_cutoff: 0.66,
        specular_strength: 0.75,
      }),
    },
    paintHotPink: { color: "#f67890", emissive: "#ea5272", emissive_intensity: 0.28, unlit: true },
    creamWhite: {
      ...cel({ color: "#f4edd8", thresholds: [0.32, 0.7], shadow_color: "#9ea2a6" }),
    },
    warmSkin: {
      ...cel({ color: "#f0ac74", thresholds: [0.32, 0.7], shadow_color: "#9e543e" }),
    },
    inkNavy: { color: "#0f1220", roughness: 0.94 },
    lampShade: { color: "#b68e4c", roughness: 0.88 },
    lampGlow: { color: "#fff4cc", emissive: "#ffe494", emissive_intensity: 1.35 },
  },
  nodes,
  post: {
    exposure: 0.82,
    vignette: 0.12,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.18, radius: 0.88, bias: 0.028, power: 1.48, contactShadows: 0.88, contactLength: 0.68 }),
    grade: colorGrade({
      contrast: 1.24,
      saturation: 1.14,
      temperature: 0.08,
      shadows: "#101733",
      highlights: "#fff4cc",
      split: 0.24,
      lut: "kodak_warm",
      lutStrength: 0.3,
    }),
    stylise: {
      ...inkLines({
        mode: "depth_normal",
        width: 3.3,
        color: "#101733",
        depthThreshold: 0.048,
        normalThreshold: 0.38,
        crease: 0.76,
        pressure: 0.72,
      }),
      ...halftone({
        mode: "light",
        scale: 4.2,
        angle: 35,
        strength: 0.56,
        dotColor: "#101733",
      }),
      hatch: 0.42,
      hatch_scale: 5.5,
      hatch_threshold: 0.36,
      paper: 0.18,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Aggressive 4.5s low-angle boot close-up confronting the camera directly above the crimson puddle!
      camPos: track("$camera", "position", [
        key(0, [-2.95, 1.05, 8.2]),
        key(1.5, [-2.85, 0.98, 8.1], "ease_in_out_sine"),
        key(2.25, [-0.1, 0.85, 9.6], "ease_in_out_cubic"),
        key(3.0, [0.05, 0.82, 9.6], "ease_in_out_sine"),
        key(3.75, [1.55, -1.0, 5.4], "ease_in_out_cubic"),
        key(4.5, [1.58, -1.04, 5.3], "ease_in_out_sine"),
        key(6.0, [-2.95, 1.05, 8.2], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-2.85, 0.85, 0.2]),
        key(1.5, [-2.75, 0.85, 0.2], "ease_in_out_sine"),
        key(2.25, [0.15, 0.52, 0.2], "ease_in_out_cubic"),
        key(3.0, [0.25, 0.52, 0.2], "ease_in_out_sine"),
        key(3.75, [1.75, -1.26, 0.72], "ease_in_out_cubic"),
        key(4.5, [1.78, -1.28, 0.74], "ease_in_out_sine"),
        key(6.0, [-2.85, 0.85, 0.2], "ease_in_out_cubic"),
      ]),
      stageRoll: track("stage", "rotation", [
        key(0, [0, 0, 0]),
        key(1.8, [0, 0, 0]),
        key(3.0, [0, 0, 9], "ease_in_out_cubic"),
        key(3.9, [0, 0, 0], "ease_in_out_cubic"),
        key(6.0, [0, 0, 0]),
      ]),
      gear0Spin: track("gear0", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, 110])]),
      gear1Spin: track("gear1", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, -150])]),
      gear3Spin: track("gear3", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, 130])]),
      gear5Spin: track("gear5", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, -110])]),
      armPump: track("robotArm", "rotation", [
        key(0, [0, 0, 10]),
        key(1.5, [0, 0, 8], "ease_in_out_sine"),
        key(2.55, [0, 0, -44], "ease_in_cubic"),
        key(3.2, [0, 0, -40], "ease_out_cubic"),
        key(4.5, [0, 0, -24], "ease_in_out_sine"),
        key(6.0, [0, 0, 10], "ease_in_out_sine"),
      ]),
      splashPop: track("splash", "scale", [
        key(0, [0.01, 0.01, 0.01]),
        key(2.1, [0.01, 0.01, 0.01]),
        key(3.0, [1.22, 1.28, 1.1], "ease_out_cubic"),
        key(4.5, [0.22, 0.18, 0.35], "ease_in_out_cubic"),
        key(6.0, [0.01, 0.01, 0.01]),
      ]),
      airDropsShow: track("airDrops", "scale", [
        key(0, [0.01, 0.01, 0.01]),
        key(3.2, [0.01, 0.01, 0.01]),
        key(4.5, [1.0, 1.0, 1.0], "ease_out_cubic"),
        key(6.0, [0.01, 0.01, 0.01]),
      ]),
      puddleSpread: track("puddle", "scale", [
        key(0, [0.01, 0.01, 0.01]),
        key(2.8, [0.01, 0.01, 0.01]),
        key(3.4, [0.55, 1.0, 0.55], "ease_out_cubic"),
        key(4.5, [1.18, 1.0, 1.18], "ease_out_cubic"),
        key(6.0, [0.01, 0.01, 0.01]),
      ]),
      heroRecoil: track("hero", "rotation", [
        key(0, [0, 0, 0]),
        key(1.8, [0, 0, 0]),
        key(3.0, [0, 0, -12], "ease_out_cubic"),
        key(4.5, [0, 0, -5], "ease_in_out_sine"),
        key(6.0, [0, 0, 0], "ease_in_out_sine"),
      ]),
      leftShoeLift: track("leftLegRig", "rotation", [
        key(0, [0, 0, 0]),
        key(2.6, [0, 0, -6]),
        key(3.2, [0, 0, -22], "ease_out_cubic"),
        key(4.5, [0, 0, -44], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_cubic"),
      ]),
    },
  },
});
