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

const MODEL = "/showcase/cpp-styles/475.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });
const celBand = (o: { color: Color; shadow?: Color }) =>
  cel({
    color: o.color,
    thresholds: [0.34, 0.72],
    shadow_color: o.shadow ?? "#3d2044",
    softness: 0.04,
    rim: 0.14,
  });

/**
 * 475 — Hand-Inked Cel (Wedding Pew Reaction)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Luminous Parchment-Ivory Cathedral Stained-Glass Windows & Petrol-Blue Columns ---
nodes.backWall = {
  mesh: mesh({ box: { size: [26, 13, 0.3] } }, { material: "cathedralWall", cast_shadows: false }),
  transform: { position: [0, 3.0, -3.7] },
};
nodes.floor = {
  mesh: mesh({ box: { size: [26, 0.16, 13] } }, { material: "floorTeal", cast_shadows: false }),
  transform: { position: [0, -2.02, 0.5] },
};

const winMullions: Instance[] = [];
const roundelOuter: Instance[] = [];
const roundelInner: Instance[] = [];
for (let i = 0; i < 6; i++) {
  const x = -6.2 + i * 2.55;
  nodes[`winRect_${i}`] = {
    mesh: mesh({ box: { size: [1.76, 5.6, 0.08] } }, { material: "glassIvory", cast_shadows: false }),
    transform: { position: [x, 1.9, -3.52] },
  };
  nodes[`winArch_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.88, height: 0.08, segments: 18 } }, { material: "glassIvory", cast_shadows: false }),
    transform: { position: [x, 4.7, -3.52], rotation: [90, 0, 0] },
  };
  winMullions.push({ position: [x, 2.2, -3.45], scale: [0.06, 5.4, 0.05] });
  winMullions.push({ position: [x, 1.85, -3.45], scale: [1.72, 0.06, 0.05] });
  winMullions.push({ position: [x, 3.45, -3.45], scale: [1.72, 0.06, 0.05] });
  for (let r = 0; r < 3; r++) {
    roundelOuter.push({ position: [x, 1.05 + r * 1.45, -3.48], rotation: [90, 0, 0], scale: [0.34, 0.06, 0.34] });
    roundelInner.push({ position: [x, 1.05 + r * 1.45, -3.46], rotation: [90, 0, 0], scale: [0.18, 0.07, 0.18] });
  }
  nodes[`col_${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.32, height: 9.4, segments: 14 } }, { material: "pillarPetrol" }),
    transform: { position: [x - 1.28, 2.4, -3.05] },
  };
  for (const ry of [1.75, 2.22, 3.9]) {
    nodes[`colRing_${i}_${ry}`] = {
      mesh: mesh({ cylinder: { radius: 0.38, height: 0.13, segments: 14 } }, { material: "gold" }),
      transform: { position: [x - 1.28, ry, -3.05] },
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

// --- Irregular Pine Garland Swags with Widely Spaced Glowing Red & Ivory Bulbs ---
const garlandLeafs: Instance[] = [];
const garlandWarm: Instance[] = [];
const garlandRed: Instance[] = [];
for (let s = 0; s < 5; s++) {
  const x0 = -6.2 + s * 2.55;
  const segs = 12;
  for (let k = 0; k < segs; k++) {
    const tm = (k + 0.5) / segs;
    const gx = x0 + tm * 2.55;
    const gy = 4.3 - Math.sin(tm * Math.PI) * 1.45;
    const dy = (-Math.cos(tm * Math.PI) * Math.PI * 1.45) / 2.55;
    const ang = (Math.atan(dy) * 180) / Math.PI;
    garlandLeafs.push({
      position: [gx, gy, -2.5],
      rotation: [0, 0, 90 + ang],
      scale: [0.22, 0.34, 0.2],
    });
    if (k % 3 === 0) {
      garlandWarm.push({ position: [gx, gy - 0.14, -2.32], scale: [0.1, 0.1, 0.1] });
    } else if (k % 3 === 1) {
      garlandRed.push({ position: [gx, gy - 0.1, -2.34], scale: [0.09, 0.09, 0.09] });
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

// --- Mahogany-Oak Church Pew with Cushions & Finials ---
nodes.pewBack = {
  mesh: mesh({ rounded_box: { size: [6.8, 1.5, 0.24], radius: 0.06 } }, { material: "pewWood" }),
  transform: { position: [0.8, -0.35, -0.6] },
};
nodes.pewTopRail = {
  mesh: mesh({ capsule: { radius: 0.12, length: 6.85 } }, { material: "pewSeat" }),
  transform: { position: [0.8, 0.4, -0.58], rotation: [0, 0, 90] },
};
nodes.pewSeat = {
  mesh: mesh({ rounded_box: { size: [6.8, 0.26, 1.32], radius: 0.08 } }, { material: "pewSeat" }),
  transform: { position: [0.8, -1.16, 0.0] },
};
nodes.pewCushion = {
  mesh: mesh({ rounded_box: { size: [6.4, 0.14, 1.04], radius: 0.06 } }, { material: "pewCushion" }),
  transform: { position: [0.8, -0.99, 0.02] },
};
for (const [px, tag] of [
  [-2.45, "L"],
  [4.05, "R"],
] as const) {
  nodes[`pewEnd_${tag}`] = {
    mesh: mesh({ rounded_box: { size: [0.28, 2.28, 1.38], radius: 0.08 } }, { material: "pewWood" }),
    transform: { position: [px, -0.9, -0.05] },
  };
  nodes[`pewFinial_${tag}`] = {
    mesh: mesh({ sphere: { radius: 0.2, segments: 10 } }, { material: "gold" }),
    transform: { position: [px, 0.44, -0.58] },
  };
}

// --- Groom (left) with Sculpted Coat, Head & Top Hat ---
nodes.groom = { transform: { position: [-4.2, -1.9, 0.3], rotation: [0, 18, 0] } };
nodes.groomBody = {
  parent: "groom",
  mesh: mesh(part("gent_coat"), { material: "suitNavy" }),
  transform: { position: [0, 0.4, 0], scale: [1.05, 1.12, 1.0] },
};
nodes.groomHead = {
  parent: "groom",
  mesh: mesh(part("guest_head_a"), { material: "skinPeach" }),
  transform: { position: [0, 2.32, 0.04], scale: [1.1, 1.1, 1.1] },
};
nodes.groomHat = {
  parent: "groom",
  mesh: mesh(part("gent_hat"), { material: "suitNavy" }),
  transform: { position: [0, 2.68, 0.02], rotation: [0, 0, 5], scale: [0.58, 0.64, 0.58] },
};

// --- Bride with Draped Layered Gown, Veil & Sculpted Profile ---
nodes.bride = { transform: { position: [-2.85, -1.9, 0.46], rotation: [0, 18, 0] } };
nodes.brideGown = {
  parent: "bride",
  mesh: mesh(part("bride_gown"), { material: "brideWhite" }),
  transform: { position: [0, 0, 0], scale: [1.18, 1.18, 1.12] },
};
nodes.brideHead = {
  parent: "bride",
  mesh: mesh(part("guest_head_b"), { material: "skinPeach" }),
  transform: { position: [0.08, 2.32, 0.06], scale: [1.05, 1.08, 1.05] },
};
nodes.brideHair = {
  parent: "bride",
  mesh: mesh({ sphere: { radius: 0.42, segments: 12 } }, { material: "hairBrown" }),
  transform: { position: [-0.08, 2.48, -0.05], scale: [1.04, 0.94, 0.96] },
};
nodes.brideArmR = {
  parent: "bride",
  mesh: mesh(part("gent_arm"), { material: "skinPeach" }),
  transform: { position: [0.3, 1.98, 0.14], rotation: [0, 0, 42], scale: [0.78, 0.78, 0.78] },
};

// --- Sculpted Rose Bouquet (starts with Bride -> sweeps across Gentleman's face at 4.5s!) ---
nodes.bouquet = {
  mesh: mesh(part("bouquet"), { material: "roseRed" }),
  transform: { position: [-2.2, 0.24, 0.96], rotation: [0, 0, -14], scale: [1.45, 1.45, 1.45] },
};

// --- Guest A (Bespectacled Man in Subdued Teal Jacket, Sculpted Elongated Head & Bent Seated Legs) ---
nodes.guestA = { transform: { position: [-1.42, -1.04, 0.26], rotation: [0, 14, -4] } };
nodes.gA_body = {
  parent: "guestA",
  mesh: mesh(part("guest_torso"), { material: "coatTurquoise" }),
  transform: { position: [0, 0.04, 0], scale: [1.1, 1.12, 1.04] },
};
nodes.gA_bow = {
  parent: "guestA",
  mesh: mesh({ box: { size: [0.28, 0.12, 0.09] } }, { material: "roseRed" }),
  transform: { position: [0, 1.14, 0.34] },
};
nodes.gA_head = { parent: "guestA", transform: { position: [0.02, 1.62, 0.06] } };
nodes.gA_skull = {
  parent: "gA_head",
  mesh: mesh(part("guest_head_a"), { material: "skinCoral" }),
  transform: { position: [0, 0, 0], scale: [1.08, 1.12, 1.08] },
};
nodes.gA_hair = {
  parent: "gA_head",
  mesh: mesh({ sphere: { radius: 0.4, segments: 12 } }, { material: "hairBrown" }),
  transform: { position: [-0.04, 0.28, -0.06], scale: [1.04, 0.62, 0.96] },
};
for (const s of [-1, 1] as const) {
  nodes[`gA_gl_${s}`] = {
    parent: "gA_head",
    mesh: mesh({ torus: { radius: 0.13, tube: 0.024 } }, { material: "inkPlum" }),
    transform: { position: [s * 0.14 + 0.03, 0.1, 0.36], rotation: [90, 0, 0] },
  };
  nodes[`gA_leg_${s}`] = {
    parent: "guestA",
    mesh: mesh(part("guest_leg"), { material: "suitNavy" }),
    transform: { position: [s * 0.22, -0.02, 0.12], scale: [0.98, 1.0, 0.98] },
  };
  nodes[`gA_arm_${s}`] = {
    parent: "guestA",
    mesh: mesh(part("gent_arm"), { material: "coatTurquoise" }),
    transform: { position: [s * 0.44, 0.94, 0.08], scale: [s * 0.85, 0.85, 0.85] },
  };
}

// --- Guest B (Compact Blond Boy with Swept Tuft & Distinct Seated Proportions) ---
nodes.guestB = { transform: { position: [-0.05, -1.08, 0.34], rotation: [0, -10, 3] } };
nodes.gB_body = {
  parent: "guestB",
  mesh: mesh(part("guest_torso"), { material: "coatSage" }),
  transform: { position: [0, 0.02, 0], scale: [0.88, 0.88, 0.88] },
};
nodes.gB_head = { parent: "guestB", transform: { position: [0, 1.32, 0.05] } };
nodes.gB_skull = {
  parent: "gB_head",
  mesh: mesh(part("guest_head_b"), { material: "skinPeach" }),
  transform: { position: [0, 0, 0], scale: [1.05, 1.05, 1.05] },
};
nodes.gB_hairTop = {
  parent: "gB_head",
  mesh: mesh({ sphere: { radius: 0.36, segments: 12 } }, { material: "hairBlond" }),
  transform: { position: [-0.04, 0.24, -0.03], scale: [1.1, 0.62, 0.94] },
};
nodes.gB_tuft = {
  parent: "gB_head",
  mesh: mesh({ cone: { radius: 0.14, height: 0.36, segments: 8 } }, { material: "hairBlond" }),
  transform: { position: [0.2, 0.44, 0.14], rotation: [0, 0, -48] },
};
for (const s of [-1, 1] as const) {
  nodes[`gB_eye_${s}`] = {
    parent: "gB_head",
    mesh: mesh({ sphere: { radius: 0.09, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [s * 0.13, 0.06, 0.31] },
  };
  nodes[`gB_pup_${s}`] = {
    parent: "gB_head",
    mesh: mesh({ sphere: { radius: 0.042, segments: 6 } }, { material: "inkPlum" }),
    transform: { position: [s * 0.14, 0.07, 0.39] },
  };
  nodes[`gB_leg_${s}`] = {
    parent: "guestB",
    mesh: mesh(part("guest_leg"), { material: "suitNavy" }),
    transform: { position: [s * 0.18, -0.04, 0.12], scale: [0.84, 0.86, 0.84] },
  };
  nodes[`gB_arm_${s}`] = {
    parent: "guestB",
    mesh: mesh(part("gent_arm"), { material: "coatSage" }),
    transform: { position: [s * 0.36, 0.78, 0.08], scale: [s * 0.74, 0.74, 0.74] },
  };
}

// --- Lead Gentleman on the Right (broad imposing silhouette + sculpted pear head + animated hands & hat!) ---
nodes.gentleman = { transform: { position: [1.95, -1.04, 0.34], rotation: [0, -16, 0], scale: [1.26, 0.98, 1.12] } };
nodes.gentCoat = {
  parent: "gentleman",
  mesh: mesh(part("gent_coat"), { material: "suitNavy" }),
  transform: { position: [0, -0.1, 0], scale: [1.55, 1.32, 1.4] },
};
nodes.gentVest = {
  parent: "gentleman",
  mesh: mesh({ sphere: { radius: 0.54, segments: 14 } }, { material: "brideWhite" }),
  transform: { position: [-0.04, 0.72, 0.44], scale: [0.78, 1.15, 0.48] },
};
nodes.gentBow = {
  parent: "gentleman",
  mesh: mesh({ box: { size: [0.5, 0.2, 0.12] } }, { material: "roseRed" }),
  transform: { position: [-0.04, 1.46, 0.54] },
};
nodes.gentHead = { parent: "gentleman", transform: { position: [-0.04, 2.28, 0.1] } };
nodes.gentSkull = {
  parent: "gentHead",
  mesh: mesh(part("gent_head"), { material: "skinPeach" }),
  transform: { position: [0, 0, 0], scale: [1.45, 1.42, 1.4] },
};
for (const s of [-1, 1] as const) {
  nodes[`gentBrow_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ capsule: { radius: 0.055, length: 0.28 } }, { material: "hairBrown" }),
    transform: { position: [-0.08 + s * 0.22, 0.3, 0.58], rotation: [0, 0, 90 - s * 22] },
  };
  nodes[`gentEye_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ sphere: { radius: 0.095, segments: 8 } }, { material: "brideWhite" }),
    transform: { position: [-0.08 + s * 0.2, 0.14, 0.58], scale: [1.0, 0.72, 0.6] },
  };
  nodes[`gentPup_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ sphere: { radius: 0.045, segments: 6 } }, { material: "inkPlum" }),
    transform: { position: [-0.1 + s * 0.2, 0.14, 0.65] },
  };
  nodes[`gentStache_${s}`] = {
    parent: "gentHead",
    mesh: mesh({ capsule: { radius: 0.13, length: 0.44 } }, { material: "hairBrown" }),
    transform: { position: [-0.08 + s * 0.3, -0.22, 0.64], rotation: [0, 0, 90 - s * 18] },
  };
  nodes[`gentLeg_${s}`] = {
    parent: "gentleman",
    mesh: mesh(part("guest_leg"), { material: "suitNavy" }),
    transform: { position: [s * 0.38, -0.02, 0.16], scale: [1.18, 1.12, 1.14] },
  };
}
nodes.gentArmL = {
  parent: "gentleman",
  mesh: mesh(part("gent_arm"), { material: "suitNavy" }),
  transform: { position: [-0.74, 1.38, 0.14], rotation: [0, 0, 12], scale: [-1.25, 1.25, 1.25] },
};
nodes.gentArmR = {
  parent: "gentleman",
  mesh: mesh(part("gent_arm"), { material: "suitNavy" }),
  transform: { position: [0.74, 1.38, 0.14], rotation: [0, 0, -12], scale: [1.25, 1.25, 1.25] },
};

// Independent animated top hat — worn at 1.5s, launched airborne toward screen-left at 3.0s, held inverted in both hands at 4.5s!
nodes.gentHat = {
  mesh: mesh(part("gent_hat"), { material: "suitNavy" }),
  transform: { position: [1.9, 1.62, 0.45], rotation: [0, -16, 4], scale: [0.85, 0.85, 0.85] },
};

export default defineScene({
  camera: {
    position: [-0.45, 0.52, 11.1],
    target: [-0.35, 0.42, -0.15],
    fov: 38,
  },
  environment: {
    background: { solid: "#5c8892" },
    fog: atmosphericFog({
      color: "#fff2c6",
      density: 0.008,
      height: 1.0,
      heightFalloff: 6.5,
      start: 10.0,
      maxOpacity: 0.18,
      shafts: 0.24,
      shaftColor: "#fff0bc",
      anisotropy: 0.68,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 2.0, softness: 1.4, strength: 0.6 }),
    lights: {
      amb: { ambient: { color: "#ebe2d4", intensity: 0.78 } },
      sun: {
        directional: {
          direction: [0.3, -0.52, -0.8],
          color: "#fff2cc",
          intensity: 2.55,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [-0.55, 0.25, 0.74],
          color: "#e2e4d8",
          intensity: 0.65,
        },
      },
    },
  },
  materials: {
    cathedralWall: celBand({ color: "#689098", shadow: "#2a4e5c" }),
    floorTeal: celBand({ color: "#588286", shadow: "#26444e" }),
    glassIvory: { color: "#fff2ba", emissive: "#ffe99e", emissive_intensity: 0.72, unlit: true },
    glassSky: { color: "#7ad6e6", emissive: "#58c0d4", emissive_intensity: 0.32, unlit: true },
    glassCoral: { color: "#f69c78", emissive: "#e67c58", emissive_intensity: 0.28, unlit: true },
    bulbCream: { color: "#fff8dc", emissive: "#ffeaac", emissive_intensity: 1.55, unlit: true },
    pillarPetrol: celBand({ color: "#26687c", shadow: "#143848" }),
    pineGreen: celBand({ color: "#2a7c52", shadow: "#14422e" }),
    gold: celBand({ color: "#f0be46", shadow: "#96601e" }),
    pewWood: celBand({ color: "#8a4228", shadow: "#481c20" }),
    pewSeat: celBand({ color: "#b6623a", shadow: "#622824" }),
    pewCushion: celBand({ color: "#a8303e", shadow: "#581624" }),
    suitNavy: celBand({ color: "#1c2656", shadow: "#0e1232" }),
    coatTurquoise: celBand({ color: "#189490", shadow: "#0c4c54" }),
    coatSage: celBand({ color: "#4e9678", shadow: "#204e42" }),
    brideWhite: celBand({ color: "#fffaf2", shadow: "#b8a2c0" }),
    skinPeach: celBand({ color: "#f89e68", shadow: "#b84e52" }),
    skinCoral: celBand({ color: "#f28e64", shadow: "#a8444c" }),
    roseRed: celBand({ color: "#d62236", shadow: "#741022" }),
    hairBrown: celBand({ color: "#58281c", shadow: "#2a121a" }),
    hairBlond: celBand({ color: "#ecbe56", shadow: "#965e22" }),
    inkPlum: celBand({ color: "#241438", shadow: "#120820" }),
  },
  nodes,
  post: {
    exposure: 0.78,
    bloom: 0.14,
    bloom_threshold: 0.92,
    vignette: 0.06,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.36, radius: 0.6, bias: 0.03, power: 1.2, contactShadows: 0.38, contactLength: 0.38 }),
    grade: colorGrade({
      contrast: 1.1,
      saturation: 1.14,
      temperature: 0.14,
      shadows: "#28163a",
      highlights: "#fff6cc",
      split: 0.22,
      lut: "kodak_warm",
      lutStrength: 0.32,
    }),
    stylise: {
      ...inkLines({
        strength: 0.92,
        mode: "silhouette",
        width: 2.35,
        color: "#221234",
        depthThreshold: 0.075,
      }),
      paper: 0.06,
      paper_scale: 1.6,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Closer +18% framing, lower bench baseline at 3.0s, right-shifted 4.5s close-up cropping bride cleanly!
      camPos: track("$camera", "position", [
        key(0, [-0.35, 0.56, 9.3]),
        key(1.5, [-0.25, 0.54, 9.1], "ease_in_out_sine"),
        key(3.0, [0.1, 0.88, 7.9], "ease_in_out_cubic"),
        key(4.5, [1.25, 0.72, 5.95], "ease_in_out_cubic"),
        key(6.0, [-0.35, 0.56, 9.3], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [-0.25, 0.44, -0.15]),
        key(1.5, [-0.15, 0.44, -0.15], "ease_in_out_sine"),
        key(3.0, [0.12, 0.78, 0.08], "ease_in_out_cubic"),
        key(4.5, [1.18, 0.55, 0.3], "ease_in_out_cubic"),
        key(6.0, [-0.25, 0.44, -0.15], "ease_in_out_cubic"),
      ]),
      bouquetPos: track("bouquet", "position", [
        key(0, [-2.25, 0.22, 0.96]),
        key(1.5, [-2.2, 0.24, 0.96], "ease_in_out_sine"),
        key(3.0, [-2.05, 0.42, 1.02], "ease_in_out_sine"),
        key(4.5, [1.35, 1.18, 1.32], "ease_out_cubic"),
        key(6.0, [-2.25, 0.22, 0.96], "ease_in_out_cubic"),
      ]),
      bouquetRot: track("bouquet", "rotation", [
        key(0, [0, 0, -12]),
        key(1.5, [0, 0, -14], "ease_in_out_sine"),
        key(3.0, [0, 0, 12], "ease_in_out_cubic"),
        key(4.5, [0, 0, -44], "ease_out_cubic"),
        key(6.0, [0, 0, -12], "ease_in_out_cubic"),
      ]),
      // Lowered & left-shifted airborne hat at 3.0s so full hat clears top frame boundary cleanly!
      gentHatPos: track("gentHat", "position", [
        key(0, [1.9, 1.72, 0.45]),
        key(1.5, [1.9, 1.72, 0.45], "ease_in_out_sine"),
        key(3.0, [-3.1, 1.52, 1.05], "ease_in_out_cubic"),
        key(4.5, [1.45, -0.22, 1.2], "ease_out_cubic"),
        key(6.0, [1.9, 1.72, 0.45], "ease_in_out_cubic"),
      ]),
      gentHatRot: track("gentHat", "rotation", [
        key(0, [0, -16, 4]),
        key(1.5, [0, -16, 4], "ease_in_out_sine"),
        key(3.0, [12, 10, 38], "ease_in_out_cubic"),
        key(4.5, [16, -12, 174], "ease_out_cubic"),
        key(6.0, [0, -16, 4], "ease_in_out_cubic"),
      ]),
      gentHeadRot: track("gentHead", "rotation", [
        key(0, [0, -8, -2]),
        key(1.5, [0, -14, 4], "ease_in_out_sine"),
        key(3.0, [-8, -24, -6], "ease_in_out_sine"),
        key(4.5, [-12, -30, 8], "ease_out_cubic"),
        key(6.0, [0, -8, -2], "ease_in_out_sine"),
      ]),
      gAHeadRot: track("gA_head", "rotation", [
        key(0, [0, 6, 0]),
        key(1.5, [0, -6, -3], "ease_in_out_sine"),
        key(3.0, [-14, 16, 6], "ease_in_out_sine"),
        key(4.5, [-8, 28, 6], "ease_out_cubic"),
        key(6.0, [0, 6, 0], "ease_in_out_sine"),
      ]),
      gBHeadRot: track("gB_head", "rotation", [
        key(0, [0, -4, 0]),
        key(1.5, [0, -10, 4], "ease_in_out_sine"),
        key(3.0, [-16, 18, -6], "ease_in_out_sine"),
        key(4.5, [-10, 28, -8], "ease_out_cubic"),
        key(6.0, [0, -4, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
