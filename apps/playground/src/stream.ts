/**
 * Turn a finished scene into the patch sequence an agent would stream:
 * a skeleton (canvas, camera, lighting, environment), then materials, nodes
 * (parents first), animation, state machines and exports, one patch each.
 */
import type { JsonValue, PatchOp } from "@motion-sdk/scene";

type Json = Record<string, unknown>;

const SKELETON_KEYS = ["version", "meta", "seed", "canvas", "camera", "lighting", "environment", "post"];
const esc = (s: string) => s.replace(/~/g, "~0").replace(/\//g, "~1");

export function toPatches(scene: Json): { skeleton: Json; patches: PatchOp[] } {
  const skeleton: Json = {};
  for (const k of SKELETON_KEYS) if (k in scene) skeleton[k] = scene[k];
  const patches: PatchOp[] = [];
  const addAll = (key: string) => {
    const map = (scene[key] ?? {}) as Record<string, unknown>;
    for (const [id, value] of Object.entries(map)) {
      patches.push({ op: "add", path: `/${key}/${esc(id)}`, value: value as JsonValue });
    }
  };
  addAll("materials");
  const nodes = (scene.nodes ?? {}) as Record<string, Json>;
  const placed = new Set<string>();
  const visit = (id: string, stack: Set<string>) => {
    if (placed.has(id) || stack.has(id) || !nodes[id]) return;
    stack.add(id);
    const parent = nodes[id].parent as string | undefined;
    if (parent) visit(parent, stack);
    placed.add(id);
    patches.push({ op: "add", path: `/nodes/${esc(id)}`, value: nodes[id] as JsonValue });
  };
  for (const id of Object.keys(nodes)) visit(id, new Set());
  if (scene.timeline) patches.push({ op: "replace", path: "/timeline", value: scene.timeline as JsonValue });
  addAll("clips");
  addAll("state_machines");
  addAll("exports");
  return { skeleton, patches };
}
