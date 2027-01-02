import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSeed } from "../engine/seeds";
import type { SceneDocument } from "../engine/types";
import { licenceCheck, secretCheck } from "./checks";
import { assetsOf, BUNDLED_IMAGES } from "./licences";
import { findSecrets } from "./secrets";

const seed = () => structuredClone(loadSeed("street-tennis")!.document);

const withScript = (source: string): SceneDocument => {
  const doc = seed();
  doc.scripts.push({ ...doc.scripts[0]!, name: "net.ts", source });
  return doc;
};

// Assembled at run time, so no scanner takes this file for a leak.
const FAKE = {
  api: ["sk", "proj", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("-"),
  live: ["sk", "live", "A1b2C3d4E5f6G7h8I9j0"].join("_"),
  cloud: `AKIA${"ABCDEFGHIJKLMNOP"}`,
  token: `ghp_${"a1B2c3D4e5".repeat(4)}`,
  key: ["-----BEGIN", "RSA PRIVATE KEY-----"].join(" "),
  jwt: ["eyJhbGciOiJIUzI1NiJ9", "eyJzdWIiOiIxMjM0NTY3ODkwIn0", "dozjgNryP4J3jVmNHl0w5N"].join("."),
};

describe("secret scan", () => {
  it("passes a seeded game", () => {
    expect(findSecrets(seed())).toEqual([]);
    expect(secretCheck(seed()).status).toBe("pass");
  });

  it.each(Object.entries(FAKE))("finds a %s in a script, says where and does not repeat it", (_, value) => {
    const doc = withScript(`// setup\nconst value = "${value}";\n`);
    const found = findSecrets(doc);
    expect(found).toHaveLength(1);
    expect(found[0]!.where).toBe("net.ts:2");
    expect(found[0]!.excerpt.length).toBeLessThan(10);
    const check = secretCheck(doc);
    expect(check.status).toBe("fail");
    expect(JSON.stringify(check)).not.toContain(value.slice(8));
  });

  it("finds a hard-coded password by its name, in scripts and in the scene", () => {
    expect(findSecrets(withScript(`const config = { password: "hunter2hunter2" };`))).toHaveLength(1);
    const doc = seed();
    Object.assign(doc.objects[0]!, { with: { api_key: "0123456789abcdef" } });
    expect(findSecrets(doc)).toEqual([expect.objectContaining({ where: "objects[0].with.api_key" })]);
  });

  it("finds a key hidden in the scene and ignores embedded image bytes", () => {
    const doc = seed();
    doc.objects[0]!.name = FAKE.api;
    doc.materials[0]!.textures = { albedo: `data:image/png;base64,${FAKE.cloud}` };
    expect(findSecrets(doc).map((f) => f.where)).toEqual(["objects[0].name"]);
  });

  it("leaves ordinary code alone", () => {
    const source = `const key = "Space";\nconst token = tokens[0];\nif (password === undefined) ask();\nconst id = "task-list-item-with-a-long-name";`;
    expect(findSecrets(withScript(source))).toEqual([]);
  });
});

describe("licence scan", () => {
  const notices = { path: "THIRD_PARTY_NOTICES.txt", packages: 70, complete: true };
  const textured = (albedo: string) => {
    const doc = seed();
    doc.materials[0]!.textures = { albedo };
    return doc;
  };

  it("passes a game made of procedural shapes", () => {
    const check = licenceCheck(seed(), [], notices);
    expect(check.status).toBe("pass");
    expect(check.evidence.at(-1)).toContain("70 libraries");
  });

  it("warns when the runtime notices are missing", () => {
    expect(licenceCheck(seed(), [], null).status).toBe("warn");
    expect(licenceCheck(seed(), [], { ...notices, complete: false }).status).toBe("warn");
  });

  it.each([
    ["linear-gradient(0deg, #000000, #ffffff)", "procedural", "pass"],
    ["assets/watch.jpg", "bundled", "pass"],
    ["assets/made.png", "generated", "warn"],
    ["assets/found-somewhere.png", "unknown", "warn"],
    ["data:image/png;base64,AAAA", "unknown", "warn"],
    ["https://example.com/a.png", "remote", "fail"],
    ["//example.com/a.png", "remote", "fail"],
  ])("classes %s as %s", (source, origin, status) => {
    const steps = [{ path: "assets/made.png", status: "generated" }] as never;
    expect(assetsOf(textured(source), steps)[0]!.origin).toBe(origin);
    expect(licenceCheck(textured(source), steps, notices).status).toBe(status);
  });

  it("fails a drawing that loads something from outside, but not one with its namespace", () => {
    const drawing = (body: string) => {
      const doc = seed();
      doc.objects.push({ ...doc.objects[0]!, id: "mark", name: "Mark", svg: { src: `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>` } });
      return assetsOf(doc)[0]!.origin;
    };
    expect(drawing(`<rect width="1" height="1"/>`)).toBe("authored");
    expect(drawing(`<image href="https://example.com/a.png"/>`)).toBe("remote");
    expect(drawing(`<rect style="fill:url(//example.com/a.svg#p)"/>`)).toBe("remote");
  });

  it("knows every image that ships with Motion Studio", () => {
    const shipped = readdirSync(join(process.cwd(), "public/assets")).map((name) => `assets/${name}`);
    expect([...BUNDLED_IMAGES].sort()).toEqual(shipped.sort());
  });
});
