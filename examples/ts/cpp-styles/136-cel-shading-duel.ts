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

const celBand = (o: { color: Color }) => cel({ color: o.color, thresholds: [0.32, 0.68], rim: 0.3 });

/**
 * 136 — Cel Shading Duel (Gothic Hall Knights with Speed-Clone Ghosts)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Reconstructs the close (1.5s) -> wide duel (3.0s) -> close hero flourish
 * (4.5s) camera choreography, warm peach/apricot gothic hall floor with a
 * continuous crimson carpet runner, broad gothic rose-window arches casting
 * diagonal violet shadows, cobalt/gold plate-armoured knights, and fading
 * smoky-blue afterimages that clear for the raised-sword climax.
 */

const nodes: Record<string, Node> = {};

// --- Broad Gothic Hall with Tall Pointed-Arch Windows & Rose Tracery (no cramped prison-bar mullions!) ---
nodes.backWall = {
  mesh: mesh({ box: { size: [30, 12, 0.4] } }, { material: "hallIndigo" }),
  transform: { position: [0, 4.2, -4.1] },
};
for (let i = 0; i < 5; i++) {
  const x = -7.6 + i * 3.8;
  // Luminous desaturated lavender-grey gothic window pane
  nodes[`winGlass_${i}`] = {
    mesh: mesh({ box: { size: [2.75, 5.8, 0.08] } }, { material: "winGlass" }),
    transform: { position: [x, 2.8, -3.85] },
  };
  // Pointed gothic arch peak above each window
  nodes[`winArch_${i}`] = {
    mesh: mesh({ cone: { radius: 1.92, height: 2.1, segments: 4 } }, { material: "winGlass" }),
    transform: { position: [x, 5.4, -3.85], rotation: [0, 45, 0], scale: [1.0, 1.0, 0.08] },
  };
  // Recessed gothic stone column between arches
  nodes[`pillar_${i}`] = {
    mesh: mesh({ box: { size: [0.76, 10.0, 0.68] } }, { material: "hallStone" }),
    transform: { position: [x - 1.9, 3.8, -3.55] },
  };
  // Single slender center mullion + rose tracery medallion (not prison bars!)
  nodes[`mullC_${i}`] = {
    mesh: mesh({ box: { size: [0.09, 5.4, 0.14] } }, { material: "hallStone" }),
    transform: { position: [x, 2.3, -3.76] },
  };
  nodes[`roseOuter_${i}`] = {
    mesh: mesh({ torus: { radius: 0.72, tube: 0.065 } }, { material: "hallStone" }),
    transform: { position: [x, 4.35, -3.72], rotation: [90, 0, 0] },
  };
  nodes[`roseInner_${i}`] = {
    mesh: mesh({ torus: { radius: 0.34, tube: 0.05 } }, { material: "hallStone" }),
    transform: { position: [x, 4.35, -3.72], rotation: [90, 0, 0] },
  };
}

// --- Warm Peach/Apricot Checkered Floor + Continuous Saturated Crimson Carpet Runner ---
nodes.floorBase = {
  mesh: mesh({ box: { size: [30, 0.14, 14] } }, { material: "tilePeach", cast_shadows: false }),
  transform: { position: [0, -1.62, 0.8] },
};
for (let r = 0; r < 6; r++) {
  for (let c = 0; c < 12; c++) {
    if ((r + c) % 2 === 0) {
      nodes[`tile_${r}_${c}`] = {
        mesh: mesh({ box: { size: [1.58, 0.015, 1.58] } }, { material: "tileSalmon", cast_shadows: false }),
        transform: { position: [-8.8 + c * 1.62, -1.545, -2.6 + r * 1.62] },
      };
    }
  }
}
// Continuous rich crimson carpet runner with bright gold border stripes
nodes.carpet = {
  mesh: mesh({ box: { size: [26, 0.038, 2.45] } }, { material: "carpetRed", cast_shadows: false }),
  transform: { position: [0, -1.51, 0.15] },
};
nodes.carpetGoldF = {
  mesh: mesh({ box: { size: [26, 0.042, 0.09] } }, { material: "gold", cast_shadows: false }),
  transform: { position: [0, -1.505, 1.32] },
};
nodes.carpetGoldB = {
  mesh: mesh({ box: { size: [26, 0.042, 0.09] } }, { material: "gold", cast_shadows: false }),
  transform: { position: [0, -1.505, -1.02] },
};
// Long diagonal violet architectural pillar shadows across peach floor & carpet
for (let s = 0; s < 5; s++) {
  nodes[`diagShadow_${s}`] = {
    mesh: mesh({ box: { size: [1.15, 0.012, 16.0] } }, { material: "floorShadow", cast_shadows: false }),
    transform: { position: [-7.2 + s * 3.8, -1.485, 0.8], rotation: [0, -30, 0] },
  };
}

// --- Articulated Plate-Armoured Fencing Knight Builder (upright standing lunge, segmented breastplate, gold pauldrons, curved visor helm & sweeping plume) ---
function addFencer(
  id: string,
  x: number,
  facingRight: boolean,
  armorMat: string,
  secondaryMat: string,
  trimMat: string,
  plumeMat: string,
  bladeMat: string,
) {
  const dir = facingRight ? 1 : -1;
  nodes[id] = { transform: { position: [x, -1.48, 0.1] } };

  // Articulated standing-lunge legs (tucked cleanly beneath the flared surcoat skirt!)
  nodes[`${id}_fThigh`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.135, length: 0.44 } }, { material: secondaryMat }),
    transform: { position: [dir * 0.24, 0.78, 0.08], rotation: [0, 0, -dir * 32] },
  };
  nodes[`${id}_fGreave`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.125, length: 0.56 } }, { material: armorMat }),
    transform: { position: [dir * 0.44, 0.34, 0.08], rotation: [0, 0, dir * 8] },
  };
  nodes[`${id}_fBoot`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.135, height: 0.4, segments: 8 } }, { material: armorMat }),
    transform: { position: [dir * 0.6, 0.08, 0.08], rotation: [0, 0, -dir * 86] },
  };
  nodes[`${id}_bThigh`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.13, length: 0.48 } }, { material: secondaryMat }),
    transform: { position: [-dir * 0.24, 0.78, -0.06], rotation: [0, 0, dir * 28] },
  };
  nodes[`${id}_bGreave`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.12, length: 0.56 } }, { material: armorMat }),
    transform: { position: [-dir * 0.52, 0.34, -0.06], rotation: [0, 0, dir * 22] },
  };
  nodes[`${id}_bBoot`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.125, height: 0.38, segments: 8 } }, { material: armorMat }),
    transform: { position: [-dir * 0.64, 0.08, -0.06], rotation: [0, 0, -dir * 84] },
  };

  // Solid armoured torso breastplate, gold waist belt & flared surcoat skirt
  nodes[`${id}_skirt`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.46, height: 0.68, segments: 12 } }, { material: secondaryMat }),
    transform: { position: [-dir * 0.04, 1.04, 0], rotation: [0, 0, dir * 8], scale: [1.08, 1.0, 0.78] },
  };
  nodes[`${id}_belt`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.32, height: 0.12, segments: 12 } }, { material: trimMat }),
    transform: { position: [0, 1.32, 0], scale: [1.05, 1.0, 0.84] },
  };
  nodes[`${id}_breast`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.34, length: 0.46 } }, { material: armorMat }),
    transform: { position: [dir * 0.02, 1.66, 0], rotation: [0, 0, -dir * 8], scale: [1.06, 1.0, 0.84] },
  };
  nodes[`${id}_pauldronF`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.25, segments: 12 } }, { material: trimMat }),
    transform: { position: [dir * 0.32, 1.92, 0.18], scale: [1.15, 0.88, 1.0] },
  };
  nodes[`${id}_pauldronB`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.22, segments: 10 } }, { material: armorMat }),
    transform: { position: [-dir * 0.3, 1.88, -0.14], scale: [1.1, 0.88, 1.0] },
  };

  // Layered medieval helmet with horizontal visor slit, gold crest & sweeping curved plume
  nodes[`${id}_helm`] = {
    parent: id,
    mesh: mesh({ sphere: { radius: 0.32, segments: 14 } }, { material: armorMat }),
    transform: { position: [dir * 0.08, 2.32, 0], scale: [1.15, 1.12, 0.94] },
  };
  nodes[`${id}_visor`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.42, 0.07, 0.32] } }, { material: "visorDark" }),
    transform: { position: [dir * 0.24, 2.32, 0.06] },
  };
  nodes[`${id}_crest`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.34, 0.12, 0.08] } }, { material: trimMat }),
    transform: { position: [dir * 0.04, 2.66, 0], rotation: [0, 0, dir * 16] },
  };
  nodes[`${id}_plumeA`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.13, length: 0.65 } }, { material: plumeMat }),
    transform: { position: [-dir * 0.28, 2.62, -0.02], rotation: [0, 0, dir * 64] },
  };
  nodes[`${id}_plumeB`] = {
    parent: id,
    mesh: mesh({ cone: { radius: 0.15, height: 0.72, segments: 10 } }, { material: plumeMat }),
    transform: { position: [-dir * 0.74, 2.38, -0.04], rotation: [0, 0, dir * 135] },
  };

  // Articulated sword arm pivot (animated between fencing lunge & raised overhead victory flourish!)
  nodes[`${id}_swordPivot`] = {
    parent: id,
    transform: { position: [dir * 0.26, 1.9, 0.18], rotation: [0, 0, 0] },
  };
  nodes[`${id}_armF`] = {
    parent: `${id}_swordPivot`,
    mesh: mesh({ capsule: { radius: 0.11, length: 0.72 } }, { material: armorMat }),
    transform: { position: [dir * 0.36, -0.1, 0], rotation: [0, 0, -dir * 76] },
  };
  nodes[`${id}_guard`] = {
    parent: `${id}_swordPivot`,
    mesh: mesh({ torus: { radius: 0.16, tube: 0.04 } }, { material: "gold" }),
    transform: { position: [dir * 0.74, -0.16, 0.04], rotation: [0, 90, 0] },
  };
  nodes[`${id}_blade`] = {
    parent: `${id}_swordPivot`,
    mesh: mesh({ cylinder: { radius: 0.024, height: 2.55, segments: 8 } }, { material: bladeMat }),
    transform: { position: [dir * 1.48, 0.58, 0.04], rotation: [0, 0, -dir * 46] },
  };
  // Balance rear arm
  nodes[`${id}_armB`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.1, length: 0.68 } }, { material: armorMat }),
    transform: { position: [-dir * 0.48, 1.66, -0.14], rotation: [0, 0, dir * 48] },
  };
}

// Left: Crimson & Dark-Steel Opponent (exits left by 4.5s)
addFencer("redKnight", -3.6, true, "darkSteel", "crimsonCloth", "crimsonTrim", "gold", "steelBlade");
// Hero: Deep Cobalt-Indigo & Gold Plate Knight (prominent right at 1.5s, lunging center at 3.0s, raised-sword flourish center at 4.5s!)
addFencer("blueKnight", 1.8, false, "cobaltArmor", "indigoCloth", "gold", "crimsonTrim", "steelBlade");
// Two translucent smoky-blue speed echoes trailing behind (dissipate out of frame by 4.5s!)
addFencer("ghost1", 3.1, false, "ghostBlueA", "ghostBlueA", "ghostBlueA", "ghostBlueB", "ghostBlade");
addFencer("ghost2", 4.3, false, "ghostBlueB", "ghostBlueB", "ghostBlueB", "ghostBlueB", "ghostBlade");

export default defineScene({
  camera: {
    position: [1.2, 1.25, 5.2],
    target: [0.9, 0.5, 0.1],
    fov: 36,
  },
  environment: {
    background: { solid: "#342c58" },
    fog: atmosphericFog({
      color: "#4a3b6a",
      density: 0.012,
      height: 0.8,
      heightFalloff: 6.5,
      start: 9.0,
      maxOpacity: 0.24,
      shafts: 0.28,
      shaftColor: "#ffe0a4",
      anisotropy: 0.72,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.4, softness: 1.1, strength: 0.86 }),
    lights: {
      amb: { ambient: { color: "#c4a8a4", intensity: 0.48 } },
      sun: {
        directional: {
          direction: [0.58, -0.58, -0.56],
          color: "#ffe0a4",
          intensity: 2.95,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [-0.7, 0.2, 0.65],
          color: "#ffd4a8",
          intensity: 0.62,
        },
      },
    },
  },
  materials: {
    hallIndigo: celBand({ color: "#382c58" }),
    hallStone: celBand({ color: "#281e46" }),
    winGlass: celBand({ color: "#9286a4" }),
    tilePeach: celBand({ color: "#f8aa74" }),
    tileSalmon: celBand({ color: "#d67a54" }),
    carpetRed: celBand({ color: "#be182c" }),
    floorShadow: { color: "#3e224c", unlit: true, opacity: 0.34 },
    darkSteel: celBand({ color: "#241d38" }),
    cobaltArmor: celBand({ color: "#2c54a8" }),
    indigoCloth: celBand({ color: "#1c3474" }),
    crimsonCloth: celBand({ color: "#9c182c" }),
    crimsonTrim: celBand({ color: "#dc2038" }),
    gold: celBand({ color: "#f8ba2c" }),
    visorDark: celBand({ color: "#0e0c18" }),
    steelBlade: { color: "#f4f8ff", emissive: "#c8deff", emissive_intensity: 0.55, roughness: 0.16, metalness: 0.8 },
    ghostBlueA: { color: "#4874c4", emissive: "#2c54a4", emissive_intensity: 0.25, opacity: 0.34, unlit: true },
    ghostBlueB: { color: "#3c66b4", emissive: "#204490", emissive_intensity: 0.18, opacity: 0.18, unlit: true },
    ghostBlade: { color: "#96d4ff", emissive: "#64b8ff", emissive_intensity: 0.75, unlit: true, opacity: 0.42 },
  },
  nodes,
  post: {
    exposure: 0.48,
    bloom: 0.12,
    vignette: 0.1,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.72, radius: 0.75, bias: 0.03, power: 1.35, contactShadows: 0.68, contactLength: 0.6 }),
    grade: colorGrade({
      contrast: 1.1,
      saturation: 1.12,
      temperature: 0.18,
      shadows: "#302248",
      highlights: "#ffe2b8",
      split: 0.2,
    }),
    stylise: {
      ink: 0.78,
      ink_mode: "silhouette",
      ink_width: 1.5,
      ink_color: "#181228",
      ink_depth_threshold: 0.09,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Close (1.5s blue knight right) -> Wide duel (3.0s both lunging) -> Close flourish (4.5s blue knight centered with raised sword!)
      camPos: track("$camera", "position", [
        key(0, [1.5, 1.3, 5.4]),
        key(1.5, [1.15, 1.25, 5.2], "ease_in_out_sine"),
        key(3.0, [-0.15, 1.9, 9.6], "ease_in_out_cubic"),
        key(4.5, [0.1, 1.15, 5.0], "ease_in_out_cubic"),
        key(6.0, [1.5, 1.3, 5.4], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [1.2, 0.5, 0.1]),
        key(1.5, [0.85, 0.5, 0.1], "ease_in_out_sine"),
        key(3.0, [-0.2, 0.35, -0.2], "ease_in_out_cubic"),
        key(4.5, [0.0, 0.78, 0.1], "ease_in_out_cubic"),
        key(6.0, [1.2, 0.5, 0.1], "ease_in_out_cubic"),
      ]),
      redPos: track("redKnight", "position", [
        key(0, [-4.2, -1.48, 0.1]),
        key(1.5, [-3.8, -1.48, 0.1], "ease_in_out_cubic"),
        key(3.0, [-2.4, -1.48, 0.1], "ease_in_out_cubic"),
        key(4.5, [-7.2, -1.48, 0.1], "ease_in_out_cubic"),
        key(6.0, [-4.2, -1.48, 0.1], "ease_in_out_cubic"),
      ]),
      bluePos: track("blueKnight", "position", [
        key(0, [2.4, -1.48, 0.1]),
        key(1.5, [2.0, -1.48, 0.1], "ease_out_cubic"),
        key(3.0, [0.35, -1.48, 0.1], "ease_in_out_cubic"),
        key(4.5, [0.05, -1.48, 0.1], "ease_in_out_cubic"),
        key(6.0, [2.4, -1.48, 0.1], "ease_in_out_cubic"),
      ]),
      blueSword: track("blueKnight_swordPivot", "rotation", [
        key(0, [0, 0, -8]),
        key(1.5, [0, 0, -10], "ease_in_out_sine"),
        key(3.0, [0, 0, 8], "ease_in_out_cubic"),
        key(4.5, [0, 0, -48], "ease_out_cubic"),
        key(6.0, [0, 0, -8], "ease_in_out_cubic"),
      ]),
      ghost1Pos: track("ghost1", "position", [
        key(0, [3.1, -1.48, 0.1]),
        key(1.5, [0.95, -1.48, 0.1], "ease_out_cubic"),
        key(3.0, [1.85, -1.48, 0.1], "ease_in_out_cubic"),
        key(4.5, [5.8, -1.48, 0.1], "ease_in_out_cubic"),
        key(6.0, [3.1, -1.48, 0.1], "ease_in_out_cubic"),
      ]),
      ghost2Pos: track("ghost2", "position", [
        key(0, [3.9, -1.48, 0.1]),
        key(1.5, [0.1, -1.48, 0.1], "ease_out_cubic"),
        key(3.0, [3.35, -1.48, 0.1], "ease_in_out_cubic"),
        key(4.5, [7.6, -1.48, 0.1], "ease_in_out_cubic"),
        key(6.0, [3.9, -1.48, 0.1], "ease_in_out_cubic"),
      ]),
    },
  },
});
