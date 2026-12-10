/**
 * Procedural geometry for the Great Pyramid interior: individual limestone
 * and granite blocks with joints, bevels and slight offsets for realism.
 * Not textured boxes — real masonry.
 */
import { merge, modelMesh, transform, translation, type Mesh, type Poly } from "@motion-sdk/scene/model";

type Vec3 = [number, number, number];
import type { Node } from "@motion-sdk/scene";

const D2R = Math.PI / 180;

/** Seed-based deterministic random (xorshift32) */
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return ((state >>> 0) / 0xffffffff);
  };
}

/** Calculate face normal from three vertices */
function faceNormal(a: Vec3, b: Vec3, c: Vec3): Vec3 {
  // Cross product of (b-a) and (c-a)
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
  const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
  return [nx / len, ny / len, nz / len];
}

/** Create a bevelled box mesh with slight randomness */
function block(
  size: Vec3,
  bevel: number,
  seed: number
): Mesh {
  const [w, h, d] = size;
  const rng = seededRandom(seed);
  const o = bevel; // offset for bevels
  
  // Slight random variations
  const jitter = 0.001;
  const j = () => (rng() - 0.5) * jitter;
  
  // Core vertices (8 corners, bevelled inward)
  const v: Array<[number, number, number]> = [
    // Bottom face (y = -h/2)
    [-w/2+o+j(), -h/2+o+j(), -d/2+o+j()], // 0
    [ w/2-o+j(), -h/2+o+j(), -d/2+o+j()], // 1
    [ w/2-o+j(), -h/2+o+j(),  d/2-o+j()], // 2
    [-w/2+o+j(), -h/2+o+j(),  d/2-o+j()], // 3
    // Top face (y = h/2)
    [-w/2+o+j(),  h/2-o+j(), -d/2+o+j()], // 4
    [ w/2-o+j(),  h/2-o+j(), -d/2+o+j()], // 5
    [ w/2-o+j(),  h/2-o+j(),  d/2-o+j()], // 6
    [-w/2+o+j(),  h/2-o+j(),  d/2-o+j()], // 7
  ];
  
  // Faces with their normals
  const faceNormals: Array<[[number, number, number], number[]]> = [
    [[0, -1, 0], [0, 3, 2, 1]], // Bottom
    [[0, 1, 0], [4, 5, 6, 7]], // Top
    [[0, 0, -1], [0, 1, 5, 4]], // Front
    [[0, 0, 1], [2, 3, 7, 6]], // Back
    [[-1, 0, 0], [0, 4, 7, 3]], // Left
    [[1, 0, 0], [1, 2, 6, 5]], // Right
  ];
  
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  
  faceNormals.forEach(([normal, face]) => {
    const baseIdx = positions.length / 3;
    // Add vertices for this face
    face.forEach(vi => {
      positions.push(...v[vi]);
      normals.push(...normal);
    });
    // Triangulate quad: 0,1,2 and 0,2,3
    indices.push(baseIdx, baseIdx+1, baseIdx+2);
    indices.push(baseIdx, baseIdx+2, baseIdx+3);
  });
  
  return {
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    uvs: new Float32Array(0),
    indices: new Uint32Array(indices),
  };
}

/** Build a passage from individual blocks */
export function buildPassage(
  length: number,
  width: number,
  height: number,
  slope: number, // degrees, positive = up
  material: string,
  blockHeight: number = 0.5, // typical block height
  seed: number = 42
): Node[] {
  const rng = seededRandom(seed);
  const nodes: Node[] = [];
  const bevel = 0.003; // small bevel on each block
  
  const slopeRad = slope * D2R;
  const dz = blockHeight / Math.tan(Math.abs(slopeRad) + 0.01); // horizontal distance per course
  
  let nodeId = 0;
  
  // Build courses (horizontal layers)
  for (let y = 0; y < height; y += blockHeight) {
    const courseY = y;
    
    // Along the length
    for (let z = 0; z < length; z += dz) {
      const courseZ = z;
      const realY = courseY + courseZ * Math.tan(slopeRad);
      
      // Walls: left and right
      const wallDepth = 0.6; // depth of wall blocks
      
      // Left wall
      const leftW = wallDepth + rng() * 0.1;
      nodes.push({
        transform: { position: [-width/2 - wallDepth/2, realY + blockHeight/2, courseZ] },
        mesh: modelMesh(block([leftW, blockHeight, dz], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
      
      // Right wall
      const rightW = wallDepth + rng() * 0.1;
      nodes.push({
        transform: { position: [width/2 + wallDepth/2, realY + blockHeight/2, courseZ] },
        mesh: modelMesh(block([rightW, blockHeight, dz], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
      
      // Ceiling blocks
      if (courseY + blockHeight >= height - 0.01) {
        const ceilW = width + wallDepth * 2;
        nodes.push({
          transform: { position: [0, height + blockHeight/2, courseZ] },
          mesh: modelMesh(block([ceilW, blockHeight, dz], bevel, seed + nodeId++), {
            material,
            cast_shadows: true,
            receive_shadows: true,
          }),
        });
      }
    }
  }
  
  // Floor blocks
  for (let z = 0; z < length; z += dz) {
    const floorW = width + 1.2;
    nodes.push({
      transform: { position: [0, -blockHeight/2, z] },
      mesh: modelMesh(block([floorW, blockHeight, dz], bevel, seed + nodeId++), {
        material: "floor",
        cast_shadows: false,
        receive_shadows: true,
      }),
    });
  }
  
  return nodes;
}

/** Build the Grand Gallery with corbelled walls */
export function buildGrandGallery(
  length: number,
  material: string,
  seed: number = 100
): Node[] {
  const nodes: Node[] = [];
  const rng = seededRandom(seed);
  const bevel = 0.003;
  
  // Dimensions from Wikipedia
  const floorWidth = 2.1;
  const baseHeight = 1.0; // before corbelling starts
  const rampWidth = 0.5; // side ramps
  const channelWidth = 1.0; // central channel
  const totalHeight = 8.6;
  const corbelCount = 7;
  const slopeRad = 26.1 * D2R;
  
  const blockH = 0.5;
  const blockL = 1.2; // block length along gallery
  
  let nodeId = 0;
  
  // Build along the length
  for (let z = 0; z < length; z += blockL) {
    const realY = z * Math.tan(slopeRad);
    
    // Floor: ramps and central channel
    const floorY = realY - blockH/2;
    
    // Left ramp
    nodes.push({
      transform: { position: [-(channelWidth/2 + rampWidth/2), floorY, z] },
      mesh: modelMesh(block([rampWidth, blockH, blockL], bevel, seed + nodeId++), {
        material: "floor",
        cast_shadows: false,
        receive_shadows: true,
      }),
    });
    
    // Right ramp
    nodes.push({
      transform: { position: [(channelWidth/2 + rampWidth/2), floorY, z] },
      mesh: modelMesh(block([rampWidth, blockH, blockL], bevel, seed + nodeId++), {
        material: "floor",
        cast_shadows: false,
        receive_shadows: true,
      }),
    });
    
    // Corbelled courses
    for (let course = 0; course < corbelCount; course++) {
      const courseY = realY + baseHeight + course * (totalHeight - baseHeight) / corbelCount;
      const inset = course * 0.08; // each course steps in
      const courseW = floorWidth - inset * 2;
      const wallD = 0.6;
      const blockDepth = (totalHeight - baseHeight) / corbelCount + 0.1;
      
      // Left corbel
      nodes.push({
        transform: { position: [-(courseW/2 + wallD/2), courseY, z] },
        mesh: modelMesh(block([wallD, blockDepth, blockL], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
      
      // Right corbel
      nodes.push({
        transform: { position: [(courseW/2 + wallD/2), courseY, z] },
        mesh: modelMesh(block([wallD, blockDepth, blockL], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
    }
    
    // Ceiling
    const ceilY = realY + totalHeight + blockH/2;
    const ceilW = floorWidth - corbelCount * 0.08 * 2;
    nodes.push({
      transform: { position: [0, ceilY, z] },
      mesh: modelMesh(block([ceilW, blockH, blockL], bevel, seed + nodeId++), {
        material: "ceiling",
        cast_shadows: true,
        receive_shadows: true,
      }),
    });
  }
  
  return nodes;
}

/** Build the King's Chamber (simple rectangular room) */
export function buildKingsChamber(
  width: number,
  height: number,
  depth: number,
  material: string,
  seed: number = 200
): Node[] {
  const nodes: Node[] = [];
  const rng = seededRandom(seed);
  const bevel = 0.003;
  const blockH = 0.6; // granite blocks are bigger
  const wallD = 0.8;
  
  let nodeId = 0;
  
  // Floor
  for (let x = -width/2; x < width/2; x += 1.0) {
    for (let z = 0; z < depth; z += 1.0) {
      const bw = Math.min(1.0, width/2 - x + 0.01);
      const bd = Math.min(1.0, depth - z + 0.01);
      nodes.push({
        transform: { position: [x + bw/2, -blockH/2, z + bd/2] },
        mesh: modelMesh(block([bw, blockH, bd], bevel, seed + nodeId++), {
          material: "floor",
          cast_shadows: false,
          receive_shadows: true,
        }),
      });
    }
  }
  
  // Walls
  for (let y = 0; y < height; y += blockH) {
    // Front and back walls
    for (let x = -width/2; x < width/2; x += 1.0) {
      const bw = Math.min(1.0, width/2 - x + 0.01);
      
      nodes.push({
        transform: { position: [x + bw/2, y + blockH/2, -wallD/2] },
        mesh: modelMesh(block([bw, blockH, wallD], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
      
      nodes.push({
        transform: { position: [x + bw/2, y + blockH/2, depth + wallD/2] },
        mesh: modelMesh(block([bw, blockH, wallD], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
    }
    
    // Left and right walls
    for (let z = 0; z < depth; z += 1.0) {
      const bd = Math.min(1.0, depth - z + 0.01);
      
      nodes.push({
        transform: { position: [-width/2 - wallD/2, y + blockH/2, z + bd/2] },
        mesh: modelMesh(block([wallD, blockH, bd], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
      
      nodes.push({
        transform: { position: [width/2 + wallD/2, y + blockH/2, z + bd/2] },
        mesh: modelMesh(block([wallD, blockH, bd], bevel, seed + nodeId++), {
          material,
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
    }
  }
  
  // Ceiling
  for (let x = -width/2 - wallD; x < width/2 + wallD; x += 1.0) {
    for (let z = -wallD; z < depth + wallD; z += 1.0) {
      const bw = Math.min(1.0, width/2 + wallD - x + 0.01);
      const bd = Math.min(1.0, depth + wallD - z + 0.01);
      nodes.push({
        transform: { position: [x + bw/2, height + blockH/2, z + bd/2] },
        mesh: modelMesh(block([bw, blockH, bd], bevel, seed + nodeId++), {
          material: "ceiling",
          cast_shadows: true,
          receive_shadows: true,
        }),
      });
    }
  }
  
  // The coffer
  const cofferW = 0.98;
  const cofferH = 1.05;
  const cofferD = 2.28;
  nodes.push({
    transform: { position: [-width/2 + 1.5, cofferH/2, depth/2] },
    mesh: {
      geometry: { box: { size: [cofferD, cofferH, cofferW] } },
      material,
      cast_shadows: true,
      receive_shadows: true,
    },
  });
  
  return nodes;
}

/** Build exterior approach with pyramid */
export function buildExterior(material: string): Node[] {
  const nodes: Node[] = [];
  const bevel = 0.003;
  
  // Sand ground plane - large, visible
  nodes.push({
    transform: { position: [0, -0.5, 10], rotation: [-90, 0, 0] },
    mesh: {
      geometry: { plane: { size: [100, 100] } },
      material: "sand",
      cast_shadows: false,
      receive_shadows: true,
    },
  });
  
  // Pyramid structure - 4 faces, stepped construction
  // Base: ~30m wide, height: ~40m (filling 40-60% of frame from low angle)
  const pyramidBase = 30;
  const pyramidHeight = 40;
  const steps = 20; // Number of limestone courses
  
  for (let i = 0; i < steps; i++) {
    const y = i * (pyramidHeight / steps);
    const size = pyramidBase * (1 - i / steps);
    const stepHeight = pyramidHeight / steps;
    
    // Four faces of pyramid step
    const halfSize = size / 2;
    const nextHalfSize = pyramidBase * (1 - (i + 1) / steps) / 2;
    
    // North face (entrance side, toward positive z)
    if (i < 5) { // Lower steps only - entrance is here
      nodes.push({
        transform: { position: [0, y + stepHeight/2, halfSize] },
        mesh: {
          geometry: { box: { size: [size, stepHeight, 0.3] } },
          material,
          cast_shadows: true,
          receive_shadows: true,
        },
      });
    }
    
    // South face
    nodes.push({
      transform: { position: [0, y + stepHeight/2, -halfSize] },
      mesh: {
        geometry: { box: { size: [size, stepHeight, 0.3] } },
        material,
        cast_shadows: true,
        receive_shadows: true,
      },
    });
    
    // East face
    nodes.push({
      transform: { position: [halfSize, y + stepHeight/2, 0] },
      mesh: {
        geometry: { box: { size: [0.3, stepHeight, size] } },
        material,
        cast_shadows: true,
        receive_shadows: true,
      },
    });
    
    // West face
    nodes.push({
      transform: { position: [-halfSize, y + stepHeight/2, 0] },
      mesh: {
        geometry: { box: { size: [0.3, stepHeight, size] } },
        material,
        cast_shadows: true,
        receive_shadows: true,
      },
    });
  }
  
  // Entrance opening (dark doorway)
  nodes.push({
    transform: { position: [0, 2, pyramidBase/2 + 0.5] },
    mesh: {
      geometry: { box: { size: [2.5, 4, 1] } },
      material: "exterior",
      cast_shadows: false,
      receive_shadows: false,
    },
  });
  
  return nodes;
}
