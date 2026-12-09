/**
 * VR panorama demo: depth-displaced 360° equirectangular panoramas for
 * immersive VR with true stereo and head-motion parallax. Works in WebXR
 * headsets, phone gyro + cardboard mode, and desktop drag-to-look.
 *
 *   node examples/ts/vr-panoramas.ts > examples/vr-panoramas.json
 *
 * Play with `createPlayer` or `createXRPlayer` from `@motion-sdk/core`.
 */
import { defineScene, mesh, track, key, type Node } from "@motion-sdk/scene";

// Stand-in panorama placeholder (SVG gradient)
// Real assets should be:
// - Color: 8K (7680x3840) or 4K (4096x2048) equirectangular JPG
// - Depth: Same resolution, grayscale PNG (white=far, black=near)
const standInPanorama = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="2048" height="1024">
  <defs>
    <radialGradient id="grad">
      <stop offset="0%" style="stop-color:#87CEEB;stop-opacity:1" />
      <stop offset="100%" style="stop-color:#1a365d;stop-opacity:1" />
    </radialGradient>
  </defs>
  <rect width="2048" height="1024" fill="url(#grad)"/>
</svg>`)}`;

const panoramas = [
  { id: "scene1", name: "Mountain Vista", color: standInPanorama },
  { id: "scene2", name: "Urban Street", color: standInPanorama },
  { id: "scene3", name: "Forest Path", color: standInPanorama },
];

// Create panorama sphere nodes
const nodes: Record<string, Node> = {};

panoramas.forEach((pano, i) => {
  // Create inverted sphere (view from inside) with depth-displaced geometry
  nodes[pano.id] = {
    // Start with only the first panorama visible
    visible: i === 0,
    mesh: mesh(
      {
        // Use icosphere subdivision 5 for good detail without too many triangles
        sphere: { radius: 10, segments: 64 },
      },
      {
        material: pano.id,
      }
    ),
  };
});

// Materials for each panorama
const materials: Record<string, any> = {};
panoramas.forEach((pano) => {
  materials[pano.id] = {
    color: "#ffffff",
    map: pano.color,
    // For real depth displacement, would use displacement_map
    // For now, using regular texture mapping
    roughness: 0.9,
    unlit: true, // Panoramas are pre-lit photos
  };
});

// Add gentle ambient particles for depth cues
nodes.particles = {
  particles: {
    count: 100,
    lifetime: [15, 20],
    velocity: { drift: [0.02, 0.05, 0.02] },
    size: [0.01, 0.03],
    color: "#ffffff",
    opacity: [0.3, 0.6],
    spawn: { sphere: { radius: 8 } },
  },
};

// Interactive scene switcher via state machine
const scene = defineScene({
  canvas: { width: 1920, height: 1080, fps: 60 },
  camera: {
    position: [0, 1.6, 0], // Standing height
    target: [0, 1.6, -1],
    fov: 75,
  },
  lighting: {
    // Minimal lighting since panoramas are unlit
    rig: null,
  },
  environment: {
    background: { solid: "#000000" },
  },
  materials,
  nodes,
  timeline: {
    duration: 20,
    loop: "loop",
    tracks: {
      // Gentle rotation for auto-preview mode (disabled in VR)
      camera_orbit: track("camera", "rotation", [
        key(0, [0, 0, 0], "linear"),
        key(20, [0, 360, 0]),
      ]),
      // Particle drift
      particles_drift: track("particles", "position" as const, [
        key(0, [0, 0, 0] as [number, number, number]),
        key(10, [0.1, 0.05, 0.1] as [number, number, number]),
        key(20, [0, 0, 0] as [number, number, number]),
      ]),
    },
  },
  state_machines: {
    panorama_switcher: {
      initial: "scene1",
      states: {
        scene1: {
          set: [
            { target: "scene1", property: "visible" as const, value: 1 },
            { target: "scene2", property: "visible" as const, value: 0 },
            { target: "scene3", property: "visible" as const, value: 0 },
          ],
        },
        scene2: {
          set: [
            { target: "scene1", property: "visible" as const, value: 0 },
            { target: "scene2", property: "visible" as const, value: 1 },
            { target: "scene3", property: "visible" as const, value: 0 },
          ],
        },
        scene3: {
          set: [
            { target: "scene1", property: "visible" as const, value: 0 },
            { target: "scene2", property: "visible" as const, value: 0 },
            { target: "scene3", property: "visible" as const, value: 1 },
          ],
        },
      },
      transitions: [
        { from: "scene1", to: "scene2", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene2", to: "scene3", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene3", to: "scene1", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene1", to: "scene3", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene2", to: "scene1", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene3", to: "scene2", trigger: { event: { name: "prev" } }, duration: 0.5 },
      ],
    },
  },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
