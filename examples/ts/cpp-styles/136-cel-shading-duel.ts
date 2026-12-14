import {
  ambientOcclusion,
  atmosphericFog,
  cel,
  colorGrade,
  defineScene,
  key,
  mesh,
  softShadows,
  track,
  type Color,
  type Node,
} from "@motion-sdk/scene";

const celBand = (o: { color: Color }) => cel({ color: o.color, thresholds: [0.35, 0.72], rim: 0.25 });

/**
 * 136 — Cel Shading Duel (Gothic Hall Knights with Speed-Clone Ghosts)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Uses Motion SDK's 3-band `celBand()` + crisp silhouette ink outlines in a
 * sunlit gothic hall: tall pointed-arch rose windows casting diagonal golden
 * sunbeams & violet-umber shadow shafts across a warm checkered floor and
 * crimson runner, where a dark crimson knight crosses rapiers with a lunging
 * white-and-gold fencer trailing translucent cyan speed-afterimages.
 */

const nodes: Record<string, Node> = {};

// --- Tall Gothic Hall with Pointed-Arch Windows & Rose Tracery ---
nodes.backWall = {
  mesh: mesh({ box: { size: [26, 11, 0.4] } }, { material: "hallIndigo" }),
  transform: { position: [0, 3.8, -3.9] },
};
for (let i = 0; i < 6; i++) {
  const x = -7.0 + i * 2.8;
  // Bright slate-violet gothic window glass panel
  nodes[`winGlass_${i}`] = {
    mesh: mesh({ box: { size: [2.05, 5.4, 0.08] } }, { material: "winGlass" }),
    transform: { position: [x, 2.7, -3.65] },
  };
  // Pointed gothic arch peak above each window
  nodes[`winArch_${i}`] = {
    mesh: mesh({ cone: { radius: 1.45, height: 1.7, segments: 4 } }, { material: "winGlass" }),
    transform: { position: [x, 4.9, -3.65], rotation: [0, 45, 0], scale: [1.0, 1.0, 0.08] },
  };
  // Dark gothic stone pillar separating windows
  nodes[`pillar_${i}`] = {
    mesh: mesh({ box: { size: [0.58, 9.2, 0.55] } }, { material: "hallStone" }),
    transform: { position: [x - 1.4, 3.6, -3.45] },
  };
  // Gothic window vertical & horizontal mullions + rose tracery circle
  for (const mx of [-0.45, 0.0, 0.45]) {
    nodes[`mullV_${i}_${mx}`] = {
      mesh: mesh({ box: { size: [0.07, 5.4, 0.14] } }, { material: "hallStone" }),
      transform: { position: [x + mx, 2.2, -3.56] },
    };
  }
  for (const my of [1.1, 2.3, 3.4]) {
    nodes[`mullH_${i}_${my}`] = {
      mesh: mesh({ box: { size: [2.1, 0.07, 0.14] } }, { material: "hallStone" }),
      transform: { position: [x, my, -3.56] },
    };
  }
  nodes[`rose_${i}`] = {
    mesh: mesh({ torus: { radius: 0.56, tube: 0.06 } }, { material: "hallStone" }),
    transform: { position: [x, 4.05, -3.52], rotation: [90, 0, 0] },
  };
}

// --- Warm terracotta-cream diagonal checkered floor + crimson carpet runner + DIAGONAL SUN SHAFTS ---
nodes.floorBase = {
  mesh: mesh({ box: { size: [26, 0.14, 12] } }, { material: "tileLight" }),
  transform: { position: [0, -1.62, 0.8] },
};
for (let r = 0; r < 8; r++) {
  for (let c = 0; c < 15; c++) {
    if ((r + c) % 2 === 0) {
      nodes[`tile_${r}_${c}`] = {
        mesh: mesh({ box: { size: [1.18, 0.02, 1.18] } }, { material: "tileWarm" }),
        transform: { position: [-8.4 + c * 1.22, -1.54, -2.8 + r * 1.22], rotation: [0, 45, 0] },
      };
    }
  }
}
// Crimson duel runner down the center
nodes.carpet = {
  mesh: mesh({ box: { size: [20, 0.035, 1.85] } }, { material: "carpetRed" }),
  transform: { position: [0, -1.51, 0.05] },
};
nodes.carpetGoldF = {
  mesh: mesh({ box: { size: [20, 0.04, 0.07] } }, { material: "gold" }),
  transform: { position: [0, -1.505, 0.94] },
};
nodes.carpetGoldB = {
  mesh: mesh({ box: { size: [20, 0.04, 0.07] } }, { material: "gold" }),
  transform: { position: [0, -1.505, -0.84] },
};
// Diagonal violet-umber gothic window pillar shadows across floor & carpet (exact match to original!)
for (let s = 0; s < 6; s++) {
  nodes[`diagShadow_${s}`] = {
    mesh: mesh({ box: { size: [0.95, 0.015, 14.0] } }, { material: "floorShadow" }),
    transform: { position: [-6.4 + s * 2.8, -1.48, 0.8], rotation: [0, -28, 0] },
  };
}

// --- Sleek Heroic Fencing Knight Builder ---
function addFencer(
  id: string,
  x: number,
  facingRight: boolean,
  armorMat: string,
  trimMat: string,
  capeMat: string,
  plumeMat: string,
  bladeMat: string,
) {
  const dir = facingRight ? 1 : -1;
  nodes[id] = { transform: { position: [x, -1.48, 0.05] } };

  // Dynamic lunging boots & armoured legs
  nodes[`${id}_fLeg`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.14, length: 0.85 } }, { material: armorMat }),
    transform: { position: [dir * 0.42, 0.48, 0.08], rotation: [0, 0, -dir * 26] },
  };
  nodes[`${id}_bLeg`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.135, length: 0.96 } }, { material: armorMat }),
    transform: { position: [-dir * 0.48, 0.46, -0.06], rotation: [0, 0, dir * 44] },
  };
  nodes[`${id}_fBoot`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.36, 0.16, 0.2] } }, { material: trimMat }),
    transform: { position: [dir * 0.64, 0.08, 0.08] },
  };
  nodes[`${id}_bBoot`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.34, 0.15, 0.2] } }, { material: trimMat }),
    transform: { position: [-dir * 0.78, 0.08, -0.06] },
  };

  // Sculpted breastplate & flared surcoat skirt
  nodes[`${id}_skirt`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.56, height: 0.82, segments: 12 } }, { material: capeMat }),
    transform: { position: [-dir * 0.14, 0.78, 0], rotation: [0, 0, dir * 16], scale: [1.18, 1.0, 0.72] },
  };
  nodes[`${id}_torso`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.34, height: 0.82, segments: 12 } }, { material: armorMat }),
    transform: { position: [dir * 0.02, 1.38, 0], rotation: [0, 0, -dir * 12], scale: [1.05, 1.0, 0.82] },
  };
  nodes[`${id}_pauldron`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.24, segments: 12 } }, { material: trimMat }),
    transform: { position: [dir * 0.22, 1.72, 0.16] },
  };

  // Classic closed-visor jousting helmet + flowing feather plume
  nodes[`${id}_helm`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.34, segments: 14 } }, { material: armorMat }),
    transform: { position: [dir * 0.1, 2.08, 0], scale: [1.08, 1.12, 0.94] },
  };
  nodes[`${id}_visor`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.38, 0.075, 0.34] } }, { material: "visorDark" }),
    transform: { position: [dir * 0.24, 2.08, 0.06] },
  };
  nodes[`${id}_plume`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.16, height: 0.96, segments: 10 } }, { material: plumeMat }),
    transform: { position: [-dir * 0.32, 2.38, -0.02], rotation: [0, 0, dir * 68] },
  };

  // Extended fencing arm + balance arm + golden bell-guard rapier
  nodes[`${id}_armF`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.11, length: 0.72 } }, { material: armorMat }),
    transform: { position: [dir * 0.56, 1.66, 0.18], rotation: [0, 0, -dir * 72] },
  };
  nodes[`${id}_armB`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.1, length: 0.66 } }, { material: armorMat }),
    transform: { position: [-dir * 0.48, 1.48, -0.14], rotation: [0, 0, dir * 52] },
  };
  nodes[`${id}_guard`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.16, segments: 10 } }, { material: "gold" }),
    transform: { position: [dir * 0.95, 1.74, 0.22], scale: [0.65, 1.0, 1.0] },
  };
  nodes[`${id}_blade`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.022, height: 2.35, segments: 8 } }, { material: bladeMat }),
    transform: { position: [dir * 1.38, 2.75, 0.24], rotation: [0, 0, -dir * 22] },
  };
}

// Left: Dark Obsidian & Crimson Knight
addFencer("darkKnight", -3.9, true, "darkSteel", "crimsonTrim", "crimsonTrim", "gold", "steelBlade");
// Right lead: White & Gold Fencer lunging to cross blades
addFencer("whiteKnight", -0.85, false, "whiteSteel", "gold", "tealCloth", "crimsonTrim", "steelBlade");
// Three translucent glowing cyan speed-clone afterimages trailing behind!
addFencer("ghost1", 0.95, false, "ghostCyanA", "ghostCyanA", "ghostCyanA", "ghostCyanB", "ghostBlade");
addFencer("ghost2", 2.55, false, "ghostCyanB", "ghostCyanB", "ghostCyanB", "ghostCyanC", "ghostBlade");
// Rear origin fencer
addFencer("rearKnight", 4.15, false, "whiteSteel", "gold", "tealCloth", "crimsonTrim", "steelBlade");

export default defineScene({
  camera: {
    position: [0.2, 2.0, 9.8],
    target: [0.1, 0.55, -0.5],
    fov: 38,
  },
  environment: {
    background: { solid: "#252042" },
    fog: atmosphericFog({
      color: "#382f58",
      density: 0.015,
      height: 0.8,
      heightFalloff: 6.5,
      start: 8.0,
      maxOpacity: 0.28,
      shafts: 0.26,
      shaftColor: "#ffd898",
      anisotropy: 0.74,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.6, softness: 1.2, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#8078a8", intensity: 0.42 } },
      sun: {
        directional: {
          direction: [0.58, -0.62, -0.52],
          color: "#ffe2ae",
          intensity: 2.35,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [-0.7, 0.2, 0.65],
          color: "#96bcff",
          intensity: 0.65,
        },
      },
    },
  },
  materials: {
    hallIndigo: celBand({ color: "#3b3568" }),
    hallStone: celBand({ color: "#28224a" }),
    winGlass: celBand({ color: "#7670a4" }),
    tileLight: celBand({ color: "#f6bd7c" }),
    tileWarm: celBand({ color: "#da8050" }),
    carpetRed: celBand({ color: "#c21832" }),
    floorShadow: { color: "#422648", unlit: true, opacity: 0.54 },
    darkSteel: celBand({ color: "#1d1830" }),
    whiteSteel: celBand({ color: "#dfe4f0" }),
    crimsonTrim: celBand({ color: "#bc1c34" }),
    tealCloth: celBand({ color: "#1c5e92" }),
    gold: celBand({ color: "#eca826" }),
    visorDark: celBand({ color: "#100d18" }),
    steelBlade: { color: "#eef4ff", emissive: "#b8d4ff", emissive_intensity: 0.45, roughness: 0.2 },
    ghostCyanA: { color: "#3680d4", emissive: "#1c5cb8", emissive_intensity: 0.36, opacity: 0.62, unlit: true },
    ghostCyanB: { color: "#2d74c8", emissive: "#1850a4", emissive_intensity: 0.3, opacity: 0.46, unlit: true },
    ghostCyanC: { color: "#2668b8", emissive: "#144694", emissive_intensity: 0.24, opacity: 0.34, unlit: true },
    ghostBlade: { color: "#7ce8ff", emissive: "#48d0ff", emissive_intensity: 1.4, unlit: true, opacity: 0.78 },
  },
  nodes,
  post: {
    exposure: 0.34,
    bloom: 0.16,
    vignette: 0.14,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.96, radius: 0.9, bias: 0.03, power: 1.4, contactShadows: 0.74, contactLength: 0.65 }),
    grade: colorGrade({
      contrast: 1.15,
      saturation: 1.14,
      temperature: 0.08,
      shadows: "#2c1e44",
      highlights: "#ffe6be",
      split: 0.26,
      lut: "fuji_cool",
      lutStrength: 0.42,
    }),
    stylise: {
      ink: 0.85,
      ink_mode: "silhouette",
      ink_width: 1.85,
      ink_color: "#161124",
      ink_depth_threshold: 0.08,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      darkPos: track("darkKnight", "position", [
        key(0, [-4.4, -1.48, 0.05]),
        key(1.5, [-4.1, -1.48, 0.05], "ease_in_out_cubic"),
        key(3.0, [-3.85, -1.48, 0.05], "ease_in_out_cubic"),
        key(4.5, [-4.0, -1.48, 0.05], "ease_in_out_cubic"),
        key(6.0, [-4.4, -1.48, 0.05], "ease_in_out_cubic"),
      ]),
      whitePos: track("whiteKnight", "position", [
        key(0, [2.2, -1.48, 0.05]),
        key(1.5, [0.4, -1.48, 0.05], "ease_out_cubic"),
        key(3.0, [-0.95, -1.48, 0.05], "ease_in_out_cubic"),
        key(4.5, [-0.45, -1.48, 0.05], "ease_in_out_cubic"),
        key(6.0, [2.2, -1.48, 0.05], "ease_in_out_cubic"),
      ]),
      ghost1Pos: track("ghost1", "position", [
        key(0, [2.8, -1.48, 0.05]),
        key(1.5, [1.5, -1.48, 0.05], "ease_out_cubic"),
        key(3.0, [0.85, -1.48, 0.05], "ease_in_out_cubic"),
        key(4.5, [1.25, -1.48, 0.05], "ease_in_out_cubic"),
        key(6.0, [2.8, -1.48, 0.05], "ease_in_out_cubic"),
      ]),
      ghost2Pos: track("ghost2", "position", [
        key(0, [3.4, -1.48, 0.05]),
        key(1.5, [2.7, -1.48, 0.05], "ease_out_cubic"),
        key(3.0, [2.45, -1.48, 0.05], "ease_in_out_cubic"),
        key(4.5, [2.7, -1.48, 0.05], "ease_in_out_cubic"),
        key(6.0, [3.4, -1.48, 0.05], "ease_in_out_cubic"),
      ]),
    },
  },
});
