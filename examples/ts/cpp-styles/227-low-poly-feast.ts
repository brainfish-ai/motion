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

const MODEL = "/showcase/cpp-styles/227.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });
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

// --- Dark Theatrical Plum-Violet Banquet Hall with Gold-Moulded Panels & Clustered Tapers ---
nodes.backWall = {
  mesh: mesh({ box: { size: [38, 15, 0.3] } }, { material: "hallDark", cast_shadows: false }),
  transform: { position: [0, 3.2, -4.8] },
};
for (let i = 0; i < 15; i++) {
  const x = -12.6 + i * 1.8;
  nodes[`banner_${i}`] = {
    mesh: mesh({ box: { size: [1.38, 7.6, 0.1] } }, { material: i % 2 === 0 ? "bannerCrimson" : "bannerEmerald" }),
    transform: { position: [x, 3.4, -4.55] },
  };
  nodes[`goldFrame_${i}`] = {
    mesh: mesh({ box: { size: [1.52, 7.8, 0.06] } }, { material: "goldAccent" }),
    transform: { position: [x, 3.4, -4.62] },
  };
  nodes[`pillar_${i}`] = {
    mesh: mesh({ box: { size: [0.18, 8.6, 0.24] } }, { material: "woodTrim" }),
    transform: { position: [x - 0.9, 3.4, -4.42] },
  };
  nodes[`crest_${i}`] = {
    mesh: mesh({ box: { size: [0.68, 0.68, 0.06] } }, { material: "goldTrim" }),
    transform: { position: [x, 1.85, -4.44], rotation: [0, 0, 45] },
  };
}

// Dense clustered glowing tapers
const candleWaxList: Instance[] = [];
const candleFlameList: Instance[] = [];
const candleXs = [-6.4, -6.1, -4.8, -4.5, -3.2, -2.0, -1.7, -0.4, 0.8, 1.1, 2.3, 3.5, 3.8, 5.0, 6.2, 6.5];
candleXs.forEach((cx, i) => {
  const h = 1.25 + (i % 3) * 0.34;
  candleWaxList.push({ position: [cx, 0.68 + h * 0.5, -3.6], scale: [0.055, h, 0.055] });
  candleFlameList.push({ position: [cx, 0.8 + h, -3.6], scale: [0.085, 0.28, 0.085] });
});
nodes.candles = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 6 } }, { material: "candleWax", instances: { list: candleWaxList } }),
};
nodes.flames = {
  mesh: mesh({ cone: { radius: 1, height: 1, segments: 5 } }, { material: "candleFlame", instances: { list: candleFlameList } }),
};

// --- Rich Wine-Crimson Tablecloth with Scalloped Gold Embroidery & Ornamental Diamonds ---
nodes.tableTop = {
  mesh: mesh({ box: { size: [15.4, 0.24, 4.2] } }, { material: "clothScarlet" }),
  transform: { position: [0, -0.56, -0.1] },
};
nodes.tableGoldEdge = {
  mesh: mesh({ box: { size: [15.46, 0.12, 4.26] } }, { material: "goldTrim" }),
  transform: { position: [0, -0.68, -0.1] },
};
nodes.tableCloth = {
  mesh: mesh({ box: { size: [15.2, 2.9, 4.08] } }, { material: "clothDeep" }),
  transform: { position: [0, -2.15, -0.1] },
};
const trimDiamonds: Instance[] = [];
for (let f = 0; f < 13; f++) {
  const fx = -6.6 + f * 1.1;
  nodes[`pleat_${f}`] = {
    mesh: mesh({ box: { size: [0.28, 2.6, 0.14] } }, { material: f % 2 === 0 ? "clothShadow" : "clothScarlet" }),
    transform: { position: [fx, -2.05, 1.98] },
  };
  trimDiamonds.push({ position: [fx, -1.1, 2.04], rotation: [0, 0, 45], scale: [0.26, 0.26, 0.06] });
}
nodes.clothOrnament = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "goldTrim", instances: { list: trimDiamonds } }),
};

// --- Rich Feast Spread: Ornate Presentation Platter, Multicoloured Garnish, Fruit, Rolls & Goblets ---
nodes.platterRim = {
  mesh: mesh({ cylinder: { radius: 1.48, height: 0.09, segments: 12 } }, { material: "goldTrim" }),
  transform: { position: [-2.45, -0.4, 0.35], scale: [1.18, 1.0, 0.76] },
};
nodes.platterInner = {
  mesh: mesh({ cylinder: { radius: 1.15, height: 0.1, segments: 12 } }, { material: "plateSilver" }),
  transform: { position: [-2.45, -0.39, 0.35], scale: [1.18, 1.0, 0.76] },
};
const garnishList: Instance[] = [];
const garnishColors = ["#348e3a", "#e49c24", "#c82628", "#78b434"] as const;
for (let g = 0; g < 22; g++) {
  const a = (g / 22) * Math.PI * 2;
  garnishList.push({
    position: [-2.45 + Math.cos(a) * 1.42, -0.31, 0.35 + Math.sin(a) * 0.88],
    scale: [0.13, 0.13, 0.13],
    color: garnishColors[g % garnishColors.length],
  });
}
nodes.platterGarnish = {
  mesh: mesh({ sphere: { radius: 1, segments: 5 } }, { material: "whiteFlat", instances: { list: garnishList } }),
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
  [-1.2, -0.35, 0.48, "rolls"],
  [0.35, -0.42, 0.48, "rolls"],
  [1.95, -0.38, 0.48, "rolls"],
  [3.55, -0.42, 0.48, "rolls"],
];
for (const [px, pz, rad, kind] of dishSpecs) {
  plateInsts.push({ position: [px, -0.41, pz], scale: [rad, 0.06, rad] });
  const target = kind === "green" ? greenFruit : kind === "purple" ? purpleFruit : rollInsts;
  const count = kind === "rolls" ? 6 : 8;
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

// --- Faceted Articulated Royal Guests & Chef (loaded from 227.glb!) ---
function addGuest(
  id: string,
  x: number,
  z: number,
  tunicMat: string,
  skinMat: string,
  hat: "chef" | "crown" | "redCap" | "tealCap",
) {
  nodes[id] = { transform: { position: [x, -0.26, z] } };
  nodes[`${id}_body`] = {
    parent: id,
    mesh: mesh(part("guest_body"), { material: tunicMat }),
    transform: { position: [0, 0, 0], scale: [1.05, 1.05, 1.05] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh(part("guest_head"), { material: skinMat }),
    transform: { position: [0, 1.72, 0.04], scale: [1.06, 1.08, 1.06] },
  };
  if (hat === "crown") {
    nodes[`${id}_hat`] = {
      parent: id,
      mesh: mesh({ cylinder: { radius: 0.36, height: 0.28, segments: 6 } }, { material: "goldTrim" }),
      transform: { position: [0, 2.16, 0] },
    };
  } else if (hat === "chef") {
    nodes[`${id}_hat`] = {
      parent: id,
      mesh: mesh(part("chef_toque"), { material: "chefWhite" }),
      transform: { position: [0, 1.98, 0], scale: [0.95, 1.0, 0.95] },
    };
  } else {
    nodes[`${id}_hat`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.38, segments: 7 } }, { material: hat === "redCap" ? "bannerCrimson" : "bannerEmerald" }),
      transform: { position: [0, 2.08, -0.02], scale: [1.06, 0.72, 1.06] },
    };
  }
}

addGuest("chef", -4.6, -1.1, "chefWhite", "skinPeach", "chef");
addGuest("guest0", -2.2, -1.75, "clothScarlet", "skinWarm", "tealCap");
addGuest("guest1", -0.7, -1.85, "bannerEmerald", "skinPeach", "redCap");
addGuest("king", 0.9, -1.95, "clothScarlet", "skinLight", "crown");
addGuest("guest3", 2.5, -1.8, "bannerEmerald", "skinWarm", "tealCap");
addGuest("guest4", 4.1, -1.7, "clothScarlet", "skinPeach", "redCap");
addGuest("guest5", 5.6, -1.55, "bannerEmerald", "skinWarm", "tealCap");

// --- Slender Curved Silver 4-Tine Fork + Sculpted Gripping Hand + Elongated Faceted Roast Turkey (227.glb!) ---
nodes.forkRig = { transform: { position: [0.25, 0.55, 1.25], rotation: [0, 0, 2] } };
nodes.sleeve = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.34, height: 5.0, segments: 7 } }, { material: "clothScarlet" }),
  transform: { position: [3.95, -0.1, 0.06], rotation: [0, 0, 88], scale: [0.85, 1.0, 0.85] },
};
nodes.cuff = {
  parent: "forkRig",
  mesh: mesh({ cylinder: { radius: 0.38, height: 0.24, segments: 7 } }, { material: "goldTrim" }),
  transform: { position: [1.55, -0.04, 0.06], rotation: [0, 0, 88] },
};
nodes.servingHand = {
  parent: "forkRig",
  mesh: mesh(part("serving_hand"), { material: "skinWarm" }),
  transform: { position: [1.15, -0.02, 0.14], rotation: [0, 12, 92], scale: [0.92, 0.92, 0.92] },
};
nodes.rubyRing = {
  parent: "forkRig",
  mesh: mesh({ sphere: { radius: 0.085, segments: 5 } }, { material: "garnetRed" }),
  transform: { position: [0.76, -0.08, 0.38] },
};
nodes.silverFork = {
  parent: "forkRig",
  mesh: mesh(part("silver_fork"), { material: "forkSilver" }),
  transform: { position: [-0.2, 0.0, 0.0], scale: [1.05, 1.05, 1.05] },
};

// Elongated asymmetrical faceted roast turkey (~24% smaller opening scale, burnt-orange #C65216!)
nodes.turkey = { parent: "forkRig", transform: { position: [-2.15, 0.42, 0.02], rotation: [0, 0, -4], scale: [0.82, 0.82, 0.82] } };
nodes.turkeyBody = {
  parent: "turkey",
  mesh: mesh(part("turkey_carcass"), { material: "turkeyOrange" }),
  transform: { position: [0, 0, 0] },
};
for (const [dz, tag] of [
  [0.52, "F"],
  [-0.52, "B"],
] as const) {
  nodes[`drum_${tag}`] = {
    parent: "turkey",
    mesh: mesh(part("turkey_drumstick"), { material: "turkeyBrown" }),
    transform: { position: [-0.36, 0.12, dz] },
  };
  nodes[`bone_${tag}`] = {
    parent: "turkey",
    mesh: mesh(part("turkey_bone"), { material: "chefWhite" }),
    transform: { position: [-0.36, 0.12, dz] },
  };
}
for (let h = 0; h < 6; h++) {
  nodes[`herb_${h}`] = {
    parent: "turkey",
    mesh: mesh({ sphere: { radius: 0.11, segments: 5 } }, { material: "leafGreen" }),
    transform: { position: [-0.4 + h * 0.18, 0.68 + (h % 2) * 0.08, (h % 3 - 1) * 0.16], scale: [1.3, 0.56, 0.8] },
  };
}

export default defineScene({
  camera: {
    position: [3.2, 1.95, 6.6],
    target: [0.2, 0.35, -0.2],
    fov: 46,
  },
  environment: {
    // Deep plum-violet banquet shadows (#1B1025)!
    background: { solid: "#1b1025" },
    fog: atmosphericFog({
      color: "#22122c",
      density: 0.018,
      height: 0.5,
      heightFalloff: 6.0,
      start: 6.5,
      maxOpacity: 0.32,
      shafts: 0.16,
      shaftColor: "#ffc468",
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.35, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#4c3252", intensity: 0.32 } },
      candleKey: {
        directional: {
          direction: [0.35, -0.66, -0.66],
          color: "#ffca78",
          intensity: 2.35,
          cast_shadows: true,
        },
      },
      warmFill: {
        directional: {
          direction: [-0.55, -0.25, -0.78],
          color: "#f09644",
          intensity: 0.42,
        },
      },
      candlePtL: {
        point: { position: [-3.0, 2.0, -1.6], color: "#ffb450", intensity: 2.1, range: 11 },
      },
      candlePtR: {
        point: { position: [3.0, 2.0, -1.6], color: "#ffb450", intensity: 2.1, range: 11 },
      },
    },
  },
  materials: {
    hallDark: lowPolyFlat({ color: "#1b1025" }),
    whiteFlat: lowPolyFlat({ color: "#e8e2d8" }),
    woodTrim: lowPolyFlat({ color: "#522e18" }),
    bannerCrimson: lowPolyFlat({ color: "#681024" }),
    bannerEmerald: lowPolyFlat({ color: "#144a3a" }),
    goldAccent: lowPolyFlat({ color: "#b67822" }),
    goldTrim: lowPolyFlat({ color: "#d69c2c", roughness: 0.32, metalness: 0.56 }),
    clothScarlet: lowPolyFlat({ color: "#b6243c" }),
    clothDeep: lowPolyFlat({ color: "#761428" }),
    clothShadow: lowPolyFlat({ color: "#440a1c" }),
    candleWax: lowPolyFlat({ color: "#faf0d4" }),
    candleFlame: { color: "#fff8c8", emissive: "#ffd050", emissive_intensity: 4.2, unlit: true },
    plateSilver: lowPolyFlat({ color: "#c8d2de", roughness: 0.3, metalness: 0.56 }),
    forkSilver: lowPolyFlat({ color: "#f0f6ff", roughness: 0.12, metalness: 0.94 }),
    chefWhite: lowPolyFlat({ color: "#ece6da" }),
    skinLight: lowPolyFlat({ color: "#f2ba88" }),
    skinPeach: lowPolyFlat({ color: "#eaa874" }),
    skinWarm: lowPolyFlat({ color: "#cc8654" }),
    // Luminous golden honey-amber roast turkey (#F49424) instead of dark rust-red!
    turkeyOrange: lowPolyFlat({ color: "#f49424" }),
    turkeyBrown: lowPolyFlat({ color: "#b85816" }),
    leafGreen: lowPolyFlat({ color: "#36903c" }),
    grapeGreen: lowPolyFlat({ color: "#88c636" }),
    grapePurple: lowPolyFlat({ color: "#782664" }),
    garnetRed: lowPolyFlat({ color: "#e42438" }),
    rollGold: lowPolyFlat({ color: "#e6a438" }),
  },
  nodes,
  post: {
    exposure: 0.54,
    bloom: 0.28,
    bloom_threshold: 1.15,
    vignette: 0.28,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.95, radius: 0.8, bias: 0.028, power: 1.4, contactShadows: 0.72, contactLength: 0.58 }),
    grade: colorGrade({
      contrast: 1.14,
      saturation: 1.12,
      temperature: 0.14,
      shadows: "#221432",
      highlights: "#ffeaac",
      split: 0.26,
      lut: "kodak_warm",
      lutStrength: 0.4,
    }),
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Stronger diagonal opening, lower 3.0s tabletop, chef exited left at 4.5s & turkey centered cleanly!
      camPos: track("$camera", "position", [
        key(0, [4.2, 2.05, 6.2]),
        key(1.5, [3.6, 1.98, 6.5], "ease_in_out_sine"),
        key(3.0, [0.0, 2.05, 7.0], "ease_in_out_sine"),
        key(4.5, [-2.8, 1.95, 6.5], "ease_in_out_sine"),
        key(6.0, [4.2, 2.05, 6.2], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [0.35, 0.35, -0.2]),
        key(1.5, [0.2, 0.42, -0.2], "ease_in_out_sine"),
        key(3.0, [0.0, 0.65, -0.2], "ease_in_out_sine"),
        key(4.5, [0.35, 0.45, -0.2], "ease_in_out_sine"),
        key(6.0, [0.35, 0.35, -0.2], "ease_in_out_cubic"),
      ]),
      forkMove: track("forkRig", "position", [
        key(0, [1.5, 0.46, 1.2]),
        key(1.5, [1.25, 0.48, 1.2], "ease_in_out_cubic"),
        key(3.0, [0.42, 0.6, 1.22], "ease_in_out_cubic"),
        key(4.5, [1.55, 0.68, 1.22], "ease_in_out_cubic"),
        key(6.0, [1.5, 0.46, 1.2], "ease_in_out_cubic"),
      ]),
      forkTilt: track("forkRig", "rotation", [
        key(0, [0, 0, 5]),
        key(1.5, [0, 0, 4], "ease_in_out_sine"),
        key(3.0, [0, 0, -2], "ease_in_out_sine"),
        key(4.5, [0, 0, -5], "ease_in_out_sine"),
        key(6.0, [0, 0, 5], "ease_in_out_sine"),
      ]),
      // Staggered dramatic guest ducking & recoil beneath the soaring roast turkey!
      g0Duck: track("guest0", "position", [
        key(0, [-2.2, -0.26, -1.75]),
        key(1.5, [-2.2, -0.82, -1.75], "ease_out_cubic"),
        key(3.0, [-2.2, -0.36, -1.75], "ease_in_out_sine"),
        key(4.5, [-2.2, -0.26, -1.75], "ease_in_out_sine"),
        key(6.0, [-2.2, -0.26, -1.75]),
      ]),
      g1Duck: track("guest1", "position", [
        key(0, [-0.7, -0.26, -1.85]),
        key(1.5, [-0.7, -0.28, -1.85]),
        key(3.0, [-0.7, -0.92, -1.85], "ease_out_cubic"),
        key(4.5, [-0.7, -0.35, -1.85], "ease_in_out_sine"),
        key(6.0, [-0.7, -0.26, -1.85]),
      ]),
      kingShock: track("king", "position", [
        key(0, [0.9, -0.26, -1.95]),
        key(1.5, [0.9, -0.26, -1.95]),
        key(3.0, [0.9, 0.08, -1.95], "ease_out_cubic"),
        key(4.5, [0.9, -0.88, -1.95], "ease_out_cubic"),
        key(6.0, [0.9, -0.26, -1.95], "ease_in_out_sine"),
      ]),
      g3Recoil: track("guest3", "rotation", [
        key(0, [0, 0, 0]),
        key(3.0, [0, 0, -8], "ease_in_out_sine"),
        key(4.5, [-18, 0, -24], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
