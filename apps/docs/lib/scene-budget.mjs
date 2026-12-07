// The renderer binds one texture slot per material x texture map (MAX_SLOTS
// = 64 in crates/motion-sdk-render/src/texture.rs) and holds 128 materials.
// Maps past the limit do not fail: they quietly render white. A demo that
// grows past it is fixed in the scene (share materials; pack small images
// into an atlas and point quads at their cells, as examples/ts/launch.ts
// does), never by raising the engine's caps. This counts what the scene
// declares itself (imported glTF models add materials of their own on top).

export const MAX_SLOTS = 64
export const MAX_MATERIALS = 128

/** Texture-map references under a material (`map`, `normal_map`, layers, ...). */
function mapsIn(value) {
  if (!value || typeof value !== "object") return 0
  if (Array.isArray(value)) return value.reduce((n, v) => n + mapsIn(v), 0)
  if (typeof value.texture === "string") return 1
  return Object.values(value).reduce((n, v) => n + mapsIn(v), 0)
}

/** @param {{ materials?: Record<string, unknown> }} scene */
export function sceneBudget(scene) {
  const materials = Object.values(scene.materials ?? {})
  return { materials: materials.length, slots: materials.reduce((n, m) => n + mapsIn(m), 0) }
}

/** Throws when a scene is past a renderer limit, naming it. */
export function assertSceneBudget(id, scene) {
  const { materials, slots } = sceneBudget(scene)
  if (slots > MAX_SLOTS) throw new Error(`demo "${id}" uses ${slots} texture slots (material x map); the renderer has ${MAX_SLOTS} and draws the rest white. Share materials or pack textures into an atlas.`)
  if (materials > MAX_MATERIALS) throw new Error(`demo "${id}" declares ${materials} materials; the renderer holds ${MAX_MATERIALS}.`)
}
