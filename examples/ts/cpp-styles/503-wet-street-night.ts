import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  track,
  wetStreet,
  type Instance,
  type Node,
} from "@motion-sdk/scene";

/**
 * 503 — Wet Street Night (Rain-Soaked Neon Tram Avenue)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Combines `wetStreet()` planar reflections & rain ripples with moody cold
 * midnight-teal `atmosphericFog()` + headlight scatter shafts, `teal_noir`
 * 3D LUT + cool split-tone grading, `ambientOcclusion()` facade crevices,
 * weathered dark-wet broken crosswalk paint, and GPU-instanced slanted rain.
 */

const nodes: Record<string, Node> = {};

// Wet reflective midnight asphalt road (planar reflections + puddles + ripples)
nodes.wetRoad = {
  mesh: mesh({ plane: { size: [18, 64] } }, { material: "wetAsphalt", cast_shadows: false }),
  transform: { position: [0, 0, -16], rotation: [-90, 0, 0] },
};
// Steel tram rails embedded along the street
for (const rx of [-1.08, 1.08]) {
  nodes[`rail_${rx > 0 ? "R" : "L"}`] = {
    mesh: mesh({ box: { size: [0.07, 0.022, 58] } }, { material: "steel", cast_shadows: false }),
    transform: { position: [rx, 0.014, -18] },
  };
}
// Weathered broken dark-wet crosswalk dashes (fragmented by dark puddles — NO bright solid white slabs!)
const crosswalkDashes: Instance[] = [];
for (let c = 0; c < 6; c++) {
  const cx = -4.5 + c * 1.8;
  // Break each zebra stripe into thin rain-worn painted bars with puddle gaps
  for (let s = 0; s < 4; s++) {
    const sx = cx - 0.34 + s * 0.22;
    const len = 0.72 + ((c * 7 + s * 3) % 3) * 0.22;
    const zOff = ((c + s) % 2 === 0 ? -0.26 : 0.28);
    crosswalkDashes.push({
      position: [sx, 0.004, -1.6 + zOff],
      scale: [0.14, 0.006, len],
    });
  }
}
nodes.crosswalkWorn = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "crosswalkWet", cast_shadows: false, instances: { list: crosswalkDashes } }),
};

// Wet granite curbs & dark rain-slicked sidewalks
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  nodes[`curb_${tag}`] = {
    mesh: mesh({ box: { size: [0.35, 0.22, 60] } }, { material: "darkStone" }),
    transform: { position: [side * 5.85, 0.11, -18] },
  };
  nodes[`sidewalk_${tag}`] = {
    mesh: mesh({ box: { size: [3.2, 0.22, 60] } }, { material: "darkStone" }),
    transform: { position: [side * 7.6, 0.11, -18] },
  };
}

// Multi-storey cool teal-slate urban facades with instanced mullions, café bulbs, and muted windows
const mullInst: Instance[] = [];
const bulbInst: Instance[] = [];
const aptWarmInst: Instance[] = [];
const aptCoolInst: Instance[] = [];

for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  const bx = side * 8.4;
  nodes[`bldgMain_${tag}`] = {
    mesh: mesh({ box: { size: [3.2, 18.0, 56] } }, { material: "darkBuilding" }),
    transform: { position: [bx + side * 1.2, 9.0, -20] },
  };
  nodes[`fascia_${tag}`] = {
    mesh: mesh({ box: { size: [0.55, 0.65, 48] } }, { material: "darkIron" }),
    transform: { position: [bx - side * 0.45, 3.65, -18] },
  };
  nodes[`fasciaTrim_${tag}`] = {
    mesh: mesh({ box: { size: [0.58, 0.055, 48] } }, { material: "trimMuted" }),
    transform: { position: [bx - side * 0.45, 3.96, -18] },
  };
  for (let b = 0; b < 8; b++) {
    const wz = -2.2 - b * 4.6;
    nodes[`shopGlass_${tag}_${b}`] = {
      mesh: mesh({ box: { size: [0.16, 2.55, 3.6] } }, { material: b % 2 === 1 ? "shopWarmDim" : "shopWarm" }),
      transform: { position: [bx - side * 0.35, 1.55, wz] },
    };
    for (let m = 0; m < 4; m++) {
      mullInst.push({ position: [bx - side * 0.36, 1.55, wz - 1.5 + m * 1.0], scale: [0.22, 2.65, 0.14] });
    }
    nodes[`awning_${tag}_${b}`] = {
      mesh: mesh({ box: { size: [1.35, 0.14, 3.8] } }, { material: b % 2 === 0 ? "awningRed" : "darkIron" }),
      transform: { position: [bx - side * 0.95, 3.12, wz], rotation: [0, 0, side * 18] },
    };
    for (let lb = 0; lb < 4; lb++) {
      bulbInst.push({ position: [bx - side * 1.45, 2.92, wz - 1.35 + lb * 0.9] });
    }
  }
  for (let floor = 0; floor < 3; floor++) {
    for (let w = 0; w < 9; w++) {
      const wz = -2.0 - w * 4.2;
      const hash = (floor * 7 + w * 3 + (side > 0 ? 1 : 0)) % 5;
      if (hash === 0 || hash === 3) continue;
      const inst = { position: [bx - side * 0.35, 5.6 + floor * 2.55, wz] as [number, number, number], scale: [0.16, 1.35, 1.05] as [number, number, number] };
      if (hash === 2) aptCoolInst.push(inst);
      else aptWarmInst.push(inst);
    }
  }
  for (let lp = 0; lp < 4; lp++) {
    const lz = -4.0 - lp * 9.5;
    nodes[`lampPole_${tag}_${lp}`] = {
      mesh: mesh({ cylinder: { radius: 0.09, height: 7.4, segments: 8 } }, { material: "darkIron" }),
      transform: { position: [side * 5.65, 3.7, lz] },
    };
    nodes[`lampArm_${tag}_${lp}`] = {
      mesh: mesh({ box: { size: [1.4, 0.09, 0.09] } }, { material: "darkIron" }),
      transform: { position: [side * 5.05, 7.25, lz] },
    };
    nodes[`lampHead_${tag}_${lp}`] = {
      mesh: mesh({ sphere: { radius: 0.24, segments: 10 } }, { material: "streetLamp" }),
      transform: { position: [side * 4.45, 7.15, lz] },
    };
  }
}

nodes.shopMullions = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: mullInst } }) };
nodes.cafeBulbs = { mesh: mesh({ sphere: { radius: 0.085, segments: 8 } }, { material: "warmBulb", instances: { list: bulbInst } }) };
nodes.aptWarmWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptWarm", instances: { list: aptWarmInst } }) };
nodes.aptCoolWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptCool", instances: { list: aptCoolInst } }) };

// Distant moody skyscraper silhouette veiled in cool blue-teal mist
nodes.farTower = {
  mesh: mesh({ box: { size: [18, 22, 4] } }, { material: "darkBuilding" }),
  transform: { position: [0, 11, -44] },
};
const farWins: Instance[] = [];
for (let r = 0; r < 6; r++) {
  for (let c = 0; c < 8; c++) {
    if ((r * 5 + c * 3) % 3 !== 0) continue;
    farWins.push({ position: [-5.6 + c * 1.6, 5.5 + r * 2.1, -41.8], scale: [0.6, 0.8, 0.2] });
  }
}
nodes.farTowerWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptCool", instances: { list: farWins } }) };

// Overhead tram catenary cables
for (let cw = 0; cw < 4; cw++) {
  nodes[`crossWire_${cw}`] = {
    mesh: mesh({ box: { size: [14, 0.04, 0.04] } }, { material: "darkIron" }),
    transform: { position: [0, 6.45, -5.5 - cw * 7.5] },
  };
}
for (const wx of [-0.55, 0.55]) {
  nodes[`catWire_${wx > 0 ? "R" : "L"}`] = {
    mesh: mesh({ box: { size: [0.035, 0.035, 48] } }, { material: "darkIron" }),
    transform: { position: [wx, 6.15, -18] },
  };
}

// Crisp vertical glowing neon signs
function addVerticalNeonSign(id: string, x: number, y: number, z: number, w: number, h: number, letters: string, mat: string) {
  nodes[`${id}_back`] = { mesh: mesh({ box: { size: [w * 0.9, h * 0.96, 0.14] } }, { material: "darkIron" }), transform: { position: [x, y, z - 0.1] } };
  nodes[`${id}_L`] = { mesh: mesh({ box: { size: [0.07, h, 0.07] } }, { material: mat }), transform: { position: [x - w / 2, y, z] } };
  nodes[`${id}_R`] = { mesh: mesh({ box: { size: [0.07, h, 0.07] } }, { material: mat }), transform: { position: [x + w / 2, y, z] } };
  nodes[`${id}_T`] = { mesh: mesh({ box: { size: [w, 0.07, 0.07] } }, { material: mat }), transform: { position: [x, y + h / 2, z] } };
  nodes[`${id}_B`] = { mesh: mesh({ box: { size: [w, 0.07, 0.07] } }, { material: mat }), transform: { position: [x, y - h / 2, z] } };
  const step = (h * 0.78) / Math.max(letters.length, 1);
  for (let i = 0; i < letters.length; i++) {
    nodes[`${id}_ch_${i}`] = {
      text: { content: letters[i], size: step * 0.8, depth: 0.05, material: mat, align: "center" },
      transform: { position: [x, y + h * 0.34 - i * step, z + 0.05] },
    };
  }
}

addVerticalNeonSign("neonHotel", 4.65, 5.15, -7.8, 1.05, 3.6, "HOTEL", "neonCyan");
addVerticalNeonSign("neonBar", 4.55, 4.45, -12.6, 0.86, 2.35, "BAR", "neonRed");
addVerticalNeonSign("neonInn", 4.45, 3.65, -20.5, 0.72, 2.0, "INN", "neonCyan");
addVerticalNeonSign("neonCafe", -4.75, 4.95, -10.8, 0.92, 3.05, "CAFE", "neonAmber");
addVerticalNeonSign("neonOpen", -4.55, 4.25, -15.5, 0.78, 2.35, "OPEN", "neonCyan");
addVerticalNeonSign("neonTea", -4.45, 3.45, -22.0, 0.68, 1.9, "TEA", "neonRed");

nodes.signCafe72 = {
  text: { content: "CAFE 72", size: 0.44, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [-6.6, 3.62, -6.2], rotation: [0, 82, 0] },
};
nodes.signLobby = {
  text: { content: "LOBBY", size: 0.48, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [6.6, 3.62, -6.8], rotation: [0, -82, 0] },
};
nodes.trafficPost = {
  mesh: mesh({ box: { size: [0.34, 0.95, 0.28] } }, { material: "darkIron" }),
  transform: { position: [3.95, 4.75, -11.4] },
};
nodes.trafficRed = {
  mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "neonRed" }),
  transform: { position: [3.95, 4.95, -11.24] },
};

// Vintage Streetcar Tram ("7 CENTRAL") muted down so it sits naturally in the teal mist
nodes.tram = { transform: { position: [-0.95, 0, -13.5], rotation: [0, 12, 0] } };
nodes.tramBogie = { parent: "tram", mesh: mesh({ box: { size: [2.0, 0.52, 7.6] } }, { material: "darkIron" }), transform: { position: [0, 0.3, 0] } };
nodes.tramLower = { parent: "tram", mesh: mesh({ box: { size: [2.36, 1.28, 8.6] } }, { material: "tramRed" }), transform: { position: [0, 1.08, 0] } };
nodes.tramBelt = { parent: "tram", mesh: mesh({ box: { size: [2.42, 0.12, 8.66] } }, { material: "tramGold" }), transform: { position: [0, 1.72, 0] } };
nodes.tramUpperFrame = { parent: "tram", mesh: mesh({ box: { size: [2.32, 1.38, 8.5] } }, { material: "tramCream" }), transform: { position: [0, 2.42, 0] } };
nodes.tramFrontGlass = { parent: "tram", mesh: mesh({ box: { size: [1.96, 0.98, 0.14] } }, { material: "tramWindow" }), transform: { position: [0, 2.42, 4.24] } };
for (const mx of [-0.65, 0.0, 0.65]) {
  nodes[`tramFrontMull_${mx}`] = { parent: "tram", mesh: mesh({ box: { size: [0.09, 1.04, 0.18] } }, { material: "tramCream" }), transform: { position: [mx, 2.42, 4.25] } };
}
for (let sw = 0; sw < 6; sw++) {
  nodes[`tramSideWin_${sw}`] = { parent: "tram", mesh: mesh({ box: { size: [2.38, 0.96, 0.98] } }, { material: "tramWindow" }), transform: { position: [0, 2.42, -3.1 + sw * 1.24] } };
}
nodes.tramRoof = { parent: "tram", mesh: mesh({ box: { size: [2.22, 0.34, 8.3] } }, { material: "darkIron" }), transform: { position: [0, 3.24, 0] } };
nodes.tramSignBox = { parent: "tram", mesh: mesh({ box: { size: [1.56, 0.38, 0.28] } }, { material: "darkIron" }), transform: { position: [0, 3.16, 4.24] } };
nodes.tramDestText = { parent: "tram", text: { content: "7 CENTRAL", size: 0.22, depth: 0.03, material: "neonAmber", align: "center" }, transform: { position: [0, 3.12, 4.4] } };
nodes.pantoL = { parent: "tram", mesh: mesh({ box: { size: [0.06, 1.6, 0.06] } }, { material: "darkIron" }), transform: { position: [-0.45, 4.1, 1.6], rotation: [24, 0, 12] } };
nodes.pantoR = { parent: "tram", mesh: mesh({ box: { size: [0.06, 1.6, 0.06] } }, { material: "darkIron" }), transform: { position: [0.45, 4.1, 1.6], rotation: [24, 0, -12] } };
nodes.pantoTop = { parent: "tram", mesh: mesh({ box: { size: [1.5, 0.06, 0.08] } }, { material: "darkIron" }), transform: { position: [0, 5.15, 1.3] } };
nodes.tramBumper = { parent: "tram", mesh: mesh({ box: { size: [2.24, 0.16, 0.22] } }, { material: "darkIron" }), transform: { position: [0, 0.56, 4.38] } };
nodes.tramHeadlight = { parent: "tram", mesh: mesh({ sphere: { radius: 0.24, segments: 12 } }, { material: "tramHeadlight" }), transform: { position: [0, 1.15, 4.32] } };
nodes.tramLampL = { parent: "tram", mesh: mesh({ sphere: { radius: 0.1, segments: 10 } }, { material: "warmBulb" }), transform: { position: [-0.82, 0.98, 4.32] } };
nodes.tramLampR = { parent: "tram", mesh: mesh({ sphere: { radius: 0.1, segments: 10 } }, { material: "warmBulb" }), transform: { position: [0.82, 0.98, 4.32] } };

// GPU-instanced falling rain streaks (240 fine streaks across 3 animated layers, only 3 draw calls!)
for (let layer = 0; layer < 3; layer++) {
  const drops: Instance[] = [];
  for (let r = 0; r < 80; r++) {
    const idx = layer * 80 + r;
    const rx = ((idx * 37) % 100) / 100 * 14.5 - 7.25;
    const ry = ((idx * 53) % 100) / 100 * 10.5 + 0.4;
    const rz = -1.2 - ((idx * 29) % 100) / 100 * 24.0;
    const len = 0.48 + (idx % 4) * 0.16;
    drops.push({ position: [rx, ry, rz], rotation: [0, 0, 8], scale: [0.015, len, 0.015] });
  }
  nodes[`rainSheet_${layer}`] = {
    mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "rainStreak", cast_shadows: false, receive_shadows: false, instances: { list: drops } }),
    transform: { position: [0, 0, 0] },
  };
}

export default defineScene({
  camera: {
    position: [0.35, 1.65, 3.4],
    target: [-0.25, 2.05, -14.0],
    fov: 48,
  },
  environment: {
    background: {
      linear_gradient: { from: "#071720", to: "#143442", angle: 180 },
    },
    fog: atmosphericFog({
      color: "#0b222e",
      density: 0.022,
      height: 0.4,
      heightFalloff: 6.0,
      start: 9.5,
      maxOpacity: 0.52,
      scatter: 1.2,
      shafts: 0.24,
      shaftColor: "#38788a",
      anisotropy: 0.72,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.6, softness: 1.4, strength: 0.85 }),
    lights: {
      amb: { ambient: { color: "#123240", intensity: 0.11 } },
      moonMist: {
        directional: {
          direction: [0.18, -0.68, -0.71],
          color: "#4a8ea6",
          intensity: 0.24,
          cast_shadows: true,
        },
      },
      hotelGlow: { point: { position: [4.2, 4.6, -7.8], color: "#28f0dc", intensity: 9.5, range: 16 } },
      barGlow: { point: { position: [4.1, 4.2, -12.4], color: "#f4303c", intensity: 7.5, range: 14 } },
      cafeGlow: { point: { position: [-4.4, 3.6, -10.5], color: "#e6aa54", intensity: 7.0, range: 15 } },
      tramBeam: {
        spot: {
          position: [-0.85, 1.35, -8.5],
          target: [-0.6, 0.0, 2.5],
          color: "#ffe8b4",
          intensity: 18.0,
          angle: 28,
          penumbra: 0.75,
        },
      },
    },
  },
  materials: {
    wetAsphalt: wetStreet({
      color: "#071016",
      roughness: 0.08,
      roughnessStretch: 2.4,
      ripples: 1.75,
      puddles: 0.92,
      waves: 0.05,
      reflect: 1.0,
      speed: 1.15,
    }),
    darkBuilding: { color: "#0a141c", roughness: 0.92 },
    darkStone: { color: "#0e1920", roughness: 0.74 },
    darkIron: { color: "#080f14", roughness: 0.55, metalness: 0.52 },
    steel: { color: "#58707e", roughness: 0.26, metalness: 0.88 },
    crosswalkWet: { color: "#22303a", roughness: 0.42, opacity: 0.32 },
    awningRed: { color: "#4e1e20", roughness: 0.84 },
    trimMuted: { color: "#cca868", emissive: "#b48844", emissive_intensity: 0.85, unlit: true },
    shopWarm: { color: "#44321c", emissive: "#c8883c", emissive_intensity: 0.72, roughness: 0.32 },
    shopWarmDim: { color: "#262018", emissive: "#78542a", emissive_intensity: 0.35, roughness: 0.36 },
    aptWarm: { color: "#6e5c44", emissive: "#947448", emissive_intensity: 0.32, unlit: true },
    aptCool: { color: "#426e82", emissive: "#4886a0", emissive_intensity: 0.55, unlit: true },
    tramRed: { color: "#8c262a", roughness: 0.4, metalness: 0.12 },
    tramCream: { color: "#c2bcb0", roughness: 0.52 },
    tramGold: { color: "#c89e4e", roughness: 0.38, metalness: 0.55 },
    tramWindow: { color: "#9e7e4c", emissive: "#d8a858", emissive_intensity: 0.65, roughness: 0.25 },
    tramHeadlight: { color: "#fff8dc", emissive: "#ffebb0", emissive_intensity: 5.5, unlit: true },
    neonCyan: { color: "#4ef8e4", emissive: "#14e8d2", emissive_intensity: 3.6, unlit: true },
    neonRed: { color: "#ff3c46", emissive: "#f01e2c", emissive_intensity: 3.4, unlit: true },
    neonAmber: { color: "#f2ca78", emissive: "#da9e44", emissive_intensity: 2.5, unlit: true },
    warmBulb: { color: "#f4d896", emissive: "#dc9e48", emissive_intensity: 1.9, unlit: true },
    streetLamp: { color: "#daf6ff", emissive: "#a6e2ee", emissive_intensity: 3.2, unlit: true },
    rainStreak: { color: "#88c0d4", emissive: "#64a4ba", emissive_intensity: 0.42, unlit: true, opacity: 0.26 },
  },
  nodes,
  post: {
    exposure: 0.16,
    bloom: 0.48,
    bloom_threshold: 0.82,
    vignette: 0.38,
    tone_mapping: "agx",
    ao: ambientOcclusion({ strength: 1.0, radius: 1.2, bias: 0.04, power: 1.35, contactShadows: 0.55, contactLength: 0.75 }),
    grade: colorGrade({
      contrast: 1.2,
      saturation: 0.94,
      temperature: -0.15,
      tint: -0.05,
      shadows: "#082430",
      highlights: "#d8e6ea",
      split: 0.32,
      splitBalance: -0.15,
      lut: "teal_noir",
      lutStrength: 0.54,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      tramDrive: track("tram", "position", [
        key(0, [-0.55, 0, -21.0]),
        key(3.0, [-0.95, 0, -10.5]),
        key(6.0, [-1.35, 0, -4.5]),
      ]),
      rain0: track("rainSheet_0", "position", [
        key(0, [0.4, 4.0, 0]),
        key(1.5, [-0.2, -5.0, 0]),
        key(1.51, [0.4, 4.0, 0]),
        key(3.0, [-0.2, -5.0, 0]),
        key(3.01, [0.4, 4.0, 0]),
        key(4.5, [-0.2, -5.0, 0]),
        key(4.51, [0.4, 4.0, 0]),
        key(6.0, [-0.2, -5.0, 0]),
      ]),
      rain1: track("rainSheet_1", "position", [
        key(0, [0.1, 0.5, 0]),
        key(0.75, [-0.2, -5.0, 0]),
        key(0.76, [0.4, 4.0, 0]),
        key(2.25, [-0.2, -5.0, 0]),
        key(2.26, [0.4, 4.0, 0]),
        key(3.75, [-0.2, -5.0, 0]),
        key(3.76, [0.4, 4.0, 0]),
        key(5.25, [-0.2, -5.0, 0]),
        key(5.26, [0.4, 4.0, 0]),
        key(6.0, [0.1, 0.5, 0]),
      ]),
      rain2: track("rainSheet_2", "position", [
        key(0, [0.25, 2.2, 0]),
        key(1.1, [-0.2, -5.0, 0]),
        key(1.11, [0.4, 4.0, 0]),
        key(2.6, [-0.2, -5.0, 0]),
        key(2.61, [0.4, 4.0, 0]),
        key(4.1, [-0.2, -5.0, 0]),
        key(4.11, [0.4, 4.0, 0]),
        key(5.6, [-0.2, -5.0, 0]),
        key(5.61, [0.4, 4.0, 0]),
        key(6.0, [0.25, 2.2, 0]),
      ]),
    },
  },
});
