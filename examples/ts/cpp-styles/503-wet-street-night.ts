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

const MODEL = "/showcase/cpp-styles/503.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });

/**
 * 503 — Wet Street Night (Rain-Soaked Neon Tram Avenue)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// Wet reflective midnight asphalt road (higher micro-roughness breakup, no static white hotspot!)
nodes.wetRoad = {
  mesh: mesh({ plane: { size: [22, 68] } }, { material: "wetAsphalt", cast_shadows: false }),
  transform: { position: [0, 0, -18], rotation: [-90, 0, 0] },
};

// Curved steel tram rails following the left turn across the avenue
const railInst: Instance[] = [];
const trackPts: Array<[number, number]> = [
  [1.1, -34], [0.95, -27], [0.68, -21], [0.05, -16],
  [-1.2, -11.6], [-3.1, -8.5], [-5.8, -6.4], [-9.0, -5.2],
];
for (let i = 0; i < trackPts.length - 1; i++) {
  const [x0, z0] = trackPts[i];
  const [x1, z1] = trackPts[i + 1];
  const mx = (x0 + x1) * 0.5;
  const mz = (z0 + z1) * 0.5;
  const dx = x1 - x0;
  const dz = z1 - z0;
  const len = Math.hypot(dx, dz) + 0.15;
  const yaw = (Math.atan2(dx, dz) * 180) / Math.PI;
  const nx = -dz / len;
  const nz = dx / len;
  for (const off of [-0.72, 0.72]) {
    railInst.push({
      position: [mx + nx * off, 0.012, mz + nz * off],
      rotation: [0, yaw, 0],
      scale: [0.06, 0.018, len],
    });
  }
}
nodes.tramRails = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "steel", cast_shadows: false, instances: { list: railInst } }),
};

// Transverse weathered crosswalk placed higher up the wet avenue
const crosswalkDashes: Instance[] = [];
for (let c = 0; c < 7; c++) {
  const cx = -4.6 + c * 1.55;
  for (let s = 0; s < 4; s++) {
    const sx = cx - 0.28 + s * 0.19;
    const len = 0.8 + ((c * 7 + s * 3) % 3) * 0.22;
    const zOff = (c + s) % 2 === 0 ? -0.2 : 0.22;
    crosswalkDashes.push({
      position: [sx, 0.004, -7.2 + zOff],
      scale: [0.12, 0.006, len],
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
    mesh: mesh({ box: { size: [0.35, 0.22, 64] } }, { material: "darkStone" }),
    transform: { position: [side * 5.8, 0.11, -20] },
  };
  nodes[`sidewalk_${tag}`] = {
    mesh: mesh({ box: { size: [3.6, 0.22, 64] } }, { material: "darkStone" }),
    transform: { position: [side * 7.7, 0.11, -20] },
  };
}

// Layered urban storefronts with recessed tungsten shop interiors, scalloped baked awnings, cornices & varied upper windows
const mullInst: Instance[] = [];
const corniceInst: Instance[] = [];
const bulbInst: Instance[] = [];
const aptWarmInst: Instance[] = [];
const aptCoolInst: Instance[] = [];
const awningInst: Instance[] = [];

for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  const bx = side * 8.4;
  nodes[`bldgMain_${tag}`] = {
    mesh: mesh({ box: { size: [3.4, 20.0, 60] } }, { material: "darkBuilding" }),
    transform: { position: [bx + side * 1.2, 10.0, -22] },
  };
  nodes[`fascia_${tag}`] = {
    mesh: mesh({ box: { size: [0.68, 0.72, 52] } }, { material: "darkIron" }),
    transform: { position: [bx - side * 0.45, 3.65, -20] },
  };
  nodes[`fasciaTrim_${tag}`] = {
    mesh: mesh({ box: { size: [0.7, 0.06, 52] } }, { material: "trimWarm" }),
    transform: { position: [bx - side * 0.45, 3.98, -20] },
  };
  for (const cy of [6.8, 10.2, 13.6]) {
    corniceInst.push({ position: [bx - side * 0.55, cy, -20], scale: [0.46, 0.26, 54] });
  }
  for (let b = 0; b < 9; b++) {
    const wz = -3.8 - b * 4.2;
    nodes[`shopGlass_${tag}_${b}`] = {
      mesh: mesh({ box: { size: [0.18, 2.6, 3.3] } }, { material: b % 2 === 1 ? "shopWarmDim" : "shopWarm" }),
      transform: { position: [bx - side * 0.22, 1.55, wz] },
    };
    for (let m = 0; m < 5; m++) {
      mullInst.push({ position: [bx - side * 0.36, 1.55, wz - 1.55 + m * 0.78], scale: [0.28, 2.7, 0.14] });
    }
    awningInst.push({
      position: [bx - side * 1.05, 3.16, wz],
      rotation: [0, side < 0 ? 90 : -90, 0],
      scale: [1.1, 1.0, 1.0],
      color: b % 2 === 0 ? "#7a2224" : "#22343e",
    });
    for (let lb = 0; lb < 6; lb++) {
      bulbInst.push({ position: [bx - side * 1.58, 2.86, wz - 1.5 + lb * 0.6] });
    }
  }
  for (let floor = 0; floor < 5; floor++) {
    for (let w = 0; w < 12; w++) {
      const wz = -3.4 - w * 3.4;
      const hash = (floor * 7 + w * 5 + (side > 0 ? 2 : 0)) % 7;
      if (hash === 0 || hash === 3) continue;
      const inst = {
        position: [bx - side * 0.34, 5.1 + floor * 2.25, wz] as [number, number, number],
        scale: [0.18, 1.18 + (hash % 2) * 0.22, 0.88 + ((w + floor) % 2) * 0.26] as [number, number, number],
      };
      if (hash === 2 || hash === 6) aptCoolInst.push(inst);
      else aptWarmInst.push(inst);
    }
  }
  for (let lp = 0; lp < 4; lp++) {
    const lz = -6.0 - lp * 9.5;
    nodes[`lampPole_${tag}_${lp}`] = {
      mesh: mesh({ cylinder: { radius: 0.08, height: 7.2, segments: 8 } }, { material: "darkIron" }),
      transform: { position: [side * 5.65, 3.6, lz] },
    };
    nodes[`lampArm_${tag}_${lp}`] = {
      mesh: mesh({ box: { size: [1.45, 0.08, 0.08] } }, { material: "darkIron" }),
      transform: { position: [side * 4.95, 7.05, lz] },
    };
    nodes[`lampHead_${tag}_${lp}`] = {
      mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "streetLamp" }),
      transform: { position: [side * 4.28, 6.96, lz] },
    };
  }
}

nodes.shopMullions = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: mullInst } }) };
nodes.bldgCornices = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: corniceInst } }) };
nodes.shopAwnings = { mesh: mesh(part("shop_awning"), { material: "whiteMat", instances: { list: awningInst } }) };
nodes.cafeBulbs = { mesh: mesh({ sphere: { radius: 0.075, segments: 8 } }, { material: "warmBulb", instances: { list: bulbInst } }) };
nodes.aptWarmWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptWarm", instances: { list: aptWarmInst } }) };
nodes.aptCoolWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptCool", instances: { list: aptCoolInst } }) };

// Detailed parked bicycles along right sidewalk (baked bike_frame + bike_wheel meshes!)
const bikeFrames: Instance[] = [];
const bikeWheels: Instance[] = [];
for (let bk = 0; bk < 5; bk++) {
  const bz = -5.6 - bk * 1.15;
  bikeFrames.push({ position: [5.2, 0.22, bz], rotation: [0, 74, 0], scale: [1.05, 1.05, 1.05] });
  bikeWheels.push(
    { position: [5.0, 0.56, bz - 0.52], rotation: [0, 74, 0], scale: [1.05, 1.05, 1.05] },
    { position: [5.4, 0.56, bz + 0.52], rotation: [0, 74, 0], scale: [1.05, 1.05, 1.05] },
  );
}
nodes.parkedBikeFrames = {
  mesh: mesh(part("bike_frame"), { material: "darkIron", instances: { list: bikeFrames } }),
};
nodes.parkedBikeWheels = {
  mesh: mesh(part("bike_wheel"), { material: "steel", instances: { list: bikeWheels } }),
};

// Distant silhouettes softly dissolving into luminous petrol-cyan volumetric fog (#205363)
nodes.farTower = {
  mesh: mesh({ box: { size: [26, 28, 4] } }, { material: "farSilhouette" }),
  transform: { position: [0, 14, -48] },
};

// Dense overhead catenary wire & suspension grid
const wireInst: Instance[] = [];
for (let cw = 0; cw < 8; cw++) {
  wireInst.push({ position: [0, 5.45, -5.0 - cw * 5.2], scale: [14.5, 0.028, 0.028] });
  wireInst.push({ position: [0, 6.25, -5.0 - cw * 5.2], scale: [14.5, 0.022, 0.022] });
}
for (const wx of [-0.6, 0.6]) {
  wireInst.push({ position: [wx, 5.1, -22], scale: [0.028, 0.028, 56] });
}
nodes.overheadWires = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: wireInst } }) };

// Crisp vertical neon signs positioned so HOTEL & CAFE fit cleanly inside narrow telephoto frame!
function addVerticalNeonSign(id: string, x: number, y: number, z: number, w: number, h: number, letters: string, mat: string) {
  nodes[`${id}_back`] = { mesh: mesh({ box: { size: [w * 0.9, h * 0.96, 0.14] } }, { material: "darkIron" }), transform: { position: [x, y, z - 0.1] } };
  nodes[`${id}_L`] = { mesh: mesh({ box: { size: [0.06, h, 0.06] } }, { material: mat }), transform: { position: [x - w / 2, y, z] } };
  nodes[`${id}_R`] = { mesh: mesh({ box: { size: [0.06, h, 0.06] } }, { material: mat }), transform: { position: [x + w / 2, y, z] } };
  nodes[`${id}_T`] = { mesh: mesh({ box: { size: [w, 0.06, 0.06] } }, { material: mat }), transform: { position: [x, y + h / 2, z] } };
  nodes[`${id}_B`] = { mesh: mesh({ box: { size: [w, 0.06, 0.06] } }, { material: mat }), transform: { position: [x, y - h / 2, z] } };
  const step = (h * 0.78) / Math.max(letters.length, 1);
  for (let i = 0; i < letters.length; i++) {
    nodes[`${id}_ch_${i}`] = {
      text: { content: letters[i], size: step * 0.8, depth: 0.05, material: mat, align: "center" },
      transform: { position: [x, y + h * 0.34 - i * step, z + 0.05] },
    };
  }
}

addVerticalNeonSign("neonHotel", 4.65, 4.7, -11.5, 0.98, 3.3, "HOTEL", "neonCyan");
addVerticalNeonSign("neonBar", 4.55, 4.1, -16.5, 0.84, 2.25, "BAR", "neonRed");
addVerticalNeonSign("neonInn", 4.45, 3.55, -24.5, 0.72, 1.95, "INN", "neonCyan");
addVerticalNeonSign("neonCafe", -4.75, 4.55, -13.8, 0.88, 2.85, "CAFE", "neonAmber");
addVerticalNeonSign("neonOpen", -4.55, 4.0, -19.2, 0.76, 2.25, "OPEN", "neonCyan");
addVerticalNeonSign("neonTea", -4.45, 3.35, -26.0, 0.66, 1.85, "TEA", "neonRed");

nodes.signCafe72 = {
  text: { content: "CAFE 72", size: 0.42, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [-6.6, 3.6, -9.8], rotation: [0, 82, 0] },
};
nodes.signLobby = {
  text: { content: "LOBBY", size: 0.44, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [6.6, 3.6, -10.2], rotation: [0, -82, 0] },
};

// --- Compact Vintage Streetcar Tram (baked 503.glb with TRUE recessed window cutouts, rounded corners, curved dome & pantograph!) ---
nodes.tram = { transform: { position: [0.85, 0.22, -25.0], rotation: [0, -8, 0], scale: [1.0, 1.0, 1.0] } };
nodes.tramBogie = { parent: "tram", mesh: mesh({ box: { size: [1.58, 0.36, 4.4] } }, { material: "darkIron" }), transform: { position: [0, 0.04, 0] } };
nodes.tramLower = { parent: "tram", mesh: mesh(part("tram_lower"), { material: "tramRed" }), transform: { position: [0, 0.22, 0] } };
nodes.tramUpper = { parent: "tram", mesh: mesh(part("tram_upper"), { material: "tramCream" }), transform: { position: [0, 0.22, 0] } };
nodes.tramRoof = { parent: "tram", mesh: mesh(part("tram_roof"), { material: "darkIron" }), transform: { position: [0, 0.22, 0] } };
nodes.tramGlass = { parent: "tram", mesh: mesh(part("tram_glass"), { material: "tramWindow" }), transform: { position: [0, 0.22, 0] } };
nodes.tramPanto = { parent: "tram", mesh: mesh(part("tram_pantograph"), { material: "steel" }), transform: { position: [0, 0.22, 0] } };
nodes.tramDestText = { parent: "tram", text: { content: "7 CENTRAL", size: 0.18, depth: 0.03, material: "neonAmber", align: "center" }, transform: { position: [0, 2.52, 2.75] } };
nodes.tramHeadlight = { parent: "tram", mesh: mesh({ sphere: { radius: 0.19, segments: 12 } }, { material: "tramHeadlight" }), transform: { position: [0, 0.96, 2.76] } };
nodes.tramLampL = { parent: "tram", mesh: mesh({ sphere: { radius: 0.08, segments: 10 } }, { material: "warmBulb" }), transform: { position: [-0.66, 0.84, 2.74] } };
nodes.tramLampR = { parent: "tram", mesh: mesh({ sphere: { radius: 0.08, segments: 10 } }, { material: "warmBulb" }), transform: { position: [0.66, 0.84, 2.74] } };

// Dense, fine falling rain streaks (540 illuminated streaks across 3 animated sheets!)
for (let layer = 0; layer < 3; layer++) {
  const drops: Instance[] = [];
  for (let r = 0; r < 180; r++) {
    const idx = layer * 180 + r;
    const rx = ((idx * 37) % 100) / 100 * 14.0 - 7.0;
    const ry = ((idx * 53) % 100) / 100 * 10.5 + 0.3;
    const rz = -1.5 - ((idx * 29) % 100) / 100 * 28.0;
    const len = 0.22 + (idx % 4) * 0.07;
    drops.push({ position: [rx, ry, rz], rotation: [0, 0, 7], scale: [0.007, len, 0.007] });
  }
  nodes[`rainSheet_${layer}`] = {
    mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "rainStreak", cast_shadows: false, receive_shadows: false, instances: { list: drops } }),
    transform: { position: [0, 0, 0] },
  };
}

export default defineScene({
  camera: {
    position: [0.05, 1.38, 5.2],
    target: [-0.35, 1.95, -16.0],
    fov: 31,
  },
  environment: {
    background: {
      linear_gradient: { from: "#081720", to: "#1e6478", angle: 180 },
    },
    fog: atmosphericFog({
      color: "#1e6478",
      density: 0.044,
      height: 0.9,
      heightFalloff: 7.4,
      start: 9.8,
      maxOpacity: 0.86,
      scatter: 1.75,
      shafts: 0.28,
      shaftColor: "#329eb8",
      anisotropy: 0.78,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.4, softness: 1.4, strength: 0.94 }),
    lights: {
      amb: { ambient: { color: "#071a24", intensity: 0.05 } },
      moonMist: {
        directional: {
          direction: [0.16, -0.64, -0.75],
          color: "#2c84a2",
          intensity: 0.14,
          cast_shadows: true,
        },
      },
      hotelGlow: { point: { position: [4.2, 4.4, -11.5], color: "#28f0dc", intensity: 7.5, range: 14 } },
      barGlow: { point: { position: [4.1, 3.9, -16.5], color: "#f6303c", intensity: 7.0, range: 13 } },
      cafeGlow: { point: { position: [-4.4, 3.4, -13.8], color: "#f0a444", intensity: 6.5, range: 13 } },
      shopWarmL: { point: { position: [-5.8, 1.9, -8.5], color: "#ff9c38", intensity: 3.6, range: 9 } },
      shopWarmR: { point: { position: [5.8, 1.9, -8.5], color: "#ff9c38", intensity: 3.6, range: 9 } },
    },
  },
  materials: {
    // Broken granular dark-asphalt puddles (suppresses giant continuous yellow reflection columns!)
    wetAsphalt: wetStreet({
      color: "#050c12",
      roughness: 0.34,
      roughnessStretch: 2.2,
      ripples: 5.2,
      puddles: 0.56,
      waves: 0.16,
      reflect: 0.54,
      speed: 1.35,
    }),
    whiteMat: { color: "#c8ced2", roughness: 0.88 },
    darkBuilding: { color: "#070e12", roughness: 0.94 },
    farSilhouette: { color: "#1c4858", roughness: 0.96 },
    darkStone: { color: "#0b141a", roughness: 0.78 },
    darkIron: { color: "#060b0f", roughness: 0.56, metalness: 0.5 },
    steel: { color: "#58707c", roughness: 0.3, metalness: 0.84 },
    crosswalkWet: { color: "#2c3e48", roughness: 0.5, opacity: 0.34 },
    trimWarm: { color: "#e8b45c", emissive: "#d89434", emissive_intensity: 1.1, unlit: true },
    shopWarm: { color: "#68421c", emissive: "#ec9c38", emissive_intensity: 1.35, roughness: 0.3 },
    shopWarmDim: { color: "#3c2814", emissive: "#a46828", emissive_intensity: 0.65, roughness: 0.36 },
    aptWarm: { color: "#9c7442", emissive: "#cf9648", emissive_intensity: 0.62, unlit: true },
    aptCool: { color: "#4e92aa", emissive: "#58aec8", emissive_intensity: 0.75, unlit: true },
    tramRed: { color: "#7c2024", roughness: 0.42, metalness: 0.12 },
    tramCream: { color: "#bfb49e", roughness: 0.52 },
    tramWindow: { color: "#966e32", emissive: "#e6a43e", emissive_intensity: 0.92, roughness: 0.2 },
    tramHeadlight: { color: "#ffd884", emissive: "#ffba48", emissive_intensity: 3.4, unlit: true },
    neonCyan: { color: "#4cf8e6", emissive: "#14ead4", emissive_intensity: 3.4, unlit: true },
    neonRed: { color: "#ff3c46", emissive: "#f01e2c", emissive_intensity: 3.2, unlit: true },
    neonAmber: { color: "#f6c668", emissive: "#e29836", emissive_intensity: 2.5, unlit: true },
    warmBulb: { color: "#f8d488", emissive: "#e69e38", emissive_intensity: 2.4, unlit: true },
    streetLamp: { color: "#d4f6ff", emissive: "#8ee0ee", emissive_intensity: 2.6, unlit: true },
    rainStreak: { color: "#a4d8ea", emissive: "#78c2d8", emissive_intensity: 0.44, unlit: true, opacity: 0.24 },
  },
  nodes,
  post: {
    exposure: 0.08,
    bloom: 0.42,
    bloom_threshold: 0.92,
    vignette: 0.44,
    tone_mapping: "agx",
    ao: ambientOcclusion({ strength: 1.25, radius: 1.15, bias: 0.035, power: 1.5, contactShadows: 0.85, contactLength: 0.85 }),
    grade: colorGrade({
      contrast: 1.28,
      saturation: 1.05,
      temperature: -0.1,
      tint: -0.05,
      shadows: "#050d12",
      highlights: "#ffdeb0",
      split: 0.36,
      splitBalance: -0.18,
      lut: "teal_noir",
      lutStrength: 0.58,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Compact tram trajectory matching LEFT's exact 1.5s (distant), 3.0s (~136px wide mid-turn), and 4.5s (exiting cleanly left)!
      tramDrive: track("tram", "position", [
        key(0, [1.1, 0.22, -32.0]),
        key(1.5, [0.85, 0.22, -25.0], "ease_in_out_sine"),
        key(3.0, [-0.55, 0.22, -14.2], "ease_in_out_sine"),
        key(4.5, [-5.6, 0.22, -7.8], "ease_in_out_sine"),
        key(6.0, [-10.5, 0.22, -5.6], "ease_in_out_sine"),
      ]),
      tramTurn: track("tram", "rotation", [
        key(0, [0, -3, 0]),
        key(1.5, [0, -8, 0], "ease_in_out_sine"),
        key(3.0, [0, -36, 0], "ease_in_out_sine"),
        key(4.5, [0, -72, 0], "ease_in_out_sine"),
        key(6.0, [0, -84, 0], "ease_in_out_sine"),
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
