import { describe, expect, it } from "vitest";
import { BLOCK, district, DISTRICTS, SIZE } from "../src/city";
import type { Game } from "../src/game";
import { Missions } from "../src/missions";
import { emptyGame, place, run } from "./helpers";

/** Walk the hero into booth `k` and let the mission system notice. */
function answer(g: Game, k = 0) {
  const [x, z] = g.city.booths[k];
  g.hero.x = x + 1;
  g.hero.z = z;
  g.missions.step();
  return g.missions.job;
}

/** Put the hero in a car on the current target and let the mission system tick. */
function reach(g: Game, onFoot = false) {
  const [x, z] = g.missions.target!;
  if (onFoot) {
    g.hero.state = "foot";
    g.hero.car = null;
  } else {
    const c = g.hero.car ?? place(g.cars[0], x, z, 0);
    g.hero.car = c;
    g.hero.state = "driving";
  }
  g.hero.x = x;
  g.hero.z = z;
  g.missions.step();
}

describe("phone booth jobs", () => {
  it("every booth rings at the start", () => {
    const g = emptyGame();
    expect(g.city.booths.length).toBe(5);
    expect(g.missions.ringsAt.every((t) => t === 0)).toBe(true);
    expect(g.missions.job).toBeNull();
    expect(g.missions.text()).toBe("");
  });

  it("walking into a ringing booth starts a job", () => {
    const g = emptyGame();
    const job = answer(g)!;
    expect(job).toMatchObject({ kind: "race", booth: 0, idx: 0, title: "STREET RACE", needsCar: true });
    expect(g.events).toContainEqual({ type: "mission", text: "STREET RACE" });
    expect(g.snapshot().job).toBe("race");
  });

  it("no job from a booth while driving or standing too far off", () => {
    const g = emptyGame();
    const [x, z] = g.city.booths[0];
    g.hero.x = x + 5;
    g.hero.z = z;
    g.missions.step();
    expect(g.missions.job).toBeNull();
    g.hero.x = x + 1;
    g.hero.state = "driving";
    g.missions.step();
    expect(g.missions.job).toBeNull();
  });

  it("cycles race, delivery, briefcase", () => {
    const g = emptyGame();
    const kinds: string[] = [];
    for (let i = 0; i < 4; i++) {
      kinds.push(answer(g, i)!.kind);
      g.missions.fail();
    }
    expect(kinds).toEqual(["race", "delivery", "pickup", "race"]);
  });

  it("a race is six junction checkpoints, each leg turning 90 degrees", () => {
    const g = emptyGame();
    const job = answer(g)!;
    expect(job.targets).toHaveLength(6);
    for (const [x, z] of job.targets) {
      expect(x % BLOCK).toBe(0);
      expect(z % BLOCK).toBe(0);
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThanOrEqual(SIZE);
    }
    for (let i = 2; i < job.targets.length; i++) {
      const [a, b, c] = [job.targets[i - 2], job.targets[i - 1], job.targets[i]];
      const leg1 = a[0] === b[0] ? "z" : "x";
      const leg2 = b[0] === c[0] ? "z" : "x";
      if (a[0] !== b[0] || a[1] !== b[1]) expect(leg2).not.toBe(leg1);
    }
    expect(g.missions.secondsLeft()).toBeCloseTo(20);
  });

  it("checkpoints only count in a car, and each adds 6 seconds", () => {
    const g = emptyGame();
    const job = answer(g)!;
    reach(g, true);
    expect(job.idx).toBe(0);
    const deadline = job.deadline;
    reach(g);
    expect(job.idx).toBe(1);
    expect(job.deadline).toBe(deadline + 360);
    expect(g.events.some((e) => e.type === "checkpoint")).toBe(true);
  });

  it("finishing pays the reward plus $10 a second left, and the booth rests 20 s", () => {
    const g = emptyGame();
    g.cash = 100;
    answer(g);
    run(g, 60 * 5); // burn some clock
    let left = 0;
    for (let i = 0; i < 6; i++) {
      left = g.missions.secondsLeft();
      reach(g);
    }
    expect(g.missions.job).toBeNull();
    expect(g.missions.done).toBe(1);
    // The last checkpoint pays out before any time would be added.
    const bonus = Math.round(left) * 10;
    expect(g.cash).toBe(100 + 2500 + bonus);
    expect(g.events.some((e) => e.type === "toast" && e.text?.startsWith("JOB DONE"))).toBe(true);
    expect(g.missions.ringsAt[0]).toBe(g.tick + 60 * 20);
    expect(g.snapshot().jobsDone).toBe(1);
  });

  it("running out of time fails the job and the booth rests 10 s", () => {
    const g = emptyGame();
    answer(g);
    g.hero.x += 30; // walk off so the booth isn't re-answered
    const events = run(g, 60 * 21);
    expect(g.missions.job).toBeNull();
    expect(g.missions.failed).toBe(1);
    expect(events).toContainEqual({ type: "toast", text: "OUT OF TIME" });
    const failedAt = g.missions.ringsAt[0] - 600;
    expect(failedAt).toBeGreaterThan(60 * 20);
    expect(g.cash).toBe(0);
  });

  it("getting busted or wasted fails the job", () => {
    for (const how of ["busted", "wasted"] as const) {
      const g = emptyGame();
      answer(g);
      g[how]();
      expect(g.missions.job).toBeNull();
      expect(g.missions.failed).toBe(1);
      expect(g.events).toContainEqual({ type: "toast", text: "JOB FAILED" });
    }
  });

  it("a resting booth doesn't ring", () => {
    const g = emptyGame();
    answer(g);
    g.missions.fail();
    expect(answer(g)).toBeNull();
    g.tick = g.missions.ringsAt[0];
    expect(answer(g)).not.toBeNull();
  });

  it("a delivery goes far across town with a clock sized to the distance", () => {
    const g = emptyGame();
    answer(g, 0);
    g.missions.fail();
    const job = answer(g, 1)!;
    expect(job.kind).toBe("delivery");
    const [bx, bz] = g.city.booths[1];
    const [tx, tz] = job.targets[0];
    const d = Math.hypot(tx - bx, tz - bz);
    expect(d).toBeGreaterThanOrEqual(150);
    expect(d).toBeLessThanOrEqual(260);
    expect(g.missions.secondsLeft()).toBeCloseTo(d / 9 + 18, 1);
    expect(job.reward).toBe(1500);
  });

  it("the briefcase can be done on foot and goes back to the booth", () => {
    const g = emptyGame();
    for (let i = 0; i < 2; i++) {
      answer(g, i);
      g.missions.fail();
    }
    const job = answer(g, 2)!;
    expect(job.kind).toBe("pickup");
    expect(job.needsCar).toBe(false);
    const [bx, bz] = g.city.booths[2];
    expect(job.targets[1]).toEqual([bx + 1.8, bz]);
    reach(g, true);
    expect(job.idx).toBe(1);
    expect(g.events).toContainEqual({ type: "toast", text: "GOT IT" });
    expect(g.missions.text()).toContain("Bring it back");
    reach(g, true);
    expect(g.missions.done).toBe(1);
    expect(g.cash).toBeGreaterThanOrEqual(1000);
  });

  it("the HUD text names the job, objective, district and m:ss clock", () => {
    const g = emptyGame();
    const job = answer(g)!;
    const [title, line, clock] = g.missions.text().split("\n");
    expect(title).toBe("STREET RACE");
    expect(line).toBe(`Checkpoint 1/6 · ${district(...job.targets[0])}`);
    expect(clock).toBe("0:20");
    run(g, 60 * 9.5);
    expect(g.missions.text().split("\n")[2]).toBe("0:10");
    expect(g.missionText!()).toBe(g.missions.text());
  });

  it("districts split the city into quarters", () => {
    expect(district(10, 10)).toBe(DISTRICTS[0]);
    expect(district(SIZE - 10, 10)).toBe(DISTRICTS[1]);
    expect(district(10, SIZE - 10)).toBe(DISTRICTS[2]);
    expect(district(SIZE - 10, SIZE - 10)).toBe(DISTRICTS[3]);
  });

  it("Missions works standalone too", () => {
    const g = emptyGame();
    const m = new Missions(g);
    expect(m.target).toBeNull();
    expect(m.secondsLeft()).toBe(0);
  });
});
