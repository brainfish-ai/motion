// Lines/characters of scene code per scenario, Motion builder vs Three.js builder,
// non-blank non-comment lines, after formatting both files with prettier (printWidth 100).
import { readFileSync, writeFileSync } from "node:fs";
import { execSync } from "node:child_process";
const fmt = (f) => execSync(`npx --yes prettier@3 --print-width 100 ${f}`, { encoding: "utf8" });
const funcs = (src) => {
  const out = {}, lines = src.split("\n");
  let name = null, buf = [];
  for (const l of lines) {
    const m = l.match(/^(?:export )?(?:async )?function (\w+)|^const (\w+) = /);
    if (m && !l.startsWith(" ")) { if (name) out[name] = buf; name = m[1] ?? m[2]; buf = []; }
    if (name) buf.push(l);
  }
  if (name) out[name] = buf;
  return out;
};
const count = (ls) => { const c = ls.filter((l) => l.trim() && !/^\s*(\/\/|\*|\/\*)/.test(l)); return { lines: c.length, chars: c.join("\n").replace(/\s+/g, " ").length }; };
const M = funcs(fmt("src/motion-scenes.js")), T = funcs(fmt("src/three-scenes.js"));
const sum = (F, names) => names.reduce((a, n) => { const c = count(F[n] ?? []); return { lines: a.lines + c.lines, chars: a.chars + c.chars }; }, { lines: 0, chars: 0 });
const scen = {
  "cubes-instanced": [["base", "lights", "spin", "cubesInstanced"], ["persp", "baseScene", "addLights", "cubeMat", "cubesInstanced"]],
  "cubes-separate": [["base", "lights", "spin", "cubesSeparate"], ["persp", "baseScene", "addLights", "cubeMat", "cubesSeparate"]],
  pbr: [["base", "lights", "spin", "pbr"], ["persp", "baseScene", "addLights", "pbr"]],
  vector: [["base", "spin", "vector"], ["ortho", "baseScene", "vector"]],
  "crowd (rig walk)": [["crowd"], ["ortho", "baseScene", "makeCharacter", "walkClip", "crowd"]],
  "wall (agent edits)": [["base", "lights", "wall"], ["persp", "baseScene", "addLights", "cubeMat", "wall"]],
};
const res = {};
for (const [k, [m, t]] of Object.entries(scen)) res[k] = { motion: sum(M, m), three: sum(T, t), motionFns: m, threeFns: t };
// The single-soldier walk itself: examples/ts/rig-walk.ts (the agent-authored rig, incl. 23 lines of verify checks) is what crowd() copies.
const rw = count(fmt("../../examples/ts/rig-walk.ts").split("\n"));
res["crowd (rig walk)"].note = `Motion's crowd() copies examples/rig-walk.json, authored as examples/ts/rig-walk.ts (${rw.lines} lines incl. checks); that is the fair Motion count for the character. Three's character is a primitive capsule man.`;
res["crowd (rig walk)"].motionRigTs = rw;
writeFileSync("results/loc.json", JSON.stringify(res, null, 1));
for (const [k, v] of Object.entries(res)) console.log(k.padEnd(20), "motion", v.motion, "three", v.three);
