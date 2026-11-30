/**
 * Jobs from ringing phone booths. Walk into a booth to take its job:
 *  - delivery: get wheels and drop a package across town before the clock runs out
 *  - race: hit every checkpoint in order against the clock
 *  - pickup: collect a briefcase and bring it back to the booth
 * Rewards are cash. Busted, wasted or out of time fails the job.
 */
import { BLOCK, N, district } from "./city";
import type { Game } from "./game";
import { DT } from "./physics";
import { ringPoint } from "./peds";

export type JobKind = "delivery" | "race" | "pickup";

export interface Job {
  kind: JobKind;
  booth: number;
  targets: [number, number][];
  idx: number;
  /** Tick the job runs out. */
  deadline: number;
  reward: number;
  needsCar: boolean;
  title: string;
  started: number;
}

const KINDS: JobKind[] = ["race", "delivery", "pickup"];

export class Missions {
  job: Job | null = null;
  done = 0;
  failed = 0;
  /** Booth cooldowns (tick it rings again). */
  readonly ringsAt: number[];
  private next = 0;

  constructor(private readonly game: Game) {
    this.ringsAt = game.city.booths.map(() => 0);
  }

  get target(): [number, number] | null {
    return this.job ? this.job.targets[this.job.idx] : null;
  }

  secondsLeft(): number {
    return this.job ? Math.max(0, (this.job.deadline - this.game.tick) * DT) : 0;
  }

  text(): string {
    const j = this.job;
    if (!j) return "";
    const t = this.secondsLeft();
    const clock = `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}`;
    const where = district(...j.targets[j.idx]);
    let line: string;
    if (j.kind === "race") line = `Checkpoint ${j.idx + 1}/${j.targets.length} · ${where}`;
    else if (j.kind === "delivery") line = `${this.game.hero.state === "driving" ? "Deliver the package" : "Get a car, then deliver"} to ${where}`;
    else line = j.idx === 0 ? `Pick up the briefcase in ${where}` : "Bring it back to the booth";
    return `${j.title}\n${line}\n${clock}`;
  }

  step(): void {
    const g = this.game;
    const h = g.hero;
    if (!this.job) {
      if (h.state !== "foot") return;
      g.city.booths.forEach(([x, z], k) => {
        if (this.job || g.tick < this.ringsAt[k]) return;
        if (Math.hypot(h.x - x, h.z - z) < 2.4) this.start(k);
      });
      return;
    }
    const j = this.job;
    if (g.tick > j.deadline) return this.fail("OUT OF TIME");
    const [tx, tz] = j.targets[j.idx];
    const inCar = h.state === "driving";
    const reach = inCar ? 7 : 2.8;
    if ((j.needsCar && !inCar) || Math.hypot(h.x - tx, h.z - tz) > reach) return;
    j.idx++;
    g.events.push({ type: "checkpoint", x: tx, z: tz });
    if (j.idx >= j.targets.length) return this.succeed();
    if (j.kind === "race") j.deadline += 60 * 6;
    if (j.kind === "pickup") g.events.push({ type: "toast", text: "GOT IT" });
  }

  private start(booth: number) {
    const g = this.game;
    const rng = g.rng;
    const kind = KINDS[this.next++ % KINDS.length];
    const [bx, bz] = g.city.booths[booth];
    const far = (min: number, max: number): [number, number] => {
      for (let i = 0; i < 40; i++) {
        const b = rng.pick(g.city.blocks);
        const p = ringPoint(b, rng.range(0, 140));
        const d = Math.hypot(p[0] - bx, p[1] - bz);
        if (d >= min && d <= max) return p;
      }
      return ringPoint(rng.pick(g.city.blocks), 0);
    };
    let targets: [number, number][];
    let seconds: number;
    let reward: number;
    let title: string;
    if (kind === "race") {
      // A chain of junctions, two or three blocks per leg.
      targets = [];
      let i = Math.round(bx / BLOCK);
      let jj = Math.round(bz / BLOCK);
      // Each leg turns 90 degrees (no doubling back), like a real street race.
      let horiz = rng.chance(0.5);
      for (let k = 0; k < 6; k++) {
        horiz = !horiz;
        for (let tries = 0; tries < 10; tries++) {
          const step = (rng.chance(0.5) ? 1 : -1) * (2 + rng.int(2));
          const ni = horiz ? i + step : i;
          const nj = horiz ? jj : jj + step;
          if (ni < 0 || nj < 0 || ni > N || nj > N) continue;
          i = ni;
          jj = nj;
          break;
        }
        targets.push([i * BLOCK, jj * BLOCK]);
      }
      seconds = 20;
      reward = 2500;
      title = "STREET RACE";
    } else if (kind === "delivery") {
      targets = [far(150, 260)];
      seconds = Math.hypot(targets[0][0] - bx, targets[0][1] - bz) / 9 + 18;
      reward = 1500;
      title = "HOT DELIVERY";
    } else {
      targets = [far(70, 150), [bx + 1.8, bz]];
      seconds = 90;
      reward = 1000;
      title = "THE BRIEFCASE";
    }
    this.job = {
      kind,
      booth,
      targets,
      idx: 0,
      deadline: g.tick + Math.round(seconds * 60),
      reward,
      needsCar: kind !== "pickup",
      title,
      started: g.tick,
    };
    g.events.push({ type: "mission", text: title });
  }

  private succeed() {
    const g = this.game;
    const j = this.job!;
    const bonus = Math.round(this.secondsLeft()) * 10;
    g.cash += j.reward + bonus;
    this.done++;
    this.ringsAt[j.booth] = g.tick + 60 * 20;
    g.events.push({ type: "toast", text: `JOB DONE  +$${(j.reward + bonus).toLocaleString("en-US")}` });
    this.job = null;
  }

  fail(why = "JOB FAILED") {
    const g = this.game;
    if (!this.job) return;
    this.ringsAt[this.job.booth] = g.tick + 60 * 10;
    this.failed++;
    this.job = null;
    g.events.push({ type: "toast", text: why });
  }
}
