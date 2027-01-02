// Tunables for Domino Puzzler. Play-testing edits these values, so keep each
// one on its own line as `name: number,`.

export const CONFIG = {
  /** Playback speed of the physics: below 1 the chain is easier to watch. */
  pace: 0.85,
  /** The finger push on the red starter, in newton seconds. */
  push: 0.3,
  /** A piece set down this close to the chalk line snaps onto it, in metres. */
  magnet: 0.14,
  /** Furthest gap, in metres, a falling domino reliably bridges. */
  reach: 0.82,
  /** Degrees per press of the turn buttons. */
  turnStep: 15,
  /** Seconds the chain may stall before the run is called. */
  patience: 1.1,
};

export interface AgentHands {
  /** Aim error in metres (standard deviation). */
  aim: number;
  /** Chance of setting a piece one turn step off the line. */
  twist: number;
  /** Chance of overlooking a gap on the first try. */
  miss: number;
  attempts: number;
}

/** The agent playing your side: expert in Agent mode, all three in play-tests. */
export const HANDS: Record<"beginner" | "intermediate" | "expert", AgentHands> = {
  beginner: { aim: 0.2, twist: 0.4, miss: 0.12, attempts: 2 },
  intermediate: { aim: 0.11, twist: 0.2, miss: 0.03, attempts: 2 },
  expert: { aim: 0.015, twist: 0, miss: 0, attempts: 3 },
};
