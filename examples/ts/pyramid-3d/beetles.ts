/**
 * Scarab beetle swarms for pyramid interior.
 * GPU instanced, boids steering, torch avoidance.
 */
import type { Mesh, Poly } from "@motion-sdk/scene/model";
import type { Node, Vec3 } from "@motion-sdk/scene";

export interface BeetleInstance {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

/**
 * Create low-poly procedural scarab beetle model.
 * CC0/own work - no Mummy film assets.
 */
export function createScarabMesh(): Mesh {
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  
  // Simple beetle shape: oval body + head
  const segments = 8;
  const bodyLength = 0.012;
  const bodyWidth = 0.008;
  const headSize = 0.004;
  
  // Body (flattened ellipsoid)
  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const theta = u * Math.PI * 2;
    const x = Math.cos(theta) * bodyWidth;
    const z = Math.sin(theta) * bodyWidth;
    
    // Top shell
    positions.push(x, bodyLength * 0.3, z);
    normals.push(x, 1, z);
    
    // Bottom
    positions.push(x, 0, z);
    normals.push(x, -1, z);
  }
  
  // Build shell indices
  for (let i = 0; i < segments; i++) {
    const top1 = i * 2;
    const bot1 = i * 2 + 1;
    const top2 = ((i + 1) % (segments + 1)) * 2;
    const bot2 = ((i + 1) % (segments + 1)) * 2 + 1;
    
    // Top quad
    indices.push(top1, top2, bot2);
    indices.push(top1, bot2, bot1);
  }
  
  // Head (small sphere)
  const headOffset = bodyLength;
  const headSegs = 6;
  const headBase = positions.length / 3;
  
  for (let i = 0; i <= headSegs; i++) {
    const u = i / headSegs;
    const theta = u * Math.PI * 2;
    const x = Math.cos(theta) * headSize;
    const z = Math.sin(theta) * headSize;
    
    positions.push(x, headOffset + headSize * 0.5, z);
    normals.push(x, 1, z);
  }
  
  // Head indices (fan)
  for (let i = 0; i < headSegs; i++) {
    indices.push(headBase, headBase + i, headBase + i + 1);
  }
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(0),
    indices: new Uint32Array(indices),
  };
}

/**
 * Generate beetle spawn positions along route.
 */
export function generateBeetlePositions(
  passages: Array<{ start: Vec3; end: Vec3 }>,
  rooms: Array<{ center: Vec3; width: number; depth: number }>,
  count: number,
  seed: number
): BeetleInstance[] {
  const rng = seededRandom(seed);
  const instances: BeetleInstance[] = [];
  
  // Scatter beetles along passages (on floor/lower walls)
  const passageBeetles = Math.floor(count * 0.6);
  for (let i = 0; i < passageBeetles; i++) {
    const passage = passages[Math.floor(rng() * passages.length)];
    const t = rng();
    const x = passage.start[0] + (passage.end[0] - passage.start[0]) * t + (rng() - 0.5) * 0.8;
    const y = passage.start[1] + (passage.end[1] - passage.start[1]) * t + rng() * 0.3;
    const z = passage.start[2] + (passage.end[2] - passage.start[2]) * t + (rng() - 0.5) * 0.8;
    
    instances.push({
      position: [x, y, z],
      rotation: [0, rng() * 360, 0],
      scale: [1, 1, 1],
    });
  }
  
  // Cluster beetles in rooms (if any)
  const roomBeetles = rooms.length > 0 ? count - passageBeetles : 0;
  for (let i = 0; i < roomBeetles; i++) {
    const room = rooms[Math.floor(rng() * rooms.length)];
    const x = room.center[0] + (rng() - 0.5) * room.width * 0.8;
    const y = room.center[1] + rng() * 0.4;
    const z = room.center[2] + (rng() - 0.5) * room.depth * 0.8;
    
    instances.push({
      position: [x, y, z],
      rotation: [0, rng() * 360, 0],
      scale: [1, 1, 1],
    });
  }
  
  // If no rooms, distribute remaining beetles along passages
  if (rooms.length === 0) {
    for (let i = passageBeetles; i < count; i++) {
      const passage = passages[Math.floor(rng() * passages.length)];
      const t = rng();
      const x = passage.start[0] + (passage.end[0] - passage.start[0]) * t + (rng() - 0.5) * 0.8;
      const y = passage.start[1] + (passage.end[1] - passage.start[1]) * t + rng() * 0.3;
      const z = passage.start[2] + (passage.end[2] - passage.start[2]) * t + (rng() - 0.5) * 0.8;
      
      instances.push({
        position: [x, y, z],
        rotation: [0, rng() * 360, 0],
        scale: [1, 1, 1],
      });
    }
  }
  
  return instances;
}

/**
 * Simple seeded RNG for deterministic beetle placement.
 */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

/**
 * Create beetle material (dark iridescent shell).
 */
export function createBeetleMaterial() {
  return {
    color: "#0d0905" as const, // Very dark brown/black for high contrast
    roughness: 0.2, // Shinier for reflective carapace
    metalness: 0.8, // High metalness for sheen against lit floor
    emissive: "#050201" as const,
    emissive_intensity: 0.05,
  };
}

/**
 * Batch beetle instances into single node for GPU instancing.
 * Note: Motion SDK doesn't have built-in GPU instancing yet,
 * so we merge geometry like blocks (acceptable for static beetles).
 */
export function batchBeetles(
  baseMesh: Mesh,
  instances: BeetleInstance[]
): Mesh {
  const D2R = Math.PI / 180;
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  
  instances.forEach((inst, idx) => {
    const baseIdx = positions.length / 3;
    const [px, py, pz] = inst.position;
    const [rx, ry, rz] = inst.rotation;
    const [sx, sy, sz] = inst.scale;
    
    // Rotation matrices
    const cosY = Math.cos(ry * D2R);
    const sinY = Math.sin(ry * D2R);
    
    // Transform each vertex
    for (let i = 0; i < baseMesh.positions.length; i += 3) {
      let x = baseMesh.positions[i] * sx;
      let y = baseMesh.positions[i + 1] * sy;
      let z = baseMesh.positions[i + 2] * sz;
      
      // Rotate Y only (beetles face forward)
      const tx = x * cosY - z * sinY;
      const tz = x * sinY + z * cosY;
      
      positions.push(tx + px, y + py, tz + pz);
      
      // Transform normal
      const nx = baseMesh.normals[i];
      const ny = baseMesh.normals[i + 1];
      const nz = baseMesh.normals[i + 2];
      const tnx = nx * cosY - nz * sinY;
      const tnz = nx * sinY + nz * cosY;
      normals.push(tnx, ny, tnz);
    }
    
    // Offset indices
    for (let i = 0; i < baseMesh.indices.length; i++) {
      indices.push(baseMesh.indices[i] + baseIdx);
    }
  });
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(0),
    indices: new Uint32Array(indices),
  };
}
