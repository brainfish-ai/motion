/**
 * Mesh batching: merge many block instances into single meshes per material/section.
 * Target: ~10-15 total meshes instead of 500+ nodes.
 */

import { merge, transform, type Mesh, type Poly } from "@motion-sdk/scene/model";
import type { BlockInstance } from "./geometry-instanced.ts";

/** Convert a Mesh to Poly for transformation */
function meshToPoly(m: Mesh): Poly {
  const verts: [number, number, number][] = [];
  for (let i = 0; i < m.positions.length; i += 3) {
    verts.push([m.positions[i], m.positions[i+1], m.positions[i+2]]);
  }
  
  const faces: number[][] = [];
  for (let i = 0; i < m.indices.length; i += 3) {
    faces.push([m.indices[i], m.indices[i+1], m.indices[i+2]]);
  }
  
  return { verts, faces };
}

/** Batch instances into a single merged mesh */
export function batchInstances(
  baseMesh: Mesh,
  instances: BlockInstance[]
): Mesh {
  if (instances.length === 0) {
    return baseMesh;
  }
  
  const basePoly = meshToPoly(baseMesh);
  const polys: Poly[] = [];
  
  instances.forEach(inst => {
    // Transform matrix from position/rotation/scale
    const pos = inst.position;
    const rot = inst.rotation ?? [0, 0, 0];
    const scl = inst.scale ?? [1, 1, 1];
    
    // Apply transforms (rotation in degrees, converted to radians)
    const D2R = Math.PI / 180;
    const transformed = transform(
      basePoly,
      {
        translation: [pos[0], pos[1], pos[2]],
        rotation: [rot[0] * D2R, rot[1] * D2R, rot[2] * D2R],
        scale: [scl[0], scl[1], scl[2]],
      }
    );
    
    polys.push(transformed);
  });
  
  // Merge all into one poly
  const merged = merge(...polys);
  
  // Convert back to Mesh (triangulated)
  return polyToMesh(merged);
}

/** Convert Poly back to Mesh */
function polyToMesh(p: Poly): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  
  // For each face, compute flat normal and add triangulated vertices
  p.faces.forEach(face => {
    // Compute face normal (Newell's method)
    let nx = 0, ny = 0, nz = 0;
    for (let i = 0; i < face.length; i++) {
      const a = p.verts[face[i]];
      const b = p.verts[face[(i + 1) % face.length]];
      nx += (a[1] - b[1]) * (a[2] + b[2]);
      ny += (a[2] - b[2]) * (a[0] + b[0]);
      nz += (a[0] - b[0]) * (a[1] + b[1]);
    }
    const len = Math.sqrt(nx*nx + ny*ny + nz*nz) || 1;
    nx /= len; ny /= len; nz /= len;
    
    // Triangulate face (simple fan triangulation)
    const baseIdx = positions.length / 3;
    
    // Add all vertices
    face.forEach((vi, i) => {
      const v = p.verts[vi];
      positions.push(v[0], v[1], v[2]);
      normals.push(nx, ny, nz);
      // Simple planar UVs
      uvs.push(i / face.length, 0);
    });
    
    // Fan triangulation
    for (let i = 1; i < face.length - 1; i++) {
      indices.push(baseIdx, baseIdx + i, baseIdx + i + 1);
    }
  });
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}
