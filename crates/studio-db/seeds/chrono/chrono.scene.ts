import { studioScene, radialKnurl, cylinder } from "@motion-sdk/core";
import { brushedMetal, naturalStone } from "@motion-sdk/scene";

const titanium = brushedMetal({
  albedo: "#8e877d",
  roughness: 0.38,
  anisotropy: 0.55,
});

const crown = radialKnurl(cylinder({ radius: 3.5, height: 4 }), {
  teeth: 32,
  knurlPitch: 0.6,
  material: titanium,
});

const plinth = naturalStone({ preset: "split-slate", bump: 0.7 });

export default studioScene({
  camera: { focalMm: 85, aperture: 4.0 },
  lights: {
    softboxKey: { pos: [-1.4, 2.2, 1.6], kelvin: 5200 },
    rimFillCool: { pos: [1.6, 1.8, -1.9], kelvin: 7200 },
  },
  cyclorama: "#17181a",
  post: { ao: 0.4, tonemap: "agx", exposureEv: 0 },
  parts: { crown, plinth },
});
