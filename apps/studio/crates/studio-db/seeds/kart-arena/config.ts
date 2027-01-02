// Tunables for Kart Arena. Play-testing edits the values in CONFIG, so keep
// each one on its own line as `name: number,`. A kart's own controller
// component overrides its top speed, acceleration, grip and handling.

export const CONFIG = {
  laps: 3,
  topSpeed: 17,
  acceleration: 11,
  grip: 8,
  handling: 2.5,
  brakePower: 24,
  reverseSpeed: 6,
  driftGrip: 2.6,
  driftTurn: 1.2,
  driftCharge: 0.6,
  superCharge: 1.35,
  driftBoostTime: 0.7,
  superBoostTime: 1.3,
  padBoostTime: 1,
  startBoostTime: 0.9,
  boostPower: 1.38,
  grassSpeed: 0.55,
  slipstream: 1.07,
  bumpBounce: 0.55,
  rookiePace: 0.77,
  racerPace: 0.915,
  championPace: 0.975,
  rubberBand: 0.06,
};

export type Difficulty = "rookie" | "racer" | "champion";

export const PACE: Record<Difficulty, () => number> = {
  rookie: () => CONFIG.rookiePace,
  racer: () => CONFIG.racerPace,
  champion: () => CONFIG.championPace,
};

/** How a driver picks its way round: rivals and the agent share this shape. */
export interface DriverStyle {
  /** How far toward the inside of a corner, 0 to 1. */
  line: number;
  /** Corner speed bravery; 1 takes exactly what the steering can hold. */
  corner: number;
  /** Seconds of road it looks ahead. */
  look: number;
  /** Steering wander in rad/s. */
  wander: number;
  /** Seconds between decisions. */
  reaction: number;
  /** Curvature (1/m) that makes it drift; 0 never drifts. */
  drift: number;
  /** How eagerly it steers for boost pads, 0 to 1. */
  pads: number;
  throttle: number;
  /** Leans on a kart alongside. */
  lean: number;
  /** Moves across a kart closing from behind. */
  block: number;
  /** Seconds before GO it touches the gas; inside 0.45 earns a start boost. */
  launch: number;
}

export interface Rival {
  id: string;
  name: string;
  color: string;
  trait: string;
  style: DriverStyle;
}

export const PLAYER = { id: "kart_you", name: "You", color: "#19c6d6" };

export const RIVALS: Rival[] = [
  {
    id: "kart_pepper",
    name: "Pepper",
    color: "#ff5747",
    trait: "leans on you",
    style: { line: 0.65, corner: 1.12, look: 0.42, wander: 0.22, reaction: 0.08, drift: 0.075, pads: 0.5, throttle: 1, lean: 0.75, block: 0, launch: 0.3 },
  },
  {
    id: "kart_pixel",
    name: "Pixel",
    color: "#9a6bff",
    trait: "perfect lines",
    style: { line: 0.8, corner: 0.98, look: 0.48, wander: 0.05, reaction: 0.06, drift: 0.06, pads: 0.7, throttle: 1, lean: 0, block: 0, launch: 0.2 },
  },
  {
    id: "kart_bramble",
    name: "Bramble",
    color: "#63c845",
    trait: "heavy blocker",
    style: { line: 0.4, corner: 0.98, look: 0.45, wander: 0.1, reaction: 0.1, drift: 0, pads: 1, throttle: 1, lean: 0.25, block: 0.8, launch: 0.9 },
  },
];

/** The agent driving your kart, at the three play-test skill levels. */
export const AGENT_STYLES: Record<"beginner" | "intermediate" | "expert", DriverStyle> = {
  beginner: { line: 0.3, corner: 0.86, look: 0.34, wander: 0.75, reaction: 0.22, drift: 0, pads: 0.2, throttle: 0.9, lean: 0, block: 0, launch: 1.4 },
  intermediate: { line: 0.6, corner: 1, look: 0.44, wander: 0.3, reaction: 0.12, drift: 0.09, pads: 0.6, throttle: 1, lean: 0, block: 0, launch: 0.7 },
  expert: { line: 0.88, corner: 1.1, look: 0.46, wander: 0.04, reaction: 0.034, drift: 0.075, pads: 0.8, throttle: 1, lean: 0, block: 0, launch: 0.25 },
};
