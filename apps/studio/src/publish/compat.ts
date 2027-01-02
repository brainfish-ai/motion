import { needsAuthoring, needsOutdoor, needsPhysics, needsPrint } from "@motion-sdk/core";
import type { SceneDocument } from "../engine/types";

/** Why the scene would not draw on the player's lean renderer; empty when it will. */
export function rendererProblems(doc: Pick<SceneDocument, "objects">, scene: string): string[] {
  const problems = (
    [
      [needsAuthoring, "models, prefabs or vector graphics"],
      [needsOutdoor, "outdoor effects"],
      [needsPhysics, "baked physics or motion blur"],
      [needsPrint, "print effects or ambient occlusion"],
    ] as const
  )
    .filter(([needs]) => needs(scene))
    .map(([, what]) => `The scene uses ${what}, which needs a larger renderer than the web player has.`);
  const text = doc.objects.find((o) => o.text);
  if (text) problems.push(`"${text.name}" is 3D text, which needs font files the web player does not carry. Use the game's HUD instead.`);
  return problems;
}
