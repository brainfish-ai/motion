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

const MODEL = "/showcase/cpp-styles/271.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 271 — Tilt-Shift Miniatures (Busy Cyclist Street & Spilled Oranges)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Street rotated -11° clockwise so the road DESCENDS ~11° toward screen-right matching LEFT!
nodes.street = { transform: { position: [0, 0, 0], rotation: [0, -11, 0] } };

// Warm mottled olive-grey asphalt (#877A62, NOT brown!)
nodes.road = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.2, 8.6] } }, { material: "asphalt", cast_shadows: false }),
  transform: { position: [0, -0.1, 0.15] },
};
nodes.curbTop = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.24, 0.42] } }, { material: "curbStone" }),
  transform: { position: [0, 0.08, -4.18] },
};
nodes.sidewalkTop = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.24, 4.6] } }, { material: "sidewalk", cast_shadows: false }),
  transform: { position: [0, 0.06, -6.5] },
};
nodes.curbBot = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.24, 0.42] } }, { material: "curbStone" }),
  transform: { position: [0, 0.08, 4.48] },
};
nodes.sidewalkBot = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.24, 5.2] } }, { material: "sidewalk", cast_shadows: false }),
  transform: { position: [0, 0.06, 7.2] },
};

// Crosswalk shifted rightward (~65px right in screen space!) so accident sits near center at 1.5s!
const zebraList: Instance[] = [];
for (let z = 0; z < 6; z++) {
  zebraList.push({ position: [-1.15, 0.015, -3.1 + z * 1.24], scale: [3.4, 0.02, 0.66] });
}
const dashList: Instance[] = [];
for (let d = -10; d <= 10; d++) {
  if (d >= -2 && d <= 0) continue;
  dashList.push({ position: [d * 1.75, 0.015, 0.05], scale: [0.95, 0.02, 0.13] });
}
nodes.roadMarkings = {
  parent: "street",
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "roadCream", cast_shadows: false, instances: { list: [...zebraList, ...dashList] } }),
};

// Dense upper & foreground market stalls with striped awnings & colorful produce bins
const topStallPalette = ["#d49a18", "#187a78", "#205494", "#b82834", "#d85018", "#247e34", "#c42424"] as const;
const producePalette = ["#d42818", "#348824", "#ec7610", "#ddb01c", "#a42854", "#449830"] as const;
const counterInst: Instance[] = [];
const backInst: Instance[] = [];
const postInst: Instance[] = [];
const binInst: Instance[] = [];
const awningInst: Instance[] = [];
const valanceInst: Instance[] = [];

for (let si = 0; si < 8; si++) {
  const sx = -13.5 + si * 3.9;
  const col = topStallPalette[si % topStallPalette.length];
  counterInst.push({ position: [sx, 0.68, -5.6], scale: [3.55, 1.05, 1.6] });
  backInst.push({ position: [sx, 1.32, -6.9], scale: [3.55, 2.35, 0.3] });
  postInst.push(
    { position: [sx - 1.68, 1.25, -4.75], scale: [0.14, 2.5, 0.14] },
    { position: [sx + 1.68, 1.25, -4.75], scale: [0.14, 2.5, 0.14] },
  );
  for (let b = 0; b < 5; b++) {
    binInst.push({
      position: [sx - 1.35 + b * 0.68, 1.18, -5.12],
      scale: [0.6, 0.42, 0.82],
      color: producePalette[(si * 3 + b) % producePalette.length],
    });
  }
  for (let st = 0; st < 8; st++) {
    const c = st % 2 === 0 ? col : "#f0e6d2";
    awningInst.push({
      position: [sx - 1.54 + st * 0.44, 2.48, -6.0],
      rotation: [19, 0, 0],
      scale: [0.44, 0.12, 2.95],
      color: c,
    });
    valanceInst.push({
      position: [sx - 1.54 + st * 0.44, 1.9, -4.64],
      scale: [0.44, 0.32, 0.08],
      color: c,
    });
  }
}

const botStallPalette = ["#247c32", "#d84c18", "#c6241e", "#dfa01c", "#205494", "#187a78"] as const;
const roofInst: Instance[] = [];
for (let si = 0; si < 7; si++) {
  const sx = -13.0 + si * 4.4;
  const col = botStallPalette[si % botStallPalette.length];
  roofInst.push({ position: [sx, 2.45, 8.85], rotation: [-10, 0, 0], scale: [4.4, 1.85, 4.4] });
  for (let st = 0; st < 9; st++) {
    awningInst.push({
      position: [sx - 1.9 + st * 0.48, 2.15, 5.7],
      rotation: [-18, 0, 0],
      scale: [0.48, 0.12, 2.45],
      color: st % 2 === 0 ? col : "#f0e6d2",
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

// Sidewalk shoppers
const shopperTorsos: Instance[] = [];
const shopperHeads: Instance[] = [];
const shopperLegs: Instance[] = [];
const coatColors = ["#284e78", "#a83028", "#3a6e38", "#c88e24", "#583c78", "#1e6e78"] as const;
for (let p = 0; p < 14; p++) {
  const px = -11.5 + p * 1.85 + ((p * 17) % 5) * 0.12;
  const pz = -4.25 + ((p * 11) % 3) * 0.18;
  shopperLegs.push({ position: [px, 0.4, pz], scale: [0.2, 0.58, 0.2] });
  shopperTorsos.push({ position: [px, 0.92, pz], scale: [0.28, 0.54, 0.22], color: coatColors[p % coatColors.length] });
  shopperHeads.push({ position: [px, 1.36, pz], scale: [0.14, 0.15, 0.14] });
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

// Compact fallen yellow pedestrian + slatted produce crate (shifted right to center-frame at 1.5s!)
nodes.fallenRider = {
  parent: "street",
  mesh: mesh(part("fallen_pedestrian"), { material: "stallYellow" }),
  transform: { position: [-1.15, 0.04, -0.25], rotation: [0, 26, 0], scale: [1.05, 1.05, 1.05] },
};
nodes.tippedCrate = {
  parent: "street",
  mesh: mesh(part("produce_crate"), { material: "woodCrate" }),
  transform: { position: [-1.05, 0.12, 0.25], rotation: [18, -24, 24], scale: [0.95, 0.95, 0.95] },
};
nodes.fallenBikeWheel = {
  parent: "street",
  mesh: mesh(part("bike_wheel"), { material: "silver" }),
  transform: { position: [-1.95, 0.06, -0.45], rotation: [84, 12, 0], scale: [1.0, 1.0, 1.0] },
};

// Tighter, organic clusters of spilled oranges (~40% smaller radius: 0.08 instead of 0.135!)
const orangeTrail: Array<[number, number, number]> = [
  [-0.75, 0.08, 0.18], [-0.55, 0.08, 0.36], [-0.38, 0.08, -0.08], [-0.28, 0.08, 0.58],
  [-0.12, 0.08, 0.28], [0.06, 0.08, 0.82], [0.18, 0.08, 0.46], [0.36, 0.08, 1.06],
  [0.54, 0.08, 0.68], [0.78, 0.08, 1.24], [0.96, 0.08, 0.88], [1.18, 0.08, 1.38],
  [1.42, 0.08, 1.02], [1.68, 0.08, 1.52], [-0.95, 0.08, 0.54], [-0.66, 0.08, 0.84],
  [-0.42, 0.08, 1.08], [-0.14, 0.08, 1.32], [0.12, 0.08, 1.54], [0.44, 0.08, 1.66],
  [0.74, 0.08, 1.78], [-0.88, 0.08, -0.18], [-0.58, 0.08, -0.32], [-0.24, 0.08, -0.22],
  [0.08, 0.08, 0.02], [0.48, 0.08, 0.34], [0.88, 0.08, 0.56], [1.32, 0.08, 0.82],
  [1.76, 0.08, 1.18], [2.04, 0.08, 1.56], [-0.92, 0.08, 0.78], [-0.62, 0.08, 1.22],
  [-0.22, 0.08, 1.52], [2.25, 0.08, 1.36],
];
const orangeInst: Instance[] = orangeTrail.map((pos, i) => {
  const s = 0.88 + (i % 4) * 0.08;
  return { position: pos, scale: [s, s * 0.95, s] };
});
nodes.spilledOranges = {
  parent: "street",
  mesh: mesh({ sphere: { radius: 0.082, segments: 10 } }, { material: "orangeFruit", instances: { list: orangeInst } }),
};

// --- Sculpted Forward-Leaning Articulated Cyclist + Thin Spoked Diamond Bicycle (loaded from 271.glb!) ---
function addCyclist(id: string, x: number, z: number, yaw: number, shirtMat: string, frameMat: string, helmetMat: string) {
  nodes[id] = { parent: "street", transform: { position: [x, 0, z], rotation: [0, yaw, 0] } };
  nodes[`${id}_frame`] = {
    parent: id,
    mesh: mesh(part("bike_frame"), { material: frameMat }),
    transform: { position: [0, 0, 0] },
  };
  nodes[`${id}_wB`] = {
    parent: id,
    mesh: mesh(part("bike_wheel"), { material: "silver" }),
    transform: { position: [-0.66, 0.34, 0] },
  };
  nodes[`${id}_wF`] = {
    parent: id,
    mesh: mesh(part("bike_wheel"), { material: "silver" }),
    transform: { position: [0.68, 0.34, 0] },
  };
  nodes[`${id}_body`] = {
    parent: id,
    mesh: mesh(part("cyclist_body"), { material: shirtMat }),
    transform: { position: [0, 0, 0] },
  };
  nodes[`${id}_limbs`] = {
    parent: id,
    mesh: mesh(part("cyclist_limbs"), { material: "riderPants" }),
    transform: { position: [0, 0, 0] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh(part("cyclist_head"), { material: helmetMat }),
    transform: { position: [0, 0, 0] },
  };
}

// 12 animated miniature cyclists matching LEFT's crowd density!
addCyclist("cyc1", -5.2, 0.25, 10, "stallOrange", "stallBlue", "awningCream");
addCyclist("cyc2", -4.8, -2.5, -148, "stallGreen", "stallRed", "strawHat");
addCyclist("cyc3", -0.8, -2.65, -162, "stallRed", "stallPink", "strawHat");
addCyclist("cyc4", -0.4, 1.75, 10, "stallRed", "stallTeal", "stallYellow");
addCyclist("cyc5", 3.2, -0.75, 174, "stallTeal", "stallYellow", "awningCream");
addCyclist("cyc6", 6.2, 0.35, 178, "stallPink", "stallGreen", "awningCream");
addCyclist("cyc7", 6.6, 2.25, 182, "stallRed", "stallGreen", "awningCream");
addCyclist("cyc8", -8.4, -1.8, -152, "stallBlue", "silver", "awningCream");
addCyclist("cyc9", -8.0, 1.45, 8, "stallYellow", "stallOrange", "stallRed");
addCyclist("cyc10", 9.6, 1.0, 176, "stallTeal", "stallBlue", "strawHat");
addCyclist("cyc11", -3.0, 2.4, 12, "stallBlue", "stallYellow", "awningCream");
addCyclist("cyc12", 1.8, -2.3, -168, "stallOrange", "stallTeal", "strawHat");

export default defineScene({
  camera: {
    position: [-0.4, 11.4, 11.4],
    target: [-0.6, 0.3, 0.2],
    fov: 36,
  },
  environment: {
    background: { solid: "#a89c86" },
    fog: atmosphericFog({
      color: "#e6d8be",
      density: 0.006,
      height: 0.5,
      heightFalloff: 6.0,
      start: 26.0,
      maxOpacity: 0.12,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 0.36, softness: 0.58, strength: 0.98 }),
    lights: {
      amb: { ambient: { color: "#f6e4c4", intensity: 0.44 } },
      sun: {
        directional: {
          direction: [0.76, -0.4, -0.52],
          color: "#ffe2a6",
          intensity: 4.8,
          cast_shadows: true,
        },
      },
      skyFill: {
        directional: {
          direction: [-0.55, -0.45, 0.65],
          color: "#9eb8d6",
          intensity: 0.24,
        },
      },
    },
  },
  materials: {
    // Mottled warm olive-grey asphalt (#877A62) — neutralized from brown!
    asphalt: { color: "#877a62", roughness: 0.95, surface: { pattern: "gravel", bump: 0.72, scale: 9.5, contrast: 0.34 } },
    curbStone: { color: "#9c9382", roughness: 0.9 },
    sidewalk: { color: "#928978", roughness: 0.92, surface: { pattern: "stucco", bump: 0.42, scale: 6.0, contrast: 0.26 } },
    roadCream: { color: "#e4dcc8", roughness: 0.88 },
    whiteFabric: { color: "#efe6d4", roughness: 0.8 },
    awningCream: { color: "#ece2cc", roughness: 0.82 },
    woodCrate: { color: "#9e5c26", roughness: 0.86 },
    woodDark: { color: "#3d2816", roughness: 0.9 },
    terracotta: { color: "#c44a20", roughness: 0.8 },
    skin: { color: "#e8b488", roughness: 0.68 },
    silver: { color: "#dce4ec", roughness: 0.16, metalness: 0.9 },
    strawHat: { color: "#e2b844", roughness: 0.78 },
    orangeFruit: { color: "#ff8610", roughness: 0.24, metalness: 0.06 },
    riderPants: { color: "#1a2636", roughness: 0.86 },
    stallOrange: { color: "#e85c14", roughness: 0.48, metalness: 0.08 },
    stallRed: { color: "#d62a1e", roughness: 0.46, metalness: 0.1 },
    stallGreen: { color: "#348a28", roughness: 0.48, metalness: 0.08 },
    stallTeal: { color: "#168c98", roughness: 0.34, metalness: 0.24 },
    stallBlue: { color: "#205ea8", roughness: 0.46, metalness: 0.12 },
    stallYellow: { color: "#e8b41c", roughness: 0.4, metalness: 0.08 },
    stallPink: { color: "#cc3078", roughness: 0.46, metalness: 0.1 },
  },
  nodes,
  post: {
    bloom: 0.04,
    exposure: 0.28,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.84, radius: 0.68, bias: 0.028, power: 1.48, contactShadows: 0.84, contactLength: 0.6 }),
    // Reduced maxBlur by ~45% so upper hero rider stays crisp and readable at 4.5s!
    dof: tiltShift({
      tilt: [0.2, 0.98],
      center: [0.5, 0.5],
      distance: 14.5,
      range: 0.2,
      aperture: 1.45,
      maxBlur: 0.032,
    }),
    grade: colorGrade({
      contrast: 1.2,
      saturation: 1.14,
      temperature: 0.14,
      shadows: "#22262c",
      highlights: "#fff2cc",
      split: 0.24,
      lut: "kodak_warm",
      lutStrength: 0.52,
    }),
    vignette: 0.14,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Closer bicycle-level hero framing at 4.5s placing hero upper-right (x≈315, y≈70) with clean lower pavement!
      camPos: track("$camera", "position", [
        key(0, [-0.5, 11.4, 11.8]),
        key(1.5, [-0.35, 11.0, 11.4], "ease_in_out_sine"),
        key(3.0, [0.85, 9.6, 10.0], "ease_in_out_sine"),
        key(4.5, [2.15, 4.9, 5.4], "ease_in_out_cubic"),
        key(6.0, [-0.5, 11.4, 11.8], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.9, 0.3, 0.1]),
        key(1.5, [-0.6, 0.35, 0.25], "ease_in_out_sine"),
        key(3.0, [0.55, 0.38, 0.55], "ease_in_out_sine"),
        key(4.5, [1.55, 0.18, 1.45], "ease_in_out_cubic"),
        key(6.0, [-0.9, 0.3, 0.1], "ease_in_out_cubic"),
      ]),
      camFov: track("$camera", "fov", [
        key(0, 36),
        key(1.5, 36, "ease_in_out_sine"),
        key(3.0, 34, "ease_in_out_sine"),
        key(4.5, 30, "ease_in_out_cubic"),
        key(6.0, 36, "ease_in_out_cubic"),
      ]),
      cyc1Move: track("cyc1", "position", [
        key(0, [-7.8, 0, 0.1]),
        key(3.0, [-4.8, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [-1.8, 0, 0.65], "ease_in_out_sine"),
      ]),
      cyc2Move: track("cyc2", "position", [
        key(0, [-2.4, 0, -2.55]),
        key(3.0, [-4.9, 0, -2.45], "ease_in_out_sine"),
        key(6.0, [-7.4, 0, -2.35], "ease_in_out_sine"),
      ]),
      cyc3Move: track("cyc3", "position", [
        key(0, [1.6, 0, -2.7]),
        key(3.0, [-1.4, 0, -2.65], "ease_in_out_sine"),
        key(6.0, [-4.4, 0, -2.55], "ease_in_out_sine"),
      ]),
      cyc4Move: track("cyc4", "position", [
        key(0, [-4.4, 0, 2.2]),
        key(1.5, [-2.0, 0, 1.95], "linear"),
        key(3.0, [0.4, 0, 1.6], "linear"),
        key(4.5, [2.15, 0, 1.2], "linear"),
        key(6.0, [4.2, 0, 0.85], "linear"),
      ]),
      cyc5Move: track("cyc5", "position", [
        key(0, [6.2, 0, -0.75]),
        key(3.0, [2.7, 0, -0.65], "ease_in_out_sine"),
        key(6.0, [-0.6, 0, -0.85], "ease_in_out_sine"),
      ]),
      cyc6Move: track("cyc6", "position", [
        key(0, [9.2, 0, 0.1]),
        key(3.0, [5.8, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [2.4, 0, 0.55], "ease_in_out_sine"),
      ]),
      cyc7Move: track("cyc7", "position", [
        key(0, [9.6, 0, 2.35]),
        key(3.0, [6.0, 0, 2.3], "ease_in_out_sine"),
        key(6.0, [2.4, 0, 2.15], "ease_in_out_sine"),
      ]),
    },
  },
});
