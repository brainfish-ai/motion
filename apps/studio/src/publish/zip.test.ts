import { inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { crc32, zip } from "./zip";

/** Reads an archive back from its central directory, as an unzip tool does. */
function unzip(bytes: Uint8Array): Map<string, { method: number; data: Buffer }> {
  const buffer = Buffer.from(bytes);
  const end = buffer.length - 22;
  expect(buffer.readUInt32LE(end)).toBe(0x06054b50);
  const count = buffer.readUInt16LE(end + 10);
  let at = buffer.readUInt32LE(end + 16);
  expect(at + buffer.readUInt32LE(end + 12)).toBe(end);
  const out = new Map<string, { method: number; data: Buffer }>();
  for (let i = 0; i < count; i++) {
    expect(buffer.readUInt32LE(at)).toBe(0x02014b50);
    const method = buffer.readUInt16LE(at + 10);
    const crc = buffer.readUInt32LE(at + 16);
    const packed = buffer.readUInt32LE(at + 20);
    const size = buffer.readUInt32LE(at + 24);
    const nameLength = buffer.readUInt16LE(at + 28);
    const local = buffer.readUInt32LE(at + 42);
    const name = buffer.toString("utf8", at + 46, at + 46 + nameLength);
    expect(buffer.readUInt32LE(local)).toBe(0x04034b50);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const body = buffer.subarray(start, start + packed);
    const data = method === 8 ? inflateRawSync(body) : body;
    expect(data.length).toBe(size);
    expect(crc32(data)).toBe(crc);
    out.set(name, { method, data });
    at += 46 + nameLength;
  }
  return out;
}

describe("zip", () => {
  it("matches the CRC-32 check value", () => {
    expect(crc32(new TextEncoder().encode("123456789"))).toBe(0xcbf43926);
    expect(crc32(new Uint8Array())).toBe(0);
  });

  it("round trips text and bytes, deflating only what gets smaller", async () => {
    const text = "the same line again\n".repeat(200);
    const noise = Uint8Array.from({ length: 64 }, (_, i) => (i * 197 + 31) % 256);
    const files = unzip(
      await zip([
        { path: "index.html", data: text },
        { path: "assets/noise.bin", data: noise },
        { path: "empty.txt", data: "" },
        { path: "notes/café.txt", data: "crème" },
      ]),
    );
    expect([...files.keys()]).toEqual(["index.html", "assets/noise.bin", "empty.txt", "notes/café.txt"]);
    expect(files.get("index.html")!.method).toBe(8);
    expect(files.get("index.html")!.data.toString()).toBe(text);
    expect(files.get("assets/noise.bin")!.method).toBe(0);
    expect(new Uint8Array(files.get("assets/noise.bin")!.data)).toEqual(noise);
    expect(files.get("empty.txt")!.data.length).toBe(0);
    expect(files.get("notes/café.txt")!.data.toString()).toBe("crème");
  });

  it("gives the same bytes for the same files", async () => {
    const files = [{ path: "a.txt", data: "a".repeat(100) }];
    expect(await zip(files)).toEqual(await zip(files));
  });

  it("refuses paths that leave the archive root, and repeats", async () => {
    for (const path of ["/etc/passwd", "../up", "a/../../b", "a\\b", ""]) {
      await expect(zip([{ path, data: "x" }]), path).rejects.toThrow("relative");
    }
    await expect(zip([{ path: "a", data: "1" }, { path: "a", data: "2" }])).rejects.toThrow("twice");
  });
});
