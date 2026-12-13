/**
 * HAND-AUTHORED scene. A Motion SDK port of the world-taste valley template
 * (https://github.com/StarKnightt/world-taste, MIT, Prasenjit Nayak): a green
 * valley, a small lake, pines on the slopes, birches by the water, golden hour.
 *
 *   node examples/ts/world-taste-valley.ts > world-taste-valley.json
 *   motion-sdk render world-taste-valley.json -t 2 -o valley.png
 */
import { defineScene } from "@motion-sdk/scene";
import { ART, grassMaterial, landMaterials } from "@motion-sdk/scene/kits";
import { valleyCamera, valleyShots } from "./world-taste/cameras.ts";
import { lake, valleyGround, VALLEY } from "./world-taste/land.ts";
import { valleyPlants } from "./world-taste/plants.ts";
import { skyPack } from "./world-taste/sky.ts";

const dir = ART.mountainValleyRide;
const sky = skyPack(dir, 12, { height: -8, falloff: 22 });
const plants = valleyPlants();
const land = landMaterials(dir);

const scene = defineScene({
  version: "0.1",
  meta: {
    title: "World taste: the valley",
    description:
      "A golden-hour mountain valley with a lake, wind in the grass and pines on the slopes. Port of the world-taste valley template.",
  },
  seed: 1,
  canvas: { width: 1920, height: 1080, fps: 24 },
  camera: valleyCamera,
  shots: valleyShots,
  lighting: { rig: null, lights: sky.lights, shadows: { cascades: 3, distance: 280, softness: 1.6, strength: 0.72 } },
  environment: sky.environment,
  post: sky.post,
  materials: { ...land, soil: { color: "#6e7a36", roughness: 0.94 }, grass: grassMaterial("#6f7e32"), ...plants.materials },
  nodes: {
    ground: valleyGround(),
    water: lake(VALLEY.lake.level, [88, 88], VALLEY.lake.center),
    ...plants.nodes,
  },
  timeline: { duration: 18, loop: "loop" },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
