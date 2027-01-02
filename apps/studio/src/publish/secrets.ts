// Looks for credentials in everything a build carries. Findings never repeat the secret.

import type { SceneDocument } from "../engine/types";

const PATTERNS: [kind: string, pattern: RegExp][] = [
  ["Private key", /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----/g],
  ["Secret API key", /\bsk-(?:[a-z]+-)?[A-Za-z0-9_-]{20,}/g],
  ["Payment key", /\b(?:sk|rk)_live_[A-Za-z0-9]{16,}/g],
  ["Cloud access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b|\bAIza[0-9A-Za-z_-]{35}/g],
  ["Access token", /\b(?:gh[oprsu]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|hf_[A-Za-z0-9]{30,}|npm_[A-Za-z0-9]{36})/g],
  ["Signed token", /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g],
  [
    "Hard-coded credential",
    /\b(?:api[_-]?key|client[_-]?secret|secret[_-]?key|access[_-]?token|auth[_-]?token|password|passwd)["']?\s*[:=]\s*["'`][^"'`\s]{8,}["'`]/gi,
  ],
];

export interface SecretFinding {
  kind: string;
  /** `game.ts:12`, or a path into the scene document. */
  where: string;
  /** The first few characters only. */
  excerpt: string;
}

const redact = (match: string) => `${match.slice(0, 6)}…`;

function scanText(text: string, where: (index: number) => string, out: SecretFinding[]): void {
  const found: [number, number][] = [];
  for (const [kind, pattern] of PATTERNS) {
    for (const match of text.matchAll(pattern)) {
      const [from, to] = [match.index, match.index + match[0].length];
      // `apiKey: "sk-…"` is one secret, reported under its more specific kind.
      if (found.some(([a, b]) => from < b && to > a)) continue;
      found.push([from, to]);
      out.push({ kind, where: where(from), excerpt: redact(match[0]) });
    }
  }
}

const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;

export function findSecrets(doc: SceneDocument): SecretFinding[] {
  const out: SecretFinding[] = [];
  for (const { name, source } of doc.scripts) scanText(source, (i) => `${name}:${lineOf(source, i)}`, out);
  const walk = (value: unknown, path: string, key: string) => {
    if (typeof value === "string") {
      // Base64 image bytes are noise, not text anyone typed.
      if (/^data:[^,]*;base64,/.test(value)) return;
      // A key such as `password` only reads as a credential together with its value.
      scanText(key ? `${key}: "${value}"` : value, () => path, out);
    } else if (Array.isArray(value)) {
      value.forEach((item, i) => walk(item, `${path}[${i}]`, ""));
    } else if (value && typeof value === "object") {
      for (const [name, item] of Object.entries(value)) walk(item, path ? `${path}.${name}` : name, name);
    }
  };
  const { scripts: _, ...rest } = doc;
  walk(rest, "", "");
  return out;
}
