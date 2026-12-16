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

const KNIGHT_MODEL = "/showcase/cpp-styles/136-knight-img2glb.glb";

const celBand = (o: { color: Color; shadow?: Color; opacity?: number; rim?: number; normalSmooth?: number }) => ({
  ...cel({
    color: o.color,
    thresholds: [0.26, 0.6, 0.86],
    shadow_color: o.shadow ?? "#1a1332",
    softness: 0.025,
    rim: o.rim ?? 0.3,
    normal_smooth: o.normalSmooth ?? 0.35,
  }),
  ...(o.opacity !== undefined ? { opacity: o.opacity } : {}),
});

/**
 * 136 — Cel Shading Duel (Gothic Hall Knights with Speed-Clone Ghosts)
 *
 * Look inspired by cpp-3d-styles by Peter Gostev (@petergostev), MIT licensed:
 *   https://github.com/petergpt/cpp-3d-styles · https://x.com/petergostev
 *
 * Stylized anime plate-armour knight generated offline via VAST-AI/TripoSG (MIT)
 * and auto-rigged via jasongzy/Make-It-Animatable (MIT code / Apache-2.0 weights),
 * packaged with KHR_mesh_quantization + EXT_meshopt_compression.
 */

const nodes: Record<string, Node> = {};

// Stage root enables smooth Dutch-angle roll & yaw reversals across the 3 camera beats
nodes.stage = {
  transform: { position: [0, 0, 0], rotation: [0, 0, 0] },
};

// --- Gothic Hall: 7 Pointed-Arch Window Bays with Rose Tracery & Subdivided Mullions ---
nodes.backWall = {
  parent: "stage",
  mesh: mesh({ box: { size: [42, 16, 0.4] } }, { material: "hallIndigo", cast_shadows: false }),
  transform: { position: [0, 5.2, -4.35] },
};
for (let i = 0; i < 7; i++) {
  const x = -11.4 + i * 3.8;
  // Cooler smoky-indigo window glazing so foreground white/gold armor & sunlit peach tiles pop
  nodes[`winGlass_${i}`] = {
    parent: "stage",
    mesh: mesh({ box: { size: [3.4, 8.5, 0.06] } }, { material: "winGlass", cast_shadows: false }),
    transform: { position: [x, 2.8, -4.08] },
  };
  // Open pointed Gothic ogive ribs in front of full-height glazing (matching Peter's airy cathedral glass)
  for (let seg = 0; seg < 7; seg++) {
    const t0 = seg / 7;
    const t1 = (seg + 1) / 7;
    const tm = (t0 + t1) * 0.5;
    // Left & right pointed ogive ribs curving smoothly from springline (y=1.7) to apex (y=4.15)
    const rx = 1.62 * (1 - tm ** 1.35);
    const ry = 1.7 + 2.45 * Math.sin(tm * Math.PI * 0.5);
    const slope = Math.atan2(2.45 * Math.cos(tm * Math.PI * 0.5) * Math.PI * 0.5, 1.62 * 1.35 * Math.max(tm, 0.08) ** 0.35) * (180 / Math.PI);
    for (const side of [-1, 1]) {
      nodes[`archRib_${i}_${seg}_${side}`] = {
        parent: "stage",
        mesh: mesh({ box: { size: [0.46, 0.22, 0.18] } }, { material: "hallStone", cast_shadows: false }),
        transform: { position: [x + side * rx, ry, -3.92], rotation: [0, 0, -side * slope] },
      };
    }
  }
  // Circular Gothic rose medallion + 6-petal floral tracery cleanly framed at y = 2.68
  nodes[`roseRing_${i}`] = {
    parent: "stage",
    mesh: mesh({ torus: { radius: 0.62, tube: 0.085 } }, { material: "hallStone", cast_shadows: false }),
    transform: { position: [x, 2.68, -3.86], rotation: [90, 0, 0] },
  };
  for (let p = 0; p < 6; p++) {
    const a = (p * Math.PI) / 3;
    nodes[`rosePetal_${i}_${p}`] = {
      parent: "stage",
      mesh: mesh({ torus: { radius: 0.21, tube: 0.048 } }, { material: "hallStone", cast_shadows: false }),
      transform: { position: [x + Math.cos(a) * 0.3, 2.68 + Math.sin(a) * 0.3, -3.88], rotation: [90, 0, 0] },
    };
  }
  // Subtle recessed Gothic mullions subdividing each window bay
  for (const mx of [-0.95, -0.32, 0.32, 0.95]) {
    nodes[`mullionV_${i}_${mx}`] = {
      parent: "stage",
      mesh: mesh({ box: { size: [0.065, 8.0, 0.04] } }, { material: "hallStone", cast_shadows: false }),
      transform: { position: [x + mx, 2.6, -4.02] },
    };
  }
  for (const my of [-0.2, 0.9, 1.95]) {
    nodes[`mullionH_${i}_${my}`] = {
      parent: "stage",
      mesh: mesh({ box: { size: [3.15, 0.065, 0.04] } }, { material: "hallStone", cast_shadows: false }),
      transform: { position: [x, my, -4.02] },
    };
  }
  // Gothic stone pier between window bays
  nodes[`pillar_${i}`] = {
    parent: "stage",
    mesh: mesh({ box: { size: [0.62, 11.5, 0.66] } }, { material: "hallStone", cast_shadows: false }),
    transform: { position: [x - 1.9, 3.8, -3.6] },
  };
}
// Lower Gothic wainscot base molding separating wall from sunlit floor
nodes.wallPlinth = {
  parent: "stage",
  mesh: mesh({ box: { size: [42, 0.75, 0.32] } }, { material: "hallStone", cast_shadows: false }),
  transform: { position: [0, -1.18, -3.7] },
};

// --- Luminous Warm Peach Checkered Hall Floor + Saturated Crimson Runner Carpet ---
nodes.floorBase = {
  parent: "stage",
  mesh: mesh({ box: { size: [42, 0.14, 18] } }, { material: "tilePeach", cast_shadows: false }),
  transform: { position: [0, -1.62, 1.4] },
};
for (let r = 0; r < 8; r++) {
  for (let c = 0; c < 18; c++) {
    if ((r + c) % 2 === 0) {
      nodes[`tile_${r}_${c}`] = {
        parent: "stage",
        mesh: mesh({ box: { size: [1.59, 0.002, 1.59] } }, { material: "tileSalmon", cast_shadows: false }),
        transform: { position: [-13.6 + c * 1.6, -1.549, -3.2 + r * 1.6] },
      };
    }
  }
}
nodes.carpet = {
  parent: "stage",
  mesh: mesh({ box: { size: [38, 0.006, 2.35] } }, { material: "carpetRed", cast_shadows: false }),
  transform: { position: [0, -1.543, 0.35] },
};
nodes.carpetGoldF = {
  parent: "stage",
  mesh: mesh({ box: { size: [38, 0.007, 0.085] } }, { material: "gold", cast_shadows: false }),
  transform: { position: [0, -1.542, 1.48] },
};
nodes.carpetGoldB = {
  parent: "stage",
  mesh: mesh({ box: { size: [38, 0.007, 0.085] } }, { material: "gold", cast_shadows: false }),
  transform: { position: [0, -1.542, -0.78] },
};

// Crisp projected diagonal Gothic pier & window-mullion shadows across sunlit floor & carpet
for (let s = 0; s < 8; s++) {
  const sx = -12.8 + s * 3.8;
  // Wide pier shadow band
  nodes[`pierShadow_${s}`] = {
    parent: "stage",
    mesh: mesh({ box: { size: [1.05, 0.002, 18.0] } }, { material: "floorShadow", cast_shadows: false }),
    transform: { position: [sx, -1.536, 1.3], rotation: [0, -26, 0] },
  };
  // Secondary thin mullion shadow bars between pier shadows
  for (const mo of [1.1, 2.1]) {
    nodes[`mullShadow_${s}_${mo}`] = {
      parent: "stage",
      mesh: mesh({ box: { size: [0.16, 0.002, 18.0] } }, { material: "floorShadowSoft", cast_shadows: false }),
      transform: { position: [sx + mo, -1.537, 1.3], rotation: [0, -26, 0] },
    };
  }
}

// --- Skinned Plate-Armour Knight Builder (loads 7 semantic cel submeshes from 136-knight.glb) ---
interface KnightPalette {
  plate: string;
  secondary: string;
  cape?: string;
  trim: string;
  plume: string;
  visor: string;
  blade: string;
  castShadows?: boolean;
}

function addSkinnedKnight(
  id: string,
  pos: [number, number, number],
  facingRight: boolean,
  clip: string,
  palette: KnightPalette,
  opts?: { offset?: number; scale?: number; yawBias?: number },
) {
  const yaw = (facingRight ? 90 : -90) + (opts?.yawBias ?? 0);
  const sc = opts?.scale ?? 1.56;
  const cast = palette.castShadows ?? true;

  nodes[id] = {
    parent: "stage",
    transform: {
      position: pos,
      rotation: [0, yaw, 0],
      scale: [sc, sc, sc],
    },
  };

  const parts: Array<[string, string]> = [
    ["armor_plate", palette.plate],
    ["armor_secondary", palette.secondary],
    ...(palette.cape ? [["cape_cloth", palette.cape] as [string, string]] : []),
    ["gold_trim", palette.trim],
    ["plume", palette.plume],
    ["visor_glow", palette.visor],
    ["rapier_blade", palette.blade],
  ];

  for (const [partName, mat] of parts) {
    nodes[`${id}_${partName}`] = {
      parent: id,
      mesh: mesh(
        {
          model: {
            src: KNIGHT_MODEL,
            mesh: partName,
            animation: {
              clip,
              ...(opts?.offset !== undefined ? { offset: opts.offset } : {}),
              loop: true,
            },
          },
        },
        { material: mat, cast_shadows: cast },
      ),
    };
  }
}

const HERO_PALETTE: KnightPalette = {
  plate: "heroPlate",
  secondary: "heroNavy",
  trim: "gold",
  plume: "crimsonPlume",
  visor: "visorGlow",
  blade: "steelBlade",
};

const RED_PALETTE: KnightPalette = {
  plate: "darkSteel",
  secondary: "crimsonCloth",
  cape: "crimsonDark",
  trim: "crimsonTrim",
  plume: "gold",
  visor: "visorGlow",
  blade: "steelBlade",
};

const GHOST_A_PALETTE: KnightPalette = {
  plate: "ghostPlateA",
  secondary: "ghostNavyA",
  trim: "ghostTrimA",
  plume: "ghostNavyA",
  visor: "ghostVisor",
  blade: "ghostBladeA",
  castShadows: false,
};

const GHOST_B_PALETTE: KnightPalette = {
  plate: "ghostPlateB",
  secondary: "ghostNavyB",
  trim: "ghostTrimB",
  plume: "ghostNavyB",
  visor: "ghostVisor",
  blade: "ghostBladeB",
  castShadows: false,
};

// 1. Far-left Red & Dark-Steel Opponent (peeks in at 1.5s, explosive low fencing lunge at 3.0s, exits by 4.5s)
addSkinnedKnight("redKnight", [-4.6, -1.49, 0.35], true, "RedLunge", RED_PALETTE, {
  scale: 1.56,
  yawBias: 6,
});

// 2. Opaque Intermediate Attacking Hero (clashes blades directly with redKnight at 3.0s; offstage otherwise)
addSkinnedKnight("heroClash", [-14.0, -1.49, 0.35], false, "Clash", HERO_PALETTE, {
  scale: 1.56,
  yawBias: -6,
});

// 3. Cel-Shaded Blue Speed-Clone Echo #1 (mid-left at 1.5s, center at 3.0s, fading residual at 4.5s)
addSkinnedKnight("ghost1", [-0.8, -1.49, 0.25], false, "HeroDuel", GHOST_A_PALETTE, {
  offset: -0.22,
  scale: 1.55,
  yawBias: -6,
});

// 4. Cel-Shaded Blue Speed-Clone Echo #2 (center-right at 1.5s & 3.0s, exits by 4.5s)
addSkinnedKnight("ghost2", [1.0, -1.49, 0.2], false, "HeroDuel", GHOST_B_PALETTE, {
  offset: -0.42,
  scale: 1.55,
  yawBias: -6,
});

// 5. Principal Opaque White/Cobalt/Gold Hero (far-right guard at 1.5s & 3.0s, center overhead flourish at 4.5s)
addSkinnedKnight("blueKnight", [3.0, -1.49, 0.38], false, "HeroDuel", HERO_PALETTE, {
  scale: 1.58,
  yawBias: -6,
});

export default defineScene({
  camera: {
    position: [0.8, 1.35, 8.2],
    target: [0.55, 0.35, 0.15],
    fov: 35,
  },
  environment: {
    background: { solid: "#261d42" },
    fog: atmosphericFog({
      color: "#322652",
      density: 0.008,
      height: 0.8,
      heightFalloff: 6.0,
      start: 11.5,
      maxOpacity: 0.18,
      shafts: 0.22,
      shaftColor: "#ffdea0",
      anisotropy: 0.7,
    }),
  },
  lighting: {
    rig: null,
    shadows: softShadows({ lightSize: 0.85, softness: 0.78, strength: 0.9 }),
    lights: {
      amb: { ambient: { color: "#9a8aa8", intensity: 0.42 } },
      sun: {
        directional: {
          direction: [0.52, -0.58, -0.62],
          color: "#ffe6b8",
          intensity: 3.25,
          cast_shadows: true,
        },
      },
      rim: {
        directional: {
          direction: [-0.66, 0.28, 0.7],
          color: "#dceaff",
          intensity: 0.92,
        },
      },
    },
  },
  materials: {
    hallIndigo: { color: "#332b50", unlit: true },
    hallStone: { color: "#2d254b", unlit: true },
    winGlass: { color: "#68627e", emissive: "#585470", emissive_intensity: 0.24, unlit: true },
    tilePeach: celBand({ color: "#ffa668", shadow: "#ce6b4a", rim: 0.05 }),
    tileSalmon: celBand({ color: "#de7b52", shadow: "#a44b3a", rim: 0.05 }),
    carpetRed: celBand({ color: "#a41432", shadow: "#4e0a20", rim: 0.06 }),
    floorShadow: { color: "#3e284c", unlit: true, opacity: 0.42 },
    floorShadowSoft: { color: "#4a3258", unlit: true, opacity: 0.22 },
    // Hero White/Ivory Plate with crisp cobalt shadow band & gold accents
    heroPlate: celBand({ color: "#edf1fa", shadow: "#3a5ca4", rim: 0.34 }),
    heroNavy: celBand({ color: "#224a9c", shadow: "#12204c", rim: 0.28 }),
    // Opponent Dark Gunmetal Steel & Deep Crimson
    darkSteel: celBand({ color: "#322a4c", shadow: "#161128", rim: 0.36 }),
    crimsonCloth: celBand({ color: "#c4243c", shadow: "#5c1022", rim: 0.26 }),
    crimsonDark: celBand({ color: "#8e1c30", shadow: "#440d1a", rim: 0.2 }),
    crimsonTrim: celBand({ color: "#dc3046", shadow: "#6c1426", rim: 0.3 }),
    crimsonPlume: celBand({ color: "#e03448", shadow: "#721628", rim: 0.32 }),
    gold: celBand({ color: "#f4cb66", shadow: "#96641e", rim: 0.38 }),
    visorGlow: { color: "#fff8b8", emissive: "#ffee80", emissive_intensity: 1.5, unlit: true },
    steelBlade: { color: "#ffffff", emissive: "#eaf4ff", emissive_intensity: 0.95, unlit: true },
    // Fully cel-shaded translucent cobalt speed-clone ghost materials (deep royal-blue shadows, not flat cyan)
    ghostPlateA: celBand({ color: "#4e86de", shadow: "#18367e", opacity: 0.72, rim: 0.36 }),
    ghostNavyA: celBand({ color: "#1e4aa4", shadow: "#0e1e4e", opacity: 0.68, rim: 0.28 }),
    ghostTrimA: celBand({ color: "#76a8e8", shadow: "#264a90", opacity: 0.7, rim: 0.3 }),
    ghostPlateB: celBand({ color: "#3d72c8", shadow: "#142c6a", opacity: 0.5, rim: 0.32 }),
    ghostNavyB: celBand({ color: "#183e8e", shadow: "#0c1842", opacity: 0.46, rim: 0.24 }),
    ghostTrimB: celBand({ color: "#6294da", shadow: "#1e3e80", opacity: 0.48, rim: 0.26 }),
    ghostVisor: { color: "#b6e6ff", emissive: "#70c4ff", emissive_intensity: 1.1, opacity: 0.68, unlit: true },
    ghostBladeA: { color: "#c2ecff", emissive: "#6cc2ff", emissive_intensity: 0.85, opacity: 0.75, unlit: true },
    ghostBladeB: { color: "#a4dcff", emissive: "#58b0f8", emissive_intensity: 0.7, opacity: 0.52, unlit: true },
  },
  nodes,
  post: {
    exposure: 0.44,
    bloom: 0.11,
    vignette: 0.12,
    tone_mapping: "filmic",
    ao: ambientOcclusion({
      strength: 0.74,
      radius: 0.72,
      bias: 0.03,
      power: 1.35,
      contactShadows: 0.78,
      contactLength: 0.65,
    }),
    grade: colorGrade({
      contrast: 1.05,
      saturation: 1.02,
      temperature: 0.1,
      shadows: "#2e254c",
      highlights: "#ffe8c6",
      split: 0.2,
    }),
    stylise: {
      ...inkLines({
        strength: 0.85,
        mode: "silhouette",
        width: 1.5,
        color: "#1e163c",
        depthThreshold: 0.16,
        materialId: true,
        creaseAngle: 42,
      }),
      paper: 0.04,
    },
  },
  timeline: {
    duration: 6,
    loop: "loop",
    tracks: {
      // Smooth camera zoom + elevation across the 3 iconic framing beats
      camPos: track("$camera", "position", [
        key(0, [0.85, 1.32, 8.0]),
        key(1.5, [0.6, 1.28, 7.9], "ease_in_out_sine"),
        key(3.0, [0.3, 1.85, 10.6], "ease_in_out_cubic"),
        key(4.5, [0.25, 1.32, 9.15], "ease_in_out_cubic"),
        key(6.0, [0.85, 1.32, 8.0], "ease_in_out_cubic"),
      ]),
      camTarget: track("$camera", "look_at", [
        key(0, [0.6, 0.35, 0.25]),
        key(1.5, [0.4, 0.32, 0.25], "ease_in_out_sine"),
        key(3.0, [0.15, 0.38, 0.15], "ease_in_out_cubic"),
        key(4.5, [0.15, 0.48, 0.25], "ease_in_out_cubic"),
        key(6.0, [0.6, 0.35, 0.25], "ease_in_out_cubic"),
      ]),
      // Animated Dutch-angle roll & yaw reversal: level at 1.5s -> +5.2 deg upward-right at 3.0s -> -4.8 deg downward-right at 4.5s!
      stageRot: track("stage", "rotation", [
        key(0, [0, 2, 0]),
        key(1.5, [0, 3, 0.4], "ease_in_out_sine"),
        key(3.0, [0, 11, 5.2], "ease_in_out_cubic"),
        key(4.5, [0, -7, -4.8], "ease_in_out_cubic"),
        key(6.0, [0, 2, 0], "ease_in_out_cubic"),
      ]),
      // Opponent enters from far-left at 1.5s, lunges deeply into combat at 3.0s, exits left by 4.5s
      redPos: track("redKnight", "position", [
        key(0, [-4.3, -1.53, 0.35]),
        key(1.5, [-3.85, -1.53, 0.35], "ease_in_out_sine"),
        key(3.0, [-3.55, -1.53, 0.35], "ease_in_out_cubic"),
        key(4.5, [-11.5, -1.53, 0.35], "ease_in_out_cubic"),
        key(6.0, [-4.3, -1.53, 0.35], "ease_in_out_cubic"),
      ]),
      // Opaque intermediate attacking white knight dashes forward to clash blades against redKnight at 3.0s!
      heroClashPos: track("heroClash", "position", [
        key(0, [16.0, -1.53, 0.35]),
        key(2.2, [16.0, -1.53, 0.35], "linear"),
        key(2.22, [1.8, -1.53, 0.35], "linear"),
        key(3.0, [-1.62, -1.53, 0.35], "ease_out_cubic"),
        key(3.55, [-1.75, -1.53, 0.35], "ease_in_cubic"),
        key(3.57, [16.0, -1.53, 0.35], "linear"),
        key(6.0, [16.0, -1.53, 0.35], "linear"),
      ]),
      // Principal white hero: far-right at 1.5s & 3.0s (wide 83% ensemble!), leaps center-right for overhead flourish at 4.5s
      bluePos: track("blueKnight", "position", [
        key(0, [3.05, -1.53, 0.38]),
        key(1.5, [2.75, -1.53, 0.38], "ease_out_cubic"),
        key(3.0, [4.25, -1.53, 0.38], "ease_in_out_cubic"),
        key(4.5, [0.55, -1.53, 0.38], "ease_in_out_cubic"),
        key(6.0, [3.05, -1.53, 0.38], "ease_in_out_cubic"),
      ]),
      // Echo #1: center-left at 1.5s, center-left of hero at 3.0s, lingering residual fade to hero's left at 4.5s
      ghost1Pos: track("ghost1", "position", [
        key(0, [-0.5, -1.53, 0.25]),
        key(1.5, [-0.65, -1.53, 0.25], "ease_out_cubic"),
        key(3.0, [0.65, -1.53, 0.25], "ease_in_out_cubic"),
        key(4.5, [-1.75, -1.53, 0.25], "ease_in_out_cubic"),
        key(6.0, [-0.5, -1.53, 0.25], "ease_in_out_cubic"),
      ]),
      // Echo #2: center-right at 1.5s, between ghost1 & blueKnight at 3.0s, offstage by 4.5s
      ghost2Pos: track("ghost2", "position", [
        key(0, [1.2, -1.53, 0.2]),
        key(1.5, [1.1, -1.53, 0.2], "ease_out_cubic"),
        key(3.0, [2.45, -1.53, 0.2], "ease_in_out_cubic"),
        key(4.5, [-11.5, -1.53, 0.2], "ease_in_out_cubic"),
        key(6.0, [1.2, -1.53, 0.2], "ease_in_out_cubic"),
      ]),
    },
  },
});
