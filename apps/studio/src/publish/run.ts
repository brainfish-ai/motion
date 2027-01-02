// Runs the checks one after another, reporting each as it lands.

import type { PlayTestResult } from "@motion-sdk/game";
import type { AssetStep, SceneDocument } from "../engine/types";
import type { GameInfo } from "../play/protocol";
import { gameProject } from "../play/runtime";
import { compileScene, emptyLibrary } from "../viewport3d/compile";
import type { PlayerManifest } from "./budget";
import { buildProject, type ProjectBuild } from "./build";
import { licenceCheck, running, secretCheck, sizeCheck, speedCheck, winCheck, type CheckId, type CheckResult } from "./checks";
import { sceneCost, type ShippedScene } from "./estimate";
import { loadManifest } from "./player";
import { freshPlayTest, probeGame, runPlayTest } from "./probe";

export interface Review {
  checks: Record<CheckId, CheckResult>;
  manifest: PlayerManifest | null;
  build: ProjectBuild | null;
  info: GameInfo | null;
  playTest: PlayTestResult | null;
}

export const emptyReview = (): Review => ({
  checks: {
    secrets: running("secrets", "Reading the scripts and the scene"),
    licences: running("licences", "Listing assets"),
    size: running("size", "Measuring the build"),
    speed: running("speed", "Waiting to time the game"),
    winnable: running("winnable", "Waiting to play-test"),
  },
  manifest: null,
  build: null,
  info: null,
  playTest: null,
});

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const failed = (id: CheckId, detail: string): CheckResult => ({ id, status: "fail", detail, evidence: [] });

export async function reviewGame(doc: SceneDocument, steps: readonly AssetStep[], signal: AbortSignal, onChange: (review: Review) => void): Promise<void> {
  const review = emptyReview();
  const report = (next: Partial<Omit<Review, "checks">>, ...checks: CheckResult[]) => {
    if (signal.aborted) return;
    Object.assign(review, next);
    for (const check of checks) review.checks = { ...review.checks, [check.id]: check };
    onChange({ ...review });
  };

  report({}, secretCheck(doc));
  try {
    const manifest = await loadManifest();
    report({ manifest }, licenceCheck(doc, steps, manifest.notices));
    try {
      const build = await buildProject(doc, manifest);
      report({ build }, build.problems.length ? failed("size", build.problems.join(" ")) : sizeCheck(build.budget));
    } catch (error) {
      report({}, failed("size", `The build failed: ${message(error)}`));
    }
  } catch (error) {
    report({}, licenceCheck(doc, steps, null), failed("size", message(error)));
  }
  if (signal.aborted) return;

  try {
    report({}, running("speed", "Timing the game"));
    const probe = await probeGame(gameProject(doc), signal);
    // Without a player there is no build, but the scene still compiles.
    const scene = review.build
      ? (JSON.parse(review.build.files["scene.json"]) as ShippedScene)
      : (compileScene(doc, { aspect: 16 / 9, outputAspect: 16 / 9, library: emptyLibrary() }) as unknown as ShippedScene);
    report({ info: probe.info }, speedCheck(probe.simMs, sceneCost(scene)));
  } catch (error) {
    const detail = `The game could not start: ${message(error)}`;
    report({}, failed("speed", detail), failed("winnable", "Not play-tested because the game does not start."));
    return;
  }
  if (signal.aborted) return;

  try {
    let playTest = freshPlayTest(doc);
    if (!playTest) {
      playTest = await runPlayTest(doc, signal, (label, done, total) =>
        report({}, running("winnable", total ? `${label}: run ${done} of ${total}` : label)),
      );
    }
    report({ playTest }, winCheck(playTest));
  } catch (error) {
    report({}, failed("winnable", `The play-test failed: ${message(error)}`));
  }
}
