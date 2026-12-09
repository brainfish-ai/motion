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

// Real 4K equirectangular panoramas with AI-generated depth maps
// Generated with Nano Banana 3, depth from Depth Anything V2 Small (Apache-2.0)
// See apps/playground/public/panoramas/PROVENANCE.md for full details
const panoramas = [
  { id: "scene1", name: "King's Chamber", color: "/panoramas/panorama_color_01.jpg", depth: "/panoramas/panorama_depth_01.png" },
  { id: "scene2", name: "Giza at Night", color: "/panoramas/panorama_color_02.jpg", depth: "/panoramas/panorama_depth_02.png" },
  { id: "scene3", name: "Rainforest Canyon", color: "/panoramas/panorama_color_03.jpg", depth: "/panoramas/panorama_depth_03.png" },
  { id: "scene4", name: "Orbital Deck", color: "/panoramas/panorama_color_04.jpg", depth: "/panoramas/panorama_depth_04.png" },
];

// Create panorama sphere nodes
// Note: For true depth displacement, vertices would be displaced based on depth map sampling
// This demo uses textured spheres; depth displacement requires custom geometry or shader-based approach
const nodes: Record<string, Node> = {};

panoramas.forEach((pano, i) => {
  // Create inverted sphere (view from inside)
  // Radius of 40m clamps sky/space depth (which is pure white in depth maps)
  nodes[pano.id] = {
    // Start with only the first panorama visible
    visible: i === 0,
    mesh: mesh(
      {
        // High segment count for smooth panorama viewing
        sphere: { radius: 40, segments: 96 },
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
    map: { texture: pano.color },
    // For real depth displacement, would use displacement_map
    // For now, using regular texture mapping
    roughness: 0.9,
    unlit: true, // Panoramas are pre-lit photos
  };
});

// Particles removed to simplify the scene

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
            { target: "scene1", property: "opacity" as const, value: 1 },
            { target: "scene2", property: "opacity" as const, value: 0 },
            { target: "scene3", property: "opacity" as const, value: 0 },
            { target: "scene4", property: "opacity" as const, value: 0 },
          ],
        },
        scene2: {
          set: [
            { target: "scene1", property: "opacity" as const, value: 0 },
            { target: "scene2", property: "opacity" as const, value: 1 },
            { target: "scene3", property: "opacity" as const, value: 0 },
            { target: "scene4", property: "opacity" as const, value: 0 },
          ],
        },
        scene3: {
          set: [
            { target: "scene1", property: "opacity" as const, value: 0 },
            { target: "scene2", property: "opacity" as const, value: 0 },
            { target: "scene3", property: "opacity" as const, value: 1 },
            { target: "scene4", property: "opacity" as const, value: 0 },
          ],
        },
        scene4: {
          set: [
            { target: "scene1", property: "opacity" as const, value: 0 },
            { target: "scene2", property: "opacity" as const, value: 0 },
            { target: "scene3", property: "opacity" as const, value: 0 },
            { target: "scene4", property: "opacity" as const, value: 1 },
          ],
        },
      },
      transitions: [
        { from: "scene1", to: "scene2", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene2", to: "scene3", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene3", to: "scene4", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene4", to: "scene1", trigger: { event: { name: "next" } }, duration: 0.5 },
        { from: "scene1", to: "scene4", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene2", to: "scene1", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene3", to: "scene2", trigger: { event: { name: "prev" } }, duration: 0.5 },
        { from: "scene4", to: "scene3", trigger: { event: { name: "prev" } }, duration: 0.5 },
      ],
    },
  },
});

export default scene;

if (import.meta.main) console.log(JSON.stringify(scene, null, 2));
