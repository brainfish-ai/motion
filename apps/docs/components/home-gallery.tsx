const examples = [
  ["materials", "Materials with a point of view", "Clay, chrome, glass, and a studio light rig. Start from a preset, then make it yours.", "/docs/features/materials"],
  ["particles", "Motion in the details", "Add sparks, trails, snow, and atmosphere to the same scene document.", "/docs/features/particles"],
  ["terrain", "Worlds, not just objects", "Build a landscape, place the camera, and give your scene somewhere to happen.", "/docs/features/terrain"],
  ["text", "Words that belong in the scene", "Compose type with geometry, light, and animation.", "/docs/features/text"],
  ["water", "A surface that moves", "Bring water into a scene without writing a renderer.", "/docs/features/water"],
  ["shapes", "Graphics in another dimension", "Use vector shapes as part of a larger motion composition.", "/docs/features/shapes"],
]

export function HomeGallery() {
  return <div className="gallery">{examples.map(([name, title, description, href]) => <a href={href} key={name}><figure>
    {/* Existing CLI-rendered stills: no autoplay or parallel GPU contexts. */}
    {/* eslint-disable-next-line @next/next/no-img-element */}
    <img src={`/renders/${name}.jpg`} alt={`Motion SDK ${name} example render`} width={640} height={480} loading="lazy" />
    <figcaption><h3>{title}</h3><p>{description}</p></figcaption>
  </figure></a>)}</div>
}
