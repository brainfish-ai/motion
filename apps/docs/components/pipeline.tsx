const mono = "ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace"

function Box({
  x,
  y,
  w,
  h,
  title,
  lines = [],
  strong = false,
}: {
  x: number
  y: number
  w: number
  h: number
  title: string
  lines?: string[]
  strong?: boolean
}) {
  const titleY = lines.length ? y + 24 : y + h / 2 + 5
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="8"
        fill={strong ? "color-mix(in srgb, var(--foreground) 6%, var(--card))" : "var(--card)"}
        stroke="var(--foreground)"
        strokeOpacity={strong ? 0.9 : 0.45}
        strokeWidth={strong ? 1.4 : 1}
      />
      <text x={x + w / 2} y={titleY} textAnchor="middle" fontSize="15" fontWeight="600" fill="var(--foreground)" fontFamily={strong ? mono : "inherit"}>
        {title}
      </text>
      {lines.map((l, i) => (
        <text key={`${l}-${i}`} x={x + w / 2} y={y + 44 + i * 16} textAnchor="middle" fontSize="12" fill="var(--subtle)">
          {l}
        </text>
      ))}
    </g>
  )
}

function Arrow({ x1, y1, x2, y2, label }: { x1: number; y1: number; x2: number; y2: number; label?: string }) {
  const horizontal = y1 === y2
  const dir = horizontal ? Math.sign(x2 - x1) || 1 : Math.sign(y2 - y1) || 1
  return (
    <g stroke="var(--foreground)" strokeOpacity="0.6" fill="none">
      <line x1={x1} y1={y1} x2={x2} y2={y2} />
      {horizontal ? (
        <path d={`M${x2 - 6 * dir} ${y2 - 4} L${x2} ${y2} L${x2 - 6 * dir} ${y2 + 4}`} />
      ) : (
        <path d={`M${x2 - 4} ${y2 - 6 * dir} L${x2} ${y2} L${x2 + 4} ${y2 - 6 * dir}`} />
      )}
      {label && (
        <text
          x={horizontal ? (x1 + x2) / 2 : x1 + 8}
          y={horizontal ? y1 - 8 : (y1 + y2) / 2}
          textAnchor={horizontal ? "middle" : "start"}
          fontSize="11"
          fill="var(--subtle)"
          stroke="none"
        >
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
      <svg
        viewBox="0 0 960 330"
        role="img"
        aria-label="Pipeline: an agent writes typed TypeScript with @motion-sdk/scene; tsc, validate and verify check it and return fixes to the agent; it becomes the scene JSON document; the wgpu renderer draws it in the browser player or exports MP4, GIF and PNG."
        className="h-auto w-full min-w-[640px]"
      >
        <Box x={16} y={30} w={150} h={80} title="Agent" lines={["writes a scene", "from a brief"]} />
        <Arrow x1={166} y1={70} x2={206} y2={70} />
        <Box x={206} y={20} w={210} h={100} title="Typed TypeScript" lines={["@motion-sdk/scene", "defineScene, track, patch"]} strong />
        <Arrow x1={416} y1={70} x2={456} y2={70} />
        <Box x={456} y={20} w={210} h={100} title="Checks" lines={["tsc --strict", "validate, verify"]} />
        <Arrow x1={666} y1={70} x2={706} y2={70} />
        <Box x={706} y={20} w={236} h={100} title="Scene JSON" lines={["one document,", "streamed as patches"]} />
        <g stroke="var(--foreground)" strokeOpacity="0.5" fill="none" strokeDasharray="4 3">
          <path d="M561 120 V150 H91 V112" />
          <path d="M87 118 L91 110 L95 118" />
        </g>
        <text x={326} y={144} textAnchor="middle" fontSize="11" fill="var(--subtle)">
          errors with a path and a suggested fix
        </text>
        <Arrow x1={824} y1={120} x2={824} y2={190} />
        <Box x={456} y={190} w={486} h={110} title="wgpu renderer (Rust)" lines={["one renderer for every target", "deterministic: scene time and seed in, same pixels out"]} strong />
        <Arrow x1={456} y1={245} x2={346} y2={245} />
        <Box x={120} y={205} w={210} h={80} title="Browser player" lines={["WebGPU, WebGL2 fallback"]} />
        <text x={393} y={238} textAnchor="middle" fontSize="11" fill="var(--subtle)">
          wasm
        </text>
        <text x={600} y={282} textAnchor="middle" fontSize="12" fill="var(--subtle)">
          motion-sdk CLI: MP4, GIF, PNG
        </text>
      </svg>
    </figure>
  )
}

const ARCHITECTURE_LABEL =
  "How a scene moves through the engine: an agent writes typed TypeScript with @motion-sdk/scene, which becomes a JSON scene or RFC 6902 patches. motion-sdk-spec validates the document and returns issues with a path and a suggested fix back to the agent. motion-sdk-core evaluates the scene graph, timeline and state machines. motion-sdk-render, a single wgpu renderer, draws on WebGPU, WebGL2, Vulkan, Metal and DX12, and fans out to the browser player in @motion-sdk/core and to motion-sdk-export, which writes MP4, GIF and PNG through the motion-sdk CLI."

function ArchitectureDesktop() {
  return (
    <svg viewBox="0 0 960 652" role="img" aria-label={ARCHITECTURE_LABEL} className="hidden h-auto w-full md:block">
      <Box x={24} y={36} w={170} h={80} title="Agent" lines={["writes a scene", "from a brief"]} />
      <Arrow x1={194} y1={76} x2={250} y2={76} />
      <Box x={250} y={28} w={300} h={96} title="Typed TypeScript" lines={["@motion-sdk/scene", "defineScene, track, patch"]} strong />
      <Arrow x1={550} y1={76} x2={620} y2={76} />
      <Box x={620} y={28} w={276} h={96} title="Scene JSON" lines={["one document, or", "RFC 6902 patches"]} />

      <Arrow x1={400} y1={124} x2={400} y2={176} />

      <Box x={250} y={176} w={300} h={88} title="motion-sdk-spec" lines={["types, schema, patches"]} strong />
      <Arrow x1={550} y1={220} x2={620} y2={220} label="validate" />
      <Box x={620} y={180} w={276} h={80} title="Issues" lines={["path + suggested_fix"]} />

      {/* Fix loop: issues around the right, back to the agent */}
      <g stroke="var(--foreground)" strokeOpacity="0.5" fill="none" strokeDasharray="4 3">
        <path d="M896 220 H932 V16 H109 V36" />
        <path d="M105 30 L109 38 L113 30" />
      </g>
      <text x={520} y={6} textAnchor="middle" fontSize="11" fill="var(--subtle)" dominantBaseline="hanging">
        errors with a path and a suggested fix
      </text>

      <Arrow x1={400} y1={264} x2={400} y2={308} />
      <Box x={250} y={308} w={300} h={88} title="motion-sdk-core" lines={["scene graph, state machines", "timeline at any t"]} />

      <Arrow x1={400} y1={396} x2={400} y2={440} />
      <Box x={200} y={440} w={400} h={88} title="motion-sdk-render" lines={["one wgpu renderer", "WebGPU, WebGL2, Vulkan, Metal, DX12"]} strong />

      <Arrow x1={300} y1={528} x2={180} y2={564} />
      <Arrow x1={500} y1={528} x2={690} y2={564} />
      <Box x={40} y={564} w={280} h={68} title="Browser player" lines={["@motion-sdk/core, wasm"]} />
      <Box x={500} y={564} w={380} h={68} title="motion-sdk-export" lines={["motion-sdk CLI → MP4, GIF, PNG"]} />
    </svg>
  )
}

function ArchitectureMobile() {
  return (
    <svg viewBox="0 0 360 880" role="img" aria-label={ARCHITECTURE_LABEL} className="h-auto w-full md:hidden">
      <Box x={28} y={16} w={304} h={76} title="Agent" lines={["writes a scene from a brief"]} />
      <Arrow x1={180} y1={92} x2={180} y2={120} />
      <Box x={28} y={120} w={304} h={96} title="Typed TypeScript" lines={["@motion-sdk/scene", "defineScene, track, patch"]} strong />
      <Arrow x1={180} y1={216} x2={180} y2={256} />
      <text x={180} y={244} textAnchor="middle" fontSize="11" fill="var(--subtle)">
        scene JSON or RFC 6902 patches
      </text>
      <Box x={28} y={256} w={304} h={80} title="motion-sdk-spec" lines={["types, schema, patches"]} strong />
      <Arrow x1={180} y1={336} x2={180} y2={372} />
      <text x={180} y={360} textAnchor="middle" fontSize="11" fill="var(--subtle)">
        validate
      </text>
      <Box x={28} y={372} w={304} h={80} title="Issues" lines={["path + suggested_fix"]} />
      <g stroke="var(--foreground)" strokeOpacity="0.5" fill="none" strokeDasharray="4 3">
        <path d="M28 412 H12 V54 H28" />
        <path d="M8 60 L12 52 L16 60" />
      </g>
      <text x={20} y={230} textAnchor="middle" fontSize="10" fill="var(--subtle)" transform="rotate(-90 20 230)">
        back to the agent
      </text>
      <Arrow x1={180} y1={452} x2={180} y2={488} />
      <Box x={28} y={488} w={304} h={88} title="motion-sdk-core" lines={["scene graph, state machines", "timeline at any t"]} />
      <Arrow x1={180} y1={576} x2={180} y2={612} />
      <Box x={28} y={612} w={304} h={96} title="motion-sdk-render" lines={["one wgpu renderer", "WebGPU, WebGL2, Vulkan,", "Metal, DX12"]} strong />
      <Arrow x1={110} y1={708} x2={110} y2={748} />
      <Arrow x1={250} y1={708} x2={250} y2={748} />
      <Box x={16} y={748} w={156} h={96} title="Browser player" lines={["@motion-sdk/core", "wasm"]} />
      <Box x={188} y={748} w={156} h={96} title="Export" lines={["motion-sdk CLI", "MP4, GIF, PNG"]} />
    </svg>
  )
}

/**
 * Crate-level architecture for the Concepts intro: typed TypeScript in,
 * a validated scene document, then one renderer with two outputs.
 * A stacked layout is used below the `md` breakpoint so labels stay readable.
 */
export function Architecture() {
  return (
    <figure className="my-6 border border-border bg-card p-3 md:p-4">
      <ArchitectureDesktop />
      <ArchitectureMobile />
    </figure>
  )
}
