/**
 * 534 — One-Bit Dither Lighthouse & Bowing Puffins
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Demonstrates Motion SDK's crisp 1-pixel 8×8 Bayer ordered 1-bit dithering
 * (`oneBitDither({ matrix: 8, scale: 1 })`) reducing the night sky, rippling
 * sea, sweeping lighthouse beam, rocky jetty, and three puffins to strictly
 * two ink/paper colours.
 */
import { pathToFileURL } from "node:url";
import {
  defineScene,
  key,
  mesh,
  oneBitDither,
  track,
  type Node,
} from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// Pitch-black night sky backdrop (zero sRGB luminance so sky stays pure ink with crisp stars!)
nodes.skyBackdrop = {
  mesh: mesh({ box: { size: [48, 22, 0.3] } }, { material: "skyBlack" }),
  transform: { position: [0, 8.2, -16] },
};
// Tiny crisp 1-bit stars scattered in the upper night sky
const starCoords: Array<[number, number]> = [
  [-9.8, 6.2], [-8.4, 5.4], [-6.8, 6.6], [-4.9, 5.8], [-3.2, 6.4], [-1.5, 5.7],
  [0.2, 6.3], [1.9, 5.9], [3.6, 6.5], [5.4, 5.6], [7.2, 6.3], [8.8, 5.8],
  [-7.5, 4.4], [-2.1, 4.7], [2.8, 4.8], [6.2, 4.5], [9.4, 4.9], [-9.2, 3.8],
];
starCoords.forEach(([sx, sy], i) => {
  nodes[`star_${i}`] = {
    mesh: mesh({ sphere: { radius: 0.045, segments: 6 } }, { material: "starBright" }),
    transform: { position: [sx, sy, -14.8] },
  };
});

// Mid-grey dithered ocean with bright horizontal specular wave glints on the left!
nodes.ocean = {
  mesh: mesh({ box: { size: [48, 0.2, 26] } }, { material: "oceanMid" }),
  transform: { position: [0, -1.6, -4] },
};
for (let i = 0; i < 16; i++) {
  const z = -9.5 + i * 0.72;
  const x = -4.2 + ((i * 19) % 7) * 0.38 - 1.2;
  const w = 1.6 + (i % 4) * 0.9;
  nodes[`seaGlint_${i}`] = {
    mesh: mesh({ box: { size: [w, 0.04, 0.14] } }, { material: i % 3 === 0 ? "waterBright" : "waterLight" }),
    transform: { position: [x, -1.48, z] },
  };
}

// Distant dark rocky islet + classic striped black-and-white lighthouse on the left
nodes.islandA = {
  mesh: mesh({ sphere: { radius: 2.3, segments: 12 } }, { material: "rockDark" }),
  transform: { position: [-4.6, -1.9, -4.6], scale: [1.6, 0.58, 1.0] },
};
nodes.islandB = {
  mesh: mesh({ sphere: { radius: 1.5, segments: 10 } }, { material: "rockMid" }),
  transform: { position: [-6.0, -1.6, -4.3], scale: [1.3, 0.45, 0.9] },
};

nodes.lighthouse = { transform: { position: [-4.7, -1.0, -4.4] } };
// Alternating white/black bands tapering up to the lantern gallery
const bands: Array<[number, number, number, string]> = [
  [0.5, 0.74, 0.85, "lightWhite"],
  [1.3, 0.68, 0.72, "darkInk"],
  [2.05, 0.62, 0.76, "lightWhite"],
  [2.8, 0.57, 0.68, "darkInk"],
  [3.48, 0.53, 0.65, "lightWhite"],
];
bands.forEach(([y, r, h, mat], idx) => {
  nodes[`lhBand_${idx}`] = {
    parent: "lighthouse",
    mesh: mesh({ cylinder: { radius: r, height: h, segments: 16 } }, { material: mat }),
    transform: { position: [0, y, 0] },
  };
});
nodes.lhGallery = {
  parent: "lighthouse",
  mesh: mesh({ cylinder: { radius: 0.64, height: 0.16, segments: 16 } }, { material: "darkInk" }),
  transform: { position: [0, 3.88, 0] },
};
nodes.lhLantern = {
  parent: "lighthouse",
  mesh: mesh({ cylinder: { radius: 0.42, height: 0.56, segments: 16 } }, { material: "beamCore" }),
  transform: { position: [0, 4.24, 0] },
};
nodes.lhDome = {
  parent: "lighthouse",
  mesh: mesh({ cone: { radius: 0.54, height: 0.46, segments: 14 } }, { material: "darkInk" }),
  transform: { position: [0, 4.72, 0] },
};

// Wide luminous lighthouse beam fanning horizontally/slightly down across the mid-sky & puffins!
nodes.beamPivot = { parent: "lighthouse", transform: { position: [0, 4.24, 0] } };
nodes.beamOuter = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 2.6, height: 15.5, segments: 20 } }, { material: "beamOuter" }),
  transform: { position: [7.6, -1.65, 0.4], rotation: [0, 0, 81] },
};
nodes.beamInner = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 1.35, height: 14.5, segments: 18 } }, { material: "beamInner" }),
  transform: { position: [7.2, -1.35, 0.4], rotation: [0, 0, 82] },
};

// Rugged dark rocky foreground jetty / ledge with timber pilings underneath
nodes.ledgeBase = {
  mesh: mesh({ box: { size: [9.4, 0.62, 2.0] } }, { material: "rockMid" }),
  transform: { position: [1.0, -1.42, 0.45] },
};
// Organic rough stone boulders shaping the irregular top edge of the jetty
for (let r = 0; r < 11; r++) {
  nodes[`ledgeRock_${r}`] = {
    mesh: mesh({ sphere: { radius: 0.55 + (r % 3) * 0.14, segments: 10 } }, { material: r % 2 === 0 ? "ledgeLight" : "rockMid" }),
    transform: { position: [-3.1 + r * 0.82, -1.08 + (r % 2) * 0.06, 0.45 + ((r * 7) % 3 - 1) * 0.2], scale: [1.25, 0.55, 0.9] },
  };
}
// Dark timber jetty pilings plunging into the dithered sea
for (const [px, tag] of [
  [-2.1, "L"],
  [0.8, "C"],
  [3.6, "R"],
] as const) {
  nodes[`piling_${tag}`] = {
    mesh: mesh({ box: { size: [0.46, 2.4, 0.46] } }, { material: "darkInk" }),
    transform: { position: [px, -2.55, 0.95] },
  };
}

// Expressive sculpted puffins (dark back & head cap, soft shaded white belly, striped triangular beak, bright cheek!)
function addPuffin(id: string, x: number, z: number, facingLeft: boolean) {
  const dir = facingLeft ? -1 : 1;
  nodes[`${id}Pivot`] = { transform: { position: [x, -0.78, z] } };
  // Plump black back & upper plumage
  nodes[`${id}Back`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.64, segments: 18 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.12, 0.72, 0], scale: [0.95, 1.15, 0.82] },
  };
  // Softly shaded bright white belly
  nodes[`${id}Belly`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.58, segments: 18 } }, { material: "lightWhite" }),
    transform: { position: [dir * 0.08, 0.66, 0.14], scale: [0.85, 1.05, 0.78] },
  };
  // Tucked wing flipper
  nodes[`${id}Wing`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.48, segments: 14 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.24, 0.66, 0.26], rotation: [0, 0, dir * 18], scale: [0.68, 1.12, 0.44] },
  };
  // Rounded head with black crown & bright white cheek patch
  nodes[`${id}Head`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.48, segments: 18 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.02, 1.48, 0.04], scale: [1.04, 0.96, 0.92] },
  };
  nodes[`${id}Cheek`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.36, segments: 14 } }, { material: "faceWhite" }),
    transform: { position: [dir * 0.16, 1.44, 0.2], scale: [0.96, 0.92, 0.72] },
  };
  // Dark expressive eye with tiny white catchlight
  nodes[`${id}Eye`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.095, segments: 10 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.22, 1.54, 0.45] },
  };
  nodes[`${id}EyeSpec`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.032, segments: 8 } }, { material: "starBright" }),
    transform: { position: [dir * 0.25, 1.57, 0.53] },
  };
  // Iconic puffin striped triangular beak
  nodes[`${id}Beak`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.24, height: 0.56, segments: 12 } }, { material: "beakMid" }),
    transform: { position: [dir * 0.56, 1.4, 0.14], rotation: [0, 0, -dir * 94], scale: [0.75, 1.0, 1.1] },
  };
  nodes[`${id}BeakTip`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.16, height: 0.32, segments: 10 } }, { material: "lightWhite" }),
    transform: { position: [dir * 0.68, 1.38, 0.14], rotation: [0, 0, -dir * 94], scale: [0.75, 1.0, 1.05] },
  };
  // Tiny feet gripping the rocky ledge
  nodes[`${id}Foot`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ box: { size: [0.34, 0.1, 0.3] } }, { material: "rockMid" }),
    transform: { position: [dir * 0.05, 0.05, 0.08] },
  };
}

addPuffin("puffinA", -1.9, 0.55, true);
addPuffin("puffinB", 0.75, 0.5, true);
addPuffin("puffinC", 3.15, 0.45, true);

const scene = defineScene({
  camera: {
    position: [0.0, 1.0, 8.6],
    target: [-0.2, 0.5, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#000000" },
  },
  lighting: {
    rig: "studio_soft",
    rig_intensity: 0.18,
    lights: {
      key: {
        directional: {
          direction: [-0.72, -0.45, -0.52],
          color: "#ffffff",
          intensity: 2.3,
        },
      },
      rim: {
        directional: {
          direction: [0.65, -0.2, 0.55],
          color: "#c8d4e0",
          intensity: 0.65,
        },
      },
    },
  },
  materials: {
    skyBlack: { color: "#000000", unlit: true },
    starBright: { color: "#ffffff", unlit: true },
    oceanMid: { color: "#3d4650", roughness: 0.88 },
    waterLight: { color: "#8c96a0", unlit: true },
    waterBright: { color: "#dce2e8", unlit: true },
    rockDark: { color: "#1c2228", roughness: 0.96 },
    rockMid: { color: "#545e68", roughness: 0.95 },
    ledgeLight: { color: "#a8b2bc", roughness: 0.92 },
    darkInk: { color: "#0c1015", roughness: 0.9 },
    lightWhite: { color: "#d8dfe4", roughness: 0.86 },
    faceWhite: { color: "#eef2f4", roughness: 0.75 },
    beakMid: { color: "#98a4b0", roughness: 0.82 },
    beamCore: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 2.4, unlit: true },
    beamOuter: { color: "#68727c", unlit: true, opacity: 0.42 },
    beamInner: { color: "#b2bcc4", unlit: true, opacity: 0.42 },
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0,
    tone_mapping: "none",
    stylise: {
      ink: 0.6,
      ink_mode: "silhouette",
      ink_width: 1.5,
      ink_color: "#090f16",
      ink_depth_threshold: 0.08,
      ...oneBitDither({
        matrix: 8,
        scale: 1,
        ink: "#090f16",
        paper: "#eef1e8",
        bias: 0.0,
      }),
    },
  },
  timeline: {
    duration: 6,
    tracks: {
      beamYaw: track("beamPivot", "rotation", [
        key(0, [0, 8, 0]),
        key(1.5, [0, 2, 0], "ease_in_out_cubic"),
        key(3.0, [0, -10, 0], "ease_in_out_cubic"),
        key(4.5, [0, -45, 0], "ease_in_out_cubic"),
        key(6.0, [0, 8, 0], "ease_in_out_cubic"),
      ]),
      pA: track("puffinAPivot", "rotation", [
        key(0, [0, 0, 0]),
        key(3.2, [0, 0, 0]),
        key(4.3, [0, 0, 34], "ease_in_out_cubic"),
        key(5.4, [0, 0, 0], "ease_in_out_cubic"),
        key(6, [0, 0, 0]),
      ]),
      pB: track("puffinBPivot", "rotation", [
        key(0, [0, 0, 0]),
        key(1.5, [0, 0, 0]),
        key(2.9, [0, 0, 44], "ease_in_out_cubic"),
        key(4.2, [0, 0, 0], "ease_in_out_cubic"),
        key(6, [0, 0, 0]),
      ]),
      pC: track("puffinCPivot", "rotation", [
        key(0, [0, 0, 0]),
        key(1.9, [0, 0, 0]),
        key(3.1, [0, 0, 36], "ease_in_out_cubic"),
        key(4.4, [0, 0, 0], "ease_in_out_cubic"),
        key(6, [0, 0, 0]),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
