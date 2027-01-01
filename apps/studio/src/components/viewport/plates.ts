// Cut-outs made from the sample render by scripts/viewport_plates.py.

export type Rect = [number, number, number, number];

/** Pixel rectangle in the 1280×720 render, as percentages. */
const rect = (x: number, y: number, w: number, h: number): Rect => [x / 12.8, y / 7.2, w / 12.8, h / 7.2];

export const KNOB = {
  rect: rect(846, 232, 66, 84),
  sprite: "/assets/lamp-knob.png",
  /** The stem and backdrop rebuilt without the knob. */
  plate: "/assets/lamp-knob-plate.png",
  /** The knurled side of the sprite, and one ridge spacing as a percentage of its height. */
  ridges:
    "polygon(25.9% 25.6%, 42.4% 21.4%, 48.9% 24.7%, 43.6% 34.8%, 42.4% 51.2%, 45.1% 66.1%, 49.6% 73.5%, 28.8% 71.7%, 19.7% 64.6%, 17% 49.7%, 18.9% 33.3%)",
  ridgePitch: 4.3,
};

export const BASE = {
  rect: rect(612, 455, 360, 190),
  sprite: "/assets/lamp-base.png",
};
