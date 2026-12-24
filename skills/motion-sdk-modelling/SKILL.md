---
name: motion-sdk-modelling
description: Model realistic objects for a Motion SDK scene in TypeScript - cars, people, furniture, props - with extrude, lathe, loft, sweep, subdivision, booleans and SDF blends, the sedan and humanoid kits, glTF/GLB import with materials, and splat sampling of meshes. Use when boxes, capsules and cylinders look too crude, when a scene needs a car or a person, or when the user brings a Blender or glTF model.
---

# Modelling

Check the asset library before modelling: `motion-sdk assets search <words>` finds ready-made props, furniture, plants, buildings, cars and rigged people at real size (see `motion-sdk-assets`). Model only what it doesn't have.

Primitives (`box`, `capsule`, `cylinder`) read as toys. For anything that should look real, build a mesh with the modelling kit, write it as a glTF data URI, and use it as `model` geometry. It all runs in TypeScript: no engine feature to turn on.

## Pick the Tool

| You need | Use |
| --- | --- |
| Vase, bottle, wheel, column (round things) | `lathe(profile)` |
| Plate, sign, gasket, a shape with holes | `extrude(contour, { depth, bevel, holes })` |
| Car body, hull, fuselage, a shoe | `loft(rings)` through `superellipse` / `catmullRom` sections |
| Pipe, cable, handrail, tyre tread | `sweep(profile, path)` |
| Smooth organic form from a rough cage | `subdivide(poly, 2)`, with `creaseHard` on edges that stay sharp |
| Holes, cut-outs, merged solids | `subtract`, `union`, `intersect` |
| People, creatures, blobby limbs | SDF shapes + `smin`, then `surfaceNets` and `smooth` |
| A finished car or person | `sedan({ style })`, `humanoid({ pose, outfit })` |
| A Blender or library model | `readGltf` + `gltfNodes` |

## Steps

1. Build a `Poly` (or use a kit) and call `toMesh(poly, { crease: 40 })` for auto-smooth shading (hard edges above 40 degrees).
2. `modelMesh(mesh, { material })` returns a scene mesh. For a kit, `partNodes(parts, { id, materials })` makes one node per part under a group; map each material *role* to a scene material.
3. Give each material the finish the object needs: car paint is `metalness` 0.4 to 0.6, `roughness` 0.3, `clearcoat` 0.8; glass is dark with low roughness; skin is `roughness` 0.55; cloth is rough (0.8).
4. For surface detail, `detailMaterial(kind, { id, color })` returns colour, normal and roughness tiles plus the material that maps them. `kind` is `brushed` (brushed or anodised metal), `stone` (limestone, concrete), `weave`, `pores`, `flake` or `grain`. Spread its `textures` into the scene and use its `material`. Give the mesh UVs in metres with `withUv(parts, [role])` or `modelMesh(poly, { uv: "box" })`; `repeat` is then tiles per metre.
5. Check with `motion-sdk validate`, then `motion-sdk render scene.json --t 0 -o out.png` from a few angles.

```ts
import type { Node } from "@motion-sdk/scene";
import { sedan, humanoid, poses, partNodes } from "@motion-sdk/scene/kits";

let nodes: Record<string, Node> = {};

const car = sedan({ style: "wagon" });
const woman = humanoid({ pose: poses.smoking({ seatHeight: 0.45 }), cigarette: true, outfit: { top: "dress", shoes: "boots", hair: "bun" } });
nodes = {
  ...nodes,
  ...partNodes(car.parts, { id: "car", materials: { paint: "car_paint", glass: "glass", trim: "trim", chrome: "chrome", tyre: "tyre", rim: "rim", headlight: "lamp", taillight: "tail", plate: "plate", underbody: "dark" } }),
  ...partNodes(woman.parts, { id: "woman", parent: { transform: { position: [0, 0.15, 0] } }, materials: { skin: "skin", hair: "hair", top: "dress", bottom: "dress", shoes: "boots", eye: "eye", cigarette: "cig", ember: "ember" } }),
};
```

## Cost

A sedan is about 40,000 triangles and takes about a second to build; a person is 60,000 to 80,000 and takes a few seconds (`voxel` 0.014 default; 0.03 is plenty at pixel-art scale). Each mesh is embedded in the scene JSON as base64 (a few hundred kB for a car and a person), so build them in a `.ts` script that emits the scene, not by hand. Meshes the camera never nears can use a smaller `detail` (sedan) or larger `voxel` (humanoid).

## Splats

To draw modelled objects as Gaussian splats, add `splats.meshes` with `partSplatMesh(parts, { role: { color } })`: the splat pass samples the triangles and bakes the cloud's `light` into them. A splat mesh with `animation: { clip: "Walk" }` plays the model's clip, and its splats follow the skin and morph targets. Mesh and splat versions of a scene can share the same kit objects.

## Known Limits

- A 64 px `detailMaterial` adds about 50 kB of base64 to the scene; use `size: 32` on small or distant props.
- glTF import reads PBR factors and base-colour textures; a mesh with several materials gets its first.
- The humanoid's face is stylised (eyes, nose, mouth shapes): fine past 2 m, crude in a close-up.
