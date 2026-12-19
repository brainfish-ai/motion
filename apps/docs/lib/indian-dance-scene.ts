import { defineScene, type Material, type Node, type Scene, type Vec3 } from "@motion-sdk/scene";

export type DanceStyle = "bharatanatyam" | "kalaripayattu";
/** `human`: the dressed dancer in a lit temple / kalari. `studio`: the neutral set the ControlNet passes read. */
export type DancePanel = "human" | "studio";
export type ControlNetView = "off" | "clay" | "depth" | "normal" | "pose";

/**
 * Relative to the page root in the browser (the triptych player passes
 * `textureBase: "/"`; the playground serves `/showcase/` from its public
 * folder) and to the scene file in native renders.
 */
export const ASSET_BASE = "showcase/indian-dance";

const DURATION = 8.0;

interface Shot { name: string; position: Vec3; target: Vec3; to: Vec3; toTarget: Vec3; fov: number; duration: number }

// Framed for a 16:27 portrait panel (a third of 1920x1080): full body,
// arms and kicks in frame. Shots run back to back over the 8.0 s clip.
const SHOTS: Record<DanceStyle, Shot[]> = {
  bharatanatyam: [
    { name: "namaskaram_three_quarter", position: [2.2, 1.2, 6.0], target: [0, 0.88, 0], to: [1.2, 1.15, 6.2], toTarget: [0, 0.88, 0], fov: 33, duration: 2.5 },
    { name: "adavu_front", position: [0.4, 1.0, 6.2], target: [0, 0.88, 0], to: [-0.4, 0.98, 6.1], toTarget: [0, 0.88, 0], fov: 33, duration: 3.0 },
    { name: "teermanam_low_hero", position: [-1.85, 0.65, 5.9], target: [0, 0.9, 0], to: [-0.9, 0.7, 6.1], toTarget: [0, 0.9, 0], fov: 34, duration: 2.5 },
  ],
  kalaripayattu: [
    { name: "vanakkam_three_quarter", position: [2.1, 1.15, 6.4], target: [-0.08, 0.85, 0], to: [1.2, 1.1, 6.6], toTarget: [-0.15, 0.85, 0], fov: 34, duration: 2.5 },
    { name: "meippayattu_front", position: [0.35, 0.95, 6.8], target: [-0.15, 0.84, 0], to: [-0.45, 0.95, 6.7], toTarget: [0.05, 0.86, 0], fov: 34, duration: 3.0 },
    { name: "kick_low_hero", position: [-2.0, 0.65, 6.5], target: [0.05, 0.88, 0], to: [-1.1, 0.68, 6.6], toTarget: [0.12, 0.86, 0], fov: 34, duration: 2.5 },
  ],
};

const DANCER_FILE: Record<DanceStyle, string> = {
  bharatanatyam: "bharatanatyam-dancer.glb",
  kalaripayattu: "kalaripayattu-dancer.glb",
};

const box = (size: Vec3, position: Vec3, material: string, extra: Partial<Node["mesh"]> = {}, rotation?: Vec3): Node => ({
  transform: { position, ...(rotation ? { rotation } : {}) },
  mesh: { geometry: { box: { size } }, material, ...extra },
});
const cylinder = (radius: number, height: number, position: Vec3, material: string, segments = 24): Node => ({
  transform: { position },
  mesh: { geometry: { cylinder: { radius, height, segments } }, material },
});

/** A brass kuthuvilakku oil lamp standing on the floor at `x, z`, with its flame and warm point light. */
function lamp(id: string, x: number, z: number, height: number, lights: Record<string, unknown>): Record<string, Node> {
  lights[`${id}_glow`] = { point: { position: [x, height + 0.09, z], color: "#ffa448", intensity: 2.4, range: 3.6 } };
  return {
    [`${id}_base`]: cylinder(0.13, 0.05, [x, 0.025, z], "brass", 32),
    [`${id}_stem`]: cylinder(0.018, height, [x, height / 2, z], "brass", 12),
    [`${id}_dish`]: cylinder(0.1, 0.03, [x, height, z], "brass", 32),
    [`${id}_flame`]: {
      transform: { position: [x, height + 0.06, z], scale: [0.022, 0.05, 0.022] },
      mesh: { geometry: { sphere: { radius: 1, segments: 12 } }, material: "flame", cast_shadows: false },
    },
  };
}

function humanSet(style: DanceStyle): Pick<Scene, "environment" | "lighting" | "materials" | "nodes"> {
  const lights: Record<string, unknown> = {};
  if (style === "bharatanatyam") {
    // Chola temple mandapa: polished warm granite, sandstone pillars and
    // brass lamps, lit low and golden from the side.
    const nodes: Record<string, Node> = {
      floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [30, 30] } }, material: "granite", cast_shadows: false } },
      back_wall: box([30, 12, 0.3], [0, 6, -4.2], "sandstone", { cast_shadows: false }),
      plinth: box([30, 0.18, 0.6], [0, 0.09, -3.9], "granite_dark", { cast_shadows: false }),
      ...Object.fromEntries([-2.6, -1.3, 1.3, 2.6].flatMap((x, i) => [
        [`pillar_${i}`, box([0.42, 4.2, 0.42], [x, 2.1, -3.2], "sandstone")],
        [`pillar_${i}_cap`, box([0.62, 0.22, 0.62], [x, 4.3, -3.2], "sandstone_carved")],
        [`pillar_${i}_foot`, box([0.6, 0.3, 0.6], [x, 0.15, -3.2], "sandstone_carved")],
      ])),
      ...lamp("lamp_l", -0.95, -0.9, 0.95, lights),
      ...lamp("lamp_r", 0.95, -0.9, 0.95, lights),
    };
    return {
      environment: { background: { linear_gradient: { from: "#1a0b06", to: "#3e1f10" } }, fog: { density: 0.045, color: "#24120a" } },
      lighting: {
        rig: null,
        shadows: { softness: 1.6, strength: 0.75 },
        lights: {
          key: { directional: { direction: [-0.55, -0.7, -0.45], intensity: 2.3, color: "#ffd2a2", cast_shadows: true } },
          rim: { directional: { direction: [0.5, -0.3, 0.8], intensity: 1.7, color: "#ffbe78" } },
          fill: { directional: { direction: [0.7, -0.2, -0.6], intensity: 0.5, color: "#d9c2ae" } },
          ambient: { ambient: { intensity: 0.32, color: "#e8cdb2" } },
          ...lights,
        },
      },
      materials: {
        granite: { color: "#2e2019", roughness: 0.34 },
        granite_dark: { color: "#1e1510", roughness: 0.45 },
        sandstone: { color: "#6e5038", roughness: 0.9 },
        sandstone_carved: { color: "#5c412c", roughness: 0.92 },
        brass: { color: "#d59a3a", metalness: 1, roughness: 0.28 },
        flame: { color: "#ffcf70", emissive: "#ff9d2e", emissive_intensity: 6, unlit: true },
      } satisfies Record<string, Material>,
      nodes,
    };
  }
  // Kuzhi kalari: a sunken red-earth pit with laterite walls and the seven-tier
  // puttara shrine in the south-west corner, lit by its lamp and a low warm sun.
  const nodes: Record<string, Node> = {
    floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [30, 30] } }, material: "red_earth", cast_shadows: false } },
    back_wall: box([30, 12, 0.3], [0, 6, -4.2], "laterite", { cast_shadows: false }),
    left_wall: box([0.3, 12, 30], [-4.6, 6, 0], "laterite", { cast_shadows: false }),
    right_wall: box([0.3, 12, 30], [4.6, 6, 0], "laterite", { cast_shadows: false }),
    pit_edge: box([30, 0.35, 0.5], [0, 1.6, -4.0], "laterite_dark", { cast_shadows: false }),
    ...Object.fromEntries(Array.from({ length: 7 }, (_, i) => {
      const w = 0.9 - i * 0.11;
      return [`puttara_${i}`, box([w, 0.12, w], [-1.55, 0.06 + i * 0.12, -2.7], i % 2 ? "laterite_dark" : "laterite")];
    })),
    ...lamp("puttara_lamp", -1.55, -2.7, 0.84 + 0.35, lights),
    ...lamp("lamp_r", 1.2, -1.4, 0.9, lights),
  };
  return {
    environment: { background: { linear_gradient: { from: "#120705", to: "#33160b" } }, fog: { density: 0.05, color: "#220e07" } },
    lighting: {
      rig: null,
      shadows: { softness: 1.4, strength: 0.8 },
      lights: {
        key: { directional: { direction: [-0.6, -0.55, -0.5], intensity: 2.2, color: "#ffc996", cast_shadows: true } },
        rim: { directional: { direction: [0.55, -0.35, 0.75], intensity: 1.6, color: "#ffa766" } },
        fill: { directional: { direction: [0.7, -0.25, -0.6], intensity: 0.45, color: "#cdb7a6" } },
        ambient: { ambient: { intensity: 0.3, color: "#e0c0a6" } },
        ...lights,
      },
    },
    materials: {
      red_earth: { color: "#56281a", roughness: 0.96 },
      laterite: { color: "#46231a", roughness: 0.93 },
      laterite_dark: { color: "#2e150e", roughness: 0.94 },
      brass: { color: "#d59a3a", metalness: 1, roughness: 0.28 },
      flame: { color: "#ffcf70", emissive: "#ff9d2e", emissive_intensity: 6, unlit: true },
    } satisfies Record<string, Material>,
    nodes,
  };
}

// The neutral three-flat studio of the ControlNet storyboard demos.
function studioSet(): Pick<Scene, "environment" | "lighting" | "materials" | "nodes"> {
  return {
    environment: { background: { linear_gradient: { from: "#16171a", to: "#2a2c30" } }, reflections: "studio", fog: { density: 0.02, color: "#303338" } },
    lighting: {
      rig: null,
      shadows: { softness: 1.8, strength: 0.8 },
      lights: {
        key: { directional: { direction: [-0.45, -0.82, -0.35], intensity: 3.0, color: "#fff4ea", cast_shadows: true } },
        fill: { directional: { direction: [0.75, -0.25, -0.6], intensity: 0.8, color: "#dbe4f0" } },
        rim: { directional: { direction: [0.45, -0.35, 0.82], intensity: 1.6, color: "#eef3fa" } },
        ambient: { ambient: { intensity: 0.5, color: "#e6ebf2" } },
      },
    },
    materials: {
      stage_floor: { color: "#55585d", roughness: 0.92 },
      clay_dancer: { color: "#c4bdb3", roughness: 0.6 },
      studio_flat: { color: "#5e6167", roughness: 0.95, unlit: true },
    } satisfies Record<string, Material>,
    nodes: {
      floor: { transform: { rotation: [-90, 0, 0] }, mesh: { geometry: { plane: { size: [40, 40] } }, material: "stage_floor", cast_shadows: false } },
      back_flat: box([40, 30, 0.2], [0, 15, -8], "studio_flat", { cast_shadows: false }),
      side_flat: box([40, 30, 0.2], [8, 15, 0], "studio_flat", { cast_shadows: false }, [0, -90, 0]),
      left_flat: box([40, 30, 0.2], [-8, 15, 0], "studio_flat", { cast_shadows: false }, [0, 90, 0]),
    },
  };
}

export interface DanceSceneOptions {
  /** Folder holding the dressed GLBs and BVH clips (default {@link ASSET_BASE}). */
  assetBase?: string;
  /** Output size (default 1280x720; the native triptych renders 640x1080 panels). */
  canvas?: { width: number; height: number };
}

/**
 * One panel of the Bharatanatyam / Kalaripayattu triptych. Every panel
 * plays the same BVH clip with the same shots and timeline, so panels that
 * render the same time `t` show the same pose from the same camera.
 */
export function buildIndianDanceScene(style: DanceStyle, panel: DancePanel, options: DanceSceneOptions = {}): Scene {
  const base = options.assetBase ?? ASSET_BASE;
  const set = panel === "human" ? humanSet(style) : studioSet();
  const shots = SHOTS[style];
  const title = style === "bharatanatyam" ? "Bharatanatyam" : "Kalaripayattu";
  return defineScene({
    version: "0.1",
    meta: {
      title: `${title} (${panel === "human" ? "human dancer" : "ControlNet studio"})`,
      description: panel === "human"
        ? style === "bharatanatyam"
          ? "A dancer in a crimson-and-gold Kanjeevaram costume (zari borders, oddiyanam belt, salangai anklets, alta-painted hands and feet) performs the pose-locked 19-bone Bharatanatyam BVH clip extracted from human dance video in a lamp-lit Chola temple mandapa."
          : "A practitioner in a white-and-ochre kachai, skin oiled for practice, performs the pose-locked 19-bone Kalaripayattu BVH clip extracted from human dance video in a red-earth kuzhi kalari beside the seven-tier puttara."
        : `The same ${title} BVH clip and camera on the neutral studio stage, for the ControlNet clay, depth, normal and OpenPose passes.`,
    },
    seed: 11,
    canvas: { width: options.canvas?.width ?? 1280, height: options.canvas?.height ?? 720, fps: 24 },
    camera: { position: shots[0].position, target: shots[0].target, fov: shots[0].fov, near: 0.1, far: 60 },
    shots: shots.map((s) => ({
      name: s.name,
      duration: s.duration,
      easing: "ease_in_out_sine",
      camera: { position: s.position, target: s.target, fov: s.fov },
      to: { position: s.to, target: s.toTarget, fov: s.fov },
    })),
    environment: set.environment,
    lighting: set.lighting,
    materials: set.materials,
    timeline: { duration: DURATION, loop: "loop" },
    nodes: {
      ...set.nodes,
      dancer: {
        mesh: {
          geometry: {
            model: {
              src: `${base}/${DANCER_FILE[style]}`,
              animation: { clip: `bvh:${base}/${style}.bvh`, plant_feet: true },
            },
          },
          // The studio panels light the same mesh as uniform clay; the human
          // panel keeps the GLB's own costume materials.
          ...(panel === "studio" ? { material: "clay_dancer" } : {}),
        },
      },
    },
  } as Scene);
}

/** A triptych panel: which scene it plays and which ControlNet view presents it. */
export interface TriptychPanel {
  id: "human" | "bot" | "line";
  label: string;
  scene: DancePanel;
  view: ControlNetView;
  /** Views the panel can switch between (first is the default). */
  views?: { view: ControlNetView; label: string }[];
}

export interface TriptychConfig {
  panels: TriptychPanel[];
  /** The scene the `human` panel plays. */
  human: Scene;
  /** The studio scene the `bot` and `line` panels play. */
  studio: Scene;
  /**
   * Photorealistic human clip (site-root URL) shown in the left panel by
   * default, frame-locked to the shared triptych clock. The dressed 3D
   * figure stays available behind a toggle.
   */
  humanVideo?: string;
}

/**
 * The three panels and their scenes. Each panel is a third of a 16:9 frame,
 * so the scenes default to a 640x1080 canvas: the engine keeps a scene's
 * framing for its canvas aspect, and a 16:9 scene in a portrait panel would
 * shrink the dancer to a third.
 */
export function triptychFor(style: DanceStyle, options: DanceSceneOptions = {}): TriptychConfig {
  const panel = { ...options, canvas: options.canvas ?? { width: 640, height: 1080 } };
  const base = options.assetBase ?? ASSET_BASE;
  return {
    panels: [
      { id: "human", label: style === "bharatanatyam" ? "Human · Bharatanatyam" : "Human · Kalaripayattu", scene: "human", view: "off" },
      {
        id: "bot", label: "Mannequin", scene: "studio", view: "clay",
        views: [
          { view: "clay", label: "Clay" },
          { view: "depth", label: "Depth" },
          { view: "normal", label: "Normal" },
          { view: "off", label: "PBR" },
        ],
      },
      { id: "line", label: "OpenPose · COCO-18", scene: "studio", view: "pose" },
    ],
    human: buildIndianDanceScene(style, "human", panel),
    studio: buildIndianDanceScene(style, "studio", panel),
    // Absolute site path so the live stage fetches the showcase MP4; native
    // renders ignore this field and keep drawing the dressed GLB.
    humanVideo: `/${base}/${style}-human.mp4`,
  };
}
