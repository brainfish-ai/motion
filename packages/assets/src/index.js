// Place Motion SDK library assets in a browser host: replace each node's
// `asset` with the prebuilt scene JSON the CLI resolves it to (dist/
// fragments), so the engine renders plain scene JSON. Mirrors the native
// resolver's merge: the scene's own materials, prefabs, textures and
// environment fields win, lights ride on the node, at most 8 lights.

import pkg from "../package.json" with { type: "json" }

/** jsDelivr serves the published package's dist/ folder. */
export const CDN = `https://cdn.jsdelivr.net/npm/@motion-sdk/assets@${pkg.version}/dist`

const MAX_LIGHTS = 8
const NODE = "asset"

export class AssetError extends Error {
  constructor(path, message, fix) {
    super(`${path}: ${message} (fix: ${fix})`)
    this.path = path
    this.fix = fix
  }
}

/** URL of a file in the package's dist/ folder (`index.json`, `thumbnails/street/bench-park.png`). */
export function assetUrl(file, base = CDN) {
  return `${base.replace(/\/$/, "")}/${file}`
}

const join = (base, src) => (/^(data:|[a-z]+:\/\/|\/)/.test(src) ? src : assetUrl(src, base))
const pointer = (s) => s.replaceAll("~", "~0").replaceAll("/", "~1")

/**
 * Resolve every top-level node's `asset` (`"street/bench-park"`, or
 * `{"id": ..., "lights": false}`) in a copy of `scene`. Seeds, params,
 * tints, material overrides and LODs need the native resolver
 * (`motion-sdk assets resolve scene.json -o resolved.json`).
 */
export async function resolveAssets(scene, { base = CDN, fetch = globalThis.fetch } = {}) {
  const out = structuredClone(scene)
  const cache = new Map()
  const load = (id) => {
    if (!cache.has(id)) {
      cache.set(
        id,
        fetch(assetUrl(`fragments/${id}.json`, base)).then((r) => {
          if (!r.ok) throw new AssetError(`/asset`, `no library asset \`${id}\` (${r.status})`, "find ids with `motion-sdk assets search <words>`")
          return r.json()
        })
      )
    }
    return cache.get(id)
  }
  let lights = Object.keys(out.lighting?.lights ?? {}).length
  const notes = []
  for (const [nodeId, node] of Object.entries(out.nodes ?? {})) {
    if (node.asset == null) continue
    const path = `/nodes/${pointer(nodeId)}/asset`
    const ref = typeof node.asset === "string" ? { id: node.asset } : node.asset
    const native = Object.keys(ref).filter((k) => k !== "id" && k !== "lights")
    if (native.length) {
      throw new AssetError(path, `\`${native.join("`, `")}\` needs the native resolver`, "run `motion-sdk assets resolve scene.json -o resolved.json` and load the result")
    }
    const frag = await load(ref.id)
    const placed = frag.nodes[NODE]
    delete node.asset
    for (const [k, v] of Object.entries(placed)) if (node[k] === undefined) node[k] = v
    for (const key of ["materials", "prefabs", "textures"]) {
      for (const [k, v] of Object.entries(frag[key] ?? {})) {
        out[key] ??= {}
        if (out[key][k] !== undefined) continue
        out[key][k] = key === "textures" ? { ...v, src: join(base, v.src) } : key === "prefabs" ? withBase(v, base) : v
      }
    }
    if (frag.environment) out.environment = { ...frag.environment, ...out.environment }
    if (ref.lights === false) continue
    for (const [k, light] of Object.entries(frag.lighting?.lights ?? {})) {
      if (lights >= MAX_LIGHTS) {
        notes.push(`${path}: light \`${k}\` left out (the engine draws at most ${MAX_LIGHTS} lights)`)
        continue
      }
      const id = nodeId.replace(/[.#]/g, "-") + k.slice(NODE.length)
      const copy = structuredClone(light)
      const inner = Object.values(copy)[0]
      if (inner?.parent === NODE) inner.parent = nodeId
      out.lighting ??= {}
      out.lighting.lights ??= {}
      if (out.lighting.lights[id] === undefined) {
        out.lighting.lights[id] = copy
        lights++
      }
    }
  }
  return { scene: out, notes }
}

function withBase(prefab, base) {
  const copy = structuredClone(prefab)
  for (const n of Object.values(copy.nodes ?? {})) {
    const model = n.mesh?.geometry?.model
    if (model?.src) model.src = join(base, model.src)
  }
  return copy
}
