// Rule-based scene checks. Mirrors crates/studio-cmd/src/verify.rs.

import * as fmt from "./format";
import type { SceneDocument, VerifyCheck, VerifyReport } from "./types";

const check = (label: string, value: string, tone: VerifyCheck["tone"]): VerifyCheck => ({
  label,
  value,
  tone,
});

const status = (label: string, ok: boolean, good: string, bad: string) =>
  ok ? check(label, good, "ok") : check(label, bad, "fail");

export function verify(doc: SceneDocument): VerifyReport {
  const started = performance.now();
  let clips = 0;
  let manifold = true;
  let knurl: string | null = null;

  for (const object of doc.objects) {
    const size = object.size_mm;
    if (!size) continue;
    for (const m of object.modifiers ?? []) {
      if (!m.enabled || m.kind !== "radial_knurl") continue;
      const teeth = m.params.teeth ?? 0;
      const pitch = m.params.pitch_mm ?? 0;
      const depth = m.params.depth_mm ?? 0;
      if (pitch <= 0) continue;
      manifold &&= teeth >= 3 && depth < (size.diameter / 2) * 0.5;
      if (pitch * teeth > Math.PI * size.diameter) clips++;
      knurl = `${fmt.num(teeth)} / ${fmt.num(pitch)}mm`;
    }
  }

  const key = doc.objects.find((o) => o.id === "softbox_key");
  if (key) {
    const [x, y, z] = key.transform.position;
    if (y < 0.3) clips++;
    if (Math.sqrt(x * x + y * y + z * z) < 0.6) clips++;
  }

  const outward = doc.objects.every((o) => o.transform.scale.every((s) => s > 0));
  const checks = [
    status("Manifold", manifold, "Pass", "Fail"),
    check("Collisions", `${clips} ${clips === 1 ? "clip" : "clips"}`, clips === 0 ? "val" : "fail"),
  ];
  if (doc.id === "architectural-desk-lamp") {
    const rim = key ? (Math.abs(key.transform.position[0]) - 0.9) * 0.444 : 0;
    checks.push(check("Knurl teeth", knurl ?? "off", "val"));
    checks.push(check("Arm rim EV", `${fmt.signed(rim)} stop`, "val"));
  } else {
    const meshes = doc.objects.filter((o) => o.kind === "mesh").length;
    checks.push(check("Meshes", String(meshes), "val"));
    checks.push(check("Exposure", `${fmt.signed(doc.post.exposure_ev)} EV`, "val"));
  }
  checks.push(status("Normals", outward, "Outward", "Inverted"));
  const millis = Math.floor(performance.now() - started);
  checks.push(check("Check time", millis === 0 ? "<1 ms" : `${millis} ms`, "val"));

  return { passed: manifold && outward && clips === 0, clips, checks };
}
