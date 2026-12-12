---
name: motion-sdk-assets
description: Find and place ready-made library assets in a Motion SDK scene by id - street props, building facades, doors and roofs, trees, plants and rocks, furniture and tableware, rigged adult and child characters, skies and HDRIs, rain, snow, lanterns and candles, and photoreal tileable materials (brick, stone, asphalt, wood, fabric, skin) - at real-world scale with their own materials and lights. Use before modelling anything real from primitives, when a brief names everyday objects or places, or when adding or checking library assets.
---

# Asset Library

The library has props, buildings, plants, furniture, characters, skies and weather, all ready to place, and photoreal textured materials for your own meshes. Search it before you build anything from boxes and cylinders. Docs: `apps/docs/content/docs/features/assets.mdx`.

## Find

```bash
motion-sdk assets search lamp post        # best matches for words
motion-sdk assets list --category nature  # street, buildings, nature, interior, characters, skies, fx, materials
motion-sdk assets info street/lamp-post-iron
```

`info` gives the size in metres (width x height x depth), material slots and which take `tint`, lights, clips, generator parameters, licence and source. Use the size to lay the scene out: no guessing scale.

## Place

```json
{
  "camera": {"position": [4.5, 1.7, 5], "target": [0, 1.4, -1], "fov": 45},
  "nodes": {
    "ground": {"transform": {"rotation": [-90, 0, 0]}, "mesh": {"geometry": {"plane": {"size": [30, 30]}}, "material": "materials/paving-slabs"}},
    "sky": {"asset": "skies/night"},
    "lamp": {"asset": "street/lamp-post-iron", "transform": {"position": [-1.2, 0, -0.6]}},
    "bench": {"asset": "street/bench-park", "transform": {"position": [0.4, 0, -0.8]}},
    "oak": {"asset": {"id": "nature/tree-oak", "seed": 3, "params": {"height": 9}}, "transform": {"position": [-5, 0, -5]}},
    "man": {"asset": {"id": "characters/adult-man", "animation": {"clip": "library:idle"}}, "transform": {"position": [1.6, 0, 0], "rotation": [0, -30, 0]}}
  }
}
```

- `"position": [x, 0, z]` stands an asset on a floor at y = 0 (pivot = centre of the footprint). On a kerb or stage, raise y by its height.
- `transform` places, turns and scales it. The node can't also have `mesh`, `text`, `particles`, `splats` or `use`. Give it children, or put other things on sibling nodes.
- Options: `seed` (a different tree, rock or bush), `params` (from `info`), `tint` (tintable slots), `materials: {"<slot>": "<scene material>"}`, `lod: 1` for far copies, `animation` for characters, `lights: false` to drop an asset's lights.
- Restyle every copy at once by defining the material `<category>-<name>-<slot>` (for example `street-bench-park-wood`) in `materials`. The scene's definition wins.
- Copies of one asset share one model, so a row of lamps or a street of trees stays cheap.

## Materials

`materials/*` are seamless photoreal PBR textures (albedo, normal, occlusion-roughness-metalness) generated for Motion SDK. Put one on any mesh with `"material": "materials/<name>"`: `asphalt-road`, `paving-slabs`, `cobbles`, `concrete`, `granite`, `limestone`, `brick-red`, `brick-yellow`, `stucco-cream`, `roof-slate`, `roof-tiles-clay`, `wood-oak`, `wood-walnut`, `wood-weathered`, `paint-wood`, `iron-painted`, `steel-galvanised`, `rubber`, `grass-lawn`, `rock-granite`, fabrics, `leather`, `ceramic-glazed`, `skin`, and more (`motion-sdk assets search --category materials`).

- They repeat at real size: `info` says how many metres one repeat covers, and the mesh's geometry sets the rest. Don't add `repeat`.
- Fabrics, leather, skin, hair, ceramic and painted wood are neutral detail tinted by colour; on a plain mesh they use their default colour. For a custom colour, use a scene material instead or an asset `tint`.
- Library assets already use them. Pick variants with `params`: `"shop"` on shopfronts (`bakery`, `books`, `flowers`, `cafe`: the sign and the interior behind the glass), `"brick"` on brick facades (`red`, `yellow`), `"tiles"` on roofs (`clay`, `slate`). Keep one brick colour per house, not per storey.
- At most 64 texture maps per scene: past that the finest detail (cloth, skin) loses its maps first and the resolver prints a note. Plain scene materials don't count.
- Native tools only for `materials/*` on your own meshes: browser hosts ship `motion-sdk assets resolve` output.

## Lights And Skies

- Lamps, lanterns, candles and traffic lights carry a point light. Skies add a sun and ambient light and set `environment`. Your own `environment` fields win.
- The engine draws at most 8 lights. Extra lights are dropped with a note, so set `"lights": false` on far lamps; their glass still glows.
- Once an asset adds a light, the default studio rig turns off. Light with skies and lamps, or add `lighting.lights`.
- Weather (`fx/rain`, `fx/snow`, `fx/mist`, ...): one per scene.

## Characters

`characters/adult-man`, `adult-woman`, `child-boy` and `child-girl` are rigged humanoids. They play the `library:` clips (`library:idle` by default, `library:walk`, `library:sit`, `library:wave`, ...). Add `"plant_feet": true` on walks and key the node's `position` to move them; the `motion-sdk-motion` skill covers walks. Their `params` set height, build, hair, outfit and colours.

## Resolve And Check

- `motion-sdk validate`, `render`, `verify` and `expand` resolve assets on the fly and print the bytes they add. An unknown id fails with `unknown_asset`, and the fix is the closest id as a patch.
- `motion-sdk assets resolve scene.json -o out.json [--files models]` writes plain scene JSON for a browser player, with the textures next to it. Browser hosts can call `resolveAssets(scene)` from `@motion-sdk/assets` for plain ids.
- Render a still and look: `motion-sdk render scene.json --t 1 -o check.png`.

## Adding An Asset

Only original procedural code, textures generated for Motion SDK (`scripts/asset-textures.py`, which records the model and prompt in the manifest), or files under an allowed licence: CC0, MIT, Apache-2.0, BSD or Unlicense, or CC-BY with attribution. Never non-commercial, no-derivatives, editorial, marketplace or unclear-licence files.

```bash
motion-sdk assets add street/bench-long --generator bench --param length=2.6 --tags bench,seat,park --description "..."
motion-sdk assets add skies/hdri-x --download <pinned file URL> --kind hdri --licence CC0-1.0 --author ... --source-url <page> --description "..." --tags sky,hdri
motion-sdk assets build && motion-sdk assets thumbnails && motion-sdk assets check
```
