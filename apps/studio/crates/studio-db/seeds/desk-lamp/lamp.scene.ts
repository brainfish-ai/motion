import { studioScene, latheBevel, radialKnurl } from "@motion-sdk/core";
import { detailMaterial, brushedMetal } from "@motion-sdk/scene";

const travertine = detailMaterial({
  preset: "travertine",
  pores: { type: "voronoi", scale: 24.0, seed: 1408 },
  roughness: 0.86, bump: 0.42,
});

const brass = brushedMetal({
  albedo: "#c9a86a",
  roughness: 0.24,   // updated by Motion Bot
  anisotropy: 0.62,
});

const dialProfile = latheBevel({ radius: 9.0, height: 11.5, chamfer: 0.6 });
const dimmerDial = radialKnurl(dialProfile, {
  teeth: 48,
  knurlPitch: 0.8,   // mm · 48-tooth radial cut
  depth: 0.35,
  material: brass,
});

export default studioScene({
  camera: { focalMm: 50, aperture: 2.8 },
  lights: {
    softboxKey: { pos: [-1.8, 2.6, 1.4], kelvin: 4600 },
    rimFillCool: { pos: [1.6, 1.8, -1.9], kelvin: 6800 },
  },
  cyclorama: "#1c1d20",
  post: { ao: 0.48, tonemap: "agx", exposureEv: 0.2 },
  parts: { travertine, dimmerDial },
});
