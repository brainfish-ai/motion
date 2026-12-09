#!/usr/bin/env node
/**
 * Bake depth-displaced panorama meshes from depth maps.
 * 
 * Reads 16-bit depth PNGs (white=far, black=near) and generates GLB files
 * with displaced UV sphere geometry. Each vertex is pushed along its normal
 * based on the depth value, clamped to prevent sky explosion.
 * 
 * Usage: node scripts/bake-pano-mesh.mjs
 */

import { readFileSync, writeFileSync } from 'fs';
import { PNG } from 'pngjs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

// Configuration
const SEGMENTS_U = 256; // Longitude subdivisions
const SEGMENTS_V = 128; // Latitude subdivisions
const NEAR_DEPTH = 1.5; // Near clamp in meters
const FAR_DEPTH = 40.0; // Far clamp in meters (prevents sky explosion)
const MEDIAN_RADIUS = 2; // Median filter radius for smoothing
const STRETCH_THRESHOLD = 10.0; // Drop triangles with >10m edge length

const SCENES = [
  { id: 1, name: 'kings-chamber' },
  { id: 2, name: 'giza-night' },
  { id: 3, name: 'rainforest-canyon' },
  { id: 4, name: 'orbital-deck' },
];

/** Read 16-bit depth PNG and return normalized depth values [0,1] */
function readDepthMap(path) {
  const buffer = readFileSync(path);
  const png = PNG.sync.read(buffer);
  
  const width = png.width;
  const height = png.height;
  const depths = new Float32Array(width * height);
  
  // Read 16-bit grayscale (white=far, black=near)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      // Combine R and G channels for 16-bit value (PNG stores as RGBA)
      const val16 = (png.data[idx] << 8) | png.data[idx + 1];
      depths[y * width + x] = val16 / 65535.0;
    }
  }
  
  return { depths, width, height };
}

/** Sample depth map with bilinear interpolation */
function sampleDepth(depths, width, height, u, v) {
  // Wrap u horizontally, clamp v vertically
  u = (u % 1.0 + 1.0) % 1.0;
  v = Math.max(0, Math.min(1, v));
  
  const x = u * (width - 1);
  const y = v * (height - 1);
  
  const x0 = Math.floor(x);
  const x1 = Math.min(x0 + 1, width - 1);
  const y0 = Math.floor(y);
  const y1 = Math.min(y0 + 1, height - 1);
  
  const fx = x - x0;
  const fy = y - y0;
  
  const d00 = depths[y0 * width + x0];
  const d10 = depths[y0 * width + x1];
  const d01 = depths[y1 * width + x0];
  const d11 = depths[y1 * width + x1];
  
  const d0 = d00 * (1 - fx) + d10 * fx;
  const d1 = d01 * (1 - fx) + d11 * fx;
  
  return d0 * (1 - fy) + d1 * fy;
}

/** Apply 3x3 median filter to smooth depth spikes */
function medianFilter(depths, width, height) {
  const filtered = new Float32Array(depths.length);
  const window = [];
  
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      window.length = 0;
      
      for (let dy = -MEDIAN_RADIUS; dy <= MEDIAN_RADIUS; dy++) {
        for (let dx = -MEDIAN_RADIUS; dx <= MEDIAN_RADIUS; dx++) {
          const nx = (x + dx + width) % width; // Wrap horizontally
          const ny = Math.max(0, Math.min(height - 1, y + dy));
          window.push(depths[ny * width + nx]);
        }
      }
      
      window.sort((a, b) => a - b);
      filtered[y * width + x] = window[Math.floor(window.length / 2)];
    }
  }
  
  return filtered;
}

/** Generate UV sphere with depth displacement */
function generateDisplacedSphere(depthMap) {
  const { depths: rawDepths, width, height } = depthMap;
  
  // Smooth depth to avoid spikes
  console.log('  Applying median filter...');
  const depths = medianFilter(rawDepths, width, height);
  
  // Generate vertices
  console.log('  Generating vertices...');
  const positions = [];
  const normals = [];
  const uvs = [];
  const vertexMap = new Map(); // (u,v) -> vertex index
  
  for (let v = 0; v <= SEGMENTS_V; v++) {
    for (let u = 0; u <= SEGMENTS_U; u++) {
      const uu = u / SEGMENTS_U;
      const vv = v / SEGMENTS_V;
      
      // Sample depth and convert to radius
      const depth = sampleDepth(depths, width, height, uu, vv);
      const radius = NEAR_DEPTH + depth * (FAR_DEPTH - NEAR_DEPTH);
      
      // Spherical coordinates (inverted: view from inside)
      const theta = uu * Math.PI * 2; // Longitude
      const phi = vv * Math.PI; // Latitude
      
      const sinPhi = Math.sin(phi);
      const cosPhi = Math.cos(phi);
      const sinTheta = Math.sin(theta);
      const cosTheta = Math.cos(theta);
      
      // Position on sphere
      const x = -radius * sinPhi * cosTheta;
      const y = radius * cosPhi;
      const z = radius * sinPhi * sinTheta;
      
      // Normal (pointing inward for inverted sphere)
      const nx = -sinPhi * cosTheta;
      const ny = cosPhi;
      const nz = sinPhi * sinTheta;
      
      const idx = positions.length / 3;
      positions.push(x, y, z);
      normals.push(nx, ny, nz);
      uvs.push(uu, vv);
      vertexMap.set(`${u},${v}`, idx);
    }
  }
  
  // Generate indices with stretch rejection
  console.log('  Generating faces...');
  const indices = [];
  let droppedTriangles = 0;
  
  for (let v = 0; v < SEGMENTS_V; v++) {
    for (let u = 0; u < SEGMENTS_U; u++) {
      const i0 = vertexMap.get(`${u},${v}`);
      const i1 = vertexMap.get(`${u + 1},${v}`);
      const i2 = vertexMap.get(`${u},${v + 1}`);
      const i3 = vertexMap.get(`${u + 1},${v + 1}`);
      
      // Check triangle edge lengths for stretch rejection
      const checkTriangle = (a, b, c) => {
        const getPos = (i) => [positions[i*3], positions[i*3+1], positions[i*3+2]];
        const dist = (p1, p2) => Math.sqrt(
          (p1[0]-p2[0])**2 + (p1[1]-p2[1])**2 + (p1[2]-p2[2])**2
        );
        
        const pa = getPos(a), pb = getPos(b), pc = getPos(c);
        const dab = dist(pa, pb);
        const dbc = dist(pb, pc);
        const dca = dist(pc, pa);
        
        return Math.max(dab, dbc, dca) < STRETCH_THRESHOLD;
      };
      
      // Triangle 1
      if (checkTriangle(i0, i1, i2)) {
        indices.push(i0, i1, i2);
      } else {
        droppedTriangles++;
      }
      
      // Triangle 2
      if (checkTriangle(i1, i3, i2)) {
        indices.push(i1, i3, i2);
      } else {
        droppedTriangles++;
      }
    }
  }
  
  console.log(`  Dropped ${droppedTriangles} stretched triangles`);
  console.log(`  Final: ${positions.length/3} vertices, ${indices.length/3} faces`);
  
  return { positions, normals, uvs, indices };
}

/** Write geometry to GLB file */
function writeGLB(geometry, outputPath) {
  const { positions, normals, uvs, indices } = geometry;
  
  // Convert to typed arrays
  const positionsArray = new Float32Array(positions);
  const normalsArray = new Float32Array(normals);
  const uvsArray = new Float32Array(uvs);
  const indicesArray = new Uint16Array(indices);
  
  // Calculate bounds
  const bounds = {
    min: [Infinity, Infinity, Infinity],
    max: [-Infinity, -Infinity, -Infinity],
  };
  for (let i = 0; i < positionsArray.length; i += 3) {
    bounds.min[0] = Math.min(bounds.min[0], positionsArray[i]);
    bounds.min[1] = Math.min(bounds.min[1], positionsArray[i+1]);
    bounds.min[2] = Math.min(bounds.min[2], positionsArray[i+2]);
    bounds.max[0] = Math.max(bounds.max[0], positionsArray[i]);
    bounds.max[1] = Math.max(bounds.max[1], positionsArray[i+1]);
    bounds.max[2] = Math.max(bounds.max[2], positionsArray[i+2]);
  }
  
  // Build GLB binary chunks
  const posBuffer = positionsArray.buffer;
  const normBuffer = normalsArray.buffer;
  const uvBuffer = uvsArray.buffer;
  const indBuffer = indicesArray.buffer;
  
  // Align buffers to 4-byte boundaries
  const align = (size) => Math.ceil(size / 4) * 4;
  const totalBufferSize = align(posBuffer.byteLength) + align(normBuffer.byteLength) + 
                          align(uvBuffer.byteLength) + align(indBuffer.byteLength);
  
  // GLB structure
  const gltf = {
    asset: { version: '2.0', generator: 'motion-sdk bake-pano-mesh' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{
      primitives: [{
        attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 },
        indices: 3,
      }],
    }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: positionsArray.length / 3, type: 'VEC3', min: bounds.min, max: bounds.max },
      { bufferView: 1, componentType: 5126, count: normalsArray.length / 3, type: 'VEC3' },
      { bufferView: 2, componentType: 5126, count: uvsArray.length / 2, type: 'VEC2' },
      { bufferView: 3, componentType: 5123, count: indicesArray.length, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBuffer.byteLength },
      { buffer: 0, byteOffset: align(posBuffer.byteLength), byteLength: normBuffer.byteLength },
      { buffer: 0, byteOffset: align(posBuffer.byteLength) + align(normBuffer.byteLength), byteLength: uvBuffer.byteLength },
      { buffer: 0, byteOffset: align(posBuffer.byteLength) + align(normBuffer.byteLength) + align(uvBuffer.byteLength), byteLength: indBuffer.byteLength },
    ],
    buffers: [{ byteLength: totalBufferSize }],
  };
  
  const jsonStr = JSON.stringify(gltf);
  const jsonBuf = Buffer.from(jsonStr);
  const jsonLen = align(jsonBuf.length);
  const jsonChunk = Buffer.alloc(jsonLen, 0x20); // Pad JSON with spaces (glTF spec requirement)
  jsonBuf.copy(jsonChunk);
  
  // Binary chunk
  const binChunk = Buffer.alloc(totalBufferSize);
  let offset = 0;
  Buffer.from(posBuffer).copy(binChunk, offset);
  offset = align(posBuffer.byteLength);
  Buffer.from(normBuffer).copy(binChunk, offset);
  offset += align(normBuffer.byteLength);
  Buffer.from(uvBuffer).copy(binChunk, offset);
  offset += align(uvBuffer.byteLength);
  Buffer.from(indBuffer).copy(binChunk, offset);
  
  // GLB file format
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546C67, 0); // 'glTF'
  header.writeUInt32LE(2, 4); // version
  header.writeUInt32LE(12 + 8 + jsonLen + 8 + binChunk.length, 8); // total length
  
  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonLen, 0);
  jsonHeader.writeUInt32LE(0x4E4F534A, 4); // 'JSON'
  
  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunk.length, 0);
  binHeader.writeUInt32LE(0x004E4942, 4); // 'BIN\0'
  
  const glb = Buffer.concat([header, jsonHeader, jsonChunk, binHeader, binChunk]);
  
  writeFileSync(outputPath, glb);
  console.log(`  Wrote ${(glb.length / 1024).toFixed(1)}KB to ${outputPath}`);
}

/** Main */
async function main() {
  console.log('Baking depth-displaced panorama meshes...\n');
  
  for (const scene of SCENES) {
    console.log(`Scene ${scene.id}: ${scene.name}`);
    
    const depthPath = join(ROOT, 'apps/playground/public/panoramas', `panorama_depth_0${scene.id}.png`);
    const outputPath = join(ROOT, 'apps/playground/public/panoramas', `panorama_mesh_0${scene.id}.glb`);
    
    console.log(`  Reading depth map: ${depthPath}`);
    const depthMap = readDepthMap(depthPath);
    
    const geometry = generateDisplacedSphere(depthMap);
    writeGLB(geometry, outputPath);
    
    console.log('');
  }
  
  console.log('Done! Generated displaced mesh GLBs ready for runtime loading.');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
});
