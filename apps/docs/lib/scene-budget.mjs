// The renderer binds one texture slot per material x texture map (MAX_SLOTS
// = 64 in crates/motion-sdk-render/src/texture.rs) and holds 128 materials.
// Maps past the limit do not fail: they quietly render white. A demo that
// grows past it is fixed in the scene (share materials; pack small images
// into an atlas and point quads at their cells, as examples/ts/launch.ts
// does), never by raising the engine's caps. This counts what the scene
// declares itself (imported glTF models add materials of their own on top).
//
// Density & instancing budget: scenes needing dense crowds (e.g. cyclists,
// market stalls, rain, stones) should use GPU instancing (`mesh.instances`
// with per-instance `color` and transforms) rather than hundreds of unique
// nodes/materials. `MAX_DRAW_NODES` keeps per-frame CPU draw-submission fast
// while `MAX_INSTANCES` gives plenty of headroom for instanced crowds.

export const MAX_SLOTS = 64
export const MAX_MATERIALS = 128
export const MAX_DRAW_NODES = 1200
export const MAX_INSTANCES = 150000

/** Texture-map references under a material (`map`, `normal_map`, layers, ...). */
function mapsIn(value) {
  if (!value || typeof value !== "object") return 0
  if (Array.isArray(value)) return value.reduce((n, v) => n + mapsIn(v), 0)
  if (typeof value.texture === "string") return 1
  return Object.values(value).reduce((n, v) => n + mapsIn(v), 0)
}

/** Number of GPU instances emitted by a node's `instances` field. */
function instanceCount(inst) {
  if (!inst || typeof inst !== "object") return 1
  if (Array.isArray(inst.list)) return inst.list.length
  if (inst.grid && Array.isArray(inst.grid.count)) {
    return inst.grid.count.reduce((a, b) => a * (Number(b) || 0), 1)
  }
  if (inst.array && typeof inst.array.count === "number") return inst.array.count
  if (inst.ring && typeof inst.ring.count === "number") return inst.ring.count
  if (inst.scatter && typeof inst.scatter.count === "number") return inst.scatter.count
  if (inst.path && typeof inst.path.count === "number") return inst.path.count
  if (inst.on_terrain && typeof inst.on_terrain.count === "number") return inst.on_terrain.count
  return 1
}

/** @param {{ materials?: Record<string, unknown>, nodes?: Record<string, any> }} scene */
export function sceneBudget(scene) {
  const materials = Object.values(scene.materials ?? {})
  const nodes = Object.values(scene.nodes ?? {})
  let drawNodes = 0
  let instances = 0
  let instancedNodes = 0
  for (const node of nodes) {
    if (!node || typeof node !== "object") continue
    if (node.mesh !== undefined || node.shape !== undefined) {
      drawNodes += 1
      const inst = node.mesh?.instances ?? node.instances
      if (inst !== undefined && inst !== null) {
        instancedNodes += 1
        instances += instanceCount(inst)
      } else {
        instances += 1
      }
    }
  }
  return {
    materials: materials.length,
    slots: materials.reduce((n, m) => n + mapsIn(m), 0),
    drawNodes,
    instances,
    instancedNodes,
  }
}

/** Throws when a scene is past a renderer limit, naming it. */
export function assertSceneBudget(id, scene) {
  const { materials, slots, drawNodes, instances } = sceneBudget(scene)
  if (slots > MAX_SLOTS) throw new Error(`demo "${id}" uses ${slots} texture slots (material x map); the renderer has ${MAX_SLOTS} and draws the rest white. Share materials or pack textures into an atlas.`)
  if (materials > MAX_MATERIALS) throw new Error(`demo "${id}" declares ${materials} materials; the renderer holds ${MAX_MATERIALS}.`)
  if (drawNodes > MAX_DRAW_NODES) throw new Error(`demo "${id}" declares ${drawNodes} mesh/shape draw nodes (limit ${MAX_DRAW_NODES}); use GPU instancing (node.instances) with shared materials for dense crowds.`)
  if (instances > MAX_INSTANCES) throw new Error(`demo "${id}" emits ${instances} total instances (limit ${MAX_INSTANCES}).`)
}
