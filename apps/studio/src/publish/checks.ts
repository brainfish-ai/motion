// Each check ends as pass, warn or fail with its evidence. A fail blocks export.

import type { PlayTestResult } from "@motion-sdk/game";
import type { AssetStep, SceneDocument } from "../engine/types";
import { kb, type Budget, type PlayerManifest } from "./budget";
import { estimateFrame, PHONE, type SceneCost } from "./estimate";
import { assetLine, assetsOf, type Origin } from "./licences";
import { findSecrets } from "./secrets";

export type CheckId = "secrets" | "licences" | "size" | "speed" | "winnable";
export type CheckStatus = "running" | "pass" | "warn" | "fail";

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  detail: string;
  evidence: string[];
}

export const CHECK_TITLES: Record<CheckId, string> = {
  secrets: "No secrets in the build",
  licences: "Asset licences",
  size: "Bundle size",
  speed: "Phone frame rate (estimate)",
  winnable: "The game can be won",
};

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const running = (id: CheckId, detail: string): CheckResult => ({ id, status: "running", detail, evidence: [] });

export function secretCheck(doc: SceneDocument): CheckResult {
  const found = findSecrets(doc);
  if (!found.length) {
    return { id: "secrets", status: "pass", detail: `Nothing found in ${plural(doc.scripts.length, "script")} or the scene.`, evidence: [] };
  }
  return {
    id: "secrets",
    status: "fail",
    detail: `${plural(found.length, "likely secret")} found. Anyone who plays could read ${found.length === 1 ? "it" : "them"}.`,
    evidence: found.map((f) => `${f.kind} at ${f.where} (${f.excerpt})`),
  };
}

export function licenceCheck(doc: SceneDocument, steps: readonly AssetStep[], notices: PlayerManifest["notices"] | null): CheckResult {
  const assets = assetsOf(doc, steps);
  const has = (...origins: Origin[]) => assets.filter((a) => origins.includes(a.origin));
  const shapes = doc.objects.filter((o) => o.geometry).length;
  const remote = has("remote");
  const unclear = has("unknown", "generated");
  const runtime = notices?.complete
    ? `Notices for the runtime and its ${plural(notices.packages, "library", "libraries")} are in the build.`
    : "The runtime's library notices are incomplete; rebuild the player with the Rust toolchain installed.";
  const evidence = [
    `${plural(shapes, "shape")} built from code, no imported models.`,
    ...[...remote, ...unclear, ...has("bundled", "authored", "procedural")].slice(0, 12).map(assetLine),
    ...(assets.length > 12 ? [`${assets.length - 12} more assets`] : []),
    runtime,
  ];
  if (remote.length) {
    return { id: "licences", status: "fail", detail: `${plural(remote.length, "asset loads", "assets load")} from another server. Builds must be self-contained.`, evidence };
  }
  if (unclear.length) return { id: "licences", status: "warn", detail: `Check the licence of ${plural(unclear.length, "asset")}.`, evidence };
  if (!notices?.complete) return { id: "licences", status: "warn", detail: "Runtime notices are incomplete.", evidence };
  const detail = assets.length ? `All ${plural(assets.length, "asset")} accounted for.` : "Everything is built from code.";
  return { id: "licences", status: "pass", detail, evidence };
}

export function sizeCheck(budget: Budget): CheckResult {
  const evidence = budget.parts.map((p) => `${p.label}: ${kb(p.bytes)}`);
  if (budget.over) {
    return { id: "size", status: "warn", detail: `${kb(budget.total)}, ${kb(budget.over)} over the ${kb(budget.limit)} budget.`, evidence };
  }
  return { id: "size", status: "pass", detail: `${kb(budget.total)} of the ${kb(budget.limit)} budget.`, evidence };
}

/** Below this the estimate warns: a few frames short of 60 is still smooth. */
export const SMOOTH_FPS = 50;

export function speedCheck(simMs: number, cost: SceneCost): CheckResult {
  const { frameMs, fps } = estimateFrame(simMs, cost);
  return {
    id: "speed",
    status: fps >= SMOOTH_FPS ? "pass" : "warn",
    detail: `About ${fps} frames a second on a mid-range phone. An estimate, not a measurement.`,
    evidence: [
      `Simulation: ${simMs.toFixed(2)} ms a frame here, assumed ${PHONE.slowdown} times slower on a phone`,
      `Scene: ${plural(cost.draws, "draw")}, ${cost.triangles.toLocaleString("en-US")} triangles as the player builds them, off-screen ones included`,
      `Estimated frame: ${frameMs.toFixed(1)} ms`,
    ],
  };
}

export function winCheck(result: PlayTestResult): CheckResult {
  const report = result.before;
  const evidence = report.skills.map(
    (s) => `${s.skill[0]!.toUpperCase()}${s.skill.slice(1)}: won ${s.wins} of ${plural(s.runs, "run")} (${Math.round(s.winRate * 100)}%)`,
  );
  if (!report.winnable) {
    return { id: "winnable", status: "fail", detail: `No run was won in ${plural(report.runs, "play-test run")}.`, evidence };
  }
  const missed = report.goals.filter((g) => !g.ok);
  if (missed.length) {
    return {
      id: "winnable",
      status: "warn",
      detail: "It can be won, but the balance misses the game's own goals.",
      evidence: [...evidence, ...missed.map((g) => g.goal.label)],
    };
  }
  return { id: "winnable", status: "pass", detail: `Won in play-testing (${plural(report.runs, "run")}).`, evidence };
}

/** Why export is not allowed yet; `null` when it is. */
export function blockedReason(checks: readonly CheckResult[]): string | null {
  const failed = checks.filter((c) => c.status === "fail");
  if (failed.length) return `Fix this before exporting: ${failed.map((c) => c.detail).join(" ")}`;
  if (checks.some((c) => c.status === "running")) return "Checks are still running.";
  return null;
}
