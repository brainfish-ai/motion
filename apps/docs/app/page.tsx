import Link from "next/link"

const points = [
  ["A JSON scene spec", "Nodes, materials, lights, shots, keyframes, springs, particles, terrain, water and text in one document. `{}` is a valid scene."],
  ["Streamed patches", "RFC 6902 patches that render as they arrive. A transform patch updates one instance slot."],
  ["Errors with fixes", "Every issue has a JSON Pointer path and a suggested fix, often a ready patch."],
  ["Deterministic renders", "Same spec, same seed, same pixels, in the browser, natively and in CI."],
  ["One small runtime", "About 289 kB brotli on WebGPU, with the timeline, text, particles and post effects included."],
  ["Native and headless", "MP4, GIF and PNG from the CLI, with social presets, captions and loop checks."],
]

export default function Home() {
  return (
    <main className="container flex-1 pb-24">
      <section className="mx-auto max-w-3xl pt-20 pb-14 text-center">
        <h1 className="text-[40px] leading-[1.1] font-medium tracking-[-0.03em] text-balance sm:text-[52px]">
          An agent-native alternative to Three.js
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-foreground/65 text-balance">
          Written in Rust on WebGPU. Agents write a JSON scene, or stream it as
          patches. Motion SDK checks every step and renders the same pixels every
          time, live in the browser or headless to MP4.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/docs" className="bg-foreground px-4 py-2 text-sm font-medium text-background hover:bg-foreground/85">
            Get Started
          </Link>
          <Link href="/docs/agents/skills" className="border border-border px-4 py-2 text-sm font-medium hover:bg-foreground/[0.04]">
            Agent Skills
          </Link>
        </div>
        <pre className="mx-auto mt-8 inline-block border border-border bg-card px-4 py-2 text-start font-mono text-[13px]">
          npx skills@latest add brainfish-ai/motion
        </pre>
      </section>
      <section className="mx-auto grid max-w-5xl gap-px border border-border bg-border sm:grid-cols-2 lg:grid-cols-3">
        {points.map(([title, body]) => (
          <div key={title} className="bg-background p-6">
            <h2 className="font-medium">{title}</h2>
            <p className="mt-2 text-sm leading-relaxed text-foreground/65">{body.replace(/`/g, "")}</p>
          </div>
        ))}
      </section>
      <section className="mx-auto mt-16 max-w-5xl">
        <h2 className="text-xl font-medium tracking-[-0.01em]">Viral Opus 5.6 animations, rebuilt as scenes</h2>
        <p className="mt-2 text-foreground/65">
          The original Three.js render on the left, Motion SDK on the right. See the{" "}
          <Link href="/docs/guides/performance" className="underline underline-offset-2">numbers</Link>.
        </p>
        <div className="mt-6 flex flex-col gap-4">
          {["night-airport", "snowplow", "tank", "live-city"].map((name) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={name} src={`/benchmarks/${name}.jpg`} alt={`${name}: original and Motion SDK side by side`} className="w-full border border-border" />
          ))}
        </div>
      </section>
    </main>
  )
}
