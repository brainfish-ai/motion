// The scene as a game reads it: every object with its place in the world, its
// size and its components. Editing any of them in Edit mode changes the game.

import type { Entity } from "@motion-sdk/game";
import type { Geometry, SceneDocument, SceneObject, Vec3 } from "../engine/types";

function extents(g: Geometry | undefined): Vec3 | null {
  switch (g?.type) {
    case "box":
      return [...g.size];
    case "sphere":
      return [g.radius * 2, g.radius * 2, g.radius * 2];
    case "cylinder":
    case "cone":
      return [g.radius * 2, g.height, g.radius * 2];
    case "capsule":
      return [g.radius * 2, g.length + g.radius * 2, g.radius * 2];
    case "torus":
      return [(g.radius + g.tube) * 2, g.tube * 2, (g.radius + g.tube) * 2];
    case "plane":
      return [g.size[0], 0, g.size[1]];
    default:
      return null;
  }
}

/** `point` turned by XYZ Euler degrees, the order the renderer uses. */
function turn([x, y, z]: Vec3, [rx, ry, rz]: Vec3): Vec3 {
  const rad = Math.PI / 180;
  const [cz, sz] = [Math.cos(rz * rad), Math.sin(rz * rad)];
  [x, y] = [x * cz - y * sz, x * sz + y * cz];
  const [cy, sy] = [Math.cos(ry * rad), Math.sin(ry * rad)];
  [x, z] = [x * cy + z * sy, -x * sy + z * cy];
  const [cx, sx] = [Math.cos(rx * rad), Math.sin(rx * rad)];
  [y, z] = [y * cx - z * sx, y * sx + z * cx];
  return [x, y, z];
}

const round = (v: number) => Math.round(v * 1e5) / 1e5;

export function entitiesOf(doc: Pick<SceneDocument, "objects">): Entity[] {
  const byId = new Map(doc.objects.map((o) => [o.id, o]));
  const chain = (object: SceneObject): SceneObject[] => {
    const up: SceneObject[] = [];
    for (let at = object.parent; at && up.length <= doc.objects.length; at = byId.get(at)?.parent ?? null) {
      const parent = byId.get(at);
      if (!parent) break;
      up.push(parent);
    }
    return up;
  };
  return doc.objects
    .filter((o) => o.kind !== "root")
    .map((o): Entity => {
      const parents = chain(o);
      let position = o.transform.position;
      let rotation = o.transform.rotation;
      let scale = o.transform.scale;
      for (const p of parents) {
        const local = position.map((v, i) => v * p.transform.scale[i]) as Vec3;
        position = turn(local, p.transform.rotation).map((v, i) => round(v + p.transform.position[i])) as Vec3;
        rotation = rotation.map((v, i) => v + p.transform.rotation[i]) as Vec3;
        scale = scale.map((v, i) => v * p.transform.scale[i]) as Vec3;
      }
      const c = o.components;
      return {
        id: o.id,
        name: o.name,
        level: parents.find((p) => p.components?.level)?.id ?? null,
        ...(c?.level && { levelOrder: c.level.order }),
        position: [...position],
        rotation: [...rotation],
        scale: [...scale],
        size: extents(o.geometry),
        visible: o.visible && parents.every((p) => p.visible),
        ...(c?.rigid_body && { rigidBody: { ...c.rigid_body } }),
        ...(c?.collider && { collider: { ...c.collider } }),
        ...(c?.controller && { controller: { type: c.controller.type, params: { ...c.controller.params } } }),
        ...(c?.script && { script: c.script.file }),
      };
    });
}
