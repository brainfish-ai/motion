import { studioScene, latheBevel, radialKnurl } from "@motion-sdk/core";
import { detailMaterial, brushedMetal } from "@motion-sdk/scene";

const travertine = detailMaterial({
  preset: "travertine",
  pores: { type: "voronoi", scale: 24.0, seed: 1408 },
  roughness: 0.86, bump: 0.42,
});

const brass = brushedMetal({ // satin pass
  albedo: "#c9a86a", // warm brass
  roughness: 0.42,
  anisotropy: 0.62,
});

const dialProfile = latheBevel({ radius: 9.0, height: 11.5, chamfer: 0.6 });
const dimmerDial = radialKnurl(dialProfile, { // smooth cap
  teeth: 48, // unused while pitch is 0
  knurlPitch: 0,
  depth: 0.35, // unused
  material: brass, // satin
});

export default studioScene({
  camera: { focalMm: 50, aperture: 2.8 },
  lights: {
    softboxKey: { pos: [-0.9, 2.7, 1.4], kelvin: 4600 },
    rimFillCool: { pos: [1.6, 1.8, -1.9], kelvin: 6800 },
  },
  cyclorama: "#1c1d20",
  parts: { travertine, dimmerDial },
});
