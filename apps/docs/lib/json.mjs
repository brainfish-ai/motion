// JSON the way people write it: anything that fits on a line stays on one
// line (`[0, 1.2, 7]`, `{ "preset": "orbit" }`), bigger values break up.

const WIDTH = 80

function inline(value) {
  if (Array.isArray(value)) return `[${value.map(inline).join(", ")}]`
  if (value && typeof value === "object") {
    const entries = Object.entries(value)
    if (!entries.length) return "{}"
    return `{ ${entries.map(([k, v]) => `${JSON.stringify(k)}: ${inline(v)}`).join(", ")} }`
  }
  return JSON.stringify(value)
}

export function formatJson(value, indent = "", used = indent.length) {
  const one = inline(value)
  if (used + one.length <= WIDTH || !value || typeof value !== "object") return one
  const inner = indent + "  "
  if (Array.isArray(value)) {
    return `[\n${value.map((v) => inner + formatJson(v, inner)).join(",\n")}\n${indent}]`
  }
  const entries = Object.entries(value).map(([k, v]) => {
    const key = `${JSON.stringify(k)}: `
    return inner + key + formatJson(v, inner, inner.length + key.length)
  })
  return `{\n${entries.join(",\n")}\n${indent}}`
}

/** Reformat JSON text; returns the input unchanged if it doesn't parse. */
export function prettyJson(text) {
  try {
    return formatJson(JSON.parse(text))
  } catch {
    return text
  }
}
