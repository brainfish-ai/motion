import {
  defineScene,
  mesh,
  track,
  key,
  cel,
  celPost,
  onTwos,
  type Node,
} from "@motion-sdk/scene";

/**
 * 475 — Hand-Inked Cel (Cathedral Wedding)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases hand-inked pressure-varied outlines + animated line boil
 * (`celPost({ width: 2.8, pressure: 0.65, boil: 0.55, boilFps: 8 })`) combined
 * with animate-on-twos (`onTwos(12)`) timing.
 */

const nodes: Record<string, Node> = {};

// Bright sunlit cathedral stained-glass arched windows + teal stone pillars
nodes.backWall = {
  mesh: mesh({ box: { size: [24, 13, 0.5] } }, { material: "stoneWall" }),
  transform: { position: [0, 3.0, -5.2] },
};
nodes.wainscot = {
  mesh: mesh({ box: { size: [24, 2.4, 0.65] } }, { material: "woodDark" }),
  transform: { position: [0, -1.4, -4.6] },
};
nodes.floor = {
  mesh: mesh({ box: { size: [24, 0.4, 12] } }, { material: "stoneFloor" }),
  transform: { position: [0, -2.8, 0] },
};

for (let w = 0; w < 6; w++) {
  const x = -6.75 + w * 2.7;
  nodes[`win${w}`] = {
    mesh: mesh({ box: { size: [1.55, 6.4, 0.16] } }, { material: "stainedCream" }),
    transform: { position: [x, 2.5, -4.9] },
  };
  nodes[`winTop${w}`] = {
    mesh: mesh({ cylinder: { radius: 0.78, height: 0.18, segments: 14 } }, { material: "stainedCream" }),
    transform: { position: [x, 5.7, -4.9], rotation: [90, 0, 0] },
  };
  for (let m = 0; m < 3; m++) {
    nodes[`medRing_${w}_${m}`] = {
      mesh: mesh({ torus: { radius: 0.42, tube: 0.06 } }, { material: "stainedBlue" }),
      transform: { position: [x, 1.3 + m * 1.45, -4.78], rotation: [90, 0, 0] },
    };
    nodes[`medDot_${w}_${m}`] = {
      mesh: mesh({ sphere: { radius: 0.2 } }, { material: m % 2 === 0 ? "stainedCoral" : "stainedGold" }),
      transform: { position: [x, 1.3 + m * 1.45, -4.76], scale: [1, 1, 0.3] },
    };
  }
  // Stone pillar + gold capital bands
  nodes[`pillar${w}`] = {
    mesh: mesh({ cylinder: { radius: 0.38, height: 9.0, segments: 12 } }, { material: "tealPillar" }),
    transform: { position: [x - 1.35, 3.0, -4.5] },
  };
  nodes[`band${w}`] = {
    mesh: mesh({ cylinder: { radius: 0.44, height: 0.18, segments: 12 } }, { material: "goldBand" }),
    transform: { position: [x - 1.35, 2.4, -4.5] },
  };
}

// Festooned evergreen garlands with red/white berries across top
for (let g = 0; g < 16; g++) {
  const x = -7.2 + g * 0.96;
  const arcY = 3.45 + Math.abs(Math.sin((g / 4) * Math.PI)) * 1.35;
  nodes[`garland${g}`] = {
    mesh: mesh({ sphere: { radius: 0.32 } }, { material: "garlandGreen" }),
    transform: { position: [x, arcY, -3.5], scale: [1.45, 0.82, 0.8] },
  };
  if (g % 2 === 0) {
    nodes[`berry${g}`] = {
      mesh: mesh({ sphere: { radius: 0.13 } }, { material: g % 4 === 0 ? "bouquetRed" : "gownWhite" }),
      transform: { position: [x, arcY + 0.05, -3.18] },
    };
  }
}

// Wooden church pew on right
nodes.pewSeat = {
  mesh: mesh({ box: { size: [7.6, 0.36, 1.35] } }, { material: "woodWarm" }),
  transform: { position: [2.1, -1.75, -0.6] },
};
nodes.pewBack = {
  mesh: mesh({ box: { size: [7.4, 2.2, 0.28] } }, { material: "pewPlum" }),
  transform: { position: [2.1, -0.55, -1.2] },
};
nodes.pewRail = {
  mesh: mesh({ box: { size: [7.6, 0.24, 0.34] } }, { material: "woodWarm" }),
  transform: { position: [2.1, 0.62, -1.2] },
};
for (const side of [-1, 1]) {
  nodes[`pewKnob${side > 0 ? "R" : "L"}`] = {
    mesh: mesh({ sphere: { radius: 0.24 } }, { material: "goldBand" }),
    transform: { position: [2.1 + side * 3.75, 0.78, -1.2] },
  };
}

// --- 1. Groom (far left) + popping navy top hat ---
nodes.groom = { transform: { position: [-5.35, -2.5, 0.1] } };
nodes.groomBody = {
  parent: "groom",
  mesh: mesh({ capsule: { radius: 0.56, length: 1.55 } }, { material: "suitNavy" }),
  transform: { position: [0, 1.35, 0], scale: [1.1, 1.0, 0.75] },
};
nodes.groomShirt = {
  parent: "groom",
  mesh: mesh({ cone: { radius: 0.34, height: 1.05, segments: 6 } }, { material: "gownWhite" }),
  transform: { position: [0.05, 1.65, 0.36], rotation: [0, 0, 180] },
};
nodes.groomBow = {
  parent: "groom",
  mesh: mesh({ box: { size: [0.46, 0.2, 0.16] } }, { material: "bouquetRed" }),
  transform: { position: [0.08, 2.25, 0.44] },
};
nodes.groomHead = {
  parent: "groom",
  mesh: mesh({ sphere: { radius: 0.54 } }, { material: "skinTan" }),
  transform: { position: [0.05, 3.05, 0.05], scale: [0.92, 1.08, 0.88] },
};
nodes.groomNose = {
  parent: "groom",
  mesh: mesh({ sphere: { radius: 0.18 } }, { material: "rosyNose" }),
  transform: { position: [0.36, 3.12, 0.44] },
};
nodes.groomHat = {
  parent: "groom",
  transform: { position: [-0.08, 4.45, 0.1], rotation: [0, 0, 16] },
};
nodes.groomHatBrim = {
  parent: "groomHat",
  mesh: mesh({ cylinder: { radius: 0.68, height: 0.1, segments: 16 } }, { material: "suitNavy" }),
};
nodes.groomHatCrown = {
  parent: "groomHat",
  mesh: mesh({ cylinder: { radius: 0.46, height: 0.78, segments: 16 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.42, 0] },
};

// --- 2. Bride in white gown with lush red bouquet ---
nodes.bride = { transform: { position: [-3.5, -2.55, 0.35] } };
nodes.brideSkirt = {
  parent: "bride",
  mesh: mesh({ cone: { radius: 1.18, height: 2.0, segments: 14 } }, { material: "gownWhite" }),
  transform: { position: [0, 0.98, 0] },
};
nodes.brideBodice = {
  parent: "bride",
  mesh: mesh({ capsule: { radius: 0.42, length: 0.72 } }, { material: "gownWhite" }),
  transform: { position: [0.05, 2.22, 0] },
};
nodes.brideHead = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.48 } }, { material: "skinWarm" }),
  transform: { position: [0.12, 3.02, 0.08] },
};
nodes.brideHair = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.52 } }, { material: "hairBrown" }),
  transform: { position: [-0.06, 3.24, -0.02], scale: [1.05, 0.92, 0.95] },
};
nodes.bouquet = {
  parent: "bride",
  transform: { position: [0.85, 2.48, 0.52] },
};
for (let r = 0; r < 6; r++) {
  const a = (r / 6) * Math.PI * 2;
  nodes[`rose${r}`] = {
    parent: "bouquet",
    mesh: mesh({ sphere: { radius: 0.28 } }, { material: "bouquetRed" }),
    transform: { position: [Math.cos(a) * 0.28, Math.sin(a) * 0.22, 0.06] },
  };
}

// --- 3. Bespectacled teal-jacket guest on pew ---
nodes.guest1 = { transform: { position: [-1.15, -1.65, 0.15] } };
nodes.g1Body = {
  parent: "guest1",
  mesh: mesh({ capsule: { radius: 0.52, length: 1.1 } }, { material: "tealCoat" }),
  transform: { position: [0, 0.78, 0], scale: [1.05, 1.0, 0.72] },
};
nodes.g1Shirt = {
  parent: "guest1",
  mesh: mesh({ cone: { radius: 0.3, height: 0.85, segments: 6 } }, { material: "gownWhite" }),
  transform: { position: [0, 1.02, 0.34], rotation: [0, 0, 180] },
};
nodes.g1Bow = {
  parent: "guest1",
  mesh: mesh({ box: { size: [0.42, 0.18, 0.14] } }, { material: "bouquetRed" }),
  transform: { position: [0, 1.54, 0.42] },
};
nodes.g1Head = {
  parent: "guest1",
  mesh: mesh({ sphere: { radius: 0.48 } }, { material: "skinOrange" }),
  transform: { position: [0.05, 2.25, 0.05], scale: [0.86, 1.12, 0.85] },
};
for (const side of [-1, 1]) {
  nodes[`g1Glass${side > 0 ? "R" : "L"}`] = {
    parent: "guest1",
    mesh: mesh({ torus: { radius: 0.16, tube: 0.035 } }, { material: "inkBlack" }),
    transform: { position: [0.05 + side * 0.17, 2.42, 0.46], rotation: [90, 0, 0] },
  };
}

// --- 4. Blonde sage-jacket guest on pew ---
nodes.guest2 = { transform: { position: [0.85, -1.65, 0.18] } };
nodes.g2Body = {
  parent: "guest2",
  mesh: mesh({ capsule: { radius: 0.48, length: 0.95 } }, { material: "sageCoat" }),
  transform: { position: [0, 0.68, 0], scale: [1.05, 1.0, 0.72] },
};
nodes.g2Bow = {
  parent: "guest2",
  mesh: mesh({ box: { size: [0.38, 0.16, 0.14] } }, { material: "tealCoat" }),
  transform: { position: [-0.04, 1.32, 0.38] },
};
nodes.g2Head = {
  parent: "guest2",
  mesh: mesh({ sphere: { radius: 0.46 } }, { material: "skinPeach" }),
  transform: { position: [0.04, 1.98, 0.06] },
};
nodes.g2Hair = {
  parent: "guest2",
  mesh: mesh({ sphere: { radius: 0.34 } }, { material: "goldBand" }),
  transform: { position: [0.02, 2.38, 0.12], scale: [1.2, 0.45, 0.9] },
};
nodes.g2Nose = {
  parent: "guest2",
  mesh: mesh({ sphere: { radius: 0.15 } }, { material: "rosyNose" }),
  transform: { position: [0.16, 2.02, 0.46] },
};

// --- 5. Portly distinguished top-hat gentleman (right foreground) ---
nodes.gent = { transform: { position: [3.65, -1.55, 0.55] } };
nodes.gentBody = {
  parent: "gent",
  mesh: mesh({ sphere: { radius: 1.25 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.95, 0], scale: [1.25, 0.98, 0.75] },
};
nodes.gentVest = {
  parent: "gent",
  mesh: mesh({ sphere: { radius: 0.78 } }, { material: "gownWhite" }),
  transform: { position: [0, 0.95, 0.48], scale: [0.78, 0.95, 0.6] },
};
nodes.gentBow = {
  parent: "gent",
  mesh: mesh({ box: { size: [0.76, 0.3, 0.2] } }, { material: "bouquetRed" }),
  transform: { position: [-0.04, 1.66, 0.85] },
};
nodes.gentHead = {
  parent: "gent",
  mesh: mesh({ sphere: { radius: 0.92 } }, { material: "skinPeach" }),
  transform: { position: [-0.1, 2.52, 0.18], scale: [1.14, 0.96, 0.88] },
};
nodes.gentNose = {
  parent: "gent",
  mesh: mesh({ sphere: { radius: 0.3 } }, { material: "rosyNose" }),
  transform: { position: [-0.36, 2.66, 0.96], scale: [1.15, 0.92, 0.85] },
};
nodes.gentStacheL = {
  parent: "gent",
  mesh: mesh({ capsule: { radius: 0.18, length: 0.64 } }, { material: "hairBrown" }),
  transform: { position: [-0.72, 2.34, 0.94], rotation: [0, 0, 74] },
};
nodes.gentStacheR = {
  parent: "gent",
  mesh: mesh({ capsule: { radius: 0.18, length: 0.64 } }, { material: "hairBrown" }),
  transform: { position: [0.04, 2.34, 0.94], rotation: [0, 0, -74] },
};
nodes.gentHatBrim = {
  parent: "gent",
  mesh: mesh({ cylinder: { radius: 1.08, height: 0.14, segments: 20 } }, { material: "suitNavy" }),
  transform: { position: [-0.08, 3.42, 0.16], rotation: [0, 0, 4] },
};
nodes.gentHatBand = {
  parent: "gent",
  mesh: mesh({ cylinder: { radius: 0.74, height: 0.2, segments: 20 } }, { material: "bouquetRed" }),
  transform: { position: [-0.08, 3.58, 0.16], rotation: [0, 0, 4] },
};
nodes.gentHatCrown = {
  parent: "gent",
  mesh: mesh({ cylinder: { radius: 0.72, height: 1.15, segments: 20 } }, { material: "suitNavy" }),
  transform: { position: [-0.1, 4.18, 0.16], rotation: [0, 0, 4] },
};

// Add eyes, smiles & seated legs to bring the 5 hand-inked characters to life
for (const [id, x, y, z] of [
  ["groom", 0.08, 3.22, 0.48],
  ["guest1", 0.05, 2.42, 0.45],
  ["guest2", 0.04, 2.12, 0.45],
] as const) {
  nodes[`${id}EyeL`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.08 } }, { material: "gownWhite" }),
    transform: { position: [x - 0.14, y, z] },
  };
  nodes[`${id}EyeR`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.08 } }, { material: "gownWhite" }),
    transform: { position: [x + 0.14, y, z] },
  };
  nodes[`${id}PupilL`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.045 } }, { material: "inkBlack" }),
    transform: { position: [x - 0.12, y, z + 0.07] },
  };
  nodes[`${id}PupilR`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.045 } }, { material: "inkBlack" }),
    transform: { position: [x + 0.16, y, z + 0.07] },
  };
  nodes[`${id}Mouth`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.08 } }, { material: "inkBlack" }),
    transform: { position: [x + 0.04, y - 0.36, z + 0.02] },
  };
}
// Seated legs dangling from the pew
for (const [id, xOff] of [
  ["guest1", 0],
  ["guest2", 0],
  ["gent", 0],
] as const) {
  for (const side of [-1, 1]) {
    const s = side < 0 ? "L" : "R";
    nodes[`${id}Leg${s}`] = {
      parent: id,
      mesh: mesh({ capsule: { radius: id === "gent" ? 0.28 : 0.19, length: 0.95 } }, { material: "suitNavy" }),
      transform: { position: [xOff + side * (id === "gent" ? 0.56 : 0.26), -0.45, 0.35] },
    };
  }
}

export default defineScene({
  camera: {
    position: [-0.2, 0.65, 11.4],
    target: [-0.2, 0.55, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#f2e6b0" },
  },
  lighting: {
    rig: "golden_hour",
    rig_intensity: 0.62,
    lights: {
      key: {
        directional: {
          direction: [-0.3, -0.65, -0.68],
          color: "#fff0c8",
          intensity: 1.65,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.6, -0.25, -0.5],
          color: "#b4c8e8",
          intensity: 0.52,
        },
      },
    },
  },
  materials: {
    stoneWall: { color: "#8ba4ab", roughness: 0.92 },
    stoneFloor: { color: "#6c8a96", roughness: 0.9 },
    stainedCream: { color: "#faf0be", emissive: "#f4df92", emissive_intensity: 0.55 },
    stainedBlue: { color: "#76b8d8", emissive: "#5ca2c8", emissive_intensity: 0.4 },
    stainedGold: { color: "#f4c842", emissive: "#e8b428", emissive_intensity: 0.45 },
    stainedCoral: { color: "#e8846c", emissive: "#d86c54", emissive_intensity: 0.35 },
    tealPillar: { ...cel({ color: "#3d6a7a", thresholds: [0.32, 0.7], shadow_color: "#23404c" }) },
    goldBand: { ...cel({ color: "#f0c238", thresholds: [0.3, 0.68], shadow_color: "#a67818" }) },
    garlandGreen: { ...cel({ color: "#3d7a58", thresholds: [0.3, 0.68], shadow_color: "#224a34" }) },
    woodDark: { ...cel({ color: "#683c34", thresholds: [0.32, 0.7], shadow_color: "#3e201e" }) },
    woodWarm: { ...cel({ color: "#c27846", thresholds: [0.3, 0.68], shadow_color: "#784222" }) },
    pewPlum: { ...cel({ color: "#683854", thresholds: [0.32, 0.7], shadow_color: "#3d1e32" }) },
    suitNavy: { ...cel({ color: "#1d2c56", thresholds: [0.3, 0.68], shadow_color: "#0e1632" }) },
    tealCoat: { ...cel({ color: "#1c747a", thresholds: [0.3, 0.68], shadow_color: "#10444a" }) },
    sageCoat: { ...cel({ color: "#6c7c72", thresholds: [0.3, 0.68], shadow_color: "#424e48" }) },
    gownWhite: { ...cel({ color: "#f6efe4", thresholds: [0.35, 0.72], shadow_color: "#c8b8b0" }) },
    bouquetRed: { ...cel({ color: "#dc243c", thresholds: [0.28, 0.65], shadow_color: "#861224" }) },
    skinTan: { ...cel({ color: "#b87452", thresholds: [0.32, 0.7], shadow_color: "#7a4430" }) },
    skinWarm: { ...cel({ color: "#d88a62", thresholds: [0.32, 0.7], shadow_color: "#945234" }) },
    skinOrange: { ...cel({ color: "#df7e46", thresholds: [0.32, 0.7], shadow_color: "#984a22" }) },
    skinPeach: { ...cel({ color: "#eba878", thresholds: [0.32, 0.7], shadow_color: "#b46c44" }) },
    rosyNose: { ...cel({ color: "#e6524c", thresholds: [0.3, 0.68], shadow_color: "#a22c2c" }) },
    hairBrown: { ...cel({ color: "#5c2c24", thresholds: [0.32, 0.7], shadow_color: "#321412" }) },
    inkBlack: { color: "#18101c", roughness: 0.9 },
  },
  nodes,
  post: {
    stylise: {
      ...celPost({
        width: 2.8,
        color: "#1c1222",
        depthThreshold: 0.04,
        normalThreshold: 0.34,
        crease: 0.7,
        pressure: 0.62,
        boil: 0.55,
        boilFps: 8,
      }),
      paper: 0.14,
    },
    exposure: 1.06,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    ...onTwos(12),
    tracks: {
      hatPop: track("groomHat", "position", [
        key(0, [-0.06, 3.68, 0.1]),
        key(1.2, [-0.06, 3.68, 0.1]),
        key(2.0, [-0.14, 4.75, 0.1], "ease_out_cubic"),
        key(3.0, [-0.08, 4.48, 0.1], "ease_in_out_sine"),
        key(4.2, [-0.06, 3.68, 0.1], "ease_in_cubic"),
        key(6.0, [-0.06, 3.68, 0.1]),
      ]),
      hatTilt: track("groomHat", "rotation", [
        key(0, [0, 0, 4]),
        key(2.0, [0, 0, 22], "ease_out_cubic"),
        key(3.0, [0, 0, 16], "ease_in_out_sine"),
        key(4.2, [0, 0, 4], "ease_in_cubic"),
        key(6.0, [0, 0, 4]),
      ]),
      bouquetSway: track("bouquet", "rotation", [
        key(0, [0, 0, -4]),
        key(1.5, [0, 0, 8], "ease_in_out_sine"),
        key(3.0, [0, 0, -6], "ease_in_out_sine"),
        key(4.5, [0, 0, 6], "ease_in_out_sine"),
        key(6.0, [0, 0, -4], "ease_in_out_sine"),
      ]),
      gentNod: track("gent", "rotation", [
        key(0, [0, 0, 0]),
        key(1.5, [0, 0, 3], "ease_in_out_sine"),
        key(3.0, [0, 0, -3], "ease_in_out_sine"),
        key(4.5, [0, 0, 3], "ease_in_out_sine"),
        key(6.0, [0, 0, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
