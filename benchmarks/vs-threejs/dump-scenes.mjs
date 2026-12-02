// Write every Motion scene the browser bench loads to scenes-out/*.json (for native renders and validation).
import * as M from "./src/motion-scenes.js";
import { writeFileSync } from "node:fs";
const all = {
  "cubes-instanced-1000": M.cubesInstanced(1000), "cubes-instanced-10000": M.cubesInstanced(10000), "cubes-instanced-50000": M.cubesInstanced(50000),
  "cubes-separate-1000": M.cubesSeparate(1000), "cubes-separate-10000": M.cubesSeparate(10000),
  pbr: M.pbr(), "vector-500": M.vector(500), "vector-2000": M.vector(2000), wall: M.wall(), "crowd-1": M.crowd(1), "crowd-20": M.crowd(20),
};
for (const [k, v] of Object.entries(all)) writeFileSync(`scenes-out/${k}.json`, JSON.stringify(v));
console.log(Object.keys(all).join(" "));
