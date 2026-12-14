import {
  defineScene,
  mesh,
  track,
  key,
  cel,
  celPost,
  type Node,
} from "@motion-sdk/scene";

/**
 * 136 — Cel Shading Duel (Gothic Hall)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Showcases `cel()` banded shading with explicit band thresholds, sharp specular
 * cutoffs, cool rim light, and crisp `celPost()` depth+normal ink outlines in a
 * sunlit gothic hall with diagonal checkerboard tiles and a red carpet runner.
 */

const nodes: Record<string, Node> = {};

// Checkerboard marble floor tiles (rotated 45 deg in XZ plane for iconic diagonal pattern)
nodes.floorGrid = { transform: { position: [0, -1.6, 0.2], rotation: [0, 32, 0] } };
for (let gx = -7; gx <= 7; gx++) {
  for (let gz = -4; gz <= 4; gz++) {
    const light = (gx + gz + 20) % 2 === 0;
    nodes[`tile_${gx}_${gz}`] = {
      parent: "floorGrid",
      mesh: mesh({ box: { size: [1.58, 0.14, 1.58] } }, { material: light ? "tileLight" : "tileWarm" }),
      transform: { position: [gx * 1.6, 0, gz * 1.6] },
    };
  }
}

// Crimson carpet runner trimmed in gold
nodes.carpet = {
  mesh: mesh({ box: { size: [22, 0.05, 2.35] } }, { material: "carpetRed" }),
  transform: { position: [0, -1.5, 0.25], rotation: [0, 4, 0] },
};
for (const side of [-1, 1]) {
  nodes[`carpetTrim${side > 0 ? "F" : "B"}`] = {
    mesh: mesh({ box: { size: [22, 0.06, 0.09] } }, { material: "goldTrim" }),
    transform: { position: [0, -1.49, 0.25 + side * 1.06], rotation: [0, 4, 0] },
  };
}

// Twilight gothic hall back wall with 5 tall arched windows & pillars
nodes.backWall = {
  mesh: mesh({ box: { size: [24, 11, 0.6] } }, { material: "gothicWall" }),
  transform: { position: [0, 3.6, -5.2] },
};
for (let w = 0; w < 5; w++) {
  const x = -6.8 + w * 3.4;
  nodes[`winGlass${w}`] = {
    mesh: mesh({ box: { size: [2.25, 6.2, 0.2] } }, { material: "windowLight" }),
    transform: { position: [x, 2.5, -4.85] },
  };
  nodes[`winArch${w}`] = {
    mesh: mesh({ cone: { radius: 1.25, height: 1.35, segments: 4 } }, { material: "gothicPillar" }),
    transform: { position: [x, 5.15, -4.62], rotation: [0, 45, 0] },
  };
  nodes[`winRose${w}`] = {
    mesh: mesh({ torus: { radius: 0.45, tube: 0.08 } }, { material: "gothicPillar" }),
    transform: { position: [x, 3.55, -4.62], rotation: [90, 0, 0] },
  };
  nodes[`pillar${w}`] = {
    mesh: mesh({ box: { size: [0.92, 9.5, 0.85] } }, { material: "gothicPillar" }),
    transform: { position: [x - 1.7, 3.2, -4.65] },
  };
  // Mullion bars
  nodes[`mullionV${w}`] = {
    mesh: mesh({ box: { size: [0.1, 6.2, 0.14] } }, { material: "gothicPillar" }),
    transform: { position: [x, 2.5, -4.7] },
  };
  nodes[`mullionH${w}`] = {
    mesh: mesh({ box: { size: [2.25, 0.1, 0.14] } }, { material: "gothicPillar" }),
    transform: { position: [x, 1.4, -4.7] },
  };
}
nodes.pillarEnd = {
  mesh: mesh({ box: { size: [0.92, 9.5, 0.85] } }, { material: "gothicPillar" }),
  transform: { position: [8.5, 3.2, -4.65] },
};

// Helper to construct a cel-shaded armored fencer
function addFencer(
  id: string,
  opts: {
    x: number;
    z: number;
    facing: 1 | -1;
    armorMat: string;
    skirtMat: string;
    plumeMat: string;
    bladeMat: string;
    swordPitch: number;
  },
) {
  const f = opts.facing;
  nodes[id] = { transform: { position: [opts.x, -1.48, opts.z] } };
  // Lunging legs
  nodes[`${id}LegF`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.17, length: 0.72 } }, { material: opts.armorMat }),
    transform: { position: [f * 0.42, 0.45, 0.08], rotation: [0, 0, f * -26] },
  };
  nodes[`${id}LegB`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.16, length: 0.82 } }, { material: opts.armorMat }),
    transform: { position: [f * -0.52, 0.42, -0.06], rotation: [0, 0, f * 38] },
  };
  nodes[`${id}BootF`] = {
    parent: id,
    mesh: mesh({ rounded_box: { size: [0.42, 0.18, 0.24], radius: 0.06 } }, { material: opts.skirtMat }),
    transform: { position: [f * 0.56, 0.09, 0.08] },
  };
  nodes[`${id}BootB`] = {
    parent: id,
    mesh: mesh({ rounded_box: { size: [0.42, 0.18, 0.24], radius: 0.06 } }, { material: opts.skirtMat }),
    transform: { position: [f * -0.78, 0.09, -0.06] },
  };
  // Tasset skirt
  nodes[`${id}Skirt`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.56, height: 0.72, segments: 10 } }, { material: opts.skirtMat }),
    transform: { position: [f * -0.06, 0.92, 0], rotation: [0, 0, f * 12] },
  };
  // Cuirass torso
  nodes[`${id}Torso`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.34, length: 0.62 } }, { material: opts.armorMat }),
    transform: { position: [f * 0.04, 1.56, 0], rotation: [0, 0, f * -14] },
  };
  // Shoulder pauldron + trailing balance arm
  nodes[`${id}Pauldron`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.24 } }, { material: opts.armorMat }),
    transform: { position: [f * 0.22, 1.85, 0.16] },
  };
  nodes[`${id}ArmB`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.12, length: 0.72 } }, { material: opts.armorMat }),
    transform: { position: [f * -0.5, 1.54, -0.1], rotation: [0, 0, f * 62] },
  };
  // Helmet with visor slit & flowing plume
  nodes[`${id}Helm`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.38 } }, { material: opts.armorMat }),
    transform: { position: [f * 0.16, 2.26, 0.02], scale: [1.05, 1.12, 0.96] },
  };
  nodes[`${id}Visor`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.46, 0.08, 0.28] } }, { material: "visorDark" }),
    transform: { position: [f * 0.36, 2.24, 0.06] },
  };
  nodes[`${id}Plume`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.22, height: 1.05, segments: 8 } }, { material: opts.plumeMat }),
    transform: { position: [f * -0.42, 2.58, -0.06], rotation: [0, 0, f * 68] },
  };
  // Sword arm + rapier pivot
  nodes[`${id}SwordPivot`] = {
    parent: id,
    transform: { position: [f * 0.45, 1.72, 0.22], rotation: [0, 0, f * opts.swordPitch] },
  };
  nodes[`${id}ArmF`] = {
    parent: `${id}SwordPivot`,
    mesh: mesh({ capsule: { radius: 0.13, length: 0.62 } }, { material: opts.armorMat }),
    transform: { position: [f * 0.24, 0, 0], rotation: [0, 0, 90] },
  };
  nodes[`${id}Guard`] = {
    parent: `${id}SwordPivot`,
    mesh: mesh({ sphere: { radius: 0.2 } }, { material: "goldTrim" }),
    transform: { position: [f * 0.62, 0, 0], scale: [0.55, 1.1, 1.1] },
  };
  nodes[`${id}Blade`] = {
    parent: `${id}SwordPivot`,
    mesh: mesh({ cylinder: { radius: 0.035, height: 2.35, segments: 6 } }, { material: opts.bladeMat }),
    transform: { position: [f * 1.76, 0, 0], rotation: [0, 0, 90] },
  };
}

// Lone crimson-plumed dark fencer on left
addFencer("hero", {
  x: -4.25,
  z: 0.25,
  facing: 1,
  armorMat: "darkArmor",
  skirtMat: "crimsonArmor",
  plumeMat: "goldPlume",
  bladeMat: "steelBlade",
  swordPitch: 44,
});

// 4 cobalt/silver guards in rhythmic lunging line on right (middle two ghostly blue-lit!)
addFencer("guard1", {
  x: -1.1,
  z: 0.2,
  facing: -1,
  armorMat: "silverArmor",
  skirtMat: "cobaltCloth",
  plumeMat: "crimsonArmor",
  bladeMat: "steelBlade",
  swordPitch: 46,
});
addFencer("guard2", {
  x: 1.05,
  z: 0.12,
  facing: -1,
  armorMat: "ghostArmor",
  skirtMat: "ghostCloth",
  plumeMat: "ghostCloth",
  bladeMat: "ghostBlade",
  swordPitch: 56,
});
addFencer("guard3", {
  x: 3.15,
  z: 0.05,
  facing: -1,
  armorMat: "ghostArmor",
  skirtMat: "ghostCloth",
  plumeMat: "ghostCloth",
  bladeMat: "ghostBlade",
  swordPitch: 56,
});
addFencer("guard4", {
  x: 5.25,
  z: 0.0,
  facing: -1,
  armorMat: "silverArmor",
  skirtMat: "cobaltCloth",
  plumeMat: "crimsonArmor",
  bladeMat: "steelBlade",
  swordPitch: 62,
});

export default defineScene({
  camera: {
    position: [0.3, 1.55, 11.8],
    target: [0.35, 0.65, 0],
    fov: 38,
  },
  environment: {
    background: { solid: "#26234d" },
  },
  lighting: {
    rig: "dramatic_noir",
    rig_intensity: 0.45,
    lights: {
      key: {
        directional: {
          direction: [-0.55, -0.68, 0.48],
          color: "#ffd69a",
          intensity: 1.95,
          cast_shadows: true,
        },
      },
      fill: {
        directional: {
          direction: [0.55, -0.35, -0.75],
          color: "#8eb2ff",
          intensity: 0.72,
        },
      },
    },
  },
  materials: {
    gothicWall: { color: "#27244d", roughness: 0.92 },
    gothicPillar: { color: "#1d1a3d", roughness: 0.9 },
    windowLight: { color: "#686694", emissive: "#555486", emissive_intensity: 0.65 },
    tileLight: {
      ...cel({ color: "#f6c48c", thresholds: [0.28, 0.64], shadow_color: "#6a4c6a" }),
    },
    tileWarm: {
      ...cel({ color: "#c98562", thresholds: [0.28, 0.64], shadow_color: "#4a3356" }),
    },
    carpetRed: {
      ...cel({ color: "#a8182e", thresholds: [0.3, 0.68], shadow_color: "#540c1d" }),
    },
    goldTrim: {
      ...cel({
        color: "#e6b43c",
        thresholds: [0.28, 0.66],
        shadow_color: "#8a5a14",
        specular_cutoff: 0.68,
        specular_strength: 0.7,
      }),
    },
    darkArmor: {
      ...cel({
        color: "#231e38",
        thresholds: [0.25, 0.6],
        shadow_color: "#110d20",
        specular_cutoff: 0.64,
        specular_strength: 0.7,
        rim: 0.55,
        rim_color: "#c8a4ff",
      }),
    },
    crimsonArmor: {
      ...cel({
        color: "#c81e34",
        thresholds: [0.25, 0.62],
        shadow_color: "#6c0e1e",
        specular_cutoff: 0.7,
        rim: 0.4,
        rim_color: "#ff9aa8",
      }),
    },
    goldPlume: {
      ...cel({ color: "#d89c32", thresholds: [0.3, 0.68], shadow_color: "#86421c" }),
    },
    silverArmor: {
      ...cel({
        color: "#c8d4ea",
        thresholds: [0.25, 0.62],
        shadow_color: "#4c5b82",
        specular_cutoff: 0.66,
        specular_strength: 0.75,
        rim: 0.52,
        rim_color: "#b8d6ff",
      }),
    },
    cobaltCloth: {
      ...cel({
        color: "#2260a8",
        thresholds: [0.25, 0.62],
        shadow_color: "#143062",
        rim: 0.45,
        rim_color: "#88c8ff",
      }),
    },
    ghostArmor: {
      ...cel({
        color: "#5b9ad8",
        thresholds: [0.28, 0.66],
        shadow_color: "#284c88",
        rim: 0.65,
        rim_color: "#a8e0ff",
      }),
    },
    ghostCloth: {
      ...cel({ color: "#3468b4", thresholds: [0.3, 0.68], shadow_color: "#1c366e", rim: 0.5 }),
    },
    visorDark: { color: "#0c0a18", roughness: 0.9 },
    steelBlade: { color: "#eef4ff", emissive: "#c6d8ff", emissive_intensity: 0.45 },
    ghostBlade: { color: "#9ee2ff", emissive: "#60c4ff", emissive_intensity: 0.85 },
  },
  nodes,
  post: {
    stylise: celPost({
      width: 2.1,
      color: "#151128",
      depthThreshold: 0.045,
      normalThreshold: 0.36,
      crease: 0.65,
      pressure: 0.35,
    }),
    exposure: 1.08,
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      heroLunge: track("hero", "position", [
        key(0, [-4.45, -1.48, 0.25]),
        key(1.5, [-4.0, -1.48, 0.25], "ease_in_out_cubic"),
        key(3.0, [-4.25, -1.48, 0.25], "ease_in_out_cubic"),
        key(4.5, [-3.9, -1.48, 0.25], "ease_in_out_cubic"),
        key(6.0, [-4.45, -1.48, 0.25], "ease_in_out_cubic"),
      ]),
      heroSword: track("heroSwordPivot", "rotation", [
        key(0, [0, 0, 26]),
        key(1.5, [0, 0, 52], "ease_out_cubic"),
        key(3.0, [0, 0, 44], "ease_in_out_sine"),
        key(4.5, [0, 0, 58], "ease_out_cubic"),
        key(6.0, [0, 0, 26], "ease_in_out_cubic"),
      ]),
      guard1Lunge: track("guard1", "position", [
        key(0, [-0.85, -1.48, 0.2]),
        key(1.5, [-1.2, -1.48, 0.2], "ease_in_out_cubic"),
        key(3.0, [-1.1, -1.48, 0.2], "ease_in_out_cubic"),
        key(4.5, [-1.32, -1.48, 0.2], "ease_in_out_cubic"),
        key(6.0, [-0.85, -1.48, 0.2], "ease_in_out_cubic"),
      ]),
      guard1Sword: track("guard1SwordPivot", "rotation", [
        key(0, [0, 0, -64]),
        key(1.5, [0, 0, -40], "ease_out_cubic"),
        key(3.0, [0, 0, -46], "ease_in_out_sine"),
        key(4.5, [0, 0, -34], "ease_out_cubic"),
        key(6.0, [0, 0, -64], "ease_in_out_cubic"),
      ]),
      guard2Advance: track("guard2", "position", [
        key(0, [1.35, -1.48, 0.12]),
        key(3.0, [1.05, -1.48, 0.12], "ease_in_out_sine"),
        key(6.0, [1.35, -1.48, 0.12], "ease_in_out_sine"),
      ]),
      guard3Advance: track("guard3", "position", [
        key(0, [3.45, -1.48, 0.05]),
        key(3.0, [3.15, -1.48, 0.05], "ease_in_out_sine"),
        key(6.0, [3.45, -1.48, 0.05], "ease_in_out_sine"),
      ]),
      guard4Advance: track("guard4", "position", [
        key(0, [5.55, -1.48, 0.0]),
        key(3.0, [5.25, -1.48, 0.0], "ease_in_out_sine"),
        key(6.0, [5.55, -1.48, 0.0], "ease_in_out_sine"),
      ]),
    },
  },
});
