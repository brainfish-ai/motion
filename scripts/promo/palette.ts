import type {
  ClipRect,
  Easing,
  FontFamily,
  Geometry,
  Keyframe,
  Material,
  SceneObject,
  Shot,
  ShotTransition,
  TextAlign,
  TextAnimation,
  TextDynamic,
  TextStroke,
  Track,
  Vec2,
  Vec3,
} from "../../src/engine/types.ts";

export const FPS = 24;
export const DURATION_SEC = 48;
export const TOTAL_FRAMES = FPS * DURATION_SEC; // 1152 frames
export const ORTHO_HEIGHT = 6.0;
export const VIEW_WIDTH = ORTHO_HEIGHT * (16 / 9); // 10.6667

// Horizontal station spacing keeps whip pans and camera transitions cleanly isolated.
export const STAGE_X = {
  hook: 0,
  drawon: 24,
  galleryPeak: 48,
  galleryLeaf: 72,
  galleryCube: 96,
  galleryWave: 120,
  studioUi: 144,
  wipe: 168,
  metrics: 192,
  zoom: 216,
  grid: 240,
} as const;

export const PALETTE = {
  paper: "#f4f1ea",
  paperBright: "#fbf9f4",
  surface: "#ebe6db",
  surfaceDeep: "#e0d9ca",
  rule: "#d1c9b8",
  ruleStrong: "#b5ab98",
  ink: "#17181c",
  inkSoft: "#2e323b",
  slate: "#5c626e",
  cobalt: "#1d5cff",
  cobaltDeep: "#1039a8",
  cobaltSoft: "#dbe5ff",
  cobaltMuted: "#6c92ff",
  terracotta: "#b8543a",
  sage: "#2d6a53",
} as const;

export const MATERIALS: Material[] = [
  mat("ink", "Ink", PALETTE.ink),
  mat("ink_soft", "Ink Soft", PALETTE.inkSoft),
  mat("slate", "Slate", PALETTE.slate),
  mat("paper", "Paper", PALETTE.paper),
  mat("paper_bright", "Paper Bright", PALETTE.paperBright),
  mat("surface", "Surface", PALETTE.surface),
  mat("surface_deep", "Surface Deep", PALETTE.surfaceDeep),
  mat("rule", "Rule", PALETTE.rule),
  mat("rule_strong", "Rule Strong", PALETTE.ruleStrong),
  mat("cobalt", "Cobalt", PALETTE.cobalt),
  mat("cobalt_deep", "Cobalt Deep", PALETTE.cobaltDeep),
  mat("cobalt_soft", "Cobalt Soft", PALETTE.cobaltSoft),
  mat("cobalt_muted", "Cobalt Muted", PALETTE.cobaltMuted),
  mat("terracotta", "Terracotta", PALETTE.terracotta),
  mat("sage", "Sage", PALETTE.sage),
];

function mat(id: string, name: string, base_color: string): Material {
  return {
    id,
    name,
    kind: "pbr",
    base_color,
    metallic: 0,
    roughness: 1,
    anisotropy: 0,
    unlit: true,
  };
}

export const f = (sec: number): number => Math.round(sec * FPS);

export interface BaseOpts {
  parent?: string | null;
  pos?: Vec2 | Vec3;
  rot?: Vec3;
  scale?: Vec3 | number;
  layer?: number;
  opacity?: number;
  clip?: ClipRect;
  color?: string;
  with?: Record<string, unknown>;
}

function toVec3(p?: Vec2 | Vec3): Vec3 {
  if (!p) return [0, 0, 0];
  return p.length === 2 ? [p[0], p[1], 0] : p;
}

function toScale(s?: Vec3 | number): Vec3 {
  if (s === undefined) return [1, 1, 1];
  return typeof s === "number" ? [s, s, s] : s;
}

export function group(id: string, opts: BaseOpts = {}): SceneObject {
  return {
    id,
    name: id,
    kind: "group",
    parent: opts.parent ?? null,
    visible: true,
    locked: false,
    transform: {
      position: toVec3(opts.pos),
      rotation: opts.rot ?? [0, 0, 0],
      scale: toScale(opts.scale),
    },
    ...(opts.layer !== undefined ? { layer: opts.layer } : {}),
    ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
    ...(opts.clip ? { clip: opts.clip } : {}),
    ...(opts.color ? { color: opts.color } : {}),
  };
}

export function shapeNode(
  id: string,
  geometry: Geometry,
  material: string,
  opts: BaseOpts = {},
): SceneObject {
  return {
    id,
    name: id,
    kind: "mesh",
    parent: opts.parent ?? null,
    visible: true,
    locked: false,
    transform: {
      position: toVec3(opts.pos),
      rotation: opts.rot ?? [0, 0, 0],
      scale: toScale(opts.scale),
    },
    material,
    geometry,
    ...(opts.layer !== undefined ? { layer: opts.layer } : {}),
    ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
    ...(opts.clip ? { clip: opts.clip } : {}),
  };
}

export interface TextOpts extends BaseOpts {
  font?: FontFamily;
  size?: number;
  align?: TextAlign;
  max_width?: number;
  letter_spacing?: number;
  animate_in?: TextAnimation;
  dynamic?: TextDynamic;
  stroke?: TextStroke;
}

export function textNode(
  id: string,
  content: string,
  opts: TextOpts = {},
): SceneObject {
  return {
    id,
    name: id,
    kind: "text",
    parent: opts.parent ?? null,
    visible: true,
    locked: false,
    transform: {
      position: toVec3(opts.pos),
      rotation: opts.rot ?? [0, 0, 0],
      scale: toScale(opts.scale),
    },
    color: opts.color ?? PALETTE.ink,
    layer: opts.layer ?? 12,
    ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
    ...(opts.clip ? { clip: opts.clip } : {}),
    text: {
      content,
      font: opts.font ?? "space_grotesk",
      size: opts.size ?? 0.4,
      align: opts.align ?? "center",
      ...(opts.max_width ? { max_width: opts.max_width } : {}),
      ...(opts.letter_spacing !== undefined ? { letter_spacing: opts.letter_spacing } : {}),
      ...(opts.animate_in ? { animate_in: opts.animate_in } : {}),
      ...(opts.dynamic ? { dynamic: opts.dynamic } : {}),
      ...(opts.stroke ? { stroke: opts.stroke } : {}),
    },
  };
}

export interface SvgOpts extends BaseOpts {
  width?: number;
  anchor?: Vec2;
}

export function svgNode(
  id: string,
  src: string,
  opts: SvgOpts = {},
): SceneObject {
  return {
    id,
    name: id,
    kind: "svg",
    parent: opts.parent ?? null,
    visible: true,
    locked: false,
    transform: {
      position: toVec3(opts.pos),
      rotation: opts.rot ?? [0, 0, 0],
      scale: toScale(opts.scale),
    },
    layer: opts.layer ?? 8,
    ...(opts.opacity !== undefined ? { opacity: opts.opacity } : {}),
    ...(opts.clip ? { clip: opts.clip } : {}),
    ...(opts.color ? { color: opts.color } : {}),
    ...(opts.with ? { with: opts.with } : {}),
    svg: {
      src,
      ...(opts.width !== undefined ? { width: opts.width } : {}),
      ...(opts.anchor ? { anchor: opts.anchor } : {}),
    },
  };
}

export function track(
  id: string,
  object: string,
  property: string,
  keys: Array<[number, number, Easing?]>,
): Track {
  const mapped: Keyframe[] = keys.map(([sec, value, easing]) => ({
    frame: f(sec),
    value,
    ...(easing ? { easing } : {}),
  }));
  return { id, object, property, label: `${object} ${property}`, keys: mapped };
}

export function makeShot(
  name: string,
  duration: number,
  x: number,
  opts: {
    y?: number;
    toX?: number;
    toY?: number;
    orthoHeight?: number;
    toOrthoHeight?: number;
    easing?: string;
    transition?: ShotTransition;
  } = {},
): Shot {
  const y = opts.y ?? 0;
  const h = opts.orthoHeight ?? ORTHO_HEIGHT;
  return {
    name,
    duration,
    camera: {
      position: [x, y, 10],
      target: [x, y, 0],
      projection: "orthographic",
      ortho_height: h,
    },
    to: {
      position: [opts.toX ?? x, opts.toY ?? y, 10],
      target: [opts.toX ?? x, opts.toY ?? y, 0],
      projection: "orthographic",
      ortho_height: opts.toOrthoHeight ?? h,
    },
    ...(opts.easing ? { easing: opts.easing } : {}),
    ...(opts.transition ? { transition: opts.transition } : {}),
  };
}

export interface BeatResult {
  objects: SceneObject[];
  tracks: Track[];
}

export function chromeHeaderFooter(
  prefix: string,
  cx: number,
  eyebrow: string,
  pageTag: string,
  rightMeta = "1280 x 720 · ORTHOGRAPHIC",
): SceneObject[] {
  return [
    shapeNode(`${prefix}_top_rule`, { type: "shape", line: [[-4.75, 0], [4.75, 0]], stroke: 0.012 }, "rule", {
      pos: [cx, 2.42],
      layer: 2,
    }),
    textNode(`${prefix}_eyebrow`, eyebrow, {
      pos: [cx - 4.75, 2.6],
      font: "jetbrains_mono",
      size: 0.125,
      align: "left",
      color: PALETTE.slate,
      letter_spacing: 0.06,
      layer: 12,
    }),
    textNode(`${prefix}_meta`, rightMeta, {
      pos: [cx + 4.75, 2.6],
      font: "jetbrains_mono",
      size: 0.115,
      align: "right",
      color: PALETTE.slate,
      letter_spacing: 0.05,
      layer: 12,
    }),
    shapeNode(`${prefix}_bot_rule`, { type: "shape", line: [[-4.75, 0], [4.75, 0]], stroke: 0.012 }, "rule", {
      pos: [cx, -2.42],
      layer: 2,
    }),
    textNode(`${prefix}_brand_foot`, "MOTION STUDIO", {
      pos: [cx - 4.75, -2.62],
      font: "jetbrains_mono",
      size: 0.115,
      align: "left",
      color: PALETTE.slate,
      letter_spacing: 0.08,
      layer: 12,
    }),
    textNode(`${prefix}_page_tag`, pageTag, {
      pos: [cx + 4.75, -2.62],
      font: "jetbrains_mono",
      size: 0.12,
      align: "right",
      color: PALETTE.cobalt,
      letter_spacing: 0.06,
      layer: 12,
    }),
  ];
}

export function pillNodes(
  id: string,
  cx: number,
  cy: number,
  label: string,
  opts: {
    width?: number;
    height?: number;
    fill?: string;
    border?: string;
    textColor?: string;
    layer?: number;
    fontSize?: number;
  } = {},
): SceneObject[] {
  const w = opts.width ?? Math.max(1.1, label.length * 0.095 + 0.45);
  const h = opts.height ?? 0.36;
  const layer = opts.layer ?? 9;
  const objs: SceneObject[] = [
    shapeNode(
      `${id}_bg`,
      { type: "shape", rect: [w, h], radius: h / 2 },
      opts.fill ?? "paper_bright",
      { pos: [cx, cy], layer },
    ),
  ];
  if (opts.border !== "none") {
    objs.push(
      shapeNode(
        `${id}_bd`,
        { type: "shape", rect: [w, h], radius: h / 2, stroke: 0.016 },
        opts.border ?? "rule_strong",
        { pos: [cx, cy], layer: layer + 1 },
      ),
    );
  }
  objs.push(
    textNode(`${id}_tx`, label, {
      pos: [cx, cy - 0.01],
      font: "jetbrains_mono",
      size: opts.fontSize ?? 0.115,
      align: "center",
      color: opts.textColor ?? PALETTE.ink,
      letter_spacing: 0.03,
      layer: layer + 2,
    }),
  );
  return objs;
}
