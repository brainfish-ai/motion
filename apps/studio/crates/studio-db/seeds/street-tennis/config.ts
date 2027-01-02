// Tunables for Street Tennis. Play-testing edits the values in TUNING, so keep
// each one on its own line as `name: number,`.

export const TUNING = {
  gamesToWin: 3,
  /** Seconds from a button press to the racket meeting the ball. */
  windup: 0.2,
  perfectWindow: 0.045,
  goodWindow: 0.1,
  earlyWindow: 0.34,
  lateWindow: 0.14,
  /** Metres of aim error added by a poor swing. */
  mistimeSpread: 2.4,
  flatSpeed: 36,
  topspinSpeed: 31,
  sliceSpeed: 22,
  topspinRate: 240,
  sliceRate: 170,
  firstServeSpeed: 40,
  secondServeSpeed: 31,
};

export type Difficulty = "rookie" | "club" | "pro";

export interface Skill {
  /** Top running speed in m/s. */
  speed: number;
  /** Seconds before the opponent reads a shot. */
  reaction: number;
  /** Swing timing error, seconds (standard deviation). */
  timing: number;
  /** Aim error in metres (standard deviation). */
  aim: number;
  /** How far toward the lines shots go, 0 to 1. */
  boldness: number;
  /** Fraction of the player's ball pace the opponent uses. */
  pace: number;
}

export const SKILLS: Record<Difficulty, Skill> = {
  rookie: { speed: 3.3, reaction: 0.4, timing: 0.07, aim: 0.9, boldness: 0.4, pace: 0.82 },
  club: { speed: 4.4, reaction: 0.26, timing: 0.042, aim: 0.5, boldness: 0.72, pace: 0.98 },
  pro: { speed: 5.1, reaction: 0.18, timing: 0.022, aim: 0.3, boldness: 0.92, pace: 1.1 },
};

/** The agent playing your side: expert in Agent mode, all three in play-tests. */
export const AGENT_SKILLS: Record<"beginner" | "intermediate" | "expert", Skill> = {
  beginner: { speed: 4.6, reaction: 0.3, timing: 0.056, aim: 0.75, boldness: 0.5, pace: 0.92 },
  intermediate: { speed: 4.9, reaction: 0.25, timing: 0.048, aim: 0.6, boldness: 0.6, pace: 0.95 },
  expert: { speed: 5.4, reaction: 0.16, timing: 0.03, aim: 0.45, boldness: 0.75, pace: 1 },
};

export const PLAYERS = {
  near: { name: "Nova", color: "#2bc4b4" },
  far: { name: "Rook", color: "#ff6b5b" },
};
