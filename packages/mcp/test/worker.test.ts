// WarmWorker against a fake worker script: reuse, restart after a crash or a
// timeout, retry of a call cut off by a crash, a binary without worker mode,
// and clean shutdown. No motion-sdk binary needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WarmWorker, WorkerCrash, WorkerError, WorkerUnavailable } from "../src/worker.ts";

const dir = mkdtempSync(join(tmpdir(), "motion-worker-test-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));

const fake = join(dir, "fake-worker.mjs");
writeFileSync(fake, `
import { createInterface } from "node:readline";
import { existsSync, writeFileSync } from "node:fs";
const reply = (id, result) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, result }) + "\\n");
createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "hello") return reply(id, { protocol: 1, version: "test", mode: "cpu", pid: process.pid, methods: [] });
  if (method === "echo") return reply(id, { params, pid: process.pid });
  if (method === "fail") return process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, message: "bad params" } }) + "\\n");
  if (method === "crash") { console.error("boom"); process.exit(3); }
  if (method === "crash_once") {
    if (!existsSync(params.marker)) { writeFileSync(params.marker, ""); process.exit(3); }
    return reply(id, { pid: process.pid });
  }
  if (method === "hang") return;
  if (method === "shutdown") { if (id !== undefined) reply(id, { ok: true }); process.exit(0); }
});
`);

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

const until = async (f: () => boolean, ms = 3000) => {
  const end = Date.now() + ms;
  while (!f() && Date.now() < end) await new Promise((r) => setTimeout(r, 20));
  return f();
};

test("reuses one process across calls", async () => {
  const w = new WarmWorker({ command: [process.execPath, fake] });
  const a = await w.call<{ pid: number; params: unknown }>("echo", { x: 1 });
  const b = await w.call<{ pid: number }>("echo", { x: 2 });
  assert.deepEqual(a.params, { x: 1 });
  assert.equal(a.pid, b.pid);
  assert.equal(w.restarts, 0);
  await assert.rejects(w.call("fail"), (e: Error) => e instanceof WorkerError && (e as WorkerError).code === -32602);
  assert.equal((await w.call<{ pid: number }>("echo")).pid, a.pid, "an error answer keeps the process");
  await w.close();
  assert.ok(await until(() => !alive(a.pid)), "closed worker exits");
});

test("restarts after a crash and retries the cut-off call", async () => {
  const w = new WarmWorker({ command: [process.execPath, fake] });
  const first = (await w.call<{ pid: number }>("echo")).pid;
  await assert.rejects(w.call("crash", {}, { retry: false }), (e: Error) => e instanceof WorkerCrash && /boom|code 3/.test(e.message));
  const second = (await w.call<{ pid: number }>("echo")).pid;
  assert.notEqual(first, second);
  assert.equal(w.restarts, 1);
  const r = await w.call<{ pid: number }>("crash_once", { marker: join(dir, "marker") });
  assert.notEqual(r.pid, second, "retried on a new process");
  assert.equal(w.restarts, 2);
  await w.close();
});

test("a call that times out kills the stuck process; the next call starts a new one", async () => {
  const w = new WarmWorker({ command: [process.execPath, fake] });
  const first = (await w.call<{ pid: number }>("echo")).pid;
  await assert.rejects(w.call("hang", {}, { timeoutMs: 200, retry: false }), /did not answer hang/);
  assert.ok(await until(() => !alive(first)));
  assert.notEqual((await w.call<{ pid: number }>("echo")).pid, first);
  await w.close();
});

test("gives up after repeated crashes", async () => {
  const w = new WarmWorker({ command: [process.execPath, fake], maxRestarts: 1 });
  for (let i = 0; i < 2; i++) await assert.rejects(w.call("crash", {}, { retry: false }), WorkerCrash);
  await assert.rejects(w.call("echo"), /crashed 2 times/);
  await w.close();
});

test("a binary without worker mode is reported as unavailable", async () => {
  const w = new WarmWorker({ command: [process.execPath, "-e", `console.error("error: unrecognized subcommand 'worker'"); process.exit(2)`] });
  await assert.rejects(w.call("echo"), WorkerUnavailable);
  assert.match(w.unsupported ?? "", /no worker mode/);
  await assert.rejects(w.call("echo"), WorkerUnavailable);
  const missing = new WarmWorker({ command: [join(dir, "no-such-binary")] });
  await assert.rejects(missing.call("echo"), WorkerUnavailable);
  assert.ok(!existsSync(join(dir, "no-such-binary")));
});
