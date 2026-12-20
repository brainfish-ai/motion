/**
 * The warm `motion-sdk worker`: one long-lived native process the local tools
 * reuse instead of starting the CLI for every call. It keeps the GPU device,
 * compiled pipelines, open scenes and built geometry between calls and
 * answers newline-delimited JSON-RPC on stdio.
 *
 * The process starts on first use, restarts after a crash or a timeout (a
 * call that was cut off by a crash is retried once on the new process), and
 * stops when the MCP server exits: `close()`, the exit hook below, or the
 * worker seeing its stdin close. Idle, it does not keep Node's event loop
 * alive. `MOTION_MCP_WORKER=0` turns it off and the tools start the CLI per
 * call as before.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

/** Bumped by the worker when a method or result changes incompatibly. */
export const PROTOCOL = 1;

export interface WorkerStats {
  elapsed_ms: number;
  cache_hits: number;
  cache_misses: number;
  dirty_nodes: number;
  [k: string]: unknown;
}

export interface Hello {
  protocol: number;
  version: string;
  mode: "gpu" | "cpu";
  gpu: string | null;
  note: string | null;
  init_ms: number;
  pid: number;
  methods: string[];
}

/** A JSON-RPC error answered by the worker (the process is fine). */
export class WorkerError extends Error {
  code: number;
  constructor(message: string, code: number) {
    super(message);
    this.name = "WorkerError";
    this.code = code;
  }
}

/** The process died or was killed mid-call. */
export class WorkerCrash extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkerCrash";
  }
}

/** This binary has no usable worker mode (too old, or it cannot start). */
export class WorkerUnavailable extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkerUnavailable";
  }
}

export interface WarmWorkerOptions {
  /** Program and arguments, e.g. `["/path/motion-sdk", "worker"]`. */
  command: string[];
  /** Per-call timeout (default 180 s); the process is restarted after one. */
  timeoutMs?: number;
  /** Crashes tolerated within a minute before calls fail (default 5). */
  maxRestarts?: number;
  /** Worker stderr lines (default: dropped). */
  log?: (line: string) => void;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

const RESTART_WINDOW_MS = 60_000;

export class WarmWorker {
  readonly options: WarmWorkerOptions;
  /** The running process's `hello`, if one is running. */
  hello?: Hello;
  /** Why worker mode is unavailable; the tools fall back to the CLI. */
  unsupported?: string;
  /** Processes started after the first. */
  restarts = 0;
  private child?: ChildProcess;
  private starting?: Promise<Hello>;
  private pending = new Map<number, Pending>();
  private nextId = 1;
  private crashes: number[] = [];
  private stderrTail = "";
  private started = 0;
  private closed = false;

  constructor(options: WarmWorkerOptions) {
    this.options = options;
    live.add(this);
  }

  get pid(): number | undefined {
    return this.child?.pid;
  }

  /**
   * Call a worker method. A call cut off by a crash is retried once on a new
   * process unless `retry` is false (only safe when the call carries its
   * scene, since sessions do not survive a restart).
   */
  async call<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}, o: { timeoutMs?: number; retry?: boolean } = {}): Promise<T> {
    try {
      await this.start();
      return (await this.send(method, params, o.timeoutMs)) as T;
    } catch (e) {
      if (!(e instanceof WorkerCrash) || o.retry === false || this.closed) throw e;
      await this.start();
      return (await this.send(method, params, o.timeoutMs)) as T;
    }
  }

  /** Start the process if none is running; resolves with its `hello`. */
  start(): Promise<Hello> {
    if (this.closed) return Promise.reject(new WorkerUnavailable("the warm worker was closed"));
    if (this.unsupported) return Promise.reject(new WorkerUnavailable(this.unsupported));
    if (this.child && this.hello) return Promise.resolve(this.hello);
    if (this.starting) return this.starting;
    const now = Date.now();
    this.crashes = this.crashes.filter((t) => now - t < RESTART_WINDOW_MS);
    const max = this.options.maxRestarts ?? 5;
    if (this.crashes.length > max) {
      return Promise.reject(new WorkerCrash(`the warm worker crashed ${this.crashes.length} times in the last minute; last stderr: ${this.stderrTail.trim().slice(-800) || "(none)"}`));
    }
    this.starting = this.spawn().finally(() => {
      this.starting = undefined;
    });
    return this.starting;
  }

  private async spawn(): Promise<Hello> {
    const [program, ...args] = this.options.command;
    if (this.started++ > 0) this.restarts++;
    this.stderrTail = "";
    const child = spawn(program, args, { stdio: ["pipe", "pipe", "pipe"] });
    this.child = child;
    child.on("error", (e) => this.exited(child, `could not start ${program}: ${e.message}`, true));
    child.on("exit", (code, signal) => this.exited(child, `the warm worker exited (${signal ?? `code ${code}`})`, false));
    child.stdin!.on("error", () => {});
    createInterface({ input: child.stdout! }).on("line", (line) => this.receive(line));
    createInterface({ input: child.stderr! }).on("line", (line) => {
      this.stderrTail = (this.stderrTail + line + "\n").slice(-4000);
      this.options.log?.(line);
    });
    let hello: Hello;
    try {
      hello = (await this.send("hello", {}, 60_000)) as Hello;
    } catch (e) {
      // `exit` can come before the last stderr lines (clap's message) are read.
      await new Promise<void>((r) => {
        if (child.stderr!.readableEnded) return r();
        child.stderr!.once("close", () => r());
        setTimeout(r, 1000).unref();
      });
      if (e instanceof WorkerError || /unrecognized subcommand|unknown command|could not start/i.test(`${(e as Error).message}\n${this.stderrTail}`)) {
        this.unsupported = `this motion-sdk has no worker mode (${firstLine(this.stderrTail) || (e as Error).message}); rebuild it with \`cargo build --release -p motion-sdk-cli\``;
        this.kill(child);
        throw new WorkerUnavailable(this.unsupported);
      }
      throw e;
    }
    if (hello.protocol !== PROTOCOL) {
      this.unsupported = `the motion-sdk worker speaks protocol ${hello.protocol}, this server ${PROTOCOL}`;
      this.kill(child);
      throw new WorkerUnavailable(this.unsupported);
    }
    this.hello = hello;
    this.idle();
    return hello;
  }

  private send(method: string, params: Record<string, unknown>, timeoutMs?: number): Promise<unknown> {
    const child = this.child;
    if (!child?.stdin?.writable) return Promise.reject(new WorkerCrash("the warm worker is not running"));
    const id = this.nextId++;
    const ms = timeoutMs ?? this.options.timeoutMs ?? 180_000;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new WorkerCrash(`the warm worker did not answer ${method} within ${Math.round(ms / 1000)} s; restarting it`));
        this.kill(child);
      }, ms);
      this.pending.set(id, { resolve, reject, timer });
      this.busy();
      child.stdin!.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
    });
  }

  private receive(line: string): void {
    let msg: { id?: number; result?: unknown; error?: { code: number; message: string } };
    try {
      msg = JSON.parse(line);
    } catch {
      this.options.log?.(`(stdout) ${line}`);
      return;
    }
    const p = msg.id === undefined ? undefined : this.pending.get(msg.id);
    if (!p) return;
    this.pending.delete(msg.id!);
    clearTimeout(p.timer);
    if (msg.error) p.reject(new WorkerError(msg.error.message, msg.error.code));
    else p.resolve(msg.result);
    if (this.pending.size === 0) this.idle();
  }

  private exited(child: ChildProcess, why: string, spawnFailed: boolean): void {
    if (this.child !== child) return;
    this.child = undefined;
    this.hello = undefined;
    if (!this.closed) this.crashes.push(Date.now());
    const tail = this.stderrTail.trim().split("\n").slice(-5).join("\n");
    const err = spawnFailed ? new WorkerUnavailable(why) : new WorkerCrash(tail ? `${why}: ${tail}` : why);
    if (spawnFailed) this.unsupported = why;
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      this.pending.delete(id);
      p.reject(err);
    }
  }

  private kill(child: ChildProcess): void {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }

  /** Let Node exit while the worker waits for work. */
  private idle(): void {
    const c = this.child;
    if (!c) return;
    c.unref();
    for (const s of [c.stdin, c.stdout, c.stderr]) (s as unknown as { unref?: () => void } | null)?.unref?.();
  }

  private busy(): void {
    const c = this.child;
    if (!c) return;
    c.ref();
    for (const s of [c.stdin, c.stdout, c.stderr]) (s as unknown as { ref?: () => void } | null)?.ref?.();
  }

  /** Ask the worker to exit, then kill it if it has not within `graceMs`. */
  async close(graceMs = 2000): Promise<void> {
    this.closed = true;
    live.delete(this);
    const child = this.child;
    if (!child) return;
    const gone = new Promise<void>((r) => {
      if (child.exitCode !== null || child.signalCode !== null) r();
      else child.once("exit", () => r());
    });
    try {
      child.stdin?.write(JSON.stringify({ jsonrpc: "2.0", method: "shutdown" }) + "\n");
      child.stdin?.end();
    } catch {
      // already closed
    }
    const timer = setTimeout(() => this.kill(child), graceMs);
    await gone;
    clearTimeout(timer);
  }
}

function firstLine(s: string): string {
  return s.trim().split("\n")[0] ?? "";
}

const live = new Set<WarmWorker>();
const shared = new Map<string, WarmWorker>();

process.once("exit", () => {
  for (const w of live) {
    const pid = w.pid;
    if (pid) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // already gone
      }
    }
  }
});

/** The one worker for this binary in this process (started on first call). */
export function sharedWorker(bin: string, flags: string[] = []): WarmWorker {
  const key = [bin, ...flags].join("\0");
  let w = shared.get(key);
  if (!w) {
    w = new WarmWorker({ command: [bin, "worker", ...flags], log: process.env.MOTION_MCP_WORKER_LOG ? (l) => console.error(`motion-sdk worker: ${l}`) : undefined });
    shared.set(key, w);
  }
  return w;
}

/** Whether the local tools should use the warm worker. */
export function workerEnabled(): boolean {
  return process.env.MOTION_MCP_WORKER !== "0";
}

/** Stop every shared worker (on server shutdown). */
export async function closeWorkers(): Promise<void> {
  const all = [...shared.values()];
  shared.clear();
  await Promise.all(all.map((w) => w.close()));
}

/** One line for a tool result: where the time went and what was reused. */
export function statsLine(s: WorkerStats | undefined): string {
  if (!s) return "";
  const parts = [`${s.elapsed_ms} ms`, `${s.dirty_nodes} dirty node(s)`, `cache ${s.cache_hits} hit(s) / ${s.cache_misses} miss(es)`];
  if (s.unchanged) parts.push("scene unchanged");
  if (typeof s.renderer === "string") parts.push(`${s.renderer} renderer`);
  return parts.join(", ");
}
