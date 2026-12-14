import {
  defineScene,
  mesh,
  track,
  key,
  tiltShift,
  type Node,
} from "@motion-sdk/scene";

/**
 * 271 — Tilt-Shift Miniatures (Market Street Cyclists & Spilled Oranges)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `tiltShift()` miniature depth of field (`post.dof` with steep
 * tilted optical blur plane) turning a sunlit European market street with
 * striped awnings, textured stalls, zebra crosswalk, spilled oranges, and a
 * busy stream of cyclists casting crisp afternoon shadows into a photographed
 * real-world miniature.
 */

const nodes: Record<string, Node> = {};

// Street tilted at a gentle photographic diagonal matching the original framing
nodes.street = { transform: { position: [0, 0, 0], rotation: [0, -13, 0] } };

// Warm weathered grey-taupe asphalt + stone curbs & sidewalks
nodes.road = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.2, 8.6] } }, { material: "asphalt" }),
  transform: { position: [0, -0.1, 0] },
};
// Subtle longitudinal wear tracks in the asphalt for photographic texture
for (const [tz, tw, tag] of [
  [-2.0, 1.4, "a"],
  [1.9, 1.5, "b"],
] as const) {
  nodes[`asphaltWear_${tag}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [36, 0.01, tw] } }, { material: "asphaltDark" }),
    transform: { position: [0, 0.006, tz] },
  };
}
nodes.curbTop = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.22, 0.34] } }, { material: "curbStone" }),
  transform: { position: [0, 0.06, -4.45] },
};
nodes.curbBot = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.22, 0.34] } }, { material: "curbStone" }),
  transform: { position: [0, 0.06, 4.45] },
};
nodes.walkTop = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.28, 6.4] } }, { material: "sidewalk" }),
  transform: { position: [0, 0.02, -7.8] },
};
nodes.walkBot = {
  parent: "street",
  mesh: mesh({ box: { size: [38, 0.28, 6.8] } }, { material: "sidewalk" }),
  transform: { position: [0, 0.02, 7.9] },
};

// Weathered warm-white zebra crosswalk stripes in the sharp center band
for (let z = 0; z < 8; z++) {
  nodes[`zebra${z}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [3.3, 0.024, 0.62] } }, { material: "roadWhite" }),
    transform: { position: [-3.4, 0.015, -3.55 + z * 1.02] },
  };
}
// Dashed lane centerline
for (let d = -9; d <= 10; d++) {
  if (d >= -3 && d <= -1) continue;
  nodes[`dash${d}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [0.95, 0.022, 0.13] } }, { material: "roadWhite" }),
    transform: { position: [d * 1.75, 0.015, 0.05] },
  };
}

// Top-edge market stalls with striped awnings, wooden produce stalls & piled fruit/veg crates
const stallColorsTop = ["stallYellow", "stallTeal", "stallBlue", "stallPink", "stallOrange", "stallGreen"];
const produceMats = ["stallRed", "stallGreen", "orangeFruit", "stallYellow", "stallPink"] as const;
stallColorsTop.forEach((mat, si) => {
  const sx = -10.4 + si * 4.15;
  // Wooden stall counter & lower crates
  nodes[`stallCounterTop_${si}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [3.6, 1.05, 1.6] } }, { material: "woodCrate" }),
    transform: { position: [sx, 0.68, -5.6] },
  };
  nodes[`stallBackTop_${si}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [3.6, 2.3, 0.3] } }, { material: "woodDark" }),
    transform: { position: [sx, 1.3, -6.9] },
  };
  // Three packed produce bins in front of each stall
  for (let b = 0; b < 3; b++) {
    nodes[`binTop_${si}_${b}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [1.05, 0.42, 0.86] } }, { material: produceMats[(si + b) % 5] }),
      transform: { position: [sx - 1.15 + b * 1.15, 1.15, -5.15] },
    };
  }
  // Striped sloped canopy + scalloped front valance
  for (let st = 0; st < 8; st++) {
    nodes[`awnTop_${si}_${st}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [0.45, 0.12, 2.95] } }, { material: st % 2 === 0 ? mat : "awningCream" }),
      transform: { position: [sx - 1.58 + st * 0.45, 2.48, -6.0], rotation: [19, 0, 0] },
    };
    nodes[`valTop_${si}_${st}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [0.45, 0.32, 0.08] } }, { material: st % 2 === 0 ? mat : "awningCream" }),
      transform: { position: [sx - 1.58 + st * 0.45, 1.9, -4.64] },
    };
  }
});

// Bottom-edge market awnings + foreground terracotta roof tiles (deeply blurred by tilt-shift!)
const stallColorsBot = ["stallGreen", "stallOrange", "stallRed", "stallYellow", "stallBlue"];
stallColorsBot.forEach((mat, si) => {
  const sx = -9.6 + si * 4.8;
  nodes[`roofBot_${si}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [4.75, 1.9, 4.4] } }, { material: "terracotta" }),
    transform: { position: [sx, 2.55, 8.9], rotation: [-10, 0, 0] },
  };
  // Roof tile ribs for warm terracotta texture under heavy bokeh
  for (let r = 0; r < 5; r++) {
    nodes[`roofRib_${si}_${r}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [0.22, 0.16, 4.3] } }, { material: "terracottaDark" }),
      transform: { position: [sx - 1.9 + r * 0.95, 3.55, 8.9], rotation: [-10, 0, 0] },
    };
  }
  for (let st = 0; st < 9; st++) {
    nodes[`awnBot_${si}_${st}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [0.51, 0.12, 2.5] } }, { material: st % 2 === 0 ? mat : "awningCream" }),
      transform: { position: [sx - 2.04 + st * 0.51, 2.25, 5.75], rotation: [-18, 0, 0] },
    };
  }
});

// Fallen cyclist beside tipped wooden crate & 28 spilled oranges across the crosswalk!
nodes.fallenRider = {
  parent: "street",
  transform: { position: [-3.4, 0.22, -0.35], rotation: [0, 22, 0] },
};
nodes.fallenTorso = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.2, length: 0.55 } }, { material: "stallYellow" }),
  transform: { position: [0, 0.05, 0], rotation: [0, 0, 78] },
};
nodes.fallenLegs = {
  parent: "fallenRider",
  mesh: mesh({ capsule: { radius: 0.13, length: 0.58 } }, { material: "riderPants" }),
  transform: { position: [-0.45, 0.02, 0.15], rotation: [15, 0, 82] },
};
nodes.fallenHead = {
  parent: "fallenRider",
  mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "skin" }),
  transform: { position: [0.42, 0.1, -0.05] },
};
nodes.fallenHair = {
  parent: "fallenRider",
  mesh: mesh({ sphere: { radius: 0.21, segments: 10 } }, { material: "woodDark" }),
  transform: { position: [0.46, 0.14, -0.08] },
};
nodes.spilledCrate = {
  parent: "street",
  mesh: mesh({ box: { size: [0.95, 0.54, 0.68] } }, { material: "woodCrate" }),
  transform: { position: [-3.05, 0.3, 0.38], rotation: [16, 26, -30] },
};

const orangeCoords: Array<[number, number]> = [
  [-2.5, -0.25], [-2.2, 0.08], [-1.9, -0.18], [-2.3, 0.52], [-1.6, 0.35],
  [-1.95, 0.78], [-2.55, 0.92], [-1.4, 0.85], [-1.75, 1.18], [-2.18, 1.32],
  [-2.75, 1.05], [-1.25, 1.35], [-1.6, 1.62], [-2.05, 1.72], [-2.42, 1.56],
  [-2.9, 1.44], [-1.85, 0.12], [-1.35, -0.05], [-2.6, 0.22], [-2.85, 0.78],
  [-1.1, 0.62], [-1.52, 1.02], [-2.28, 1.92], [-1.82, 2.02], [-2.65, 1.88],
  [-3.15, 1.25], [-1.38, 1.88], [-2.1, -0.5],
];
orangeCoords.forEach(([ox, oz], oi) => {
  nodes[`orange_${oi}`] = {
    parent: "street",
    mesh: mesh({ sphere: { radius: 0.125, segments: 10 } }, { material: "orangeFruit" }),
    transform: { position: [ox, 0.125, oz] },
  };
});

// Articulated cyclist builder (realistic bike geometry, wheels, handlebars, bent torso, limbs, helmet)
function addCyclist(
  id: string,
  x: number,
  z: number,
  yawDeg: number,
  shirtMat: string,
  frameMat: string,
  helmetMat: string,
) {
  nodes[id] = { parent: "street", transform: { position: [x, 0, z], rotation: [0, yawDeg, 0] } };
  // Thin front & rear bicycle tires + metallic hubs
  nodes[`${id}_wB`] = {
    parent: id,
    mesh: mesh({ torus: { radius: 0.36, tube: 0.042 } }, { material: "tireBlack" }),
    transform: { position: [-0.56, 0.38, 0] },
  };
  nodes[`${id}_rimB`] = {
    parent: id,
    mesh: mesh({ torus: { radius: 0.31, tube: 0.018 } }, { material: "silver" }),
    transform: { position: [-0.56, 0.38, 0] },
  };
  nodes[`${id}_wF`] = {
    parent: id,
    mesh: mesh({ torus: { radius: 0.36, tube: 0.042 } }, { material: "tireBlack" }),
    transform: { position: [0.58, 0.38, 0] },
  };
  nodes[`${id}_rimF`] = {
    parent: id,
    mesh: mesh({ torus: { radius: 0.31, tube: 0.018 } }, { material: "silver" }),
    transform: { position: [0.58, 0.38, 0] },
  };
  // Diamond bicycle frame + front fork + handlebars
  nodes[`${id}_topTube`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.032, height: 0.96, segments: 6 } }, { material: frameMat }),
    transform: { position: [-0.02, 0.72, 0], rotation: [0, 0, 82] },
  };
  nodes[`${id}_downTube`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.032, height: 0.88, segments: 6 } }, { material: frameMat }),
    transform: { position: [0.16, 0.56, 0], rotation: [0, 0, 46] },
  };
  nodes[`${id}_seatTube`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.032, height: 0.72, segments: 6 } }, { material: frameMat }),
    transform: { position: [-0.28, 0.64, 0], rotation: [0, 0, 14] },
  };
  nodes[`${id}_fork`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.028, height: 0.68, segments: 6 } }, { material: frameMat }),
    transform: { position: [0.48, 0.66, 0], rotation: [0, 0, 18] },
  };
  nodes[`${id}_bars`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.026, height: 0.58, segments: 6 } }, { material: "silver" }),
    transform: { position: [0.4, 0.98, 0], rotation: [90, 0, 0] },
  };
  // Bent-forward cyclist: legs, torso, arms reaching to handlebars, head & helmet
  nodes[`${id}_legL`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.08, length: 0.44 } }, { material: "riderPants" }),
    transform: { position: [-0.14, 0.64, 0.14], rotation: [0, 0, -24] },
  };
  nodes[`${id}_legR`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.08, length: 0.44 } }, { material: "riderPants" }),
    transform: { position: [-0.22, 0.58, -0.14], rotation: [0, 0, 14] },
  };
  nodes[`${id}_torso`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.19, length: 0.52 } }, { material: shirtMat }),
    transform: { position: [-0.1, 1.18, 0], rotation: [0, 0, -34] },
  };
  nodes[`${id}_armL`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.065, length: 0.42 } }, { material: shirtMat }),
    transform: { position: [0.22, 1.14, 0.19], rotation: [12, 0, 56] },
  };
  nodes[`${id}_armR`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.065, length: 0.42 } }, { material: shirtMat }),
    transform: { position: [0.22, 1.14, -0.19], rotation: [-12, 0, 56] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.17, segments: 10 } }, { material: "skin" }),
    transform: { position: [0.16, 1.56, 0] },
  };
  nodes[`${id}_helmet`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.195, segments: 10 } }, { material: helmetMat }),
    transform: { position: [0.15, 1.63, 0], scale: [1.08, 0.72, 1.0] },
  };
}

// Dense crowd of 10 cyclists matching the original's composition & motion
addCyclist("cyc1", -6.2, 0.3, -18, "stallOrange", "stallBlue", "awningCream");
addCyclist("cyc2", -5.8, -2.5, -148, "stallGreen", "stallRed", "strawHat");
addCyclist("cyc3", -2.2, -2.65, -162, "stallRed", "stallPink", "strawHat");
addCyclist("cyc4", -0.8, 1.95, 15, "stallRed", "stallTeal", "stallYellow");
addCyclist("cyc5", 1.9, -0.65, 174, "stallTeal", "stallYellow", "awningCream");
addCyclist("cyc6", 5.2, 0.35, 178, "stallPink", "stallGreen", "awningCream");
addCyclist("cyc7", 5.6, 2.3, 182, "stallRed", "stallGreen", "awningCream");
addCyclist("cyc8", -9.2, -1.8, -152, "stallBlue", "silver", "awningCream");
addCyclist("cyc9", -9.0, 1.4, 8, "stallYellow", "stallOrange", "stallRed");
addCyclist("cyc10", 8.8, 1.1, 176, "stallTeal", "stallBlue", "strawHat");

export default defineScene({
  camera: {
    position: [0.1, 11.4, 11.8],
    target: [-0.2, 0.25, 0.1],
    fov: 37,
  },
  environment: {
    background: { solid: "#b8ab98" },
  },
  lighting: {
    rig: "golden_hour",
    rig_intensity: 0.12,
    lights: {
      sun: {
        directional: {
          direction: [0.68, -0.44, -0.58],
          color: "#ffe4bc",
          intensity: 2.85,
          cast_shadows: true,
        },
      },
      skyFill: {
        directional: {
          direction: [-0.55, -0.45, 0.65],
          color: "#7ca4cc",
          intensity: 0.18,
        },
      },
    },
  },
  materials: {
    asphalt: { color: "#5c564e", roughness: 0.95 },
    asphaltDark: { color: "#4d4740", roughness: 0.97 },
    curbStone: { color: "#867e72", roughness: 0.9 },
    sidewalk: { color: "#766e62", roughness: 0.92 },
    roadWhite: { color: "#ccc6ba", roughness: 0.88 },
    awningCream: { color: "#dfd8c8", roughness: 0.82 },
    woodCrate: { color: "#7e4b20", roughness: 0.86 },
    woodDark: { color: "#442c16", roughness: 0.9 },
    terracotta: { color: "#944226", roughness: 0.86 },
    terracottaDark: { color: "#6c2c18", roughness: 0.88 },
    skin: { color: "#dba882", roughness: 0.72 },
    silver: { color: "#b8bcc0", roughness: 0.34, metalness: 0.82 },
    strawHat: { color: "#caa448", roughness: 0.82 },
    orangeFruit: { color: "#ee7606", roughness: 0.36, emissive: "#9c3600", emissive_intensity: 0.06 },
    tireBlack: { color: "#181c20", roughness: 0.78 },
    riderPants: { color: "#1e2a3a", roughness: 0.84 },
    stallOrange: { color: "#cc4a14", roughness: 0.74 },
    stallRed: { color: "#ba241c", roughness: 0.74 },
    stallGreen: { color: "#367822", roughness: 0.74 },
    stallTeal: { color: "#166e7a", roughness: 0.74 },
    stallBlue: { color: "#20508e", roughness: 0.74 },
    stallYellow: { color: "#ce981a", roughness: 0.74 },
    stallPink: { color: "#b22a6c", roughness: 0.74 },
  },
  nodes,
  post: {
    exposure: 0.56,
    dof: tiltShift({
      tilt: [0.16, 0.92],
      center: [0.5, 0.5],
      distance: 15.8,
      range: 0.115,
      aperture: 2.0,
      maxBlur: 0.056,
    }),
    grade: {
      saturation: 1.18,
      contrast: 1.16,
    },
    vignette: 0.24,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      cyc1Move: track("cyc1", "position", [
        key(0, [-8.6, 0, 0.1]),
        key(3.0, [-5.8, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [-2.8, 0, 0.65], "ease_in_out_sine"),
      ]),
      cyc2Move: track("cyc2", "position", [
        key(0, [-3.4, 0, -2.55]),
        key(3.0, [-5.9, 0, -2.45], "ease_in_out_sine"),
        key(6.0, [-8.4, 0, -2.35], "ease_in_out_sine"),
      ]),
      cyc3Move: track("cyc3", "position", [
        key(0, [0.8, 0, -2.7]),
        key(3.0, [-2.2, 0, -2.65], "ease_in_out_sine"),
        key(6.0, [-5.2, 0, -2.55], "ease_in_out_sine"),
      ]),
      cyc4Move: track("cyc4", "position", [
        key(0, [-3.8, 0, 2.35]),
        key(3.0, [-0.85, 0, 1.9], "ease_in_out_sine"),
        key(6.0, [2.6, 0, 1.4], "ease_in_out_sine"),
      ]),
      cyc5Move: track("cyc5", "position", [
        key(0, [5.4, 0, -0.75]),
        key(3.0, [1.9, 0, -0.65], "ease_in_out_sine"),
        key(6.0, [-1.4, 0, -0.85], "ease_in_out_sine"),
      ]),
      cyc6Move: track("cyc6", "position", [
        key(0, [8.6, 0, 0.1]),
        key(3.0, [5.2, 0, 0.35], "ease_in_out_sine"),
        key(6.0, [1.8, 0, 0.55], "ease_in_out_sine"),
      ]),
      cyc7Move: track("cyc7", "position", [
        key(0, [9.2, 0, 2.35]),
        key(3.0, [5.6, 0, 2.3], "ease_in_out_sine"),
        key(6.0, [2.0, 0, 2.15], "ease_in_out_sine"),
      ]),
    },
  },
});
