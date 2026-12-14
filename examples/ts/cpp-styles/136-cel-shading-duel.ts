import {
  ambientOcclusion,
  atmosphericFog,
  cel,
  colorGrade,
  defineScene,
  inkLines,
  key,
  mesh,
  softShadows,
  track,
  type Color,
  type Node,
} from "@motion-sdk/scene";

const MODEL = "/showcase/cpp-styles/136.glb";
const part = (name: string) => ({ model: { src: MODEL, mesh: name } });
const celBand = (o: { color: Color; shadow?: Color }) =>
  cel({
    color: o.color,
    thresholds: [0.3, 0.66, 0.88],
    shadow_color: o.shadow ?? "#1a1430",
    softness: 0.03,
    rim: 0.28,
  });

/**
 * 136 — Cel Shading Duel (Gothic Hall Knights with Speed-Clone Ghosts)
 * Based on cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 * https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 */

const nodes: Record<string, Node> = {};

// --- Gothic Hall: 5 Pointed-Arch Window Bays with Rose Tracery (baked gothic_arch mesh) ---
nodes.backWall = {
  mesh: mesh({ box: { size: [34, 14, 0.4] } }, { material: "hallIndigo", cast_shadows: false }),
  transform: { position: [0, 4.8, -4.4] },
};
for (let i = 0; i < 5; i++) {
  const x = -7.6 + i * 3.8;
  nodes[`winGlass_${i}`] = {
    mesh: mesh({ box: { size: [2.85, 6.2, 0.08] } }, { material: "winGlass", cast_shadows: false }),
    transform: { position: [x, 2.7, -4.1] },
  };
  nodes[`gothicArch_${i}`] = {
    mesh: mesh(part("gothic_arch"), { material: "hallStone" }),
    transform: { position: [x, -1.5, -3.75] },
  };
  nodes[`pillar_${i}`] = {
    mesh: mesh({ box: { size: [0.68, 10.6, 0.72] } }, { material: "hallStone" }),
    transform: { position: [x - 1.9, 3.8, -3.55] },
  };
}

// --- Warm Peach Checkered Hall Floor + Deep Crimson Carpet Runner + Crisp Diagonal Window Shadows ---
nodes.floorBase = {
  mesh: mesh({ box: { size: [34, 0.14, 16] } }, { material: "tilePeach", cast_shadows: false }),
  transform: { position: [0, -1.62, 1.2] },
};
for (let r = 0; r < 7; r++) {
  for (let c = 0; c < 14; c++) {
    if ((r + c) % 2 === 0) {
      nodes[`tile_${r}_${c}`] = {
        mesh: mesh({ box: { size: [1.58, 0.015, 1.58] } }, { material: "tileSalmon", cast_shadows: false }),
        transform: { position: [-10.4 + c * 1.62, -1.545, -3.0 + r * 1.62] },
      };
    }
  }
}
nodes.carpet = {
  mesh: mesh({ box: { size: [30, 0.036, 2.55] } }, { material: "carpetRed", cast_shadows: false }),
  transform: { position: [0, -1.51, 0.25] },
};
nodes.carpetGoldF = {
  mesh: mesh({ box: { size: [30, 0.04, 0.09] } }, { material: "gold", cast_shadows: false }),
  transform: { position: [0, -1.505, 1.48] },
};
nodes.carpetGoldB = {
  mesh: mesh({ box: { size: [30, 0.04, 0.09] } }, { material: "gold", cast_shadows: false }),
  transform: { position: [0, -1.505, -0.98] },
};
// Crisp diagonal violet architectural window shadows across floor & carpet
for (let s = 0; s < 6; s++) {
  nodes[`diagShadow_${s}`] = {
    mesh: mesh({ box: { size: [1.35, 0.012, 18.0] } }, { material: "floorShadow", cast_shadows: false }),
    transform: { position: [-9.0 + s * 3.8, -1.485, 1.2], rotation: [0, -34, 0] },
  };
}

// --- Articulated Faceted Plate-Armour Knight Builder (loaded from 136.glb) ---
function addKnight(
  id: string,
  x: number,
  facingRight: boolean,
  armorMat: string,
  secondaryMat: string,
  trimMat: string,
  plumeMat: string,
  bladeMat: string,
  opts?: { leanZ?: number },
) {
  const dir = facingRight ? 1 : -1;
  const yaw = facingRight ? 90 : -90;
  nodes[id] = { transform: { position: [x, -1.48, 0.25], rotation: [0, 0, opts?.leanZ ?? 0] } };

  // Front & back lunging armored legs + pointed sabatons + armoured pelvis/thighs (seamless hip-to-knee connection!)
  nodes[`${id}_legF`] = {
    parent: id,
    mesh: mesh(part("knight_leg"), { material: armorMat }),
    transform: { position: [dir * 0.14, 0, 0.08], scale: [dir * 1.05, 1.22, 1.05] },
  };
  nodes[`${id}_legB`] = {
    parent: id,
    mesh: mesh(part("knight_leg"), { material: secondaryMat }),
    transform: { position: [-dir * 0.16, 0, -0.08], rotation: [0, 0, dir * 18], scale: [-dir * 1.02, 1.2, 1.02] },
  };
  nodes[`${id}_pelvis`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.34, height: 0.36, segments: 10 } }, { material: armorMat }),
    transform: { position: [0, 1.16, 0], scale: [1.05, 1.0, 0.88] },
  };
  nodes[`${id}_thighF`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.16, length: 0.42 } }, { material: armorMat }),
    transform: { position: [dir * 0.15, 0.9, 0.08], rotation: [0, 0, -dir * 12] },
  };
  nodes[`${id}_thighB`] = {
    parent: id,
    mesh: mesh({ capsule: { radius: 0.15, length: 0.42 } }, { material: secondaryMat }),
    transform: { position: [-dir * 0.16, 0.88, -0.08], rotation: [0, 0, dir * 18] },
  };

  // Faceted cuirass breastplate + flared faulds skirt
  nodes[`${id}_torso`] = {
    parent: id,
    mesh: mesh(part("knight_torso"), { material: armorMat }),
    transform: { position: [0, 1.48, 0], rotation: [0, yaw, 0], scale: [1.08, 1.06, 1.08] },
  };
  nodes[`${id}_belt`] = {
    parent: id,
    mesh: mesh({ cylinder: { radius: 0.3, height: 0.1, segments: 10 } }, { material: trimMat }),
    transform: { position: [0, 1.38, 0], scale: [1.05, 1.0, 0.85] },
  };
  // Layered shoulder pauldrons
  nodes[`${id}_pauldronF`] = {
    parent: id,
    mesh: mesh(part("knight_pauldron"), { material: trimMat }),
    transform: { position: [dir * 0.24, 1.94, 0.2], rotation: [0, yaw, 0], scale: [1.15, 1.05, 1.15] },
  };
  nodes[`${id}_pauldronB`] = {
    parent: id,
    mesh: mesh(part("knight_pauldron"), { material: armorMat }),
    transform: { position: [-dir * 0.24, 1.9, -0.18], rotation: [0, yaw, 0], scale: [1.05, 1.0, 1.05] },
  };
  // Flowing Verlet-draped knight cape
  nodes[`${id}_cape`] = {
    parent: id,
    mesh: mesh(part("knight_cape"), { material: secondaryMat }),
    transform: { position: [-dir * 0.24, 1.88, -0.02], rotation: [0, yaw, 0], scale: [1.0, 1.12, 1.0] },
  };

  // Angular faceted sallet/close-helm + sweeping curved plume
  nodes[`${id}_helm`] = {
    parent: id,
    mesh: mesh(part("knight_helm"), { material: armorMat }),
    transform: { position: [dir * 0.06, 2.34, 0], rotation: [0, yaw, 0], scale: [1.16, 1.16, 1.16] },
  };
  nodes[`${id}_visor`] = {
    parent: id,
    mesh: mesh({ box: { size: [0.32, 0.055, 0.22] } }, { material: "visorDark" }),
    transform: { position: [dir * 0.22, 2.34, 0.03] },
  };
  nodes[`${id}_plume`] = {
    parent: id,
    mesh: mesh(part("knight_plume"), { material: plumeMat }),
    transform: { position: [dir * 0.02, 2.38, 0], rotation: [0, yaw, 0], scale: [1.15, 1.15, 1.15] },
  };

  // Articulated sword arm pivot + gauntlets + slender tapered sword
  nodes[`${id}_swordPivot`] = {
    parent: id,
    transform: { position: [dir * 0.24, 1.9, 0.2], rotation: [0, 0, 0] },
  };
  nodes[`${id}_armF`] = {
    parent: `${id}_swordPivot`,
    mesh: mesh(part("knight_arm"), { material: armorMat }),
    transform: { position: [0, 0, 0], scale: [dir * 1.12, 1.08, 1.08] },
  };
  nodes[`${id}_sword`] = {
    parent: `${id}_swordPivot`,
    mesh: mesh(part("knight_sword"), { material: bladeMat }),
    transform: { position: [dir * 0.72, -0.06, 0.3], rotation: [0, 0, -dir * 52], scale: [1.15, 1.38, 1.15] },
  };
  // Rear balance arm
  nodes[`${id}_armB`] = {
    parent: id,
    mesh: mesh(part("knight_arm"), { material: armorMat }),
    transform: { position: [-dir * 0.22, 1.84, -0.18], rotation: [0, 0, dir * 28], scale: [-dir * 0.96, 0.96, 0.96] },
  };
}

// Left: Crimson & Dark-Steel Opponent (deep lunge at 3.0s)
addKnight("redKnight", -3.6, true, "darkSteel", "crimsonCloth", "crimsonTrim", "gold", "steelBlade", { leanZ: -12 });
// Hero: Cobalt-Indigo & Gold Plate Knight (right at 1.5s, lunging center at 3.0s, backward-leaning flourish at 4.5s)
addKnight("blueKnight", 1.8, false, "cobaltArmor", "indigoCloth", "gold", "crimsonTrim", "steelBlade");
// Three translucent smoky-blue speed echoes trailing cleanly (one residual fading echo remains at 4.5s!)
addKnight("ghost1", 3.1, false, "ghostBlueA", "ghostBlueA", "ghostBlueA", "ghostBlueB", "ghostBlade");
addKnight("ghost2", 4.4, false, "ghostBlueB", "ghostBlueB", "ghostBlueB", "ghostBlueB", "ghostBlade");

export default defineScene({
  camera: {
    position: [1.2, 2.35, 8.2],
    target: [0.85, 0.45, 0.2],
    fov: 37,
  },
  environment: {
    background: { solid: "#2b2248" },
    fog: atmosphericFog({
      color: "#3a2f5c",
      density: 0.01,
      height: 0.9,
      heightFalloff: 6.5,
      start: 10.0,
      maxOpacity: 0.22,
      shafts: 0.26,
      shaftColor: "#ffe0a4",
      anisotropy: 0.72,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 1.0, softness: 0.85, strength: 0.88 }),
    lights: {
      amb: { ambient: { color: "#9e8ea8", intensity: 0.44 } },
      sun: {
        directional: {
          direction: [0.58, -0.58, -0.56],
          color: "#ffe4b0",
          intensity: 3.1,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [-0.68, 0.24, 0.68],
          color: "#d4e6ff",
          intensity: 0.85,
        },
      },
    },
  },
  materials: {
    hallIndigo: celBand({ color: "#3d3164", shadow: "#231a42" }),
    hallStone: celBand({ color: "#2d234e", shadow: "#191334" }),
    winGlass: { color: "#88799e", emissive: "#706288", emissive_intensity: 0.28, unlit: true },
    tilePeach: celBand({ color: "#f6ad75", shadow: "#b8684e" }),
    tileSalmon: celBand({ color: "#dc845e", shadow: "#964a40" }),
    carpetRed: celBand({ color: "#a42838", shadow: "#581628" }),
    floorShadow: { color: "#2e1e4c", unlit: true, opacity: 0.36 },
    darkSteel: celBand({ color: "#342c4c", shadow: "#18132a" }),
    // Bright ivory-silver highlights with cobalt midtones & violet shadows (NOT flat royal blue plastic!)
    cobaltArmor: celBand({ color: "#dce4f4", shadow: "#36589e" }),
    indigoCloth: celBand({ color: "#264894", shadow: "#14224e" }),
    crimsonCloth: celBand({ color: "#9e2436", shadow: "#521220" }),
    crimsonTrim: celBand({ color: "#dc3044", shadow: "#741628" }),
    gold: celBand({ color: "#f0c868", shadow: "#946624" }),
    visorDark: celBand({ color: "#0b0916", shadow: "#05040a" }),
    steelBlade: { color: "#f6faff", emissive: "#cce2ff", emissive_intensity: 0.46, roughness: 0.16, metalness: 0.84 },
    ghostBlueA: { color: "#6898e6", emissive: "#3868c0", emissive_intensity: 0.28, opacity: 0.36, unlit: true },
    ghostBlueB: { color: "#4c7cd0", emissive: "#2850a0", emissive_intensity: 0.18, opacity: 0.2, unlit: true },
    ghostBlade: { color: "#b2e2ff", emissive: "#78c4ff", emissive_intensity: 0.7, unlit: true, opacity: 0.42 },
  },
  nodes,
  post: {
    exposure: 0.46,
    bloom: 0.1,
    vignette: 0.12,
    tone_mapping: "filmic",
    ao: ambientOcclusion({ strength: 0.78, radius: 0.75, bias: 0.03, power: 1.4, contactShadows: 0.72, contactLength: 0.6 }),
    grade: colorGrade({
      contrast: 1.14,
      saturation: 1.08,
      temperature: 0.12,
      shadows: "#281c44",
      highlights: "#ffe8c6",
      split: 0.22,
    }),
    stylise: {
      ...inkLines({
        strength: 0.9,
        mode: "silhouette",
        width: 1.8,
        color: "#140e24",
        depthThreshold: 0.08,
      }),
      paper: 0.06,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Corrected choreography: principal knight starts far-right (x=415 -> 435 -> 275) with echoes TRAILING to his LEFT!
      camPos: track("$camera", "position", [
        key(0, [1.5, 2.3, 8.3]),
        key(1.5, [1.0, 2.25, 8.1], "ease_in_out_sine"),
        key(3.0, [0.2, 3.1, 10.6], "ease_in_out_cubic"),
        key(4.5, [0.2, 2.55, 7.8], "ease_in_out_cubic"),
        key(6.0, [1.5, 2.3, 8.3], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [1.05, 0.25, 0.2]),
        key(1.5, [0.65, 0.22, 0.2], "ease_in_out_sine"),
        key(3.0, [0.1, 0.14, -0.15], "ease_in_out_cubic"),
        key(4.5, [0.1, 0.85, 0.2], "ease_in_out_cubic"),
        key(6.0, [1.05, 0.25, 0.2], "ease_in_out_cubic"),
      ]),
      redPos: track("redKnight", "position", [
        key(0, [-4.8, -1.48, 0.25]),
        key(1.5, [-4.4, -1.48, 0.25], "ease_in_out_cubic"),
        key(3.0, [-3.35, -1.48, 0.25], "ease_in_out_cubic"),
        key(4.5, [-8.2, -1.48, 0.25], "ease_in_out_cubic"),
        key(6.0, [-4.8, -1.48, 0.25], "ease_in_out_cubic"),
      ]),
      redRot: track("redKnight", "rotation", [
        key(0, [0, 0, -8]),
        key(1.5, [0, 0, -10], "ease_in_out_sine"),
        key(3.0, [0, 0, -19], "ease_in_out_cubic"),
        key(4.5, [0, 0, -6], "ease_in_out_cubic"),
        key(6.0, [0, 0, -8], "ease_in_out_cubic"),
      ]),
      bluePos: track("blueKnight", "position", [
        key(0, [3.2, -1.48, 0.25]),
        key(1.5, [3.05, -1.48, 0.25], "ease_out_cubic"),
        key(3.0, [3.15, -1.48, 0.25], "ease_in_out_cubic"),
        key(4.5, [0.15, -1.48, 0.25], "ease_in_out_cubic"),
        key(6.0, [3.2, -1.48, 0.25], "ease_in_out_cubic"),
      ]),
      blueRot: track("blueKnight", "rotation", [
        key(0, [0, 0, 8]),
        key(1.5, [0, 0, 10], "ease_in_out_sine"),
        key(3.0, [0, 0, 14], "ease_in_out_cubic"),
        key(4.5, [0, 0, -16], "ease_out_cubic"),
        key(6.0, [0, 0, 8], "ease_in_out_cubic"),
      ]),
      blueSword: track("blueKnight_swordPivot", "rotation", [
        key(0, [0, 0, -8]),
        key(1.5, [0, 0, -10], "ease_in_out_sine"),
        key(3.0, [0, 0, 10], "ease_in_out_cubic"),
        key(4.5, [0, 0, -56], "ease_out_cubic"),
        key(6.0, [0, 0, -8], "ease_in_out_cubic"),
      ]),
      ghost1Pos: track("ghost1", "position", [
        key(0, [1.8, -1.48, 0.25]),
        key(1.5, [1.75, -1.48, 0.25], "ease_out_cubic"),
        key(3.0, [1.25, -1.48, 0.25], "ease_in_out_cubic"),
        key(4.5, [-1.95, -1.48, 0.25], "ease_in_out_cubic"),
        key(6.0, [1.8, -1.48, 0.25], "ease_in_out_cubic"),
      ]),
      ghost2Pos: track("ghost2", "position", [
        key(0, [0.4, -1.48, 0.25]),
        key(1.5, [0.55, -1.48, 0.25], "ease_out_cubic"),
        key(3.0, [-0.55, -1.48, 0.25], "ease_in_out_cubic"),
        key(4.5, [-7.8, -1.48, 0.25], "ease_in_out_cubic"),
        key(6.0, [0.4, -1.48, 0.25], "ease_in_out_cubic"),
      ]),
    },
  },
});
