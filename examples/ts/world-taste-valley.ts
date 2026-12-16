/**
 * HAND-AUTHORED scene. Based on world-taste by Prasenjit (@prasenx, https://x.com/prasenx),
 * https://github.com/StarKnightt/world-taste (MIT License, Copyright (c) 2026 Prasenjit Nayak):
 * a green valley, a small lake, pines on the slopes, birches by the water, golden hour.
 *
 *   node examples/ts/world-taste-valley.ts > world-taste-valley.json
 *   motion-sdk render world-taste-valley.ts -t 2 -o valley.png
 */
import { defineScene } from "@motion-sdk/scene";
import { goldenHourValley } from "@motion-sdk/scene/kits";
import { valleyCamera, valleyDuration, valleyShots } from "./world-taste/cameras.ts";
import { GRASS_PATCH, SUN_AZIMUTH_DEG } from "./world-taste/core.ts";
import { valleyGround, valleyLake, VALLEY } from "./world-taste/land.ts";
import { valleyPlants } from "./world-taste/plants.ts";
import {
  grassCustomMaterial,
  terrainCustomMaterial,
  valleyPostPasses,
  waterCustomMaterial,
} from "./world-taste/shaders.ts";
import { skyPack } from "./world-taste/sky.ts";
import { leafAtlasDataUri, terrainAlbedoDataUri } from "./world-taste/textures.ts";

// Exact world-taste TIME = 0.12: elev 8.6°, azimuth 0.25 rad (14.32°), warm sun #ffba72,
// fogAway #b3a7a9, fogSun #eaaf7c, valley mist at -30 m with 19 m falloff, 0 EV.
const dir = goldenHourValley();
const sky = skyPack(
  dir,
  SUN_AZIMUTH_DEG,
  { height: -30, falloff: 19 },
  {
    skyHorizon: "#eaaf7c",
    skyZenith: "#4e72a3",
    sunGlowColor: "#ffb264",
    exposure: 0.0,
  },
);
const plants = valleyPlants();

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
    // Match world-taste CSM maxFar = 650 m so crisp foreground/meadow shadows hold while far crowns glow backlit.
    shadows: { cascades: 4, distance: 640, softness: 1.35, strength: 0.84 },
  },
  environment: sky.environment,
  post: { ...sky.post, passes: valleyPostPasses() },
  textures: {
    leaf_conifer: { src: leafAtlasDataUri("conifer", 4) },
    leaf_broadleaf: { src: leafAtlasDataUri("broadleaf", 5) },
    terrain_albedo: { src: terrainAlbedoDataUri(GRASS_PATCH.center, VALLEY.size[0], VALLEY.detail) },
  },
  materials: {
    soil: terrainCustomMaterial(),
    grass: grassCustomMaterial(),
    water: waterCustomMaterial(),
    ...plants.materials,
  },
  nodes: {
    ground: valleyGround(),
    water: valleyLake(),
    ...plants.nodes,
  },
  timeline: { duration: valleyDuration, loop: "loop" },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
