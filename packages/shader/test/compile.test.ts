import assert from "node:assert/strict";
import { test } from "node:test";
import {
  add,
  compileMaterial,
  compilePostPass,
  dot,
  float,
  max,
  mix,
  mul,
  noise,
  normal,
  normalize,
  position,
  pow,
  sin,
  smoothstep,
  sunColor,
  sunDir,
  swizzle,
  time,
  uv,
  vec3,
  viewDir,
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

test("dual-lobe water glitter node graph assigns emissive", () => {
  const H = normalize(add(viewDir(), sunDir()));
  const nh = max(dot(normal(), H), float(0));
  const glitter = add(mul(pow(nh, float(900)), float(60)), mul(pow(nh, float(120)), float(1.2)));
  const m = compileMaterial({
    emissive: mul(sunColor(), mul(glitter, smoothstep(-0.02, 0.04, swizzle(sunDir(), "y")))),
  });
  assert.match(m.custom_shader.emissive!, /^emissive=/);
  assert.ok(m.custom_shader.emissive?.includes("cs_sun_color"));
  assert.ok(m.custom_shader.emissive?.includes("pow("));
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
