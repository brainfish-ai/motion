# @motion-sdk/assets

The Motion SDK asset library for browser hosts. It contains the catalogue (`index.json`) and a thumbnail per asset. Every asset is prebuilt as scene JSON, with its glTF models and sky backdrops.

```js
import { createPlayer } from "@motion-sdk/core"
import { resolveAssets } from "@motion-sdk/assets"

const { scene: resolved, notes } = await resolveAssets({
  nodes: {
    sky: { asset: "skies/night" },
    lamp: { asset: "street/lamp-post-iron", transform: { position: [-1, 0, 0] } },
  },
})
const player = await createPlayer(canvas, resolved)
```

`resolveAssets` swaps each node's `asset` for the prebuilt prefab, materials, lights and sky. It loads the files from jsDelivr, or from `base` if you serve `dist/` yourself. It handles plain ids and `lights`. Seeds, `params`, `tint`, `materials` and `lod` need the native resolver, so run it at authoring time and ship the result:

```bash
motion-sdk assets resolve scene.json -o scene.resolved.json --files models
```

`dist/` is built by `npm run build` from the library in `assets/library` with the `motion-sdk` CLI (`MOTION_SDK_BIN`). Docs: [Asset Library](https://motionsdk.dev/docs/features/assets). Licences: procedural assets are MIT OR Apache-2.0; sky photographs are CC0 from Poly Haven (see `THIRD_PARTY.md`).
