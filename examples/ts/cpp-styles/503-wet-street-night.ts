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
 * Features the curved left-turning vintage tram ("7 CENTRAL") emerging from
 * luminous petrol-cyan volumetric mist (1.5s distant -> 3.0s 3/4 left turn
 * exposing illuminated side windows -> 4.5s exiting left), warm amber ~2800K
 * headlights, narrower telephoto framing raising the worn transverse crosswalk,
 * layered storefronts, parked sidewalk bicycles, catenary wires & fine rain.
 */

const nodes: Record<string, Node> = {};

// Wet reflective midnight asphalt road (planar reflections + puddles + ripples)
nodes.wetRoad = {
  mesh: mesh({ plane: { size: [22, 68] } }, { material: "wetAsphalt", cast_shadows: false }),
  transform: { position: [0, 0, -18], rotation: [-90, 0, 0] },
};

// Curved steel tram rails following the left turn across the avenue
const railInst: Instance[] = [];
const trackPts: Array<[number, number, number]> = [
  [1.2, -32, 0], [1.0, -26, 2], [0.75, -20, 6], [0.1, -15, 18],
  [-1.1, -10.8, 38], [-2.9, -7.8, 56], [-5.4, -5.8, 72], [-8.4, -4.6, 80],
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
  for (const off of [-0.95, 0.95]) {
    railInst.push({
      position: [mx + nx * off, 0.012, mz + nz * off],
      rotation: [0, yaw, 0],
      scale: [0.065, 0.02, len],
    });
  }
}
nodes.tramRails = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "steel", cast_shadows: false, instances: { list: railInst } }),
};

// Transverse weathered crosswalk placed higher up the wet avenue (y ~ 175..215 in frame)
const crosswalkDashes: Instance[] = [];
for (let c = 0; c < 7; c++) {
  const cx = -4.8 + c * 1.6;
  for (let s = 0; s < 4; s++) {
    const sx = cx - 0.3 + s * 0.2;
    const len = 0.85 + ((c * 7 + s * 3) % 3) * 0.22;
    const zOff = (c + s) % 2 === 0 ? -0.22 : 0.24;
    crosswalkDashes.push({
      position: [sx, 0.004, -5.8 + zOff],
      scale: [0.13, 0.006, len],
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
    mesh: mesh({ box: { size: [0.35, 0.22, 62] } }, { material: "darkStone" }),
    transform: { position: [side * 6.0, 0.11, -20] },
  };
  nodes[`sidewalk_${tag}`] = {
    mesh: mesh({ box: { size: [3.4, 0.22, 62] } }, { material: "darkStone" }),
    transform: { position: [side * 7.8, 0.11, -20] },
  };
}

// Layered period urban storefronts (recessed bays, cornice ledges, striped awnings, warm interiors & upper windows)
const mullInst: Instance[] = [];
const corniceInst: Instance[] = [];
const bulbInst: Instance[] = [];
const aptWarmInst: Instance[] = [];
const aptCoolInst: Instance[] = [];
const awningStripeInst: Instance[] = [];

for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  const bx = side * 8.6;
  nodes[`bldgMain_${tag}`] = {
    mesh: mesh({ box: { size: [3.4, 19.0, 58] } }, { material: "darkBuilding" }),
    transform: { position: [bx + side * 1.2, 9.5, -22] },
  };
  nodes[`fascia_${tag}`] = {
    mesh: mesh({ box: { size: [0.65, 0.7, 50] } }, { material: "darkIron" }),
    transform: { position: [bx - side * 0.45, 3.65, -20] },
  };
  nodes[`fasciaTrim_${tag}`] = {
    mesh: mesh({ box: { size: [0.68, 0.06, 50] } }, { material: "trimWarm" }),
    transform: { position: [bx - side * 0.45, 3.98, -20] },
  };
  // Horizontal upper cornices breaking up the facade height
  for (const cy of [7.2, 10.6, 14.0]) {
    corniceInst.push({ position: [bx - side * 0.52, cy, -20], scale: [0.42, 0.24, 52] });
  }
  for (let b = 0; b < 9; b++) {
    const wz = -3.4 - b * 4.4;
    nodes[`shopGlass_${tag}_${b}`] = {
      mesh: mesh({ box: { size: [0.18, 2.55, 3.45] } }, { material: b % 2 === 1 ? "shopWarmDim" : "shopWarm" }),
      transform: { position: [bx - side * 0.3, 1.55, wz] },
    };
    for (let m = 0; m < 5; m++) {
      mullInst.push({ position: [bx - side * 0.38, 1.55, wz - 1.6 + m * 0.8], scale: [0.28, 2.65, 0.14] });
    }
    // Striped red/cream & dark-iron awnings
    for (let st = 0; st < 4; st++) {
      awningStripeInst.push({
        position: [bx - side * 1.0, 3.12, wz - 1.35 + st * 0.9],
        rotation: [0, 0, side * 18],
        scale: [1.45, 0.14, 0.88],
        color: st % 2 === 0 ? "#7c2224" : "#222c34",
      });
    }
    for (let lb = 0; lb < 5; lb++) {
      bulbInst.push({ position: [bx - side * 1.52, 2.9, wz - 1.45 + lb * 0.72] });
    }
  }
  for (let floor = 0; floor < 4; floor++) {
    for (let w = 0; w < 10; w++) {
      const wz = -3.2 - w * 4.0;
      const hash = (floor * 7 + w * 3 + (side > 0 ? 1 : 0)) % 5;
      if (hash === 0) continue;
      const inst = { position: [bx - side * 0.35, 5.4 + floor * 2.55, wz] as [number, number, number], scale: [0.18, 1.38, 1.08] as [number, number, number] };
      if (hash === 2 || hash === 4) aptCoolInst.push(inst);
      else aptWarmInst.push(inst);
    }
  }
  for (let lp = 0; lp < 4; lp++) {
    const lz = -5.5 - lp * 9.5;
    nodes[`lampPole_${tag}_${lp}`] = {
      mesh: mesh({ cylinder: { radius: 0.085, height: 7.4, segments: 8 } }, { material: "darkIron" }),
      transform: { position: [side * 5.8, 3.7, lz] },
    };
    nodes[`lampArm_${tag}_${lp}`] = {
      mesh: mesh({ box: { size: [1.5, 0.08, 0.08] } }, { material: "darkIron" }),
      transform: { position: [side * 5.1, 7.25, lz] },
    };
    nodes[`lampHead_${tag}_${lp}`] = {
      mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "streetLamp" }),
      transform: { position: [side * 4.4, 7.15, lz] },
    };
  }
}

nodes.shopMullions = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: mullInst } }) };
nodes.bldgCornices = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: corniceInst } }) };
nodes.shopAwnings = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "whiteMat", instances: { list: awningStripeInst } }) };
nodes.cafeBulbs = { mesh: mesh({ sphere: { radius: 0.08, segments: 8 } }, { material: "warmBulb", instances: { list: bulbInst } }) };
nodes.aptWarmWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptWarm", instances: { list: aptWarmInst } }) };
nodes.aptCoolWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptCool", instances: { list: aptCoolInst } }) };

// Parked bicycle rack cluster on right foreground sidewalk (signature street furniture from original!)
const bikeWheels: Instance[] = [];
const bikeFrames: Instance[] = [];
for (let bk = 0; bk < 5; bk++) {
  const bz = -4.2 - bk * 1.15;
  bikeWheels.push(
    { position: [5.15, 0.52, bz - 0.35], rotation: [0, 72, 0] },
    { position: [5.55, 0.52, bz + 0.35], rotation: [0, 72, 0] },
  );
  bikeFrames.push({ position: [5.35, 0.78, bz], rotation: [0, 72, 0], scale: [0.85, 0.45, 0.06] });
}
nodes.parkedBikeWheels = {
  mesh: mesh({ torus: { radius: 0.34, tube: 0.032 } }, { material: "steel", instances: { list: bikeWheels } }),
};
nodes.parkedBikeFrames = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: bikeFrames } }),
};

// Distant layered buildings softly disappearing into luminous petrol-cyan mist
nodes.farTower = {
  mesh: mesh({ box: { size: [22, 26, 4] } }, { material: "farSilhouette" }),
  transform: { position: [0, 13, -46] },
};
const farWins: Instance[] = [];
for (let r = 0; r < 7; r++) {
  for (let c = 0; c < 10; c++) {
    if ((r * 5 + c * 3) % 3 !== 0) continue;
    farWins.push({ position: [-7.0 + c * 1.55, 5.2 + r * 2.1, -43.8], scale: [0.55, 0.78, 0.2] });
  }
}
nodes.farTowerWins = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "aptCool", instances: { list: farWins } }) };

// Overhead tram catenary wire network
const wireInst: Instance[] = [];
for (let cw = 0; cw < 6; cw++) {
  wireInst.push({ position: [0, 6.25, -4.5 - cw * 6.5], scale: [14.5, 0.032, 0.032] });
}
for (const wx of [-0.65, 0.65]) {
  wireInst.push({ position: [wx, 5.95, -20], scale: [0.03, 0.03, 52] });
}
nodes.overheadWires = { mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "darkIron", instances: { list: wireInst } }) };

// Crisp vertical glowing neon signs
function addVerticalNeonSign(id: string, x: number, y: number, z: number, w: number, h: number, letters: string, mat: string) {
  nodes[`${id}_back`] = { mesh: mesh({ box: { size: [w * 0.9, h * 0.96, 0.14] } }, { material: "darkIron" }), transform: { position: [x, y, z - 0.1] } };
  nodes[`${id}_L`] = { mesh: mesh({ box: { size: [0.065, h, 0.065] } }, { material: mat }), transform: { position: [x - w / 2, y, z] } };
  nodes[`${id}_R`] = { mesh: mesh({ box: { size: [0.065, h, 0.065] } }, { material: mat }), transform: { position: [x + w / 2, y, z] } };
  nodes[`${id}_T`] = { mesh: mesh({ box: { size: [w, 0.065, 0.065] } }, { material: mat }), transform: { position: [x, y + h / 2, z] } };
  nodes[`${id}_B`] = { mesh: mesh({ box: { size: [w, 0.065, 0.065] } }, { material: mat }), transform: { position: [x, y - h / 2, z] } };
  const step = (h * 0.78) / Math.max(letters.length, 1);
  for (let i = 0; i < letters.length; i++) {
    nodes[`${id}_ch_${i}`] = {
      text: { content: letters[i], size: step * 0.8, depth: 0.05, material: mat, align: "center" },
      transform: { position: [x, y + h * 0.34 - i * step, z + 0.05] },
    };
  }
}

addVerticalNeonSign("neonHotel", 4.75, 5.2, -9.8, 1.05, 3.6, "HOTEL", "neonCyan");
addVerticalNeonSign("neonBar", 4.65, 4.45, -14.6, 0.86, 2.35, "BAR", "neonRed");
addVerticalNeonSign("neonInn", 4.55, 3.65, -22.5, 0.72, 2.0, "INN", "neonCyan");
addVerticalNeonSign("neonCafe", -4.85, 4.95, -12.6, 0.92, 3.05, "CAFE", "neonAmber");
addVerticalNeonSign("neonOpen", -4.65, 4.25, -17.5, 0.78, 2.35, "OPEN", "neonCyan");
addVerticalNeonSign("neonTea", -4.55, 3.45, -24.0, 0.68, 1.9, "TEA", "neonRed");

nodes.signCafe72 = {
  text: { content: "CAFE 72", size: 0.44, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [-6.8, 3.62, -7.8], rotation: [0, 82, 0] },
};
nodes.signLobby = {
  text: { content: "LOBBY", size: 0.48, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [6.8, 3.62, -8.2], rotation: [0, -82, 0] },
};
nodes.trafficPost = {
  mesh: mesh({ box: { size: [0.34, 0.95, 0.28] } }, { material: "darkIron" }),
  transform: { position: [4.0, 4.75, -13.2] },
};
nodes.trafficRed = {
  mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "neonRed" }),
  transform: { position: [4.0, 4.95, -13.04] },
};

// Vintage Streetcar Tram ("7 CENTRAL") with rounded crown roof, illuminated recessed windows, mullions & diamond pantograph
nodes.tram = { transform: { position: [0.7, 0, -21.0], rotation: [0, -8, 0] } };
nodes.tramBogie = { parent: "tram", mesh: mesh({ box: { size: [2.05, 0.56, 8.2] } }, { material: "darkIron" }), transform: { position: [0, 0.3, 0] } };
nodes.tramLower = { parent: "tram", mesh: mesh({ rounded_box: { size: [2.42, 1.32, 9.4], radius: 0.14 } }, { material: "tramRed" }), transform: { position: [0, 1.1, 0] } };
nodes.tramBelt = { parent: "tram", mesh: mesh({ box: { size: [2.48, 0.11, 9.46] } }, { material: "tramGold" }), transform: { position: [0, 1.76, 0] } };
nodes.tramUpperFrame = { parent: "tram", mesh: mesh({ rounded_box: { size: [2.36, 1.38, 9.2], radius: 0.14 } }, { material: "tramCream" }), transform: { position: [0, 2.45, 0] } };
nodes.tramFrontGlass = { parent: "tram", mesh: mesh({ box: { size: [1.96, 1.0, 0.14] } }, { material: "tramWindow" }), transform: { position: [0, 2.45, 4.58] } };
for (const mx of [-0.66, 0.0, 0.66]) {
  nodes[`tramFrontMull_${mx}`] = { parent: "tram", mesh: mesh({ box: { size: [0.09, 1.08, 0.18] } }, { material: "tramCream" }), transform: { position: [mx, 2.45, 4.6] } };
}
for (let sw = 0; sw < 7; sw++) {
  nodes[`tramSideWin_${sw}`] = { parent: "tram", mesh: mesh({ box: { size: [2.42, 0.98, 0.96] } }, { material: "tramWindow" }), transform: { position: [0, 2.45, -3.6 + sw * 1.2] } };
}
nodes.tramRoofBase = { parent: "tram", mesh: mesh({ rounded_box: { size: [2.3, 0.34, 9.1], radius: 0.14 } }, { material: "darkIron" }), transform: { position: [0, 3.24, 0] } };
nodes.tramRoofCrown = { parent: "tram", mesh: mesh({ cylinder: { radius: 0.72, height: 8.6, segments: 12 } }, { material: "darkIron" }), transform: { position: [0, 3.32, 0], rotation: [90, 0, 0], scale: [1.45, 1.0, 0.32] } };
nodes.tramSignBox = { parent: "tram", mesh: mesh({ box: { size: [1.56, 0.38, 0.28] } }, { material: "darkIron" }), transform: { position: [0, 3.2, 4.58] } };
nodes.tramDestText = { parent: "tram", text: { content: "7 CENTRAL", size: 0.22, depth: 0.03, material: "neonAmber", align: "center" }, transform: { position: [0, 3.16, 4.74] } };
// Prominent diamond pantograph reaching overhead wires
nodes.pantoBase = { parent: "tram", mesh: mesh({ box: { size: [1.1, 0.12, 1.2] } }, { material: "darkIron" }), transform: { position: [0, 3.55, 1.6] } };
nodes.pantoArmL1 = { parent: "tram", mesh: mesh({ box: { size: [0.06, 1.55, 0.06] } }, { material: "darkIron" }), transform: { position: [-0.45, 4.2, 1.9], rotation: [-28, 0, 8] } };
nodes.pantoArmR1 = { parent: "tram", mesh: mesh({ box: { size: [0.06, 1.55, 0.06] } }, { material: "darkIron" }), transform: { position: [0.45, 4.2, 1.9], rotation: [-28, 0, -8] } };
nodes.pantoArmL2 = { parent: "tram", mesh: mesh({ box: { size: [0.06, 1.55, 0.06] } }, { material: "darkIron" }), transform: { position: [-0.45, 5.25, 1.85], rotation: [28, 0, -8] } };
nodes.pantoArmR2 = { parent: "tram", mesh: mesh({ box: { size: [0.06, 1.55, 0.06] } }, { material: "darkIron" }), transform: { position: [0.45, 5.25, 1.85], rotation: [28, 0, 8] } };
nodes.pantoTop = { parent: "tram", mesh: mesh({ box: { size: [1.75, 0.07, 0.12] } }, { material: "steel" }), transform: { position: [0, 5.9, 1.55] } };
nodes.tramBumper = { parent: "tram", mesh: mesh({ box: { size: [2.28, 0.18, 0.24] } }, { material: "darkIron" }), transform: { position: [0, 0.56, 4.72] } };
nodes.tramHeadlight = { parent: "tram", mesh: mesh({ sphere: { radius: 0.22, segments: 12 } }, { material: "tramHeadlight" }), transform: { position: [0, 1.15, 4.66] } };
nodes.tramLampL = { parent: "tram", mesh: mesh({ sphere: { radius: 0.09, segments: 10 } }, { material: "warmBulb" }), transform: { position: [-0.84, 0.98, 4.66] } };
nodes.tramLampR = { parent: "tram", mesh: mesh({ sphere: { radius: 0.09, segments: 10 } }, { material: "warmBulb" }), transform: { position: [0.84, 0.98, 4.66] } };

// Dense, fine GPU-instanced falling rain streaks (360 subtle fine streaks across 3 animated sheets)
for (let layer = 0; layer < 3; layer++) {
  const drops: Instance[] = [];
  for (let r = 0; r < 120; r++) {
    const idx = layer * 120 + r;
    const rx = ((idx * 37) % 100) / 100 * 15.0 - 7.5;
    const ry = ((idx * 53) % 100) / 100 * 10.5 + 0.4;
    const rz = -1.5 - ((idx * 29) % 100) / 100 * 28.0;
    const len = 0.28 + (idx % 4) * 0.1;
    drops.push({ position: [rx, ry, rz], rotation: [0, 0, 7], scale: [0.0085, len, 0.0085] });
  }
  nodes[`rainSheet_${layer}`] = {
    mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "rainStreak", cast_shadows: false, receive_shadows: false, instances: { list: drops } }),
    transform: { position: [0, 0, 0] },
  };
}

export default defineScene({
  camera: {
    position: [0.25, 1.32, 4.8],
    target: [-0.35, 1.9, -15.0],
    fov: 37,
  },
  environment: {
    background: {
      linear_gradient: { from: "#06141d", to: "#1a4e60", angle: 180 },
    },
    fog: atmosphericFog({
      color: "#123c4c",
      density: 0.028,
      height: 0.8,
      heightFalloff: 7.5,
      start: 13.5,
      maxOpacity: 0.68,
      scatter: 1.35,
      shafts: 0.18,
      shaftColor: "#36869a",
      anisotropy: 0.74,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.8, softness: 1.5, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#102c38", intensity: 0.1 } },
      moonMist: {
        directional: {
          direction: [0.16, -0.64, -0.75],
          color: "#448ca2",
          intensity: 0.22,
          cast_shadows: true,
        },
      },
      hotelGlow: { point: { position: [4.2, 4.6, -9.8], color: "#2cf2df", intensity: 10.5, range: 18 } },
      barGlow: { point: { position: [4.1, 4.2, -14.4], color: "#f6303c", intensity: 8.5, range: 15 } },
      cafeGlow: { point: { position: [-4.4, 3.6, -12.5], color: "#eca84c", intensity: 8.0, range: 16 } },
      tramBeam: {
        spot: {
          position: [-0.85, 1.3, -9.0],
          target: [-2.8, 0.0, 1.0],
          color: "#ffc868",
          intensity: 14.0,
          angle: 30,
          penumbra: 0.82,
        },
      },
    },
  },
  materials: {
    wetAsphalt: wetStreet({
      color: "#09141a",
      roughness: 0.16,
      roughnessStretch: 2.6,
      ripples: 2.2,
      puddles: 0.82,
      waves: 0.06,
      reflect: 0.92,
      speed: 1.2,
    }),
    whiteMat: { color: "#d8dce0", roughness: 0.84 },
    darkBuilding: { color: "#0c1820", roughness: 0.9 },
    farSilhouette: { color: "#183c4c", roughness: 0.95 },
    darkStone: { color: "#101e26", roughness: 0.72 },
    darkIron: { color: "#0a1218", roughness: 0.52, metalness: 0.55 },
    steel: { color: "#688290", roughness: 0.28, metalness: 0.86 },
    crosswalkWet: { color: "#324450", roughness: 0.44, opacity: 0.36 },
    trimWarm: { color: "#e6b462", emissive: "#d49438", emissive_intensity: 0.95, unlit: true },
    shopWarm: { color: "#583c1c", emissive: "#e2983c", emissive_intensity: 0.95, roughness: 0.3 },
    shopWarmDim: { color: "#342616", emissive: "#946228", emissive_intensity: 0.45, roughness: 0.36 },
    aptWarm: { color: "#886c48", emissive: "#bc8e4c", emissive_intensity: 0.48, unlit: true },
    aptCool: { color: "#4e8ca4", emissive: "#58a8c2", emissive_intensity: 0.72, unlit: true },
    tramRed: { color: "#9c282c", roughness: 0.36, metalness: 0.14 },
    tramCream: { color: "#cec4b0", roughness: 0.48 },
    tramGold: { color: "#d4a44a", roughness: 0.36, metalness: 0.58 },
    tramWindow: { color: "#8c6c38", emissive: "#d89c42", emissive_intensity: 0.65, roughness: 0.22 },
    tramHeadlight: { color: "#ffd27a", emissive: "#ffb84c", emissive_intensity: 2.6, unlit: true },
    neonCyan: { color: "#4cf8e6", emissive: "#14ead4", emissive_intensity: 3.5, unlit: true },
    neonRed: { color: "#ff3c46", emissive: "#f01e2c", emissive_intensity: 3.3, unlit: true },
    neonAmber: { color: "#f6c668", emissive: "#e29836", emissive_intensity: 2.6, unlit: true },
    warmBulb: { color: "#f8d488", emissive: "#e49c3c", emissive_intensity: 2.1, unlit: true },
    streetLamp: { color: "#d4f6ff", emissive: "#8ee0ee", emissive_intensity: 2.8, unlit: true },
    rainStreak: { color: "#98d0e2", emissive: "#6cb8ce", emissive_intensity: 0.38, unlit: true, opacity: 0.2 },
  },
  nodes,
  post: {
    exposure: 0.12,
    bloom: 0.46,
    bloom_threshold: 0.85,
    vignette: 0.4,
    tone_mapping: "agx",
    ao: ambientOcclusion({ strength: 1.0, radius: 1.2, bias: 0.04, power: 1.4, contactShadows: 0.65, contactLength: 0.8 }),
    grade: colorGrade({
      contrast: 1.24,
      saturation: 1.02,
      temperature: -0.14,
      tint: -0.04,
      shadows: "#05141c",
      highlights: "#ffe2b4",
      split: 0.34,
      splitBalance: -0.15,
      lut: "teal_noir",
      lutStrength: 0.56,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Curved left-turning tram trajectory matching original: 1.5s distant right-of-center -> 3.0s 3/4 left turn -> 4.5s exiting left!
      tramDrive: track("tram", "position", [
        key(0, [1.15, 0, -29.0]),
        key(1.5, [0.7, 0, -21.0], "ease_in_out_sine"),
        key(3.0, [-0.85, 0, -11.2], "ease_in_out_sine"),
        key(4.5, [-5.3, 0, -6.2], "ease_in_out_sine"),
        key(6.0, [-9.8, 0, -4.6], "ease_in_out_sine"),
      ]),
      tramTurn: track("tram", "rotation", [
        key(0, [0, -4, 0]),
        key(1.5, [0, -10, 0], "ease_in_out_sine"),
        key(3.0, [0, -44, 0], "ease_in_out_sine"),
        key(4.5, [0, -76, 0], "ease_in_out_sine"),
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
