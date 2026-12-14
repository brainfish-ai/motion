import {
  ambientOcclusion,
  cel,
  colorGrade,
  defineScene,
  halftone,
  inkLines,
  key,
  mesh,
  softShadows,
  track,
  type Node,
} from "@motion-sdk/scene";

/**
 * 496 — Comic Book Workshop
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Heavy variable-width comic ink lines (`inkLines({ width: 3.4, pressure: 0.65 })`),
 * cel-shaded surfaces, subtle Ben-Day halftone, giant rotating workshop gears,
 * splashing crimson paint drum, and startled mustachioed inventor.
 */

const nodes: Record<string, Node> = {};

// Warm amber factory wall + cool teal-slate floor + railing
nodes.wall = {
  mesh: mesh({ box: { size: [26, 14, 0.6] } }, { material: "amberWall" }),
  transform: { position: [0, 3.8, -5.8] },
};
nodes.floor = {
  mesh: mesh({ box: { size: [26, 0.5, 14] } }, { material: "tealFloor" }),
  transform: { position: [0, -2.55, 0] },
};
nodes.railBar = {
  mesh: mesh({ box: { size: [22, 0.14, 0.14] } }, { material: "navyDark" }),
  transform: { position: [0, -0.35, -2.8] },
};
for (let i = 0; i < 15; i++) {
  nodes[`railPost${i}`] = {
    mesh: mesh({ box: { size: [0.1, 2.0, 0.1] } }, { material: "navyDark" }),
    transform: { position: [-9.8 + i * 1.4, -1.35, -2.8] },
  };
}

// Hanging workshop pendant lamps across top
for (let i = 0; i < 6; i++) {
  const x = -6.2 + i * 2.45;
  nodes[`cord${i}`] = {
    mesh: mesh({ cylinder: { radius: 0.04, height: 3.2, segments: 8 } }, { material: "inkBlack" }),
    transform: { position: [x, 4.9, -2.2 - (i % 2) * 1.4] },
  };
  nodes[`shade${i}`] = {
    mesh: mesh({ cone: { radius: 0.62, height: 0.42, segments: 14 } }, { material: "lampShade" }),
    transform: { position: [x, 3.3, -2.2 - (i % 2) * 1.4] },
  };
  nodes[`bulb${i}`] = {
    mesh: mesh({ sphere: { radius: 0.22 } }, { material: "lampGlow" }),
    transform: { position: [x, 3.08, -2.2 - (i % 2) * 1.4] },
  };
}

// Giant rotating background workshop gears
function addGear(id: string, x: number, y: number, z: number, radius: number, teeth: number) {
  nodes[id] = { transform: { position: [x, y, z] } };
  nodes[`${id}Rim`] = {
    parent: id,
    mesh: mesh({ torus: { radius, tube: radius * 0.22 } }, { material: "gearBronze" }),
    transform: { rotation: [90, 0, 0] },
  };
  nodes[`${id}Hub`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: radius * 0.34, height: 0.35, segments: 12 } }, { material: "gearBronze" }),
    transform: { rotation: [90, 0, 0] },
  };
  for (let s = 0; s < 6; s++) {
    nodes[`${id}Spoke${s}`] = {
      parent: id,
      mesh: mesh({ box: { size: [radius * 1.8, radius * 0.14, 0.22] } }, { material: "gearBronze" }),
      transform: { rotation: [0, 0, (s * 180) / 6] },
    };
  }
  for (let t = 0; t < teeth; t++) {
    const a = (t / teeth) * Math.PI * 2;
    nodes[`${id}Tooth${t}`] = {
      parent: id,
      mesh: mesh({ box: { size: [radius * 0.24, radius * 0.28, 0.3] } }, { material: "gearBronze" }),
      transform: {
        position: [Math.cos(a) * (radius * 1.18), Math.sin(a) * (radius * 1.18), 0],
        rotation: [0, 0, (a * 180) / Math.PI],
      },
    };
  }
}
addGear("gearA", -5.2, -0.3, -4.4, 1.85, 14);
addGear("gearB", 1.1, -0.2, -4.6, 1.55, 12);
addGear("gearC", 5.6, 0.1, -4.4, 2.0, 16);

// --- Left: Robotic paint-mixer arm + striped crimson paint barrel ---
nodes.robotBase = {
  mesh: mesh({ cylinder: { radius: 0.55, height: 0.5, segments: 12 } }, { material: "navyDark" }),
  transform: { position: [-4.2, -2.05, 0.2] },
};
nodes.robotPillar = {
  mesh: mesh({ cylinder: { radius: 0.34, height: 3.8, segments: 12 } }, { material: "navyDark" }),
  transform: { position: [-4.2, -0.1, 0.2] },
};
nodes.robotShoulder = {
  mesh: mesh({ cylinder: { radius: 0.52, height: 0.65, segments: 14 } }, { material: "mechYellow" }),
  transform: { position: [-4.2, 1.9, 0.2], rotation: [90, 0, 0] },
};
nodes.robotArm = {
  transform: { position: [-4.2, 1.9, 0.2], rotation: [0, 0, -24] },
};
nodes.robotBeam = {
  parent: "robotArm",
  mesh: mesh({ box: { size: [2.5, 0.44, 0.4] } }, { material: "navyDark" }),
  transform: { position: [1.25, 0, 0] },
};
nodes.robotStripe = {
  parent: "robotArm",
  mesh: mesh({ box: { size: [2.1, 0.18, 0.44] } }, { material: "creamWhite" }),
  transform: { position: [1.25, 0.04, 0] },
};
nodes.robotElbow = {
  parent: "robotArm",
  mesh: mesh({ cylinder: { radius: 0.42, height: 0.56, segments: 12 } }, { material: "mechYellow" }),
  transform: { position: [2.45, 0, 0], rotation: [90, 0, 0] },
};
nodes.robotPlunger = {
  parent: "robotArm",
  mesh: mesh({ cylinder: { radius: 0.16, height: 2.0, segments: 10 } }, { material: "navyDark" }),
  transform: { position: [2.45, -1.0, 0] },
};

// Paint drum with yellow band & red paint rim
nodes.barrel = {
  mesh: mesh({ cylinder: { radius: 0.98, height: 1.75, segments: 18 } }, { material: "navyDark" }),
  transform: { position: [-1.95, -1.42, 0.35] },
};
nodes.barrelBand = {
  mesh: mesh({ cylinder: { radius: 1.01, height: 0.22, segments: 18 } }, { material: "mechYellow" }),
  transform: { position: [-1.95, -1.85, 0.35] },
};
nodes.barrelPaint = {
  mesh: mesh({ cylinder: { radius: 0.92, height: 0.18, segments: 18 } }, { material: "paintRed" }),
  transform: { position: [-1.95, -0.52, 0.35] },
};

// Dramatic sculpted comic red paint splash curling upward!
nodes.splash = { transform: { position: [-1.5, -0.4, 0.45] } };
const splashArc: Array<[number, number, number, number]> = [
  [-0.1, 0.4, 0.32, 0],
  [0.15, 0.95, 0.44, -18],
  [0.55, 1.55, 0.52, -40],
  [1.08, 1.82, 0.48, -78],
  [1.48, 1.55, 0.38, -125],
  [1.52, 1.0, 0.34, -165],
  [1.15, 0.65, 0.28, 140],
];
splashArc.forEach(([x, y, r, rot], i) => {
  nodes[`splashSeg${i}`] = {
    parent: "splash",
    mesh: mesh({ sphere: { radius: r } }, { material: "paintRed" }),
    transform: { position: [x, y, 0.1], scale: [1.35, 0.72, 0.7], rotation: [0, 0, rot] },
  };
});
const drops: Array<[number, number, number]> = [
  [-0.95, 0.25, 0.16],
  [-0.82, 0.75, 0.13],
  [0.95, 2.25, 0.15],
  [1.75, 2.15, 0.17],
  [2.35, 2.22, 0.16],
  [1.72, 0.22, 0.14],
];
drops.forEach(([x, y, r], i) => {
  nodes[`drop${i}`] = {
    parent: "splash",
    mesh: mesh({ sphere: { radius: r } }, { material: "paintRed" }),
    transform: { position: [x, y, 0.3], scale: [1.3, 0.75, 0.75] },
  };
});

// --- Right: Muscular mustachioed comic inventor ---
nodes.hero = { transform: { position: [2.85, -2.3, 0.65] } };
// Chunky white boots with thick black soles
for (const [tag, x, z, rot] of [
  ["L", -0.82, 0.48, 18],
  ["R", 0.92, -0.1, -12],
] as const) {
  nodes[`sole${tag}`] = {
    parent: "hero",
    mesh: mesh({ rounded_box: { size: [1.55, 0.34, 0.65], radius: 0.08 } }, { material: "inkBlack" }),
    transform: { position: [x, 0.18, z], rotation: [0, rot, 0] },
  };
  nodes[`boot${tag}`] = {
    parent: "hero",
    mesh: mesh({ rounded_box: { size: [1.32, 0.62, 0.58], radius: 0.18 } }, { material: "creamWhite" }),
    transform: { position: [x + 0.06, 0.56, z], rotation: [0, rot, 0] },
  };
}
// Navy trousers
nodes.legL = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.34, length: 1.4 } }, { material: "navyDark" }),
  transform: { position: [-0.42, 1.45, 0.24], rotation: [0, 0, -14] },
};
nodes.legR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.34, length: 1.4 } }, { material: "navyDark" }),
  transform: { position: [0.48, 1.45, 0.0], rotation: [0, 0, 22] },
};
// Broad cream-shirted torso & folded muscular arms
nodes.torso = {
  parent: "hero",
  mesh: mesh({ rounded_box: { size: [1.75, 1.55, 0.92], radius: 0.32 } }, { material: "creamWhite" }),
  transform: { position: [0.1, 3.02, 0.05] },
};
nodes.tie = {
  parent: "hero",
  mesh: mesh({ cone: { radius: 0.26, height: 0.85, segments: 6 } }, { material: "paintRed" }),
  transform: { position: [-0.08, 3.48, 0.64], rotation: [0, 0, 180] },
};
nodes.armL = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.42, length: 1.15 } }, { material: "creamWhite" }),
  transform: { position: [-0.72, 2.95, 0.35], rotation: [0, 0, -28] },
};
nodes.armR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.42, length: 1.15 } }, { material: "creamWhite" }),
  transform: { position: [0.88, 3.05, 0.35], rotation: [0, 0, 26] },
};
nodes.fistL = {
  parent: "hero",
  mesh: mesh({ sphere: { radius: 0.26 } }, { material: "creamWhite" }),
  transform: { position: [-0.28, 3.12, 0.76] },
};
nodes.fistR = {
  parent: "hero",
  mesh: mesh({ sphere: { radius: 0.26 } }, { material: "creamWhite" }),
  transform: { position: [0.22, 3.04, 0.76] },
};
// Head, big comic eyes, black handlebar mustache, navy beret
nodes.heroHead = {
  parent: "hero",
  mesh: mesh({ sphere: { radius: 0.66 } }, { material: "warmSkin" }),
  transform: { position: [-0.12, 4.38, 0.16], scale: [1.02, 1.05, 0.9] },
};
nodes.heroBeret = {
  parent: "hero",
  mesh: mesh({ sphere: { radius: 0.74 } }, { material: "navyDark" }),
  transform: { position: [0.02, 5.02, 0.04], scale: [1.14, 0.64, 1.0], rotation: [0, 0, 18] },
};
for (const [tag, x] of [
  ["L", -0.42],
  ["R", -0.06],
] as const) {
  nodes[`eyeW${tag}`] = {
    parent: "hero",
    mesh: mesh({ sphere: { radius: 0.21 } }, { material: "creamWhite" }),
    transform: { position: [x, 4.54, 0.68] },
  };
  nodes[`eyeP${tag}`] = {
    parent: "hero",
    mesh: mesh({ sphere: { radius: 0.09 } }, { material: "inkBlack" }),
    transform: { position: [x - 0.05, 4.54, 0.85] },
  };
}
nodes.mustacheL = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.14, length: 0.42 } }, { material: "inkBlack" }),
  transform: { position: [-0.52, 4.18, 0.78], rotation: [0, 0, 72] },
};
nodes.mustacheR = {
  parent: "hero",
  mesh: mesh({ capsule: { radius: 0.14, length: 0.42 } }, { material: "inkBlack" }),
  transform: { position: [0.02, 4.22, 0.78], rotation: [0, 0, -70] },
};

export default defineScene({
  camera: {
    position: [0.1, 0.78, 10.2],
    target: [0.0, 0.55, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#d69234" },
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.8, softness: 1.3, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#a89476", intensity: 0.48 } },
      key: {
        directional: {
          direction: [-0.35, -0.75, -0.55],
          color: "#ffeec6",
          intensity: 2.35,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.55, -0.2, -0.6],
          color: "#72a6c4",
          intensity: 0.42,
        },
      },
    },
  },
  materials: {
    amberWall: { color: "#e4aa48", roughness: 0.92 },
    tealFloor: { color: "#4a768e", roughness: 0.86 },
    gearBronze: {
      ...cel({ color: "#9c6d2c", thresholds: [0.35, 0.7], shadow_color: "#5e3e18" }),
    },
    navyDark: {
      ...cel({ color: "#1c2a42", thresholds: [0.35, 0.72], shadow_color: "#0c1320", rim: 0.25 }),
    },
    mechYellow: {
      ...cel({ color: "#f2c12e", thresholds: [0.3, 0.68], shadow_color: "#a87612", specular_cutoff: 0.72 }),
    },
    paintRed: {
      ...cel({
        color: "#d91c2a",
        thresholds: [0.28, 0.64],
        shadow_color: "#780c16",
        specular_cutoff: 0.62,
        specular_strength: 0.75,
      }),
    },
    creamWhite: {
      ...cel({ color: "#f6ebc8", thresholds: [0.32, 0.7], shadow_color: "#b8aa88" }),
    },
    warmSkin: {
      ...cel({ color: "#eca86c", thresholds: [0.32, 0.7], shadow_color: "#a8683a" }),
    },
    inkBlack: { color: "#0c0e14", roughness: 0.9 },
    lampShade: { color: "#b89658", roughness: 0.85 },
    lampGlow: { color: "#fff7d2", emissive: "#ffe494", emissive_intensity: 1.2 },
  },
  nodes,
  post: {
    exposure: 0.62,
    vignette: 0.14,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 1.32, radius: 0.95, bias: 0.03, power: 1.55, contactShadows: 0.84, contactLength: 0.65 }),
    grade: colorGrade({
      contrast: 1.18,
      saturation: 1.05,
      temperature: 0.06,
      shadows: "#161e30",
      highlights: "#ffe8b4",
      split: 0.26,
      lut: "kodak_warm",
      lutStrength: 0.42,
    }),
    stylise: {
      ...inkLines({
        mode: "depth_normal",
        width: 3.3,
        color: "#0b0d13",
        depthThreshold: 0.04,
        normalThreshold: 0.34,
        crease: 0.72,
        pressure: 0.62,
      }),
      ...halftone({
        mode: "object",
        scale: 6.5,
        angle: 35,
        strength: 0.28,
        dotColor: "#0f1520",
      }),
      hatch: 0.38,
      hatch_scale: 6.0,
      hatch_threshold: 0.42,
      paper: 0.18,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      gearASpin: track("gearA", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, 120])]),
      gearBSpin: track("gearB", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, -140])]),
      gearCSpin: track("gearC", "rotation", [key(0, [0, 0, 0]), key(6, [0, 0, 100])]),
      armPump: track("robotArm", "rotation", [
        key(0, [0, 0, -10]),
        key(1.4, [0, 0, -34], "ease_in_cubic"),
        key(2.2, [0, 0, -14], "ease_out_cubic"),
        key(3.6, [0, 0, -36], "ease_in_cubic"),
        key(4.6, [0, 0, -12], "ease_out_cubic"),
        key(6.0, [0, 0, -10], "ease_in_out_sine"),
      ]),
      splashPop: track("splash", "scale", [
        key(0, [0.4, 0.3, 0.5]),
        key(1.3, [0.45, 0.35, 0.5]),
        key(1.9, [1.1, 1.15, 1.0], "ease_out_cubic"),
        key(3.0, [1.0, 1.05, 1.0], "ease_in_out_sine"),
        key(4.0, [1.18, 1.2, 1.0], "ease_out_cubic"),
        key(5.4, [0.65, 0.6, 0.7], "ease_in_out_sine"),
        key(6.0, [0.4, 0.3, 0.5], "ease_in_out_sine"),
      ]),
      heroRecoil: track("hero", "rotation", [
        key(0, [0, 0, 0]),
        key(1.8, [0, 0, -6], "ease_out_cubic"),
        key(3.0, [0, 0, -4], "ease_in_out_sine"),
        key(4.2, [0, 0, -8], "ease_out_cubic"),
        key(6.0, [0, 0, 0], "ease_in_out_sine"),
      ]),
    },
  },
});
