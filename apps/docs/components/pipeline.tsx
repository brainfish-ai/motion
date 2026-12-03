const mono = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"

function Box({ x, y, w, h, title, lines = [], strong = false }: { x: number; y: number; w: number; h: number; title: string; lines?: string[]; strong?: boolean }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="8" fill={strong ? "color-mix(in srgb, var(--foreground) 6%, var(--card))" : "var(--card)"} stroke="var(--foreground)" strokeOpacity={strong ? 0.9 : 0.45} strokeWidth={strong ? 1.4 : 1} />
      <text x={x + w / 2} y={y + (lines.length ? 24 : h / 2 + 5)} textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--foreground)" fontFamily={strong ? mono : "inherit"}>
        {title}
      </text>
      {lines.map((l, i) => (
        <text key={l} x={x + w / 2} y={y + 44 + i * 17} textAnchor="middle" fontSize="12" fill="var(--subtle)">
          {l}
        </text>
      ))}
    </g>
  )
}

function Arrow({ x1, y1, x2, y2, label }: { x1: number; y1: number; x2: number; y2: number; label?: string }) {
  const horizontal = y1 === y2
  const dir = horizontal ? Math.sign(x2 - x1) : Math.sign(y2 - y1)
  return (
    <g stroke="var(--foreground)" strokeOpacity="0.6" fill="none">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      {horizontal ? (
        <path d={`M${x2 - 6 * dir} ${y2 - 4} L${x2} ${y2} L${x2 - 6 * dir} ${y2 + 4}`} />
      ) : (
        <path d={`M${x2 - 4} ${y2 - 6 * dir} L${x2} ${y2} L${x2 + 4} ${y2 - 6 * dir}`} />
      )}
      {label && (
        <text x={horizontal ? (x1 + x2) / 2 : x1 + 8} y={horizontal ? y1 - 7 : (y1 + y2) / 2} textAnchor={horizontal ? "middle" : "start"} fontSize="11" fill="var(--subtle)" stroke="none">
          {label}
        </text>
      )}
    </g>
  )
}

/** Agent -> typed TypeScript -> checks -> scene JSON -> wgpu -> outputs. */
export function Pipeline() {
  return (
    <figure className="my-6 overflow-x-auto border border-border bg-card p-3">
      <svg viewBox="0 0 960 330" role="img" aria-label="Pipeline: an agent writes typed TypeScript with @motion-sdk/scene; tsc, validate and verify check it and return fixes to the agent; it becomes the scene JSON document; the wgpu renderer draws it in the browser player or exports MP4, GIF and PNG." className="h-auto w-full min-w-[640px]">
        <Box x={16} y={30} w={150} h={80} title="Agent" lines={["writes a scene", "from a brief"]} />
        <Arrow x1={166} y1={70} x2={206} y2={70} />
        <Box x={206} y={20} w={210} h={100} title="Typed TypeScript" lines={["@motion-sdk/scene", "defineScene, track, patch"]} strong />
        <Arrow x1={416} y1={70} x2={456} y2={70} />
        <Box x={456} y={20} w={210} h={100} title="Checks" lines={["tsc --strict", "validate, verify"]} />
        <Arrow x1={666} y1={70} x2={706} y2={70} />
        <Box x={706} y={20} w={236} h={100} title="Scene JSON" lines={["one document,", "streamed as patches"]} />
        {/* feedback: checks -> agent */}
        <g stroke="var(--foreground)" strokeOpacity="0.5" fill="none" strokeDasharray="4 3">
          <path d="M561 120 V150 H91 V112" />
          <path d="M87 118 L91 110 L95 118" />
        </g>
        <text x={326} y={144} textAnchor="middle" fontSize="11" fill="var(--subtle)">errors with a path and a suggested fix</text>
        {/* down to renderer */}
        <Arrow x1={824} y1={120} x2={824} y2={190} />
        <Box x={456} y={190} w={486} h={110} title="wgpu renderer (Rust)" lines={["one renderer for every target", "deterministic: scene time and seed in, same pixels out"]} strong />
        <Arrow x1={456} y1={245} x2={346} y2={245} />
        <Box x={120} y={205} w={210} h={80} title="Browser player" lines={["WebGPU, WebGL2 fallback"]} />
        <text x={393} y={238} textAnchor="middle" fontSize="11" fill="var(--subtle)">wasm</text>
        <g>
          <text x={600} y={282} textAnchor="middle" fontSize="12" fill="var(--subtle)">motion-sdk CLI: MP4, GIF, PNG</text>
        </g>
      </svg>
    </figure>
  )
}
