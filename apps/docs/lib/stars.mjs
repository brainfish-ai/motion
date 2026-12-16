// A GitHub star count as the buttons show it: 999, 1.2k, 12k, 1.2m. Rounds
// down so the count is never overstated.
/** @param {number} n */
export function formatStars(n) {
  const short = (/** @type {number} */ v, /** @type {string} */ unit) => `${v >= 10 ? Math.floor(v) : Math.floor(v * 10) / 10}${unit}`
  if (n >= 1_000_000) return short(n / 1_000_000, "m")
  if (n >= 1_000) return short(n / 1_000, "k")
  return String(n)
}
