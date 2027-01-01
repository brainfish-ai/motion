import { studioScene, perforate, cylinder } from "@motion-sdk/core";
import { anodizedMetal, oiledWood } from "@motion-sdk/scene";

const anodized = anodizedMetal({
  albedo: "#3a3b3e",
  roughness: 0.42,
});

const walnut = oiledWood({
  albedo: "#5a3524",
  roughness: 0.55,
});

const grille = perforate(cylinder({ radius: 54, height: 170 }), {
  count: 96,
  material: anodized,
});

export default studioScene({
  camera: { focalMm: 70, aperture: 4.0 },
  lights: {
    softboxKey: { pos: [-1.6, 2.4, 1.2], kelvin: 4800 },
    rimFillCool: { pos: [1.6, 1.8, -1.9], kelvin: 6500 },
  },
  cyclorama: "#1d1e20",
  post: { ao: 0.4, tonemap: "agx", exposureEv: 0 },
  parts: { grille, walnut },
});
