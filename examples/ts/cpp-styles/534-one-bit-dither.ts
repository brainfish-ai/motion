/**
 * 534 — One-Bit Dither Lighthouse & Bowing Puffins
 *
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed.
 * Source: https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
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

const MODEL = "/showcase/cpp-styles/534.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

const nodes: Record<string, Node> = {};

// Pitch-black night sky backdrop + 58 crisp stars
nodes.skyBackdrop = {
  mesh: mesh({ box: { size: [48, 22, 0.3] } }, { material: "skyBlack", cast_shadows: false, receive_shadows: false }),
  transform: { position: [0, 8.2, -16] },
};
const starInstances: Instance[] = [];
for (let i = 0; i < 58; i++) {
  const sx = -10.5 + ((i * 37 + 11) % 100) / 100 * 21.0;
  const sy = 2.6 + ((i * 61 + 7) % 100) / 100 * 4.6;
  const s = 0.6 + (i % 3) * 0.45;
  starInstances.push({ position: [sx, sy, -14.8], scale: [s, s, s] });
}
nodes.stars = {
  mesh: mesh(
    { sphere: { radius: 0.04, segments: 6 } },
    { material: "starBright", cast_shadows: false, receive_shadows: false, instances: { list: starInstances } },
  ),
};

// Higher distant horizon + dense fragmented moonlit sea ripples & vertical lighthouse water reflection!
nodes.ocean = {
  mesh: mesh({ box: { size: [48, 0.2, 28] } }, { material: "oceanDark", cast_shadows: false }),
  transform: { position: [0, -1.16, -4.5] },
};
const waveBright: Instance[] = [];
const waveMid: Instance[] = [];
for (let i = 0; i < 126; i++) {
  const row = Math.floor(i / 9);
  const col = i % 9;
  const z = -11.5 + row * 0.85 + ((i * 13) % 5) * 0.08;
  const x = -8.6 + col * 2.1 + ((row * 17) % 7) * 0.24;
  const nearLh = Math.max(0, 1.0 - Math.abs(x + 5.1) / 2.2);
  const w = 0.55 + ((i * 23) % 9) * 0.16 + nearLh * 0.9;
  const target = nearLh > 0.35 || i % 3 === 0 ? waveBright : waveMid;
  target.push({ position: [x, -1.03, z], scale: [w, 1.0, 0.7 + (i % 3) * 0.3] });
}
nodes.seaGlintsBright = {
  mesh: mesh({ box: { size: [1.0, 0.03, 0.12] } }, { material: "waterBright", cast_shadows: false, receive_shadows: false, instances: { list: waveBright } }),
};
nodes.seaGlintsMid = {
  mesh: mesh({ box: { size: [1.0, 0.03, 0.16] } }, { material: "waterLight", cast_shadows: false, receive_shadows: false, instances: { list: waveMid } }),
};

// Fractured basalt rocky islet & tapered lighthouse with pitched roof & projecting gallery (534.glb!)
nodes.islet = {
  mesh: mesh(part("basalt_crag"), { material: "rockMid" }),
  transform: { position: [-5.15, -1.3, -4.6], scale: [1.35, 0.72, 1.05] },
};
nodes.lighthouse = { transform: { position: [-5.15, -1.16, -4.4] } };
nodes.lhTower = {
  parent: "lighthouse",
  mesh: mesh(part("lighthouse_tower"), { material: "lightWhite" }),
  transform: { position: [0, 0, 0], scale: [0.84, 0.96, 0.84] },
};
// Dark horizontal painted stripe bands hugging the tapered tower
for (const [y, r, h] of [
  [1.15, 0.62, 0.68],
  [2.58, 0.5, 0.64],
  [3.92, 0.64, 0.16],
] as const) {
  nodes[`lhStripe_${y}`] = {
    parent: "lighthouse",
    mesh: mesh({ cylinder: { radius: r, height: h, segments: 16 } }, { material: "darkInk" }),
    transform: { position: [0, y, 0] },
  };
}
nodes.lhLantern = {
  parent: "lighthouse",
  mesh: mesh({ cylinder: { radius: 0.38, height: 0.52, segments: 16 } }, { material: "beamCore" }),
  transform: { position: [0, 4.08, 0] },
};

// Sweeping lighthouse beam (sweeps cleanly OUT of right-hand sky by 4.5s so rear birds stay crisp!)
nodes.beamPivot = { parent: "lighthouse", transform: { position: [0, 4.08, 0] } };
nodes.beamOuter = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 2.0, height: 15.0, segments: 20 } }, { material: "beamOuter", cast_shadows: false, receive_shadows: false }),
  transform: { position: [7.4, -1.2, 0.25], rotation: [0, 0, 83] },
};
nodes.beamInner = {
  parent: "beamPivot",
  mesh: mesh({ cone: { radius: 0.95, height: 14.0, segments: 18 } }, { material: "beamInner", cast_shadows: false, receive_shadows: false }),
  transform: { position: [6.9, -1.0, 0.25], rotation: [0, 0, 84] },
};

// Continuous jagged cliff rim with dark undercut face (replaces pale giant boulders!)
const cliffInsts: Instance[] = [
  { position: [-2.4, -2.08, 0.5], rotation: [0, 12, 0], scale: [1.55, 0.92, 0.88] },
  { position: [0.35, -2.04, 0.45], rotation: [0, 68, 0], scale: [1.65, 0.96, 0.92] },
  { position: [3.15, -2.08, 0.48], rotation: [0, 134, 0], scale: [1.58, 0.92, 0.9] },
];
nodes.cliffLedge = {
  mesh: mesh(part("basalt_crag"), { material: "rockDark", instances: { list: cliffInsts } }),
};

// --- Plump Rounded Atlantic Puffins (wider torso, larger bright face mask & continuous breast, deep hip-pivot bow!) ---
function addPuffin(id: string, x: number, z: number) {
  nodes[`${id}Base`] = { transform: { position: [x, -1.06, z] } };
  for (const dz of [-0.1, 0.1]) {
    nodes[`${id}Leg_${dz}`] = {
      parent: `${id}Base`,
      mesh: mesh({ cylinder: { radius: 0.052, height: 0.26, segments: 6 } }, { material: "rockMid" }),
      transform: { position: [0.0, 0.14, dz] },
    };
    nodes[`${id}Foot_${dz}`] = {
      parent: `${id}Base`,
      mesh: mesh({ box: { size: [0.34, 0.075, 0.15] } }, { material: "faceWhite" }),
      transform: { position: [-0.08, 0.03, dz] },
    };
  }
  // Pivot near feet/hips for authentic 36° forward body bow!
  nodes[`${id}Pivot`] = { parent: `${id}Base`, transform: { position: [0, 0.24, 0] } };
  nodes[`${id}Body`] = {
    parent: `${id}Pivot`,
    mesh: mesh(part("puffin_body"), { material: "darkInk" }),
    transform: { position: [0.04, 0.02, 0], rotation: [0, -90, 0], scale: [1.56, 1.48, 1.56] },
  };
  // Continuous luminous white breast from throat to feet
  nodes[`${id}Belly`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.48, segments: 18 } }, { material: "faceWhite" }),
    transform: { position: [-0.22, 0.56, 0.16], scale: [0.92, 1.18, 0.88] },
  };
  nodes[`${id}Wing`] = {
    parent: `${id}Pivot`,
    mesh: mesh(part("puffin_wing"), { material: "darkInk" }),
    transform: { position: [0.28, 0.52, 0.4], rotation: [0, 0, -14], scale: [1.4, 1.38, 1.3] },
  };
  nodes[`${id}Cheek`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.44, segments: 14 } }, { material: "faceWhite" }),
    transform: { position: [-0.22, 1.24, 0.2], scale: [1.08, 0.98, 0.78] },
  };
  nodes[`${id}Eye`] = {
    parent: `${id}Pivot`,
    mesh: mesh({ sphere: { radius: 0.11, segments: 10 } }, { material: "darkInk" }),
    transform: { position: [-0.26, 1.32, 0.48] },
  };
  nodes[`${id}Beak`] = {
    parent: `${id}Pivot`,
    mesh: mesh(part("puffin_beak"), { material: "beakMid" }),
    transform: { position: [-0.58, 1.22, 0.1], rotation: [0, -90, 0], scale: [1.95, 1.88, 1.75] },
  };
}

// Tightened horizontal spread matching LEFT (x=176 / 296 / 424 px)!
addPuffin("puffinA", -1.18, 0.42);
addPuffin("puffinB", 0.86, 0.36);
addPuffin("puffinC", 2.86, 0.34);

const scene = defineScene({
  camera: {
    position: [0.0, 0.88, 8.2],
    target: [-0.18, 0.52, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#000000" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.3, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#88929e", intensity: 0.36 } },
      key: {
        directional: {
          direction: [0.62, -0.42, -0.66],
          color: "#ffffff",
          intensity: 2.75,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [-0.6, -0.25, 0.62],
          color: "#d4dce4",
          intensity: 0.9,
        },
      },
    },
  },
  materials: {
    skyBlack: { color: "#000000", unlit: true },
    starBright: { color: "#ffffff", unlit: true },
    oceanDark: { color: "#68727c", roughness: 0.92, surface: { pattern: "noise", bump: 0.88, scale: 3.6, contrast: 0.72 } },
    waterLight: { color: "#b6c0ca", unlit: true },
    waterBright: { color: "#ffffff", unlit: true },
    rockMid: { color: "#828c96", roughness: 0.94, surface: { pattern: "rock", bump: 0.96, scale: 4.5, contrast: 0.74 } },
    rockDark: { color: "#4e5862", roughness: 0.96, surface: { pattern: "rock", bump: 0.98, scale: 5.5, contrast: 0.86 } },
    darkInk: { color: "#070b10", roughness: 0.92 },
    lightWhite: { color: "#e8eef2", roughness: 0.82 },
    faceWhite: { color: "#ffffff", roughness: 0.72 },
    beakMid: { color: "#ccd4dc", roughness: 0.78 },
    beamCore: { color: "#ffffff", emissive: "#ffffff", emissive_intensity: 2.5, unlit: true },
    beamOuter: { color: "#8c96a0", unlit: true, opacity: 0.5 },
    beamInner: { color: "#d0dae4", unlit: true, opacity: 0.52 },
  },
  nodes,
  post: {
    bloom: 0.2,
    bloom_threshold: 1.4,
    vignette: 0,
    exposure: 0.28,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.92, radius: 1.0, bias: 0.03, power: 1.4, contactShadows: 0.65, contactLength: 0.65 }),
    grade: colorGrade({
      contrast: 1.14,
      saturation: 0.0,
      lut: "high_contrast_mono",
      lutStrength: 0.52,
    }),
    stylise: {
      ink: 0.76,
      ink_mode: "depth_normal",
      ink_width: 1.5,
      ink_color: "#080f16",
      ink_depth_threshold: 0.05,
      ink_normal_threshold: 0.42,
      // Fine 1px ordered Bayer 8x8 dither (no 8px lattice artifacts!) + warm ivory (#E5E3D3) on deep blue-black (#080F16)!
      ...oneBitDither({
        matrix: 8,
        scale: 1,
        ink: "#080f16",
        paper: "#e5e3d3",
        bias: 0.005,
      }),
    },
  },
  timeline: {
    duration: 6,
    tracks: {
      // Sweeps cleanly OUT of upper-right sky by 4.5s so rear birds preserve full contrast!
      beamYaw: track("beamPivot", "rotation", [
        key(0, [0, 8, 0]),
        key(1.5, [0, 2, 0], "ease_in_out_cubic"),
        key(3.0, [0, -14, 0], "ease_in_out_cubic"),
        key(4.5, [0, -88, 0], "ease_in_out_cubic"),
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
        key(2.9, [0, 0, 38], "ease_in_out_cubic"),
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
