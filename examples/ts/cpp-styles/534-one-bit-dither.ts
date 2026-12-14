/**
 * 534 — One-Bit Dither Lighthouse & Bowing Puffins
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Feeds high-contrast 3D shading (GTAO + contact shadows + PCSS soft shadows +
 * `high_contrast_mono` tonal grade) into Motion SDK's 8×8 Bayer ordered 1-bit
 * dither (`oneBitDither({ matrix: 8, scale: 2 })`) so the starry night sky,
 * sparkling sea ripples, lighthouse beam, dark craggy harbour pier, and three
 * puffins render with rich, tactile two-colour stippling.
 */
import { pathToFileURL } from "node:url";
import {
  ambientOcclusion,
  colorGrade,
  defineScene,
  key,
  mesh,
  oneBitDither,
  softShadows,
  track,
  type Instance,
  type Node,
} from "@motion-sdk/scene";

const nodes: Record<string, Node> = {};

// Pitch-black night sky backdrop (zero sRGB luminance so sky stays pure black with crisp stars)
nodes.skyBackdrop = {
  mesh: mesh({ box: { size: [48, 22, 0.3] } }, { material: "skyBlack", cast_shadows: false, receive_shadows: false }),
  transform: { position: [0, 8.2, -16] },
};

// Instanced night sky stars (56 varied-size stars across the upper dome)
const starInstances: Instance[] = [];
for (let i = 0; i < 56; i++) {
  const sx = -10.5 + ((i * 37 + 11) % 100) / 100 * 21.0;
  const sy = 2.6 + ((i * 61 + 7) % 100) / 100 * 4.6;
  const s = 0.6 + (i % 3) * 0.45;
  starInstances.push({ position: [sx, sy, -14.8], scale: [s, s, s] });
}
nodes.stars = {
  mesh: mesh(
    { sphere: { radius: 0.038, segments: 6 } },
    { material: "starBright", cast_shadows: false, receive_shadows: false, instances: { list: starInstances } },
  ),
};

// Textured mid-tone rippling sea with dense bright moonlit specular wave streaks (raised horizon +15px!)
nodes.ocean = {
  mesh: mesh({ box: { size: [48, 0.2, 26] } }, { material: "oceanDark", cast_shadows: false }),
  transform: { position: [0, -1.32, -4] },
};
const waveBright: Instance[] = [];
const waveMid: Instance[] = [];
for (let i = 0; i < 84; i++) {
  const row = Math.floor(i / 7);
  const col = i % 7;
  const z = -9.6 + row * 0.82 + ((i * 13) % 5) * 0.09;
  const x = -8.2 + col * 2.5 + ((row * 17) % 7) * 0.28;
  const nearLighthouse = Math.max(0, 1.0 - Math.abs(x + 5.1) / 3.8);
  const w = 0.6 + ((i * 23) % 10) * 0.18 + nearLighthouse * 0.85;
  const target = nearLighthouse > 0.32 || i % 3 === 0 ? waveBright : waveMid;
  target.push({ position: [x, -1.2, z], scale: [w, 1.0, 0.8 + (i % 3) * 0.35] });
}
nodes.seaGlintsBright = {
  mesh: mesh({ box: { size: [1.0, 0.03, 0.11] } }, { material: "waterBright", cast_shadows: false, receive_shadows: false, instances: { list: waveBright } }),
};
nodes.seaGlintsMid = {
  mesh: mesh({ box: { size: [1.0, 0.03, 0.15] } }, { material: "waterLight", cast_shadows: false, receive_shadows: false, instances: { list: waveMid } }),
};

// Dark rocky islet beneath the lighthouse (shifted left ~22px to x=-5.25!)
const isletCrags: Instance[] = [
  { position: [-5.25, -1.32, -4.6], rotation: [8, 12, -6], scale: [2.8, 0.65, 1.6] },
  { position: [-6.75, -1.25, -4.3], rotation: [-6, 28, 10], scale: [1.9, 0.52, 1.3] },
  { position: [-3.95, -1.28, -4.5], rotation: [5, -18, -12], scale: [1.7, 0.48, 1.2] },
];
nodes.islet = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "rockDark", instances: { list: isletCrags } }),
};

// Classic tapered black-and-white lighthouse with windows, balcony railing & pitched roof!
nodes.lighthouse = { transform: { position: [-5.25, -0.88, -4.4] } };
const bands: Array<[number, number, number, string]> = [
  [0.5, 0.78, 0.84, "lightWhite"],
  [1.28, 0.68, 0.72, "darkInk"],
  [2.02, 0.59, 0.76, "lightWhite"],
  [2.76, 0.52, 0.68, "darkInk"],
  [3.44, 0.46, 0.64, "lightWhite"],
];
bands.forEach(([y, r, h, mat], idx) => {
  nodes[`lhBand_${idx}`] = {
    parent: "lighthouse",
    mesh: mesh({ cylinder: { radius: r, height: h, segments: 16 } }, { material: mat }),
    transform: { position: [0, y, 0] },
  };
});
// Lighthouse windows & projecting balcony gallery + railing
nodes.lhWin1 = {
  parent: "lighthouse",
  mesh: mesh({ box: { size: [0.18, 0.34, 0.14] } }, { material: "darkInk" }),
  transform: { position: [0.1, 2.02, 0.56] },
};
nodes.lhWin2 = {
  parent: "lighthouse",
  mesh: mesh({ box: { size: [0.16, 0.28, 0.14] } }, { material: "darkInk" }),
  transform: { position: [0.08, 3.44, 0.45] },
};
nodes.lhGallery = {
  parent: "lighthouse",
  mesh: mesh({ cylinder: { radius: 0.7, height: 0.14, segments: 16 } }, { material: "darkInk" }),
  transform: { position: [0, 3.82, 0] },
};
nodes.lhRail = {
  parent: "lighthouse",
  mesh: mesh({ torus: { radius: 0.66, tube: 0.045 } }, { material: "lightWhite" }),
  transform: { position: [0, 4.02, 0] },
};
nodes.lhLantern = {
  parent: "lighthouse",
  mesh: mesh({ cylinder: { radius: 0.42, height: 0.56, segments: 16 } }, { material: "beamCore" }),
  transform: { position: [0, 4.2, 0] },
};
nodes.lhDome = {
  parent: "lighthouse",
  mesh: mesh({ cone: { radius: 0.56, height: 0.64, segments: 14 } }, { material: "darkInk" }),
  transform: { position: [0, 4.76, 0] },
};

// Sweeping luminous lighthouse beam fanning smoothly across the dark sea & sky
nodes.beamPivot = { parent: "lighthouse", transform: { position: [0, 4.2, 0] } };
nodes.beamOuter = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 2.35, height: 15.8, segments: 20 } }, { material: "beamOuter", cast_shadows: false, receive_shadows: false }),
  transform: { position: [7.7, -1.45, 0.3], rotation: [0, 0, 82] },
};
nodes.beamInner = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 1.15, height: 14.8, segments: 18 } }, { material: "beamInner", cast_shadows: false, receive_shadows: false }),
  transform: { position: [7.3, -1.18, 0.3], rotation: [0, 0, 83] },
};

// Fractured rocky cliff platform (raised ~10px, rugged displaced edge!)
nodes.ledgeBase = {
  mesh: mesh({ box: { size: [9.8, 0.44, 1.95] } }, { material: "rockDark" }),
  transform: { position: [1.15, -1.06, 0.5] },
};
nodes.ledgeTop = {
  mesh: mesh({ box: { size: [9.4, 0.14, 1.75] } }, { material: "rockMid" }),
  transform: { position: [1.15, -0.8, 0.45] },
};
const pierStones: Instance[] = [];
for (let r = 0; r < 34; r++) {
  const rx = -3.6 + r * 0.3;
  const ry = -0.8 + ((r * 7) % 3 - 1) * 0.08;
  const rz = 0.25 + ((r * 11) % 5) * 0.18;
  pierStones.push({
    position: [rx, ry, rz],
    rotation: [(r * 23) % 40, (r * 37) % 90, (r * 17) % 24 - 12],
    scale: [0.38 + (r % 3) * 0.12, 0.18 + (r % 2) * 0.08, 0.36 + (r % 4) * 0.08],
  });
}
nodes.pierCrags = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "rockMid", instances: { list: pierStones } }),
};
// Dark vertical timber pilings & cross-beams plunging into the sea beneath the pier
const pilingInstances: Instance[] = [
  { position: [-2.8, -2.05, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [-1.1, -2.05, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [0.65, -2.05, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [2.4, -2.05, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [4.2, -2.05, 1.05], scale: [0.42, 2.2, 0.42] },
];
nodes.pilings = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkInk", instances: { list: pilingInstances } }),
};

// Sculpted puffins with tapered chests, thicker hooked segmented beaks, folded wings, pointed tails & visible legs/feet!
function addPuffin(id: string, x: number, z: number, facingLeft: boolean) {
  const dir = facingLeft ? -1 : 1;
  nodes[`${id}Pivot`] = { transform: { position: [x, -0.7, z] } };
  nodes[`${id}Back`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ capsule: { radius: 0.56, length: 0.72 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.14, 0.88, 0], rotation: [0, 0, -dir * 16], scale: [0.95, 1.0, 0.82] },
  };
  nodes[`${id}Tail`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.24, height: 0.65, segments: 8 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.62, 0.36, -0.02], rotation: [0, 0, dir * 68] },
  };
  nodes[`${id}Belly`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.54, segments: 18 } }, { material: "lightWhite" }),
    transform: { position: [dir * 0.12, 0.82, 0.14], scale: [0.82, 1.08, 0.76] },
  };
  nodes[`${id}Wing`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ capsule: { radius: 0.28, length: 0.68 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.24, 0.76, 0.34], rotation: [0, 0, dir * 24], scale: [0.8, 1.0, 0.46] },
  };
  nodes[`${id}Neck`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cylinder: { radius: 0.34, height: 0.38, segments: 12 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.04, 1.38, 0.04] },
  };
  nodes[`${id}Head`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.46, segments: 18 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.06, 1.66, 0.04], scale: [1.06, 0.94, 0.9] },
  };
  nodes[`${id}Cheek`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.38, segments: 14 } }, { material: "faceWhite" }),
    transform: { position: [dir * 0.18, 1.6, 0.22], scale: [0.98, 0.9, 0.68] },
  };
  nodes[`${id}Eye`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.11, segments: 10 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.24, 1.7, 0.46] },
  };
  nodes[`${id}EyeSpec`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.04, segments: 8 } }, { material: "starBright" }),
    transform: { position: [dir * 0.27, 1.73, 0.54] },
  };
  // Thick segmented hooked puffin beak (~34px long!)
  nodes[`${id}BeakBase`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.3, height: 0.68, segments: 10 } }, { material: "beakMid" }),
    transform: { position: [dir * 0.62, 1.56, 0.14], rotation: [0, 0, -dir * 96], scale: [0.85, 1.0, 1.15] },
  };
  nodes[`${id}BeakTip`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.2, height: 0.42, segments: 10 } }, { material: "faceWhite" }),
    transform: { position: [dir * 0.84, 1.52, 0.14], rotation: [0, 0, -dir * 108], scale: [0.82, 1.0, 1.05] },
  };
  // Visible legs & projecting webbed feet!
  for (const dz of [-0.12, 0.12]) {
    nodes[`${id}Leg_${dz}`] = {
      parent: `${id}Pivot`,
      mesh: mesh({ cylinder: { radius: 0.055, height: 0.32, segments: 6 } }, { material: "rockMid" }),
      transform: { position: [dir * 0.02, 0.18, dz] },
    };
    nodes[`${id}Foot_${dz}`] = {
      parent: `${id}Pivot`,
      mesh: mesh({ box: { size: [0.36, 0.08, 0.16] } }, { material: "faceWhite" }),
      transform: { position: [dir * 0.12, 0.04, dz] },
    };
  }
}

addPuffin("puffinA", -1.45, 0.42, true);
addPuffin("puffinB", 0.92, 0.36, true);
addPuffin("puffinC", 3.22, 0.34, true);

const scene = defineScene({
  camera: {
    position: [0.0, 0.95, 8.2],
    target: [-0.2, 0.55, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#000000" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.3, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#8c98a4", intensity: 0.38 } },
      key: {
        directional: {
          direction: [0.62, -0.42, -0.66],
          color: "#ffffff",
          intensity: 2.85,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [-0.6, -0.25, 0.62],
          color: "#dce4ec",
          intensity: 0.95,
        },
      },
    },
  },
  materials: {
    skyBlack: { color: "#000000", unlit: true },
    starBright: { color: "#ffffff", unlit: true },
    oceanDark: { color: "#6c7680", roughness: 0.92, surface: { pattern: "noise", bump: 0.88, scale: 3.6, contrast: 0.72 } },
    waterLight: { color: "#b6c0ca", unlit: true },
    waterBright: { color: "#ffffff", unlit: true },
    rockDark: { color: "#14181e", roughness: 0.96, surface: { pattern: "rock", bump: 0.9, scale: 4.5, contrast: 0.65 } },
    rockMid: { color: "#88929c", roughness: 0.94, surface: { pattern: "rock", bump: 0.95, scale: 5.0, contrast: 0.72 } },
    darkInk: { color: "#080b0f", roughness: 0.92 },
    lightWhite: { color: "#f0f4f8", roughness: 0.82 },
    faceWhite: { color: "#ffffff", roughness: 0.72 },
    beakMid: { color: "#c2ccd6", roughness: 0.8 },
    beamCore: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 2.6, unlit: true },
    beamOuter: { color: "#929ca6", unlit: true, opacity: 0.58 },
    beamInner: { color: "#d4dee8", unlit: true, opacity: 0.56 },
  },
  nodes,
  post: {
    bloom: 0.22,
    bloom_threshold: 1.4,
    vignette: 0,
    exposure: 0.26,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.92, radius: 1.0, bias: 0.03, power: 1.4, contactShadows: 0.65, contactLength: 0.65 }),
    grade: colorGrade({
      contrast: 1.15,
      saturation: 0.0,
      lut: "high_contrast_mono",
      lutStrength: 0.55,
    }),
    stylise: {
      ink: 0.78,
      ink_mode: "depth_normal",
      ink_width: 1.6,
      ink_color: "#070b10",
      ink_depth_threshold: 0.05,
      ink_normal_threshold: 0.42,
      ...oneBitDither({
        matrix: 8,
        scale: 1,
        ink: "#090d12",
        paper: "#f0f2ec",
        bias: 0.005,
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
