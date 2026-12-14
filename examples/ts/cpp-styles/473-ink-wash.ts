/**
 * 473 — Sumi-e Ink Wash Mountains & Silk Scroll
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Reconstructs the descending mountain-to-platform camera reveal (1.5s high
 * misty peaks & vertical waterfall -> 3.0s mist-veiled platform reveal -> 4.5s
 * close-up lifted silk scroll), deep charcoal sumi blacks against warm Xuan
 * ivory paper, vermilion & jade costumes, curved billowing multi-panel cloth,
 * flared dark tiled pavilion roof, cross-braced stilts & vertical waterfall.
 */
import { pathToFileURL } from "node:url";
import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  inkLines,
  key,
  mesh,
  softShadows,
  track,
  type Instance,
  type Node,
} from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// --- Tall Vertically Striated Shan-shui Cliff Walls (extending high for the 1.5s mountain establishing shot!) ---
const darkCrags: Instance[] = [];
const midCrags: Instance[] = [];
const paleCrags: Instance[] = [];

const leftSpecs: Array<[number, number, number, [number, number, number], [number, number, number], "d" | "m" | "p"]> = [
  [-5.6, -1.6, -1.2, [1.4, 3.0, 1.0], [6, 18, -8], "d"],
  [-4.4, -2.0, -1.8, [1.2, 2.4, 0.9], [-8, -22, 6], "d"],
  [-6.1, 2.5, -2.1, [1.6, 3.4, 1.1], [4, 28, -12], "d"],
  [-5.2, 5.6, -2.8, [1.8, 3.8, 1.1], [-6, -14, -6], "m"],
  [-3.8, 6.2, -3.6, [1.3, 3.2, 1.0], [5, 22, -8], "m"],
  [-5.6, 0.2, -2.6, [1.3, 2.6, 1.0], [-4, 12, -10], "m"],
  [-3.7, -2.4, -2.9, [1.0, 1.9, 0.85], [10, -26, 8], "m"],
];
const rightSpecs: Array<[number, number, number, [number, number, number], [number, number, number], "d" | "m" | "p"]> = [
  [5.0, -1.4, -1.0, [1.5, 3.2, 1.1], [5, -18, 9], "d"],
  [4.1, -2.1, -1.7, [1.2, 2.5, 1.0], [-7, 24, -5], "d"],
  [5.6, 2.2, -1.9, [1.7, 3.8, 1.1], [-4, -24, 10], "d"],
  [4.8, 5.4, -2.6, [1.8, 4.0, 1.1], [6, 16, 6], "d"],
  [3.6, 6.4, -3.5, [1.4, 3.4, 1.0], [-5, -18, 7], "m"],
  [4.8, 0.3, -2.3, [1.3, 2.6, 1.0], [4, -12, 8], "m"],
];
const distantSpecs: Array<[number, number, number, [number, number, number]]> = [
  [-4.2, 7.6, -7.2, [1.5, 3.8, 1.0]],
  [-1.6, 8.2, -9.2, [1.6, 4.2, 0.9]],
  [1.8, 7.8, -8.5, [1.5, 3.9, 0.9]],
  [4.2, 7.2, -7.0, [1.4, 3.6, 1.0]],
];
for (let m = 0; m < distantSpecs.length; m++) {
  const [x, y, z, sc] = distantSpecs[m];
  paleCrags.push({
    position: [x, y, z],
    rotation: [(m * 11) % 14 - 7, m * 27, (m % 2 === 0 ? 1 : -1) * 6],
    scale: sc,
  });
}
for (const [x, y, z, sc, rot, tier] of [...leftSpecs, ...rightSpecs]) {
  const inst: Instance = { position: [x, y, z], scale: sc, rotation: rot };
  if (tier === "d") darkCrags.push(inst);
  else if (tier === "m") midCrags.push(inst);
  else paleCrags.push(inst);
}
// Vertically eroded crag striations along both cliff faces
for (let k = 0; k < 28; k++) {
  const side = k % 2 === 0 ? -1 : 1;
  const rx = side * (3.7 + (k % 5) * 0.48);
  const ry = -2.2 + (k % 9) * 1.1;
  const rz = -1.0 - (k % 4) * 0.9;
  const target = k % 2 === 0 ? darkCrags : midCrags;
  target.push({
    position: [rx, ry, rz],
    rotation: [(k * 13) % 20 - 10, (k * 43) % 180, side * (5 + (k % 10))],
    scale: [0.42 + (k % 3) * 0.16, 1.75 + (k % 4) * 0.55, 0.45],
  });
}

nodes.cragsDark = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "cliffDark", instances: { list: darkCrags } }),
};
nodes.cragsMid = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "cliffMid", instances: { list: midCrags } }),
};
nodes.cragsPale = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "cliffPale", instances: { list: paleCrags } }),
};

// --- Luminous Vertical Waterfall Curtain occupying the left third (soft misty cascade streaks without hard outline bars!) ---
const wfBright: Instance[] = [];
for (let w = 0; w < 10; w++) {
  const wx = -3.45 + w * 0.19;
  const wy = 2.6 + ((w * 7) % 3) * 0.45;
  const wh = 10.5 + (w % 4) * 1.1;
  wfBright.push({ position: [wx, wy, -2.5], scale: [0.16, wh, 0.04] });
}
nodes.waterfallBright = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "waterfallMist", cast_shadows: false, receive_shadows: false, instances: { list: wfBright } }),
};

// --- Layered Horizontal Xuan-paper Mist Banks (warm ivory clouds drifting across the gorge!) ---
nodes.mistBand = { transform: { position: [-0.8, 1.8, -1.5] } };
nodes.mistVeilA = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [13.5, 4.2] } }, { material: "xuanMist", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-0.6, 1.35, -0.3] },
};
nodes.mistVeilB = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [11.5, 3.2] } }, { material: "xuanMistSoft", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-1.4, -0.55, 0.45] },
};
nodes.mistVeilC = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [10.0, 3.6] } }, { material: "xuanMist", cast_shadows: false, receive_shadows: false }),
  transform: { position: [0.4, 3.4, -0.8] },
};

// --- Branching Sumi-e Pine Trees (twisted ink trunks + irregular clustered dark needle sprays) ---
const pineNeedles: Instance[] = [];
const pineBranches: Instance[] = [];
function addSumiPine(x: number, y: number, z: number, dir: number, sc = 1.0) {
  pineBranches.push(
    { position: [x, y, z], rotation: [0, 0, dir * 58], scale: [0.07 * sc, 1.05 * sc, 0.07 * sc] },
    { position: [x + dir * 0.42 * sc, y + 0.28 * sc, z], rotation: [0, 0, dir * 82], scale: [0.055 * sc, 0.85 * sc, 0.055 * sc] },
  );
  for (let t = 0; t < 7; t++) {
    const ox = dir * (0.28 + t * 0.16) * sc;
    const oy = (0.14 + (t % 3) * 0.14 + t * 0.04) * sc;
    pineNeedles.push({
      position: [x + ox, y + oy, z + 0.04],
      rotation: [0, (t * 29) % 180, dir * ((t % 3) - 1) * 8],
      scale: [(0.42 + (t % 2) * 0.18) * sc, 0.11 * sc, 0.26 * sc],
    });
  }
}
addSumiPine(-3.8, -0.9, -0.7, 1, 1.05);
addSumiPine(-3.6, 3.4, -1.6, 1, 1.15);
addSumiPine(2.8, 1.25, -1.3, -1, 1.1);
addSumiPine(3.2, 4.4, -2.1, -1, 1.2);
nodes.pineTrunks = {
  mesh: mesh({ cylinder: { radius: 1.0, height: 1.0, segments: 6 } }, { material: "inkBlack", instances: { list: pineBranches } }),
};
nodes.pineFoliage = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "pineInk", instances: { list: pineNeedles } }),
};

// --- Dark Flared-Eave Chinese Pavilion with Roof Ribs & Glowing Vermilion Lantern ---
nodes.pagodaBody = {
  mesh: mesh({ box: { size: [1.75, 1.22, 1.15] } }, { material: "pagodaWall" }),
  transform: { position: [2.45, -0.32, -1.35] },
};
const pagodaTrim: Instance[] = [];
for (let p = 0; p < 7; p++) {
  pagodaTrim.push({ position: [1.7 + p * 0.25, -0.32, -0.75], scale: [0.055, 1.12, 0.06] });
}
// Roof tile ribs on flared charcoal pagoda roof
for (let r = 0; r < 9; r++) {
  pagodaTrim.push({ position: [1.55 + r * 0.22, 0.54, -0.95], rotation: [32, 0, 0], scale: [0.04, 0.92, 0.05] });
}
nodes.pagodaTrim = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "inkBlack", instances: { list: pagodaTrim } }),
};
nodes.pagodaRoofMain = {
  mesh: mesh({ cone: { radius: 1.65, height: 0.78, segments: 4 } }, { material: "inkBlack" }),
  transform: { position: [2.45, 0.62, -1.35], rotation: [0, 45, 0], scale: [1.26, 1.0, 0.88] },
};
nodes.pagodaRoofTipL = {
  mesh: mesh({ box: { size: [0.55, 0.1, 0.85] } }, { material: "inkBlack" }),
  transform: { position: [1.38, 0.34, -1.35], rotation: [0, 0, -24] },
};
nodes.pagodaRoofTipR = {
  mesh: mesh({ box: { size: [0.55, 0.1, 0.85] } }, { material: "inkBlack" }),
  transform: { position: [3.52, 0.34, -1.35], rotation: [0, 0, 24] },
};
nodes.lantern = {
  mesh: mesh({ sphere: { radius: 0.17, segments: 12 } }, { material: "lanternRed" }),
  transform: { position: [1.85, 0.12, 0.18], scale: [0.85, 1.25, 0.85] },
};

// --- Dark Charcoal Timber Cliffside Deck with Cross-Braced Stilts & Railing ---
nodes.deck = {
  mesh: mesh({ box: { size: [4.8, 0.24, 1.55] } }, { material: "woodCharcoal" }),
  transform: { position: [0.75, -1.46, 0.0] },
};
const deckBeams: Instance[] = [];
for (const px of [-1.25, -0.25, 0.75, 1.75, 2.75]) {
  deckBeams.push({ position: [px, -2.75, 0.42], scale: [0.13, 2.5, 0.13] });
}
// Diagonal timber cross-bracing beneath deck
for (const bx of [-0.75, 0.25, 1.25, 2.25]) {
  deckBeams.push(
    { position: [bx, -2.2, 0.42], rotation: [0, 0, 38], scale: [0.08, 1.45, 0.08] },
    { position: [bx, -2.2, 0.42], rotation: [0, 0, -38], scale: [0.08, 1.45, 0.08] },
  );
}
// Right-side timber railing posts & rail
deckBeams.push({ position: [3.35, -0.92, -0.15], scale: [1.3, 0.08, 0.08] });
for (let rp = 0; rp < 5; rp++) {
  deckBeams.push({ position: [2.8 + rp * 0.28, -1.16, -0.15], scale: [0.06, 0.56, 0.06] });
}
nodes.deckTimber = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "inkBlack", instances: { list: deckBeams } }),
};

// --- Two Articulated Traditional Figures in Vermilion-Red & Jade-Green Hanfu ---
function addFigure(id: string, x: number, robeMat: string, sashMat: string, dir: number) {
  nodes[id] = { transform: { position: [x, -1.34, 0.22] } };
  // Planted wide-stance legs & dark shoes
  nodes[`${id}_legF`] = { parent: id, mesh: mesh({ capsule: { radius: 0.075, length: 0.36 } }, { material: "inkBlack" }), transform: { position: [dir * 0.14, 0.2, 0.04], rotation: [0, 0, -dir * 18] } };
  nodes[`${id}_legB`] = { parent: id, mesh: mesh({ capsule: { radius: 0.075, length: 0.36 } }, { material: "inkBlack" }), transform: { position: [-dir * 0.14, 0.2, -0.04], rotation: [0, 0, dir * 16] } };
  // Flared hanfu tunic + wide waist sash
  nodes[`${id}_robe`] = { parent: id, mesh: mesh({ cone: { radius: 0.26, height: 0.72, segments: 12 } }, { material: robeMat }), transform: { position: [0, 0.62, 0], rotation: [0, 0, -dir * 6] } };
  nodes[`${id}_sash`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.19, height: 0.1, segments: 12 } }, { material: sashMat }), transform: { position: [0, 0.58, 0] } };
  // Head + traditional tied hair topknot
  nodes[`${id}_head`] = { parent: id, mesh: mesh({ sphere: { radius: 0.145, segments: 12 } }, { material: "skinPaper" }), transform: { position: [dir * 0.03, 1.12, 0] } };
  nodes[`${id}_hair`] = { parent: id, mesh: mesh({ sphere: { radius: 0.14, segments: 10 } }, { material: "inkBlack" }), transform: { position: [-dir * 0.04, 1.2, -0.02], scale: [1.0, 0.76, 1.0] } };
  nodes[`${id}_bun`] = { parent: id, mesh: mesh({ sphere: { radius: 0.075, segments: 8 } }, { material: "inkBlack" }), transform: { position: [-dir * 0.06, 1.32, -0.03] } };
  // Extended draped sleeve arms gripping the billowing cloth corners
  nodes[`${id}_armU`] = { parent: id, mesh: mesh({ capsule: { radius: 0.068, length: 0.46 } }, { material: robeMat }), transform: { position: [dir * 0.24, 0.9, 0.08], rotation: [0, 0, -dir * 52] } };
  nodes[`${id}_armL`] = { parent: id, mesh: mesh({ capsule: { radius: 0.055, length: 0.36 } }, { material: robeMat }), transform: { position: [dir * 0.22, 0.68, 0.06], rotation: [0, 0, -dir * 78] } };
}
addFigure("figLeft", -0.95, "hanfuVermilion", "inkBlack", 1);
addFigure("figRight", 2.05, "hanfuJade", "lanternRed", -1);

// --- Smooth Billowing Silk Scroll (unified curved drape with dark ink top/bottom rims, no accordion seams!) ---
nodes.cloth = { transform: { position: [0.55, 0.02, 0.18] } };
nodes.clothSheet = {
  parent: "cloth",
  mesh: mesh({ rounded_box: { size: [2.88, 1.72, 0.05], radius: 0.02 } }, { material: "silkBright" }),
  transform: { position: [0, 0, 0.06], rotation: [5, -6, -2] },
};
nodes.clothFoldDiag = {
  parent: "cloth",
  mesh: mesh({ capsule: { radius: 0.18, length: 1.85 } }, { material: "silkFold" }),
  transform: { position: [-0.25, -0.05, 0.02], rotation: [0, 0, -48], scale: [1.0, 1.0, 0.25] },
};
nodes.clothTopRim = {
  parent: "cloth",
  mesh: mesh({ box: { size: [2.94, 0.045, 0.07] } }, { material: "inkBlack" }),
  transform: { position: [0, 0.87, 0.08], rotation: [0, -6, -2] },
};
nodes.clothBotRim = {
  parent: "cloth",
  mesh: mesh({ box: { size: [2.94, 0.045, 0.07] } }, { material: "inkBlack" }),
  transform: { position: [0, -0.87, 0.08], rotation: [0, -6, 1] },
};

const scene = defineScene({
  camera: {
    position: [-0.25, 4.4, 9.0],
    target: [-0.2, 3.8, -1.8],
    fov: 38,
  },
  environment: {
    background: { solid: "#f5f0dd" },
    fog: atmosphericFog({
      color: "#f5f0dd",
      density: 0.18,
      height: 2.2,
      heightFalloff: 4.5,
      start: 2.2,
      maxOpacity: 0.94,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 3.2, softness: 1.6, strength: 0.78 }),
    lights: {
      amb: { ambient: { color: "#f8f2e0", intensity: 0.62 } },
      key: {
        directional: {
          direction: [-0.45, -0.7, -0.55],
          color: "#fff8e8",
          intensity: 1.48,
          cast_shadows: true,
        },
      },
    },
  },
  materials: {
    cliffDark: { color: "#1c201d", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.96, scale: 3.5, contrast: 0.8 } },
    cliffMid: { color: "#4e544d", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.88, scale: 3.8, contrast: 0.68 } },
    cliffPale: { color: "#c2c4b4", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.65, scale: 4.2, contrast: 0.42 } },
    xuanMist: { color: "#f7f2df", emissive: "#f7f2df", emissive_intensity: 1.05, unlit: true, opacity: 0.86 },
    xuanMistSoft: { color: "#f7f2df", emissive: "#f7f2df", emissive_intensity: 1.0, unlit: true, opacity: 0.66 },
    waterfallMist: { color: "#eae6d6", emissive: "#f4f0e0", emissive_intensity: 0.72, unlit: true, opacity: 0.42 },
    inkBlack: { color: "#0b0e0c", roughness: 0.96 },
    pineInk: { color: "#121e18", roughness: 0.96 },
    pagodaWall: { color: "#b8bab0", roughness: 0.94 },
    woodCharcoal: { color: "#141614", roughness: 0.96 },
    lanternRed: { color: "#d4241a", emissive: "#b81810", emissive_intensity: 0.42, roughness: 0.5 },
    hanfuVermilion: { color: "#c42e1e", roughness: 0.82 },
    hanfuJade: { color: "#1e5e4c", roughness: 0.82 },
    skinPaper: { color: "#eed8bc", roughness: 0.84 },
    silkBright: { color: "#f6f2e2", roughness: 0.82 },
    silkFold: { color: "#dcd6c4", roughness: 0.88 },
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0.02,
    exposure: 0.94,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.45, radius: 1.05, bias: 0.03, power: 1.55, contactShadows: 0.68, contactLength: 0.65 }),
    grade: colorGrade({
      contrast: 1.22,
      saturation: 1.06,
      temperature: 0.08,
      shadows: "#181d19",
      highlights: "#faf4e2",
      split: 0.22,
      lut: "xuan_ink",
      lutStrength: 0.28,
    }),
    stylise: {
      ...inkLines({
        strength: 0.78,
        mode: "depth_normal",
        width: 1.55,
        color: "#161a17",
        depthThreshold: 0.14,
        normalThreshold: 0.52,
        crease: 0.58,
      }),
      paper: 0.32,
      paper_scale: 8,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Descending mountain-to-platform reveal matching original (1.5s mountain & waterfall -> 3.0s misty deck reveal -> 4.5s lifted cloth close-up!)
      camPos: track("$camera", "position", [
        key(0, [-0.25, 4.9, 9.2]),
        key(1.5, [-0.2, 3.9, 8.8], "ease_in_out_sine"),
        key(3.0, [0.3, 0.85, 8.1], "ease_in_out_cubic"),
        key(4.5, [0.55, 0.15, 6.2], "ease_in_out_cubic"),
        key(6.0, [-0.25, 4.9, 9.2], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.2, 4.3, -1.8]),
        key(1.5, [-0.15, 3.3, -1.6], "ease_in_out_sine"),
        key(3.0, [0.4, 0.25, -0.4], "ease_in_out_cubic"),
        key(4.5, [0.58, 0.08, 0.05], "ease_in_out_cubic"),
        key(6.0, [-0.2, 4.3, -1.8], "ease_in_out_cubic"),
      ]),
      clothLift: track("cloth", "position", [
        key(0, [0.55, -0.18, 0.18]),
        key(1.5, [0.55, -0.14, 0.18], "ease_in_out_sine"),
        key(3.0, [0.55, -0.02, 0.18], "ease_in_out_sine"),
        key(4.5, [0.55, 0.44, 0.22], "ease_in_out_cubic"),
        key(6.0, [0.55, -0.18, 0.18], "ease_in_out_cubic"),
      ]),
      clothBillow: track("cloth", "rotation", [
        key(0, [3, -6, -2]),
        key(1.5, [-4, 5, 2], "ease_in_out_sine"),
        key(3.0, [4, -5, -1], "ease_in_out_sine"),
        key(4.5, [-6, 6, 3], "ease_in_out_sine"),
        key(6.0, [3, -6, -2], "ease_in_out_sine"),
      ]),
      mistDrift: track("mistBand", "position", [
        key(0, [-1.4, 1.9, -1.5]),
        key(3.0, [0.3, 1.35, -1.5], "ease_in_out_sine"),
        key(4.5, [1.2, 2.35, -1.5], "ease_in_out_sine"),
        key(6.0, [-1.4, 1.9, -1.5], "ease_in_out_sine"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
