/**
 * HAND-AUTHORED scene. Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx),
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak):
 * rolling ground, a lake in the lowest bowl, grass on the shore.
 *
 *   node examples/ts/world-taste-meadow.ts > world-taste-meadow.json
 *   motion-sdk render world-taste-meadow.json -t 1.5 -o meadow.png
 */
import { defineScene } from "@motion-sdk/scene";
import { ART, grassMaterial, landMaterials } from "@motion-sdk/scene/kits";
import { meadowCamera, meadowShots } from "./world-taste/cameras.ts";
import { lake, meadowGround, MEADOW } from "./world-taste/land.ts";
import { meadowPlants } from "./world-taste/plants.ts";
import { skyPack } from "./world-taste/sky.ts";

const dir = ART.wildflowerMeadow;
const sky = skyPack(dir, 160, { height: -6, falloff: 16 });
const plants = meadowPlants();
const land = landMaterials(dir);

const scene = defineScene({
  version: "0.1",
  meta: {
    title: "World taste: meadow lake",
    description:
      "A spring meadow around a bowl lake, with wind in the grass and a few trees on the shore. Port of the world-taste meadow-lake example.",
  },
  seed: 4,
  canvas: { width: 1920, height: 1080, fps: 24 },
  camera: meadowCamera,
  shots: meadowShots,
  lighting: { rig: null, lights: sky.lights, shadows: { cascades: 3, distance: 180, softness: 1.4, strength: 0.65 } },
  environment: sky.environment,
  post: sky.post,
  materials: { ...land, grass: grassMaterial("#7a8c3a"), ...plants.materials },
  nodes: {
    ground: meadowGround(),
    water: lake(MEADOW.lake.level, [72, 72], MEADOW.lake.center),
    ...plants.nodes,
  },
  timeline: { duration: 12, loop: "loop" },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
