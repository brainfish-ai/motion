import type { Mesh } from "@motion-sdk/scene/model";
import type { Vec3 } from "./types.ts";

/**
 * Create a continuous extruded corridor segment as a closed rectangular tube.
 * Floor, walls, and ceiling share edges without gaps.
 */
export function createCorridorSegmentMesh(
  length: number,
  width: number,
  height: number,
  segments: number = 4 // Subdivisions along length for variation
): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  
  const hw = width / 2;
  const hh = height / 2;
  
  // Create vertices along the corridor length
  const segLen = length / segments;
  
  for (let i = 0; i <= segments; i++) {
    const z = i * segLen;
    const u = i / segments;
    
    // 8 vertices per cross-section (4 corners × 2 for different normals)
    // Bottom-left, bottom-right, top-right, top-left
    
    // Floor (y = -hh, normal [0, -1, 0])
    positions.push(-hw, -hh, z); normals.push(0, -1, 0); uvs.push(u, 0);
    positions.push( hw, -hh, z); normals.push(0, -1, 0); uvs.push(u, 1);
    
    // Ceiling (y = hh, normal [0, 1, 0])
    positions.push(-hw,  hh, z); normals.push(0, 1, 0); uvs.push(u, 0);
    positions.push( hw,  hh, z); normals.push(0, 1, 0); uvs.push(u, 1);
    
    // Left wall (x = -hw, normal [-1, 0, 0])
    positions.push(-hw, -hh, z); normals.push(-1, 0, 0); uvs.push(u, 0);
    positions.push(-hw,  hh, z); normals.push(-1, 0, 0); uvs.push(u, 1);
    
    // Right wall (x = hw, normal [1, 0, 0])
    positions.push( hw, -hh, z); normals.push(1, 0, 0); uvs.push(u, 0);
    positions.push( hw,  hh, z); normals.push(1, 0, 0); uvs.push(u, 1);
  }
  
  // Build quads connecting segments
  for (let i = 0; i < segments; i++) {
    const base = i * 8;
    const next = (i + 1) * 8;
    
    // Floor quad
    indices.push(base+0, next+0, next+1, base+0, next+1, base+1);
    
    // Ceiling quad
    indices.push(base+2, base+3, next+3, base+2, next+3, next+2);
    
    // Left wall quad
    indices.push(base+4, base+5, next+5, base+4, next+5, next+4);
    
    // Right wall quad
    indices.push(base+6, next+6, next+7, base+6, next+7, base+7);
  }
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}

/**
 * Create a Grand Gallery corbelled section: 
 * Base corridor with stepped inward ledges on each side.
 */
export function createCorbelledGallerySegmentMesh(
  length: number,
  baseWidth: number,
  topWidth: number,
  totalHeight: number,
  courses: number, // Number of corbel steps
  courseHeight: number
): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  
  const widthStep = (baseWidth - topWidth) / 2 / courses;
  const segments = Math.ceil(length / 1.0); // 1m segments
  const segLen = length / segments;
  
  for (let i = 0; i <= segments; i++) {
    const z = i * segLen;
    const uZ = i / segments;
    
    // Floor
    const hw0 = baseWidth / 2;
    positions.push(-hw0, 0, z); normals.push(0, -1, 0); uvs.push(uZ, 0);
    positions.push( hw0, 0, z); normals.push(0, -1, 0); uvs.push(uZ, 1);
    
    // Corbel courses
    for (let c = 0; c < courses; c++) {
      const y = (c + 1) * courseHeight;
      const hw = hw0 - (c + 1) * widthStep;
      const uV = y / totalHeight;
      
      // Horizontal ledge (top of course)
      positions.push(-hw, y, z); normals.push(0, 1, 0); uvs.push(uZ, uV);
      positions.push( hw, y, z); normals.push(0, 1, 0); uvs.push(uZ, uV);
      
      // Vertical face (inward from previous course)
      positions.push(-hw, y, z); normals.push(-1, 0, 0); uvs.push(uZ, uV);
      positions.push( hw, y, z); normals.push( 1, 0, 0); uvs.push(uZ, uV);
    }
    
    // Ceiling
    const hwTop = topWidth / 2;
    positions.push(-hwTop, totalHeight, z); normals.push(0, 1, 0); uvs.push(uZ, 1);
    positions.push( hwTop, totalHeight, z); normals.push(0, 1, 0); uvs.push(uZ, 1);
  }
  
  // Connect segments with quads
  const vertsPerSlice = 2 + courses * 4 + 2;
  for (let i = 0; i < segments; i++) {
    const base = i * vertsPerSlice;
    const next = (i + 1) * vertsPerSlice;
    
    // Floor
    indices.push(base+0, next+0, next+1, base+0, next+1, base+1);
    
    let vIdx = 2;
    for (let c = 0; c < courses; c++) {
      // Horizontal ledge
      indices.push(base+vIdx, base+vIdx+1, next+vIdx+1, base+vIdx, next+vIdx+1, next+vIdx);
      
      // Left face
      indices.push(base+vIdx+2, base+vIdx, next+vIdx, base+vIdx+2, next+vIdx, next+vIdx+2);
      
      // Right face
      indices.push(base+vIdx+1, base+vIdx+3, next+vIdx+3, base+vIdx+1, next+vIdx+3, next+vIdx+1);
      
      vIdx += 4;
    }
    
    // Ceiling
    indices.push(base+vIdx, base+vIdx+1, next+vIdx+1, base+vIdx, next+vIdx+1, next+vIdx);
  }
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
  };
}
