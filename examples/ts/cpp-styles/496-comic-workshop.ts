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
 * 496 — Comic Book Workshop
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Root stage node (allows crisp 6° counterclockwise Dutch roll at t=3.0s impact!)
nodes.stage = { transform: { position: [0, 0, 0], rotation: [0, 0, 0] } };

// --- Luminous Peach-Gold Amber Factory Wall + Deep Petrol-Teal Floor + Structural Braces ---
nodes.wall = {
  parent: "stage",
  mesh: mesh({ box: { size: [30, 16, 0.6] } }, { material: "amberWall" }),
  transform: { position: [0, 4.0, -5.8] },
};
nodes.floor = {
  parent: "stage",
  mesh: mesh({ box: { size: [30, 0.5, 16] } }, { material: "tealFloor" }),
  transform: { position: [0, -2.55, 0] },
};
// Striped lower-wall industrial hazard barrier + layered railing + vertical I-beams
const barrierStripes: Instance[] = [];
const beamInsts: Instance[] = [];
for (let i = 0; i < 16; i++) {
  barrierStripes.push({ position: [-11.2 + i * 1.5, -1.9, -4.8], rotation: [0, 0, -28], scale: [0.46, 1.35, 0.14] });
}
for (let i = 0; i < 7; i++) {
  beamInsts.push({ position: [-9.6 + i * 3.2, 2.2, -5.35], scale: [0.32, 10.5, 0.35] });
}
nodes.hazardBase = {
  parent: "stage",
  mesh: mesh({ box: { size: [26, 1.25, 0.18] } }, { material: "navyDark" }),
  transform: { position: [0, -1.9, -4.9] },
};
nodes.hazardStripes = {
  parent: "stage",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "mechYellow", instances: { list: barrierStripes } }),
};
nodes.wallBeams = {
  parent: "stage",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "navyShadow", instances: { list: beamInsts } }),
};

// Layered workshop railing & yellow floor safety markings
nodes.railBarTop = {
  parent: "stage",
  mesh: mesh({ box: { size: [24, 0.14, 0.14] } }, { material: "navyDark" }),
  transform: { position: [0, -0.32, -2.8] },
};
nodes.railBarMid = {
  parent: "stage",
  mesh: mesh({ box: { size: [24, 0.08, 0.1] } }, { material: "navyDark" }),
  transform: { position: [0, -1.05, -2.8] },
};
const railPosts: Instance[] = [];
const floorMarks: Instance[] = [];
for (let i = 0; i < 16; i++) {
  railPosts.push({ position: [-10.5 + i * 1.4, -1.32, -2.8], scale: [0.1, 2.05, 0.1] });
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

// Hanging workshop pendant lamps
for (let i = 0; i < 5; i++) {
  const x = -5.6 + i * 2.8;
  nodes[`cord${i}`] = {
    parent: "stage",
    mesh: mesh({ cylinder: { radius: 0.04, height: 3.4, segments: 8 } }, { material: "inkNavy" }),
    transform: { position: [x, 5.1, -2.2 - (i % 2) * 1.2] },
  };
  nodes[`shade${i}`] = {
    parent: "stage",
    mesh: mesh({ cone: { radius: 0.62, height: 0.42, segments: 14 } }, { material: "lampShade" }),
    transform: { position: [x, 3.45, -2.2 - (i % 2) * 1.2] },
  };
  nodes[`bulb${i}`] = {
    parent: "stage",
    mesh: mesh({ sphere: { radius: 0.22 } }, { material: "lampGlow" }),
    transform: { position: [x, 3.22, -2.2 - (i % 2) * 1.2] },
  };
}

// --- 8 Overlapping Background Workshop Gears at Varied Scales & Depths (Instanced Teeth/Spokes!) ---
function addGear(id: string, x: number, y: number, z: number, radius: number, teeth: number, mat: string) {
  nodes[id] = { parent: "stage", transform: { position: [x, y, z] } };
  nodes[`${id}Rim`] = {
    parent: id,
    mesh: mesh({ torus: { radius, tube: radius * 0.2 } }, { material: mat }),
    transform: { rotation: [90, 0, 0] },
  };
  nodes[`${id}Hub`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: radius * 0.32, height: 0.3, segments: 12 } }, { material: mat }),
    transform: { rotation: [90, 0, 0] },
  };
  const toothList: Instance[] = [];
  for (let t = 0; t < teeth; t++) {
    const a = (t / teeth) * Math.PI * 2;
    toothList.push({
      position: [Math.cos(a) * (radius * 1.18), Math.sin(a) * (radius * 1.18), 0],
      rotation: [0, 0, (a * 180) / Math.PI],
      scale: [radius * 0.22, radius * 0.26, 0.26],
    });
  }
  nodes[`${id}Teeth`] = {
    parent: id,
    mesh: mesh({ box: { size: [1, 1, 1] } }, { material: mat, instances: { list: toothList } }),
  };
}
addGear("gear0", -6.8, 0.4, -4.6, 2.0, 14, "gearBronze");
addGear("gear1", -4.2, -0.5, -4.1, 1.35, 12, "gearGold");
addGear("gear2", -1.6, 1.1, -4.7, 1.65, 14, "gearBronze");
addGear("gear3", 0.9, -0.3, -4.2, 1.5, 12, "gearGold");
addGear("gear4", 3.2, 1.4, -4.8, 1.85, 16, "gearBronze");
addGear("gear5", 5.8, -0.2, -4.2, 1.75, 14, "gearGold");
addGear("gear6", 8.0, 1.2, -4.7, 1.4, 12, "gearBronze");
addGear("gear7", -2.8, -1.2, -4.5, 0.95, 10, "gearGold");

// --- Left: Moustached Mechanic Operator (Yellow Shirt, Blue Overalls, Cyan Goggles!) ---
nodes.mechanic = { parent: "stage", transform: { position: [-5.1, -2.3, 0.45], rotation: [0, 22, 0] } };
nodes.mechLegsL = {
  parent: "mechanic",
  mesh: mesh({ capsule: { radius: 0.34, length: 1.45 } }, { material: "overallsBlue" }),
  transform: { position: [-0.36, 1.15, 0.08], rotation: [0, 0, -8] },
};
nodes.mechLegsR = {
  parent: "mechanic",
  mesh: mesh({ capsule: { radius: 0.34, length: 1.45 } }, { material: "overallsBlue" }),
  transform: { position: [0.36, 1.15, -0.06], rotation: [0, 0, 10] },
};
nodes.mechShirt = {
  parent: "mechanic",
  mesh: mesh({ rounded_box: { size: [1.58, 1.45, 0.86], radius: 0.28 } }, { material: "mechYellow" }),
  transform: { position: [0, 2.68, 0.02] },
};
nodes.mechBib = {
  parent: "mechanic",
  mesh: mesh({ box: { size: [1.18, 1.08, 0.92] } }, { material: "overallsBlue" }),
  transform: { position: [0.06, 2.38, 0.06] },
};
nodes.mechHead = {
  parent: "mechanic",
  mesh: mesh({ sphere: { radius: 0.64, segments: 14 } }, { material: "warmSkin" }),
  transform: { position: [0.06, 3.92, 0.1], scale: [1.04, 1.06, 0.94] },
};
nodes.mechCap = {
  parent: "mechanic",
  mesh: mesh({ sphere: { radius: 0.68, segments: 12 } }, { material: "overallsBlue" }),
  transform: { position: [-0.04, 4.44, 0.02], scale: [1.18, 0.56, 1.04], rotation: [0, 0, 12] },
};
// Cyan workshop goggles!
for (const [tag, x] of [
  ["L", 0.14],
  ["R", 0.48],
] as const) {
  nodes[`mechGogRim_${tag}`] = {
    parent: "mechanic",
    mesh: mesh({ torus: { radius: 0.21, tube: 0.05 } }, { material: "navyDark" }),
    transform: { position: [x, 4.06, 0.58], rotation: [90, 0, 0] },
  };
  nodes[`mechGogGlass_${tag}`] = {
    parent: "mechanic",
    mesh: mesh({ cylinder: { radius: 0.18, height: 0.06, segments: 12 } }, { material: "goggleCyan" }),
    transform: { position: [x, 4.06, 0.58], rotation: [90, 0, 0] },
  };
}
nodes.mechStache = {
  parent: "mechanic",
  mesh: mesh({ capsule: { radius: 0.14, length: 0.66 } }, { material: "inkNavy" }),
  transform: { position: [0.34, 3.68, 0.66], rotation: [0, 0, 82] },
};
// Mechanic's raised arm gripping & pulling the press lever!
nodes.mechArmR = {
  parent: "mechanic",
  mesh: mesh({ capsule: { radius: 0.28, length: 1.55 } }, { material: "mechYellow" }),
  transform: { position: [1.05, 3.35, 0.18], rotation: [0, 0, -52] },
};
nodes.mechHandR = {
  parent: "mechanic",
  mesh: mesh({ sphere: { radius: 0.26, segments: 10 } }, { material: "warmSkin" }),
  transform: { position: [1.75, 3.82, 0.24] },
};

// --- Tall Curved Articulated Press with Spring Assembly & Suspended Plunger ---
nodes.pressFoot = {
  parent: "stage",
  mesh: mesh({ box: { size: [1.95, 0.34, 1.35] } }, { material: "navyDark" }),
  transform: { position: [-3.55, -2.14, 0.2] },
};
nodes.pressPillar = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.34, height: 5.2, segments: 12 } }, { material: "navyDark" }),
  transform: { position: [-3.55, 0.55, 0.2] },
};
nodes.pressShoulder = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.56, height: 0.72, segments: 14 } }, { material: "mechYellow" }),
  transform: { position: [-3.55, 3.15, 0.2], rotation: [90, 0, 0] },
};
nodes.robotArm = {
  parent: "stage",
  transform: { position: [-3.55, 3.15, 0.2], rotation: [0, 0, 8] },
};
nodes.robotBeamA = {
  parent: "robotArm",
  mesh: mesh({ rounded_box: { size: [2.45, 0.48, 0.44], radius: 0.12 } }, { material: "navyDark" }),
  transform: { position: [1.18, 0.12, 0], rotation: [0, 0, 8] },
};
nodes.robotStripe = {
  parent: "robotArm",
  mesh: mesh({ box: { size: [2.0, 0.16, 0.48] } }, { material: "creamWhite" }),
  transform: { position: [1.18, 0.16, 0], rotation: [0, 0, 8] },
};
nodes.robotElbow = {
  parent: "robotArm",
  mesh: mesh({ cylinder: { radius: 0.44, height: 0.62, segments: 12 } }, { material: "mechYellow" }),
  transform: { position: [2.35, 0.25, 0], rotation: [90, 0, 0] },
};
// Spring coils + hanging cylindrical plunger directly above the paint can!
for (let sp = 0; sp < 4; sp++) {
  nodes[`spring_${sp}`] = {
    parent: "robotArm",
    mesh: mesh({ torus: { radius: 0.24, tube: 0.055 } }, { material: "creamWhite" }),
    transform: { position: [2.35, -0.35 - sp * 0.22, 0] },
  };
}
nodes.robotPlunger = {
  parent: "robotArm",
  mesh: mesh({ cylinder: { radius: 0.36, height: 1.45, segments: 14 } }, { material: "navyDark" }),
  transform: { position: [2.35, -1.78, 0] },
};

// --- Flared Paint Can with Cream Label Bands, Red Drips & Exposed Liquid Surface ---
nodes.barrel = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 1.02, height: 1.78, segments: 18 } }, { material: "navyDark" }),
  transform: { position: [-1.25, -1.4, 0.35] },
};
nodes.barrelRimTop = {
  parent: "stage",
  mesh: mesh({ torus: { radius: 1.06, tube: 0.08 } }, { material: "creamWhite" }),
  transform: { position: [-1.25, -0.5, 0.35] },
};
nodes.barrelBandA = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 1.05, height: 0.26, segments: 18 } }, { material: "creamWhite" }),
  transform: { position: [-1.25, -1.02, 0.35] },
};
nodes.barrelBandB = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 1.05, height: 0.18, segments: 18 } }, { material: "mechYellow" }),
  transform: { position: [-1.25, -1.76, 0.35] },
};
nodes.barrelPaint = {
  parent: "stage",
  mesh: mesh({ cylinder: { radius: 0.96, height: 0.16, segments: 18 } }, { material: "paintScarlet" }),
  transform: { position: [-1.25, -0.5, 0.35] },
};

// --- Connected Curling Scarlet Paint Splash Ribbon (0 at 1.5s -> HUGE erupting ribbon at 3.0s -> droplets falling at 4.5s!) ---
nodes.splash = { parent: "stage", transform: { position: [-1.0, -0.42, 0.45], scale: [0.01, 0.01, 0.01] } };
const splashRibbon: Array<[number, number, number, number, number]> = [
  [-0.1, 0.35, 0.42, 1.35, 18],
  [0.25, 0.98, 0.56, 1.48, -12],
  [0.78, 1.72, 0.68, 1.56, -34],
  [1.45, 2.24, 0.64, 1.52, -68],
  [2.12, 2.1, 0.54, 1.48, -112],
  [2.48, 1.45, 0.46, 1.4, -148],
  [2.22, 0.72, 0.36, 1.3, 152],
];
splashRibbon.forEach(([x, y, r, sx, rot], i) => {
  nodes[`splashSeg${i}`] = {
    parent: "splash",
    mesh: mesh({ capsule: { radius: r * 0.65, length: r * sx } }, { material: i % 3 === 1 ? "paintHotPink" : "paintScarlet" }),
    transform: { position: [x, y, 0.15], rotation: [0, 0, rot] },
  };
});
const dropInsts: Instance[] = [];
for (const [dx, dy, dz, r] of [
  [-0.85, 0.45, 0.2, 0.18],
  [0.95, 2.75, 0.3, 0.2],
  [1.95, 2.85, 0.32, 0.22],
  [2.85, 2.45, 0.36, 0.2],
  [3.25, 1.55, 0.42, 0.18],
  [2.9, 0.42, 0.5, 0.16],
  [3.55, -0.35, 0.62, 0.17],
] as const) {
  dropInsts.push({ position: [dx, dy, dz], scale: [r * 1.4, r * 0.85, r * 0.85] });
}
nodes.splashDrops = {
  parent: "splash",
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "paintScarlet", instances: { list: dropInsts } }),
};

// --- Expanding Irregular Scarlet Floor Puddle Beneath Observer's Lifted Shoe (Prominent at 4.5s!) ---
nodes.puddle = { parent: "stage", transform: { position: [2.2, -2.26, 0.95], scale: [0.01, 0.01, 0.01] } };
for (const [px, py, pz, sx, sz, k] of [
  [0.0, 0.0, 0.0, 2.6, 1.45, 0],
  [-0.95, 0.004, 0.35, 1.4, 0.95, 1],
  [1.15, 0.008, -0.25, 1.55, 0.9, 2],
  [0.35, 0.012, 0.68, 1.35, 0.8, 3],
] as const) {
  nodes[`pud_${k}`] = {
    parent: "puddle",
    mesh: mesh({ cylinder: { radius: 1, height: 0.04, segments: 16 } }, { material: "paintScarlet" }),
    transform: { position: [px, py, pz], scale: [sx, 1, sz] },
  };
}
// Wet reflective hot-pink highlight ovals flush on puddle surface
nodes.puddleGlintA = {
  parent: "puddle",
  mesh: mesh({ cylinder: { radius: 1, height: 0.02, segments: 12 } }, { material: "paintHotPink" }),
  transform: { position: [-0.45, 0.022, 0.28], rotation: [0, 16, 0], scale: [0.68, 1, 0.16] },
};
nodes.puddleGlintB = {
  parent: "puddle",
  mesh: mesh({ cylinder: { radius: 1, height: 0.02, segments: 12 } }, { material: "paintHotPink" }),
  transform: { position: [0.75, 0.024, -0.15], rotation: [0, -12, 0], scale: [0.52, 1, 0.14] },
};

// --- Right: Expressive Recoiling Observer with Independently Animated Lifted Left Boot! ---
nodes.hero = { parent: "stage", transform: { position: [3.15, -2.3, 0.65] } };
// Right planted boot & leg
nodes.soleR = {
  parent: "hero",
  mesh: mesh({ rounded_box: { size: [1.62, 0.34, 0.72], radius: 0.08 } }, { material: "inkNavy" }),
  transform: { position: [1.02, 0.18, -0.1], rotation: [0, -14, 0] },
};
nodes.bootR = {
  parent: "hero",
  mesh: mesh({ rounded_box: { size: [1.38, 0.66, 0.64], radius: 0.18 } }, { material: "creamWhite" }),
  transform: { position: [1.06, 0.58, -0.1], rotation: [0, -14, 0] },
};
nodes.legR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.36, length: 1.45 } }, { material: "navyDark" }),
  transform: { position: [0.56, 1.48, -0.02], rotation: [0, 0, 22] },
};
// Left boot & leg pivot — LIFTS HIGH OVER THE SCARLET FLOOR PUDDLE AT 4.5s!!
nodes.leftLegRig = {
  parent: "hero",
  transform: { position: [-0.45, 2.05, 0.25], rotation: [0, 0, 0] },
};
nodes.legL = {
  parent: "leftLegRig",
  mesh: mesh({ capsule: { radius: 0.36, length: 1.42 } }, { material: "navyDark" }),
  transform: { position: [-0.18, -0.68, 0.05], rotation: [0, 0, -14] },
};
nodes.soleL = {
  parent: "leftLegRig",
  mesh: mesh({ rounded_box: { size: [1.85, 0.38, 0.78], radius: 0.09 } }, { material: "inkNavy" }),
  transform: { position: [-0.48, -1.86, 0.24], rotation: [0, 16, 0] },
};
nodes.bootL = {
  parent: "leftLegRig",
  mesh: mesh({ rounded_box: { size: [1.58, 0.72, 0.68], radius: 0.2 } }, { material: "creamWhite" }),
  transform: { position: [-0.42, -1.44, 0.24], rotation: [0, 16, 0] },
};
// Red paint drops clinging to the lifted white boot at 4.5s!
nodes.bootSplash = {
  parent: "leftLegRig",
  mesh: mesh({ sphere: { radius: 0.16, segments: 8 } }, { material: "paintScarlet" }),
  transform: { position: [-0.95, -1.35, 0.58], scale: [1.2, 0.8, 0.5] },
};

// Broad angular shoulders, cream shirt, recoiling raised arms & expressive swept-hair head
nodes.torso = {
  parent: "hero",
  mesh: mesh({ rounded_box: { size: [1.96, 1.62, 0.96], radius: 0.28 } }, { material: "creamWhite" }),
  transform: { position: [0.1, 3.04, 0.06] },
};
nodes.tie = {
  parent: "hero",
  mesh: mesh({ cone: { radius: 0.28, height: 0.92, segments: 6 } }, { material: "paintScarlet" }),
  transform: { position: [-0.08, 3.5, 0.66], rotation: [0, 0, 180] },
};
nodes.heroArmL = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.38, length: 1.25 } }, { material: "creamWhite" }),
  transform: { position: [-1.05, 3.25, 0.32], rotation: [0, 0, 52] },
};
nodes.heroArmR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.38, length: 1.25 } }, { material: "creamWhite" }),
  transform: { position: [1.22, 3.25, 0.32], rotation: [0, 0, -48] },
};
nodes.heroHead = {
  parent: "hero",
  mesh: mesh({ sphere: { radius: 0.66, segments: 14 } }, { material: "warmSkin" }),
  transform: { position: [-0.12, 4.44, 0.18], scale: [1.02, 1.08, 0.92] },
};
nodes.heroHair = {
  parent: "hero",
  mesh: mesh({ sphere: { radius: 0.72, segments: 12 } }, { material: "inkNavy" }),
  transform: { position: [0.06, 5.0, 0.04], scale: [1.22, 0.62, 1.02], rotation: [0, 0, 22] },
};
for (const [tag, x] of [
  ["L", -0.44],
  ["R", -0.06],
] as const) {
  nodes[`eyeW${tag}`] = {
    parent: "hero",
    mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "creamWhite" }),
    transform: { position: [x, 4.58, 0.7] },
  };
  nodes[`eyeP${tag}`] = {
    parent: "hero",
    mesh: mesh({ sphere: { radius: 0.095, segments: 8 } }, { material: "inkNavy" }),
    transform: { position: [x - 0.05, 4.58, 0.88] },
  };
}
nodes.mustacheL = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.15, length: 0.46 } }, { material: "inkNavy" }),
  transform: { position: [-0.54, 4.2, 0.8], rotation: [0, 0, 72] },
};
nodes.mustacheR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.15, length: 0.46 } }, { material: "inkNavy" }),
  transform: { position: [0.02, 4.24, 0.8], rotation: [0, 0, -70] },
};

export default defineScene({
  camera: {
    position: [-2.6, 1.05, 7.6],
    target: [-2.5, 1.0, 0.2],
    fov: 42,
  },
  environment: {
    background: { solid: "#f4bc5c" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.8, softness: 1.2, strength: 0.9 }),
    lights: {
      amb: { ambient: { color: "#e6d0aa", intensity: 0.56 } },
      key: {
        directional: {
          direction: [-0.32, -0.72, -0.61],
          color: "#fff4d4",
          intensity: 2.55,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.55, -0.2, -0.6],
          color: "#d4b472",
          intensity: 0.44,
        },
      },
    },
  },
  materials: {
    amberWall: { color: "#e8b456", roughness: 0.92 },
    tealFloor: { color: "#686e54", roughness: 0.86 },
    gearBronze: {
      ...cel({ color: "#b67e36", thresholds: [0.35, 0.7], shadow_color: "#523222" }),
    },
    gearGold: {
      ...cel({ color: "#d69a42", thresholds: [0.35, 0.7], shadow_color: "#6a4224" }),
    },
    navyDark: {
      ...cel({ color: "#1c284a", thresholds: [0.35, 0.72], shadow_color: "#0e122c", rim: 0.26 }),
    },
    navyShadow: {
      ...cel({ color: "#28365c", thresholds: [0.35, 0.72], shadow_color: "#121632" }),
    },
    overallsBlue: {
      ...cel({ color: "#2c64a4", thresholds: [0.34, 0.72], shadow_color: "#162c56" }),
    },
    goggleCyan: { color: "#5ef2ff", emissive: "#32dcf2", emissive_intensity: 0.8, unlit: true },
    mechYellow: {
      ...cel({ color: "#ffd238", thresholds: [0.3, 0.68], shadow_color: "#b47c18", specular_cutoff: 0.72 }),
    },
    paintScarlet: {
      ...cel({
        color: "#f22232",
        thresholds: [0.28, 0.64],
        shadow_color: "#7a0c24",
        specular_cutoff: 0.62,
        specular_strength: 0.85,
      }),
    },
    paintHotPink: { color: "#ff7292", emissive: "#ff466c", emissive_intensity: 0.35, unlit: true },
    creamWhite: {
      ...cel({ color: "#fff6dc", thresholds: [0.32, 0.7], shadow_color: "#b2a498" }),
    },
    warmSkin: {
      ...cel({ color: "#fcb67c", thresholds: [0.32, 0.7], shadow_color: "#a85c42" }),
    },
    inkNavy: { color: "#11152f", roughness: 0.9 },
    lampShade: { color: "#c89e52", roughness: 0.85 },
    lampGlow: { color: "#fff8d8", emissive: "#ffe89e", emissive_intensity: 1.5 },
  },
  nodes,
  post: {
    exposure: 0.74,
    vignette: 0.12,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.15, radius: 0.9, bias: 0.03, power: 1.45, contactShadows: 0.85, contactLength: 0.68 }),
    grade: colorGrade({
      contrast: 1.2,
      saturation: 1.12,
      temperature: 0.08,
      shadows: "#121636",
      highlights: "#fff0c4",
      split: 0.28,
      lut: "kodak_warm",
      lutStrength: 0.38,
    }),
    stylise: {
      ...inkLines({
        mode: "depth_normal",
        width: 3.4,
        color: "#11152f",
        depthThreshold: 0.045,
        normalThreshold: 0.36,
        crease: 0.74,
        pressure: 0.68,
      }),
      // Luminance-masked halftone so dots cluster in shadows/forms instead of blanketing the bright amber wall!
      ...halftone({
        mode: "light",
        scale: 6.2,
        angle: 35,
        strength: 0.3,
        dotColor: "#121632",
      }),
      hatch: 0.36,
      hatch_scale: 6.0,
      hatch_threshold: 0.38,
      paper: 0.14,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // 3-shot comic choreography:
      // 1.5s: Mechanic pulling press above paint can (NO splash yet)
      // 3.0s: 6° counterclockwise Dutch-rolled wide shot as press slams can & scarlet ribbon erupts + observer recoils
      // 4.5s: Low floor-level close-up of lifted shoe over spreading scarlet floor puddle!
      camPos: track("$camera", "position", [
        key(0, [-2.75, 1.1, 7.6]),
        key(1.5, [-2.65, 1.05, 7.5], "ease_in_out_sine"),
        key(2.25, [-0.15, 0.85, 9.6], "ease_in_out_cubic"),
        key(3.0, [0.05, 0.82, 9.6], "ease_in_out_sine"),
        key(3.75, [1.85, -1.15, 4.85], "ease_in_out_cubic"),
        key(4.5, [1.95, -1.22, 4.7], "ease_in_out_sine"),
        key(6.0, [-2.75, 1.1, 7.6], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-2.65, 0.95, 0.2]),
        key(1.5, [-2.55, 0.95, 0.2], "ease_in_out_sine"),
        key(2.25, [0.15, 0.52, 0.2], "ease_in_out_cubic"),
        key(3.0, [0.25, 0.52, 0.2], "ease_in_out_sine"),
        key(3.75, [2.25, -1.65, 0.82], "ease_in_out_cubic"),
        key(4.5, [2.32, -1.68, 0.85], "ease_in_out_sine"),
        key(6.0, [-2.65, 0.95, 0.2], "ease_in_out_cubic"),
      ]),
      stageRoll: track("stage", "rotation", [
        key(0, [0, 0, 0]),
        key(1.8, [0, 0, 0]),
        key(3.0, [0, 0, 6], "ease_in_out_cubic"),
        key(3.9, [0, 0, 0], "ease_in_out_cubic"),
        key(6.0, [0, 0, 0]),
      ]),
      gear0Spin: track("gear0", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, 110])]),
      gear1Spin: track("gear1", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, -150])]),
      gear3Spin: track("gear3", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, 130])]),
      gear5Spin: track("gear5", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, -110])]),
      // Press suspended high at 1.5s -> slams down into paint can by 3.0s!
      armPump: track("robotArm", "rotation", [
        key(0, [0, 0, 10]),
        key(1.5, [0, 0, 8], "ease_in_out_sine"),
        key(2.55, [0, 0, -44], "ease_in_cubic"),
        key(3.2, [0, 0, -40], "ease_out_cubic"),
        key(4.5, [0, 0, -24], "ease_in_out_sine"),
        key(6.0, [0, 0, 10], "ease_in_out_sine"),
      ]),
      // Splash absent at 1.5s -> huge curling ribbon at 3.0s -> subsides at 4.5s as puddle spreads!
      splashPop: track("splash", "scale", [
        key(0, [0.01, 0.01, 0.01]),
        key(2.1, [0.01, 0.01, 0.01]),
        key(3.0, [1.18, 1.24, 1.05], "ease_out_cubic"),
        key(4.5, [0.32, 0.25, 0.5], "ease_in_out_cubic"),
        key(6.0, [0.01, 0.01, 0.01]),
      ]),
      // Puddle expands across floor by 4.5s!
      puddleSpread: track("puddle", "scale", [
        key(0, [0.01, 0.01, 0.01]),
        key(2.8, [0.01, 0.01, 0.01]),
        key(3.4, [0.55, 1.0, 0.55], "ease_out_cubic"),
        key(4.5, [1.22, 1.0, 1.22], "ease_out_cubic"),
        key(6.0, [0.01, 0.01, 0.01]),
      ]),
      // Observer recoils back at 3.0s and lifts left boot high above puddle at 4.5s!
      heroRecoil: track("hero", "rotation", [
        key(0, [0, 0, 0]),
        key(1.8, [0, 0, 0]),
        key(3.0, [0, 0, -14], "ease_out_cubic"),
        key(4.5, [0, 0, -6], "ease_in_out_sine"),
        key(6.0, [0, 0, 0], "ease_in_out_sine"),
      ]),
      leftShoeLift: track("leftLegRig", "rotation", [
        key(0, [0, 0, 0]),
        key(2.6, [0, 0, -6]),
        key(3.2, [0, 0, -24], "ease_out_cubic"),
        key(4.5, [0, 0, -48], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_cubic"),
      ]),
    },
  },
});
