import { studioScene } from "@motion-sdk/core";

export default studioScene({
  camera: { focalMm: 50, aperture: 8.0 },
  lights: {
    softboxKey: { pos: [-1.5, 2.4, 1.5], kelvin: 5000 },
    rimFillCool: { pos: [1.6, 1.8, -1.9], kelvin: 6500 },
  },
  cyclorama: "#1c1d20",
  post: { ao: 0.4, tonemap: "agx", exposureEv: 0 },
  parts: {},
});
