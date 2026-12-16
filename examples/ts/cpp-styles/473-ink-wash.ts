/**
 * 473 — Sumi-e Ink Wash Mountains & Silk Scroll
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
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

const MODEL = "/showcase/cpp-styles/473.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

const nodes: Record<string, Node> = {};

// --- Layered Fractured Karst Cliffs & Distant Shan-shui Mountain Ranges (opened gorge so misty peaks & waterfall breathe!) ---
const darkCliffsA: Instance[] = [
  { position: [-6.4, -2.4, -1.6], rotation: [0, 22, -4], scale: [0.95, 1.05, 0.85] },
  { position: [6.8, -2.2, -1.4], rotation: [0, -35, 5], scale: [1.0, 1.08, 0.85] },
  { position: [-7.0, 1.8, -2.8], rotation: [0, 48, -6], scale: [1.05, 1.15, 0.88] },
  { position: [7.2, 2.0, -2.7], rotation: [0, -52, 6], scale: [1.05, 1.15, 0.88] },
];
const midCliffsB: Instance[] = [
  { position: [-4.2, -0.4, -5.0], rotation: [0, 18, -3], scale: [0.95, 1.12, 0.85] },
  { position: [4.6, 0.4, -5.2], rotation: [0, -24, 4], scale: [1.0, 1.15, 0.85] },
  { position: [-5.2, 2.8, -6.0], rotation: [0, 65, -4], scale: [0.95, 1.18, 0.85] },
  { position: [1.8, 0.6, -7.2], rotation: [0, -14, 2], scale: [0.85, 0.96, 0.78] },
];
const farPeaks: Instance[] = [
  { position: [-5.0, 0.6, -10.0], rotation: [0, 15, 0], scale: [1.1, 1.15, 0.85] },
  { position: [-1.2, 1.4, -11.5], rotation: [0, -20, 0], scale: [1.15, 1.2, 0.85] },
  { position: [2.8, 1.1, -10.8], rotation: [0, 32, 0], scale: [1.1, 1.15, 0.85] },
  { position: [6.0, 0.5, -9.6], rotation: [0, -40, 0], scale: [1.05, 1.1, 0.85] },
];

nodes.cliffsDark = {
  mesh: mesh(part("karst_cliff_a"), { material: "cliffDark", instances: { list: darkCliffsA } }),
};
nodes.cliffsMid = {
  mesh: mesh(part("karst_cliff_b"), { material: "cliffMid", instances: { list: midCliffsB } }),
};
nodes.peaksFar = {
  mesh: mesh(part("karst_peak_far"), { material: "cliffPale", instances: { list: farPeaks } }),
};

// --- Broad Streaked Mountain Waterfall (~16% frame width across left-center gorge!) ---
const wfStreaks: Instance[] = [];
for (let w = 0; w < 18; w++) {
  const wx = -2.45 + w * 0.145;
  const wy = 2.8 + ((w * 7) % 3) * 0.35;
  const wh = 11.2 + (w % 4) * 0.95;
  const thick = 0.06 + (w % 3) * 0.04;
  wfStreaks.push({ position: [wx, wy, -3.4 + (w % 2) * 0.15], scale: [thick, wh, 0.04] });
}
nodes.waterfall = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "waterfallMist", cast_shadows: false, receive_shadows: false, instances: { list: wfStreaks } }),
};

// --- Layered Horizontal Xuan-paper Mist Banks Veiling Gorge Depth ---
nodes.mistBand = { transform: { position: [-0.6, 1.8, -2.2] } };
nodes.mistVeilA = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [16.0, 3.8] } }, { material: "xuanMist", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-0.4, 1.4, -0.8] },
};
nodes.mistVeilB = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [14.0, 2.8] } }, { material: "xuanMistSoft", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-1.0, -0.7, 0.3] },
};
nodes.mistVeilC = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [13.0, 3.2] } }, { material: "xuanMist", cast_shadows: false, receive_shadows: false }),
  transform: { position: [0.5, 3.8, -1.6] },
};

// --- Sculpted Windswept Sumi-e Pine Trees (baked pine_trunk + pine_foliage meshes!) ---
const pinePlacements: Array<[number, number, number, number, number]> = [
  [-3.85, -1.0, -0.8, 0, 1.05],
  [-3.7, 3.2, -1.9, 12, 1.2],
  [3.15, 1.1, -1.5, 175, 1.15],
  [3.45, 4.3, -2.3, 188, 1.25],
  [-2.6, 5.2, -3.5, -10, 0.95],
];
nodes.pineTrunks = {
  mesh: mesh(part("pine_trunk"), {
    material: "inkBlack",
    instances: {
      list: pinePlacements.map(([x, y, z, ry, sc]) => ({ position: [x, y, z], rotation: [0, ry, 0], scale: [sc, sc, sc] })),
    },
  }),
};
nodes.pineFoliage = {
  mesh: mesh(part("pine_foliage"), {
    material: "pineInk",
    instances: {
      list: pinePlacements.map(([x, y, z, ry, sc]) => ({ position: [x, y, z], rotation: [0, ry, 0], scale: [sc, sc, sc] })),
    },
  }),
};

// --- Curved-Eave Chinese Pavilion (baked pavilion_roof mesh) + Glowing Vermilion Lantern ---
nodes.pagodaBody = {
  mesh: mesh({ box: { size: [1.7, 1.2, 1.1] } }, { material: "pagodaWall" }),
  transform: { position: [2.75, -0.34, -1.35] },
};
const pagodaTrim: Instance[] = [];
for (let p = 0; p < 7; p++) {
  pagodaTrim.push({ position: [2.0 + p * 0.25, -0.34, -0.78], scale: [0.05, 1.12, 0.05] });
}
nodes.pagodaTrim = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "inkBlack", instances: { list: pagodaTrim } }),
};
nodes.pagodaRoof = {
  mesh: mesh(part("pavilion_roof"), { material: "inkBlack" }),
  transform: { position: [2.75, 0.22, -1.35], rotation: [0, 22, 0], scale: [1.05, 1.0, 0.86] },
};
nodes.lantern = {
  mesh: mesh({ sphere: { radius: 0.16, segments: 12 } }, { material: "lanternRed" }),
  transform: { position: [2.05, 0.12, 0.16], scale: [0.85, 1.22, 0.85] },
};

// --- Deep Charcoal Timber Cliffside Deck with Cross-Braced Stilts ---
nodes.deck = {
  mesh: mesh({ box: { size: [4.7, 0.22, 1.5] } }, { material: "woodCharcoal" }),
  transform: { position: [1.0, -1.46, 0.0] },
};
const deckBeams: Instance[] = [];
for (const px of [-1.0, 0.0, 1.0, 2.0, 3.0]) {
  deckBeams.push({ position: [px, -2.75, 0.4], scale: [0.12, 2.5, 0.12] });
}
for (const bx of [-0.5, 0.5, 1.5, 2.5]) {
  deckBeams.push(
    { position: [bx, -2.2, 0.4], rotation: [0, 0, 38], scale: [0.075, 1.45, 0.075] },
    { position: [bx, -2.2, 0.4], rotation: [0, 0, -38], scale: [0.075, 1.45, 0.075] },
  );
}
deckBeams.push({ position: [3.5, -0.94, -0.15], scale: [1.25, 0.075, 0.075] });
for (let rp = 0; rp < 5; rp++) {
  deckBeams.push({ position: [2.98 + rp * 0.26, -1.16, -0.15], scale: [0.055, 0.54, 0.055] });
}
nodes.deckTimber = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "inkBlack", instances: { list: deckBeams } }),
};

// --- Sculpted Traditional Hanfu Figures (saturated vermilion & deep petrol-teal!) ---
function addFigure(id: string, x: number, robeMat: string, dir: number) {
  nodes[id] = { transform: { position: [x, -1.34, 0.24], rotation: [0, dir > 0 ? 68 : -68, 0] } };
  nodes[`${id}_body`] = {
    parent: id,
    mesh: mesh(part("hanfu_body"), { material: robeMat }),
    transform: { position: [0, 0, 0], scale: [0.92, 0.92, 0.92] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.135, segments: 12 } }, { material: "skinPaper" }),
    transform: { position: [0, 1.48, 0.04] },
  };
  nodes[`${id}_hair`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.13, segments: 10 } }, { material: "inkBlack" }),
    transform: { position: [0, 1.56, -0.02], scale: [1.0, 0.78, 1.0] },
  };
  nodes[`${id}_bun`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.07, segments: 8 } }, { material: "inkBlack" }),
    transform: { position: [0, 1.66, -0.04] },
  };
}
addFigure("figLeft", -0.68, "hanfuVermilion", 1);
addFigure("figRight", 2.28, "hanfuJade", -1);

// --- Verlet-Relaxed Sagging Silk Scroll Banner (baked scroll_draped mesh — organic tension folds, NO giant white capsule!) ---
nodes.cloth = { transform: { position: [0.8, 0.06, 0.2] } };
nodes.clothSheet = {
  parent: "cloth",
  mesh: mesh(part("scroll_draped"), { material: "silkBright" }),
  transform: { position: [0, 0, 0], scale: [0.98, 0.96, 1.0] },
};

const scene = defineScene({
  camera: {
    position: [-0.35, 3.8, 10.6],
    target: [-0.25, 3.45, -2.0],
    fov: 38,
  },
  environment: {
    // Dusty grey-ivory Xuan paper (#E8E5D5), NOT bright yellow!
    background: { solid: "#e8e5d5" },
    fog: atmosphericFog({
      color: "#e8e5d5",
      density: 0.15,
      height: 2.0,
      heightFalloff: 4.8,
      start: 3.2,
      maxOpacity: 0.92,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 3.0, softness: 1.5, strength: 0.84 }),
    lights: {
      amb: { ambient: { color: "#e8e5d6", intensity: 0.56 } },
      key: {
        directional: {
          direction: [-0.45, -0.68, -0.58],
          color: "#f5f2e4",
          intensity: 1.38,
          cast_shadows: true,
        },
      },
    },
  },
  materials: {
    // Deep cool sumi-e charcoal shadows (#232C29) & desaturated slate/olive rock midtones!
    cliffDark: { color: "#1c2421", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.96, scale: 3.2, contrast: 0.85 } },
    cliffMid: { color: "#4d5650", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.88, scale: 3.6, contrast: 0.7 } },
    cliffPale: { color: "#9da299", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.65, scale: 4.0, contrast: 0.44 } },
    xuanMist: { color: "#ebe8d8", emissive: "#eae7d7", emissive_intensity: 0.96, unlit: true, opacity: 0.82 },
    xuanMistSoft: { color: "#ebe8d8", emissive: "#eae7d7", emissive_intensity: 0.92, unlit: true, opacity: 0.62 },
    waterfallMist: { color: "#f6f4ea", emissive: "#f4f2e6", emissive_intensity: 0.78, unlit: true, opacity: 0.54 },
    inkBlack: { color: "#121816", roughness: 0.97 },
    pineInk: { color: "#15221c", roughness: 0.97 },
    pagodaWall: { color: "#a6a99f", roughness: 0.95 },
    woodCharcoal: { color: "#161c1a", roughness: 0.97 },
    lanternRed: { color: "#cc2218", emissive: "#a81610", emissive_intensity: 0.42, roughness: 0.5 },
    hanfuVermilion: { color: "#c82c1c", roughness: 0.84 },
    hanfuJade: { color: "#1a5c52", roughness: 0.84 },
    skinPaper: { color: "#e6d2b6", roughness: 0.86 },
    silkBright: { color: "#f2efe2", roughness: 0.86 },
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0.04,
    exposure: 0.82,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.55, radius: 1.05, bias: 0.028, power: 1.65, contactShadows: 0.78, contactLength: 0.7 }),
    grade: colorGrade({
      contrast: 1.24,
      saturation: 1.06,
      temperature: 0.02,
      shadows: "#1d2623",
      highlights: "#f0ede0",
      split: 0.2,
      lut: "xuan_ink",
      lutStrength: 0.34,
    }),
    stylise: {
      ...inkLines({
        strength: 0.84,
        mode: "depth_normal",
        width: 1.75,
        color: "#1b2320",
        depthThreshold: 0.13,
        normalThreshold: 0.48,
        crease: 0.64,
        pressure: 0.75,
      }),
      paper: 0.36,
      paper_scale: 7,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Delayed platform reveal at 1.5s (high in waterfall gorge!), deck placed +35px right & -30px down at 3.0s, subtle rising deck by 4.5s!
      camPos: track("$camera", "position", [
        key(0, [-0.5, 5.4, 10.6]),
        key(1.5, [-0.45, 4.9, 10.4], "ease_in_out_sine"),
        key(3.0, [-0.85, 0.65, 10.2], "ease_in_out_cubic"),
        key(4.5, [0.05, 0.25, 8.8], "ease_in_out_cubic"),
        key(6.0, [-0.5, 5.4, 10.6], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.4, 5.0, -2.0]),
        key(1.5, [-0.35, 4.5, -1.8], "ease_in_out_sine"),
        key(3.0, [-0.65, 0.52, -0.3], "ease_in_out_cubic"),
        key(4.5, [0.15, -0.05, 0.05], "ease_in_out_cubic"),
        key(6.0, [-0.4, 5.0, -2.0], "ease_in_out_cubic"),
      ]),
      clothLift: track("cloth", "position", [
        key(0, [0.8, -0.18, 0.2]),
        key(1.5, [0.8, -0.14, 0.2], "ease_in_out_sine"),
        key(3.0, [0.8, -0.04, 0.2], "ease_in_out_sine"),
        key(4.5, [0.8, 0.34, 0.24], "ease_in_out_cubic"),
        key(6.0, [0.8, -0.18, 0.2], "ease_in_out_cubic"),
      ]),
      clothBillow: track("cloth", "rotation", [
        key(0, [3, -6, -2]),
        key(1.5, [-4, 5, 2], "ease_in_out_sine"),
        key(3.0, [4, -5, -1], "ease_in_out_sine"),
        key(4.5, [-6, 6, 3], "ease_in_out_sine"),
        key(6.0, [3, -6, -2], "ease_in_out_sine"),
      ]),
      mistDrift: track("mistBand", "position", [
        key(0, [-1.4, 1.9, -2.2]),
        key(3.0, [0.3, 1.35, -2.2], "ease_in_out_sine"),
        key(4.5, [1.2, 2.35, -2.2], "ease_in_out_sine"),
        key(6.0, [-1.4, 1.9, -2.2], "ease_in_out_sine"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
