import type { Camera, Shot } from "@motion-sdk/scene";

const shot = (name: string, duration: number, camera: Shot["camera"], to?: Shot["to"]): Shot =>
  to ? { name, duration, camera, to } : { name, duration, camera };

/** Five cameras from the world-taste valley template, scaled to our smaller land. */
export const valleyShots: Shot[] = [
  shot("hero", 4, { position: [-16, 3.4, 8], target: [20, 2.2, 78], fov: 42 }, { position: [-10, 3.5, 16] }),
  shot("wide", 3.5, { position: [-48, 42, -110], target: [18, 4, 70], fov: 40 }, { position: [-36, 40, -90] }),
  shot("meadow", 3.5, { position: [6, 2.2, -8], target: [18, 2.4, 36], fov: 40 }, { position: [10, 2.3, 0] }),
  shot("away", 3.25, { position: [20, 4.2, 40], target: [-24, 14, -90], fov: 44 }),
  shot("lake", 3.75, { position: [-8, 4.5, 36], target: [22, 0.6, 78], fov: 42 }, { position: [-8, 4.5, 46] }),
];

export const valleyCamera: Camera = { position: [-16, 3.4, 8], target: [20, 2.2, 78], fov: 42, far: 700 };

export const meadowShots: Shot[] = [
  shot("shore", 4.5, { position: [28, 2.4, 18], target: [8, -1.2, -12], fov: 50 }, { position: [24, 2.5, 14] }),
  shot("low", 4.0, { position: [22, 0.4, 8], target: [8, -2.2, -12], fov: 48 }),
  shot("hill", 3.5, { position: [-40, 14, 48], target: [8, 0, -8], fov: 42 }, { position: [-32, 13, 40] }),
];

export const meadowCamera: Camera = { position: [28, 2.4, 18], target: [8, -1.2, -12], fov: 50, far: 500 };
