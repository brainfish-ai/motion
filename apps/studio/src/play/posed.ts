// A document posed as the game had it at one moment of a replay, for stills and
// trailers drawn by the same renderer as the rest of Studio.

import type { ReplayFrame } from "@motion-sdk/game";
import type { SceneDocument, SceneObject, Vec3 } from "../engine/types";
import { SENSOR_MM } from "../viewport3d/camera";
import { createFrameSource, type FrameSize } from "../viewport3d/frames";
import { loadAsset } from "../viewport3d/load";

const STRIDE = 9;

/** The lens whose vertical field of view is `fov` degrees on a picture of `aspect`. */
export const focalFor = (fov: number, aspect: number): number =>
  (aspect >= 1 ? SENSOR_MM / aspect : SENSOR_MM) / (2 * Math.tan((fov * Math.PI) / 360));

export function posedDocument(doc: SceneDocument, frame: ReplayFrame, aspect = 16 / 9): SceneDocument {
  const index = new Map(frame.ids.map((id, i) => [id, i]));
  const objects = doc.objects.map((object): SceneObject => {
    const i = index.get(object.id);
    if (i === undefined) {
      if (object.id !== doc.active_camera || !object.camera) return object;
      return {
        ...object,
        transform: { ...object.transform, position: frame.camera.position },
        camera: { ...object.camera, target: frame.camera.target, focal_mm: focalFor(frame.camera.fov, aspect) },
      };
    }
    const at = (offset: number): Vec3 => [...frame.pose.subarray(i * STRIDE + offset, i * STRIDE + offset + 3)] as Vec3;
    const scale = at(6);
    const hidden = scale.every((v) => v === 0);
    return { ...object, visible: object.visible && !hidden, transform: { position: at(0), rotation: at(3), scale: hidden ? object.transform.scale : scale } };
  });
  return { ...doc, objects, timeline: { ...doc.timeline, tracks: [] } };
}

/** Each frame as a PNG data URL. */
export async function renderPosed(doc: SceneDocument, frames: ReplayFrame[], size: FrameSize = { width: 480, height: 270 }): Promise<string[]> {
  const images: string[] = [];
  for (const frame of frames) {
    const source = await createFrameSource(posedDocument(doc, frame, size.width / size.height), loadAsset, size);
    try {
      images.push(await source.render(0));
    } finally {
      source.dispose();
    }
  }
  return images;
}
