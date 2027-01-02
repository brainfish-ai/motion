// A ZIP writer for game builds: UTF-8 names, deflate where it helps, no ZIP64.

export interface ZipEntry {
  path: string;
  data: Uint8Array | string;
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(data: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export async function compress(data: Uint8Array, format: "gzip" | "deflate-raw"): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new CompressionStream(format));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** 2020-01-01 00:00 in MS-DOS form, so the same files always give the same archive. */
const DOS_DATE = ((2020 - 1980) << 9) | (1 << 5) | 1;
const UTF8_NAMES = 0x0800;
const MAX = 0xffffffff;

function record(fields: [size: 2 | 4, value: number][]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(fields.reduce((sum, [size]) => sum + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

export async function zip(entries: ZipEntry[]): Promise<Uint8Array<ArrayBuffer>> {
  if (entries.length > 0xffff) throw new Error("too many files for a ZIP");
  const seen = new Set<string>();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  const directory: Uint8Array<ArrayBuffer>[] = [];
  let offset = 0;
  for (const entry of entries) {
    const path = entry.path;
    if (!path || path.startsWith("/") || path.includes("\\") || path.split("/").includes("..")) {
      throw new Error(`"${path}" is not a relative ZIP path`);
    }
    if (seen.has(path)) throw new Error(`"${path}" is in the ZIP twice`);
    seen.add(path);
    const name = new TextEncoder().encode(path);
    const data = typeof entry.data === "string" ? new TextEncoder().encode(entry.data) : new Uint8Array(entry.data);
    const deflated = await compress(data, "deflate-raw");
    const method = deflated.length < data.length ? 8 : 0;
    const body = method === 8 ? deflated : data;
    if (offset + body.length > MAX || data.length > MAX) throw new Error("the build is too large for a ZIP");
    const shared: [2 | 4, number][] = [
      [2, 20],
      [2, UTF8_NAMES],
      [2, method],
      [2, 0],
      [2, DOS_DATE],
      [4, crc32(data)],
      [4, body.length],
      [4, data.length],
      [2, name.length],
      [2, 0],
    ];
    const local = record([[4, 0x04034b50], ...shared]);
    parts.push(local, name, body);
    directory.push(record([[4, 0x02014b50], [2, 20], ...shared, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += local.length + name.length + body.length;
  }
  const size = directory.reduce((sum, part) => sum + part.length, 0);
  const end = record([
    [4, 0x06054b50],
    [2, 0],
    [2, 0],
    [2, entries.length],
    [2, entries.length],
    [4, size],
    [4, offset],
    [2, 0],
  ]);
  const out = new Uint8Array(offset + size + end.length);
  let at = 0;
  for (const part of [...parts, ...directory, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}
