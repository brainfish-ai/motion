/**
 * Collision audit: scripted, seeded scenarios that measure how the car and
 * pedestrian collisions behave. Pure simulation (no browser), so a run is
 * reproducible from its seed and input log.
 *
 *   npm run audit -w @motion-sdk/city-game -- out/audit.json
 *
 * Geometry is measured independently of the collider: a car is its drawn mesh
 * (a 2.0 x 4.4 m box, see scene.ts), so "penetration" means how far the
 * visible car sinks into something visible.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { BLOCK, N, ROAD, SIZE, WALK, generateCity, type Rect } from "../src/city";
import { Game } from "../src/game";
import { ENTER, BRAKE, DOWN, LEFT, RIGHT, UP, type Sample } from "../src/input";
import { CAR, collideCars, makeCar, speed, stepCar, type Car } from "../src/physics";
import { autopilot } from "../src/autopilot";
import { ROUTES } from "../src/routes";
import { Rng } from "../src/rng";

/** Drawn car mesh half extents (scene.ts: body 2.0 x 4.4). */
const HW = 1.0;
const HL = 2.2;

const city = generateCity(2026);
const open = { ...city, cells: new Map() };
const r3 = (v: number) => Math.round(v * 1000) / 1000;

function place(c: Car, x: number, z: number, h: number, v = 0): Car {
  Object.assign(c, { x, z, h, vx: Math.sin(h) * v, vz: Math.cos(h) * v, w: 0, active: true, health: 100, wrecked: 0, throttle: 0, steer: 0, handbrake: false, driver: "player" });
  return c;
}

/** SAT depth of the drawn car box inside an axis-aligned rectangle (0 when apart). */
function obbRect(c: Car, r: Rect): number {
  const fx = Math.sin(c.h), fz = Math.cos(c.h), rx = -fz, rz = fx;
  const hx = (r.x1 - r.x0) / 2, hz = (r.z1 - r.z0) / 2;
  const dx = (r.x0 + r.x1) / 2 - c.x, dz = (r.z0 + r.z1) / 2 - c.z;
  let min = Infinity;
  for (const [ax, az] of [[1, 0], [0, 1], [fx, fz], [rx, rz]]) {
    const pc = HL * Math.abs(fx * ax + fz * az) + HW * Math.abs(rx * ax + rz * az);
    const pr = hx * Math.abs(ax) + hz * Math.abs(az);
    const o = pc + pr - Math.abs(dx * ax + dz * az);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

function obbObb(a: Car, b: Car): number {
  const axes = [[Math.sin(a.h), Math.cos(a.h)], [-Math.cos(a.h), Math.sin(a.h)], [Math.sin(b.h), Math.cos(b.h)], [-Math.cos(b.h), Math.sin(b.h)]];
  const dx = b.x - a.x, dz = b.z - a.z;
  let min = Infinity;
  for (const [ax, az] of axes) {
    const rad = (c: Car) => HL * Math.abs(Math.sin(c.h) * ax + Math.cos(c.h) * az) + HW * Math.abs(-Math.cos(c.h) * ax + Math.sin(c.h) * az);
    const o = rad(a) + rad(b) - Math.abs(dx * ax + dz * az);
    if (o <= 0) return 0;
    min = Math.min(min, o);
  }
  return min;
}

/** Deepest drawn-car penetration into the city's solids (including the edge walls). */
function worldPen(c: Car, where = city): number {
  let m = 0;
  const near = new Set<Rect>();
  for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) for (const s of where.cells.get(((Math.floor(c.x / BLOCK) + dx) + 4) * 1000 + (Math.floor(c.z / BLOCK) + dz) + 4) ?? []) near.add(s);
  for (const s of near) m = Math.max(m, obbRect(c, s));
  return m;
}

const out: Record<string, unknown> = {};
const section = (name: string, data: unknown) => {
  out[name] = data;
  console.log(`\n== ${name}\n${JSON.stringify(data, null, 1).slice(0, 2600)}`);
};

// ---------------------------------------------------------------- 1. tunnelling
{
  const res: Record<string, unknown> = {};
  const things = [
    ...city.booths.map(([x, z], i) => ({ name: `booth${i}`, x, z, hw: 0.55 })),
    ...city.trees.slice(0, 40).map((t, i) => ({ name: `tree${i}`, x: t.x, z: t.z, hw: 0.4 })),
  ];
  const thinCity = { ...open, cells: new Map<number, Rect[]>() };
  for (const speedMS of [36, 60, 100]) {
    let runs = 0, through = 0, slidPast = 0;
    const examples: unknown[] = [];
    for (const t of things)
      for (let off = -1.2; off <= 1.2001; off += 0.3)
        for (const dirI of [0, 1, 2, 3]) {
          // one isolated thin solid in open ground
          const rect = { x0: t.x - t.hw, z0: t.z - t.hw, x1: t.x + t.hw, z1: t.z + t.hw };
          const cells = new Map<number, Rect[]>();
          const cx = Math.floor(t.x / BLOCK), cz = Math.floor(t.z / BLOCK);
          for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) cells.set((cx + a + 4) * 1000 + (cz + b + 4), [rect]);
          const where = { ...thinCity, cells };
          const h = (dirI * Math.PI) / 2;
          const fx = Math.sin(h), fz = Math.cos(h);
          const c = place(makeCar(0, "c", false), t.x - fx * 30 - fz * off, t.z - fz * 30 + fx * off, h, speedMS);
          let passed = false, slid = false, maxPen = 0, centreInside = false;
          for (let i = 0; i < 180; i++) {
            c.throttle = 1;
            stepCar(c, where, speedMS);
            maxPen = Math.max(maxPen, obbRect(c, rect));
            if (c.x > rect.x0 && c.x < rect.x1 && c.z > rect.z0 && c.z < rect.z1) centreInside = true;
            if ((c.x - t.x) * fx + (c.z - t.z) * fz > 2.5) slid = true;
          }
          runs++;
          if (maxPen > 0.5) passed = true;
          if (slid && !passed && !centreInside) slidPast++;
          if (passed || centreInside) { through++; if (examples.length < 3) examples.push({ thing: t.name, off: r3(off), dir: dirI, finalX: r3(c.x), finalZ: r3(c.z), maxDrawnPen: r3(maxPen), centreInside }); }
        }
    res[`staticAt${speedMS}ms`] = { runs, tunnelled: through, slidPastWithoutOverlap: slidPast, examples };
  }
  // car vs car head on
  for (const speedMS of [36, 72, 100]) {
    let runs = 0, through = 0, swaps = 0;
    const examples: unknown[] = [];
    for (let off = 0; off <= 2.01; off += 0.25) {
      const a = place(makeCar(0, "a", false), 200 + off, 150, 0, speedMS);
      const b = place(makeCar(1, "b", false), 200, 250, Math.PI, speedMS);
      let passed = false, firstSwap = -1, maxOverlap = 0;
      for (let i = 0; i < 240; i++) {
        a.throttle = b.throttle = 1;
        stepCar(a, open, speedMS); stepCar(b, open, speedMS);
        collideCars(a, b);
        maxOverlap = Math.max(maxOverlap, obbObb(a, b));
        if (a.z > b.z + 1 && !passed) { passed = true; firstSwap = i; }
      }
      runs++;
      if (passed) swaps++;
      if (maxOverlap > 0.5) { through++; if (examples.length < 3) examples.push({ lateralOffset: off, swappedAtTick: firstSwap, aZ: r3(a.z), bZ: r3(b.z), maxOverlapDuring: r3(maxOverlap) }); }
    }
    res[`headOnAt${speedMS}msEach`] = { runs, interpenetratedOver50cm: through, swappedOrderBySliding: swaps, examples };
  }
  section("1_tunnelling", res);
}

// ---------------------------------------------------------------- 2. wall scrape / sticking
{
  const b = city.buildings.filter((q) => q.x1 - q.x0 > 25 && q.z1 - q.z0 > 25)[0];
  const res: Record<string, unknown> = { wall: b };
  const trials: unknown[] = [];
  for (const [angleDeg, steerIn] of [[3, 0], [8, 0], [15, 0], [30, 0], [0, 0.3], [0, 1]] as const) {
    const ang = (angleDeg * Math.PI) / 180;
    // Wall face is x = b.x0 (we approach from the west, heading roughly +z with a lean into the wall).
    const h = ang; // heading: +z rotated toward +x
    const startX = b.x0 - 1.6 - Math.sin(ang) * 12;
    const c = place(makeCar(0, "c", false), startX, b.z0 + 2, h, 22);
    let toggles = 0, wasIn = false, contactTicks = 0, vMin = 99, wMax = 0, flips = 0, lastSide = 0, maxPen = 0, dmg0 = c.health;
    const z0 = c.z;
    let vAtContact = 0;
    const samples: unknown[] = [];
    for (let i = 0; i < 240; i++) {
      c.throttle = 1;
      c.steer = -steerIn; // steer toward +x (right is -x for heading +z)
      stepCar(c, city);
      if (c.impact > 0) { if (!contactTicks) vAtContact = speed(c); contactTicks++; }
      if ((c.impact > 0) !== wasIn) { toggles++; wasIn = c.impact > 0; }
      const pen = worldPen(c);
      maxPen = Math.max(maxPen, pen);
      if (contactTicks) { vMin = Math.min(vMin, speed(c)); wMax = Math.max(wMax, Math.abs(c.w)); }
      const side = Math.sign(c.vx - 0.0);
      if (contactTicks && side !== lastSide && lastSide !== 0) flips++;
      lastSide = side || lastSide;
      if (i % 40 === 0 || i === 239) samples.push({ t: r3(i / 60), x: r3(c.x), z: r3(c.z), h: r3(c.h), spd: r3(speed(c)) });
      if (c.z > b.z1 - 3) break;
    }
    trials.push({ approachDeg: angleDeg, steerIntoWall: steerIn, speedAtFirstContact: r3(vAtContact), contactTicks, contactOnOffToggles: toggles, minSpeedWhileTouching: r3(vMin === 99 ? 0 : vMin), speedAtEnd: r3(speed(c)), metresAlongWall: r3(c.z - z0), maxDrawnBoxPenetration: r3(maxPen), maxYawRate: r3(wMax), health: r3(c.health), headingEnd: r3(c.h), samples });
  }
  res.trials = trials;
  section("2_wall_scrape", res);
}

// ---------------------------------------------------------------- 3. corner / gap snagging
{
  // Flush neighbours with a 2 m gap in the same block (the generator's `g = 1` each side).
  const gaps: { a: any; b: any; axis: "x" | "z" }[] = [];
  for (const a of city.buildings)
    for (const b of city.buildings) {
      if (a === b) continue;
      if (Math.abs(b.x0 - a.x1 - 2) < 1e-6 && Math.abs(a.z0 - b.z0) < 1e-6) gaps.push({ a, b, axis: "x" });
      if (Math.abs(b.z0 - a.z1 - 2) < 1e-6 && Math.abs(a.x0 - b.x0) < 1e-6) gaps.push({ a, b, axis: "z" });
    }
  const res: Record<string, unknown> = { gapsInCity: gaps.length };
  const onStreet = (bd: any) => city.blocks.some((bk) => Math.abs(bk.lot.x0 - bd.x0) < 1e-6 && bd.z0 >= bk.lot.z0 - 1e-6 && bd.z1 <= bk.lot.z1 + 1e-6);
  const g = gaps.find((q) => q.axis === "z" && onStreet(q.a) && onStreet(q.b));
  if (g) {
    // Drive along the street-side face (x = a.x0) heading +z, grazing it, across the 2 m gap.
    const trials: unknown[] = [];
    for (const lateral of [1.6, 1.3, 1.1, 1.0]) {
      const c = place(makeCar(0, "c", false), g.a.x0 - lateral, g.a.z1 - 12, 0, 18);
      let vMin = 99, wMax = 0, maxPen = 0, hMax = 0;
      const start = speed(c);
      for (let i = 0; i < 80; i++) {
        c.throttle = 1;
        stepCar(c, city);
        vMin = Math.min(vMin, speed(c)); wMax = Math.max(wMax, Math.abs(c.w)); hMax = Math.max(hMax, Math.abs(c.h)); maxPen = Math.max(maxPen, worldPen(c));
        if (c.z > g.b.z1 + 5) break;
      }
      trials.push({ lateralFromFaceToCentre: lateral, startSpeed: start, minSpeed: r3(vMin), maxYawRate: r3(wMax), maxHeadingDev: r3(hMax), maxDrawnBoxPenetration: r3(maxPen) });
    }
    res.alongFaceAcrossGap = { gapAt: { x: g.a.x0, z0: g.a.z1, z1: g.b.z0 }, trials };
  }
  // Skimming past a convex corner: car travels in a straight line, offset sweeps.
  // One isolated 20 x 20 building in open ground (so lamp posts and neighbours don't muddy the numbers).
  const bb = { x0: 100, z0: 100, x1: 120, z1: 120 };
  const lone = { ...open, cells: new Map<number, Rect[]>() };
  for (let cx = 0; cx <= 4; cx++) for (let cz = 0; cz <= 4; cz++) lone.cells.set((cx + 4) * 1000 + (cz + 4), [bb]);
  const corner: unknown[] = [];
  for (const off of [-1.0, -0.5, 0, 0.5, 1.0, 1.5]) {
    const c = place(makeCar(0, "c", false), bb.x0 - 1.0 - off, bb.z0 - 30, 0, 22);
    let vMin = 99, wMax = 0;
    for (let i = 0; i < 120; i++) { c.throttle = 1; stepCar(c, lone); vMin = Math.min(vMin, speed(c)); wMax = Math.max(wMax, Math.abs(c.w)); }
    corner.push({ lateralToFaceLine: r3(1.0 + off), minSpeed: r3(vMin), maxYaw: r3(wMax), endHeading: r3(c.h) });
  }
  res.convexCorner = corner;
  section("3_corner_snag", res);
}

// ---------------------------------------------------------------- 4. bounce / energy
{
  const res: Record<string, unknown> = {};
  const b = city.buildings.find((q) => q.x1 - q.x0 > 12 && q.z1 - q.z0 > 12)!;
  const walls: unknown[] = [];
  for (const v of [6, 12, 22, 34]) {
    const c = place(makeCar(0, "c", false), b.x0 - 8, (b.z0 + b.z1) / 2, Math.PI / 2, v);
    let vIn = 0, vOutX = null as null | number;
    for (let i = 0; i < 120; i++) {
      stepCar(c, city); // coasting (no throttle)
      if (c.impact > 0 && vOutX === null) { vIn = c.impact; vOutX = c.vx; }
    }
    walls.push({ approachSpeed: v, normalImpact: r3(vIn), reboundVx: vOutX === null ? null : r3(vOutX), restitutionObserved: vOutX === null ? null : r3(-vOutX / v), damage: r3(100 - c.health), spinAfter: r3(c.w) });
  }
  res.headOnToWall = walls;
  // Car-car energy: ratio of KE after / before (>1 means energy created).
  const ke = (c: Car) => 0.5 * (c.vx * c.vx + c.vz * c.vz);
  const cases: unknown[] = [];
  const cfg: [string, number, number, number, number, number, number, boolean][] = [
    // name, ax, az, ah, bx, bz, bh, bPolice
    ["head-on aligned", 200, 150, 0, 200, 160, Math.PI, false],
    ["head-on offset 1.2", 200, 150, 0, 201.2, 160, Math.PI, false],
    ["rear-end", 200, 150, 0, 200, 156, 0, false],
    ["t-bone", 200, 150, 0, 205, 160, -Math.PI / 2, false],
    ["into cop", 200, 150, 0, 200, 156, 0, true],
    ["glancing 20 deg", 200, 150, 0.35, 201.5, 158, 0, false],
  ];
  for (const [name, ax, az, ah, bx, bz, bh, pol] of cfg) {
    const a = place(makeCar(0, "a", false), ax, az, ah, 18);
    const bv = name === "head-on aligned" || name === "head-on offset 1.2" ? 12 : name === "rear-end" ? 6 : name === "t-bone" ? 14 : name === "into cop" ? 0 : 0;
    const b2 = place(makeCar(1, pol ? "cop" : "b", pol), bx, bz, bh, bv);
    const mb = pol ? 1.6 : 1;
    const p0 = [a.vx + mb * b2.vx, a.vz + mb * b2.vz];
    const e0 = ke(a) + mb * ke(b2);
    let hits = 0, maxPenAfter = 0;
    for (let i = 0; i < 40; i++) {
      stepCar(a, open); stepCar(b2, open);
      if (collideCars(a, b2) > 0) hits++;
      maxPenAfter = Math.max(maxPenAfter, obbObb(a, b2));
    }
    // measure just after the impact step
    const a1 = place(makeCar(0, "a", false), ax, az, ah, 18);
    const b1 = place(makeCar(1, pol ? "cop" : "b", pol), bx, bz, bh, bv);
    let after: any = null;
    for (let i = 0; i < 60; i++) {
      const pre = [a1.vx, a1.vz, b1.vx, b1.vz];
      const eP = ke(a1) + mb * ke(b1), pP = [a1.vx + mb * b1.vx, a1.vz + mb * b1.vz];
      // advance only positions (no drag) like one sim step, then collide
      a1.x += a1.vx / 60; a1.z += a1.vz / 60; b1.x += b1.vx / 60; b1.z += b1.vz / 60;
      const hit = collideCars(a1, b1);
      if (hit > 0) { after = { relativeNormalSpeed: r3(hit), keRatio: r3((ke(a1) + mb * ke(b1)) / eP), momentumChange: r3(Math.hypot(a1.vx + mb * b1.vx - pP[0], a1.vz + mb * b1.vz - pP[1])), pre }; break; }
    }
    cases.push({ name, impact: after });
  }
  res.carVsCar = cases;
  section("4_bounce_energy", res);
}

// ---------------------------------------------------------------- 5. car vs car overlap + pushing into walls (full game loop)
function inputFuzz(seed: number): (tick: number) => Sample {
  const rng = new Rng(seed);
  let cur: Sample = { buttons: UP, x: 0, y: 0 };
  let until = 0;
  return (tick) => {
    if (tick === 5) return { buttons: ENTER, x: 0, y: 0 };
    if (tick < 40) return { buttons: 0, x: 0, y: 0 };
    if (tick >= until) {
      let b = 0;
      if (rng.chance(0.8)) b |= UP; else if (rng.chance(0.4)) b |= DOWN;
      const s = rng.next();
      if (s < 0.3) b |= LEFT; else if (s < 0.6) b |= RIGHT;
      if (rng.chance(0.2)) b |= BRAKE;
      cur = { buttons: b, x: 0, y: 0 };
      until = tick + 15 + rng.int(60);
    }
    return cur;
  };
}

interface Tally { [k: string]: { count: number; worst: number; first?: unknown } }
function note(t: Tally, k: string, v: number, ex: unknown) {
  const e = (t[k] ??= { count: 0, worst: 0 });
  e.count++;
  if (v > e.worst) { e.worst = r3(v); }
  if (!e.first) e.first = ex;
}

function fuzz(label: string, seed: number, ticks: number, mode: "fuzz" | "route" | "derby", route = "m1") {
  const g = new Game(seed);
  const tally: Tally = {};
  const input = mode === "route" ? autopilot(g, ROUTES[route]) : inputFuzz(seed);
  let maxSpeed = 0, jitter = 0, prevW = 0, wFlips = 0, edge = 0, teleports = 0;
  const rng = new Rng(seed * 31 + 7);
  if (mode === "derby") {
    // 16 free-driving cars loose on the plaza in front of the start, plus police.
    for (const c of g.cars) { c.active = false; c.driver = "none"; }
    g.traffic.target = 0; g.traffic.plans.fill(null);
    for (let i = 0; i < 16; i++) {
      const c = g.cars[i + 1];
      const along = 192 + rng.range(-40, 40), vert = i % 2 === 0;
      place(c, vert ? 192 + rng.range(-3, 3) : along, vert ? along : 192 + rng.range(-3, 3), rng.range(0, 6.28), 10);
      c.driver = "player";
    }
    g.police.crime(2.5);
  }
  const prevPos = new Map<number, [number, number]>();
  for (let t = 0; t < ticks; t++) {
    if (mode === "derby") for (let i = 0; i < 16; i++) {
      const c = g.cars[i + 1];
      if (t % 30 === i) { c.throttle = rng.chance(0.85) ? 1 : -1; c.steer = rng.range(-1, 1); c.handbrake = rng.chance(0.1); }
    }
    g.step(mode === "derby" ? { buttons: 0, x: 0, y: 0 } : input(t));
    g.events.length = 0;
    const act = g.cars.filter((c) => c.active);
    for (const c of act) {
      maxSpeed = Math.max(maxSpeed, speed(c));
      if (t < 3) continue; // scripted spawns may overlap on purpose
      const wp = worldPen(c, g.city);
      if (wp > 0.05) note(tally, "carInsideSolid(>5cm)", wp, { tick: t, car: c.rig, x: r3(c.x), z: r3(c.z), spd: r3(speed(c)), driver: c.driver });
      if (wp > 0.5) note(tally, "carInsideSolid(>50cm)", wp, { tick: t, car: c.rig, x: r3(c.x), z: r3(c.z) });
      if (c.x < -ROAD / 2 - 1.5 || c.x > SIZE + ROAD / 2 + 1.5 || c.z < -ROAD / 2 - 1.5 || c.z > SIZE + ROAD / 2 + 1.5) { edge++; note(tally, "carPastCityEdge", 1, { tick: t, car: c.rig, x: r3(c.x), z: r3(c.z) }); }
      const pp = prevPos.get(c.id);
      if (pp && c === g.hero.car && Math.hypot(c.x - pp[0], c.z - pp[1]) > 3) { teleports++; note(tally, "carTeleport(>3m/tick)", Math.hypot(c.x - pp[0], c.z - pp[1]), { tick: t, car: c.rig, from: pp.map(r3), to: [r3(c.x), r3(c.z)], active: c.active }); }
      prevPos.set(c.id, [c.x, c.z]);
    }
    for (let i = 0; t >= 3 && i < act.length; i++) for (let j = i + 1; j < act.length; j++) {
      const a = act[i], b = act[j];
      if (Math.abs(a.x - b.x) > 6 || Math.abs(a.z - b.z) > 6) continue;
      const d = obbObb(a, b);
      if (d > 0.1) note(tally, "carCarOverlap(>10cm)", d, { tick: t, a: a.rig, b: b.rig, ax: r3(a.x), az: r3(a.z), bx: r3(b.x), bz: r3(b.z) });
      if (d > 0.5) note(tally, "carCarOverlap(>50cm)", d, { tick: t, a: a.rig, b: b.rig, relSpd: r3(Math.hypot(a.vx - b.vx, a.vz - b.vz)) });
    }
    for (const p of g.peds.list) {
      if (p.state === "gone" || p.state === "dead") continue;
      for (const s of g.city.cells.get(((Math.floor(p.x / BLOCK)) + 4) * 1000 + Math.floor(p.z / BLOCK) + 4) ?? []) {
        const dx = Math.max(s.x0 - p.x, 0, p.x - s.x1), dz = Math.max(s.z0 - p.z, 0, p.z - s.z1);
        if (dx === 0 && dz === 0) note(tally, "personInsideSolid", 1, { tick: t, state: p.state, x: r3(p.x), z: r3(p.z) });
      }
      for (const c of act) {
        if (Math.abs(c.x - p.x) > 4 || Math.abs(c.z - p.z) > 4) continue;
        // person centre inside the drawn car box
        const lx = (p.x - c.x) * Math.cos(c.h) * -1 + (p.z - c.z) * Math.sin(c.h);
        const lz = (p.x - c.x) * Math.sin(c.h) + (p.z - c.z) * Math.cos(c.h);
        if (Math.abs(lx) < HW - 0.1 && Math.abs(lz) < HL - 0.1) note(tally, "personInsideCar", 1, { tick: t, state: p.state, car: c.rig, spd: r3(speed(c)) });
      }
    }
    const h = g.hero;
    if (h.state === "foot") for (const c of act) {
      const lx = (h.x - c.x) * Math.cos(c.h) * -1 + (h.z - c.z) * Math.sin(c.h);
      const lz = (h.x - c.x) * Math.sin(c.h) + (h.z - c.z) * Math.cos(c.h);
      if (Math.abs(lx) < HW - 0.1 && Math.abs(lz) < HL - 0.1) note(tally, "heroInsideCar", 1, { tick: t, car: c.rig });
    }
    if (g.hero.car) {
      const c = g.hero.car;
      if (prevW * c.w < 0 && Math.abs(c.w) > 0.3) wFlips++;
      prevW = c.w;
    }
  }
  return { label, seed, mode, ticks, maxCarSpeed: r3(maxSpeed), playerYawFlips: wFlips, tally, finalHero: { x: r3(g.hero.x), z: r3(g.hero.z), state: g.hero.state } };
}

if (process.env.AUDIT_SKIP_FUZZ !== "1") {
  const runs = [
    fuzz("player random driving seed 1", 1, 60 * 90, "fuzz"),
    fuzz("player random driving seed 2", 2, 60 * 90, "fuzz"),
    fuzz("player random driving seed 3", 3, 60 * 90, "fuzz"),
    fuzz("route m1 (scripted)", 2026, 60 * 40, "route", "m1"),
    fuzz("route m3 (police chase)", 2026, 60 * 40, "route", "m3"),
    fuzz("derby: 16 cars + police", 5, 60 * 60, "derby"),
    fuzz("derby: 16 cars + police seed 6", 6, 60 * 60, "derby"),
  ];
  section("5_full_game_invariants", runs);
}


// ---------------------------------------------------------------- 5b. ramming a parked car into a building
{
  const bd = city.buildings.find((q) => q.x0 > 150 && q.x1 - q.x0 > 12 && q.z1 - q.z0 > 12 && q.z0 > 100 && q.z1 < 280 && city.blocks.some((bk) => Math.abs(bk.lot.x0 - q.x0) < 1e-6))!;
  const res: unknown[] = [];
  for (const v of [8, 16, 26, 34]) {
    const g = new Game(2026);
    for (const c of g.cars) { c.active = false; c.driver = "none"; }
    g.traffic.target = 0; g.traffic.plans.fill(null);
    for (const p of g.peds.list) p.state = "gone";
    g.peds.target = 0;
    const zc = (bd.z0 + bd.z1) / 2;
    // Parked car at the kerb, nose along the street, 1.4 m off the building face.
    const parked = place(g.cars[3], bd.x0 - 1.15 - 0.3, zc, 0, 0);
    parked.driver = "none"; parked.handbrake = true;
    // Rammer comes from the road side (west), driving east into the parked car's flank.
    const ram = place(g.cars[4], bd.x0 - 15, zc, Math.PI / 2, v);
    ram.driver = "player";
    let maxPen = 0, centreIn = false, vMax = 0;
    for (let t = 0; t < 240; t++) {
      ram.throttle = 1;
      g.step({ buttons: 0, x: 0, y: 0 }); g.events.length = 0;
      maxPen = Math.max(maxPen, worldPen(parked, g.city));
      if (parked.x > bd.x0 && parked.x < bd.x1) centreIn = true;
      vMax = Math.max(vMax, speed(parked));
    }
    res.push({ rammerSpeed: v, parkedFinalX: r3(parked.x), buildingFaceX: r3(bd.x0), parkedMaxDrawnPenetrationIntoBuilding: r3(maxPen), parkedCentreEverInsideBuilding: centreIn, parkedMaxSpeed: r3(vMax), rammerFinalSpeed: r3(speed(ram)), rammerHealth: r3(ram.health), parkedHealth: r3(parked.health) });
  }
  section("5b_ram_parked_car_into_wall", res);
}

// ---------------------------------------------------------------- 6. city edge
{
  const res: unknown[] = [];
  for (const [name, x, z, h] of [["west", 20, 192, -Math.PI / 2], ["east", SIZE - 20, 192, Math.PI / 2], ["south", 192, 20, Math.PI], ["north", 192, SIZE - 20, 0]] as const) {
    const c = place(makeCar(0, "c", false), x, z, h, 30);
    let ext = 0;
    for (let i = 0; i < 600; i++) {
      c.throttle = 1; stepCar(c, city);
      ext = Math.max(ext, Math.max(-c.x, c.x - SIZE, -c.z, c.z - SIZE));
    }
    res.push({ edge: name, maxOutsideCentreLine: r3(ext), endX: r3(c.x), endZ: r3(c.z), wallFaceAt: ROAD / 2 + 1 });
  }
  section("6_city_edge", res);
}

// ---------------------------------------------------------------- 7. visuals vs colliders
{
  const solidSet = new Set(city.solids.map((s) => `${s.x0},${s.z0},${s.x1},${s.z1}`));
  const poles: Rect[] = [];
  let polesWithSolid = 0;
  for (const b of city.blocks) {
    const o = b.outer;
    for (const [lx, lz] of [[o.x0 + 1, o.z0 + 1], [o.x1 - 1, o.z0 + 1], [o.x0 + 1, o.z1 - 1], [o.x1 - 1, o.z1 - 1]]) {
      const r = { x0: lx - 0.09, z0: lz - 0.09, x1: lx + 0.09, z1: lz + 0.09 };
      poles.push(r);
      if (city.solids.some((s) => r.x0 < s.x1 && r.x1 > s.x0 && r.z0 < s.z1 && r.z1 > s.z0)) polesWithSolid++;
    }
  }
  // Tree trunk collider: the 70 trees are the only solids that are 0.3-0.4 m half-extent squares.
  const t0 = city.trees[0];
  const trunk = city.solids.find((s) => Math.abs((s.x0 + s.x1) / 2 - t0.x) < 1e-6 && Math.abs((s.z0 + s.z1) / 2 - t0.z) < 1e-6);
  const trunkSide = trunk ? r3(trunk.x1 - trunk.x0) : -1;
  // The car collider against the drawn body: the audit's HW/HL are the drawn mesh, CAR the collider.
  section("7_visual_vs_collider", {
    streetLampPolesDrawn: poles.length,
    streetLampPolesWithAnyCollider: polesWithSolid,
    treeTrunkDrawn: "0.5 x 0.5 m", treeTrunkColliderSide_m: trunkSide, treeCanopyRadiusRange: [1.6, 2.8], treesInCity: city.trees.length,
    carDrawnHalfExtents_m: [HW, HL],
    carColliderHalfExtents_m: "halfW" in CAR ? [CAR.halfW, CAR.halfL] : "two circles r=1.12 at +-1.25 (corners poke out by 0.259, sides 0.12 short, nose 0.17 short)",
    boothDrawn: "1.1 x 1.1", boothCollider: "1.1 x 1.1",
  });
}

const dest = process.argv[2];
if (dest) {
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, JSON.stringify(out, null, 1));
  console.log(`\nwrote ${dest}`);
}
