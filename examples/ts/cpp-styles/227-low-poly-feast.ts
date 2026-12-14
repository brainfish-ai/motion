import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  track,
  type Material,
  type Node,
} from "@motion-sdk/scene";

const lowPolyFlat = (m: Material): Material => ({
  roughness: 0.82,
  shading: "flat",
  ...m,
});

/**
 * 227 — Low-Poly Flat-Shaded Royal Feast
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Crisp `lowPolyFlat()` faceted materials inside a candlelit mahogany hall:
 * crimson & emerald tapestry panels with gold diamonds, draped wine-red
 * banquet table, surprised chef & royal guests throwing their hands up as a
 * crimson-sleeved arm lifts the roast turkey clean off the platter on a giant
 * silver fork.
 */

const nodes: Record<string, Node> = {};

// --- Candlelit mahogany banquet hall with alternating crimson/emerald tapestries & gold diamonds ---
nodes.backWall = {
  mesh: mesh({ box: { size: [22, 12, 0.3] } }, { material: "hallDark" }),
  transform: { position: [0, 3.2, -4.6] },
};
for (let i = 0; i < 7; i++) {
  const x = -6.0 + i * 2.0;
  nodes[`banner_${i}`] = {
    mesh: mesh({ box: { size: [1.45, 7.6, 0.08] } }, { material: i % 2 === 0 ? "bannerRed" : "bannerTeal" }),
    transform: { position: [x, 3.4, -4.4] },
  };
  nodes[`pillar_${i}`] = {
    mesh: mesh({ box: { size: [0.16, 8.2, 0.22] } }, { material: "woodTrim" }),
    transform: { position: [x - 0.98, 3.4, -4.3] },
  };
  // Gold diamond crest on each tapestry
  nodes[`crest_${i}`] = {
    mesh: mesh({ box: { size: [0.68, 0.68, 0.05] } }, { material: "goldAccent" }),
    transform: { position: [x, 1.35, -4.32], rotation: [0, 0, 45] },
  };
}
// Warm glowing tapers along the wainscoting
const candleXs = [-4.9, -3.5, -2.1, -1.65, -0.5, 0.85, 2.35, 3.65, 4.4, 5.1];
candleXs.forEach((cx, i) => {
  const h = 1.45 + (i % 3) * 0.28;
  nodes[`candle_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.055, height: h, segments: 6 } }, { material: "candleWax" }),
    transform: { position: [cx, 0.75 + h * 0.5, -3.6] },
  };
  nodes[`flame_${i}`] = {
    mesh: mesh({ cone: { radius: 0.075, height: 0.28, segments: 5 } }, { material: "candleFlame" }),
    transform: { position: [cx, 0.82 + h, -3.6] },
  };
});

// --- Deep crimson draped banquet table with gold border trim & pleated cloth folds ---
nodes.tableTop = {
  mesh: mesh({ box: { size: [12.8, 0.24, 3.6] } }, { material: "clothCrimson" }),
  transform: { position: [0, -0.56, -0.2] },
};
nodes.tableGoldEdge = {
  mesh: mesh({ box: { size: [12.84, 0.09, 3.64] } }, { material: "goldTrim" }),
  transform: { position: [0, -0.68, -0.2] },
};
nodes.tableCloth = {
  mesh: mesh({ box: { size: [12.6, 2.9, 3.5] } }, { material: "clothDeep" }),
  transform: { position: [0, -2.15, -0.2] },
};
// Draped vertical tablecloth shadow pleats along the front edge
for (let f = 0; f < 9; f++) {
  nodes[`pleat_${f}`] = {
    mesh: mesh({ box: { size: [0.32, 2.6, 0.16] } }, { material: f % 2 === 0 ? "clothShadow" : "clothCrimson" }),
    transform: { position: [-5.1 + f * 1.28, -2.05, 1.56] },
  };
}

// --- Ornate turkey platter, faceted grape plates, golden goblets & rolls ---
nodes.platterRim = {
  mesh: mesh({ cylinder: { radius: 1.38, height: 0.09, segments: 12 } }, { material: "goldTrim" }),
  transform: { position: [-2.65, -0.4, 0.35], scale: [1.18, 1.0, 0.72] },
};
nodes.platterInner = {
  mesh: mesh({ cylinder: { radius: 1.05, height: 0.1, segments: 12 } }, { material: "plateSilver" }),
  transform: { position: [-2.65, -0.39, 0.35], scale: [1.18, 1.0, 0.72] },
};
for (let g = 0; g < 14; g++) {
  const a = (g / 14) * Math.PI * 2;
  nodes[`garnish_${g}`] = {
    mesh: mesh({ sphere: { radius: 0.11, segments: 5 } }, { material: g % 2 === 0 ? "leafGreen" : "garnetRed" }),
    transform: { position: [-2.65 + Math.cos(a) * 1.4, -0.32, 0.35 + Math.sin(a) * 0.85] },
  };
}
const plates: Array<[number, number, string]> = [
  [-0.75, 0.55, "grapeGreen"],
  [0.75, 0.55, "grapePurple"],
  [2.25, 0.55, "grapeGreen"],
  [3.75, 0.55, "grapePurple"],
];
plates.forEach(([px, pz, mat], i) => {
  nodes[`plate_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.58, height: 0.06, segments: 9 } }, { material: "plateSilver" }),
    transform: { position: [px, -0.41, pz] },
  };
  for (let b = 0; b < 7; b++) {
    const a = (b / 6) * Math.PI * 2;
    const r = b === 6 ? 0 : 0.25;
    nodes[`grape_${i}_${b}`] = {
      mesh: mesh({ sphere: { radius: 0.15, segments: 5 } }, { material: mat }),
      transform: { position: [px + Math.cos(a) * r, -0.26 + (b === 6 ? 0.14 : 0), pz + Math.sin(a) * r] },
    };
  }
});
// Dinner rolls on rear dishes
for (let r = 0; r < 4; r++) {
  const rx = -0.8 + r * 1.5;
  nodes[`rollPlate_${r}`] = {
    mesh: mesh({ cylinder: { radius: 0.42, height: 0.05, segments: 8 } }, { material: "plateSilver" }),
    transform: { position: [rx, -0.42, -0.45] },
  };
  for (let k = 0; k < 3; k++) {
    nodes[`roll_${r}_${k}`] = {
      mesh: mesh({ sphere: { radius: 0.14, segments: 5 } }, { material: "rollGold" }),
      transform: { position: [rx + (k - 1) * 0.17, -0.32, -0.45 + (k % 2) * 0.12] },
    };
  }
}
// Golden wine goblets
for (const [gx, gz, tag] of [
  [-3.25, 0.6, "L"],
  [-0.1, 0.72, "C"],
  [2.9, 0.72, "R"],
] as const) {
  nodes[`gobletStem_${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.05, height: 0.34, segments: 6 } }, { material: "goldTrim" }),
    transform: { position: [gx, -0.26, gz] },
  };
  nodes[`gobletCup_${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.16, height: 0.24, segments: 7 } }, { material: "goldTrim" }),
    transform: { position: [gx, -0.02, gz] },
  };
  nodes[`gobletWine_${tag}`] = {
    mesh: mesh({ cylinder: { radius: 0.13, height: 0.05, segments: 7 } }, { material: "garnetRed" }),
    transform: { position: [gx, 0.09, gz] },
  };
}

// --- Expressive low-poly chef on the left holding cleaver & surprised royal guests ---
function addGuest(
  id: string,
  x: number,
  z: number,
  tunicMat: string,
  skinMat: string,
  hat: "chef" | "crown" | "redCap" | "tealCap",
  armsUp: boolean,
) {
  nodes[id] = { transform: { position: [x, -0.1, z] } };
  // Faceted torso & collar
  nodes[`${id}_torso`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.48, height: 1.28, segments: 6 } }, { material: tunicMat }),
    transform: { position: [0, 0.42, 0], scale: [1.1, 1.0, 0.82] },
  };
  nodes[`${id}_collar`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.36, height: 0.12, segments: 6 } }, { material: "goldTrim" }),
    transform: { position: [0, 1.05, 0] },
  };
  // Faceted sculpted head (icosahedron/low-seg sphere — NOT a flat square block!)
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.39, segments: 7 } }, { material: skinMat }),
    transform: { position: [0, 1.44, 0.02], scale: [0.95, 1.1, 0.94] },
  };
  // Nose, wide eyes, bushy moustache / surprised 'O' mouth
  nodes[`${id}_nose`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.095, segments: 5 } }, { material: "nosePink" }),
    transform: { position: [0, 1.42, 0.37] },
  };
  for (const s of [-1, 1] as const) {
    nodes[`${id}_eye_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.055, segments: 5 } }, { material: "darkEye" }),
      transform: { position: [s * 0.14, 1.54, 0.32] },
    };
    nodes[`${id}_brow_${s}`] = {
      parent: id,
      mesh: mesh({ box: { size: [0.15, 0.045, 0.06] } }, { material: "hairBrown" }),
      transform: { position: [s * 0.15, 1.64, 0.33], rotation: [0, 0, s * 14] },
    };
  }
  if (hat === "crown") {
    nodes[`${id}_mouth`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.085, segments: 6 } }, { material: "darkEye" }),
      transform: { position: [0, 1.24, 0.34], scale: [0.9, 1.2, 0.5] },
    };
    nodes[`${id}_hairL`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.22, segments: 5 } }, { material: "goldAccent" }),
      transform: { position: [-0.36, 1.4, -0.04], scale: [0.7, 1.3, 0.8] },
    };
    nodes[`${id}_hairR`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.22, segments: 5 } }, { material: "goldAccent" }),
      transform: { position: [0.36, 1.4, -0.04], scale: [0.7, 1.3, 0.8] },
    };
    nodes[`${id}_hat`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.36, height: 0.26, segments: 6 } }, { material: "goldTrim" }),
      transform: { position: [0, 1.88, 0] },
    };
    for (let p = 0; p < 4; p++) {
      nodes[`${id}_pt_${p}`] = {
        parent: id,
        mesh: mesh({ cone: { radius: 0.09, height: 0.22, segments: 4 } }, { material: "goldTrim" }),
        transform: { position: [-0.24 + p * 0.16, 2.08, 0.22] },
      };
    }
  } else {
    // Bushy low-poly moustache + shocked mouth below
    for (const s of [-1, 1] as const) {
      nodes[`${id}_stache_${s}`] = {
        parent: id,
        mesh: mesh({ sphere: { radius: 0.13, segments: 5 } }, { material: "hairBrown" }),
        transform: { position: [s * 0.12, 1.32, 0.35], scale: [1.25, 0.72, 0.7] },
      };
    }
    if (hat === "chef") {
      nodes[`${id}_hatBase`] = {
        parent: id,
        mesh: mesh({ cylinder: { radius: 0.36, height: 0.36, segments: 7 } }, { material: "chefWhite" }),
        transform: { position: [0, 1.9, 0] },
      };
      for (const [px, pz, k] of [
        [-0.22, 0.08, 0],
        [0.22, 0.08, 1],
        [0, 0.0, 2],
      ] as const) {
        nodes[`${id}_toque_${k}`] = {
          parent: id,
          mesh: mesh({ sphere: { radius: 0.28, segments: 6 } }, { material: "chefWhite" }),
          transform: { position: [px, 2.18, pz] },
        };
      }
      // Silver chef cleaver raised in hand
      nodes[`${id}_cleaver`] = {
        parent: id,
        mesh: mesh({ box: { size: [0.18, 0.44, 0.04] } }, { material: "forkSilver" }),
        transform: { position: [-0.56, 1.1, 0.34], rotation: [0, 0, 28] },
      };
    } else {
      nodes[`${id}_hat`] = {
        parent: id,
        mesh: mesh({ sphere: { radius: 0.38, segments: 7 } }, { material: hat === "redCap" ? "bannerRed" : "bannerTeal" }),
        transform: { position: [0, 1.84, -0.02], scale: [1.05, 0.75, 1.05] },
      };
    }
  }

  // Raised shocked arms!
  for (const s of [-1, 1] as const) {
    nodes[`${id}_arm_${s}`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.13, height: 0.78, segments: 6 } }, { material: tunicMat }),
      transform: {
        position: [s * 0.56, armsUp ? 1.18 : 0.68, 0.14],
        rotation: [armsUp ? -18 : 0, 0, armsUp ? s * 22 : -s * 24],
      },
    };
    nodes[`${id}_hand_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.13, segments: 5 } }, { material: skinMat }),
      transform: { position: [s * (armsUp ? 0.46 : 0.66), armsUp ? 1.56 : 0.34, 0.24] },
    };
  }
}

addGuest("chef", -4.4, -0.8, "chefWhite", "skinTan", "chef", false);
addGuest("guest1", 0.0, -1.7, "bannerTeal", "skinWarm", "redCap", true);
addGuest("king", 1.35, -1.85, "clothCrimson", "skinLight", "crown", true);
addGuest("guest3", 2.85, -1.75, "bannerTeal", "skinTan", "tealCap", false);
addGuest("guest4", 4.35, -1.6, "clothCrimson", "skinLight", "redCap", false);

// --- Giant silver fork + crimson-sleeved hand + faceted roast turkey ---
nodes.forkRig = { transform: { position: [0.0, 0.42, 1.2], rotation: [0, 0, -4] } };
// Deep-burgundy royal sleeve, gold cuff, sculpted low-poly hand & ruby ring
nodes.sleeve = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.42, height: 4.8, segments: 7 } }, { material: "clothCrimson" }),
  transform: { position: [3.85, -0.24, 0.06], rotation: [0, 0, 86], scale: [0.85, 1.0, 0.85] },
};
nodes.cuff = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.46, height: 0.26, segments: 7 } }, { material: "goldTrim" }),
  transform: { position: [1.45, -0.14, 0.06], rotation: [0, 0, 86] },
};
nodes.handPalm = {
  parent: "forkRig",
  mesh: mesh({ sphere: { radius: 0.44, segments: 7 } }, { material: "skinLight" }),
  transform: { position: [0.88, -0.1, 0.14], scale: [1.28, 0.78, 0.82] },
};
for (let fi = 0; fi < 4; fi++) {
  nodes[`finger_${fi}`] = {
    parent: "forkRig",
    mesh: mesh({ box: { size: [0.13, 0.42, 0.13] } }, { material: "skinLight" }),
    transform: { position: [0.42 + fi * 0.16, -0.26, 0.32], rotation: [14, 0, -14] },
  };
}
nodes.rubyRing = {
  parent: "forkRig",
  mesh: mesh({ sphere: { radius: 0.09, segments: 5 } }, { material: "garnetRed" }),
  transform: { position: [0.58, -0.22, 0.4] },
};

// Silver fork handle + curved neck + 4 sleek tines
nodes.forkHandle = {
  parent: "forkRig",
  mesh: mesh({ box: { size: [3.2, 0.14, 0.09] } }, { material: "forkSilver" }),
  transform: { position: [-0.4, -0.06, 0.0], rotation: [0, 0, -4] },
};
for (let ti = 0; ti < 4; ti++) {
  nodes[`tine_${ti}`] = {
    parent: "forkRig",
    mesh: mesh({ box: { size: [2.25, 0.05, 0.045] } }, { material: "forkSilver" }),
    transform: { position: [-2.85, 0.08 + (ti - 1.5) * 0.09, (ti - 1.5) * 0.1], rotation: [0, 0, -7] },
  };
}

// Sculpted low-poly golden-brown roast turkey with two drumsticks + white frills + green herb sprigs!
nodes.turkey = { parent: "forkRig", transform: { position: [-2.65, 0.54, 0.02], rotation: [0, 0, -10] } };
nodes.turkeyBody = {
  parent: "turkey",
  mesh: mesh({ sphere: { radius: 0.86, segments: 7 } }, { material: "turkeyRoast" }),
  transform: { position: [0, 0.08, 0], scale: [1.28, 0.84, 0.82] },
};
nodes.turkeyBreast = {
  parent: "turkey",
  mesh: mesh({ sphere: { radius: 0.62, segments: 6 } }, { material: "turkeyGolden" }),
  transform: { position: [0.32, 0.22, 0.06], scale: [1.15, 0.8, 0.78] },
};
for (const [dz, tag] of [
  [0.42, "F"],
  [-0.42, "B"],
] as const) {
  nodes[`drum_${tag}`] = {
    parent: "turkey",
    mesh: mesh({ cone: { radius: 0.34, height: 0.88, segments: 6 } }, { material: "turkeyDark" }),
    transform: { position: [-0.62, 0.25, dz], rotation: [0, 0, 56] },
  };
  nodes[`bone_${tag}`] = {
    parent: "turkey",
    mesh: mesh({ cylinder: { radius: 0.065, height: 0.36, segments: 5 } }, { material: "chefWhite" }),
    transform: { position: [-1.02, 0.52, dz], rotation: [0, 0, 56] },
  };
}
nodes.wingFront = {
  parent: "turkey",
  mesh: mesh({ sphere: { radius: 0.34, segments: 6 } }, { material: "turkeyDark" }),
  transform: { position: [0.42, -0.18, 0.56], scale: [1.3, 0.62, 0.52] },
};
for (let h = 0; h < 5; h++) {
  nodes[`herb_${h}`] = {
    parent: "turkey",
    mesh: mesh({ sphere: { radius: 0.1, segments: 5 } }, { material: "leafGreen" }),
    transform: { position: [-0.36 + h * 0.22, 0.74, 0.05], scale: [1.3, 0.55, 0.8] },
  };
}

export default defineScene({
  camera: {
    position: [0.0, 1.35, 7.6],
    target: [-0.25, 0.45, -0.4],
    fov: 38,
  },
  environment: {
    background: { solid: "#1c1022" },
    fog: atmosphericFog({
      color: "#2a162c",
      density: 0.022,
      height: 0.5,
      heightFalloff: 5.5,
      start: 5.5,
      maxOpacity: 0.36,
      shafts: 0.18,
      shaftColor: "#ffca78",
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.4, softness: 1.5, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#4c3252", intensity: 0.36 } },
      candleKey: {
        directional: {
          direction: [0.32, -0.68, -0.66],
          color: "#ffca78",
          intensity: 2.2,
          cast_shadows: true,
        },
      },
      warmFill: {
        directional: {
          direction: [-0.55, -0.25, -0.78],
          color: "#ff9a46",
          intensity: 0.65,
        },
      },
    },
  },
  materials: {
    hallDark: lowPolyFlat({ color: "#261428" }),
    woodTrim: lowPolyFlat({ color: "#5e361c" }),
    bannerRed: lowPolyFlat({ color: "#761c30" }),
    bannerTeal: lowPolyFlat({ color: "#185848" }),
    goldAccent: lowPolyFlat({ color: "#cc862a" }),
    goldTrim: lowPolyFlat({ color: "#dca034" }),
    clothCrimson: lowPolyFlat({ color: "#76182c" }),
    clothDeep: lowPolyFlat({ color: "#581220" }),
    clothShadow: lowPolyFlat({ color: "#400c18" }),
    candleWax: lowPolyFlat({ color: "#f2e6c8" }),
    candleFlame: { color: "#fff0a8", emissive: "#ffb830", emissive_intensity: 2.8, unlit: true },
    plateSilver: lowPolyFlat({ color: "#bcc2cc" }),
    forkSilver: lowPolyFlat({ color: "#d6dce4", roughness: 0.32, metalness: 0.65 }),
    chefWhite: lowPolyFlat({ color: "#d2ccc2" }),
    skinLight: lowPolyFlat({ color: "#e4a26c" }),
    skinWarm: lowPolyFlat({ color: "#c27e4c" }),
    skinTan: lowPolyFlat({ color: "#925832" }),
    nosePink: lowPolyFlat({ color: "#cc6042" }),
    hairBrown: lowPolyFlat({ color: "#321a10" }),
    darkEye: lowPolyFlat({ color: "#181014" }),
    turkeyRoast: lowPolyFlat({ color: "#c46218" }),
    turkeyGolden: lowPolyFlat({ color: "#e08022" }),
    turkeyDark: lowPolyFlat({ color: "#903e0e" }),
    leafGreen: lowPolyFlat({ color: "#286e2e" }),
    grapeGreen: lowPolyFlat({ color: "#7eb62e" }),
    grapePurple: lowPolyFlat({ color: "#5e1e48" }),
    garnetRed: lowPolyFlat({ color: "#bc1e28" }),
    rollGold: lowPolyFlat({ color: "#d69232" }),
  },
  nodes,
  post: {
    exposure: 0.46,
    bloom: 0.22,
    bloom_threshold: 0.92,
    vignette: 0.32,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.25, radius: 0.85, bias: 0.03, power: 1.5, contactShadows: 0.78, contactLength: 0.6 }),
    grade: colorGrade({
      contrast: 1.16,
      saturation: 0.92,
      temperature: 0.14,
      shadows: "#241432",
      highlights: "#ffe0a4",
      split: 0.3,
      lut: "kodak_warm",
      lutStrength: 0.56,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      forkMove: track("forkRig", "position", [
        key(0, [2.1, 0.2, 1.2]),
        key(1.4, [0.4, 0.05, 1.2], "ease_in_out_cubic"),
        key(3.0, [-0.15, 0.45, 1.2], "ease_in_out_cubic"),
        key(4.6, [1.8, 0.72, 1.2], "ease_in_out_cubic"),
        key(6.0, [2.1, 0.2, 1.2], "ease_in_out_cubic"),
      ]),
      forkTilt: track("forkRig", "rotation", [
        key(0, [0, 0, 5]),
        key(1.4, [0, 0, 2], "ease_in_out_sine"),
        key(3.0, [0, 0, -5], "ease_in_out_sine"),
        key(4.6, [0, 0, -10], "ease_in_out_sine"),
        key(6.0, [0, 0, 5], "ease_in_out_sine"),
      ]),
      kingShock: track("king", "position", [
        key(0, [1.35, -0.1, -1.85]),
        key(2.6, [1.35, -0.1, -1.85]),
        key(3.1, [1.35, 0.12, -1.85], "ease_out_cubic"),
        key(3.8, [1.35, -0.1, -1.85], "ease_in_out_sine"),
        key(6.0, [1.35, -0.1, -1.85]),
      ]),
    },
  },
});
