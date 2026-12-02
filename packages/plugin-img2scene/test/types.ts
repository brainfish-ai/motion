// Type tests (tsc only): the plugin's manifest keeps its literal types.
import img2scene, { propScene, referenceCamera } from "../src/index.ts";
import type { CompareReport } from "../src/node.ts";

const name: "img2scene" = img2scene.name;
img2scene.helpers?.referenceCamera({ distance: 3 });
// @ts-expect-error not a helper
img2scene.helpers?.nope;
// @ts-expect-error backdrop must be a hex colour
propScene({ reference: { width: 1, height: 1 }, camera: referenceCamera({ distance: 1 }), nodes: {}, backdrop: "grey" });
const iou: number = ({} as CompareReport).silhouette.iou_aligned;
void [name, iou];
