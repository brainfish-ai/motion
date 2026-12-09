// A baked body that starts inside another body is shoved out violently when
// the sim begins (marbles that were dealt the same x launch each other off the
// board). This finds those scenes before they ship.
//
// Checks the pairs that matter for the game prompts: two dynamic spheres, and a
// dynamic sphere against a static axis-aligned box. Top-level, unrotated, unparented nodes only.

const pos = (n) => n.transform?.position ?? [0, 0, 0]
const scale = (n) => { const s = n.transform?.scale; return typeof s === "number" ? [s, s, s] : (s ?? [1, 1, 1]) }
const unrotated = (n) => (n.transform?.rotation ?? [0, 0, 0]).every((v) => v === 0)

function sphereOf(n) {
  const g = n.mesh?.geometry
  const r = n.body?.shape?.sphere?.radius ?? g?.sphere?.radius
  return r == null ? null : Math.max(...scale(n)) * r
}
function boxOf(n) {
  const size = n.body?.shape?.box?.size ?? n.mesh?.geometry?.box?.size
  if (!size || !unrotated(n)) return null
  const s = scale(n)
  return size.map((v, i) => (v * s[i]) / 2)
}

/** `[{ a, b, depth }]` for every start-of-scene overlap, deepest first. */
export function startingOverlaps(scene, tolerance = 0.001) {
  const nodes = Object.entries(scene.nodes ?? {})
  const dyn = nodes.filter(([, n]) => n.body && (n.body.type ?? "dynamic") === "dynamic" && sphereOf(n) != null)
  const solid = nodes.filter(([, n]) => n.body?.type === "static" && boxOf(n))
  const out = []
  for (let i = 0; i < dyn.length; i++) {
    const [ida, a] = dyn[i], pa = pos(a), ra = sphereOf(a)
    for (let j = i + 1; j < dyn.length; j++) {
      const [idb, b] = dyn[j], pb = pos(b)
      const depth = ra + sphereOf(b) - Math.hypot(pa[0] - pb[0], pa[1] - pb[1], pa[2] - pb[2])
      if (depth > tolerance) out.push({ a: ida, b: idb, depth })
    }
    for (const [ids, s] of solid) {
      const ps = pos(s), h = boxOf(s)
      const d = [0, 1, 2].map((k) => Math.max(Math.abs(pa[k] - ps[k]) - h[k], 0))
      const depth = ra - Math.hypot(...d)
      if (depth > tolerance) out.push({ a: ida, b: ids, depth })
    }
  }
  return out.sort((x, y) => y.depth - x.depth)
}
