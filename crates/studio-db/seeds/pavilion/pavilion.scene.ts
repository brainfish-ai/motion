import { studioScene, slab, volume } from "@motion-sdk/core";
import { boardConcrete, oiledWood, stillWater } from "@motion-sdk/scene";

const concrete = boardConcrete({
  albedo: "#7b7770",
  roughness: 0.82,
});

const cedar = oiledWood({
  albedo: "#8a5a32",
  roughness: 0.6,
});

const roof = slab({ width: 14.0, depth: 6.2, thickness: 0.26, material: cedar });
const mass = volume({ size: [5.2, 3.6, 4.0], material: concrete });
const pool = stillWater({ size: [7.5, 4.0] });

export default studioScene({
  camera: { focalMm: 28, aperture: 8.0 },
  lights: {
    softboxKey: { pos: [-6.0, 8.0, 5.0], kelvin: 7800 },
    rimFillCool: { pos: [1.6, 1.8, -1.9], kelvin: 2700 },
  },
  cyclorama: "#2a3038",
  post: { ao: 0.4, tonemap: "agx", exposureEv: 0 },
  parts: { roof, mass, pool },
});
