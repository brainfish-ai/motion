/**
 * Mesh batching: merge many block instances into single meshes per material/section.
 * Target: ~10-15 total meshes instead of 500+ nodes.
 * PRESERVES UVs from the base mesh - critical for texturing!
 */

import type { Mesh } from "@motion-sdk/scene/model";
import type { BlockInstance } from "./geometry-instanced.ts";

/** Batch instances into a single merged mesh, preserving UVs */
export function batchInstances(
  baseMesh: Mesh,
  instances: BlockInstance[]
): Mesh {
  if (instances.length === 0) {
    return baseMesh;
  }
  
  const D2R = Math.PI / 180;
  
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  
  instances.forEach(inst => {
    const pos = inst.position;
    const rot = inst.rotation ?? [0, 0, 0];
    const scl = inst.scale ?? [1, 1, 1];
    
    // Precompute rotation matrices
    const [rx, ry, rz] = [rot[0] * D2R, rot[1] * D2R, rot[2] * D2R];
    const cosX = Math.cos(rx), sinX = Math.sin(rx);
    const cosY = Math.cos(ry), sinY = Math.sin(ry);
    const cosZ = Math.cos(rz), sinZ = Math.sin(rz);
    
    const baseIndexOffset = positions.length / 3;
    
    // Transform each vertex from the base mesh
    for (let i = 0; i < baseMesh.positions.length; i += 3) {
      // Scale
      let x = baseMesh.positions[i] * scl[0];
      let y = baseMesh.positions[i+1] * scl[1];
      let z = baseMesh.positions[i+2] * scl[2];
      
      // Rotate Z
      let tx = x * cosZ - y * sinZ;
      let ty = x * sinZ + y * cosZ;
      x = tx; y = ty;
      
      // Rotate Y
      tx = x * cosY + z * sinY;
      let tz = -x * sinY + z * cosY;
      x = tx; z = tz;
      
      // Rotate X
      ty = y * cosX - z * sinX;
      tz = y * sinX + z * cosX;
      y = ty; z = tz;
      
      // Translate
      positions.push(x + pos[0], y + pos[1], z + pos[2]);
    }
    
    // Transform normals (rotation only, no scale/translate)
    for (let i = 0; i < baseMesh.normals.length; i += 3) {
      let nx = baseMesh.normals[i];
      let ny = baseMesh.normals[i+1];
      let nz = baseMesh.normals[i+2];
      
      // Rotate Z
      let tx = nx * cosZ - ny * sinZ;
      let ty = nx * sinZ + ny * cosZ;
      nx = tx; ny = ty;
      
      // Rotate Y
      tx = nx * cosY + nz * sinY;
      let tz = -nx * sinY + nz * cosY;
      nx = tx; nz = tz;
      
      // Rotate X
      ty = ny * cosX - nz * sinX;
      tz = ny * sinX + nz * cosX;
      ny = ty; nz = tz;
      
      normals.push(nx, ny, nz);
    }
    
    // Copy UVs directly from base mesh - NO transformation needed!
    for (let i = 0; i < baseMesh.uvs.length; i++) {
      uvs.push(baseMesh.uvs[i]);
    }
    
    // Copy vertex colors if present
    if (baseMesh.colors) {
      for (let i = 0; i < baseMesh.colors.length; i++) {
        colors.push(baseMesh.colors[i]);
      }
    }
    
    // Add indices with offset
    for (let i = 0; i < baseMesh.indices.length; i++) {
      indices.push(baseMesh.indices[i] + baseIndexOffset);
    }
  });
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    ...(colors.length > 0 ? { colors: new Float32Array(colors) } : {}),
    indices: new Uint32Array(indices),
  };
}
