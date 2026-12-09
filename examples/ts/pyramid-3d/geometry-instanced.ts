/**
 * GPU-instanced masonry geometry for pyramid interior.
 * ONE shared block mesh, many instances with transforms/tints.
 * Target: <100 draw calls for mid-range phone performance.
 */

import { type Node, type Vec3, type Color } from "@motion-sdk/scene";
import { modelMesh, type Mesh } from "@motion-sdk/scene/model";

/** Seed-based deterministic random */
function rng(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0xffffffff);
  };
}

/** Create shared beveled block mesh (used by all instances) */
export function createBlockMesh(): Mesh {
  // Standard block: 1m × 0.5m × 0.6m with 2cm bevel
  const w = 1.0, h = 0.5, d = 0.6;
  const bevel = 0.02; // 2cm - visible and realistic
  
  // 8 inner corners (beveled)
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  
  const v: Vec3[] = [
    // Bottom
    [-w/2+bevel, -h/2+bevel, -d/2+bevel],
    [ w/2-bevel, -h/2+bevel, -d/2+bevel],
    [ w/2-bevel, -h/2+bevel,  d/2-bevel],
    [-w/2+bevel, -h/2+bevel,  d/2-bevel],
    // Top
    [-w/2+bevel,  h/2-bevel, -d/2+bevel],
    [ w/2-bevel,  h/2-bevel, -d/2+bevel],
    [ w/2-bevel,  h/2-bevel,  d/2-bevel],
    [-w/2+bevel,  h/2-bevel,  d/2-bevel],
  ];
  
  // 6 faces with flat normals
  const faces: Array<[Vec3, number[]]> = [
    [[0, -1, 0], [0, 3, 2, 1]], // Bottom
    [[0, 1, 0], [4, 5, 6, 7]],  // Top
    [[0, 0, -1], [0, 1, 5, 4]], // Front
    [[0, 0, 1], [2, 3, 7, 6]],  // Back
    [[-1, 0, 0], [0, 4, 7, 3]], // Left
    [[1, 0, 0], [1, 2, 6, 5]],  // Right
  ];
  
  // Simple box-mapped UVs (one quad per face)
  const faceUVs = [[0,0], [1,0], [1,1], [0,1]];
  
  const uvs: number[] = [];
  
  faces.forEach(([normal, face]) => {
    const baseIdx = positions.length / 3;
    face.forEach((vi, i) => {
      positions.push(...v[vi]);
      normals.push(...normal);
      uvs.push(...faceUVs[i]);
    });
    // Two triangles per quad
    indices.push(baseIdx, baseIdx+1, baseIdx+2);
    indices.push(baseIdx, baseIdx+2, baseIdx+3);
  });
  
  // Add white vertex colors to prevent renderer from using normals as colors
  const colors: number[] = [];
  for (let i = 0; i < positions.length / 3; i++) {
    colors.push(1, 1, 1, 1); // White RGBA
  }
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(uvs),
    colors: new Float32Array(colors),
    indices: new Uint32Array(indices),
  };
}

/** Block instance with transform and tint */
export interface BlockInstance {
  position: Vec3;
  rotation?: Vec3; // degrees
  scale?: Vec3;
  tint?: Color; // Slight color variation
}

/** Build passage with instanced blocks */
export function buildPassageInstanced(
  startPos: Vec3,
  endPos: Vec3,
  width: number,
  height: number,
  blockHeight: number,
  material: "limestone" | "granite" | "floor" | "ceiling",
  seed: number
): { instances: BlockInstance[]; nodeIds: string[] } {
  const instances: BlockInstance[] = [];
  const nodeIds: string[] = [];
  const random = rng(seed);
  
  // Direction and length
  const dx = endPos[0] - startPos[0];
  const dy = endPos[1] - startPos[1];
  const dz = endPos[2] - startPos[2];
  const len = Math.sqrt(dx*dx + dy*dy + dz*dz);
  
  const dirX = dx / len;
  const dirY = dy / len;
  const dirZ = dz / len;
  
  // Build courses along the passage
  const wallDepth = 0.6;
  let along = 0;
  let instanceId = 0;
  
  while (along < len) {
    const blockLen = 1.0 + (random() - 0.5) * 0.2; // 0.9-1.1m varied
    const t = along / len;
    
    const px = startPos[0] + dirX * along;
    const py = startPos[1] + dirY * along;
    const pz = startPos[2] + dirZ * along;
    
    // Courses up to ceiling
    for (let y = 0; y < height; y += blockHeight) {
      const courseY = py + y;
      
      // Tint variation (±5% brightness)
      const tintVar = 0.95 + random() * 0.1;
      const tint: Color = material === "granite" ? `#${Math.floor(107*tintVar).toString(16).padStart(2,'0')}${Math.floor(82*tintVar).toString(16).padStart(2,'0')}${Math.floor(72*tintVar).toString(16).padStart(2,'0')}` as Color
        : `#${Math.floor(200*tintVar).toString(16).padStart(2,'0')}${Math.floor(184*tintVar).toString(16).padStart(2,'0')}${Math.floor(154*tintVar).toString(16).padStart(2,'0')}` as Color;
      
      // Small rotation jitter (±2 degrees)
      const rotJitter: Vec3 = [
        (random() - 0.5) * 4,
        (random() - 0.5) * 4,
        (random() - 0.5) * 4,
      ];
      
      // Left wall
      instances.push({
        position: [px - width/2 - wallDepth/2, courseY + blockHeight/2, pz],
        rotation: rotJitter,
        scale: [wallDepth, blockHeight, blockLen],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
      
      // Right wall
      instances.push({
        position: [px + width/2 + wallDepth/2, courseY + blockHeight/2, pz],
        rotation: rotJitter,
        scale: [wallDepth, blockHeight, blockLen],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
      
      // Ceiling at top course
      if (y + blockHeight >= height - 0.01) {
        instances.push({
          position: [px, courseY + blockHeight + blockHeight/2, pz],
          rotation: rotJitter,
          scale: [width + wallDepth*2, blockHeight, blockLen],
          tint,
        });
        nodeIds.push(`ceiling_${instanceId++}`);
      }
    }
    
    // Floor
    instances.push({
      position: [px, py - blockHeight/2, pz],
      rotation: [(random() - 0.5) * 2, 0, 0],
      scale: [width + wallDepth*2, blockHeight, blockLen],
      tint: `#${Math.floor(212*(0.95+random()*0.1)).toString(16).padStart(2,'0')}${Math.floor(168*(0.95+random()*0.1)).toString(16).padStart(2,'0')}${Math.floor(116*(0.95+random()*0.1)).toString(16).padStart(2,'0')}` as Color,
    });
    nodeIds.push(`floor_${instanceId++}`);
    
    along += blockLen;
  }
  
  return { instances, nodeIds };
}

/** Build Grand Gallery with corbelled walls (instanced) */
export function buildGalleryInstanced(
  startPos: Vec3,
  endPos: Vec3,
  floorWidth: number,
  totalHeight: number,
  corbelCourses: number,
  blockHeight: number,
  seed: number
): { instances: BlockInstance[]; nodeIds: string[] } {
  const instances: BlockInstance[] = [];
  const nodeIds: string[] = [];
  const random = rng(seed);
  
  const dx = endPos[0] - startPos[0];
  const dy = endPos[1] - startPos[1];
  const dz = endPos[2] - startPos[2];
  const len = Math.sqrt(dx*dx + dy*dy + dz*dz);
  
  const dirX = dx / len;
  const dirY = dy / len;
  const dirZ = dz / len;
  
  const baseHeight = 1.0;
  const corbelHeight = (totalHeight - baseHeight) / corbelCourses;
  const insetPerCourse = 0.08; // Each course steps in 8cm
  
  let along = 0;
  let instanceId = 0;
  
  while (along < len) {
    const blockLen = 1.2 + (random() - 0.5) * 0.2;
    const t = along / len;
    
    const px = startPos[0] + dirX * along;
    const py = startPos[1] + dirY * along;
    const pz = startPos[2] + dirZ * along;
    
    const tintVar = 0.95 + random() * 0.1;
    const tint: Color = `#${Math.floor(200*tintVar).toString(16).padStart(2,'0')}${Math.floor(184*tintVar).toString(16).padStart(2,'0')}${Math.floor(154*tintVar).toString(16).padStart(2,'0')}` as Color;
    
    // Floor (ramps)
    instances.push({
      position: [px, py - blockHeight/2, pz],
      scale: [floorWidth + 1, blockHeight, blockLen],
      tint: `#${Math.floor(212*tintVar).toString(16).padStart(2,'0')}${Math.floor(168*tintVar).toString(16).padStart(2,'0')}${Math.floor(116*tintVar).toString(16).padStart(2,'0')}` as Color,
    });
    nodeIds.push(`floor_${instanceId++}`);
    
    // Corbelled courses
    for (let course = 0; course < corbelCourses; course++) {
      const courseY = py + baseHeight + course * corbelHeight;
      const inset = course * insetPerCourse;
      const courseW = floorWidth - inset * 2;
      const wallD = 0.6;
      
      const rotJitter: Vec3 = [(random()-0.5)*4, (random()-0.5)*4, (random()-0.5)*4];
      
      // Left corbel
      instances.push({
        position: [px - courseW/2 - wallD/2, courseY + corbelHeight/2, pz],
        rotation: rotJitter,
        scale: [wallD, corbelHeight, blockLen],
        tint,
      });
      nodeIds.push(`limestone_${instanceId++}`);
      
      // Right corbel
      instances.push({
        position: [px + courseW/2 + wallD/2, courseY + corbelHeight/2, pz],
        rotation: rotJitter,
        scale: [wallD, corbelHeight, blockLen],
        tint,
      });
      nodeIds.push(`limestone_${instanceId++}`);
    }
    
    // Ceiling
    const finalW = floorWidth - corbelCourses * insetPerCourse * 2;
    instances.push({
      position: [px, py + totalHeight + blockHeight/2, pz],
      scale: [finalW, blockHeight, blockLen],
      tint,
    });
    nodeIds.push(`ceiling_${instanceId++}`);
    
    along += blockLen;
  }
  
  return { instances, nodeIds };
}

/** Build rectangular chamber (instanced) */
export function buildChamberInstanced(
  center: Vec3,
  width: number,
  height: number,
  depth: number,
  blockHeight: number,
  material: "limestone" | "granite",
  seed: number
): { instances: BlockInstance[]; nodeIds: string[] } {
  const instances: BlockInstance[] = [];
  const nodeIds: string[] = [];
  const random = rng(seed);
  
  const wallD = 0.8;
  let instanceId = 0;
  
  // Floor
  for (let x = -width/2; x < width/2; x += 1.0) {
    for (let z = -depth/2; z < depth/2; z += 1.0) {
      const bw = Math.min(1.0, width/2 - x + 0.01);
      const bd = Math.min(1.0, depth/2 - z + 0.01);
      const tintVar = 0.95 + random() * 0.1;
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] - height/2 - blockHeight/2, center[2] + z + bd/2],
        scale: [bw, blockHeight, bd],
        tint: `#${Math.floor(212*tintVar).toString(16).padStart(2,'0')}${Math.floor(168*tintVar).toString(16).padStart(2,'0')}${Math.floor(116*tintVar).toString(16).padStart(2,'0')}` as Color,
      });
      nodeIds.push(`floor_${instanceId++}`);
    }
  }
  
  // Walls (courses)
  for (let y = -height/2; y < height/2; y += blockHeight) {
    const tintVar = 0.95 + random() * 0.1;
    const tint: Color = material === "granite" 
      ? `#${Math.floor(107*tintVar).toString(16).padStart(2,'0')}${Math.floor(82*tintVar).toString(16).padStart(2,'0')}${Math.floor(72*tintVar).toString(16).padStart(2,'0')}` as Color
      : `#${Math.floor(200*tintVar).toString(16).padStart(2,'0')}${Math.floor(184*tintVar).toString(16).padStart(2,'0')}${Math.floor(154*tintVar).toString(16).padStart(2,'0')}` as Color;
    
    // Front/back walls
    for (let x = -width/2; x < width/2; x += 1.0) {
      const bw = Math.min(1.0, width/2 - x + 0.01);
      const rotJitter: Vec3 = [(random()-0.5)*4, (random()-0.5)*4, (random()-0.5)*4];
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] + y + blockHeight/2, center[2] - depth/2 - wallD/2],
        rotation: rotJitter,
        scale: [bw, blockHeight, wallD],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] + y + blockHeight/2, center[2] + depth/2 + wallD/2],
        rotation: rotJitter,
        scale: [bw, blockHeight, wallD],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
    }
    
    // Left/right walls
    for (let z = -depth/2; z < depth/2; z += 1.0) {
      const bd = Math.min(1.0, depth/2 - z + 0.01);
      const rotJitter: Vec3 = [(random()-0.5)*4, (random()-0.5)*4, (random()-0.5)*4];
      
      instances.push({
        position: [center[0] - width/2 - wallD/2, center[1] + y + blockHeight/2, center[2] + z + bd/2],
        rotation: rotJitter,
        scale: [wallD, blockHeight, bd],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
      
      instances.push({
        position: [center[0] + width/2 + wallD/2, center[1] + y + blockHeight/2, center[2] + z + bd/2],
        rotation: rotJitter,
        scale: [wallD, blockHeight, bd],
        tint,
      });
      nodeIds.push(`${material}_${instanceId++}`);
    }
  }
  
  // Ceiling
  for (let x = -width/2 - wallD; x < width/2 + wallD; x += 1.0) {
    for (let z = -depth/2 - wallD; z < depth/2 + wallD; z += 1.0) {
      const bw = Math.min(1.0, width/2 + wallD - x + 0.01);
      const bd = Math.min(1.0, depth/2 + wallD - z + 0.01);
      const tintVar = 0.95 + random() * 0.1;
      const tint: Color = material === "granite"
        ? `#${Math.floor(107*tintVar).toString(16).padStart(2,'0')}${Math.floor(82*tintVar).toString(16).padStart(2,'0')}${Math.floor(72*tintVar).toString(16).padStart(2,'0')}` as Color
        : `#${Math.floor(200*tintVar).toString(16).padStart(2,'0')}${Math.floor(184*tintVar).toString(16).padStart(2,'0')}${Math.floor(154*tintVar).toString(16).padStart(2,'0')}` as Color;
      
      instances.push({
        position: [center[0] + x + bw/2, center[1] + height/2 + blockHeight/2, center[2] + z + bd/2],
        scale: [bw, blockHeight, bd],
        tint,
      });
      nodeIds.push(`ceiling_${instanceId++}`);
    }
  }
  
  return { instances, nodeIds };
}
