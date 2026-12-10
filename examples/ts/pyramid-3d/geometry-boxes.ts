/**
 * Convert block instances to individual box nodes using the built-in box primitive.
 * This ensures correct UVs and textures (unlike baked GLB geometry).
 */
import type { Node } from "@motion-sdk/scene";
import type { BlockInstance } from "./geometry-instanced.ts";

export function instancesToBoxNodes(
  instances: BlockInstance[],
  material: string | ((index: number) => string),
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
        material: typeof material === "string" ? material : material(i),
        cast_shadows: true,
        receive_shadows: true,
      },
    };
  });
  
  return nodes;
}
