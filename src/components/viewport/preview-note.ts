import type { SceneDocument, SceneObject } from "../../engine/types";
import { referenceFor } from "./appearance";

export const knurlOff = (object: SceneObject) => {
  const knurl = object.modifiers?.find((m) => m.id === "radial_knurl");
  return !knurl?.enabled || knurl.params.pitch_mm === 0;
};

/** Equality that treats a missing field and `null` alike, as the two engines serialise them differently. */
function same(a: unknown, b: unknown): boolean {
  if (a === b || (a ?? null) === (b ?? null)) return true;
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) < 1e-6;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((k) => same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
}

const visual = (doc: SceneDocument) => ({
  objects: doc.objects.map(({ id, visible, transform, modifiers, light, camera }) => ({
    id,
    visible,
    transform,
    modifiers,
    light,
    camera,
  })),
  materials: doc.materials,
  post: doc.post,
  shading: doc.render.shading,
});

/** Why the viewport differs from a true render, or `null` while it shows the sample image as made. */
export function previewNote(doc: SceneDocument, layered: boolean): string | null {
  const reference = referenceFor(doc);
  if (same(visual(doc), visual(reference))) return null;
  if (!layered) return "Sample image · object edits are not drawn";
  const knurl = (d: SceneDocument) =>
    d.objects.find((o) => o.id === "dimmer_dial")?.modifiers?.find((m) => m.id === "radial_knurl");
  const redrawn = same(knurl(doc)?.params, knurl(reference)?.params);
  return `Approximate preview on sample image${redrawn ? "" : " · knurl spacing not redrawn"}`;
}
