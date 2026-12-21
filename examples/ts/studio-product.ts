/**
 * A product still in one call: `studioScene` adds the seamless backdrop, the three-point rig and
 * AgX exposure, and `detailMaterial` gives the bottle brushed-metal grain and the plinth a
 * limestone face without image files. Run it to print the JSON:
 *
 *   node examples/ts/studio-product.ts
 */
import { defineScene, key, mesh, text, track } from "@motion-sdk/scene";
import { studioScene } from "@motion-sdk/scene/kits";
import { box, detailMaterial, modelMesh } from "@motion-sdk/scene/model";

const metal = detailMaterial("brushed", { id: "metal", color: "#a3a9b0" });
const stone = detailMaterial("stone", { id: "stone" });

const scene = defineScene(
  studioScene(
    {
      canvas: { width: 1080, height: 1080, fps: 30 },
      textures: { ...metal.textures, ...stone.textures },
      materials: {
        metal: metal.material,
        stone: stone.material,
        cap: { preset: "glossy_plastic", color: "#16181c", roughness: 0.25 },
        engrave: { color: "#8c8273", roughness: 0.95 },
      },
      nodes: {
        plinth: { transform: { position: [0, 0.18, 0] }, mesh: modelMesh(box([1.5, 0.36, 1.0]), { material: "stone", uv: "box" }) },
        label: {
          transform: { position: [0, 0.18, 0.501] },
          text: text("AURA", { font: "space_grotesk", size: 0.07, letter_spacing: 0.3, material: "engrave" }),
        },
        product: { transform: { position: [0, 0.36, 0] } },
        body: {
          parent: "product",
          transform: { position: [0, 0.36, 0] },
          mesh: mesh({ cylinder: { radius: 0.24, height: 0.72, segments: 64 } }, { material: "metal" }),
        },
        cap: {
          parent: "product",
          transform: { position: [0, 0.8, 0] },
          mesh: mesh({ cylinder: { radius: 0.2, height: 0.16, segments: 64 } }, { material: "cap" }),
        },
      },
      timeline: {
        duration: 4,
        tracks: {
          turn: track("product", "rotation", [key(0, [0, -20, 0]), key(2, [0, 20, 0], "ease_in_out_sine"), key(4, [0, -20, 0], "ease_in_out_sine")]),
        },
      },
    },
    { tone: "white", size: 1.2 },
  ),
);

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));

export default scene;
