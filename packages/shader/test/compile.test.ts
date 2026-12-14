import assert from "node:assert/strict";
import { test } from "node:test";
import {
  compileMaterial,
  compilePostPass,
  float,
  mix,
  mul,
  noise,
  position,
  sin,
  swizzle,
  time,
  uv,
  vec3,
} from "../src/index.ts";

test("compileMaterial emits custom_shader slots", () => {
  const h = swizzle(uv(), "y");
  const m = compileMaterial({
    color: mix(vec3(0.17, 0.22, 0.08), vec3(0.76, 0.7, 0.41), h),
    transmission: float(0.88),
    displace: mul(vec3(1, 0, 0.45), mul(float(0.04), mul(h, h))),
  });
  assert.ok(m.custom_shader.color?.includes("base="));
  assert.equal(m.custom_shader.transmission, "sg_t=0.88");
  assert.equal(m.transmission, 0.88);
  assert.ok(m.custom_shader.displace?.includes("disp="));
});

test("grass-like TSL port compiles", () => {
  const h = swizzle(uv(), "y");
  const m = compileMaterial({
    color: mix(vec3(0.17, 0.22, 0.08), vec3(0.44, 0.49, 0.2), h),
    emissive: mul(vec3(0.44, 0.49, 0.2), mul(float(0.2), h)),
    transmission: float(0.88),
    displace: mul(vec3(1, 0, 0.45), mul(float(0.04), sin(time()))),
  });
  assert.match(m.custom_shader.color!, /^base=/);
  assert.match(m.custom_shader.emissive!, /^emissive=/);
  assert.ok(m.custom_shader.displace?.includes("cs_time"));
});

test("compilePostPass assigns color", () => {
  const p = compilePostPass("haze", mix(vec3(1, 1, 1), vec3(0.9, 0.7, 0.5), float(0.2)), 10);
  assert.equal(p.name, "haze");
  assert.equal(p.order, 10);
  assert.match(p.wgsl, /^color=/);
});

test("noise and time emit builtins", () => {
  const m = compileMaterial({
    color: mix(vec3(0, 0, 0), vec3(1, 1, 1), noise(position())),
    alpha: float(1),
  });
  assert.ok(m.custom_shader.color?.includes("fract(sin(dot"));
  assert.equal(m.custom_shader.alpha, "opacity=1.0");
});
