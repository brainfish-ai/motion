/**
 * 473 — Sumi-e Ink Wash Mountains & Silk Scroll
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Uses Motion SDK's `inkLines()` + `paper` grain + exponential Xuan-paper
 * `environment.fog` so tall layered Shan-shui cliffs melt organically into
 * warm ivory valley mist (zero hard mist outlines), framing the gnarled
 * ink-wash pines, curved-eave pagoda with a vermilion lantern, and two
 * traditional figures stretching a billowing white silk scroll on a stilted
 * wooden deck.
 */
import { pathToFileURL } from "node:url";
import {
  defineScene,
  inkLines,
  key,
  mesh,
  track,
  type Node,
} from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// --- Layered Craggy Shan-shui Cliffs (Left & Right Framing — naturally veiled by Xuan-paper fog!) ---
const leftCrags: Array<[number, number, number, [number, number, number], [number, number, number], string]> = [
  [-5.9, 1.9, -2.6, [1.8, 3.8, 1.2], [0, 12, -14], "cliffDark"],
  [-4.6, 2.4, -4.4, [2.1, 4.2, 1.4], [0, -18, -8], "cliffMid"],
  [-3.2, 2.7, -6.5, [2.2, 4.0, 1.2], [0, 24, -6], "cliffPale"],
  [-5.2, -1.9, -1.6, [2.0, 2.4, 1.2], [0, -8, -12], "cliffDark"],
  [-3.7, -2.3, -2.8, [1.6, 2.1, 1.0], [0, 16, -6], "cliffMid"],
];
leftCrags.forEach(([x, y, z, sc, rot, mat], i) => {
  nodes[`cragL_${i}`] = {
    mesh: mesh({ sphere: { radius: 1.0, segments: 20 } }, { material: mat }),
    transform: { position: [x, y, z], scale: sc, rotation: rot },
  };
});

const rightCrags: Array<[number, number, number, [number, number, number], [number, number, number], string]> = [
  [5.4, 1.4, -2.0, [2.0, 4.6, 1.3], [0, -15, 10], "cliffDark"],
  [4.2, 1.9, -3.6, [2.0, 4.3, 1.2], [0, 18, 6], "cliffMid"],
  [2.9, 2.5, -5.8, [2.1, 4.0, 1.2], [0, -22, 4], "cliffPale"],
  [4.8, -2.0, -1.2, [1.9, 2.5, 1.1], [0, 12, 8], "cliffDark"],
];
rightCrags.forEach(([x, y, z, sc, rot, mat], i) => {
  nodes[`cragR_${i}`] = {
    mesh: mesh({ sphere: { radius: 1.0, segments: 20 } }, { material: mat }),
    transform: { position: [x, y, z], scale: sc, rotation: rot },
  };
});

// Distant veiled canyon summits receding into the warm ivory fog
for (let m = 0; m < 4; m++) {
  nodes[`farCrag_${m}`] = {
    mesh: mesh({ sphere: { radius: 1.0, segments: 18 } }, { material: "cliffPale" }),
    transform: { position: [-2.2 + m * 1.5, 2.8 - (m % 2) * 0.4, -9.2 - (m % 2) * 1.4], scale: [1.8, 3.6, 1.0] },
  };
}

// --- Gnarled Sumi-e Pine Trees Clinging to the Cliffs ---
function addSumiPine(id: string, x: number, y: number, z: number, dir: number) {
  nodes[`${id}_trunk`] = {
    mesh: mesh({ capsule: { radius: 0.055, length: 0.95 } }, { material: "inkBranch" }),
    transform: { position: [x, y, z], rotation: [0, 0, dir * 60] },
  };
  for (let t = 0; t < 3; t++) {
    nodes[`${id}_tuft_${t}`] = {
      mesh: mesh({ sphere: { radius: 0.36 - t * 0.05, segments: 10 } }, { material: "pineInk" }),
      transform: { position: [x + dir * (0.4 + t * 0.25), y + 0.22 + t * 0.16, z + 0.06], scale: [1.85, 0.32, 0.7] },
    };
  }
}
addSumiPine("pineL", -4.15, -1.15, -0.9, 1);
addSumiPine("pineR1", 2.95, 1.25, -1.55, -1);
addSumiPine("pineR2", 3.35, 2.4, -2.8, -1);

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
// Single iconic vermilion red lantern hanging visibly under the pagoda eave
nodes.lantern = {
  mesh: mesh({ sphere: { radius: 0.18, segments: 12 } }, { material: "lanternRed" }),
  transform: { position: [1.95, 0.06, 0.18], scale: [0.85, 1.25, 0.85] },
};

// --- Rustic Stilted Wooden Cliffside Deck & Railing ---
nodes.deck = {
  mesh: mesh({ box: { size: [4.6, 0.24, 1.55] } }, { material: "woodDark" }),
  transform: { position: [0.65, -1.46, 0.0] },
};
for (const px of [-1.3, -0.3, 0.7, 1.7, 2.6]) {
  nodes[`stilt_${px}`] = {
    mesh: mesh({ cylinder: { radius: 0.08, height: 2.3, segments: 8 } }, { material: "inkBranch" }),
    transform: { position: [px, -2.65, 0.42] },
  };
}
nodes.railTop = {
  mesh: mesh({ box: { size: [1.15, 0.075, 0.075] } }, { material: "woodDark" }),
  transform: { position: [3.2, -0.92, -0.25] },
};

// --- Two Traditional Figures Stretching a Single Smooth Billowing White Silk Sheet ---
function addFigure(id: string, x: number, robeMat: string, dir: number) {
  nodes[id] = { transform: { position: [x, -1.34, 0.2] } };
  nodes[`${id}_robe`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.28, height: 0.82, segments: 10 } }, { material: robeMat }),
    transform: { position: [0, 0.44, 0] },
  };
  nodes[`${id}_sash`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.22, height: 0.1, segments: 10 } }, { material: dir > 0 ? "inkBranch" : "lanternRed" }),
    transform: { position: [0, 0.44, 0] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.16, segments: 10 } }, { material: "skinPaper" }),
    transform: { position: [0, 0.98, 0] },
  };
  nodes[`${id}_cap`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.15, segments: 10 } }, { material: "inkBranch" }),
    transform: { position: [-dir * 0.04, 1.08, -0.02], scale: [1.0, 0.72, 1.0] },
  };
  nodes[`${id}_arm`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.062, length: 0.54 } }, { material: robeMat }),
    transform: { position: [dir * 0.26, 0.72, 0.08], rotation: [0, 0, -dir * 62] },
  };
}
addFigure("figLeft", -1.1, "hanfuCoral", 1);
addFigure("figRight", 2.0, "hanfuTeal", -1);

// One continuous sculpted billowing white silk canvas (zero segmented vertical seams!)
nodes.cloth = { transform: { position: [0.46, 0.08, 0.14] } };
nodes.clothSheet = {
  parent: "cloth",
  mesh: mesh({ rounded_box: { size: [2.85, 1.72, 0.05], radius: 0.02 } }, { material: "silkBright" }),
  transform: { position: [0, 0, 0], rotation: [4, -4, -2] },
};
nodes.clothTopRim = {
  parent: "cloth",
  mesh: mesh({ box: { size: [2.92, 0.04, 0.06] } }, { material: "inkBranch" }),
  transform: { position: [0, 0.87, 0.02], rotation: [0, 0, -2] },
};
nodes.clothBotRim = {
  parent: "cloth",
  mesh: mesh({ box: { size: [2.92, 0.04, 0.06] } }, { material: "inkBranch" }),
  transform: { position: [0, -0.87, 0.02], rotation: [0, 0, 1] },
};

const scene = defineScene({
  camera: {
    position: [0.0, 0.45, 8.6],
    target: [0.0, 0.25, -0.5],
    fov: 38,
  },
  environment: {
    background: { solid: "#f3efe0" },
    fog: {
      color: "#f3efe0",
      density: 0.135,
    },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.56,
    lights: {
      key: {
        directional: {
          direction: [-0.45, -0.7, -0.55],
          color: "#fff8eb",
          intensity: 1.45,
        },
      },
    },
  },
  materials: {
    cliffDark: { color: "#4e5454", roughness: 0.98, surface: { pattern: "rock", bump: 0.9, scale: 3.0, contrast: 0.52 } },
    cliffMid: { color: "#808682", roughness: 0.98, surface: { pattern: "rock", bump: 0.8, scale: 3.4, contrast: 0.45 } },
    cliffPale: { color: "#b6bbb4", roughness: 0.98, surface: { pattern: "rock", bump: 0.65, scale: 4.0, contrast: 0.35 } },
    inkBranch: { color: "#1d2222", roughness: 0.95 },
    pineInk: { color: "#32443c", roughness: 0.95 },
    pagodaWall: { color: "#c8c9be", roughness: 0.94 },
    roofInk: { color: "#2d3436", roughness: 0.92 },
    woodDark: { color: "#3e3c38", roughness: 0.95 },
    lanternRed: { color: "#d62c24", emissive: "#b82018", emissive_intensity: 0.35, roughness: 0.55 },
    hanfuCoral: { color: "#d65c4a", roughness: 0.9 },
    hanfuTeal: { color: "#267478", roughness: 0.9 },
    skinPaper: { color: "#ebdac4", roughness: 0.88 },
    silkBright: { color: "#f6f3e8", roughness: 0.86 },
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0.05,
    exposure: 0.98,
    stylise: {
      ...inkLines({
        strength: 0.48,
        mode: "silhouette",
        width: 1.25,
        color: "#222626",
        depthThreshold: 0.18,
      }),
      paper: 0.45,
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
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
