import {
  ambientOcclusion,
  atmosphericFog,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  track,
  type Instance,
  type Material,
  type Node,
} from "@motion-sdk/scene";

const lowPolyFlat = (m: Material): Material => ({
  roughness: 0.78,
  shading: "flat",
  ...m,
});

/**
 * 227 — Low-Poly Flat-Shaded Royal Feast
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Rich Emerald & Crimson Gold-Moulded Banquet Hall with Arched Windows & Candle Clusters ---
nodes.backWall = {
  mesh: mesh({ box: { size: [36, 14, 0.3] } }, { material: "hallDark" }),
  transform: { position: [0, 3.2, -4.7] },
};
for (let i = 0; i < 13; i++) {
  const x = -12.0 + i * 2.0;
  nodes[`banner_${i}`] = {
    mesh: mesh({ box: { size: [1.56, 7.8, 0.1] } }, { material: i % 2 === 0 ? "bannerCrimson" : "bannerEmerald" }),
    transform: { position: [x, 3.4, -4.45] },
  };
  nodes[`goldFrame_${i}`] = {
    mesh: mesh({ box: { size: [1.72, 8.0, 0.06] } }, { material: "goldAccent" }),
    transform: { position: [x, 3.4, -4.52] },
  };
  nodes[`pillar_${i}`] = {
    mesh: mesh({ box: { size: [0.2, 8.6, 0.26] } }, { material: "woodTrim" }),
    transform: { position: [x - 1.0, 3.4, -4.32] },
  };
  if (i % 3 === 1) {
    // Luminous gothic banquet window letting warm amber evening glow through
    nodes[`win_${i}`] = {
      mesh: mesh({ box: { size: [1.1, 3.2, 0.12] } }, { material: "windowAmber" }),
      transform: { position: [x, 3.8, -4.36] },
    };
  } else {
    nodes[`crest_${i}`] = {
      mesh: mesh({ box: { size: [0.76, 0.76, 0.06] } }, { material: "goldTrim" }),
      transform: { position: [x, 1.85, -4.34], rotation: [0, 0, 45] },
    };
  }
}

// Clustered glowing tapers along the rear wainscoting & table sconces
const candleWaxList: Instance[] = [];
const candleFlameList: Instance[] = [];
const candleXs = [-6.2, -4.9, -4.5, -3.3, -2.0, -1.6, -0.4, 0.9, 1.3, 2.4, 3.6, 4.0, 5.1, 6.2];
candleXs.forEach((cx, i) => {
  const h = 1.35 + (i % 3) * 0.3;
  candleWaxList.push({ position: [cx, 0.72 + h * 0.5, -3.55], scale: [0.06, h, 0.06] });
  candleFlameList.push({ position: [cx, 0.84 + h, -3.55], scale: [0.09, 0.3, 0.09] });
});
nodes.candles = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 6 } }, { material: "candleWax", instances: { list: candleWaxList } }),
};
nodes.flames = {
  mesh: mesh({ cone: { radius: 1, height: 1, segments: 5 } }, { material: "candleFlame", instances: { list: candleFlameList } }),
};

// --- Rich Scarlet-Magenta Draped Banquet Table with Gold Trim ---
nodes.tableTop = {
  mesh: mesh({ box: { size: [14.6, 0.24, 4.2] } }, { material: "clothScarlet" }),
  transform: { position: [0, -0.56, -0.1] },
};
nodes.tableGoldEdge = {
  mesh: mesh({ box: { size: [14.66, 0.11, 4.26] } }, { material: "goldTrim" }),
  transform: { position: [0, -0.68, -0.1] },
};
nodes.tableCloth = {
  mesh: mesh({ box: { size: [14.4, 2.9, 4.08] } }, { material: "clothDeep" }),
  transform: { position: [0, -2.15, -0.1] },
};
for (let f = 0; f < 11; f++) {
  nodes[`pleat_${f}`] = {
    mesh: mesh({ box: { size: [0.34, 2.6, 0.16] } }, { material: f % 2 === 0 ? "clothShadow" : "clothScarlet" }),
    transform: { position: [-6.0 + f * 1.2, -2.05, 1.98] },
  };
}

// --- Doubled Banquet Richness: Ornate Platter, 9 Varied Food Dishes & 7 Golden Goblets ---
nodes.platterRim = {
  mesh: mesh({ cylinder: { radius: 1.44, height: 0.09, segments: 12 } }, { material: "goldTrim" }),
  transform: { position: [-2.45, -0.4, 0.35], scale: [1.18, 1.0, 0.74] },
};
nodes.platterInner = {
  mesh: mesh({ cylinder: { radius: 1.1, height: 0.1, segments: 12 } }, { material: "plateSilver" }),
  transform: { position: [-2.45, -0.39, 0.35], scale: [1.18, 1.0, 0.74] },
};

const garnishList: Instance[] = [];
for (let g = 0; g < 16; g++) {
  const a = (g / 16) * Math.PI * 2;
  garnishList.push({
    position: [-2.45 + Math.cos(a) * 1.46, -0.31, 0.35 + Math.sin(a) * 0.9],
    scale: [0.12, 0.12, 0.12],
  });
}
nodes.platterGarnish = {
  mesh: mesh({ sphere: { radius: 1, segments: 5 } }, { material: "leafGreen", instances: { list: garnishList } }),
};

const plateInsts: Instance[] = [];
const greenFruit: Instance[] = [];
const purpleFruit: Instance[] = [];
const rollInsts: Instance[] = [];
const dishSpecs: Array<[number, number, number, "green" | "purple" | "rolls"]> = [
  [-4.4, 0.85, 0.56, "purple"],
  [-0.75, 0.95, 0.62, "green"],
  [0.65, 1.1, 0.58, "purple"],
  [2.05, 0.9, 0.64, "green"],
  [3.45, 1.05, 0.6, "purple"],
  [4.85, 0.85, 0.54, "green"],
  [-1.2, -0.35, 0.46, "rolls"],
  [0.35, -0.42, 0.48, "rolls"],
  [1.95, -0.38, 0.46, "rolls"],
  [3.55, -0.42, 0.46, "rolls"],
];
for (const [px, pz, rad, kind] of dishSpecs) {
  plateInsts.push({ position: [px, -0.41, pz], scale: [rad, 0.06, rad] });
  const target = kind === "green" ? greenFruit : kind === "purple" ? purpleFruit : rollInsts;
  const count = kind === "rolls" ? 5 : 8;
  for (let b = 0; b < count; b++) {
    const a = (b / (count - 1)) * Math.PI * 2;
    const r = b === count - 1 ? 0 : rad * 0.46;
    target.push({
      position: [px + Math.cos(a) * r, -0.26 + (b === count - 1 ? 0.15 : 0), pz + Math.sin(a) * r],
      scale: [0.15, 0.14, 0.15],
    });
  }
}
nodes.dishPlates = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 9 } }, { material: "plateSilver", instances: { list: plateInsts } }),
};
nodes.grapesGreen = {
  mesh: mesh({ sphere: { radius: 1, segments: 5 } }, { material: "grapeGreen", instances: { list: greenFruit } }),
};
nodes.grapesPurple = {
  mesh: mesh({ sphere: { radius: 1, segments: 5 } }, { material: "grapePurple", instances: { list: purpleFruit } }),
};
nodes.dinnerRolls = {
  mesh: mesh({ sphere: { radius: 1, segments: 5 } }, { material: "rollGold", instances: { list: rollInsts } }),
};

const gobletStems: Instance[] = [];
const gobletCups: Instance[] = [];
for (const [gx, gz] of [
  [-3.8, 0.35],
  [-1.55, 1.32],
  [-0.05, 0.55],
  [1.35, 1.38],
  [2.8, 0.52],
  [4.15, 1.3],
  [5.4, 0.45],
] as const) {
  gobletStems.push({ position: [gx, -0.24, gz], scale: [0.05, 0.38, 0.05] });
  gobletCups.push({ position: [gx, 0.02, gz], scale: [0.17, 0.28, 0.17] });
}
nodes.gobStems = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 6 } }, { material: "goldTrim", instances: { list: gobletStems } }),
};
nodes.gobCups = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 7 } }, { material: "goldTrim", instances: { list: gobletCups } }),
};

// --- Expressive Articulated Low-Poly Chef & 6 Royal Guests (Animated Ducking & Recoil!) ---
function addGuest(
  id: string,
  x: number,
  z: number,
  tunicMat: string,
  skinMat: string,
  hat: "chef" | "crown" | "redCap" | "tealCap",
  armsUp: boolean,
) {
  nodes[id] = { transform: { position: [x, -0.08, z] } };
  nodes[`${id}_torso`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.48, height: 1.32, segments: 6 } }, { material: tunicMat }),
    transform: { position: [0, 0.44, 0], scale: [1.12, 1.0, 0.84] },
  };
  nodes[`${id}_collar`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.38, height: 0.14, segments: 6 } }, { material: "goldTrim" }),
    transform: { position: [0, 1.08, 0] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.4, segments: 7 } }, { material: skinMat }),
    transform: { position: [0, 1.48, 0.04], scale: [0.96, 1.12, 0.94] },
  };
  nodes[`${id}_nose`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.1, segments: 5 } }, { material: "nosePink" }),
    transform: { position: [0, 1.46, 0.4] },
  };
  for (const s of [-1, 1] as const) {
    nodes[`${id}_eye_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.058, segments: 5 } }, { material: "darkEye" }),
      transform: { position: [s * 0.14, 1.58, 0.34] },
    };
    nodes[`${id}_brow_${s}`] = {
      parent: id,
      mesh: mesh({ box: { size: [0.16, 0.048, 0.06] } }, { material: "hairBrown" }),
      transform: { position: [s * 0.15, 1.68, 0.35], rotation: [0, 0, s * 16] },
    };
  }
  if (hat === "crown") {
    nodes[`${id}_mouth`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.09, segments: 6 } }, { material: "darkEye" }),
      transform: { position: [0, 1.28, 0.36], scale: [0.95, 1.25, 0.5] },
    };
    nodes[`${id}_hat`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.38, height: 0.28, segments: 6 } }, { material: "goldTrim" }),
      transform: { position: [0, 1.94, 0] },
    };
    for (let p = 0; p < 4; p++) {
      nodes[`${id}_pt_${p}`] = {
        parent: id,
        mesh: mesh({ cone: { radius: 0.095, height: 0.24, segments: 4 } }, { material: "goldTrim" }),
        transform: { position: [-0.24 + p * 0.16, 2.16, 0.22] },
      };
    }
  } else {
    for (const s of [-1, 1] as const) {
      nodes[`${id}_stache_${s}`] = {
        parent: id,
        mesh: mesh({ sphere: { radius: 0.14, segments: 5 } }, { material: "hairBrown" }),
        transform: { position: [s * 0.14, 1.35, 0.38], scale: [1.3, 0.72, 0.7] },
      };
    }
    if (hat === "chef") {
      nodes[`${id}_hatBase`] = {
        parent: id,
        mesh: mesh({ cylinder: { radius: 0.38, height: 0.44, segments: 7 } }, { material: "chefWhite" }),
        transform: { position: [0, 1.98, 0] },
      };
      for (const [px, py, pz, k] of [
        [-0.24, 2.34, 0.08, 0],
        [0.24, 2.34, 0.08, 1],
        [0, 2.46, 0.0, 2],
      ] as const) {
        nodes[`${id}_toque_${k}`] = {
          parent: id,
          mesh: mesh({ sphere: { radius: 0.32, segments: 6 } }, { material: "chefWhite" }),
          transform: { position: [px, py, pz] },
        };
      }
      nodes[`${id}_cleaver`] = {
        parent: id,
        mesh: mesh({ box: { size: [0.22, 0.5, 0.05] } }, { material: "forkSilver" }),
        transform: { position: [-0.62, 1.24, 0.38], rotation: [0, 0, 24] },
      };
    } else {
      nodes[`${id}_hat`] = {
        parent: id,
        mesh: mesh({ sphere: { radius: 0.4, segments: 7 } }, { material: hat === "redCap" ? "bannerCrimson" : "bannerEmerald" }),
        transform: { position: [0, 1.88, -0.02], scale: [1.08, 0.78, 1.08] },
      };
    }
  }
  for (const s of [-1, 1] as const) {
    nodes[`${id}_upperArm_${s}`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.13, height: 0.52, segments: 6 } }, { material: tunicMat }),
      transform: {
        position: [s * 0.56, armsUp ? 1.1 : 0.74, 0.12],
        rotation: [0, 0, armsUp ? -s * 54 : -s * 24],
      },
    };
    nodes[`${id}_foreArm_${s}`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.11, height: 0.52, segments: 6 } }, { material: tunicMat }),
      transform: {
        position: [s * (armsUp ? 0.72 : 0.68), armsUp ? 1.42 : 0.42, 0.24],
        rotation: [armsUp ? -18 : 0, 0, armsUp ? s * 18 : -s * 12],
      },
    };
    nodes[`${id}_hand_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.13, segments: 5 } }, { material: skinMat }),
      transform: { position: [s * (armsUp ? 0.66 : 0.72), armsUp ? 1.72 : 0.18, 0.3] },
    };
  }
}

addGuest("chef", -4.4, -0.9, "chefWhite", "skinPeach", "chef", false);
addGuest("guest0", -1.45, -1.7, "clothScarlet", "skinWarm", "tealCap", true);
addGuest("guest1", 0.05, -1.8, "bannerEmerald", "skinPeach", "redCap", true);
addGuest("king", 1.5, -1.9, "clothScarlet", "skinLight", "crown", true);
addGuest("guest3", 3.05, -1.75, "bannerEmerald", "skinWarm", "tealCap", true);
addGuest("guest4", 4.55, -1.6, "clothScarlet", "skinPeach", "redCap", false);

// --- Giant Reflective Silver Fork + Sculpted Hand + Luminous Golden-Orange Roast Turkey ---
nodes.forkRig = { transform: { position: [0.25, 0.25, 1.35], rotation: [0, 0, 4] } };
nodes.sleeve = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.42, height: 5.2, segments: 7 } }, { material: "clothScarlet" }),
  transform: { position: [4.0, -0.18, 0.06], rotation: [0, 0, 88], scale: [0.85, 1.0, 0.85] },
};
nodes.cuff = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.46, height: 0.28, segments: 7 } }, { material: "goldTrim" }),
  transform: { position: [1.46, -0.1, 0.06], rotation: [0, 0, 88] },
};
nodes.handPalm = {
  parent: "forkRig",
  mesh: mesh({ sphere: { radius: 0.44, segments: 7 } }, { material: "skinLight" }),
  transform: { position: [0.9, -0.06, 0.14], scale: [1.26, 0.76, 0.82] },
};
for (let fi = 0; fi < 4; fi++) {
  nodes[`finger_${fi}`] = {
    parent: "forkRig",
    mesh: mesh({ capsule: { radius: 0.085, length: 0.34 } }, { material: "skinLight" }),
    transform: { position: [0.44 + fi * 0.16, -0.22, 0.34], rotation: [24, 0, -14] },
  };
}
nodes.rubyRing = {
  parent: "forkRig",
  mesh: mesh({ sphere: { radius: 0.095, segments: 5 } }, { material: "garnetRed" }),
  transform: { position: [0.6, -0.18, 0.44] },
};

// Reflective bright silver fork with tapered tines
nodes.forkHandle = {
  parent: "forkRig",
  mesh: mesh({ box: { size: [3.3, 0.14, 0.08] } }, { material: "forkSilver" }),
  transform: { position: [-0.45, -0.04, 0.0], rotation: [0, 0, -2] },
};
for (let ti = 0; ti < 4; ti++) {
  nodes[`tine_${ti}`] = {
    parent: "forkRig",
    mesh: mesh({ cone: { radius: 0.042, height: 2.35, segments: 5 } }, { material: "forkSilver" }),
    transform: { position: [-2.92, 0.04 + (ti - 1.5) * 0.08, (ti - 1.5) * 0.11], rotation: [0, 0, 86] },
  };
}

// Luminous golden-orange low-poly roast turkey with protruding drumsticks, bone tips, folded wings & herb garnish!
nodes.turkey = { parent: "forkRig", transform: { position: [-2.65, 0.46, 0.02], rotation: [0, 0, -6] } };
nodes.turkeyBody = {
  parent: "turkey",
  mesh: mesh({ sphere: { radius: 0.88, segments: 8 } }, { material: "turkeyOrange" }),
  transform: { position: [0, 0.08, 0], scale: [1.3, 0.84, 0.84] },
};
nodes.turkeyBreastL = {
  parent: "turkey",
  mesh: mesh({ sphere: { radius: 0.56, segments: 7 } }, { material: "turkeyHighlight" }),
  transform: { position: [0.36, 0.28, 0.24], scale: [1.22, 0.78, 0.74] },
};
nodes.turkeyBreastR = {
  parent: "turkey",
  mesh: mesh({ sphere: { radius: 0.56, segments: 7 } }, { material: "turkeyHighlight" }),
  transform: { position: [0.36, 0.28, -0.24], scale: [1.22, 0.78, 0.74] },
};
for (const [dz, tag] of [
  [0.54, "F"],
  [-0.54, "B"],
] as const) {
  nodes[`drum_${tag}`] = {
    parent: "turkey",
    mesh: mesh({ cone: { radius: 0.38, height: 1.02, segments: 7 } }, { material: "turkeyBrown" }),
    transform: { position: [-0.66, 0.34, dz], rotation: [0, 0, 52] },
  };
  nodes[`bone_${tag}`] = {
    parent: "turkey",
    mesh: mesh({ cylinder: { radius: 0.075, height: 0.46, segments: 6 } }, { material: "chefWhite" }),
    transform: { position: [-1.14, 0.68, dz], rotation: [0, 0, 52] },
  };
  nodes[`boneTip_${tag}`] = {
    parent: "turkey",
    mesh: mesh({ sphere: { radius: 0.13, segments: 6 } }, { material: "chefWhite" }),
    transform: { position: [-1.34, 0.82, dz] },
  };
  nodes[`wing_${tag}`] = {
    parent: "turkey",
    mesh: mesh({ sphere: { radius: 0.38, segments: 6 } }, { material: "turkeyBrown" }),
    transform: { position: [0.46, -0.18, dz * 1.15], scale: [1.34, 0.62, 0.54] },
  };
}
for (let h = 0; h < 7; h++) {
  nodes[`herb_${h}`] = {
    parent: "turkey",
    mesh: mesh({ sphere: { radius: 0.12, segments: 5 } }, { material: "leafGreen" }),
    transform: { position: [-0.48 + h * 0.18, 0.74 + (h % 2) * 0.08, (h % 3 - 1) * 0.18], scale: [1.35, 0.58, 0.85] },
  };
}

export default defineScene({
  camera: {
    position: [-3.4, 2.0, 6.2],
    target: [-0.35, 0.35, -0.2],
    fov: 48,
  },
  environment: {
    background: { solid: "#26142c" },
    fog: atmosphericFog({
      color: "#381c34",
      density: 0.014,
      height: 0.5,
      heightFalloff: 6.0,
      start: 7.0,
      maxOpacity: 0.24,
      shafts: 0.2,
      shaftColor: "#ffd68a",
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.4, softness: 1.5, strength: 0.82 }),
    lights: {
      amb: { ambient: { color: "#6c4864", intensity: 0.52 } },
      candleKey: {
        directional: {
          direction: [0.3, -0.64, -0.71],
          color: "#ffd68c",
          intensity: 2.65,
          cast_shadows: true,
        },
      },
      warmFill: {
        directional: {
          direction: [-0.55, -0.25, -0.78],
          color: "#ffaa52",
          intensity: 0.58,
        },
      },
      candlePtL: {
        point: { position: [-3.0, 2.1, -1.6], color: "#ffbf60", intensity: 2.3, range: 12 },
      },
      candlePtR: {
        point: { position: [3.0, 2.1, -1.6], color: "#ffbf60", intensity: 2.3, range: 12 },
      },
    },
  },
  materials: {
    hallDark: lowPolyFlat({ color: "#2a162c" }),
    woodTrim: lowPolyFlat({ color: "#683c1e" }),
    bannerCrimson: lowPolyFlat({ color: "#781428" }),
    bannerEmerald: lowPolyFlat({ color: "#185c48" }),
    windowAmber: { color: "#e6be72", emissive: "#cc8c3c", emissive_intensity: 0.55, unlit: true },
    goldAccent: lowPolyFlat({ color: "#c88628" }),
    goldTrim: lowPolyFlat({ color: "#dca434", roughness: 0.36, metalness: 0.45 }),
    clothScarlet: lowPolyFlat({ color: "#7c1428" }),
    clothDeep: lowPolyFlat({ color: "#580e1e" }),
    clothShadow: lowPolyFlat({ color: "#3c0816" }),
    candleWax: lowPolyFlat({ color: "#f8ecd0" }),
    candleFlame: { color: "#fff4b8", emissive: "#ffc43c", emissive_intensity: 3.0, unlit: true },
    plateSilver: lowPolyFlat({ color: "#d4dce6", roughness: 0.38, metalness: 0.4 }),
    forkSilver: lowPolyFlat({ color: "#f4f8ff", roughness: 0.16, metalness: 0.88 }),
    chefWhite: lowPolyFlat({ color: "#eee8dc" }),
    skinLight: lowPolyFlat({ color: "#f8be88" }),
    skinPeach: lowPolyFlat({ color: "#f2ac74" }),
    skinWarm: lowPolyFlat({ color: "#d8905a" }),
    nosePink: lowPolyFlat({ color: "#ea7052" }),
    hairBrown: lowPolyFlat({ color: "#3e2014" }),
    darkEye: lowPolyFlat({ color: "#1c1218" }),
    // Luminous golden-orange roast turkey!
    turkeyOrange: lowPolyFlat({ color: "#f78b22" }),
    turkeyHighlight: lowPolyFlat({ color: "#ffb23e" }),
    turkeyBrown: lowPolyFlat({ color: "#c25814" }),
    leafGreen: lowPolyFlat({ color: "#348e3a" }),
    grapeGreen: lowPolyFlat({ color: "#92cc34" }),
    grapePurple: lowPolyFlat({ color: "#7a2662" }),
    garnetRed: lowPolyFlat({ color: "#dc2234" }),
    rollGold: lowPolyFlat({ color: "#eca83c" }),
  },
  nodes,
  post: {
    exposure: 0.36,
    bloom: 0.24,
    bloom_threshold: 0.9,
    vignette: 0.26,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.05, radius: 0.8, bias: 0.03, power: 1.4, contactShadows: 0.7, contactLength: 0.55 }),
    grade: colorGrade({
      contrast: 1.14,
      saturation: 1.06,
      temperature: 0.16,
      shadows: "#2a1638",
      highlights: "#ffe8b0",
      split: 0.28,
      lut: "kodak_warm",
      lutStrength: 0.48,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Pronounced ~55° lateral camera orbit: 1.5s left-oblique -> 3.0s frontal -> 4.5s right-oblique cropping chef off left!
      camPos: track("$camera", "position", [
        key(0, [-4.0, 2.05, 5.9]),
        key(1.5, [-3.35, 1.98, 6.25], "ease_in_out_sine"),
        key(3.0, [0.0, 1.72, 6.75], "ease_in_out_sine"),
        key(4.5, [3.65, 1.92, 6.15], "ease_in_out_sine"),
        key(6.0, [-4.0, 2.05, 5.9], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.5, 0.35, -0.2]),
        key(1.5, [-0.35, 0.38, -0.2], "ease_in_out_sine"),
        key(3.0, [0.0, 0.36, -0.2], "ease_in_out_sine"),
        key(4.5, [0.85, 0.38, -0.2], "ease_in_out_sine"),
        key(6.0, [-0.5, 0.35, -0.2], "ease_in_out_cubic"),
      ]),
      // Lower, smoother turkey flight & nearly level fork sweep!
      forkMove: track("forkRig", "position", [
        key(0, [1.85, 0.05, 1.35]),
        key(1.5, [0.65, 0.08, 1.35], "ease_in_out_cubic"),
        key(3.0, [0.15, 0.22, 1.35], "ease_in_out_cubic"),
        key(4.5, [1.95, 0.36, 1.35], "ease_in_out_cubic"),
        key(6.0, [1.85, 0.05, 1.35], "ease_in_out_cubic"),
      ]),
      forkTilt: track("forkRig", "rotation", [
        key(0, [0, 0, 8]),
        key(1.5, [0, 0, 6], "ease_in_out_sine"),
        key(3.0, [0, 0, 1], "ease_in_out_sine"),
        key(4.5, [0, 0, -2], "ease_in_out_sine"),
        key(6.0, [0, 0, 8], "ease_in_out_sine"),
      ]),
      // Asynchronous guest ducking & recoil as the turkey passes overhead!
      g0Duck: track("guest0", "position", [
        key(0, [-1.45, -0.08, -1.7]),
        key(1.5, [-1.45, -0.52, -1.7], "ease_out_cubic"),
        key(3.0, [-1.45, -0.22, -1.7], "ease_in_out_sine"),
        key(4.5, [-1.45, -0.08, -1.7], "ease_in_out_sine"),
        key(6.0, [-1.45, -0.08, -1.7]),
      ]),
      g1Duck: track("guest1", "position", [
        key(0, [0.05, -0.08, -1.8]),
        key(1.5, [0.05, -0.1, -1.8]),
        key(3.0, [0.05, -0.62, -1.8], "ease_out_cubic"),
        key(4.5, [0.05, -0.18, -1.8], "ease_in_out_sine"),
        key(6.0, [0.05, -0.08, -1.8]),
      ]),
      kingShock: track("king", "position", [
        key(0, [1.5, -0.08, -1.9]),
        key(1.5, [1.5, -0.08, -1.9]),
        key(3.0, [1.5, 0.14, -1.9], "ease_out_cubic"),
        key(4.5, [1.5, -0.58, -1.9], "ease_out_cubic"),
        key(6.0, [1.5, -0.08, -1.9], "ease_in_out_sine"),
      ]),
      g3Recoil: track("guest3", "rotation", [
        key(0, [0, 0, 0]),
        key(3.0, [0, 0, -6], "ease_in_out_sine"),
        key(4.5, [-14, 0, -18], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
