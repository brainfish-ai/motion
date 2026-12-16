import { defineScene, type Material, type Node, type PatchOp, type Scene, type Vec3 } from "@motion-sdk/scene";

export type RenderPass = "lit" | "clay" | "wireframe";
export type ClipName = "blizzard_idle" | "wind_walk";

export interface CameraShot {
  id: string;
  label: string;
  position: Vec3;
  target: Vec3;
  fov: number;
}

export const ASSET_BASE = "/showcase/polar-explorer";

/**
 * Curated camera angles mirroring the reference comparison clip:
 * full-body hero, back turnaround showing backpack + plaid mat,
 * tight hood/goggles/fur close-up, chest/rope/carabiner detail, side profile, and boots.
 */
export const SHOTS: Record<string, CameraShot> = {
  front: {
    id: "front",
    label: "Hero 3/4",
    position: [0.86, 0.98, 2.98],
    target: [0.0, 0.90, 0.0],
    fov: 36,
  },
  back: {
    id: "back",
    label: "Back & Pack",
    position: [-0.92, 1.02, -2.92],
    target: [0.0, 0.92, -0.04],
    fov: 36,
  },
  face: {
    id: "face",
    label: "Hood & Fur",
    position: [0.28, 1.54, 1.08],
    target: [0.0, 1.48, 0.04],
    fov: 34,
  },
  chest: {
    id: "chest",
    label: "Chest & Gear",
    position: [0.36, 1.18, 1.24],
    target: [0.02, 1.12, 0.06],
    fov: 35,
  },
  side: {
    id: "side",
    label: "Side Profile",
    position: [2.85, 0.98, 0.65],
    target: [0.0, 0.90, 0.0],
    fov: 36,
  },
  boots: {
    id: "boots",
    label: "Snow Boots",
    position: [0.68, 0.42, 1.58],
    target: [0.0, 0.28, 0.02],
    fov: 35,
  },
};

export interface SequenceBeat {
  /** Start time in seconds (total sequence is 20.0 s). */
  start: number;
  end: number;
  pass: RenderPass;
  clip: ClipName;
  from: { position: Vec3; target: Vec3; fov: number };
  to: { position: Vec3; target: Vec3; fov: number };
  caption: string;
}

/**
 * 20-second showcase auto-sequence inspired by the reference video's
 * multi-angle LIT -> CLAY -> WIREFRAME -> LIT progression, while showcasing
 * live animation, blizzard wind fur, and clean quad wireframe topology.
 */
export const AUTO_SEQUENCE_DURATION = 20.0;

export const AUTO_SEQUENCE: SequenceBeat[] = [
  {
    start: 0.0,
    end: 3.4,
    pass: "lit",
    clip: "blizzard_idle",
    from: { position: [0.42, 0.98, 3.16], target: [0.0, 0.90, 0.0], fov: 37 },
    to: { position: [-0.30, 0.98, 3.08], target: [0.0, 0.90, 0.0], fov: 37 },
    caption: "LIT · Blizzard Idle (215K tris)",
  },
  {
    start: 3.4,
    end: 6.4,
    pass: "lit",
    clip: "blizzard_idle",
    from: { position: [0.24, 1.54, 1.10], target: [0.0, 1.48, 0.04], fov: 34 },
    to: { position: [-0.22, 1.52, 1.06], target: [0.0, 1.48, 0.04], fov: 34 },
    caption: "LIT · Shell & Fin Fur + Wind Sway",
  },
  {
    start: 6.4,
    end: 9.2,
    pass: "lit",
    clip: "blizzard_idle",
    from: { position: [-0.98, 1.04, -2.92], target: [0.0, 0.92, -0.04], fov: 37 },
    to: { position: [0.74, 1.00, -2.96], target: [0.0, 0.92, -0.04], fov: 37 },
    caption: "LIT · Expedition Pack & Plaid Mat",
  },
  {
    start: 9.2,
    end: 12.2,
    pass: "clay",
    clip: "blizzard_idle",
    from: { position: [0.38, 1.00, 3.08], target: [0.0, 0.90, 0.0], fov: 37 },
    to: { position: [-0.56, 1.02, 3.02], target: [0.0, 0.90, 0.0], fov: 37 },
    caption: "CLAY · Baked Normal & AO Detail",
  },
  {
    start: 12.2,
    end: 14.5,
    pass: "wireframe",
    clip: "blizzard_idle",
    from: { position: [0.36, 0.98, 3.10], target: [0.0, 0.90, 0.0], fov: 37 },
    to: { position: [-0.20, 1.00, 2.98], target: [0.0, 0.90, 0.0], fov: 37 },
    caption: "WIREFRAME · Clean Quad Topology",
  },
  {
    start: 14.5,
    end: 16.8,
    pass: "wireframe",
    clip: "blizzard_idle",
    from: { position: [0.28, 1.24, 1.22], target: [0.0, 1.20, 0.04], fov: 35 },
    to: { position: [-0.22, 1.38, 1.12], target: [0.0, 1.34, 0.04], fov: 35 },
    caption: "WIREFRAME · Readable Edge Flow",
  },
  {
    start: 16.8,
    end: 20.0,
    pass: "lit",
    clip: "wind_walk",
    from: { position: [1.32, 0.96, 2.86], target: [0.0, 0.88, 0.0], fov: 37 },
    to: { position: [-0.52, 0.98, 3.06], target: [0.0, 0.90, 0.0], fov: 37 },
    caption: "LIT · Live Wind Walk Animation",
  },
];

const PART_NAMES = [
  "body",
  "goggles_frame",
  "goggles_lens",
  "respirator_hose",
  "gps_unit",
  "gps_screen",
  "carabiner",
  "rope_tail",
  "fur_shells",
  "fur_fins",
] as const;

export type PartName = (typeof PART_NAMES)[number];

/** Build the 10 character materials for LIT, CLAY, or WIREFRAME pass. */
export function materialsForPass(pass: RenderPass): Record<PartName, Material> {
  if (pass === "clay") {
    const clayBase: Material = {
      color: "#c2bbb2",
      roughness: 0.82,
      metalness: 0.0,
    };
    return {
      body: {
        ...clayBase,
        normal_map: { texture: "body_normal" },
        normal_scale: 1.45,
        occlusion_map: { texture: "body_ao" },
      },
      goggles_frame: { ...clayBase, color: "#b6afa6", roughness: 0.76 },
      goggles_lens: { ...clayBase, color: "#cac3ba", roughness: 0.48 },
      respirator_hose: { ...clayBase, color: "#b2aba2", roughness: 0.78 },
      gps_unit: { ...clayBase, color: "#bab3aa", roughness: 0.74 },
      gps_screen: { ...clayBase, color: "#ccc5bc", roughness: 0.58 },
      carabiner: { ...clayBase, color: "#d0c9c0", roughness: 0.52 },
      rope_tail: { ...clayBase, color: "#bbb4ab", roughness: 0.86 },
      fur_shells: {
        color: "#c8c6c4",
        roughness: 0.90,
        double_sided: true,
        fur: {
          root_color: "#a8a8a8",
          tip_color: "#d4d4d4",
          density: 28,
          rim_sheen: 0.22,
          wind_strength: 0.015,
          wind_speed: 2.5,
          wind_dir: [0.92, -0.14, 0.36],
          fin: false,
        },
      },
      fur_fins: {
        color: "#c8c6c4",
        roughness: 0.90,
        double_sided: true,
        map: { texture: "fur_fin" },
        fur: {
          root_color: "#a8a8a8",
          tip_color: "#d4d4d4",
          density: 28,
          rim_sheen: 0.22,
          wind_strength: 0.018,
          wind_speed: 2.5,
          wind_dir: [0.92, -0.14, 0.36],
          fin: true,
        },
      },
    };
  }

  if (pass === "wireframe") {
    const wire: Material = {
      color: "#d4e6f8",
      roughness: 0.85,
      wireframe: true,
    };
    return {
      body: wire,
      goggles_frame: { ...wire, color: "#e6f2ff" },
      goggles_lens: { ...wire, color: "#8ed0ff" },
      respirator_hose: { ...wire, color: "#c2dbf2" },
      gps_unit: { ...wire, color: "#e6f2ff" },
      gps_screen: { ...wire, color: "#9ee8ff" },
      carabiner: { ...wire, color: "#8ed0ff" },
      rope_tail: { ...wire, color: "#f0d4a8" },
      // Keep concentric shell layers subtle/hidden in wireframe so the clean
      // retopologised quad flow on the hood and collar reads clearly.
      fur_shells: { color: "#1d2733", roughness: 1.0, opacity: 0.001 },
      fur_fins: { color: "#9dc2e6", roughness: 0.9, wireframe: true, double_sided: true },
    };
  }

  // LIT PBR pass
  return {
    body: {
      color: "#ffffff",
      roughness: 1.0,
      metalness: 1.0,
      map: { texture: "body_albedo" },
      normal_map: { texture: "body_normal" },
      normal_scale: 1.55,
      metallic_roughness_map: { texture: "body_mr" },
      occlusion_map: { texture: "body_ao" },
    },
    goggles_frame: {
      color: "#22252b",
      roughness: 0.68,
      metalness: 0.04,
      map: { texture: "goggles_albedo" },
    },
    goggles_lens: {
      color: "#a46438",
      roughness: 0.05,
      metalness: 0.86,
      clearcoat: 1.0,
      clearcoat_roughness: 0.04,
      iridescence: 0.36,
      emissive: "#241005",
      emissive_intensity: 0.08,
    },
    respirator_hose: {
      color: "#32373f",
      roughness: 0.74,
      metalness: 0.04,
    },
    gps_unit: {
      color: "#2a2f37",
      roughness: 0.58,
      metalness: 0.14,
    },
    gps_screen: {
      color: "#ffffff",
      roughness: 0.22,
      metalness: 0.05,
      double_sided: true,
      map: { texture: "gps_screen" },
      emissive: "#78d2e8",
      emissive_map: { texture: "gps_screen" },
      emissive_intensity: 0.75,
    },
    carabiner: {
      color: "#3e78ab",
      roughness: 0.28,
      metalness: 0.88,
      clearcoat: 0.4,
      clearcoat_roughness: 0.18,
    },
    rope_tail: {
      color: "#ae8c4e",
      roughness: 0.92,
      metalness: 0.0,
    },
    fur_shells: {
      color: "#ffffff",
      roughness: 0.96,
      metalness: 0.0,
      double_sided: true,
      fur: {
        root_color: "#2d231b",
        tip_color: "#c8bfb2",
        density: 28,
        rim_sheen: 0.36,
        wind_strength: 0.018,
        wind_speed: 2.7,
        wind_dir: [0.92, -0.14, 0.36],
        fin: false,
      },
    },
    fur_fins: {
      color: "#ffffff",
      roughness: 0.96,
      metalness: 0.0,
      double_sided: true,
      map: { texture: "fur_fin" },
      fur: {
        root_color: "#2d231b",
        tip_color: "#c8bfb2",
        density: 28,
        rim_sheen: 0.40,
        wind_strength: 0.021,
        wind_speed: 2.7,
        wind_dir: [0.92, -0.14, 0.36],
        fin: true,
      },
    },
  };
}

/** Build the complete Polar Explorer showcase Scene document. */
export function buildPolarExplorerScene(
  pass: RenderPass = "lit",
  clip: ClipName = "blizzard_idle",
  snow = true,
): Scene {
  const partMats = materialsForPass(pass);
  const materials: Record<string, Material> = {
    studio_floor: {
      color: pass === "wireframe" ? "#0b1017" : "#121821",
      roughness: 0.95,
      metalness: 0.0,
    },
    ...partMats,
  };

  const nodes: Record<string, Node> = {
    explorer: { transform: { position: [0, 0, 0] } },
    studio_floor: {
      transform: { position: [0, -0.002, 0], rotation: [-90, 0, 0] },
      mesh: {
        geometry: { plane: { size: [64, 64] } },
        material: "studio_floor",
        cast_shadows: false,
        receive_shadows: true,
      },
    },
  };

  for (const part of PART_NAMES) {
    nodes[`part_${part}`] = {
      parent: "explorer",
      mesh: {
        geometry: {
          model: {
            src: `${ASSET_BASE}/polar-explorer.glb`,
            mesh: part,
            animation: { clip, loop: true, fade: 0.35 },
          },
        },
        material: part,
        cast_shadows: part !== "fur_fins" && part !== "gps_screen",
        receive_shadows: true,
      },
    };
  }

  nodes.blizzard_snow = {
    visible: snow && pass === "lit",
    transform: { position: [-0.4, 2.75, 0.2] },
    particles: {
      preset: "snow",
      count: 420,
      emitter: { box: { size: [5.2, 0.35, 4.4] } },
      direction: [0.46, -0.82, 0.18],
      spread: 18,
      speed: 0.78,
      size: 0.0085,
      lifetime: 4.4,
      gravity: [0.18, -0.12, 0.06],
      colors: ["#eef4fc", "#d4e4f7", "#ffffff"],
    },
  };

  return defineScene({
    meta: {
      title: "Polar Explorer Showcase",
      description:
        "Real-time 215K-tri rigged & animated polar expedition character in Motion SDK with baked PBR maps, shell/fin wind fur, and LIT / CLAY / WIREFRAME passes.",
    },
    canvas: { width: 1600, height: 1080, fps: 60 },
    camera: {
      position: SHOTS.front.position,
      target: SHOTS.front.target,
      fov: SHOTS.front.fov,
      near: 0.04,
      far: 50,
    },
    environment: {
      background:
        pass === "wireframe"
          ? { linear_gradient: { from: "#0b1017", to: "#151f2b", angle: 180 } }
          : { linear_gradient: { from: "#111720", to: "#202b38", angle: 180 } },
      fog: {
        color: pass === "wireframe" ? "#111923" : "#18212d",
        density: 0.11,
      },
      reflections: "sky",
      sky: {
        zenith: "#2d4360",
        horizon: "#9bb3cc",
        ground: "#1d2530",
        haze: 0.25,
        clouds: null,
        sun: { azimuth: 38, elevation: 34, color: "#fff5e8", glow: 0.45 },
      },
    },
    lighting: {
      rig: null,
      lights: {
        key: {
          directional: {
            direction: [-0.65, -0.48, -0.58],
            color: "#fff6ec",
            intensity: 2.55,
            cast_shadows: true,
          },
        },
        fill: {
          directional: {
            direction: [0.82, -0.18, -0.54],
            color: "#b0cbe6",
            intensity: 1.05,
            cast_shadows: false,
          },
        },
        rim: {
          directional: {
            direction: [0.32, -0.26, 0.91],
            color: "#d4e6f8",
            intensity: 1.85,
            cast_shadows: false,
          },
        },
        ambient: {
          ambient: {
            color: "#c0d2e6",
            intensity: 0.44,
          },
        },
      },
      shadows: { softness: 1.4, strength: 0.80 },
    },
    textures: {
      body_albedo: { src: `${ASSET_BASE}/body_albedo.webp`, size: 2048 },
      body_normal: { src: `${ASSET_BASE}/body_normal.webp`, size: 2048 },
      body_ao: { src: `${ASSET_BASE}/body_ao.webp` },
      body_mr: { src: `${ASSET_BASE}/body_mr.webp` },
      fur_fin: { src: `${ASSET_BASE}/fur_fin.webp` },
      goggles_albedo: { src: `${ASSET_BASE}/goggles_albedo.webp` },
      gps_screen: { src: `${ASSET_BASE}/gps_screen.webp` },
    },
    materials,
    nodes,
    timeline: { duration: 4.8, loop: "loop", tracks: {} },
    post: {
      tone_mapping: "aces",
      exposure: pass === "clay" ? 0.92 : 1.02,
      msaa: 4,
      bloom: pass === "lit" ? 0.08 : 0,
      vignette: 0.24,
    },
  });
}

/** Build live patches to switch render pass without reloading the GLB or textures. */
export function patchesForPass(pass: RenderPass, snow: boolean): PatchOp[] {
  const mats = materialsForPass(pass);
  const ops: PatchOp[] = [];
  for (const part of PART_NAMES) {
    ops.push({ op: "add", path: `/materials/${part}`, value: mats[part] });
  }
  ops.push({
    op: "add",
    path: "/materials/studio_floor",
    value: {
      color: pass === "wireframe" ? "#0b1017" : "#121821",
      roughness: 0.95,
      metalness: 0.0,
    },
  });
  ops.push({
    op: "add",
    path: "/environment/background",
    value:
      pass === "wireframe"
        ? { linear_gradient: { from: "#0b1017", to: "#151f2b", angle: 180 } }
        : { linear_gradient: { from: "#111720", to: "#202b38", angle: 180 } },
  });
  ops.push({
    op: "add",
    path: "/environment/fog",
    value: {
      color: pass === "wireframe" ? "#111923" : "#18212d",
      density: 0.11,
    },
  });
  ops.push({
    op: "add",
    path: "/post/bloom",
    value: pass === "lit" ? 0.08 : 0,
  });
  ops.push({
    op: "add",
    path: "/post/exposure",
    value: pass === "clay" ? 0.92 : 1.02,
  });
  ops.push({
    op: "add",
    path: "/nodes/blizzard_snow/visible",
    value: snow && pass === "lit",
  });
  return ops;
}

/** Build live patches to switch the glTF animation clip with smooth crossfade. */
export function patchesForClip(clip: ClipName): PatchOp[] {
  return PART_NAMES.map((part) => ({
    op: "replace",
    path: `/nodes/part_${part}/mesh/geometry/model/animation/clip`,
    value: clip,
  }));
}
