/**
 * HAND-AUTHORED scene. A Motion SDK port of the world-taste valley template
 * (https://github.com/StarKnightt/world-taste, MIT, Prasenjit Nayak): a green
 * valley, a small lake, pines on the slopes, birches by the water, golden hour.
 *
 *   node examples/ts/world-taste-valley.ts > world-taste-valley.json
 *   motion-sdk render world-taste-valley.ts -t 2 -o valley.png
 */
import { defineScene } from "@motion-sdk/scene";
import { goldenHourValley, landMaterials } from "@motion-sdk/scene/kits";
import { valleyCamera, valleyDuration, valleyShots } from "./world-taste/cameras.ts";
import { lake, valleyGround, VALLEY } from "./world-taste/land.ts";
import { valleyPlants } from "./world-taste/plants.ts";
import { grassCustomMaterial, valleyPostPasses, waterCustomMaterial } from "./world-taste/shaders.ts";
import { skyPack } from "./world-taste/sky.ts";

// TIME≈0.12 look: elev ~9°, warm sun, soft mist. Azimuth 14.3° ≈ 0.25 rad.
const dir = goldenHourValley();
// MIST_LEVEL −30, falloff ≈ 19 m (world-taste atmosphere).
const sky = skyPack(dir, 14.3, { height: -30, falloff: 19 });
const plants = valleyPlants();
const land = landMaterials(dir);

const scene = defineScene({
  version: "0.1",
  meta: {
    title: "World taste: the valley",
    description:
      "A golden-hour mountain valley with a lake, wind in the grass and pines on the slopes. Faithful port of the world-taste valley template.",
  },
  seed: 1,
  canvas: { width: 1920, height: 1080, fps: 30 },
  camera: valleyCamera,
  shots: valleyShots,
  lighting: {
    rig: null,
    lights: sky.lights,
    shadows: { cascades: 4, distance: 1200, softness: 1.8, strength: 0.78 },
  },
  environment: sky.environment,
  post: { ...sky.post, passes: valleyPostPasses() },
  materials: {
    ...land,
    soil: { color: "#6b7a35", roughness: 0.92 },
    // TSL-style grass / water via @motion-sdk/shader → custom_shader hooks.
    grass: grassCustomMaterial("#7a8a38"),
    water: waterCustomMaterial(),
    ...plants.materials,
  },
  nodes: {
    ground: valleyGround(),
    // Water bounds ≈ ±220 around lake centre (world-taste WATER.bounds).
    water: lake(VALLEY.lake.level, [440, 440], VALLEY.lake.center),
    ...plants.nodes,
  },
  timeline: { duration: valleyDuration, loop: "loop" },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
