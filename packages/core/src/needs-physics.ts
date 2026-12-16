// Which wasm bundle a scene needs. Pure, so tests run it without a browser.

const PHYSICS_FIELDS = ["body", "shatter", "cloth", "flood", "joint", "soft"];

/**
 * Whether a scene needs the physics wasm: a node (or prefab template node)
 * with a rigid `body`, `shatter`, `cloth`, `flood`, `joint` or `soft` field,
 * or live `post.motion_blur` (same bundle; keeps the lean JS under its cap).
 * Reads only the node maps for physics fields, so a material or node merely
 * named `body` doesn't count. Export/shot `motion_blur` does not count.
 */
export function needsPhysics(json: string): boolean {
  type Nodes = Record<string, Record<string, unknown> | null> | undefined;
  let scene: {
    nodes?: Nodes;
    prefabs?: Record<string, { nodes?: Nodes }>;
    post?: { motion_blur?: unknown };
  };
  try {
    scene = JSON.parse(json);
  } catch {
    return false;
  }
  if (scene.post?.motion_blur != null) return true;
  const maps = [scene?.nodes, ...Object.values(scene?.prefabs ?? {}).map((p) => p?.nodes)];
  return maps.some((nodes) => Object.values(nodes ?? {}).some((n) => PHYSICS_FIELDS.some((f) => n?.[f] != null)));
}
