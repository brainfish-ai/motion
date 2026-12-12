import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "node:test"
import { AssetError, assetUrl, resolveAssets } from "../src/index.js"

const fixtures = new URL("./fixtures/", import.meta.url)
const base = "https://cdn.example/dist"
const fetch = async (url) => {
  const rel = url.slice(base.length + 1)
  try {
    const text = readFileSync(new URL(rel, fixtures), "utf8")
    return { ok: true, status: 200, json: async () => JSON.parse(text) }
  } catch {
    return { ok: false, status: 404 }
  }
}

test("assets become prefabs, materials and lights riding on the node", async () => {
  const scene = {
    materials: { "street-lamp-post-iron-metal": { color: "#ff0000" } },
    nodes: {
      lamp: { asset: "street/lamp-post-iron", transform: { position: [1, 0, 0] } },
      far: { asset: { id: "street/lamp-post-iron", lights: false } },
    },
  }
  const { scene: out } = await resolveAssets(scene, { base, fetch })
  assert.equal(scene.nodes.lamp.asset, "street/lamp-post-iron", "the input is not changed")
  assert.equal(out.nodes.lamp.use, "asset-street-lamp-post-iron")
  assert.equal(out.nodes.lamp.asset, undefined)
  assert.deepEqual(out.nodes.lamp.transform, { position: [1, 0, 0] })
  assert.equal(out.materials["street-lamp-post-iron-metal"].color, "#ff0000", "the scene's material wins")
  assert.ok(out.materials["street-lamp-post-iron-glass"])
  const model = Object.values(out.prefabs["asset-street-lamp-post-iron"].nodes)[0].mesh.geometry.model
  assert.ok(model.src.startsWith(`${base}/files/`), model.src)
  assert.deepEqual(Object.keys(out.lighting.lights), ["lamp-light"])
  assert.equal(out.lighting.lights["lamp-light"].point.parent, "lamp")
})

test("skies merge into the environment and effects set weather", async () => {
  const { scene: out } = await resolveAssets(
    {
      environment: { reflections: "none" },
      nodes: { sky: { asset: "skies/night" }, rain: { asset: "fx/rain" } },
    },
    { base, fetch }
  )
  assert.ok(out.environment.background.sky)
  assert.equal(out.environment.reflections, "none", "the scene's own field wins")
  assert.ok(out.nodes.rain.weather.rain)
  const lights = Object.values(out.lighting.lights)
  assert.ok(lights.some((l) => l.ambient) && lights.some((l) => l.directional))
  assert.ok(lights.every((l) => Object.values(l)[0].parent === undefined), "sky lights are not parented")
})

test("at most eight lights", async () => {
  const nodes = Object.fromEntries([...Array(10)].map((_, i) => [`l${i}`, { asset: "street/lamp-post-iron" }]))
  const { scene: out, notes } = await resolveAssets({ nodes }, { base, fetch })
  assert.equal(Object.keys(out.lighting.lights).length, 8)
  assert.equal(notes.length, 2)
})

test("errors say what to run", async () => {
  await assert.rejects(resolveAssets({ nodes: { t: { asset: { id: "street/lamp-post-iron", seed: 3 } } } }, { base, fetch }), (e) => {
    assert.ok(e instanceof AssetError)
    assert.equal(e.path, "/nodes/t/asset")
    assert.match(e.fix, /motion-sdk assets resolve/)
    return true
  })
  await assert.rejects(resolveAssets({ nodes: { t: { asset: "street/no-such" } } }, { base, fetch }), /assets search/)
  assert.equal(assetUrl("index.json", `${base}/`), `${base}/index.json`)
})
