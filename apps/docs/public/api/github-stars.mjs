// GET /api/github-stars -> { "stars": 1234 } or { "stars": null }.
//
// A Vercel function: the static export copies public/ into out/, and the
// deploy treats out/api/*.mjs as functions (like api/mcp.mjs). The CDN keeps
// the answer for an hour, so GitHub sees about one unauthenticated request per
// hour per region. scripts/prepare.mjs calls fetchStars() once per build to
// bake the count into the pages; the browser only uses this to refresh it.
//
// GITHUB_TOKEN is optional and only ever sent to api.github.com.

const REPO = "brainfish-ai/motion"

export async function fetchStars({ timeout = 4000 } = {}) {
  const headers = { accept: "application/vnd.github+json", "user-agent": "motionsdk.dev", "x-github-api-version": "2022-11-28" }
  const token = process.env.GITHUB_TOKEN
  if (token) headers.authorization = `Bearer ${token}`
  try {
    const res = await fetch(`https://api.github.com/repos/${REPO}`, { headers, signal: AbortSignal.timeout(timeout) })
    if (!res.ok) return { stars: null, status: res.status }
    const n = (await res.json()).stargazers_count
    return { stars: Number.isInteger(n) && n >= 0 ? n : null, status: res.status }
  } catch {
    return { stars: null, status: 0 }
  }
}

export default async function handler(_req, res) {
  const { stars } = await fetchStars()
  res.statusCode = 200
  res.setHeader("content-type", "application/json; charset=utf-8")
  // A failure (rate limit, outage) is cached briefly so retries don't pile up.
  res.setHeader("cache-control", stars === null ? "public, s-maxage=300" : "public, s-maxage=3600, stale-while-revalidate=86400")
  res.end(JSON.stringify({ stars }))
}
