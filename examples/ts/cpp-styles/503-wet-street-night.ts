import {
  defineScene,
  mesh,
  track,
  key,
  wetStreet,
  type Node,
} from "@motion-sdk/scene";

/**
 * 503 — Wet Street Night (Rainy Neon Tram)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `wetStreet()` with roughness-stretched planar reflections,
 * raindrop ripple normals, and puddle coverage reflecting neon `CAFE`, `BAR`,
 * and `HOTEL` signage plus an oncoming vintage tram on a rainy night.
 */

const nodes: Record<string, Node> = {};

// Wet asphalt street with roughness-stretched planar reflections & raindrop ripples
nodes.street = {
  mesh: mesh({ plane: { size: [34, 60] } }, { material: "wetAsphalt" }),
  transform: { position: [0, 0, -14], rotation: [-90, 0, 0] },
};
// Steel tram rails & foreground zebra stripes slightly proud of the wet surface
for (const rx of [-1.1, 1.1]) {
  nodes[`rail_${rx}`] = {
    mesh: mesh({ box: { size: [0.09, 0.03, 52] } }, { material: "steelRail" }),
    transform: { position: [rx, 0.02, -16] },
  };
}
for (let z = 0; z < 6; z++) {
  nodes[`zebra${z}`] = {
    mesh: mesh({ box: { size: [1.55, 0.02, 1.35] } }, { material: "zebraWet" }),
    transform: { position: [-6.0 + z * 2.4, 0.015, 2.2] },
  };
}

// Left & right nocturnal urban facades
for (const side of [-1, 1]) {
  const s = side < 0 ? "L" : "R";
  for (let b = 0; b < 4; b++) {
    const bz = -2.0 - b * 9.0;
    nodes[`bldg_${s}_${b}`] = {
      mesh: mesh({ box: { size: [4.5, 11 + (b % 2) * 3, 8.6] } }, { material: "darkBrick" }),
      transform: { position: [side * 8.2, 5.5, bz] },
    };
    nodes[`awning_${s}_${b}`] = {
      mesh: mesh({ box: { size: [1.8, 0.25, 8.2] } }, { material: "shopAwning" }),
      transform: { position: [side * 5.6, 3.2, bz], rotation: [0, 0, side * 14] },
    };
    // Warm shop window glow & round cafe lanterns
    nodes[`shopWin_${s}_${b}`] = {
      mesh: mesh({ box: { size: [0.15, 2.4, 6.2] } }, { material: "warmShopGlow" }),
      transform: { position: [side * 5.9, 1.5, bz] },
    };
    for (let l = 0; l < 4; l++) {
      nodes[`lantern_${s}_${b}_${l}`] = {
        mesh: mesh({ sphere: { radius: 0.14 } }, { material: l % 2 === 0 ? "neonAmber" : "neonRed" }),
        transform: { position: [side * 4.85, 2.75, bz - 2.6 + l * 1.7] },
      };
    }
  }
}

// Tall glowing neon vertical signs (`CAFE`, `OPEN`, `BAR`, `HOTEL`)
function addNeonBox(id: string, pos: [number, number, number], size: [number, number, number], mat: string) {
  nodes[`${id}Back`] = {
    mesh: mesh({ box: { size: [size[0] + 0.16, size[1] + 0.16, 0.18] } }, { material: "darkBrick" }),
    transform: { position: [pos[0], pos[1], pos[2] - 0.12] },
  };
  nodes[`${id}FrameT`] = {
    mesh: mesh({ box: { size: [size[0], 0.08, 0.12] } }, { material: mat }),
    transform: { position: [pos[0], pos[1] + size[1] * 0.5, pos[2]] },
  };
  nodes[`${id}FrameB`] = {
    mesh: mesh({ box: { size: [size[0], 0.08, 0.12] } }, { material: mat }),
    transform: { position: [pos[0], pos[1] - size[1] * 0.5, pos[2]] },
  };
  nodes[`${id}FrameL`] = {
    mesh: mesh({ box: { size: [0.08, size[1], 0.12] } }, { material: mat }),
    transform: { position: [pos[0] - size[0] * 0.5, pos[1], pos[2]] },
  };
  nodes[`${id}FrameR`] = {
    mesh: mesh({ box: { size: [0.08, size[1], 0.12] } }, { material: mat }),
    transform: { position: [pos[0] + size[0] * 0.5, pos[1], pos[2]] },
  };
}

addNeonBox("cafeSign", [-4.05, 4.35, -5.2], [0.95, 2.7, 0.1], "neonAmber");
nodes.cafeText = {
  text: { content: "C\nA\nF\nE", size: 0.44, material: "neonAmber", font: "space_grotesk" },
  transform: { position: [-4.05, 4.35, -5.08] },
};

addNeonBox("openSign", [-3.55, 3.65, -9.8], [0.85, 2.1, 0.1], "neonCyan");
addNeonBox("barSign", [3.95, 4.15, -7.8], [0.95, 2.35, 0.1], "neonRed");
nodes.barText = {
  text: { content: "B\nA\nR", size: 0.48, material: "neonRed", font: "space_grotesk" },
  transform: { position: [3.95, 4.15, -7.68] },
};

addNeonBox("hotelSign", [4.45, 4.35, -4.4], [1.05, 3.1, 0.1], "neonCyan");
nodes.hotelText = {
  text: { content: "H\nO\nT\nE\nL", size: 0.44, material: "neonCyan", font: "space_grotesk" },
  transform: { position: [4.45, 4.35, -4.28] },
};

// Glowing red traffic signal & cool overhead streetlamps
nodes.redSignal = {
  mesh: mesh({ sphere: { radius: 0.28 } }, { material: "neonRed" }),
  transform: { position: [4.55, 4.85, -6.4] },
};
for (const [lx, ly, lz] of [
  [4.3, 7.6, -4.5],
  [-4.4, 7.4, -7.5],
  [3.6, 7.0, -16.5],
] as const) {
  nodes[`lamp_${lx}_${lz}`] = {
    mesh: mesh({ sphere: { radius: 0.35 } }, { material: "streetLamp" }),
    transform: { position: [lx, ly, lz], scale: [1.5, 0.4, 1.0] },
  };
}

// Distant rainy apartment skyline with lit windows
nodes.skyline = {
  mesh: mesh({ box: { size: [26, 18, 1.5] } }, { material: "skylineDark" }),
  transform: { position: [0, 9.0, -34] },
};
for (let w = 0; w < 14; w++) {
  nodes[`skyWin${w}`] = {
    mesh: mesh({ box: { size: [0.42, 0.62, 0.1] } }, { material: "warmShopGlow" }),
    transform: { position: [-6.5 + (w % 7) * 2.1, 5.8 + Math.floor(w / 7) * 2.4 + (w % 3) * 0.6, -33.1] },
  };
}

// --- Vintage Cream & Crimson Streetcar Tram ("7 CENTRAL") ---
nodes.tram = { transform: { position: [-0.45, 0.0, -7.4], rotation: [0, 15, 0] } };
nodes.tramLower = {
  parent: "tram",
  mesh: mesh({ rounded_box: { size: [2.75, 1.55, 8.8], radius: 0.18 } }, { material: "tramRed" }),
  transform: { position: [0, 1.12, 0] },
};
nodes.tramUpper = {
  parent: "tram",
  mesh: mesh({ rounded_box: { size: [2.68, 1.65, 8.6], radius: 0.16 } }, { material: "tramCream" }),
  transform: { position: [0, 2.55, 0] },
};
nodes.tramRoof = {
  parent: "tram",
  mesh: mesh({ rounded_box: { size: [2.5, 0.36, 8.4], radius: 0.16 } }, { material: "darkBrick" }),
  transform: { position: [0, 3.45, 0] },
};
nodes.tramFrontGlass = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.25, 1.25, 0.12] } }, { material: "tramGlass" }),
  transform: { position: [0, 2.52, 4.32] },
};
nodes.tramDestBox = {
  parent: "tram",
  mesh: mesh({ box: { size: [1.85, 0.34, 0.15] } }, { material: "darkBrick" }),
  transform: { position: [0, 3.24, 4.34] },
};
nodes.tramDestText = {
  parent: "tram",
  text: { content: "7 CENTRAL", size: 0.22, material: "neonAmber", font: "jetbrains_mono" },
  transform: { position: [0, 3.24, 4.44] },
};
// Beaming warm headlight + twin amber marker lamps
nodes.headlight = {
  parent: "tram",
  mesh: mesh({ sphere: { radius: 0.34 } }, { material: "headlightGlow" }),
  transform: { position: [0, 1.22, 4.42], scale: [1, 1, 0.45] },
};
for (const side of [-1, 1]) {
  nodes[`marker${side > 0 ? "R" : "L"}`] = {
    parent: "tram",
    mesh: mesh({ sphere: { radius: 0.13 } }, { material: "neonAmber" }),
    transform: { position: [side * 0.96, 1.25, 4.42] },
  };
}
// Lit passenger side windows
for (let sw = 0; sw < 5; sw++) {
  nodes[`sideWinR${sw}`] = {
    parent: "tram",
    mesh: mesh({ box: { size: [0.1, 1.08, 1.15] } }, { material: "tramGlass" }),
    transform: { position: [1.35, 2.55, 2.8 - sw * 1.45] },
  };
}
// Roof pantograph & overhead catenary wires
nodes.pantoA = {
  parent: "tram",
  mesh: mesh({ cylinder: { radius: 0.035, height: 1.8, segments: 6 } }, { material: "darkBrick" }),
  transform: { position: [0, 4.2, 1.6], rotation: [26, 0, 0] },
};
nodes.pantoB = {
  parent: "tram",
  mesh: mesh({ cylinder: { radius: 0.035, height: 1.8, segments: 6 } }, { material: "darkBrick" }),
  transform: { position: [0, 4.2, 0.4], rotation: [-26, 0, 0] },
};

// Falling rain streaks
nodes.rain = { transform: { position: [0, 4.0, 0] } };
for (let r = 0; r < 24; r++) {
  const rx = -6.5 + ((r * 3.7) % 13.0);
  const ry = ((r * 2.3) % 7.5) - 2.0;
  const rz = 2.0 - ((r * 2.9) % 12.0);
  nodes[`rainDrop${r}`] = {
    parent: "rain",
    mesh: mesh({ cylinder: { radius: 0.012, height: 0.72, segments: 4 } }, { material: "rainStreak" }),
    transform: { position: [rx, ry, rz], rotation: [0, 0, -6] },
  };
}

export default defineScene({
  camera: {
    position: [0.0, 2.15, 7.6],
    target: [0.0, 2.0, -7.5],
    fov: 42,
  },
  environment: {
    background: { solid: "#08121c" },
    fog: { color: "#0b1a28", density: 0.032 },
  },
  lighting: {
    rig: "moonlight",
    rig_intensity: 0.45,
    lights: {
      moon: {
        directional: {
          direction: [0.25, -0.7, -0.65],
          color: "#4a82b4",
          intensity: 0.85,
        },
      },
      tramBeam: {
        point: {
          position: [-0.35, 1.5, -2.5],
          color: "#ffe2a0",
          intensity: 12.0,
          range: 18,
        },
      },
      hotelGlow: {
        point: {
          position: [4.5, 4.2, -3.5],
          color: "#24ffcf",
          intensity: 8.5,
          range: 14,
        },
      },
      barGlow: {
        point: {
          position: [3.8, 3.8, -7.8],
          color: "#ff2a38",
          intensity: 7.5,
          range: 14,
        },
      },
    },
  },
  materials: {
    wetAsphalt: wetStreet({
      color: "#0b1118",
      roughness: 0.1,
      roughnessStretch: 2.3,
      ripples: 1.25,
      puddles: 0.8,
      waves: 0.05,
      reflect: 1.0,
      speed: 1.15,
    }),
    steelRail: { color: "#788ea0", roughness: 0.22, metalness: 0.9 },
    zebraWet: { color: "#3d4a58", roughness: 0.25 },
    darkBrick: { color: "#121a22", roughness: 0.88 },
    skylineDark: { color: "#0e1d2c", roughness: 0.95 },
    shopAwning: { color: "#582422", roughness: 0.8 },
    warmShopGlow: { color: "#342416", emissive: "#523012", emissive_intensity: 0.35 },
    tramRed: { color: "#9c242c", roughness: 0.38, metalness: 0.15 },
    tramCream: { color: "#c8beaa", roughness: 0.45 },
    tramGlass: { color: "#4e3c24", emissive: "#7c5220", emissive_intensity: 0.52 },
    headlightGlow: { color: "#fff8d8", emissive: "#ffe498", emissive_intensity: 4.5 },
    neonAmber: { color: "#ffe6a6", emissive: "#ffbe4c", emissive_intensity: 3.4 },
    neonCyan: { color: "#8cffea", emissive: "#14f4cc", emissive_intensity: 3.8 },
    neonRed: { color: "#ff727c", emissive: "#ff1c2c", emissive_intensity: 3.8 },
    streetLamp: { color: "#e8f8ff", emissive: "#c6eeff", emissive_intensity: 3.2 },
    rainStreak: { color: "#8ab0c8", emissive: "#6c98b4", emissive_intensity: 0.65, opacity: 0.45 },
  },
  nodes,
  post: {
    exposure: 1.05,
    bloom: 0.48,
    bloom_threshold: 0.85,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      tramRoll: track("tram", "position", [
        key(0, [-0.55, 0.0, -11.5]),
        key(3.0, [-0.35, 0.0, -7.2], "ease_in_out_sine"),
        key(6.0, [-0.15, 0.0, -3.5], "ease_in_out_sine"),
      ]),
      rainFall: track("rain", "position", [
        key(0, [0, 5.2, 0]),
        key(1.5, [-0.4, 0.4, 0]),
        key(1.51, [0, 5.2, 0]),
        key(3.0, [-0.4, 0.4, 0]),
        key(3.01, [0, 5.2, 0]),
        key(4.5, [-0.4, 0.4, 0]),
        key(4.51, [0, 5.2, 0]),
        key(6.0, [-0.4, 0.4, 0]),
      ]),
    },
  },
});
