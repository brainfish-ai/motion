// Shared measurements and timing. The ink drawings and the stone geometry are both built from
// these, so each cut-out lines up with the sculpture that replaces it.

export const FPS = 30;
export const FRAMES = 720;
export const ACTS = { ink: 0, popUp: 150, stone: 300, crane: 540 } as const;

export const BOOK = { width: 7.8, depth: 5.6, cover: 0.16 } as const;

/** Depth scale for drawings; flattens the renderer's paint-order step to a fraction of a millimetre. */
export const INK_DEPTH = 0.02;

export const INK = "#2d221b";
export const PAPER = "#efe2c4";
export const PAPER_SHADE = "#e3d0ab";
export const SLATE_WASH = "#3e506b";
export const STONE_WASH = "#c9b89c";
export const LEAF_WASH = "#2a4538";
/** A leaf wash already mixed into the paper, for shapes that must not depend on paint order while fading. */
export const LEAF_ON_PAPER = "#4d6151";
export const TERRA_WASH = "#b0603c";
export const AMBER_WASH = "#f5a642";

/** The stone gate: two piers, a semicircular arch and a pair of iron leaves. */
export const GATE = {
  z: 1.75,
  opening: 1.6,
  spring: 1.05,
  pierWidth: 0.42,
  pierHeight: 1.45,
  archWidth: 0.3,
  wallReach: 2.75,
  wallHeight: 0.55,
} as const;

export const FOUNTAIN = { z: 0.0, basin: 0.86, middle: 0.46, top: 0.22, middleY: 0.62, topY: 1.04 } as const;

/** Twin turrets flanking the back hall. */
export const TURRET = { x: 1.75, z: -1.55, radius: 0.4, height: 2.15, roof: 1.35 } as const;

export const HALL = { z: -1.85, width: 2.5, height: 1.45, depth: 0.5 } as const;

/** Slender spires behind the hall. `[x, height, radius]` */
export const SPIRES: [number, number, number][] = [
  [-2.55, 2.35, 0.2],
  [-0.75, 3.05, 0.22],
  [0.55, 2.55, 0.18],
  [2.65, 2.2, 0.2],
];
export const SPIRE_Z = -2.4;

export const MOON = { x: 2.55, y: 3.55, z: -2.9, radius: 0.42 } as const;

export const CYPRESSES: [number, number, number][] = [
  [-2.55, -0.55, 1.0],
  [2.55, -0.55, 1.0],
  [-2.45, 0.85, 0.72],
  [2.45, 0.85, 0.72],
];

/** Hanging lanterns on posts: `[x, z, hook height]`. */
export const POSTS: [number, number, number][] = [
  [-1.6, 0.85, 1.2],
  [1.6, 0.85, 1.2],
  [-1.3, -0.85, 1.05],
  [1.3, -0.85, 1.05],
];

/** Where each drawing lies flat on the spread, and how it stands once popped up. */
export const LAYERS = {
  far: { flatZ: -1.15, standZ: SPIRE_Z, flatScale: 0.42, lift: 0.004, rise: [162, 232], turn: [304, 364] },
  back: { flatZ: -0.2, standZ: TURRET.z, flatScale: 0.6, lift: 0.006, rise: [180, 252], turn: [318, 382] },
  mid: { flatZ: 1.0, standZ: -0.2, flatScale: 0.9, lift: 0.008, rise: [200, 272], turn: [340, 400] },
  front: { flatZ: 2.45, standZ: GATE.z, flatScale: 0.92, lift: 0.01, rise: [222, 292], turn: [366, 428] },
} as const;

export type LayerName = keyof typeof LAYERS;

export const seconds = (frame: number) => Number((frame / FPS).toFixed(3));
