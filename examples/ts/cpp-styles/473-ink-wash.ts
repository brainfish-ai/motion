/**
 * 473 — Sumi-e Ink Wash Mountains & Silk Scroll
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Combines faceted Shan-shui cliff formations (instanced angular crags with
 * flat ink-wash shading, replacing round boulder spheres), scene-scale layered
 * `atmosphericFog()` valley mist, `ambientOcclusion()` dry-brush crevice ink,
 * `xuan_ink` 3D LUT grading, and `inkLines()` + paper grain.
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

// --- Faceted Craggy Shan-shui Cliff Walls (Left & Right Framing — instanced angular crags, NOT smooth spheres!) ---
const darkCrags: Instance[] = [];
const midCrags: Instance[] = [];
const paleCrags: Instance[] = [];

// Left canyon cliff faces (sharp faceted vertical ribs stepping down into the gorge — leaving center-upper misty void open!)
const leftSpecs: Array<[number, number, number, [number, number, number], [number, number, number], "d" | "m" | "p"]> = [
  [-5.7, -1.6, -1.4, [1.5, 2.8, 1.1], [6, 18, -8], "d"],
  [-4.6, -2.1, -1.9, [1.2, 2.2, 0.9], [-8, -22, 6], "d"],
  [-6.2, 2.4, -2.4, [1.7, 2.9, 1.1], [4, 28, -12], "m"],
  [-5.3, 2.9, -3.5, [1.4, 2.8, 1.0], [-6, -14, -6], "m"],
  [-5.6, -0.4, -2.8, [1.3, 2.2, 1.0], [-4, 12, -10], "m"],
  [-3.8, -2.5, -3.0, [1.1, 1.7, 0.9], [10, -26, 8], "m"],
];
// Right canyon cliff faces framing the pagoda & deck
const rightSpecs: Array<[number, number, number, [number, number, number], [number, number, number], "d" | "m" | "p"]> = [
  [5.2, -1.4, -1.2, [1.6, 3.0, 1.1], [5, -18, 9], "d"],
  [4.3, -2.1, -1.8, [1.3, 2.3, 1.0], [-7, 24, -5], "d"],
  [5.7, 2.1, -2.1, [1.8, 3.6, 1.2], [-4, -24, 10], "d"],
  [4.9, 2.6, -3.2, [1.5, 3.2, 1.0], [6, 16, 6], "m"],
  [4.9, 0.3, -2.4, [1.4, 2.5, 1.0], [4, -12, 8], "m"],
];
// Faint distant peaks tucked near the left & right cliff edges — keeping the center canyon open for Xuan-paper mist!
const distantSpecs: Array<[number, number, number, [number, number, number]]> = [
  [-4.8, 3.1, -6.5, [1.3, 2.8, 0.9]],
  [-3.8, 3.4, -8.5, [1.1, 2.6, 0.8]],
  [4.1, 3.2, -6.8, [1.2, 2.9, 0.9]],
  [3.1, 3.5, -8.8, [1.0, 2.5, 0.8]],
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
// Extra sharp faceted rock buttresses for fine ink-brush contour detail along the gorge edges
for (let k = 0; k < 20; k++) {
  const side = k % 2 === 0 ? -1 : 1;
  const rx = side * (4.1 + (k % 5) * 0.48);
  const ry = -2.4 + (k % 7) * 0.85;
  const rz = -1.1 - (k % 4) * 0.95;
  const target = k % 3 === 0 ? darkCrags : midCrags;
  target.push({
    position: [rx, ry, rz],
    rotation: [(k * 17) % 30 - 15, (k * 43) % 180, side * (8 + (k % 12))],
    scale: [0.55 + (k % 3) * 0.22, 1.35 + (k % 4) * 0.42, 0.55],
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

// Soft drifting horizontal Xuan-paper mist veils sweeping across upper-left & mid canyon (luminous cream clouds!)
nodes.mistBand = { transform: { position: [-1.1, 1.15, -1.6] } };
nodes.mistVeilA = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [11.5, 4.0] } }, { material: "xuanMist", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-0.6, 0.45, 0] },
};
nodes.mistVeilB = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [9.5, 2.8] } }, { material: "xuanMistSoft", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-1.8, -0.75, 0.55] },
};
nodes.mistVeilC = {
  parent: "mistBand",
  mesh: mesh({ plane: { size: [6.8, 2.2] } }, { material: "xuanMist", cast_shadows: false, receive_shadows: false }),
  transform: { position: [-3.2, -0.25, 0.95] },
};

// --- Gnarled Sumi-e Pine Trees Clinging to the Cliffs ---
function addSumiPine(id: string, x: number, y: number, z: number, dir: number) {
  nodes[`${id}_trunk`] = {
    mesh: mesh({ capsule: { radius: 0.048, length: 0.92 } }, { material: "inkBranch" }),
    transform: { position: [x, y, z], rotation: [0, 0, dir * 64] },
  };
  for (let t = 0; t < 3; t++) {
    nodes[`${id}_tuft_${t}`] = {
      mesh: mesh({ sphere: { radius: 0.32 - t * 0.04, segments: 10 } }, { material: "pineInk" }),
      transform: { position: [x + dir * (0.38 + t * 0.24), y + 0.2 + t * 0.14, z + 0.05], scale: [1.9, 0.26, 0.65] },
    };
  }
}
addSumiPine("pineL", -4.15, -1.05, -0.8, 1);
addSumiPine("pineR1", 2.95, 1.15, -1.45, -1);
addSumiPine("pineR2", 3.3, 2.35, -2.5, -1);

// --- Curved-Eave Chinese Pagoda & Glowing Red Lantern Tucked Against the Right Cliff ---
nodes.pagodaBody = {
  mesh: mesh({ box: { size: [1.65, 1.15, 1.1] } }, { material: "pagodaWall" }),
  transform: { position: [2.55, -0.35, -1.35] },
};
for (let p = 0; p < 5; p++) {
  nodes[`pagodaLat_${p}`] = {
    mesh: mesh({ box: { size: [0.055, 0.88, 0.06] } }, { material: "inkBranch" }),
    transform: { position: [1.95 + p * 0.3, -0.35, -0.78] },
  };
}
nodes.pagodaRoofMain = {
  mesh: mesh({ cone: { radius: 1.5, height: 0.72, segments: 4 } }, { material: "roofInk" }),
  transform: { position: [2.55, 0.56, -1.35], rotation: [0, 45, 0], scale: [1.22, 1.0, 0.86] },
};
nodes.pagodaRoofTipL = {
  mesh: mesh({ box: { size: [0.46, 0.09, 0.78] } }, { material: "roofInk" }),
  transform: { position: [1.55, 0.28, -1.35], rotation: [0, 0, -18] },
};
nodes.lantern = {
  mesh: mesh({ sphere: { radius: 0.16, segments: 12 } }, { material: "lanternRed" }),
  transform: { position: [1.95, 0.06, 0.18], scale: [0.85, 1.25, 0.85] },
};

// --- Rustic Stilted Wooden Cliffside Deck & Railing ---
nodes.deck = {
  mesh: mesh({ box: { size: [4.6, 0.22, 1.55] } }, { material: "woodDark" }),
  transform: { position: [0.65, -1.46, 0.0] },
};
for (const px of [-1.3, -0.3, 0.7, 1.7, 2.6]) {
  nodes[`stilt_${px}`] = {
    mesh: mesh({ cylinder: { radius: 0.075, height: 2.3, segments: 8 } }, { material: "inkBranch" }),
    transform: { position: [px, -2.65, 0.42] },
  };
}
nodes.railTop = {
  mesh: mesh({ box: { size: [1.15, 0.075, 0.075] } }, { material: "woodDark" }),
  transform: { position: [3.2, -0.92, -0.25] },
};

// --- Two Traditional Figures Stretching a Billowing White Silk Scroll ---
function addFigure(id: string, x: number, robeMat: string, dir: number) {
  nodes[id] = { transform: { position: [x, -1.34, 0.2] } };
  nodes[`${id}_robe`] = { parent: id, mesh: mesh({ cone: { radius: 0.26, height: 0.8, segments: 10 } }, { material: robeMat }), transform: { position: [0, 0.43, 0] } };
  nodes[`${id}_sash`] = { parent: id, mesh: mesh({ cylinder: { radius: 0.2, height: 0.09, segments: 10 } }, { material: dir > 0 ? "inkBranch" : "lanternRed" }), transform: { position: [0, 0.43, 0] } };
  nodes[`${id}_head`] = { parent: id, mesh: mesh({ sphere: { radius: 0.15, segments: 10 } }, { material: "skinPaper" }), transform: { position: [0, 0.96, 0] } };
  nodes[`${id}_cap`] = { parent: id, mesh: mesh({ sphere: { radius: 0.145, segments: 10 } }, { material: "inkBranch" }), transform: { position: [-dir * 0.04, 1.06, -0.02], scale: [1.0, 0.72, 1.0] } };
  nodes[`${id}_arm`] = { parent: id, mesh: mesh({ capsule: { radius: 0.058, length: 0.52 } }, { material: robeMat }), transform: { position: [dir * 0.25, 0.7, 0.08], rotation: [0, 0, -dir * 62] } };
}
addFigure("figLeft", -1.1, "hanfuCoral", 1);
addFigure("figRight", 2.0, "hanfuTeal", -1);

nodes.cloth = { transform: { position: [0.46, 0.06, 0.16] } };
nodes.clothSheet = {
  parent: "cloth",
  mesh: mesh({ rounded_box: { size: [2.85, 1.72, 0.05], radius: 0.02 } }, { material: "silkBright" }),
  transform: { position: [0, 0, 0], rotation: [4, -4, -2] },
};
nodes.clothTopRim = {
  parent: "cloth",
  mesh: mesh({ box: { size: [2.92, 0.036, 0.06] } }, { material: "inkBranch" }),
  transform: { position: [0, 0.87, 0.02], rotation: [0, 0, -2] },
};
nodes.clothBotRim = {
  parent: "cloth",
  mesh: mesh({ box: { size: [2.92, 0.036, 0.06] } }, { material: "inkBranch" }),
  transform: { position: [0, -0.87, 0.02], rotation: [0, 0, 1] },
};

const scene = defineScene({
  camera: {
    position: [0.0, 0.45, 8.6],
    target: [0.0, 0.25, -0.5],
    fov: 38,
  },
  environment: {
    background: { solid: "#f6f1e1" },
    fog: atmosphericFog({
      color: "#f6f1e1",
      density: 0.21,
      height: 1.6,
      heightFalloff: 3.8,
      start: 1.5,
      maxOpacity: 0.96,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 3.5, softness: 1.8, strength: 0.72 }),
    lights: {
      amb: { ambient: { color: "#f6f1e2", intensity: 0.64 } },
      key: {
        directional: {
          direction: [-0.45, -0.7, -0.55],
          color: "#fff8eb",
          intensity: 1.38,
          cast_shadows: true,
        },
      },
    },
  },
  materials: {
    cliffDark: { color: "#282c2a", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.94, scale: 3.2, contrast: 0.7 } },
    cliffMid: { color: "#585e58", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.85, scale: 3.6, contrast: 0.58 } },
    cliffPale: { color: "#babcb0", roughness: 0.98, shading: "flat", surface: { pattern: "rock", bump: 0.65, scale: 4.0, contrast: 0.38 } },
    xuanMist: { color: "#f8f3e3", emissive: "#f8f3e3", emissive_intensity: 1.05, unlit: true, opacity: 0.86 },
    xuanMistSoft: { color: "#f8f3e3", emissive: "#f8f3e3", emissive_intensity: 1.0, unlit: true, opacity: 0.68 },
    inkBranch: { color: "#15191a", roughness: 0.95 },
    pineInk: { color: "#283a32", roughness: 0.95 },
    pagodaWall: { color: "#c4c6ba", roughness: 0.94 },
    roofInk: { color: "#1e2426", roughness: 0.92 },
    woodDark: { color: "#2c2a26", roughness: 0.95 },
    lanternRed: { color: "#d42c24", emissive: "#bc1c14", emissive_intensity: 0.32, roughness: 0.55 },
    hanfuCoral: { color: "#d05a4a", roughness: 0.88 },
    hanfuTeal: { color: "#24686c", roughness: 0.88 },
    skinPaper: { color: "#ebd8be", roughness: 0.86 },
    silkBright: { color: "#f6f1e4", roughness: 0.86 },
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0.02,
    exposure: 0.88,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.28, radius: 1.0, bias: 0.03, power: 1.45, contactShadows: 0.55, contactLength: 0.6 }),
    grade: colorGrade({
      contrast: 1.05,
      saturation: 0.78,
      lut: "xuan_ink",
      lutStrength: 0.42,
    }),
    stylise: {
      ...inkLines({
        strength: 0.68,
        mode: "depth_normal",
        width: 1.25,
        color: "#1a1e1e",
        depthThreshold: 0.12,
        normalThreshold: 0.48,
        crease: 0.62,
      }),
      paper: 0.24,
      paper_scale: 9,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      clothBillow: track("cloth", "rotation", [
        key(0, [2, -5, -2]),
        key(1.5, [-3, 5, 2], "ease_in_out_sine"),
        key(3.0, [2, -4, -1], "ease_in_out_sine"),
        key(4.5, [-2, 4, 2], "ease_in_out_sine"),
        key(6.0, [2, -5, -2], "ease_in_out_sine"),
      ]),
      lanternSway: track("lantern", "position", [
        key(0, [1.95, 0.06, 0.18]),
        key(1.5, [2.01, 0.07, 0.18], "ease_in_out_sine"),
        key(3.0, [1.91, 0.06, 0.18], "ease_in_out_sine"),
        key(4.5, [1.99, 0.07, 0.18], "ease_in_out_sine"),
        key(6.0, [1.95, 0.06, 0.18], "ease_in_out_sine"),
      ]),
      mistDrift: track("mistBand", "position", [
        key(0, [-0.9, 1.65, -2.1]),
        key(3.0, [-0.3, 1.72, -2.1], "ease_in_out_sine"),
        key(6.0, [-0.9, 1.65, -2.1], "ease_in_out_sine"),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
