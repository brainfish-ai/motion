import {
  defineScene,
  mesh,
  track,
  key,
  wetStreet,
  type Node,
} from "@motion-sdk/scene";

/**
 * 503 — Wet Street Night (Rain-Soaked Neon Tram Avenue)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `wetStreet()` roughness-stretched planar reflections, raindrop
 * ripples, and dark glossy puddles mirroring neon signage (`CAFE`, `OPEN`,
 * `BAR`, `HOTEL`, `LOBBY`), warm shopfronts, and an approaching vintage tram
 * through misty midnight rain.
 */

const nodes: Record<string, Node> = {};

// Wet reflective midnight asphalt road (planar reflections + puddles + ripples)
nodes.wetRoad = {
  mesh: mesh({ plane: { size: [18, 64] } }, { material: "wetAsphalt" }),
  transform: { position: [0, 0, -16], rotation: [-90, 0, 0] },
};
// Steel tram rails embedded along the street
for (const rx of [-1.08, 1.08]) {
  nodes[`rail_${rx > 0 ? "R" : "L"}`] = {
    mesh: mesh({ box: { size: [0.07, 0.025, 58] } }, { material: "steel" }),
    transform: { position: [rx, 0.015, -18] },
  };
}
// Worn wet zebra crosswalk stripes (slightly translucent/darkened so puddles gleam over them)
for (let c = 0; c < 6; c++) {
  nodes[`crosswalk_${c}`] = {
    mesh: mesh({ box: { size: [1.05, 0.012, 1.9] } }, { material: "crosswalkWet" }),
    transform: { position: [-4.5 + c * 1.8, 0.008, -1.6] },
  };
}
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

// Multi-storey dark urban facades on both sides with lit shopfront grids, awnings, and upper apartment windows
for (const side of [-1, 1] as const) {
  const tag = side < 0 ? "L" : "R";
  const bx = side * 8.4;
  // Main tall dark facade backing
  nodes[`bldgMain_${tag}`] = {
    mesh: mesh({ box: { size: [3.2, 18.0, 56] } }, { material: "darkBuilding" }),
    transform: { position: [bx + side * 1.2, 9.0, -20] },
  };
  // Ground-floor shopfront fascia cornice with gold edge strip
  nodes[`fascia_${tag}`] = {
    mesh: mesh({ box: { size: [0.55, 0.65, 48] } }, { material: "darkIron" }),
    transform: { position: [bx - side * 0.45, 3.65, -18] },
  };
  nodes[`fasciaTrim_${tag}`] = {
    mesh: mesh({ box: { size: [0.6, 0.08, 48] } }, { material: "neonAmber" }),
    transform: { position: [bx - side * 0.45, 3.96, -18] },
  };
  // Ground-floor warm glowing shop windows divided by dark iron mullions
  for (let b = 0; b < 8; b++) {
    const wz = -2.2 - b * 4.6;
    nodes[`shopGlass_${tag}_${b}`] = {
      mesh: mesh({ box: { size: [0.16, 2.55, 3.6] } }, { material: b % 3 === 1 ? "shopWarmDim" : "shopWarm" }),
      transform: { position: [bx - side * 0.35, 1.55, wz] },
    };
    // Vertical dark mullions creating authentic gridded shop windows
    for (let m = 0; m < 4; m++) {
      nodes[`mull_${tag}_${b}_${m}`] = {
        mesh: mesh({ box: { size: [0.22, 2.65, 0.14] } }, { material: "darkIron" }),
        transform: { position: [bx - side * 0.36, 1.55, wz - 1.5 + m * 1.0] },
      };
    }
    // Warm awning above shopfront
    nodes[`awning_${tag}_${b}`] = {
      mesh: mesh({ box: { size: [1.35, 0.14, 3.8] } }, { material: b % 2 === 0 ? "awningRed" : "darkIron" }),
      transform: { position: [bx - side * 0.95, 3.12, wz], rotation: [0, 0, side * 18] },
    };
    // Glowing row of round café bulbs under the awning!
    for (let lb = 0; lb < 4; lb++) {
      nodes[`cafeBulb_${tag}_${b}_${lb}`] = {
        mesh: mesh({ sphere: { radius: 0.11, segments: 8 } }, { material: "warmBulb" }),
        transform: { position: [bx - side * 1.45, 2.92, wz - 1.35 + lb * 0.9] },
      };
    }
  }
  // Upper-floor apartment windows (mix of warm lit, cool blue-teal lit, and dark!)
  for (let floor = 0; floor < 3; floor++) {
    for (let w = 0; w < 9; w++) {
      const wz = -2.0 - w * 4.2;
      const hash = (floor * 7 + w * 3 + (side > 0 ? 1 : 0)) % 5;
      if (hash === 0 || hash === 3) continue; // keep some windows dark for realism
      const wmat = hash === 1 ? "aptWarm" : hash === 2 ? "aptCool" : "shopWarmDim";
      nodes[`aptWin_${tag}_${floor}_${w}`] = {
        mesh: mesh({ box: { size: [0.16, 1.35, 1.05] } }, { material: wmat }),
        transform: { position: [bx - side * 0.35, 5.6 + floor * 2.55, wz] },
      };
    }
  }
  // Streetlamp poles with overhead bright sodium/cool-white lamps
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

// Distant moody cross-street skyscraper silhouette & lit windows looming through the blue rain mist
nodes.farTower = {
  mesh: mesh({ box: { size: [18, 22, 4] } }, { material: "darkBuilding" }),
  transform: { position: [0, 11, -46] },
};
for (let r = 0; r < 6; r++) {
  for (let c = 0; c < 8; c++) {
    if ((r * 5 + c * 3) % 3 !== 0) continue;
    nodes[`farWin_${r}_${c}`] = {
      mesh: mesh({ box: { size: [0.6, 0.8, 0.2] } }, { material: (r + c) % 2 === 0 ? "aptCool" : "aptWarm" }),
      transform: { position: [-5.6 + c * 1.6, 5.5 + r * 2.1, -43.8] },
    };
  }
}

// Overhead tram catenary cables & cross-wires silhouetted against the misty sky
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

// Crisp vertical glowing neon signs matching the original's iconic layout & colours!
function addVerticalNeonSign(
  id: string,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  letters: string,
  mat: string,
) {
  nodes[`${id}_back`] = {
    mesh: mesh({ box: { size: [w * 0.9, h * 0.96, 0.14] } }, { material: "darkIron" }),
    transform: { position: [x, y, z - 0.1] },
  };
  nodes[`${id}_L`] = { mesh: mesh({ box: { size: [0.075, h, 0.075] } }, { material: mat }), transform: { position: [x - w / 2, y, z] } };
  nodes[`${id}_R`] = { mesh: mesh({ box: { size: [0.075, h, 0.075] } }, { material: mat }), transform: { position: [x + w / 2, y, z] } };
  nodes[`${id}_T`] = { mesh: mesh({ box: { size: [w, 0.075, 0.075] } }, { material: mat }), transform: { position: [x, y + h / 2, z] } };
  nodes[`${id}_B`] = { mesh: mesh({ box: { size: [w, 0.075, 0.075] } }, { material: mat }), transform: { position: [x, y - h / 2, z] } };
  const step = (h * 0.78) / Math.max(letters.length, 1);
  for (let i = 0; i < letters.length; i++) {
    nodes[`${id}_ch_${i}`] = {
      text: {
        content: letters[i],
        size: step * 0.8,
        depth: 0.05,
        material: mat,
        align: "center",
      },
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

// Horizontal shopfront neon labels (`CAFE 72` left, `LOBBY` right)
nodes.signCafe72 = {
  text: { content: "CAFE 72", size: 0.48, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [-6.6, 3.62, -6.2], rotation: [0, 82, 0] },
};
nodes.signLobby = {
  text: { content: "LOBBY", size: 0.52, depth: 0.04, material: "neonAmber", align: "center" },
  transform: { position: [6.6, 3.62, -6.8], rotation: [0, -82, 0] },
};
// Glowing red traffic signal beside BAR
nodes.trafficPost = {
  mesh: mesh({ box: { size: [0.34, 0.95, 0.28] } }, { material: "darkIron" }),
  transform: { position: [3.95, 4.75, -11.4] },
};
nodes.trafficRed = {
  mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "neonRed" }),
  transform: { position: [3.95, 4.95, -11.24] },
};

// Detailed Vintage Streetcar Tram ("7 CENTRAL") approaching smoothly down the center tracks!
nodes.tram = { transform: { position: [-0.95, 0, -13.5], rotation: [0, 8, 0] } };
nodes.tramBogie = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.0, 0.52, 7.6] } }, { material: "darkIron" }),
  transform: { position: [0, 0.3, 0] },
};
nodes.tramLower = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.36, 1.28, 8.6] } }, { material: "tramRed" }),
  transform: { position: [0, 1.08, 0] },
};
nodes.tramBelt = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.42, 0.14, 8.66] } }, { material: "tramGold" }),
  transform: { position: [0, 1.72, 0] },
};
nodes.tramUpperFrame = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.32, 1.38, 8.5] } }, { material: "tramCream" }),
  transform: { position: [0, 2.42, 0] },
};
// Warm glowing interior windows along front & both sides of the tram
nodes.tramFrontGlass = {
  parent: "tram",
  mesh: mesh({ box: { size: [1.96, 0.98, 0.14] } }, { material: "tramWindow" }),
  transform: { position: [0, 2.42, 4.24] },
};
for (const mx of [-0.65, 0.0, 0.65]) {
  nodes[`tramFrontMull_${mx}`] = {
    parent: "tram",
    mesh: mesh({ box: { size: [0.09, 1.04, 0.18] } }, { material: "tramCream" }),
    transform: { position: [mx, 2.42, 4.25] },
  };
}
for (let sw = 0; sw < 6; sw++) {
  nodes[`tramSideWin_${sw}`] = {
    parent: "tram",
    mesh: mesh({ box: { size: [2.38, 0.96, 0.98] } }, { material: "tramWindow" }),
    transform: { position: [0, 2.42, -3.1 + sw * 1.24] },
  };
}
// Curved dark tram roof + destination box ("7 CENTRAL") + wire pantograph
nodes.tramRoof = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.22, 0.34, 8.3] } }, { material: "darkIron" }),
  transform: { position: [0, 3.24, 0] },
};
nodes.tramSignBox = {
  parent: "tram",
  mesh: mesh({ box: { size: [1.56, 0.38, 0.28] } }, { material: "darkIron" }),
  transform: { position: [0, 3.16, 4.24] },
};
nodes.tramDestText = {
  parent: "tram",
  text: { content: "7 CENTRAL", size: 0.24, depth: 0.03, material: "neonAmber", align: "center" },
  transform: { position: [0, 3.12, 4.4] },
};
// Pantograph diamond reaching up to the overhead wire
nodes.pantoL = {
  parent: "tram",
  mesh: mesh({ box: { size: [0.06, 1.6, 0.06] } }, { material: "darkIron" }),
  transform: { position: [-0.45, 4.1, 1.6], rotation: [24, 0, 12] },
};
nodes.pantoR = {
  parent: "tram",
  mesh: mesh({ box: { size: [0.06, 1.6, 0.06] } }, { material: "darkIron" }),
  transform: { position: [0.45, 4.1, 1.6], rotation: [24, 0, -12] },
};
nodes.pantoTop = {
  parent: "tram",
  mesh: mesh({ box: { size: [1.5, 0.06, 0.08] } }, { material: "darkIron" }),
  transform: { position: [0, 5.15, 1.3] },
};
// Glowing central tram headlight + twin lower warm marker lights + bumper
nodes.tramBumper = {
  parent: "tram",
  mesh: mesh({ box: { size: [2.24, 0.16, 0.22] } }, { material: "darkIron" }),
  transform: { position: [0, 0.56, 4.38] },
};
nodes.tramHeadlight = {
  parent: "tram",
  mesh: mesh({ sphere: { radius: 0.24, segments: 12 } }, { material: "tramHeadlight" }),
  transform: { position: [0, 1.15, 4.32] },
};
nodes.tramLampL = {
  parent: "tram",
  mesh: mesh({ sphere: { radius: 0.11, segments: 10 } }, { material: "warmBulb" }),
  transform: { position: [-0.82, 0.98, 4.32] },
};
nodes.tramLampR = {
  parent: "tram",
  mesh: mesh({ sphere: { radius: 0.11, segments: 10 } }, { material: "warmBulb" }),
  transform: { position: [0.82, 0.98, 4.32] },
};

// Dense multi-layered slanted falling rain streaks (110 streaks in 3 sheets!)
for (let layer = 0; layer < 3; layer++) {
  nodes[`rainSheet_${layer}`] = { transform: { position: [0, 0, 0] } };
}
for (let r = 0; r < 108; r++) {
  const layer = r % 3;
  const rx = ((r * 37) % 100) / 100 * 14.0 - 7.0;
  const ry = ((r * 53) % 100) / 100 * 10.5 + 0.5;
  const rz = -1.5 - ((r * 29) % 100) / 100 * 24.0;
  const len = 0.55 + (r % 4) * 0.18;
  nodes[`rain_${r}`] = {
    parent: `rainSheet_${layer}`,
    mesh: mesh({ box: { size: [0.018, len, 0.018] } }, { material: "rainStreak" }),
    transform: { position: [rx, ry, rz], rotation: [0, 0, 8] },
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
      linear_gradient: { from: "#050d16", to: "#122c3c", angle: 180 },
    },
    fog: {
      color: "#0c2534",
      density: 0.032,
    },
  },
  lighting: {
    rig: "moonlight",
    rig_intensity: 0.08,
    lights: {
      moonMist: {
        directional: {
          direction: [0.15, -0.7, -0.7],
          color: "#528eb4",
          intensity: 0.45,
        },
      },
      hotelGlow: {
        point: {
          position: [4.2, 4.6, -7.8],
          color: "#2cf5d4",
          intensity: 9.5,
          range: 18,
        },
      },
      barGlow: {
        point: {
          position: [4.1, 4.2, -12.4],
          color: "#ff2a3c",
          intensity: 8.5,
          range: 16,
        },
      },
      cafeGlow: {
        point: {
          position: [-4.4, 4.2, -10.5],
          color: "#ffb444",
          intensity: 9.0,
          range: 18,
        },
      },
      tramBeam: {
        point: {
          position: [-0.4, 1.4, -8.5],
          color: "#ffe4a8",
          intensity: 12.0,
          range: 20,
        },
      },
    },
  },
  materials: {
    wetAsphalt: wetStreet({
      color: "#0a0f16",
      roughness: 0.1,
      roughnessStretch: 2.35,
      ripples: 1.55,
      puddles: 0.88,
      waves: 0.05,
      reflect: 1.0,
      speed: 1.15,
    }),
    darkBuilding: { color: "#0b131c", roughness: 0.92 },
    darkStone: { color: "#121a22", roughness: 0.72 },
    darkIron: { color: "#0c1118", roughness: 0.55, metalness: 0.5 },
    steel: { color: "#768898", roughness: 0.25, metalness: 0.92 },
    crosswalkWet: { color: "#44505c", roughness: 0.5, opacity: 0.34 },
    awningRed: { color: "#421818", roughness: 0.85 },
    shopWarm: { color: "#3b2c1a", emissive: "#b8742c", emissive_intensity: 0.32, roughness: 0.3 },
    shopWarmDim: { color: "#1c1814", emissive: "#644420", emissive_intensity: 0.16, roughness: 0.35 },
    aptWarm: { color: "#685840", emissive: "#9a7442", emissive_intensity: 0.32, unlit: true },
    aptCool: { color: "#345468", emissive: "#386884", emissive_intensity: 0.35, unlit: true },
    tramRed: { color: "#8c1e22", roughness: 0.38, metalness: 0.12 },
    tramCream: { color: "#cfc2a6", roughness: 0.48 },
    tramGold: { color: "#d6a03c", roughness: 0.36, metalness: 0.6 },
    tramWindow: { color: "#765d3a", emissive: "#d89c4a", emissive_intensity: 0.38, roughness: 0.2 },
    tramHeadlight: { color: "#fff8dc", emissive: "#ffebaa", emissive_intensity: 4.8, unlit: true },
    neonCyan: { color: "#58ffea", emissive: "#1cf0d8", emissive_intensity: 3.4, unlit: true },
    neonRed: { color: "#ff404c", emissive: "#ff1c2c", emissive_intensity: 3.4, unlit: true },
    neonAmber: { color: "#ffd470", emissive: "#ffaa2c", emissive_intensity: 2.6, unlit: true },
    warmBulb: { color: "#ffe49c", emissive: "#ffba48", emissive_intensity: 2.0, unlit: true },
    streetLamp: { color: "#dff6ff", emissive: "#a8e6ff", emissive_intensity: 3.0, unlit: true },
    rainStreak: { color: "#a4d4e8", emissive: "#7ebad4", emissive_intensity: 0.55, unlit: true, opacity: 0.36 },
  },
  nodes,
  post: {
    exposure: 0.72,
    bloom: 0.46,
    bloom_threshold: 0.9,
    vignette: 0.42,
    grade: {
      contrast: 1.18,
      saturation: 1.1,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      tramDrive: track("tram", "position", [
        key(0, [-0.55, 0, -24.0]),
        key(3.0, [-0.95, 0, -13.5]),
        key(6.0, [-1.35, 0, -6.5]),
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
