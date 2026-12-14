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
 * 271 — Tilt-Shift Miniatures (Market Street Cyclists & Spilled Oranges)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Combines `tiltShift()` miniature depth of field, `softShadows()` PCSS
 * long diagonal sunlight shadows, `ambientOcclusion()` contact shadows under
 * tires/crates/oranges, `atmosphericFog()` warm aerial depth, `kodak_warm`
 * filmic grading, and GPU-instanced crowd density (market shoppers, extra
 * commuter cyclists, produce piles, and 60 spilled oranges).
 */

const nodes: Record<string, Node> = {};

// Street tilted at a gentle photographic diagonal matching the original framing
nodes.street = { transform: { position: [0, 0, 0], rotation: [0, -13, 0] } };

// Warm weathered textured asphalt + stone curbs & sidewalks
nodes.road = {
  parent: "street",
  mesh: mesh({ box: { size: [40, 0.2, 8.8] } }, { material: "asphalt", cast_shadows: false }),
  transform: { position: [0, -0.1, 0] },
};
for (const [tz, tw, tag] of [
  [-2.05, 1.45, "a"],
  [1.95, 1.55, "b"],
] as const) {
  nodes[`asphaltWear_${tag}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [38, 0.01, tw] } }, { material: "asphaltDark", cast_shadows: false }),
    transform: { position: [0, 0.006, tz] },
  };
}
nodes.curbTop = {
  parent: "street",
  mesh: mesh({ box: { size: [40, 0.22, 0.36] } }, { material: "curbStone" }),
  transform: { position: [0, 0.06, -4.5] },
};
nodes.curbBot = {
  parent: "street",
  mesh: mesh({ box: { size: [40, 0.22, 0.36] } }, { material: "curbStone" }),
  transform: { position: [0, 0.06, 4.5] },
};
nodes.walkTop = {
  parent: "street",
  mesh: mesh({ box: { size: [40, 0.28, 6.8] } }, { material: "sidewalk", cast_shadows: false }),
  transform: { position: [0, 0.02, -8.0] },
};
nodes.walkBot = {
  parent: "street",
  mesh: mesh({ box: { size: [40, 0.28, 7.0] } }, { material: "sidewalk", cast_shadows: false }),
  transform: { position: [0, 0.02, 8.1] },
};

// Instanced weathered warm-ivory zebra crosswalk stripes + lane dashes
const zebraList: Instance[] = [];
for (let z = 0; z < 8; z++) {
  zebraList.push({ position: [-3.4, 0.016, -3.55 + z * 1.02], scale: [3.3, 0.022, 0.62] });
}
const dashList: Instance[] = [];
for (let d = -10; d <= 10; d++) {
  if (d >= -3 && d <= -1) continue;
  dashList.push({ position: [d * 1.75, 0.016, 0.05], scale: [0.95, 0.02, 0.13] });
}
nodes.roadMarkings = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "roadWhite", cast_shadows: false, instances: { list: [...zebraList, ...dashList] } }),
};

// GPU-instanced top-edge market stalls (counters, dark backdrops, 48 produce crates, 64 striped awning panels + valances)
const topStallPalette = ["#b88c28", "#1f6a72", "#284c7c", "#98345c", "#b84e1c", "#326c2a", "#9c2a24"] as const;
const producePalette = ["#b42c20", "#3a7a28", "#d86e14", "#c49422", "#8e2d5a", "#4e8a38"] as const;
const counterInst: Instance[] = [];
const backInst: Instance[] = [];
const binInst: Instance[] = [];
const awningInst: Instance[] = [];
const valanceInst: Instance[] = [];

for (let si = 0; si < 7; si++) {
  const sx = -12.4 + si * 4.1;
  const col = topStallPalette[si % topStallPalette.length];
  counterInst.push({ position: [sx, 0.68, -5.6], scale: [3.65, 1.05, 1.6] });
  backInst.push({ position: [sx, 1.32, -6.9], scale: [3.65, 2.35, 0.3] });
  for (let b = 0; b < 4; b++) {
    binInst.push({
      position: [sx - 1.28 + b * 0.85, 1.18, -5.12],
      scale: [0.76, 0.42, 0.82],
      color: producePalette[(si * 3 + b) % producePalette.length],
    });
  }
  for (let st = 0; st < 8; st++) {
    const c = st % 2 === 0 ? col : "#c8c0b0";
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

// Foreground bottom-edge stalls + terracotta roof tiles (softly defocused by tilt-shift)
const botStallPalette = ["#2e6a26", "#b84e1c", "#a42822", "#be8e24", "#244c7e", "#1e666e"] as const;
const roofInst: Instance[] = [];
const ribInst: Instance[] = [];
for (let si = 0; si < 6; si++) {
  const sx = -11.5 + si * 4.7;
  const col = botStallPalette[si % botStallPalette.length];
  roofInst.push({ position: [sx, 2.55, 8.9], rotation: [-10, 0, 0], scale: [4.65, 1.9, 4.4] });
  for (let r = 0; r < 5; r++) {
    ribInst.push({ position: [sx - 1.88 + r * 0.94, 3.55, 8.9], rotation: [-10, 0, 0], scale: [0.22, 0.16, 4.3] });
  }
  for (let st = 0; st < 9; st++) {
    awningInst.push({
      position: [sx - 2.0 + st * 0.5, 2.25, 5.75],
      rotation: [-18, 0, 0],
      scale: [0.5, 0.12, 2.5],
      color: st % 2 === 0 ? col : "#c8c0b0",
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
nodes.foregroundRibs = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "terracottaDark", instances: { list: ribInst } }),
};

// GPU-instanced market shoppers browsing along the upper sidewalk (adds genuine street-crowd scale!)
const shopperTorsos: Instance[] = [];
const shopperHeads: Instance[] = [];
const shopperLegs: Instance[] = [];
const coatColors = ["#38546e", "#8e3c32", "#4e6446", "#9a7638", "#58486c", "#2e646e", "#6e5242"] as const;
for (let p = 0; p < 18; p++) {
  const px = -11.8 + p * 1.38 + ((p * 17) % 5) * 0.12;
  const pz = -4.25 + ((p * 11) % 3) * 0.22;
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

// Fallen cyclist beside tipped wooden crate + 54 GPU-instanced spilled oranges across the crosswalk!
nodes.fallenRider = {
  parent: "street",
  transform: { position: [-3.4, 0.22, -0.35], rotation: [0, 22, 0] },
};
nodes.fallenTorso = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.2, length: 0.55 } }, { material: "stallYellow" }),
  transform: { position: [0, 0.05, 0], rotation: [0, 0, 78] },
};
nodes.fallenLegs = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.13, length: 0.58 } }, { material: "riderPants" }),
  transform: { position: [-0.45, 0.02, 0.15], rotation: [15, 0, 82] },
};
nodes.fallenHead = {
  parent: "fallenRider",
  mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "skin" }),
  transform: { position: [0.42, 0.1, -0.05] },
};
nodes.fallenHair = {
  parent: "fallenRider",
  mesh: mesh({ sphere: { radius: 0.21, segments: 10 } }, { material: "woodDark" }),
  transform: { position: [0.46, 0.14, -0.08] },
};
nodes.spilledCrate = {
  parent: "street",
  mesh: mesh({ box: { size: [0.85, 0.44, 0.6] } }, { material: "woodCrate" }),
  transform: { position: [-3.05, 0.26, 0.32], rotation: [16, 26, -30] },
};

const orangeInstances: Instance[] = [];
for (let oi = 0; oi < 54; oi++) {
  const angle = oi * 2.39996;
  const rad = 0.25 + Math.sqrt(oi / 54) * 1.95;
  const ox = -2.15 + Math.cos(angle) * rad * 1.05;
  const oz = 0.65 + Math.sin(angle) * rad * 0.72;
  const s = 0.85 + (oi % 4) * 0.1;
  orangeInstances.push({ position: [ox, 0.115 * s, oz], scale: [s, s, s] });
}
nodes.spilledOranges = {
  parent: "street",
  mesh: mesh({ sphere: { radius: 0.115, segments: 10 } }, { material: "orangeFruit", instances: { list: orangeInstances } }),
};

// Articulated animated cyclists (hero moving group) + GPU-instanced background traffic stream!
function addCyclist(
  id: string,
  x: number,
  z: number,
  yawDeg: number,
  shirtMat: string,
  frameMat: string,
  helmetMat: string,
) {
  nodes[id] = { parent: "street", transform: { position: [x, 0, z], rotation: [0, yawDeg, 0] } };
  nodes[`${id}_wB`] = { parent: id, mesh: mesh({ torus: { radius: 0.36, tube: 0.042 } }, { material: "tireBlack" }), transform: { position: [-0.56, 0.38, 0] } };
  nodes[`${id}_rimB`] = { parent: id, mesh: mesh({ torus: { radius: 0.31, tube: 0.018 } }, { material: "silver" }), transform: { position: [-0.56, 0.38, 0] } };
  nodes[`${id}_wF`] = { parent: id, mesh: mesh({ torus: { radius: 0.36, tube: 0.042 } }, { material: "tireBlack" }), transform: { position: [0.58, 0.38, 0] } };
  nodes[`${id}_rimF`] = { parent: id, mesh: mesh({ torus: { radius: 0.31, tube: 0.018 } }, { material: "silver" }), transform: { position: [0.58, 0.38, 0] } };
  nodes[`${id}_topTube`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.032, height: 0.96, segments: 6 } }, { material: frameMat }), transform: { position: [-0.02, 0.72, 0], rotation: [0, 0, 82] } };
  nodes[`${id}_downTube`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.032, height: 0.88, segments: 6 } }, { material: frameMat }), transform: { position: [0.16, 0.56, 0], rotation: [0, 0, 46] } };
  nodes[`${id}_seatTube`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.032, height: 0.72, segments: 6 } }, { material: frameMat }), transform: { position: [-0.28, 0.64, 0], rotation: [0, 0, 14] } };
  nodes[`${id}_fork`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.028, height: 0.68, segments: 6 } }, { material: frameMat }), transform: { position: [0.48, 0.66, 0], rotation: [0, 0, 18] } };
  nodes[`${id}_bars`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.026, height: 0.58, segments: 6 } }, { material: "silver" }), transform: { position: [0.4, 0.98, 0], rotation: [90, 0, 0] } };
  nodes[`${id}_legL`] = { parent: id, mesh: mesh({ capsule: { radius: 0.08, length: 0.44 } }, { material: "riderPants" }), transform: { position: [-0.14, 0.64, 0.14], rotation: [0, 0, -24] } };
  nodes[`${id}_legR`] = { parent: id, mesh: mesh({ capsule: { radius: 0.08, length: 0.44 } }, { material: "riderPants" }), transform: { position: [-0.22, 0.58, -0.14], rotation: [0, 0, 14] } };
  nodes[`${id}_torso`] = { parent: id, mesh: mesh({ capsule: { radius: 0.19, length: 0.52 } }, { material: shirtMat }), transform: { position: [-0.1, 1.18, 0], rotation: [0, 0, -34] } };
  nodes[`${id}_armL`] = { parent: id, mesh: mesh({ capsule: { radius: 0.065, length: 0.42 } }, { material: shirtMat }), transform: { position: [0.22, 1.14, 0.19], rotation: [12, 0, 56] } };
  nodes[`${id}_armR`] = { parent: id, mesh: mesh({ capsule: { radius: 0.065, length: 0.42 } }, { material: shirtMat }), transform: { position: [0.22, 1.14, -0.19], rotation: [-12, 0, 56] } };
  nodes[`${id}_head`] = { parent: id, mesh: mesh({ sphere: { radius: 0.17, segments: 10 } }, { material: "skin" }), transform: { position: [0.16, 1.56, 0] } };
  nodes[`${id}_helmet`] = { parent: id, mesh: mesh({ sphere: { radius: 0.195, segments: 10 } }, { material: helmetMat }), transform: { position: [0.15, 1.63, 0], scale: [1.08, 0.72, 1.0] } };
}

// 10 animated primary cyclists matching the original's focal lanes
addCyclist("cyc1", -6.2, 0.3, -18, "stallOrange", "stallBlue", "awningCream");
addCyclist("cyc2", -5.8, -2.5, -148, "stallGreen", "stallRed", "strawHat");
addCyclist("cyc3", -2.2, -2.65, -162, "stallRed", "stallPink", "strawHat");
addCyclist("cyc4", -0.8, 1.95, 15, "stallRed", "stallTeal", "stallYellow");
addCyclist("cyc5", 1.9, -0.65, 174, "stallTeal", "stallYellow", "awningCream");
addCyclist("cyc6", 5.2, 0.35, 178, "stallPink", "stallGreen", "awningCream");
addCyclist("cyc7", 5.6, 2.3, 182, "stallRed", "stallGreen", "awningCream");
addCyclist("cyc8", -9.2, -1.8, -152, "stallBlue", "silver", "awningCream");
addCyclist("cyc9", -9.0, 1.4, 8, "stallYellow", "stallOrange", "stallRed");
addCyclist("cyc10", 8.8, 1.1, 176, "stallTeal", "stallBlue", "strawHat");

// 14 additional GPU-instanced commuter cyclists packing both lanes (24 total cyclists, only 4 extra draw calls!)
const extraSpecs: Array<[number, number, number, `#${string}`, `#${string}`, `#${string}`]> = [
  [-11.4, -2.8, -165, "#286478", "#a83828", "#d8d0c0"],
  [-8.0, -3.1, -172, "#a8382c", "#285888", "#c8a048"],
  [0.9, -2.9, -175, "#347028", "#b48824", "#d8d0c0"],
  [4.4, -2.6, -170, "#98305c", "#326c2a", "#d8d0c0"],
  [7.8, -2.4, -176, "#b84c1a", "#26547e", "#c8a048"],
  [10.8, -2.7, -172, "#245084", "#b43228", "#d8d0c0"],
  [-11.2, 2.4, 4, "#b88a20", "#226874", "#d8d0c0"],
  [-7.2, 2.6, 6, "#2e6c2a", "#a42822", "#c8a048"],
  [-4.4, 2.8, 10, "#9a345c", "#285086", "#d8d0c0"],
  [2.5, 2.55, 178, "#226674", "#b84c1a", "#d8d0c0"],
  [8.4, 2.7, 180, "#a82c24", "#347028", "#c8a048"],
  [11.2, 0.3, 176, "#b84c1a", "#98305c", "#d8d0c0"],
  [3.4, -1.65, -174, "#244e82", "#b88a20", "#d8d0c0"],
  [-0.2, -3.25, -168, "#a42822", "#226674", "#c8a048"],
];
const instWheels: Instance[] = [];
const instFrames: Instance[] = [];
const instTorsos: Instance[] = [];
const instHelmets: Instance[] = [];

for (const [cx, cz, yaw, shirt, frame, helmet] of extraSpecs) {
  const rad = (yaw * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dz = -Math.sin(rad);
  instWheels.push(
    { position: [cx - dx * 0.56, 0.38, cz - dz * 0.56], rotation: [0, yaw, 0] },
    { position: [cx + dx * 0.58, 0.38, cz + dz * 0.58], rotation: [0, yaw, 0] },
  );
  instFrames.push({ position: [cx, 0.66, cz], rotation: [0, yaw, 82], scale: [1, 1.05, 1], color: frame });
  instTorsos.push({ position: [cx - dx * 0.08, 1.16, cz - dz * 0.08], rotation: [0, yaw, -32], color: shirt });
  instHelmets.push({ position: [cx + dx * 0.14, 1.6, cz + dz * 0.14], rotation: [0, yaw, 0], scale: [1.08, 0.78, 1.0], color: helmet });
}
nodes.crowdBikesFlow = { parent: "street", transform: { position: [0, 0, 0] } };
nodes.instBikeWheels = {
  parent: "crowdBikesFlow",
  mesh: mesh({ torus: { radius: 0.36, tube: 0.045 } }, { material: "tireBlack", instances: { list: instWheels } }),
};
nodes.instBikeFrames = {
  parent: "crowdBikesFlow",
  mesh: mesh({ cylinder: { radius: 0.042, height: 1.05, segments: 6 } }, { material: "whiteFabric", instances: { list: instFrames } }),
};
nodes.instBikeTorsos = {
  parent: "crowdBikesFlow",
  mesh: mesh({ capsule: { radius: 0.2, length: 0.55 } }, { material: "whiteFabric", instances: { list: instTorsos } }),
};
nodes.instBikeHelmets = {
  parent: "crowdBikesFlow",
  mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "whiteFabric", instances: { list: instHelmets } }),
};

export default defineScene({
  camera: {
    position: [0.1, 11.4, 11.8],
    target: [-0.2, 0.25, 0.1],
    fov: 37,
  },
  environment: {
    background: { solid: "#a89c8a" },
    fog: atmosphericFog({
      color: "#dfd4c0",
      density: 0.012,
      height: 0.5,
      heightFalloff: 6.0,
      start: 22.0,
      maxOpacity: 0.16,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 0.85, softness: 0.9, strength: 0.95 }),
    lights: {
      amb: { ambient: { color: "#b6c4d8", intensity: 0.42 } },
      sun: {
        directional: {
          direction: [0.64, -0.5, -0.58],
          color: "#ffecd0",
          intensity: 3.85,
          cast_shadows: true,
        },
      },
      skyFill: {
        directional: {
          direction: [-0.55, -0.45, 0.65],
          color: "#8eb0d4",
          intensity: 0.28,
        },
      },
    },
  },
  materials: {
    asphalt: { color: "#78736a", roughness: 0.95, surface: { pattern: "gravel", bump: 0.65, scale: 5.2, contrast: 0.36 } },
    asphaltDark: { color: "#5e5950", roughness: 0.97 },
    curbStone: { color: "#9c9589", roughness: 0.9 },
    sidewalk: { color: "#888176", roughness: 0.93, surface: { pattern: "stucco", bump: 0.45, scale: 4.5, contrast: 0.28 } },
    roadWhite: { color: "#ece6da", roughness: 0.88 },
    whiteFabric: { color: "#ece6dc", roughness: 0.82 },
    awningCream: { color: "#e6dfd0", roughness: 0.84 },
    woodCrate: { color: "#945826", roughness: 0.86 },
    woodDark: { color: "#4e341c", roughness: 0.9 },
    terracotta: { color: "#a84c28", roughness: 0.86 },
    terracottaDark: { color: "#7a321a", roughness: 0.88 },
    skin: { color: "#e2b28a", roughness: 0.72 },
    silver: { color: "#bcc4cc", roughness: 0.32, metalness: 0.78 },
    strawHat: { color: "#d8b050", roughness: 0.82 },
    orangeFruit: { color: "#ff8814", roughness: 0.38 },
    tireBlack: { color: "#1c2026", roughness: 0.82 },
    riderPants: { color: "#222c3c", roughness: 0.86 },
    stallOrange: { color: "#e45c18", roughness: 0.76 },
    stallRed: { color: "#d42c20", roughness: 0.76 },
    stallGreen: { color: "#3c8a28", roughness: 0.76 },
    stallTeal: { color: "#1a8494", roughness: 0.76 },
    stallBlue: { color: "#245ea4", roughness: 0.76 },
    stallYellow: { color: "#e4ae20", roughness: 0.76 },
    stallPink: { color: "#cc367c", roughness: 0.76 },
  },
  nodes,
  post: {
    bloom: 0.05,
    exposure: 0.36,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.82, radius: 0.75, bias: 0.03, power: 1.35, contactShadows: 0.76, contactLength: 0.58 }),
    dof: tiltShift({
      tilt: [-0.24, 0.97],
      center: [0.5, 0.5],
      distance: 16.0,
      range: 0.14,
      aperture: 1.75,
      maxBlur: 0.064,
    }),
    grade: colorGrade({
      contrast: 1.12,
      saturation: 1.14,
      temperature: 0.08,
      shadows: "#38485e",
      highlights: "#fff2d8",
      split: 0.2,
      lut: "kodak_warm",
      lutStrength: 0.58,
    }),
    vignette: 0.16,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      cyc1Move: track("cyc1", "position", [
        key(0, [-8.6, 0, 0.1]),
        key(3.0, [-5.8, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [-2.8, 0, 0.65], "ease_in_out_sine"),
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
        key(0, [-3.8, 0, 2.35]),
        key(3.0, [-0.85, 0, 1.9], "ease_in_out_sine"),
        key(6.0, [2.6, 0, 1.4], "ease_in_out_sine"),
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
      crowdMove: track("crowdBikesFlow", "position", [
        key(0, [1.8, 0, 0]),
        key(3.0, [0.0, 0, 0], "ease_in_out_sine"),
        key(6.0, [-1.8, 0, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
