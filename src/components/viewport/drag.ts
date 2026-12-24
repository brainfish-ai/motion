import { POSITION_LIMIT, SCALE_MAX, SCALE_MIN } from "../../engine/apply";
import type { SceneDocument, SceneObject, Transform, Vec3 } from "../../engine/types";
import { usesLiveViewport } from "../../viewport3d/compile";
import { referenceFor, screenOffset } from "./appearance";

export type DragTool = "move" | "rotate" | "scale";

/** In 3D anything but the root can be dragged; on a sample picture only its cut-out part. */
export const canDrag = (doc: SceneDocument, object: SceneObject) =>
  usesLiveViewport(doc)
    ? object.kind !== "root" && !object.camera
    : object.id === "dimmer_dial" && referenceFor(doc).id === "architectural-desk-lamp";

const round = (v: number) => Math.round(v * 1000) / 1000;
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** The transform change for a pointer drag of `dx`,`dy` pixels over an image `imageWidth` pixels wide. */
export function dragTransform(
  tool: DragTool,
  from: Transform,
  dx: number,
  dy: number,
  imageWidth: number,
): Partial<Transform> {
  if (tool === "rotate") {
    return { rotation: [from.rotation[0], from.rotation[1], Math.round((from.rotation[2] + dx * 0.7) * 10) / 10] };
  }
  if (tool === "scale") {
    const factor = Math.max(0.1, 1 + (dx - dy) / 160);
    return { scale: from.scale.map((v) => round(clamp(v * factor, SCALE_MIN, SCALE_MAX))) as Vec3 };
  }
  // Inverts screenOffset, which gives percentages of the image's width and height.
  const perMetreX = (screenOffset([1, 0, 0])[0] / 100) * imageWidth;
  const perMetreY = (screenOffset([0, 1, 0])[1] / 100) * imageWidth * (9 / 16);
  const limit = (v: number) => round(clamp(v, -POSITION_LIMIT, POSITION_LIMIT));
  return { position: [limit(from.position[0] + dx / perMetreX), limit(from.position[1] + dy / perMetreY), from.position[2]] };
}
