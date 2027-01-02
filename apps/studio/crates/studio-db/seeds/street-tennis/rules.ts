// Tennis scoring: points, games, the match, service order and service court.

import { otherSide, type Side } from "./court";

export interface Score {
  points: Record<Side, number>;
  games: Record<Side, number>;
  server: Side;
  /** 1 or 2. */
  serveNumber: number;
  winner: Side | null;
}

export const newScore = (server: Side = "near"): Score => ({
  points: { near: 0, far: 0 },
  games: { near: 0, far: 0 },
  server,
  serveNumber: 1,
  winner: null,
});

/** The first point of a game is served to the deuce court, then they alternate. */
export const deuceCourt = (score: Score): boolean => (score.points.near + score.points.far) % 2 === 0;

export function pointLabel(score: Score, side: Side): string {
  const mine = score.points[side];
  const theirs = score.points[otherSide(side)];
  if (mine >= 3 && theirs >= 3) return mine > theirs ? "AD" : "40";
  return ["0", "15", "30", "40"][Math.min(3, mine)]!;
}

export interface PointResult {
  game: boolean;
  match: boolean;
}

export function awardPoint(score: Score, winner: Side, gamesToWin: number): PointResult {
  score.serveNumber = 1;
  score.points[winner]++;
  const mine = score.points[winner];
  const theirs = score.points[otherSide(winner)];
  if (mine < 4 || mine - theirs < 2) return { game: false, match: false };
  score.points = { near: 0, far: 0 };
  score.games[winner]++;
  score.server = otherSide(score.server);
  if (score.games[winner] >= gamesToWin) {
    score.winner = winner;
    return { game: true, match: true };
  }
  return { game: true, match: false };
}
