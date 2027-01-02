// A few trace workers, each drawing one picture at a time. Disposing the pool
// stops them mid-picture, which is what Cancel does.

import type { Lens } from "./picture";
import type { TraceSettings } from "./quality";
import type { SkyColors } from "./stage";

export interface TraceJob {
  /** Scene JSON. */
  beauty: string;
  guide: string;
  lens: Lens;
  sky: SkyColors;
  settings: TraceSettings;
}

export type TraceResult = { pixels: Uint8Array; ms: number } | { error: string };

/** Leaves one core for the interface. */
export const traceWorkers = (): number => Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1));

const spawn = () => new Worker(new URL("./trace.worker.ts", import.meta.url), { type: "module", name: "path-trace" });

export class TracePool {
  private idle: Worker[];
  private all: Worker[];
  private waiting: ((worker: Worker) => void)[] = [];
  private pending = new Set<(error: Error) => void>();
  private closed = false;

  constructor(readonly size = traceWorkers(), create: () => Worker = spawn) {
    this.all = Array.from({ length: size }, create);
    this.idle = [...this.all];
  }

  private take(): Promise<Worker> {
    const worker = this.idle.pop();
    return worker ? Promise.resolve(worker) : new Promise((resolve) => this.waiting.push(resolve));
  }

  private give(worker: Worker) {
    const next = this.waiting.shift();
    if (next) next(worker);
    else this.idle.push(worker);
  }

  /** `job` is built only once a worker is free, so queued pictures cost no memory. */
  async trace(job: () => TraceJob): Promise<{ pixels: Uint8Array; ms: number }> {
    const worker = await this.take();
    if (this.closed) throw new Error("Cancelled");
    return new Promise((resolve, reject) => {
      this.pending.add(reject);
      const done = (result: TraceResult) => {
        this.pending.delete(reject);
        this.give(worker);
        if ("error" in result) reject(new Error(result.error));
        else resolve(result);
      };
      worker.onmessage = ({ data }: MessageEvent<TraceResult>) => done(data);
      worker.onerror = (event) => done({ error: event.message || "The path tracer failed to start." });
      try {
        worker.postMessage(job());
      } catch (error) {
        done({ error: error instanceof Error ? error.message : String(error) });
      }
    });
  }

  dispose(): void {
    this.closed = true;
    for (const worker of this.all) worker.terminate();
    for (const reject of this.pending) reject(new Error("Cancelled"));
    this.pending.clear();
    for (const resume of this.waiting.splice(0)) resume(this.all[0]!);
  }
}
