import {
  defineScene,
  mesh,
  track,
  key,
  cel,
  inkLines,
  type Node,
} from "@motion-sdk/scene";
import { inkWashPost } from "@motion-sdk/shader";

/**
 * 473 — Ink Wash (Sumi-e Mountain Bridge)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Combines pressure-varied brush `inkLines()` with zero-wasm `inkWashPost()`
 * Xuan rice-paper fibre & wet sumi-e bleed over misty mountain cliffs, a
 * right-side wooden pavilion, pine boughs, and two tiny robed figures holding
 * a billowing white cloth sheet on a stilt bridge.
 */

const nodes: Record<string, Node> = {};

// Craggy charcoal sumi-e mountains framing left & right edges (faceted organic crag clusters)
const leftCrags: Array<[number, number, number, number, [number, number, number]]> = [
  [-6.9, 3.0, -3.4, 2.2, [1.1, 2.2, 0.7]],
  [-5.1, 3.4, -4.4, 1.8, [1.0, 1.9, 0.7]],
  [-6.4, -2.2, -2.1, 2.1, [1.2, 1.9, 0.7]],
  [-4.4, -2.9, -2.8, 1.5, [1.1, 1.4, 0.7]],
  [-0.8, 3.3, -6.8, 1.4, [1.1, 1.5, 0.6]],
];
leftCrags.forEach(([x, y, z, r, sc], i) => {
  nodes[`cragL${i}`] = {
    mesh: mesh({ icosahedron: { radius: r } }, { material: i === 4 ? "inkMist" : "inkPeak" }),
    transform: { position: [x, y, z], scale: sc, rotation: [i * 15, i * 27, -10 + i * 4] },
  };
});
const rightCrags: Array<[number, number, number, number, [number, number, number]]> = [
  [6.9, 0.4, -2.0, 2.3, [1.1, 2.8, 0.75]],
  [5.3, -2.1, -2.6, 1.9, [1.1, 1.9, 0.7]],
  [5.7, 3.6, -4.5, 1.9, [1.1, 1.8, 0.7]],
];
rightCrags.forEach(([x, y, z, r, sc], i) => {
  nodes[`cragR${i}`] = {
    mesh: mesh({ icosahedron: { radius: r } }, { material: "inkPeak" }),
    transform: { position: [x, y, z], scale: sc, rotation: [i * 18, i * 32, 8] },
  };
});

// Soft pale mist banks drifting across the mountain chasm
const mistBanks: Array<[number, number, number, number, number]> = [
  [-1.8, 1.4, -3.6, 8.5, 3.2],
  [0.5, 0.3, -3.1, 7.6, 2.4],
  [-3.8, -0.4, -1.8, 5.2, 1.8],
  [3.6, 1.9, -2.6, 4.8, 1.6],
];
mistBanks.forEach(([x, y, z, sx, sy], i) => {
  nodes[`mist${i}`] = {
    mesh: mesh({ sphere: { radius: 1.0 } }, { material: "riceMist" }),
    transform: { position: [x, y, z], scale: [sx, sy, 0.35] },
  };
});

// Traditional wooden mountain pavilion nestled on the right cliff + red paper lantern
nodes.pavRoof = {
  mesh: mesh({ cone: { radius: 1.75, height: 1.0, segments: 6 } }, { material: "inkDark" }),
  transform: { position: [3.95, -0.15, -1.6], scale: [1.35, 0.85, 0.8] },
};
nodes.pavBody = {
  mesh: mesh({ box: { size: [2.2, 1.4, 1.2] } }, { material: "inkMid" }),
  transform: { position: [3.95, -1.15, -1.7] },
};
for (let p = 0; p < 5; p++) {
  nodes[`pavPillar${p}`] = {
    mesh: mesh({ cylinder: { radius: 0.055, height: 1.45, segments: 6 } }, { material: "inkDark" }),
    transform: { position: [3.1 + p * 0.42, -1.15, -1.05] },
  };
}
nodes.lantern = {
  mesh: mesh({ sphere: { radius: 0.16 } }, { material: "lanternRed" }),
  transform: { position: [3.08, -0.92, -0.95], scale: [0.85, 1.25, 0.85] },
};

// Delicate pine branches jutting out from left & right cliffs
for (const [id, x, y, z, rot] of [
  ["pineL", -4.2, -1.35, -1.2, 14],
  ["pineR", 3.5, 0.65, -1.4, -18],
  ["pineTop", 4.1, 2.05, -2.1, -10],
] as const) {
  nodes[`${id}Stem`] = {
    mesh: mesh({ box: { size: [1.6, 0.07, 0.07] } }, { material: "inkDark" }),
    transform: { position: [x, y, z], rotation: [0, 0, rot] },
  };
  nodes[`${id}Pad`] = {
    mesh: mesh({ sphere: { radius: 0.42 } }, { material: "inkDark" }),
    transform: { position: [x + (x < 0 ? 0.65 : -0.65), y + 0.15, z], scale: [1.5, 0.28, 0.8] },
  };
}

// Wooden stilt bridge deck in the lower right foreground
nodes.bridgeDeck = {
  mesh: mesh({ box: { size: [5.4, 0.28, 1.55] } }, { material: "inkMid" }),
  transform: { position: [1.85, -2.35, 0.2] },
};
nodes.bridgeBeam = {
  mesh: mesh({ box: { size: [5.6, 0.18, 0.2] } }, { material: "inkDark" }),
  transform: { position: [1.85, -2.58, 0.88] },
};
for (let s = 0; s < 5; s++) {
  nodes[`stilt${s}`] = {
    mesh: mesh({ box: { size: [0.16, 2.2, 0.16] } }, { material: "inkDark" }),
    transform: { position: [-0.55 + s * 1.18, -3.65, 0.72] },
  };
}

// Two tiny figures (vermilion left, teal right) holding up a billowing white cloth sheet!
function addFigure(id: string, x: number, facing: 1 | -1, robe: string) {
  nodes[id] = { transform: { position: [x, -2.2, 0.35] } };
  nodes[`${id}LegF`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.07, length: 0.36 } }, { material: "inkDark" }),
    transform: { position: [facing * 0.14, 0.22, 0], rotation: [0, 0, facing * -22] },
  };
  nodes[`${id}LegB`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.07, length: 0.36 } }, { material: "inkDark" }),
    transform: { position: [facing * -0.14, 0.22, 0], rotation: [0, 0, facing * 24] },
  };
  nodes[`${id}Robe`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.28, height: 0.62, segments: 8 } }, { material: robe }),
    transform: { position: [0, 0.62, 0] },
  };
  nodes[`${id}Arm`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.07, length: 0.42 } }, { material: robe }),
    transform: { position: [facing * 0.25, 0.76, 0.06], rotation: [0, 0, facing * 74] },
  };
  nodes[`${id}Head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.15 } }, { material: "skinSoft" }),
    transform: { position: [0, 1.02, 0] },
  };
  nodes[`${id}Bun`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.12 } }, { material: "inkDark" }),
    transform: { position: [facing * -0.08, 1.14, -0.04] },
  };
}
addFigure("figRed", -0.25, 1, "robeRed");
addFigure("figTeal", 3.35, -1, "robeTeal");

// Large billowing white cloth banner suspended between the two figures
nodes.cloth = { transform: { position: [1.55, -0.62, 0.36] } };
nodes.clothSheet = {
  parent: "cloth",
  mesh: mesh({ box: { size: [3.2, 2.05, 0.06] } }, { material: "clothWhite" }),
  transform: { rotation: [0, 6, -4] },
};
nodes.clothTrimTop = {
  parent: "cloth",
  mesh: mesh({ box: { size: [3.24, 0.06, 0.08] } }, { material: "inkDark" }),
  transform: { position: [0, 1.0, 0.02], rotation: [0, 6, -4] },
};
nodes.clothTrimBot = {
  parent: "cloth",
  mesh: mesh({ box: { size: [3.24, 0.06, 0.08] } }, { material: "inkDark" }),
  transform: { position: [0, -1.0, 0.02], rotation: [0, 6, -4] },
};

export default defineScene({
  camera: {
    position: [0.0, 0.25, 11.4],
    target: [0.0, 0.05, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#f3f0e4" },
    fog: { color: "#f3f0e4", density: 0.048 },
  },
  lighting: {
    rig: "high_key",
    rig_intensity: 0.78,
    lights: {
      key: {
        directional: {
          direction: [-0.45, -0.65, -0.6],
          color: "#fffcf2",
          intensity: 1.25,
        },
      },
    },
  },
  materials: {
    inkDark: { ...cel({ color: "#282c2a", thresholds: [0.35, 0.72], shadow_color: "#141816", softness: 0.14 }) },
    inkPeak: { ...cel({ color: "#767c78", thresholds: [0.32, 0.7], shadow_color: "#383e3b", softness: 0.22 }) },
    inkMid: { ...cel({ color: "#5e6460", thresholds: [0.35, 0.72], shadow_color: "#343836", softness: 0.16 }) },
    inkMist: { ...cel({ color: "#b8bcb4", thresholds: [0.4, 0.78], shadow_color: "#8a9088", softness: 0.25 }) },
    riceMist: { color: "#f6f4e8", emissive: "#f4f1e2", emissive_intensity: 0.55, opacity: 0.84 },
    clothWhite: { ...cel({ color: "#f4f2e8", thresholds: [0.35, 0.72], shadow_color: "#c8c8be", softness: 0.18 }) },
    robeRed: { ...cel({ color: "#d65246", thresholds: [0.35, 0.7], shadow_color: "#882a26", softness: 0.12 }) },
    robeTeal: { ...cel({ color: "#327a74", thresholds: [0.35, 0.7], shadow_color: "#1c4a46", softness: 0.12 }) },
    lanternRed: { color: "#d83834", emissive: "#b82422", emissive_intensity: 0.45 },
    skinSoft: { color: "#deb08c", roughness: 0.85 },
  },
  nodes,
  post: {
    exposure: 1.04,
    stylise: {
      ...inkLines({
        mode: "depth_normal",
        width: 1.8,
        color: "#333936",
        depthThreshold: 0.055,
        normalThreshold: 0.42,
        crease: 0.72,
        pressure: 0.75,
      }),
      paper: 0.36,
      paper_scale: 1.6,
    },
    passes: [
      inkWashPost({
        paper: 0.65,
        bleed: 2.1,
      }),
    ],
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      clothBillow: track("cloth", "rotation", [
        key(0, [0, -8, -4]),
        key(1.5, [6, 10, 3], "ease_in_out_sine"),
        key(3.0, [-4, -6, -3], "ease_in_out_sine"),
        key(4.5, [5, 10, 4], "ease_in_out_sine"),
        key(6.0, [0, -8, -4], "ease_in_out_sine"),
      ]),
      mistDrift0: track("mist0", "position", [
        key(0, [-2.4, 1.4, -3.6]),
        key(3.0, [-1.2, 1.55, -3.6], "ease_in_out_sine"),
        key(6.0, [-2.4, 1.4, -3.6], "ease_in_out_sine"),
      ]),
      mistDrift1: track("mist1", "position", [
        key(0, [0.9, 0.3, -3.1]),
        key(3.0, [-0.1, 0.45, -3.1], "ease_in_out_sine"),
        key(6.0, [0.9, 0.3, -3.1], "ease_in_out_sine"),
      ]),
    },
  },
});
