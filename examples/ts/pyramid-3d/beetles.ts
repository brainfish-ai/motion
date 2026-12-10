/**
 * Scarab beetle swarms for pyramid interior.
 * GPU instanced, boids steering, torch avoidance.
 */
import { deform, ellipsoid, merge, sweep, toMesh, translate, type Mesh, type V3 } from "@motion-sdk/scene/model";
import type { Vec3 } from "@motion-sdk/scene";

export interface BeetleInstance {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

/** Body length of a scarab, head to tail, in metres: a big one. */
export const SCARAB_LENGTH = 0.14;

/**
 * Procedural scarab, own work: two domed wing cases split down the back, a
 * rounded pronotum, a broad shovel head and six splayed legs, standing on
 * y = 0 with the head towards -z. Closed shells, so the torch has a curved
 * top to put its highlight on.
 */
export function createScarabMesh(length = SCARAB_LENGTH): Mesh {
  const k = length / 0.11;
  const shell = (rx: number, ry: number, rz: number, at: V3, belly: number, div: number) =>
    translate(
      deform(ellipsoid(rx * k, ry * k, rz * k, div), ([x, y, z]) => [x, y < 0 ? y * belly : y, z]),
      [at[0] * k, at[1] * k, at[2] * k],
    );
  const elytra = [-1, 1].map((s) => shell(0.021, 0.022, 0.044, [s * 0.0122, 0.024, 0.016], 0.35, 4));
  const pronotum = shell(0.029, 0.017, 0.02, [0, 0.023, -0.031], 0.4, 4);
  const head = shell(0.024, 0.007, 0.015, [0, 0.014, -0.056], 0.5, 3);
  // Short stout legs, coxa under the body and foot on the ground: the
  // front pair are broad digging spades reaching forward, the back pair
  // trail. [z at the hip, forward reach, sideways reach, half width, half depth]
  const legs = [-1, 1].flatMap((s) =>
    ([
      [-0.032, -0.024, 0.044, 0.0055, 0.0028],
      [-0.006, 0.006, 0.05, 0.0038, 0.003],
      [0.016, 0.036, 0.048, 0.0038, 0.003],
    ] as const).map(([z, reach, side, w, d]) =>
      sweep(
        [[w * k, 0], [0, d * k], [-w * k, 0], [0, -d * k]],
        [
          [s * 0.012 * k, 0.013 * k, z * k],
          [s * side * 0.62 * k, 0.02 * k, (z + reach * 0.45) * k],
          [s * side * k, 0.0025 * k, (z + reach) * k],
        ],
        { caps: true },
      ),
    ),
  );
  return toMesh(merge(...elytra, pronotum, head, ...legs), { crease: 70 });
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
  // Near-black bronze under a clear lacquer: dark against the lit floor,
  // with the torch's highlight riding along each wing case. A dielectric:
  // a metal this dark would reflect even less.
  return {
    color: "#1c1209" as const,
    roughness: 0.28,
    metalness: 0,
    specular: 1,
    clearcoat: 1,
    clearcoat_roughness: 0.18,
    // A faint warm rim along the edge of the dome, outlining the shell
    // against the floor without lifting it off black.
    sheen: 0.25,
    sheen_color: "#d9a066" as const,
    sheen_roughness: 0.3,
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
