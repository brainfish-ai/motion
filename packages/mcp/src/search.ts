/**
 * Keyword search over docs pages and skills: no index service, no
 * embeddings, deterministic. Title and description hits weigh more than body
 * hits, and every query term found adds a bonus so pages that cover the whole
 * query rank first.
 */
import type { Content } from "./content.ts";

export interface SearchHit {
  kind: "doc" | "skill";
  /** `features/camera` or `skills/motion-sdk-camera`: pass to `read_doc`. */
  path: string;
  title: string;
  url: string;
  description: string;
  snippet: string;
  score: number;
}

const STOP = new Set(["a", "an", "the", "and", "or", "of", "to", "in", "on", "for", "with", "how", "do", "i", "is", "it", "my", "what", "can"]);

export function terms(query: string): string[] {
  return [...new Set(query.toLowerCase().split(/[^a-z0-9_]+/).filter((t) => t.length > 1 && !STOP.has(t)))];
}

function count(haystack: string, term: string): number {
  let n = 0;
  for (let i = haystack.indexOf(term); i !== -1; i = haystack.indexOf(term, i + term.length)) n++;
  return n;
}

function snippet(markdown: string, ts: string[]): string {
  const lines = markdown.split("\n").filter((l) => l.trim() && !l.startsWith("```"));
  const lower = lines.map((l) => l.toLowerCase());
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < lines.length; i++) {
    const s = ts.reduce((n, t) => n + (lower[i].includes(t) ? 1 : 0), 0);
    if (s > bestScore) { best = i; bestScore = s; }
  }
  const text = lines.slice(best, best + 3).join(" ").replace(/\s+/g, " ").trim();
  return text.length > 280 ? `${text.slice(0, 277)}...` : text;
}

export function search(content: Content, query: string, limit = 8): SearchHit[] {
  const ts = terms(query);
  if (!ts.length) return [];
  const docs = content.docs.map((d) => ({ kind: "doc" as const, path: d.path, title: d.title, url: `${content.site}${d.url}`, description: d.description, markdown: d.markdown }));
  const skills = content.skills.map((s) => ({ kind: "skill" as const, path: s.path, title: s.name, url: `https://github.com/brainfish-ai/motion/tree/main/${s.path}`, description: s.description, markdown: s.markdown }));
  const hits: SearchHit[] = [];
  for (const d of [...docs, ...skills]) {
    const title = d.title.toLowerCase();
    const desc = d.description.toLowerCase();
    const body = d.markdown.toLowerCase();
    const path = d.path.toLowerCase();
    let score = 0;
    let found = 0;
    for (const t of ts) {
      const b = count(body, t);
      const s = (title.includes(t) ? 8 : 0) + (path.includes(t) ? 5 : 0) + (desc.includes(t) ? 3 : 0) + Math.min(10, Math.log2(1 + b) * 2);
      if (s > 0) found++;
      score += s;
    }
    if (!found) continue;
    score *= found / ts.length;
    hits.push({ kind: d.kind, path: d.path, title: d.title, url: d.url, description: d.description, snippet: snippet(d.markdown, ts), score: Math.round(score * 100) / 100 });
  }
  return hits.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path)).slice(0, limit);
}
