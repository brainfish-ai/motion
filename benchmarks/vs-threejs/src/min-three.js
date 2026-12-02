// Minimal app: one lit, spinning cube. Bundle-size probe (classic or webgpu build via alias).
import { BoxGeometry, DirectionalLight, Mesh, MeshStandardMaterial, PerspectiveCamera, Scene, AmbientLight } from "three";
import * as T from "three";
const canvas = document.querySelector("canvas");
const R = T.WebGPURenderer ?? T.WebGLRenderer;
const renderer = new R({ canvas, antialias: true });
const scene = new Scene(), camera = new PerspectiveCamera(40, 16 / 9, 0.1, 100);
camera.position.set(0, 0, 5);
const cube = new Mesh(new BoxGeometry(1, 1, 1), new MeshStandardMaterial({ color: "#4f8ef7", roughness: 0.3 }));
scene.add(cube, new AmbientLight("#ffffff", 0.4), new DirectionalLight("#ffffff", 2));
renderer.setSize(960, 540, false);
renderer.setAnimationLoop((t) => { cube.rotation.y = t / 1000; renderer.render(scene, camera); window.__ready = true; });
