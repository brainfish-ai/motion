// The live demos on /demos. Each id is a typed example in examples/ts/ (also
// used by apps/playground); scripts/prepare.mjs serializes it to
// public/demos/<id>.json with its source as <id>.ts.txt.

// `poster` is a looping GIF from scripts/render-demos.mjs.
// `clip` is an MP4 the native CLI renders from the same scene (also
// scripts/render-demos.mjs). The stage plays it instead of a live render for
// demos that need an engine feature the browser bundles leave out: physics
// is native and CLI only until its opt-in browser bundle ships.
/** @typedef {{ id: string, title: string, category: string, description: string, href: string, poster: string, gif?: [number, number], clip?: string }} Demo */

/** @type {Demo[]} */
export const demos = [
  { id: "launch-promo", title: "Launch promo: Off Register", category: "Motion & UI", description: "Three ink rings line up on paper, then lift off the page as a metal gyroscope.", href: "/docs/features/motion-graphics", poster: "/renders/demos/launch-promo.gif", gif: [0, 6] },
  { id: "comet-orb", title: "Comet orb", category: "Motion & UI", description: "The logo in motion: an orb orbits the wordmark and draws a fading particle comet trail.", href: "/docs/features/particles", poster: "/renders/demos/comet-orb.gif", gif: [0, 3] },
  { id: "viral-x-loop", title: "Viral X loop", category: "Motion & UI", description: "A seamless six-second loop built from keyframes and easing, ready for a social export.", href: "/docs/features/timeline", poster: "/renders/demos/viral-x-loop.gif", gif: [0, 2] },
  { id: "slide-hero", title: "Slide hero", category: "Motion & UI", description: "Product-style type and geometry moving together on one timeline.", href: "/docs/features/text", poster: "/renders/demos/slide-hero.gif" },
  { id: "hello-orb", title: "Hello orb", category: "Motion & UI", description: "The smallest typed scene: one orb, a label and a spring.", href: "/docs/concepts/typescript", poster: "/renders/demos/hello-orb.gif" },
  { id: "interactive-state-machine", title: "Interactive CTA orb", category: "Interactive", description: "Hover and click drive a state machine. Try it once the scene is playing.", href: "/docs/features/state-machines", poster: "/renders/demos/interactive-state-machine.gif" },
  { id: "orbital-booster", title: "Heavy-lift booster", category: "Characters & Worlds", description: "A hand-authored two-stage orbital booster on a dusk launch pad, with a lathed ogive fairing, lathed engine bells and extruded landing legs from the modelling kit. Seven seconds from ignition to climb. Not model output.", href: "/docs/features/modelling", poster: "/renders/demos/orbital-booster.webp", gif: [1.7, 5] },
  { id: "svg-painter", title: "SVG painter", category: "Characters & Worlds", description: "Vector drawings painted stroke by stroke inside a 3D scene.", href: "/docs/features/svg", poster: "/renders/demos/svg-painter.gif" },
  { id: "rig-octopus", title: "Rigged octopus", category: "Characters & Worlds", description: "IK chains and constraints animate eight tentacles from a few goals.", href: "/docs/guides/walk-cycle", poster: "/renders/demos/rig-octopus.gif" },
  { id: "city-block", title: "City block", category: "Characters & Worlds", description: "Prefabs, paths and a shot list make a small living world.", href: "/docs/features/prefabs", poster: "/renders/demos/city-block.gif" },
  { id: "physics-cloth", title: "Cloth", category: "Physics", description: "A cloth sheet drapes and settles, simulated deterministically.", href: "/docs/features/physics", poster: "/renders/demos/physics-cloth.gif", clip: "/renders/demos/physics-cloth.mp4" },
  { id: "physics-flag", title: "Flag in the wind", category: "Physics", description: "Wind forces ripple a pinned flag.", href: "/docs/features/physics", poster: "/renders/demos/physics-flag.gif", clip: "/renders/demos/physics-flag.mp4" },
  { id: "physics-demolition", title: "Demolition", category: "Physics", description: "Rigid bodies tumble when a wall gives way.", href: "/docs/features/physics", poster: "/renders/demos/physics-demolition.gif", clip: "/renders/demos/physics-demolition.mp4" },
  { id: "physics-flood", title: "Flash flood", category: "Physics", description: "Water rushes through a scene and carries debris with it.", href: "/docs/features/physics", poster: "/renders/demos/physics-flood.gif", clip: "/renders/demos/physics-flood.mp4" },
  { id: "physics-hand", title: "Articulated hand", category: "Physics", description: "A jointed hand closes and opens with physical contact.", href: "/docs/features/physics", poster: "/renders/demos/physics-hand.gif", clip: "/renders/demos/physics-hand.mp4" },
]
