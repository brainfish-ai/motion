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
 * Showcases `tiltShift()` miniature depth of field (`post.dof` with tilted
 * focus plane) turning a sunlit street scene with striped market awnings,
 * zebra crosswalk, spilled oranges, and weaving cyclists into a tiny toy set.
 */

const nodes: Record<string, Node> = {};

// Entire street rotated slightly so the road runs diagonally like the original
nodes.street = { transform: { position: [0, 0, 0], rotation: [0, -14, 0] } };

// Warm asphalt road & sidewalks
nodes.road = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.2, 8.8] } }, { material: "asphalt" }),
  transform: { position: [0, -0.1, 0] },
};
nodes.walkTop = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.34, 5.2] } }, { material: "sidewalk" }),
  transform: { position: [0, 0.02, -7.0] },
};
nodes.walkBot = {
  parent: "street",
  mesh: mesh({ box: { size: [34, 0.34, 5.6] } }, { material: "sidewalk" }),
  transform: { position: [0, 0.02, 7.2] },
};

// Crisp white zebra crosswalk stripes in the center focus band
for (let z = 0; z < 8; z++) {
  nodes[`zebra${z}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [3.2, 0.03, 0.68] } }, { material: "roadWhite" }),
    transform: { position: [-2.2, 0.02, -3.5 + z * 1.0] },
  };
}
// Dashed lane centerline
for (let d = -8; d <= 9; d++) {
  if (d >= -2 && d <= 0) continue;
  nodes[`dash${d}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [1.05, 0.03, 0.14] } }, { material: "roadWhite" }),
    transform: { position: [d * 1.8, 0.02, 0] },
  };
}

// Colorful striped market stall awnings along top & bottom edges (heavily blurred by tilt-shift!)
const stallColorsTop = ["stallYellow", "stallTeal", "stallBlue", "stallPink", "stallOrange"];
stallColorsTop.forEach((mat, si) => {
  const sx = -8.5 + si * 4.4;
  nodes[`crateTop${si}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [3.8, 1.15, 1.5] } }, { material: "woodCrate" }),
    transform: { position: [sx, 0.72, -5.2] },
  };
  for (let st = 0; st < 8; st++) {
    nodes[`awnTop_${si}_${st}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [0.46, 0.14, 2.8] } }, { material: st % 2 === 0 ? mat : "roadWhite" }),
      transform: { position: [sx - 1.65 + st * 0.47, 2.35, -5.8], rotation: [18, 0, 0] },
    };
  }
});

const stallColorsBot = ["stallGreen", "stallOrange", "stallRed", "stallYellow"];
stallColorsBot.forEach((mat, si) => {
  const sx = -8.0 + si * 5.2;
  nodes[`roofBot${si}`] = {
    parent: "street",
    mesh: mesh({ box: { size: [5.1, 1.8, 3.6] } }, { material: "terracotta" }),
    transform: { position: [sx, 2.8, 8.8] },
  };
  for (let st = 0; st < 9; st++) {
    nodes[`awnBot_${si}_${st}`] = {
      parent: "street",
      mesh: mesh({ box: { size: [0.54, 0.14, 2.4] } }, { material: st % 2 === 0 ? mat : "roadWhite" }),
      transform: { position: [sx - 2.15 + st * 0.54, 2.3, 5.7], rotation: [-18, 0, 0] },
    };
  }
});

// Tipped yellow vendor & wooden crate spilling shiny miniature oranges across the crosswalk!
nodes.vendor = {
  parent: "street",
  mesh: mesh({ capsule: { radius: 0.34, length: 0.75 } }, { material: "stallYellow" }),
  transform: { position: [-2.85, 0.38, -0.65], rotation: [0, 20, 82] },
};
nodes.vendorHat = {
  parent: "street",
  mesh: mesh({ cylinder: { radius: 0.42, height: 0.16, segments: 12 } }, { material: "strawHat" }),
  transform: { position: [-2.25, 0.52, -0.65], rotation: [0, 0, -24] },
};
nodes.tippedCrate = {
  parent: "street",
  mesh: mesh({ box: { size: [0.95, 0.55, 0.78] } }, { material: "woodCrate" }),
  transform: { position: [-2.15, 0.32, 0.18], rotation: [18, 22, -26] },
};
const orangePos: Array<[number, number]> = [
  [-1.3, -0.3], [-1.0, -0.05], [-0.85, 0.35], [-1.2, 0.72], [-0.6, 0.08],
  [-0.5, 0.55], [-0.95, 1.1], [-1.45, 1.28], [-1.15, 1.55], [-0.7, 1.48],
  [-0.35, 0.92], [-0.15, 0.42], [-0.25, 1.25], [-1.55, 0.55], [-0.75, -0.35],
];
orangePos.forEach(([ox, oz], oi) => {
  nodes[`orange${oi}`] = {
    parent: "street",
    mesh: mesh({ sphere: { radius: 0.16 } }, { material: "orangeFruit" }),
    transform: { position: [ox, 0.16, oz] },
  };
});

// Helper to add a crisp miniature toy cyclist
function addCyclist(
  id: string,
  opts: { x: number; z: number; yaw: number; jacket: string; frame: string; helmet: string },
) {
  nodes[id] = {
    parent: "street",
    transform: { position: [opts.x, 0.0, opts.z], rotation: [0, opts.yaw, 0] },
  };
  // Front & back bicycle wheels (in XY plane relative to bike heading +X)
  for (const [tag, wx] of [
    ["F", 0.68],
    ["B", -0.68],
  ] as const) {
    nodes[`${id}Wheel${tag}`] = {
      parent: id,
      mesh: mesh({ torus: { radius: 0.38, tube: 0.055 } }, { material: "tireBlack" }),
      transform: { position: [wx, 0.4, 0], rotation: [90, 0, 0] },
    };
  }
  // Frame bar & handlebars
  nodes[`${id}Frame`] = {
    parent: id,
    mesh: mesh({ box: { size: [1.32, 0.1, 0.08] } }, { material: opts.frame }),
    transform: { position: [0, 0.72, 0], rotation: [0, 0, 8] },
  };
  nodes[`${id}Bar`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.08, 0.08, 0.58] } }, { material: "roadWhite" }),
    transform: { position: [0.52, 1.02, 0] },
  };
  // Rider legs, vibrant miniature jacket, arms, and helmet
  nodes[`${id}Legs`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.16, length: 0.58 } }, { material: "riderPants" }),
    transform: { position: [-0.08, 0.85, 0], rotation: [0, 0, -18] },
  };
  nodes[`${id}Torso`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.24, length: 0.55 } }, { material: opts.jacket }),
    transform: { position: [0.05, 1.38, 0], rotation: [0, 0, -34] },
  };
  nodes[`${id}Head`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.22 } }, { material: opts.helmet }),
    transform: { position: [0.32, 1.82, 0] },
  };
}

addCyclist("cyc1", { x: -5.6, z: 0.9, yaw: -22, jacket: "stallOrange", frame: "stallBlue", helmet: "roadWhite" });
addCyclist("cyc2", { x: -4.8, z: -2.4, yaw: -28, jacket: "stallGreen", frame: "stallRed", helmet: "roadWhite" });
addCyclist("cyc3", { x: -1.6, z: -2.6, yaw: 168, jacket: "stallRed", frame: "stallPink", helmet: "roadWhite" });
addCyclist("cyc4", { x: -0.25, z: 1.75, yaw: 24, jacket: "stallRed", frame: "stallTeal", helmet: "stallYellow" });
addCyclist("cyc5", { x: 2.8, z: -1.1, yaw: 174, jacket: "stallTeal", frame: "stallYellow", helmet: "roadWhite" });
addCyclist("cyc6", { x: 6.2, z: -0.2, yaw: 164, jacket: "stallPink", frame: "stallGreen", helmet: "roadWhite" });
addCyclist("cyc7", { x: 7.4, z: 2.1, yaw: -16, jacket: "stallRed", frame: "stallGreen", helmet: "roadWhite" });

export default defineScene({
  camera: {
    position: [0.2, 11.2, 11.5],
    target: [0.0, 0.2, 0.0],
    fov: 38,
  },
  environment: {
    background: { solid: "#c8bca8" },
  },
  lighting: {
    rig: "golden_hour",
    rig_intensity: 0.32,
    lights: {
      sun: {
        directional: {
          direction: [0.68, -0.58, -0.44],
          color: "#ffeec4",
          intensity: 1.45,
          cast_shadows: true,
        },
      },
      skyFill: {
        directional: {
          direction: [-0.5, -0.45, 0.6],
          color: "#98badc",
          intensity: 0.32,
        },
      },
    },
  },
  materials: {
    asphalt: { color: "#484a4c", roughness: 0.94 },
    sidewalk: { color: "#6d6860", roughness: 0.94 },
    roadWhite: { color: "#dedcd4", roughness: 0.88 },
    woodCrate: { color: "#8c5424", roughness: 0.88 },
    terracotta: { color: "#9c4428", roughness: 0.84 },
    strawHat: { color: "#cca44c", roughness: 0.85 },
    orangeFruit: { color: "#f47c08", roughness: 0.36, emissive: "#b84400", emissive_intensity: 0.12 },
    tireBlack: { color: "#181c22", roughness: 0.78 },
    riderPants: { color: "#1c2c42", roughness: 0.82 },
    stallOrange: { color: "#d84c14", roughness: 0.68 },
    stallRed: { color: "#c8201a", roughness: 0.68 },
    stallGreen: { color: "#3c8c22", roughness: 0.68 },
    stallTeal: { color: "#147e8c", roughness: 0.68 },
    stallBlue: { color: "#225ca8", roughness: 0.68 },
    stallYellow: { color: "#dca81c", roughness: 0.68 },
    stallPink: { color: "#c22c78", roughness: 0.68 },
  },
  nodes,
  post: {
    exposure: 0.66,
    dof: tiltShift({
      tilt: [0.16, 0.95],
      center: [0.5, 0.5],
      distance: 15.8,
      range: 0.13,
      aperture: 2.8,
      maxBlur: 0.048,
    }),
    grade: {
      saturation: 1.32,
      contrast: 1.12,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      cyc1Move: track("cyc1", "position", [
        key(0, [-8.2, 0, 0.4]),
        key(3.0, [-5.6, 0, 0.9], "ease_in_out_sine"),
        key(6.0, [-2.8, 0, 1.5], "ease_in_out_sine"),
      ]),
      cyc4Move: track("cyc4", "position", [
        key(0, [-3.4, 0, 2.2]),
        key(3.0, [-0.25, 0, 1.75], "ease_in_out_sine"),
        key(6.0, [3.2, 0, 1.2], "ease_in_out_sine"),
      ]),
      cyc5Move: track("cyc5", "position", [
        key(0, [6.2, 0, -1.2]),
        key(3.0, [2.8, 0, -1.1], "ease_in_out_sine"),
        key(6.0, [-0.4, 0, -1.4], "ease_in_out_sine"),
      ]),
      cyc6Move: track("cyc6", "position", [
        key(0, [9.0, 0, -0.6]),
        key(3.0, [6.2, 0, -0.2], "ease_in_out_sine"),
        key(6.0, [3.1, 0, 0.1], "ease_in_out_sine"),
      ]),
      cyc7Move: track("cyc7", "position", [
        key(0, [4.6, 0, 2.4]),
        key(3.0, [7.4, 0, 2.1], "ease_in_out_sine"),
        key(6.0, [10.4, 0, 1.8], "ease_in_out_sine"),
      ]),
    },
  },
});
