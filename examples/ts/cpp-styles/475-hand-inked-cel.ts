import {
  ambientOcclusion,
  atmosphericFog,
  cel,
  colorGrade,
  defineScene,
  inkLines,
  key,
  lineBoil,
  mesh,
  softShadows,
  track,
  type Color,
  type Node,
} from "@motion-sdk/scene";

const celBand = (o: { color: Color }) => cel({ color: o.color, thresholds: [0.32, 0.7], rim: 0.14 });

/**
 * 475 — Hand-Inked Cel (Wedding Pew Reaction)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Uses Motion SDK's `handInked()` wobble/line-boil + warm `celBand()` shading:
 * sunlit arched cathedral stained-glass windows, continuous drooping pine
 * garland swags with red & gold ornaments, warm chestnut-oak pew, bride with
 * lush red rose bouquet, groom with floating top hat, and expressive guests
 * culminating in the mustachioed gentleman on the right!
 */

const nodes: Record<string, Node> = {};

// --- Warm Cathedral Stained-Glass Arch Background ---
nodes.backWall = {
  mesh: mesh({ box: { size: [22, 11, 0.3] } }, { material: "cathedralWall" }),
  transform: { position: [0, 3.0, -3.5] },
};
nodes.floor = {
  mesh: mesh({ box: { size: [22, 0.16, 10] } }, { material: "floorStone" }),
  transform: { position: [0, -2.02, 0.5] },
};
for (let i = 0; i < 5; i++) {
  const x = -5.4 + i * 2.7;
  // Warm golden sunlit arched window pane
  nodes[`winRect_${i}`] = {
    mesh: mesh({ box: { size: [1.65, 5.2, 0.08] } }, { material: "glassCream" }),
    transform: { position: [x, 1.8, -3.3] },
  };
  nodes[`winArch_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.825, height: 0.08, segments: 18 } }, { material: "glassCream" }),
    transform: { position: [x, 4.4, -3.3], rotation: [90, 0, 0] },
  };
  // Soft pastel stained-glass roundels & golden mullions (un-outlined delicate color accents)
  for (let r = 0; r < 3; r++) {
    nodes[`roundel_${i}_${r}`] = {
      mesh: mesh({ cylinder: { radius: 0.34, height: 0.09, segments: 14 } }, { material: r % 2 === 0 ? "glassSky" : "glassCoral" }),
      transform: { position: [x, 1.1 + r * 1.4, -3.28], rotation: [90, 0, 0] },
    };
    nodes[`roundelIn_${i}_${r}`] = {
      mesh: mesh({ cylinder: { radius: 0.16, height: 0.1, segments: 12 } }, { material: r % 2 === 0 ? "glassGold" : "glassMint" }),
      transform: { position: [x, 1.1 + r * 1.4, -3.27], rotation: [90, 0, 0] },
    };
  }
  // Teal-slate church columns with golden trim bands
  nodes[`col_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.32, height: 8.6, segments: 14 } }, { material: "pillarTeal" }),
    transform: { position: [x - 1.35, 2.4, -2.9] },
  };
  for (const ry of [1.8, 2.25]) {
    nodes[`colRing_${i}_${ry}`] = {
      mesh: mesh({ cylinder: { radius: 0.37, height: 0.14, segments: 14 } }, { material: "gold" }),
      transform: { position: [x - 1.35, ry, -2.9] },
    };
  }
}

// --- Smooth Continuous Drooping Pine Garland Swags with Red & Gold Ornaments ---
for (let s = 0; s < 4; s++) {
  const x0 = -5.4 + s * 2.7;
  const segs = 10;
  for (let k = 0; k < segs; k++) {
    const t0 = k / segs;
    const t1 = (k + 1) / segs;
    const tm = (t0 + t1) * 0.5;
    const gx = x0 + tm * 2.7;
    const gy = 4.15 - Math.sin(tm * Math.PI) * 1.65;
    const dy = -Math.cos(tm * Math.PI) * Math.PI * 1.65 / 2.7;
    const ang = (Math.atan(dy) * 180) / Math.PI;
    nodes[`garland_${s}_${k}`] = {
      mesh: mesh({ capsule: { radius: 0.13, length: 0.34 } }, { material: "pineGreen" }),
      transform: { position: [gx, gy, -2.35], rotation: [0, 0, 90 + ang] },
    };
    if (k % 3 === 1) {
      nodes[`orn_${s}_${k}`] = {
        mesh: mesh({ sphere: { radius: 0.095, segments: 8 } }, { material: k % 2 === 0 ? "gold" : "roseRed" }),
        transform: { position: [gx, gy - 0.04, -2.2] },
      };
    }
  }
}

// --- Warm Chestnut-Oak Church Pew with Brass Finials ---
nodes.pewBack = {
  mesh: mesh({ box: { size: [6.8, 1.55, 0.22] } }, { material: "pewWood" }),
  transform: { position: [1.25, -0.35, -0.55] },
};
nodes.pewSeat = {
  mesh: mesh({ box: { size: [6.8, 0.24, 1.25] } }, { material: "pewSeat" }),
  transform: { position: [1.25, -1.2, 0.0] },
};
for (const [px, tag] of [
  [-2.05, "L"],
  [4.55, "R"],
] as const) {
  nodes[`pewEnd_${tag}`] = {
    mesh: mesh({ box: { size: [0.28, 2.25, 1.35] } }, { material: "pewWood" }),
    transform: { position: [px, -0.92, -0.05] },
  };
  nodes[`pewBall_${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "gold" }),
    transform: { position: [px, 0.35, -0.55] },
  };
}

// --- Groom (left) with Floating Top Hat ---
nodes.groom = { transform: { position: [-4.55, -1.9, 0.3] } };
nodes.groomBody = {
  parent: "groom",
  mesh: mesh({ capsule: { radius: 0.44, length: 1.3 } }, { material: "suitNavy" }),
  transform: { position: [0, 1.0, 0], scale: [1.1, 1.0, 0.78] },
};
nodes.groomShirt = {
  parent: "groom",
  mesh: mesh({ cone: { radius: 0.22, height: 0.62, segments: 6 } }, { material: "brideWhite" }),
  transform: { position: [0, 1.48, 0.3], rotation: [180, 0, 0], scale: [1.0, 1.0, 0.35] },
};
nodes.groomBow = {
  parent: "groom",
  mesh: mesh({ box: { size: [0.34, 0.14, 0.1] } }, { material: "roseRed" }),
  transform: { position: [0, 1.76, 0.34] },
};
nodes.groomHead = {
  parent: "groom",
  mesh: mesh({ sphere: { radius: 0.44, segments: 14 } }, { material: "skinTan" }),
  transform: { position: [0, 2.28, 0.02], scale: [0.92, 1.12, 0.92] },
};
nodes.groomHair = {
  parent: "groom",
  mesh: mesh({ sphere: { radius: 0.42, segments: 12 } }, { material: "hairBrown" }),
  transform: { position: [-0.08, 2.44, -0.08], scale: [0.96, 0.85, 0.96] },
};
nodes.groomNose = {
  parent: "groom",
  mesh: mesh({ sphere: { radius: 0.13, segments: 10 } }, { material: "noseCoral" }),
  transform: { position: [0.16, 2.3, 0.4] },
};
for (const ex of [-0.02, 0.2]) {
  nodes[`groomEye_${ex}`] = {
    parent: "groom",
    mesh: mesh({ sphere: { radius: 0.1, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [ex, 2.44, 0.34] },
  };
  nodes[`groomPup_${ex}`] = {
    parent: "groom",
    mesh: mesh({ sphere: { radius: 0.045, segments: 6 } }, { material: "inkDark" }),
    transform: { position: [ex + 0.02, 2.45, 0.43] },
  };
}
// Groom's startled floating top hat!
nodes.groomHat = { transform: { position: [-4.72, 1.38, 0.3], rotation: [0, 0, 12] } };
nodes.groomHatBrim = {
  parent: "groomHat",
  mesh: mesh({ cylinder: { radius: 0.56, height: 0.08, segments: 14 } }, { material: "suitNavy" }),
  transform: { position: [0, 0, 0] },
};
nodes.groomHatCrown = {
  parent: "groomHat",
  mesh: mesh({ cylinder: { radius: 0.36, height: 0.72, segments: 14 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.38, 0] },
};

// --- Bride with Flowing Gown, Bun, & Lush Red Rose Bouquet ---
nodes.bride = { transform: { position: [-3.15, -1.9, 0.45] } };
nodes.brideGown = {
  parent: "bride",
  mesh: mesh({ cone: { radius: 0.98, height: 1.95, segments: 16 } }, { material: "brideWhite" }),
  transform: { position: [0, 0.98, 0] },
};
nodes.brideBodice = {
  parent: "bride",
  mesh: mesh({ capsule: { radius: 0.34, length: 0.6 } }, { material: "brideLilac" }),
  transform: { position: [0, 1.72, 0] },
};
nodes.brideHead = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.42, segments: 14 } }, { material: "skinPeach" }),
  transform: { position: [0.06, 2.28, 0.05] },
};
nodes.brideHair = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.44, segments: 14 } }, { material: "hairBrown" }),
  transform: { position: [-0.08, 2.42, -0.05] },
};
nodes.brideBun = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.24, segments: 10 } }, { material: "hairBrown" }),
  transform: { position: [-0.28, 2.74, -0.08] },
};
// Lush clustered red rose bouquet!
for (let r = 0; r < 7; r++) {
  const a = (r / 6) * Math.PI * 2;
  const rad = r === 6 ? 0 : 0.26;
  nodes[`rose_${r}`] = {
    parent: "bride",
    mesh: mesh({ sphere: { radius: 0.2, segments: 9 } }, { material: r % 2 === 0 ? "roseRed" : "rosePink" }),
    transform: { position: [0.58 + Math.cos(a) * rad, 1.98 + Math.sin(a) * rad * 0.8, 0.42 + (r % 2) * 0.06] },
  };
}
nodes.bouquetStem = {
  parent: "bride",
  mesh: mesh({ cylinder: { radius: 0.09, height: 0.46, segments: 8 } }, { material: "pineGreen" }),
  transform: { position: [0.52, 1.62, 0.38], rotation: [0, 0, 14] },
};

// --- Two Seated Surprised Wedding Guests on the Pew ---
function addSeatedGuest(id: string, x: number, coatMat: string, skinMat: string, glasses: boolean) {
  nodes[id] = { transform: { position: [x, -1.12, 0.2] } };
  nodes[`${id}_body`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.42, length: 0.9 } }, { material: coatMat }),
    transform: { position: [0, 0.56, 0], scale: [1.05, 1.0, 0.78] },
  };
  nodes[`${id}_shirt`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.22, height: 0.56, segments: 6 } }, { material: "brideWhite" }),
    transform: { position: [0, 0.8, 0.3], rotation: [180, 0, 0], scale: [1.0, 1.0, 0.32] },
  };
  nodes[`${id}_bow`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.3, 0.13, 0.08] } }, { material: glasses ? "roseRed" : "pillarTeal" }),
    transform: { position: [0, 1.08, 0.34] },
  };
  nodes[`${id}_head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.42, segments: 14 } }, { material: skinMat }),
    transform: { position: [0, 1.54, 0.04], scale: [0.88, 1.12, 0.88] },
  };
  nodes[`${id}_nose`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.11, segments: 8 } }, { material: "noseCoral" }),
    transform: { position: [0.06, 1.54, 0.4] },
  };
  nodes[`${id}_mouth`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.09, segments: 8 } }, { material: "inkDark" }),
    transform: { position: [0.02, 1.32, 0.36], scale: [1.0, 0.8, 0.4] },
  };
  for (const s of [-1, 1] as const) {
    nodes[`${id}_eye_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.11, segments: 8 } }, { material: "brideWhite" }),
      transform: { position: [s * 0.13, 1.68, 0.32] },
    };
    nodes[`${id}_pup_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.048, segments: 6 } }, { material: "inkDark" }),
      transform: { position: [s * 0.13, 1.7, 0.42] },
    };
    if (glasses) {
      nodes[`${id}_gl_${s}`] = {
        parent: id,
        mesh: mesh({ torus: { radius: 0.13, tube: 0.024 } }, { material: "inkDark" }),
        transform: { position: [s * 0.14, 1.68, 0.41], rotation: [90, 0, 0] },
      };
    }
    nodes[`${id}_leg_${s}`] = {
      parent: id,
      mesh: mesh({ capsule: { radius: 0.13, length: 0.72 } }, { material: "suitNavy" }),
      transform: { position: [s * 0.2, -0.35, 0.36] },
    };
    nodes[`${id}_hand_${s}`] = {
      parent: id,
      mesh: mesh({ sphere: { radius: 0.12, segments: 8 } }, { material: "brideWhite" }),
      transform: { position: [s * 0.36, 0.1, 0.42] },
    };
  }
}

addSeatedGuest("guestA", -1.45, "coatTeal", "skinWarm", true);
addSeatedGuest("guestB", 0.05, "coatSage", "skinPeach", false);

// --- Large Jolly Gentleman on the Right (Top Hat, Big Red Nose, Curled Moustache, Watch Chain!) ---
nodes.gentleman = { transform: { position: [2.45, -1.12, 0.25] } };
nodes.gentTorso = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 1.05, segments: 18 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.65, 0], scale: [1.28, 0.96, 0.85] },
};
nodes.gentVest = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.68, segments: 14 } }, { material: "brideWhite" }),
  transform: { position: [-0.05, 0.62, 0.56], scale: [0.85, 1.12, 0.55] },
};
for (let b = 0; b < 3; b++) {
  nodes[`gentBtn_${b}`] = {
    parent: "gentleman",
    mesh: mesh({ sphere: { radius: 0.055, segments: 6 } }, { material: "gold" }),
    transform: { position: [-0.06, 0.9 - b * 0.22, 0.92] },
  };
}
nodes.gentChain = {
  parent: "gentleman",
  mesh: mesh({ torus: { radius: 0.42, tube: 0.025 } }, { material: "gold" }),
  transform: { position: [0.22, 0.46, 0.88], rotation: [82, 0, 18] },
};
nodes.gentBow = {
  parent: "gentleman",
  mesh: mesh({ box: { size: [0.58, 0.22, 0.14] } }, { material: "roseRed" }),
  transform: { position: [-0.04, 1.38, 0.62] },
};
nodes.gentHead = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.86, segments: 18 } }, { material: "skinPeach" }),
  transform: { position: [-0.04, 2.08, 0.08], scale: [1.14, 0.92, 0.95] },
};
nodes.gentNose = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.28, segments: 12 } }, { material: "roseRed" }),
  transform: { position: [-0.28, 2.04, 0.82], scale: [1.15, 0.9, 0.9] },
};
for (const [ex, tag] of [
  [-0.36, "L"],
  [-0.02, "R"],
] as const) {
  nodes[`gentEye_${tag}`] = {
    parent: "gentleman",
    mesh: mesh({ capsule: { radius: 0.04, length: 0.22 } }, { material: "inkDark" }),
    transform: { position: [ex, 2.34, 0.78], rotation: [0, 0, tag === "L" ? 76 : -76] },
  };
}
for (const s of [-1, 1] as const) {
  nodes[`gentStache_${s}`] = {
    parent: "gentleman",
    mesh: mesh({ sphere: { radius: 0.34, segments: 10 } }, { material: "hairBrown" }),
    transform: { position: [-0.14 + s * 0.34, 1.82, 0.78], rotation: [0, 0, -s * 18], scale: [1.35, 0.52, 0.56] },
  };
  nodes[`gentArm_${s}`] = {
    parent: "gentleman",
    mesh: mesh({ capsule: { radius: 0.28, length: 0.95 } }, { material: "suitNavy" }),
    transform: { position: [s * 1.18, 0.58, 0.26], rotation: [0, 0, -s * 34] },
  };
  nodes[`gentHand_${s}`] = {
    parent: "gentleman",
    mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "brideWhite" }),
    transform: { position: [s * 0.92, 0.14, 0.68] },
  };
  nodes[`gentLeg_${s}`] = {
    parent: "gentleman",
    mesh: mesh({ capsule: { radius: 0.24, length: 0.8 } }, { material: "suitNavy" }),
    transform: { position: [s * 0.42, -0.35, 0.42] },
  };
}
nodes.gentHat = { parent: "gentleman", transform: { position: [-0.04, 2.86, 0.08], rotation: [0, 0, 5] } };
nodes.gentHatBrim = {
  parent: "gentHat",
  mesh: mesh({ cylinder: { radius: 1.02, height: 0.12, segments: 18 } }, { material: "suitNavy" }),
  transform: { position: [0, 0, 0] },
};
nodes.gentHatCrown = {
  parent: "gentHat",
  mesh: mesh({ cylinder: { radius: 0.66, height: 0.96, segments: 18 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.52, 0] },
};
nodes.gentHatBand = {
  parent: "gentHat",
  mesh: mesh({ cylinder: { radius: 0.68, height: 0.16, segments: 18 } }, { material: "roseRed" }),
  transform: { position: [0, 0.16, 0] },
};

export default defineScene({
  camera: {
    position: [-0.25, 0.45, 9.6],
    target: [-0.25, 0.35, -0.3],
    fov: 38,
  },
  environment: {
    background: { solid: "#6e949c" },
    fog: atmosphericFog({
      color: "#e6cca0",
      density: 0.011,
      height: 1.0,
      heightFalloff: 6.0,
      start: 8.5,
      maxOpacity: 0.18,
      shafts: 0.2,
      shaftColor: "#ffe4a8",
      anisotropy: 0.68,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.8, softness: 1.3, strength: 0.82 }),
    lights: {
      amb: { ambient: { color: "#b6bcc4", intensity: 0.56 } },
      sun: {
        directional: {
          direction: [0.32, -0.58, -0.74],
          color: "#ffe4b2",
          intensity: 2.25,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [-0.55, 0.2, 0.72],
          color: "#c6d6e8",
          intensity: 0.45,
        },
      },
    },
  },
  materials: {
    cathedralWall: celBand({ color: "#84acb4" }),
    floorStone: celBand({ color: "#646076" }),
    glassCream: { color: "#faeba4", unlit: true },
    glassSky: { color: "#8ac6d6", unlit: true },
    glassCoral: { color: "#e48472", unlit: true },
    glassGold: { color: "#ecba4c", unlit: true },
    glassMint: { color: "#90c896", unlit: true },
    pillarTeal: celBand({ color: "#2d606c" }),
    pineGreen: celBand({ color: "#246e4c" }),
    gold: celBand({ color: "#e2a628" }),
    pewWood: celBand({ color: "#743822" }),
    pewSeat: celBand({ color: "#9e5434" }),
    suitNavy: celBand({ color: "#222c54" }),
    coatTeal: celBand({ color: "#1a6e66" }),
    coatSage: celBand({ color: "#5c6e5e" }),
    brideWhite: celBand({ color: "#eee3d2" }),
    brideLilac: celBand({ color: "#cfc2dc" }),
    skinPeach: celBand({ color: "#e8a470" }),
    skinWarm: celBand({ color: "#de8246" }),
    skinTan: celBand({ color: "#a46444" }),
    noseCoral: celBand({ color: "#dc5444" }),
    roseRed: celBand({ color: "#d82236" }),
    rosePink: celBand({ color: "#ea4a60" }),
    hairBrown: celBand({ color: "#441e12" }),
    inkDark: celBand({ color: "#1a141c" }),
  },
  nodes,
  post: {
    exposure: 0.56,
    bloom: 0.06,
    vignette: 0.08,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.95, radius: 0.85, bias: 0.03, power: 1.35, contactShadows: 0.62, contactLength: 0.55 }),
    grade: colorGrade({
      contrast: 1.1,
      saturation: 1.08,
      temperature: 0.1,
      shadows: "#322640",
      highlights: "#ffebb8",
      split: 0.2,
      lut: "kodak_warm",
      lutStrength: 0.36,
    }),
    stylise: {
      ...inkLines({
        strength: 0.88,
        mode: "silhouette",
        width: 2.0,
        color: "#1b141e",
        depthThreshold: 0.08,
      }),
      ...lineBoil(10, 0.4),
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      groomHatFloat: track("groomHat", "position", [
        key(0, [-4.72, 1.02, 0.3]),
        key(1.5, [-4.72, 1.5, 0.3], "ease_out_cubic"),
        key(3.0, [-4.72, 1.38, 0.3], "ease_in_out_sine"),
        key(4.5, [-4.72, 1.06, 0.3], "ease_in_out_cubic"),
        key(6.0, [-4.72, 1.02, 0.3], "ease_in_out_sine"),
      ]),
      gentNod: track("gentleman", "rotation", [
        key(0, [0, 0, -2]),
        key(1.5, [0, 0, 3], "ease_in_out_sine"),
        key(3.0, [0, 0, -4], "ease_in_out_sine"),
        key(4.5, [0, 0, 2], "ease_in_out_sine"),
        key(6.0, [0, 0, -2], "ease_in_out_sine"),
      ]),
    },
  },
});
