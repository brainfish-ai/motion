import { test } from "node:test"
import assert from "node:assert/strict"
import { formatStars } from "./stars.mjs"
import handler, { fetchStars } from "../public/api/github-stars.mjs"

test("formats star counts compactly and never rounds up", () => {
  const cases = [[0, "0"], [2, "2"], [999, "999"], [1000, "1k"], [1250, "1.2k"], [1299, "1.2k"], [9999, "9.9k"], [12345, "12k"], [999999, "999k"], [1_250_000, "1.2m"]]
  for (const [n, text] of cases) assert.equal(formatStars(n), text, `${n}`)
})

const withFetch = async (impl, fn) => {
  const real = globalThis.fetch
  globalThis.fetch = impl
  try { return await fn() } finally { globalThis.fetch = real }
}

const call = async () => {
  const headers = {}
  const res = { statusCode: 0, body: "", setHeader: (k, v) => { headers[k] = v }, end: (b) => { res.body = b } }
  await handler({}, res)
  return { status: res.statusCode, headers, json: JSON.parse(res.body) }
}

test("serves the count with an hour of CDN cache", async () => {
  const out = await withFetch(async () => new Response(JSON.stringify({ stargazers_count: 1234 }), { status: 200 }), call)
  assert.deepEqual(out.json, { stars: 1234 })
  assert.match(out.headers["cache-control"], /s-maxage=3600/)
})

test("answers null, not 0 or an error, when GitHub fails", async () => {
  for (const impl of [async () => new Response("{}", { status: 403 }), async () => { throw new Error("offline") }, async () => new Response(JSON.stringify({ stargazers_count: "x" }), { status: 200 })]) {
    const out = await withFetch(impl, call)
    assert.equal(out.status, 200)
    assert.deepEqual(out.json, { stars: null })
    assert.match(out.headers["cache-control"], /s-maxage=300\b/)
  }
})

test("sends GITHUB_TOKEN to GitHub only when it is set", async () => {
  const seen = []
  const impl = async (url, init) => { seen.push([url, init.headers.authorization]); return new Response(JSON.stringify({ stargazers_count: 1 })) }
  const prev = process.env.GITHUB_TOKEN
  try {
    delete process.env.GITHUB_TOKEN
    await withFetch(impl, () => fetchStars())
    process.env.GITHUB_TOKEN = "test-token"
    await withFetch(impl, () => fetchStars())
  } finally {
    if (prev === undefined) delete process.env.GITHUB_TOKEN
    else process.env.GITHUB_TOKEN = prev
  }
  assert.deepEqual(seen, [["https://api.github.com/repos/brainfish-ai/motion", undefined], ["https://api.github.com/repos/brainfish-ai/motion", "Bearer test-token"]])
})
