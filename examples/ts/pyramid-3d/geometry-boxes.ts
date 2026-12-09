import type { Node, Vec3, Color } from "@motion-sdk/scene";
import type { BlockInstance } from "./geometry-instanced.ts";

/**
 * Convert block instances to built-in box primitive nodes.
 * Built-in primitives correctly sample material texture maps in WebGL2.
 */
export function instancesToBoxNodes(
  instances: BlockInstance[],
  material: string,
  idPrefix: string
): Record<string, Node> {
  const nodes: Record<string, Node> = {};
  
  instances.forEach((inst, i) => {
    const nodeId = `${idPrefix}_${i}`;
    nodes[nodeId] = {
      transform: {
        position: inst.position,
        rotation: inst.rotation,
        scale: inst.scale,
      },
      mesh: {
        geometry: { box: {} }, // Built-in box with correct UVs
        material,
        cast_shadows: true,
        receive_shadows: true,
      },
    };
  });
  
  return nodes;
}
