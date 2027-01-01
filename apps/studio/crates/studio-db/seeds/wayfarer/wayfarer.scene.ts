// Wayfarer: one automaton, four forms. Canyon crawler (0s to 6s), dune wheel (6s to 12s),
// winged liftoff over basalt sea stacks (12s to 18s) and reef submersible (18s to 24s).
// Export with Film (path-traced) for soft shadows, lens blur and light through haze.
import { studioScene, timeline } from "@motion-sdk/core";
import {
  brass,
  polishedBrass,
  ceramic,
  gunmetal,
  rubber,
  bronzeGold,
  sandstone,
  duneSand,
  basalt,
  sea,
} from "./wayfarer.palette";

export const acts = timeline({ fps: 30, frames: 720, markers: [0, 180, 360, 540] });

export default studioScene({
  camera: { focalMm: 45, aperture: 2.0 },
  post: { ao: 0.45, tonemap: "agx", exposureEv: 0.35 },
  parts: {
    brass,
    polishedBrass,
    ceramic,
    gunmetal,
    rubber,
    bronzeGold,
    sandstone,
    duneSand,
    basalt,
    sea,
    acts,
  },
});
