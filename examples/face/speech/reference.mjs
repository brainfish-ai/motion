#!/usr/bin/env node
// The reference sounds for the face evaluation (`lipsync_face.rs`) from a
// Montreal Forced Aligner TextGrid: every phone with its word, and the
// viseme class to check for M/B/P, F/V, rounded vowels and stressed open
// vowels.
//
//   node examples/face/speech/reference.mjs examples/face/speech/female.TextGrid > examples/face/speech/female.phones.json
import { readFileSync } from "node:fs";

const tiers = (text) => {
  const out = {};
  for (const block of text.split(/item \[\d+\]:/).slice(1)) {
    const name = /name = "([^"]*)"/.exec(block)?.[1];
    const spans = [...block.matchAll(/xmin = ([\d.]+)\s*\n\s*xmax = ([\d.]+)\s*\n\s*text = "([^"]*)"/g)];
    out[name] = spans.map((m) => ({ start: Number(m[1]), end: Number(m[2]), text: m[3] }));
  }
  return out;
};

const kind = (phone) => {
  const p = phone.replace(/\d$/, "");
  if (["M", "B", "P"].includes(p)) return "M/B/P";
  if (["F", "V"].includes(p)) return "F/V";
  if (["UW", "OW", "UH"].includes(p)) return "O/U";
  if (["AA1", "AE1", "EH1"].includes(phone)) return "A/E";
  return null;
};

const { words, phones } = tiers(readFileSync(process.argv[2], "utf8"));
const wordAt = (t) => words.find((w) => w.start <= t && t < w.end)?.text ?? "";
const list = phones.map((p) => ({
  phone: p.text || "_",
  word: p.text ? wordAt((p.start + p.end) / 2) : "",
  start: p.start,
  end: p.end,
  viseme: p.text ? kind(p.text) : null,
}));
process.stdout.write(JSON.stringify(list, null, 1) + "\n");
