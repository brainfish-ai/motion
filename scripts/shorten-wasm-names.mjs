#!/usr/bin/env node
// Shorten the wasm-bindgen import and export names in a built bundle.
//
// wasm-bindgen names every JS import `__wbg_<method>_<16 hex hash>` and many
// exports after their full Rust paths. A minifier can't rename them (they are
// object keys and `wasm.<name>` property reads), and the hashes don't
// compress, so they cost several KB of the JS a page loads. This renames them
// to short ids in both the .wasm and its glue .js. `memory` stays, because
// the loader reads it.
//
//   node scripts/shorten-wasm-names.mjs packages/core/wasm/webgpu
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const KEEP = new Set(["memory"]);
const dir = process.argv[2];
if (!dir) {
  console.error("usage: shorten-wasm-names.mjs <bundle dir>");
  process.exit(1);
}
const wasmPath = join(dir, "motion_sdk_bg.wasm");
const jsPath = join(dir, "motion_sdk.js");
const dtsPath = join(dir, "motion_sdk_bg.wasm.d.ts");
const bytes = readFileSync(wasmPath);
let js = readFileSync(jsPath, "utf8");

function readLeb(buf, pos) {
  let result = 0;
  let shift = 0;
  for (;;) {
    const b = buf[pos++];
    result += (b & 0x7f) * 2 ** shift;
    shift += 7;
    if (b < 0x80) return [result, pos];
  }
}
function leb(n) {
  const out = [];
  do {
    let b = n & 0x7f;
    n = Math.floor(n / 128);
    if (n) b |= 0x80;
    out.push(b);
  } while (n);
  return Buffer.from(out);
}
const str = (s) => {
  const b = Buffer.from(s, "utf8");
  return Buffer.concat([leb(b.length), b]);
};
function readStr(buf, pos) {
  const [len, p] = readLeb(buf, pos);
  return [buf.toString("utf8", p, p + len), p + len];
}

// Short ids: a, b, ... Z, aa, ab, ... (never a kept name or a JS keyword).
const RESERVED = new Set(["do", "if", "in", "for", "let", "new", "try", "var", "case", "else", "enum", "null", "this", "true", "void", "with"]);
let counter = 0;
function nextId() {
  const abc = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  for (;;) {
    let n = counter++;
    let s = abc[n % 52];
    n = Math.floor(n / 52);
    while (n > 0) {
      n -= 1;
      s = abc[n % 52] + s;
      n = Math.floor(n / 52);
    }
    if (!KEEP.has(s) && !RESERVED.has(s)) return s;
  }
}

const renames = new Map();
const parts = [bytes.subarray(0, 8)];
let pos = 8;
while (pos < bytes.length) {
  const id = bytes[pos];
  const [size, start] = readLeb(bytes, pos + 1);
  const end = start + size;
  if (id === 2 || id === 7) {
    let p = start;
    let count;
    [count, p] = readLeb(bytes, p);
    const out = [leb(count)];
    for (let i = 0; i < count; i++) {
      let module;
      if (id === 2) [module, p] = readStr(bytes, p);
      let name;
      [name, p] = readStr(bytes, p);
      // Skip the descriptor: kind byte plus its payload.
      const descStart = p;
      const kind = bytes[p++];
      if (id === 7) [, p] = readLeb(bytes, p);
      else if (kind === 0) [, p] = readLeb(bytes, p); // func type index
      else if (kind === 1) {
        p++; // reftype
        const flags = bytes[p++];
        [, p] = readLeb(bytes, p);
        if (flags & 1) [, p] = readLeb(bytes, p);
      } else if (kind === 2) {
        const flags = bytes[p++];
        [, p] = readLeb(bytes, p);
        if (flags & 1) [, p] = readLeb(bytes, p);
      } else if (kind === 3) p += 2; // valtype, mutability
      else if (kind === 4) {
        p++;
        [, p] = readLeb(bytes, p);
      } else throw new Error(`unknown ${id === 2 ? "import" : "export"} kind ${kind}`);
      const desc = bytes.subarray(descStart, p);
      const glueImport = id === 2 && module === "./motion_sdk_bg.js";
      if ((glueImport || id === 7) && !KEEP.has(name)) {
        const key = `${id}:${name}`;
        if (!renames.has(key)) renames.set(key, nextId());
        name = renames.get(key);
      }
      if (id === 2) out.push(str(module));
      out.push(str(name), desc);
    }
    if (p !== end) throw new Error(`section ${id}: parsed ${p - start} of ${size} bytes`);
    const body = Buffer.concat(out);
    parts.push(Buffer.from([id]), leb(body.length), body);
  } else {
    parts.push(bytes.subarray(pos, end));
  }
  pos = end;
}

// Escape every regex metacharacter (backslash included), not just `$`.
const esc = (s) => s.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&");
let missing = 0;
for (const [key, short] of renames) {
  const [kind, name] = [key.slice(0, 1), key.slice(2)];
  const before = js;
  if (kind === "2") {
    // `        <name>: function(` inside the import object.
    js = js.replace(new RegExp(`(\\n\\s+)${esc(name)}(: function)`), `$1${short}$2`);
  } else {
    js = js.replace(new RegExp(`\\bwasm\\.${esc(name)}\\b`, "g"), `wasm.${short}`);
  }
  if (js === before && kind === "2") missing++;
}
if (missing) throw new Error(`${missing} imports not found in ${jsPath}`);
if (/\bwasm\.(__wbg_|__wbindgen_|wasm_bindgen_)/.test(js)) {
  throw new Error(`unrenamed wasm export left in ${jsPath}`);
}
writeFileSync(wasmPath, Buffer.concat(parts));
writeFileSync(jsPath, js);
if (existsSync(dtsPath)) {
  let dts = readFileSync(dtsPath, "utf8");
  for (const [key, short] of renames) {
    if (key.startsWith("7:")) {
      dts = dts.replace(new RegExp(`\\b${esc(key.slice(2))}\\b`, "g"), short);
    }
  }
  writeFileSync(dtsPath, dts);
}
console.error(`${dir}: renamed ${renames.size} wasm imports and exports`);
