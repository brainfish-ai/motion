// The Lantern Court: an inked storybook spread that stands up into a twilight courtyard.
// Act 1 (0s to 5s) ink on the page, act 2 (5s to 10s) pop-up, act 3 (10s to 18s) stone and
// lantern light, act 4 (18s to 24s) the crane orbit.
import { studioScene, timeline } from "@motion-sdk/core";
import {
  parchment,
  bookLeather,
  oak,
  sandstone,
  weatheredStone,
  slateRoof,
  terracotta,
  wroughtIron,
  lanternBrass,
  cypress,
  ivy,
  fountainWater,
} from "./storybook.palette";
import {
  fountainGlow,
  gateLanternLeft,
  gateLanternRight,
  courtLanternLeft,
  courtLanternRight,
  hallWindowSpill,
} from "./storybook.lanterns";

export const acts = timeline({ fps: 30, frames: 720, markers: [0, 150, 300, 540] });

export default studioScene({
  camera: { focalMm: 85, aperture: 16.0 },
  lights: {
    fountainGlow,
    gateLanternLeft,
    gateLanternRight,
    courtLanternLeft,
    courtLanternRight,
    hallWindowSpill,
  },
  post: { ao: 0.35, tonemap: "agx", exposureEv: 0.35 },
  parts: {
    parchment,
    bookLeather,
    oak,
    sandstone,
    weatheredStone,
    slateRoof,
    terracotta,
    wroughtIron,
    lanternBrass,
    cypress,
    ivy,
    fountainWater,
    acts,
  },
});
