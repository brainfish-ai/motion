/**
 * 534 — One-Bit Bayer Dither Lighthouse & Puffins
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Demonstrates strictly 2-colour ordered 8×8 Bayer dithering (`oneBitDither`)
 * turning a moody moonlit lighthouse beam, rocky ocean shore, starry night sky,
 * and three puffins into crisp retro 1-bit pixel halftone.
 */
import { pathToFileURL } from "node:url";
import { defineScene, key, mesh, oneBitDither, track, type Node } from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// --- Night sky backdrop plane with scattered stars ---
nodes.skyBack = {
  mesh: mesh({ plane: { size: [60, 26] } }, { material: "skyDark" }),
  transform: { position: [0, 8.5, -20] },
};
for (let i = 0; i < 42; i++) {
  const sx = -18 + ((i * 73) % 360) * 0.1;
  const sy = 4.2 + ((i * 37) % 100) * 0.085;
  nodes[`star${i}`] = {
    mesh: mesh({ sphere: { radius: i % 5 === 0 ? 0.11 : 0.065 } }, { material: "starBright" }),
    transform: { position: [sx, sy, -19.2] },
  };
}

// --- Ocean & shimmering moonlight reflection strip ---
nodes.ocean = {
  mesh: mesh({ plane: { size: [60, 26] } }, { material: "ocean" }),
  transform: { position: [0, -0.95, -8], rotation: [-90, 0, 0] },
};
for (let i = 0; i < 9; i++) {
  const z = -12 + i * 1.3;
  nodes[`shimmer${i}`] = {
    mesh: mesh({ box: { size: [1.8 + (i % 3) * 0.7, 0.04, 0.26] } }, { material: "waterGleam" }),
    transform: { position: [-5.0 + Math.sin(i * 1.3) * 0.5, -0.9, z] },
  };
}

// --- Distant lighthouse rock & classic striped tower (left) ---
nodes.lhRock = {
  mesh: mesh({ cylinder: { radius: 2.3, height: 1.5, segments: 9 } }, { material: "rockMid" }),
  transform: { position: [-5.1, -0.1, -8.8] },
};
const stripeY = [0.7, 1.45, 2.2, 2.95, 3.7, 4.45];
stripeY.forEach((y, i) => {
  const r = 0.88 - i * 0.07;
  nodes[`lhBand${i}`] = {
    mesh: mesh({ cylinder: { radius: r, height: 0.76, segments: 16 } }, { material: i % 2 === 0 ? "lightWhite" : "darkInk" }),
    transform: { position: [-5.1, y, -8.8] },
  };
});
nodes.lhGallery = {
  mesh: mesh({ cylinder: { radius: 0.72, height: 0.22, segments: 16 } }, { material: "darkInk" }),
  transform: { position: [-5.1, 4.92, -8.8] },
};
nodes.lhLantern = {
  mesh: mesh({ cylinder: { radius: 0.44, height: 0.68, segments: 12 } }, { material: "beamCore" }),
  transform: { position: [-5.1, 5.34, -8.8] },
};
nodes.lhDome = {
  mesh: mesh({ cone: { radius: 0.56, height: 0.58, segments: 12 } }, { material: "darkInk" }),
  transform: { position: [-5.1, 5.95, -8.8] },
};
// Glowing halo around lantern
nodes.lhHalo = {
  mesh: mesh({ sphere: { radius: 0.95 } }, { material: "beamHalo" }),
  transform: { position: [-5.1, 5.35, -8.8] },
};

// --- Dramatic sweeping searchlight beam cone ---
nodes.beamPivot = { transform: { position: [-5.1, 5.34, -8.8] } };
nodes.beamCone = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 2.35, height: 22, segments: 16 } }, { material: "beamSheet" }),
  transform: { position: [10.8, -0.25, 0], rotation: [0, 0, 88] },
};
nodes.beamCore = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 1.05, height: 21, segments: 12 } }, { material: "beamCoreSoft" }),
  transform: { position: [10.3, -0.25, 0], rotation: [0, 0, 88] },
};

// --- Foreground rocky cliff ledge ---
nodes.ledgeTop = {
  mesh: mesh({ box: { size: [11.5, 0.52, 2.6] } }, { material: "ledgeLight" }),
  transform: { position: [1.7, -0.68, 0.3] },
};
nodes.ledgeCliff = {
  mesh: mesh({ box: { size: [11.0, 2.8, 2.3] } }, { material: "ledgeDark" }),
  transform: { position: [1.7, -2.32, 0.3] },
};
for (let i = 0; i < 6; i++) {
  nodes[`boulder${i}`] = {
    mesh: mesh({ sphere: { radius: 0.52 + (i % 3) * 0.18 } }, { material: "ledgeLight" }),
    transform: { position: [-3.1 + i * 1.9, -0.58, 0.7 - (i % 2) * 0.5], scale: [1.35, 0.45, 0.85] },
  };
}

// --- Three charming chunky puffins perched on the foreground ledge ---
function addPuffin(id: string, x: number, scale: number) {
  nodes[id] = { transform: { position: [x, -0.44, 0.45], scale: [scale, scale, scale] } };
  nodes[`${id}Pivot`] = { parent: id, transform: { position: [0, 0.35, 0] } };
  // Plump dark back + white belly
  nodes[`${id}Body`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.68 } }, { material: "darkInk" }),
    transform: { position: [0.08, 0.58, 0], scale: [1.02, 1.24, 0.88], rotation: [0, 0, -14] },
  };
  nodes[`${id}Belly`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.58 } }, { material: "lightWhite" }),
    transform: { position: [-0.22, 0.52, 0.18], scale: [0.85, 1.15, 0.82], rotation: [0, 0, -10] },
  };
  nodes[`${id}Wing`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.46 } }, { material: "rockDark" }),
    transform: { position: [0.38, 0.48, 0.24], scale: [1.15, 0.62, 0.5], rotation: [0, 0, -32] },
  };
  // Head + prominent pale cheek patch + button eye + triangular puffin beak
  nodes[`${id}Head`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.48 } }, { material: "darkInk" }),
    transform: { position: [-0.14, 1.38, 0.04] },
  };
  nodes[`${id}Cheek`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.36 } }, { material: "faceWhite" }),
    transform: { position: [-0.24, 1.34, 0.32], scale: [1.05, 0.95, 0.65] },
  };
  nodes[`${id}Eye`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.1 } }, { material: "darkInk" }),
    transform: { position: [-0.32, 1.44, 0.56] },
  };
  nodes[`${id}BeakA`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.28, height: 0.55, segments: 8 } }, { material: "beakMid" }),
    transform: { position: [-0.66, 1.34, 0.22], rotation: [0, 0, 95] },
  };
  nodes[`${id}BeakTip`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.18, height: 0.34, segments: 8 } }, { material: "faceWhite" }),
    transform: { position: [-0.88, 1.32, 0.22], rotation: [0, 0, 95] },
  };
  // Webbed feet
  nodes[`${id}FootL`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.42, 0.1, 0.24] } }, { material: "ledgeLight" }),
    transform: { position: [-0.1, 0.06, 0.18] },
  };
  nodes[`${id}FootR`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.42, 0.1, 0.24] } }, { material: "ledgeLight" }),
    transform: { position: [0.16, 0.06, -0.1] },
  };
}

addPuffin("puffinA", -1.45, 0.96);
addPuffin("puffinB", 1.15, 1.05);
addPuffin("puffinC", 3.65, 0.94);

const scene = defineScene({
  environment: { background: { solid: "#0b1116" } },
  camera: {
    position: [0.3, 1.35, 10.6],
    target: [-0.15, 0.78, -1.2],
    fov: 38,
  },
  lighting: {
    rig: "moonlight",
    rig_intensity: 0.35,
    lights: {
      moon: {
        directional: {
          direction: [-0.4, -0.55, -0.7],
          color: "#ffffff",
          intensity: 2.2,
          cast_shadows: false,
        },
      },
      rim: {
        directional: {
          direction: [0.7, -0.25, 0.4],
          color: "#d4dce6",
          intensity: 0.9,
        },
      },
    },
  },
  materials: {
    skyDark: { color: "#0b1015", unlit: true },
    starBright: { color: "#ffffff", unlit: true },
    ocean: { color: "#4a535c", roughness: 0.85 },
    waterGleam: { color: "#d6dce0", unlit: true },
    rockDark: { color: "#283038", roughness: 0.95 },
    rockMid: { color: "#5e6870", roughness: 0.95 },
    ledgeDark: { color: "#222930", roughness: 0.95 },
    ledgeLight: { color: "#c8cfd4", roughness: 0.92 },
    darkInk: { color: "#151a20", roughness: 0.9 },
    lightWhite: { color: "#eef2f0", roughness: 0.85 },
    faceWhite: { color: "#ffffff", roughness: 0.7, emissive: "#b8c0c4", emissive_intensity: 0.45 },
    beakMid: { color: "#9da8b2", roughness: 0.8 },
    beamCore: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 2.2, unlit: true },
    beamCoreSoft: { color: "#b6c0c8", unlit: true, opacity: 0.34 },
    beamSheet: { color: "#76828c", unlit: true, opacity: 0.2 },
    beamHalo: { color: "#9ba6b0", unlit: true, opacity: 0.16 },
  },
  nodes,
  post: {
    bloom: 0,
    vignette: 0,
    tone_mapping: "none",
    stylise: {
      ink: 0.55,
      ink_mode: "silhouette",
      ink_width: 1.8,
      ink_color: "#0b1116",
      ink_depth_threshold: 0.08,
      ...oneBitDither({
        matrix: 8,
        scale: 2,
        ink: "#0b1116",
        paper: "#eef0ea",
        bias: 0.01,
      }),
    },
  },
  timeline: {
    duration: 6,
    tracks: {
      // Lighthouse beam sweeps steadily across sky
      beamYaw: track("beamPivot", "rotation", [
        key(0, [0, 12, 0]),
        key(1.5, [0, 0, 0], "ease_in_out_cubic"),
        key(3.0, [0, -18, 0], "ease_in_out_cubic"),
        key(4.5, [0, -68, 0], "ease_in_out_cubic"),
        key(6.0, [0, 12, 0], "ease_in_out_cubic"),
      ]),
      // Puffins react with quirky sequential bows as the beam passes
      pA: track("puffinAPivot", "rotation", [
        key(0, [0, 0, 0]),
        key(3.1, [0, 0, 0]),
        key(4.3, [0, 0, 38], "ease_in_out_cubic"),
        key(5.4, [0, 0, 0], "ease_in_out_cubic"),
        key(6, [0, 0, 0]),
      ]),
      pB: track("puffinBPivot", "rotation", [
        key(0, [0, 0, 0]),
        key(1.6, [0, 0, 0]),
        key(2.9, [0, 0, 42], "ease_in_out_cubic"),
        key(4.1, [0, 0, 0], "ease_in_out_cubic"),
        key(6, [0, 0, 0]),
      ]),
      pC: track("puffinCPivot", "rotation", [
        key(0, [0, 0, 0]),
        key(1.9, [0, 0, 0]),
        key(3.1, [0, 0, 34], "ease_in_out_cubic"),
        key(4.3, [0, 0, 0], "ease_in_out_cubic"),
        key(6, [0, 0, 0]),
      ]),
    },
  },
});

export default scene;

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  console.log(JSON.stringify(scene));
}
