// Bounded concurrency for build scripts: run independent jobs (child
// processes, mostly) a few at a time and keep the results in input order, so
// output does not depend on the job count.

import { availableParallelism } from "node:os"

/** `fn` over `items` with at most `limit` in flight; results in input order. */
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i], i)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}

/** `--jobs N` (or `--jobs=N`) from `argv`, else one per core. */
export function jobsArg(argv, fallback = availableParallelism()) {
  const i = argv.findIndex((a) => a === "--jobs" || a.startsWith("--jobs="))
  if (i < 0) return fallback
  const v = Number(argv[i].includes("=") ? argv[i].split("=")[1] : argv[i + 1])
  if (!Number.isInteger(v) || v < 1) throw new Error("--jobs takes a whole number of at least 1")
  return v
}
