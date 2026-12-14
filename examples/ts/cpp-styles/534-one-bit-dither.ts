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

// Textured dark-to-mid rippling sea with dense bright moonlit specular wave streaks (strongest under lighthouse left!)
nodes.ocean = {
  mesh: mesh({ box: { size: [48, 0.2, 26] } }, { material: "oceanDark", cast_shadows: false }),
  transform: { position: [0, -1.65, -4] },
};
const waveBright: Instance[] = [];
const waveMid: Instance[] = [];
for (let i = 0; i < 72; i++) {
  const row = Math.floor(i / 6);
  const col = i % 6;
  const z = -9.6 + row * 0.92 + ((i * 13) % 5) * 0.09;
  const x = -7.8 + col * 2.8 + ((row * 17) % 7) * 0.28;
  const nearLighthouse = Math.max(0, 1.0 - Math.abs(x + 4.4) / 4.2);
  const w = 0.55 + ((i * 23) % 10) * 0.16 + nearLighthouse * 0.7;
  const target = (nearLighthouse > 0.35 || i % 4 === 0) ? waveBright : waveMid;
  target.push({ position: [x, -1.53, z], scale: [w, 1.0, 0.8 + (i % 3) * 0.35] });
}
nodes.seaGlintsBright = {
  mesh: mesh({ box: { size: [1.0, 0.03, 0.11] } }, { material: "waterBright", cast_shadows: false, receive_shadows: false, instances: { list: waveBright } }),
};
nodes.seaGlintsMid = {
  mesh: mesh({ box: { size: [1.0, 0.03, 0.15] } }, { material: "waterLight", cast_shadows: false, receive_shadows: false, instances: { list: waveMid } }),
};

// Dark rocky islet beneath the lighthouse (angular crags, not smooth blobs)
const isletCrags: Instance[] = [
  { position: [-4.6, -1.65, -4.6], rotation: [8, 12, -6], scale: [2.8, 0.65, 1.6] },
  { position: [-6.1, -1.58, -4.3], rotation: [-6, 28, 10], scale: [1.9, 0.52, 1.3] },
  { position: [-3.3, -1.62, -4.5], rotation: [5, -18, -12], scale: [1.7, 0.48, 1.2] },
];
nodes.islet = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "rockDark", instances: { list: isletCrags } }),
};

// Classic striped black-and-white lighthouse on the left
nodes.lighthouse = { transform: { position: [-4.65, -1.15, -4.4] } };
const bands: Array<[number, number, number, string]> = [
  [0.5, 0.72, 0.84, "lightWhite"],
  [1.28, 0.66, 0.72, "darkInk"],
  [2.02, 0.6, 0.76, "lightWhite"],
  [2.76, 0.55, 0.68, "darkInk"],
  [3.44, 0.51, 0.64, "lightWhite"],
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
  transform: { position: [0, 3.84, 0] },
};
nodes.lhLantern = {
  parent: "lighthouse",
  mesh: mesh({ cylinder: { radius: 0.42, height: 0.56, segments: 16 } }, { material: "beamCore" }),
  transform: { position: [0, 4.2, 0] },
};
nodes.lhDome = {
  parent: "lighthouse",
  mesh: mesh({ cone: { radius: 0.54, height: 0.46, segments: 14 } }, { material: "darkInk" }),
  transform: { position: [0, 4.68, 0] },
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

// Dark jagged harbour jetty pier with rough stone cap & dark timber pilings (NO white oval blobs!)
nodes.ledgeBase = {
  mesh: mesh({ box: { size: [9.6, 0.42, 1.95] } }, { material: "rockDark" }),
  transform: { position: [1.15, -1.32, 0.5] },
};
nodes.ledgeTop = {
  mesh: mesh({ box: { size: [9.4, 0.14, 1.75] } }, { material: "rockMid" }),
  transform: { position: [1.15, -1.04, 0.45] },
};
// Faceted dark granite slabs along the rough pier edge so 1-bit stippling reads as rugged stone
const pierStones: Instance[] = [];
for (let r = 0; r < 26; r++) {
  const rx = -3.4 + r * 0.36;
  const ry = -1.03 + ((r * 7) % 3 - 1) * 0.04;
  const rz = 0.25 + ((r * 11) % 5) * 0.16;
  pierStones.push({
    position: [rx, ry, rz],
    rotation: [(r * 23) % 40, (r * 37) % 90, (r * 17) % 24 - 12],
    scale: [0.34 + (r % 3) * 0.09, 0.12 + (r % 2) * 0.05, 0.32 + (r % 4) * 0.06],
  });
}
nodes.pierCrags = {
  mesh: mesh({ icosahedron: { radius: 1.0, detail: 0 } }, { material: "rockMid", instances: { list: pierStones } }),
};
// Dark vertical timber pilings & cross-beams plunging into the sea beneath the pier
const pilingInstances: Instance[] = [
  { position: [-2.8, -2.35, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [-1.1, -2.35, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [0.65, -2.35, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [2.4, -2.35, 1.05], scale: [0.42, 2.2, 0.42] },
  { position: [4.2, -2.35, 1.05], scale: [0.42, 2.2, 0.42] },
];
nodes.pilings = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkInk", instances: { list: pilingInstances } }),
};

// Expressive puffins standing cleanly on the dark rocky jetty
function addPuffin(id: string, x: number, z: number, facingLeft: boolean) {
  const dir = facingLeft ? -1 : 1;
  nodes[`${id}Pivot`] = { transform: { position: [x, -0.94, z] } };
  nodes[`${id}Back`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.64, segments: 18 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.12, 0.78, 0], scale: [0.96, 1.15, 0.82] },
  };
  nodes[`${id}Belly`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.58, segments: 18 } }, { material: "lightWhite" }),
    transform: { position: [dir * 0.1, 0.72, 0.16], scale: [0.85, 1.05, 0.78] },
  };
  nodes[`${id}Wing`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.48, segments: 14 } }, { material: "darkInk" }),
    transform: { position: [-dir * 0.24, 0.72, 0.28], rotation: [0, 0, dir * 18], scale: [0.68, 1.12, 0.44] },
  };
  nodes[`${id}Head`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.48, segments: 18 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.02, 1.54, 0.04], scale: [1.04, 0.96, 0.92] },
  };
  nodes[`${id}Cheek`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.37, segments: 14 } }, { material: "faceWhite" }),
    transform: { position: [dir * 0.17, 1.5, 0.2], scale: [0.96, 0.92, 0.72] },
  };
  nodes[`${id}Eye`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.1, segments: 10 } }, { material: "darkInk" }),
    transform: { position: [dir * 0.23, 1.6, 0.46] },
  };
  nodes[`${id}EyeSpec`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.036, segments: 8 } }, { material: "starBright" }),
    transform: { position: [dir * 0.26, 1.63, 0.54] },
  };
  nodes[`${id}Beak`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.25, height: 0.6, segments: 12 } }, { material: "beakMid" }),
    transform: { position: [dir * 0.58, 1.46, 0.14], rotation: [0, 0, -dir * 94], scale: [0.76, 1.0, 1.1] },
  };
  nodes[`${id}BeakTip`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ cone: { radius: 0.17, height: 0.34, segments: 10 } }, { material: "faceWhite" }),
    transform: { position: [dir * 0.7, 1.44, 0.14], rotation: [0, 0, -dir * 94], scale: [0.76, 1.0, 1.05] },
  };
  nodes[`${id}Foot`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ box: { size: [0.36, 0.1, 0.32] } }, { material: "rockMid" }),
    transform: { position: [dir * 0.06, 0.05, 0.08] },
  };
}

addPuffin("puffinA", -1.85, 0.42, true);
addPuffin("puffinB", 0.65, 0.36, true);
addPuffin("puffinC", 3.05, 0.34, true);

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
    oceanDark: { color: "#4e5862", roughness: 0.92, surface: { pattern: "noise", bump: 0.88, scale: 3.6, contrast: 0.72 } },
    waterLight: { color: "#a4aeb8", unlit: true },
    waterBright: { color: "#f4f8fc", unlit: true },
    rockDark: { color: "#14181e", roughness: 0.96, surface: { pattern: "rock", bump: 0.9, scale: 4.5, contrast: 0.65 } },
    rockMid: { color: "#7c8690", roughness: 0.94, surface: { pattern: "rock", bump: 0.95, scale: 5.0, contrast: 0.72 } },
    darkInk: { color: "#080b0f", roughness: 0.92 },
    lightWhite: { color: "#e4eaee", roughness: 0.82 },
    faceWhite: { color: "#fafcfe", roughness: 0.72 },
    beakMid: { color: "#b6c0ca", roughness: 0.8 },
    beamCore: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 2.4, unlit: true },
    beamOuter: { color: "#7e8892", unlit: true, opacity: 0.54 },
    beamInner: { color: "#c2ccd6", unlit: true, opacity: 0.52 },
  },
  nodes,
  post: {
    bloom: 0.22,
    bloom_threshold: 1.4,
    vignette: 0,
    exposure: 0.2,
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
        ink: "#070b10",
        paper: "#e8eae2",
        bias: -0.01,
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
