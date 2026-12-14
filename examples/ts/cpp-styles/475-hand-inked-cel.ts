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
  type Instance,
  type Node,
} from "@motion-sdk/scene";

const celBand = (o: { color: Color; shadow?: Color }) =>
  cel({
    color: o.color,
    thresholds: [0.34, 0.72],
    shadow_color: o.shadow ?? "#3d2044",
    softness: 0.04,
    rim: 0.16,
  });

/**
 * 475 — Hand-Inked Cel (Wedding Pew Reaction)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Luminous Sunlit Cathedral Stained-Glass Windows & Petrol-Blue Columns ---
nodes.backWall = {
  mesh: mesh({ box: { size: [24, 12, 0.3] } }, { material: "cathedralWall" }),
  transform: { position: [0, 3.0, -3.5] },
};
nodes.floor = {
  mesh: mesh({ box: { size: [24, 0.16, 12] } }, { material: "floorTeal" }),
  transform: { position: [0, -2.02, 0.5] },
};

const winMullions: Instance[] = [];
const roundelOuter: Instance[] = [];
const roundelInner: Instance[] = [];
for (let i = 0; i < 6; i++) {
  const x = -6.0 + i * 2.55;
  nodes[`winRect_${i}`] = {
    mesh: mesh({ box: { size: [1.72, 5.4, 0.08] } }, { material: "glassIvory" }),
    transform: { position: [x, 1.9, -3.32] },
  };
  nodes[`winArch_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.86, height: 0.08, segments: 18 } }, { material: "glassIvory" }),
    transform: { position: [x, 4.6, -3.32], rotation: [90, 0, 0] },
  };
  // Layered stained-glass mullions & concentric ornamental medallions
  winMullions.push({ position: [x, 2.2, -3.25], scale: [0.07, 5.2, 0.06] });
  winMullions.push({ position: [x, 2.0, -3.25], scale: [1.68, 0.07, 0.06] });
  winMullions.push({ position: [x, 3.55, -3.25], scale: [1.68, 0.07, 0.06] });
  for (let r = 0; r < 3; r++) {
    roundelOuter.push({ position: [x, 1.15 + r * 1.45, -3.27], rotation: [90, 0, 0], scale: [0.42, 0.08, 0.42] });
    roundelInner.push({ position: [x, 1.15 + r * 1.45, -3.24], rotation: [90, 0, 0], scale: [0.22, 0.09, 0.22] });
  }
  nodes[`col_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.34, height: 9.0, segments: 14 } }, { material: "pillarPetrol" }),
    transform: { position: [x - 1.28, 2.4, -2.9] },
  };
  for (const ry of [1.75, 2.22, 3.9]) {
    nodes[`colRing_${i}_${ry}`] = {
      mesh: mesh({ cylinder: { radius: 0.4, height: 0.14, segments: 14 } }, { material: "gold" }),
      transform: { position: [x - 1.28, ry, -2.9] },
    };
  }
}
nodes.mullions = {
  mesh: mesh({ box: { size: [1, 1, 1] } }, { material: "gold", instances: { list: winMullions } }),
};
nodes.roundelsA = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 14 } }, { material: "glassCoral", instances: { list: roundelOuter } }),
};
nodes.roundelsB = {
  mesh: mesh({ cylinder: { radius: 1, height: 1, segments: 12 } }, { material: "glassSky", instances: { list: roundelInner } }),
};

// --- Lush Flowing Pine Garland Swags with Dense Alternating Warm-White & Scarlet Bulbs ---
const garlandLeafs: Instance[] = [];
const garlandWarm: Instance[] = [];
const garlandRed: Instance[] = [];
for (let s = 0; s < 5; s++) {
  const x0 = -6.0 + s * 2.55;
  const segs = 14;
  for (let k = 0; k < segs; k++) {
    const tm = (k + 0.5) / segs;
    const gx = x0 + tm * 2.55;
    const gy = 4.2 - Math.sin(tm * Math.PI) * 1.55;
    const dy = (-Math.cos(tm * Math.PI) * Math.PI * 1.55) / 2.55;
    const ang = (Math.atan(dy) * 180) / Math.PI;
    garlandLeafs.push({
      position: [gx, gy, -2.32],
      rotation: [0, 0, 90 + ang],
      scale: [0.22, 0.36, 0.22],
    });
    if (k % 2 === 0) {
      garlandWarm.push({ position: [gx, gy - 0.14, -2.14], scale: [0.11, 0.11, 0.11] });
    } else {
      garlandRed.push({ position: [gx, gy - 0.1, -2.16], scale: [0.1, 0.1, 0.1] });
    }
  }
}
nodes.garlands = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "pineGreen", instances: { list: garlandLeafs } }),
};
nodes.garlandBulbsW = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "bulbCream", instances: { list: garlandWarm } }),
};
nodes.garlandBulbsR = {
  mesh: mesh({ sphere: { radius: 1, segments: 8 } }, { material: "roseRed", instances: { list: garlandRed } }),
};

// --- Sculpted Chestnut-Oak Church Pew with Cushions & Decorative Finials ---
nodes.pewBack = {
  mesh: mesh({ rounded_box: { size: [6.4, 1.52, 0.24], radius: 0.06 } }, { material: "pewWood" }),
  transform: { position: [0.85, -0.35, -0.58] },
};
nodes.pewTopRail = {
  mesh: mesh({ capsule: { radius: 0.13, length: 6.45 } }, { material: "pewSeat" }),
  transform: { position: [0.85, 0.42, -0.56], rotation: [0, 0, 90] },
};
nodes.pewSeat = {
  mesh: mesh({ rounded_box: { size: [6.4, 0.28, 1.32], radius: 0.08 } }, { material: "pewSeat" }),
  transform: { position: [0.85, -1.16, 0.0] },
};
nodes.pewCushion = {
  mesh: mesh({ rounded_box: { size: [6.0, 0.16, 1.05], radius: 0.06 } }, { material: "roseRed" }),
  transform: { position: [0.85, -0.98, 0.02] },
};
for (const [px, tag] of [
  [-2.25, "L"],
  [3.95, "R"],
] as const) {
  nodes[`pewEnd_${tag}`] = {
    mesh: mesh({ rounded_box: { size: [0.3, 2.28, 1.38], radius: 0.08 } }, { material: "pewWood" }),
    transform: { position: [px, -0.9, -0.05] },
  };
  nodes[`pewFinial_${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: "gold" }),
    transform: { position: [px, 0.46, -0.56] },
  };
}

// --- Groom (left) with Seated Top Hat ---
nodes.groom = { transform: { position: [-4.25, -1.9, 0.28], rotation: [0, 14, 0] } };
nodes.groomBody = {
  parent: "groom",
  mesh: mesh({ capsule: { radius: 0.46, length: 1.32 } }, { material: "suitNavy" }),
  transform: { position: [0, 1.02, 0], scale: [1.12, 1.0, 0.78] },
};
nodes.groomShirt = {
  parent: "groom",
  mesh: mesh({ cone: { radius: 0.24, height: 0.66, segments: 6 } }, { material: "brideWhite" }),
  transform: { position: [0, 1.5, 0.3], rotation: [180, 0, 0], scale: [1.0, 1.0, 0.35] },
};
nodes.groomBow = {
  parent: "groom",
  mesh: mesh({ box: { size: [0.36, 0.14, 0.1] } }, { material: "roseRed" }),
  transform: { position: [0, 1.78, 0.36] },
};
nodes.groomHead = {
  parent: "groom",
  mesh: mesh({ sphere: { radius: 0.44, segments: 14 } }, { material: "skinPeach" }),
  transform: { position: [0, 2.3, 0.04], scale: [0.9, 1.14, 0.92] },
};
nodes.groomNose = {
  parent: "groom",
  mesh: mesh({ capsule: { radius: 0.09, length: 0.22 } }, { material: "noseCoral" }),
  transform: { position: [0.18, 2.32, 0.4], rotation: [70, 0, -18] },
};
nodes.groomHat = {
  parent: "groom",
  transform: { position: [-0.02, 2.74, 0.02], rotation: [0, 0, 6] },
};
nodes.groomHatBrim = {
  parent: "groomHat",
  mesh: mesh({ cylinder: { radius: 0.56, height: 0.08, segments: 14 } }, { material: "suitNavy" }),
  transform: { position: [0, 0, 0] },
};
nodes.groomHatCrown = {
  parent: "groomHat",
  mesh: mesh({ cylinder: { radius: 0.36, height: 0.68, segments: 14 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.36, 0] },
};

// --- Bride with Sweeping Irregular Gown, Veil & Expressive Profile ---
nodes.bride = { transform: { position: [-2.95, -1.9, 0.42], rotation: [0, 16, 0] } };
nodes.brideGown = {
  parent: "bride",
  mesh: mesh({ cone: { radius: 1.08, height: 2.0, segments: 14 } }, { material: "brideWhite" }),
  transform: { position: [-0.08, 1.0, 0], scale: [1.12, 1.0, 0.86] },
};
nodes.brideTrain = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.68, segments: 12 } }, { material: "brideLilac" }),
  transform: { position: [-0.52, 0.5, -0.1], scale: [1.25, 0.72, 0.8] },
};
nodes.brideBodice = {
  parent: "bride",
  mesh: mesh({ capsule: { radius: 0.32, length: 0.62 } }, { material: "brideWhite" }),
  transform: { position: [0.05, 1.72, 0.02], rotation: [0, 0, -6] },
};
nodes.brideHead = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.42, segments: 14 } }, { material: "skinPeach" }),
  transform: { position: [0.1, 2.3, 0.06], scale: [0.94, 1.08, 0.94] },
};
nodes.brideHair = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.46, segments: 14 } }, { material: "hairBrown" }),
  transform: { position: [-0.08, 2.46, -0.04], scale: [1.05, 0.96, 0.96] },
};
nodes.brideVeil = {
  parent: "bride",
  mesh: mesh({ cone: { radius: 0.56, height: 1.35, segments: 10 } }, { material: "brideLilac" }),
  transform: { position: [-0.36, 2.08, -0.18], rotation: [0, 0, 22] },
};
nodes.brideArmR = {
  parent: "bride",
  mesh: mesh({ capsule: { radius: 0.12, length: 0.72 } }, { material: "skinPeach" }),
  transform: { position: [0.46, 1.84, 0.24], rotation: [0, 0, -56] },
};

// --- Animated Bouquet (starts with Bride at 1.5s, sweeps & flies across Gentleman by 4.5s!) ---
nodes.bouquet = { transform: { position: [-2.3, 0.14, 0.92], rotation: [0, 0, -12] } };
for (let r = 0; r < 9; r++) {
  const a = (r / 8) * Math.PI * 2;
  const rad = r === 8 ? 0 : 0.28 + (r % 2) * 0.08;
  nodes[`rose_${r}`] = {
    parent: "bouquet",
    mesh: mesh({ sphere: { radius: 0.19, segments: 8 } }, { material: r % 3 === 0 ? "roseRed" : r % 3 === 1 ? "rosePink" : "gold" }),
    transform: {
      position: [Math.cos(a) * rad, Math.sin(a) * rad * 0.78, (r % 3) * 0.07],
      scale: [1.15, 0.85, 0.9],
    },
  };
}
for (let lf = 0; lf < 5; lf++) {
  const a = (lf / 5) * Math.PI * 2 + 0.3;
  nodes[`bqLeaf_${lf}`] = {
    parent: "bouquet",
    mesh: mesh({ cone: { radius: 0.14, height: 0.42, segments: 5 } }, { material: "pineGreen" }),
    transform: { position: [Math.cos(a) * 0.44, Math.sin(a) * 0.36, -0.06], rotation: [0, 0, (a * 180) / Math.PI - 90] },
  };
}
nodes.bouquetStem = {
  parent: "bouquet",
  mesh: mesh({ cylinder: { radius: 0.08, height: 0.56, segments: 8 } }, { material: "pineGreen" }),
  transform: { position: [-0.08, -0.36, -0.02], rotation: [0, 0, 14] },
};

// --- Guest A (Bespectacled Man in Saturated Turquoise Jacket, Tall Sculpted Head & Leaning Posture) ---
nodes.guestA = { transform: { position: [-1.45, -1.04, 0.25], rotation: [0, 8, -4] } };
nodes.gA_body = {
  parent: "guestA",
  mesh: mesh({ capsule: { radius: 0.48, length: 0.92 } }, { material: "coatTurquoise" }),
  transform: { position: [0, 0.58, 0], scale: [1.14, 1.0, 0.78] },
};
nodes.gA_lapelL = {
  parent: "guestA",
  mesh: mesh({ box: { size: [0.16, 0.62, 0.12] } }, { material: "pillarPetrol" }),
  transform: { position: [-0.18, 0.82, 0.34], rotation: [0, 0, -16] },
};
nodes.gA_lapelR = {
  parent: "guestA",
  mesh: mesh({ box: { size: [0.16, 0.62, 0.12] } }, { material: "pillarPetrol" }),
  transform: { position: [0.18, 0.82, 0.34], rotation: [0, 0, 16] },
};
nodes.gA_shirt = {
  parent: "guestA",
  mesh: mesh({ cone: { radius: 0.24, height: 0.62, segments: 6 } }, { material: "brideWhite" }),
  transform: { position: [0, 0.84, 0.3], rotation: [180, 0, 0], scale: [1.0, 1.0, 0.32] },
};
nodes.gA_bow = {
  parent: "guestA",
  mesh: mesh({ box: { size: [0.32, 0.14, 0.1] } }, { material: "roseRed" }),
  transform: { position: [0, 1.12, 0.35] },
};
nodes.gA_head = { parent: "guestA", transform: { position: [0.02, 1.62, 0.06] } };
nodes.gA_skull = {
  parent: "gA_head",
  mesh: mesh({ sphere: { radius: 0.42, segments: 14 } }, { material: "skinCoral" }),
  transform: { position: [0, 0, 0], scale: [0.84, 1.18, 0.88] },
};
nodes.gA_jaw = {
  parent: "gA_head",
  mesh: mesh({ sphere: { radius: 0.32, segments: 10 } }, { material: "skinCoral" }),
  transform: { position: [0.02, -0.28, 0.1], scale: [0.95, 0.78, 0.82] },
};
nodes.gA_hair = {
  parent: "gA_head",
  mesh: mesh({ sphere: { radius: 0.44, segments: 12 } }, { material: "hairBrown" }),
  transform: { position: [-0.06, 0.26, -0.06], scale: [1.06, 0.66, 0.96] },
};
nodes.gA_nose = {
  parent: "gA_head",
  mesh: mesh({ capsule: { radius: 0.09, length: 0.22 } }, { material: "noseCoral" }),
  transform: { position: [0.1, -0.02, 0.4], rotation: [76, 0, -14] },
};
nodes.gA_mouth = {
  parent: "gA_head",
  mesh: mesh({ sphere: { radius: 0.11, segments: 8 } }, { material: "inkPlum" }),
  transform: { position: [0.06, -0.26, 0.36], scale: [0.9, 1.1, 0.4] },
};
for (const s of [-1, 1] as const) {
  nodes[`gA_eye_${s}`] = {
    parent: "gA_head",
    mesh: mesh({ sphere: { radius: 0.12, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [s * 0.15 + 0.04, 0.14, 0.32] },
  };
  nodes[`gA_pup_${s}`] = {
    parent: "gA_head",
    mesh: mesh({ sphere: { radius: 0.052, segments: 6 } }, { material: "inkPlum" }),
    transform: { position: [s * 0.15 + 0.06, 0.15, 0.43] },
  };
  nodes[`gA_gl_${s}`] = {
    parent: "gA_head",
    mesh: mesh({ torus: { radius: 0.15, tube: 0.028 } }, { material: "inkPlum" }),
    transform: { position: [s * 0.15 + 0.05, 0.14, 0.42], rotation: [90, 0, 0] },
  };
  nodes[`gA_leg_${s}`] = {
    parent: "guestA",
    mesh: mesh({ capsule: { radius: 0.14, length: 0.72 } }, { material: "suitNavy" }),
    transform: { position: [s * 0.22, -0.34, 0.38] },
  };
  nodes[`gA_arm_${s}`] = {
    parent: "guestA",
    mesh: mesh({ capsule: { radius: 0.15, length: 0.66 } }, { material: "coatTurquoise" }),
    transform: { position: [s * 0.48, 0.56, 0.24], rotation: [0, 0, -s * 28] },
  };
  nodes[`gA_hand_${s}`] = {
    parent: "guestA",
    mesh: mesh({ sphere: { radius: 0.14, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [s * 0.34, 0.2, 0.48] },
  };
}

// --- Guest B (Smaller Blond Boy with Swept Tuft Hair, Distinct Compact Proportions & Excited Lean) ---
nodes.guestB = { transform: { position: [-0.08, -1.08, 0.34], rotation: [0, -8, 3] } };
nodes.gB_body = {
  parent: "guestB",
  mesh: mesh({ capsule: { radius: 0.38, length: 0.72 } }, { material: "coatSage" }),
  transform: { position: [0, 0.46, 0], scale: [1.06, 1.0, 0.78] },
};
nodes.gB_shirt = {
  parent: "guestB",
  mesh: mesh({ cone: { radius: 0.2, height: 0.46, segments: 6 } }, { material: "brideWhite" }),
  transform: { position: [0, 0.68, 0.26], rotation: [180, 0, 0], scale: [1.0, 1.0, 0.3] },
};
nodes.gB_bow = {
  parent: "guestB",
  mesh: mesh({ box: { size: [0.24, 0.12, 0.08] } }, { material: "pillarPetrol" }),
  transform: { position: [0, 0.9, 0.3] },
};
nodes.gB_head = { parent: "guestB", transform: { position: [0, 1.38, 0.05] } };
nodes.gB_skull = {
  parent: "gB_head",
  mesh: mesh({ sphere: { radius: 0.42, segments: 14 } }, { material: "skinPeach" }),
  transform: { position: [0, 0, 0], scale: [1.04, 0.96, 0.94] },
};
nodes.gB_hairTop = {
  parent: "gB_head",
  mesh: mesh({ sphere: { radius: 0.4, segments: 12 } }, { material: "hairBlond" }),
  transform: { position: [-0.04, 0.28, -0.02], scale: [1.14, 0.65, 0.96] },
};
nodes.gB_tuft = {
  parent: "gB_head",
  mesh: mesh({ cone: { radius: 0.16, height: 0.42, segments: 8 } }, { material: "hairBlond" }),
  transform: { position: [0.22, 0.48, 0.16], rotation: [0, 0, -48] },
};
nodes.gB_nose = {
  parent: "gB_head",
  mesh: mesh({ sphere: { radius: 0.09, segments: 8 } }, { material: "noseCoral" }),
  transform: { position: [0.02, -0.04, 0.4] },
};
nodes.gB_mouth = {
  parent: "gB_head",
  mesh: mesh({ sphere: { radius: 0.1, segments: 8 } }, { material: "roseRed" }),
  transform: { position: [0.02, -0.22, 0.36], scale: [1.2, 0.75, 0.4] },
};
for (const s of [-1, 1] as const) {
  nodes[`gB_eye_${s}`] = {
    parent: "gB_head",
    mesh: mesh({ sphere: { radius: 0.12, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [s * 0.15, 0.08, 0.34] },
  };
  nodes[`gB_pup_${s}`] = {
    parent: "gB_head",
    mesh: mesh({ sphere: { radius: 0.054, segments: 6 } }, { material: "inkPlum" }),
    transform: { position: [s * 0.16, 0.09, 0.44] },
  };
  nodes[`gB_brow_${s}`] = {
    parent: "gB_head",
    mesh: mesh({ capsule: { radius: 0.026, length: 0.16 } }, { material: "hairBlond" }),
    transform: { position: [s * 0.16, 0.26, 0.38], rotation: [0, 0, 90 + s * 16] },
  };
  nodes[`gB_arm_${s}`] = {
    parent: "guestB",
    mesh: mesh({ capsule: { radius: 0.12, length: 0.56 } }, { material: "coatSage" }),
    transform: { position: [s * 0.4, 0.44, 0.2], rotation: [0, 0, -s * 34] },
  };
  nodes[`gB_leg_${s}`] = {
    parent: "guestB",
    mesh: mesh({ capsule: { radius: 0.11, length: 0.62 } }, { material: "suitNavy" }),
    transform: { position: [s * 0.18, -0.3, 0.34] },
  };
}

// --- Large Jolly Caricature Gentleman on the Right (Sculpted Jowls, Prominent Cheeks, Curled Moustache, Animated Hat!) ---
nodes.gentleman = { transform: { position: [2.05, -1.04, 0.32], rotation: [0, -12, 0] } };
nodes.gentTorso = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 1.1, segments: 18 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.66, 0], scale: [1.34, 0.98, 0.86] },
};
nodes.gentShoulderL = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.54, segments: 12 } }, { material: "suitNavy" }),
  transform: { position: [-1.18, 1.15, 0.06], scale: [1.15, 0.88, 0.88] },
};
nodes.gentShoulderR = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.54, segments: 12 } }, { material: "suitNavy" }),
  transform: { position: [1.18, 1.15, 0.06], scale: [1.15, 0.88, 0.88] },
};
nodes.gentVest = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.72, segments: 14 } }, { material: "brideWhite" }),
  transform: { position: [-0.08, 0.64, 0.56], scale: [0.88, 1.12, 0.56] },
};
for (let b = 0; b < 3; b++) {
  nodes[`gentBtn_${b}`] = {
    parent: "gentleman",
    mesh: mesh({ sphere: { radius: 0.06, segments: 6 } }, { material: "gold" }),
    transform: { position: [-0.08, 0.94 - b * 0.24, 0.96] },
  };
}
nodes.gentBow = {
  parent: "gentleman",
  mesh: mesh({ box: { size: [0.64, 0.24, 0.14] } }, { material: "roseRed" }),
  transform: { position: [-0.06, 1.4, 0.66] },
};
// Sculpted jowled caricature head
nodes.gentHead = { parent: "gentleman", transform: { position: [-0.06, 2.15, 0.1] } };
nodes.gentSkull = {
  parent: "gentHead",
  mesh: mesh({ sphere: { radius: 0.84, segments: 16 } }, { material: "skinPeach" }),
  transform: { position: [0, 0.1, 0], scale: [1.06, 1.02, 0.94] },
};
// Enormous peach jowls & rosy cheeks
for (const s of [-1, 1] as const) {
  nodes[`gentJowl_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ sphere: { radius: 0.52, segments: 12 } }, { material: "skinPeach" }),
    transform: { position: [s * 0.46, -0.26, 0.34], scale: [1.1, 0.92, 0.88] },
  };
  nodes[`gentCheek_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ sphere: { radius: 0.32, segments: 10 } }, { material: "skinCoral" }),
    transform: { position: [s * 0.52, -0.02, 0.64], scale: [1.1, 0.85, 0.6] },
  };
  nodes[`gentBrow_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ capsule: { radius: 0.075, length: 0.34 } }, { material: "hairBrown" }),
    transform: { position: [-0.14 + s * 0.28, 0.42, 0.76], rotation: [0, 0, 90 - s * 22] },
  };
  nodes[`gentEye_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ sphere: { radius: 0.12, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [-0.14 + s * 0.24, 0.2, 0.78], scale: [1.0, 0.72, 0.6] },
  };
  nodes[`gentPup_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ sphere: { radius: 0.055, segments: 6 } }, { material: "inkPlum" }),
    transform: { position: [-0.16 + s * 0.24, 0.2, 0.85] },
  };
  // Curled handlebar moustache wings
  nodes[`gentStache_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ capsule: { radius: 0.18, length: 0.56 } }, { material: "hairBrown" }),
    transform: { position: [-0.12 + s * 0.38, -0.22, 0.84], rotation: [0, 0, 90 - s * 18] },
  };
  nodes[`gentStacheTip_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ cone: { radius: 0.12, height: 0.32, segments: 6 } }, { material: "hairBrown" }),
    transform: { position: [-0.12 + s * 0.78, -0.14, 0.82], rotation: [0, 0, -s * 42] },
  };
}
nodes.gentNose = {
  parent: "gentHead",
  mesh: mesh({ sphere: { radius: 0.28, segments: 12 } }, { material: "noseCoral" }),
  transform: { position: [-0.16, -0.02, 0.88], scale: [1.18, 0.92, 0.94] },
};
// Articulated gentleman arms & cream gloves (animated to lift & hold hat across lower centre at 4.5s!)
nodes.gentArmL = {
  parent: "gentleman",
  mesh: mesh({ capsule: { radius: 0.28, length: 0.92 } }, { material: "suitNavy" }),
  transform: { position: [-1.14, 0.62, 0.34], rotation: [0, 0, 34] },
};
nodes.gentHandL = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.24, segments: 10 } }, { material: "brideWhite" }),
  transform: { position: [-0.84, 0.24, 0.86] },
};
nodes.gentArmR = {
  parent: "gentleman",
  mesh: mesh({ capsule: { radius: 0.28, length: 0.92 } }, { material: "suitNavy" }),
  transform: { position: [1.14, 0.62, 0.34], rotation: [0, 0, -34] },
};
nodes.gentHandR = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.24, segments: 10 } }, { material: "brideWhite" }),
  transform: { position: [0.84, 0.24, 0.86] },
};
for (const s of [-1, 1] as const) {
  nodes[`gentLeg_${s}`] = {
    parent: "gentleman",
    mesh: mesh({ capsule: { radius: 0.24, length: 0.8 } }, { material: "suitNavy" }),
    transform: { position: [s * 0.44, -0.34, 0.44] },
  };
}

// Gentleman's top hat — worn at 1.5s, lifted off at 3.0s, held inverted prominently across lower-centre at 4.5s!
nodes.gentHat = {
  parent: "gentleman",
  transform: { position: [-0.06, 2.98, 0.12], rotation: [0, 0, 5] },
};
nodes.gentHatBrim = {
  parent: "gentHat",
  mesh: mesh({ cylinder: { radius: 1.04, height: 0.12, segments: 18 } }, { material: "suitNavy" }),
  transform: { position: [0, 0, 0] },
};
nodes.gentHatCrown = {
  parent: "gentHat",
  mesh: mesh({ cylinder: { radius: 0.66, height: 0.96, segments: 18 } }, { material: "suitNavy" }),
  transform: { position: [0, 0.52, 0] },
};
nodes.gentHatBand = {
  parent: "gentHat",
  mesh: mesh({ cylinder: { radius: 0.68, height: 0.18, segments: 18 } }, { material: "roseRed" }),
  transform: { position: [0, 0.16, 0] },
};

export default defineScene({
  camera: {
    position: [-0.55, 0.55, 9.2],
    target: [-0.45, 0.45, -0.2],
    fov: 38,
  },
  environment: {
    background: { solid: "#568a98" },
    fog: atmosphericFog({
      color: "#fff0c4",
      density: 0.008,
      height: 1.0,
      heightFalloff: 6.5,
      start: 9.0,
      maxOpacity: 0.16,
      shafts: 0.22,
      shaftColor: "#ffebb2",
      anisotropy: 0.68,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.4, strength: 0.55 }),
    lights: {
      amb: { ambient: { color: "#ece2d8", intensity: 0.78 } },
      sun: {
        directional: {
          direction: [0.3, -0.52, -0.8],
          color: "#fff0c8",
          intensity: 2.65,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [-0.55, 0.25, 0.74],
          color: "#e6e8dc",
          intensity: 0.68,
        },
      },
    },
  },
  materials: {
    cathedralWall: celBand({ color: "#809a96", shadow: "#36505a" }),
    floorTeal: celBand({ color: "#6e8e88", shadow: "#324c54" }),
    glassIvory: { color: "#ffe9a6", emissive: "#ffe496", emissive_intensity: 0.45, unlit: true },
    glassSky: { color: "#88d4e6", emissive: "#6ac0d4", emissive_intensity: 0.25, unlit: true },
    glassCoral: { color: "#f69478", emissive: "#e87860", emissive_intensity: 0.25, unlit: true },
    bulbCream: { color: "#fff8d8", emissive: "#ffe8a4", emissive_intensity: 1.4, unlit: true },
    pillarPetrol: celBand({ color: "#315d6e", shadow: "#1a3342" }),
    pineGreen: celBand({ color: "#288456", shadow: "#144232" }),
    gold: celBand({ color: "#f4be3c", shadow: "#96581c" }),
    pewWood: celBand({ color: "#964628", shadow: "#481c22" }),
    pewSeat: celBand({ color: "#c2643a", shadow: "#622828" }),
    suitNavy: celBand({ color: "#283668", shadow: "#18193a" }),
    coatTurquoise: celBand({ color: "#1ca296", shadow: "#124c58" }),
    coatSage: celBand({ color: "#5c9278", shadow: "#284c48" }),
    brideWhite: celBand({ color: "#fff6ea", shadow: "#b89ec0" }),
    brideLilac: celBand({ color: "#e4d2f0", shadow: "#8c6ca4" }),
    skinPeach: celBand({ color: "#ffbe8c", shadow: "#c86248" }),
    skinCoral: celBand({ color: "#ffaa78", shadow: "#b85042" }),
    noseCoral: celBand({ color: "#f66858", shadow: "#9a2a38" }),
    roseRed: celBand({ color: "#f22842", shadow: "#881634" }),
    rosePink: celBand({ color: "#ff6680", shadow: "#a42848" }),
    hairBrown: celBand({ color: "#54241a", shadow: "#2a1222" }),
    hairBlond: celBand({ color: "#f6c654", shadow: "#a46428" }),
    inkPlum: celBand({ color: "#2c183c", shadow: "#180c24" }),
  },
  nodes,
  post: {
    exposure: 0.72,
    bloom: 0.08,
    bloom_threshold: 0.94,
    vignette: 0.06,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.32, radius: 0.65, bias: 0.03, power: 1.2, contactShadows: 0.35, contactLength: 0.4 }),
    grade: colorGrade({
      contrast: 1.08,
      saturation: 1.18,
      temperature: 0.1,
      shadows: "#381c48",
      highlights: "#fff2c6",
      split: 0.24,
      lut: "kodak_warm",
      lutStrength: 0.32,
    }),
    stylise: {
      ...inkLines({
        strength: 0.9,
        mode: "silhouette",
        width: 2.1,
        color: "#2a1638",
        depthThreshold: 0.07,
      }),
      ...lineBoil(10, 0.48),
      paper: 0.08,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Progressive push-in & rightward reframe: 1.5s wide -> 3.0s closer cropping bench feet -> 4.5s tight 3-character close-up!
      camPos: track("$camera", "position", [
        key(0, [-0.65, 0.55, 9.2]),
        key(1.5, [-0.55, 0.52, 9.0], "ease_in_out_sine"),
        key(3.0, [0.15, 0.68, 7.2], "ease_in_out_cubic"),
        key(4.5, [0.78, 0.82, 5.45], "ease_in_out_cubic"),
        key(6.0, [-0.65, 0.55, 9.2], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.55, 0.42, -0.2]),
        key(1.5, [-0.45, 0.44, -0.2], "ease_in_out_sine"),
        key(3.0, [0.22, 0.66, 0.1], "ease_in_out_cubic"),
        key(4.5, [0.65, 0.78, 0.32], "ease_in_out_cubic"),
        key(6.0, [-0.55, 0.42, -0.2], "ease_in_out_cubic"),
      ]),
      // Bouquet stays near bride through 3.0s -> sweeps across gentleman's face by 4.5s!
      bouquetPos: track("bouquet", "position", [
        key(0, [-2.35, 0.12, 0.92]),
        key(1.5, [-2.3, 0.14, 0.92], "ease_in_out_sine"),
        key(3.0, [-2.18, 0.28, 0.96], "ease_in_out_sine"),
        key(4.5, [1.15, 1.28, 1.38], "ease_out_cubic"),
        key(6.0, [-2.35, 0.12, 0.92], "ease_in_out_cubic"),
      ]),
      bouquetRot: track("bouquet", "rotation", [
        key(0, [0, 0, -10]),
        key(1.5, [0, 0, -12], "ease_in_out_sine"),
        key(3.0, [0, 0, 24], "ease_in_out_cubic"),
        key(4.5, [0, 0, -48], "ease_out_cubic"),
        key(6.0, [0, 0, -10], "ease_in_out_cubic"),
      ]),
      // Gentleman removes top hat & holds it inverted across lower centre at 4.5s!
      gentHatPos: track("gentHat", "position", [
        key(0, [-0.06, 2.98, 0.12]),
        key(1.5, [-0.06, 2.98, 0.12], "ease_in_out_sine"),
        key(3.0, [-0.55, 2.68, 0.62], "ease_in_out_cubic"),
        key(4.5, [-0.95, 0.76, 1.02], "ease_out_cubic"),
        key(6.0, [-0.06, 2.98, 0.12], "ease_in_out_cubic"),
      ]),
      gentHatRot: track("gentHat", "rotation", [
        key(0, [0, 0, 5]),
        key(1.5, [0, 0, 5], "ease_in_out_sine"),
        key(3.0, [14, 0, 42], "ease_in_out_cubic"),
        key(4.5, [18, 10, 168], "ease_out_cubic"),
        key(6.0, [0, 0, 5], "ease_in_out_cubic"),
      ]),
      // Expressive head turns & reactions across the pew
      gentHeadRot: track("gentHead", "rotation", [
        key(0, [0, -8, -2]),
        key(1.5, [0, -14, 4], "ease_in_out_sine"),
        key(3.0, [-6, -22, -6], "ease_in_out_sine"),
        key(4.5, [-10, -28, 6], "ease_out_cubic"),
        key(6.0, [0, -8, -2], "ease_in_out_sine"),
      ]),
      gAHeadRot: track("gA_head", "rotation", [
        key(0, [0, 6, 0]),
        key(1.5, [0, -8, -4], "ease_in_out_sine"),
        key(3.0, [-4, 14, 6], "ease_in_out_sine"),
        key(4.5, [-8, 22, 8], "ease_out_cubic"),
        key(6.0, [0, 6, 0], "ease_in_out_sine"),
      ]),
      gBHeadRot: track("gB_head", "rotation", [
        key(0, [0, -4, 0]),
        key(1.5, [0, -12, 4], "ease_in_out_sine"),
        key(3.0, [-6, 16, -6], "ease_in_out_sine"),
        key(4.5, [-10, 24, -8], "ease_out_cubic"),
        key(6.0, [0, -4, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
