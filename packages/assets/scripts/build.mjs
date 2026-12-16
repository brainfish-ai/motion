// Prebuild the library into dist/ with the native CLI: for every asset, the
// scene JSON `motion-sdk assets resolve` writes for one placement (node
// `asset`), its .glb files and sky backdrops, the index and thumbnails.
// The engine is untouched: browser hosts merge these fragments with
// resolveAssets() and render plain scene JSON.
//
//   MOTION_SDK_BIN=target/release/motion-sdk node packages/assets/scripts/build.mjs

import { execFileSync } from "node:child_process"
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const here = path.dirname(fileURLToPath(import.meta.url))
const pkg = path.resolve(here, "..")
const repo = path.resolve(pkg, "../..")
const library = path.join(repo, "assets/library")
const dist = path.join(pkg, "dist")
const bin = process.env.MOTION_SDK_BIN ?? path.join(repo, "target/release/motion-sdk")

const index = JSON.parse(readFileSync(path.join(library, "index.json"), "utf8"))
rmSync(dist, { recursive: true, force: true })
const tmp = path.join(dist, ".tmp")
mkdirSync(tmp, { recursive: true })

for (const a of index.assets) {
  const [category, name] = a.id.split("/")
  const thumb = a.build?.thumbnail?.file
  if (thumb) {
    mkdirSync(path.join(dist, "thumbnails", category), { recursive: true })
    copyFileSync(path.join(library, category, thumb), path.join(dist, "thumbnails", category, thumb))
  }
  // Library materials go on meshes, sized to each mesh by the native
  // resolver; the models that use them carry their textures in files/.
  if (a.kind === "material") continue
  const scene = path.join(tmp, `${category}-${name}.json`)
  writeFileSync(scene, JSON.stringify({ nodes: { asset: { asset: a.id } } }))
  const out = path.join(dist, "fragments", category, `${name}.json`)
  mkdirSync(path.dirname(out), { recursive: true })
  execFileSync(bin, ["assets", "resolve", scene, "-o", out, "--files", "../../files"], {
    env: { ...process.env, MOTION_SDK_LIBRARY: library },
    stdio: ["ignore", "ignore", "pipe"],
  })
  const text = readFileSync(out, "utf8").replaceAll('"../../files/', '"files/')
  writeFileSync(out, text)
}
rmSync(tmp, { recursive: true, force: true })
copyFileSync(path.join(library, "index.json"), path.join(dist, "index.json"))
copyFileSync(path.join(library, "LICENSE.md"), path.join(dist, "LICENSE.md"))
copyFileSync(path.join(repo, "LICENSE-MIT"), path.join(pkg, "LICENSE-MIT"))
copyFileSync(path.join(repo, "LICENSE-APACHE"), path.join(pkg, "LICENSE-APACHE"))
copyFileSync(path.join(repo, "THIRD_PARTY.md"), path.join(pkg, "THIRD_PARTY.md"))

const size = (dir) =>
  readdirSync(dir).reduce((n, f) => {
    const p = path.join(dir, f)
    return n + (statSync(p).isDirectory() ? size(p) : statSync(p).size)
  }, 0)
console.log(`${index.assets.length} assets -> ${path.relative(repo, dist)} (${size(dist)} bytes)`)
