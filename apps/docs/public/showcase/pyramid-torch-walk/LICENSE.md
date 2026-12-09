# Pyramid torch walk: source images, music and provenance

Images generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) and music generated
with **Eleven Music** (`eleven_music_v2_5`, ElevenLabs) for
`examples/ts/pyramid-torch-walk.ts`. Everything is original, made from the
prompts below; no photographs, scans, recordings or third-party artwork were
used. Google does not claim ownership of content generated through the Gemini
API; the derived image files here are MIT OR Apache-2.0 like the rest of the
repo.

The pyramid itself (route, passages, chambers and their sizes) is modelled by
hand in the example from published surveys (Petrie 1883, Maragioglio and
Rinaldi, Lehner); see the header of the example for the figures and the
artistic licence taken.

The scene is set in Khufu's reign (4th Dynasty, about 2560 BCE), newly
finished, so every prompt asks for freshly dressed, intact stone with no
modern objects.

## Images

All were downscaled and saved as progressive JPEG for the web:

| File | From | Use |
| --- | --- | --- |
| `limestone.jpg` | 2K, 1:1, to 1536 x 1536 | passages and Grand Gallery |
| `limestone_normal.jpg` | 1K, from `limestone.jpg` | its normal map |
| `granite.jpg` | 2K, 1:1, to 1536 x 1536 | Antechamber, King's Chamber, coffer |
| `granite_normal.jpg` | 1K, from `granite.jpg` | its normal map |
| `casing.jpg` | 1K, 1:1 | the white Tura casing of the north face |
| `sky.jpg` | 2K, 16:9, to 2048 x 1152 | the night sky (self-lit) |
| `flame.jpg` | 1K, 1:1 | 2 x 2 flipbook for the torch flame (added on top) |

### Prompts

1. `limestone.jpg`:

   > Seamless tileable texture, straight-on orthographic view, flat even
   > lighting with no shadows or highlights: a wall of freshly dressed fine
   > white-cream Tura limestone ashlar blocks inside a newly finished ancient
   > Egyptian pyramid of the 4th Dynasty (about 2560 BCE). Large rectangular
   > blocks laid in level courses with hairline-tight joints, clean sharp
   > arrises, smooth surfaces showing faint parallel copper-chisel dressing
   > marks and a few very faint red-ochre masons' levelling lines. No erosion,
   > no damage, no graffiti, no modern objects. Fills the whole square frame
   > edge to edge, the pattern continues across all four edges so it tiles
   > seamlessly. Photorealistic material texture, no text, no logos.

2. `granite.jpg`:

   > Seamless tileable texture, straight-on orthographic view, flat even
   > lighting with no shadows or highlights: a polished wall of red Aswan
   > granite blocks as in a freshly built ancient Egyptian royal burial
   > chamber of the 4th Dynasty (about 2560 BCE). Coarse-grained rose-red
   > granite with pink feldspar, grey quartz and black mica speckles, large
   > rectangular blocks in level courses with tight fine joints, crisp edges,
   > smooth dressed faces. No damage, no modern objects. Fills the whole
   > square frame edge to edge and tiles seamlessly across all four edges.
   > Photorealistic material texture, no text, no logos.

3. `casing.jpg`:

   > Seamless tileable texture, straight-on orthographic view, flat even
   > lighting: the outer casing of a newly finished ancient Egyptian pyramid
   > about 2560 BCE, made of large smooth polished bright white Tura limestone
   > blocks, joints so fine they are barely visible hairlines, slightly creamy
   > white, clean and intact with no erosion. Fills the whole square frame
   > edge to edge and tiles seamlessly. Photorealistic material texture, no
   > text, no logos.

4. `sky.jpg`:

   > A wide view of a clear moonless night sky over the desert of the Giza
   > plateau in ancient Egypt around 2560 BCE: a deep blue-black sky full of
   > stars, the faint band of the Milky Way rising diagonally, a very low dark
   > desert horizon line along the bottom tenth of the frame with no
   > buildings, no lights, no city glow, only a faint warm haze at the
   > horizon. Natural, photorealistic astrophotography look, no text, no
   > logos, no people, no pyramid.

5. `flame.jpg`:

   > A sprite sheet on a pure black background: four frames of the same small
   > hand-held torch flame in a 2 by 2 grid, each frame centred in its quarter
   > with black space around it, the flame flickering slightly differently in
   > each frame. Warm natural fire from an ancient oil-soaked linen torch:
   > bright yellow-white core, orange body, red tips licking upwards, a few
   > tiny sparks, no stick, no hand, no smoke, nothing else. Photorealistic
   > fire, pure black background, no text.

6. `limestone_normal.jpg`, sent with `limestone.jpg` as the reference:

   > Convert this limestone block wall texture into its tangent-space normal
   > map, pixel-aligned with exactly the same framing and every block and
   > joint in the same place: the standard purple-blue normal map colours
   > (flat surface = RGB 128,128,255), recessed joint lines between blocks
   > shown as grooves with red and green edge shading, the faint chisel
   > dressing marks as very subtle ripples, block faces otherwise flat. Normal
   > map data only, no lighting, no colour texture, no text. Keep it
   > seamlessly tileable.

7. `granite_normal.jpg`, sent with `granite.jpg` as the reference:

   > Convert this red granite block wall texture into its tangent-space normal
   > map, pixel-aligned with exactly the same framing and every block and
   > joint in the same place: the standard purple-blue normal map colours
   > (flat surface = RGB 128,128,255), the fine joint lines between blocks
   > shown as narrow grooves with red and green edge shading, the crystal
   > grain as a very subtle fine speckle, block faces otherwise flat and
   > polished. Normal map data only, no lighting, no colour texture, no text.
   > Keep it seamlessly tileable.

## Music

`soundtrack.mp3` (58 s, 128 kbps) is an original instrumental generated with
Eleven Music (`eleven_music_v2_5`, 58 s, instrumental) on a paid ElevenLabs
plan. ElevenLabs' terms give output made on a paid plan a commercial licence
with no attribution required (see the
[Music Terms](https://elevenlabs.io/music-terms) for the media rights of each
plan). The demo page plays it in step with the scene once you turn the sound
on. The prompt:

> Original instrumental film score for a 58-second first-person torch-lit walk
> into the newly finished Great Pyramid of Giza in ancient Egypt, around 2560
> BCE, at night. Ancient Egyptian ambient: deep low drones, a slow sparse
> frame drum heartbeat, a breathy ney reed flute, soft plucked harp-like lyre,
> distant low male choir hum, mysterious and reverent, lots of space and
> reverb like a stone chamber. Structure: 0-8 s open desert night, very quiet
> airy drone and a lone flute phrase; 8-31 s descending then climbing narrow
> stone passages, tense low drone with soft frame drum pulse and creaking
> resonance, still sparse; 31-44 s the towering Grand Gallery, slow swelling
> crescendo, drums and choir hum rise, flute melody soars; 44-49 s a hushed
> pause as the walker ducks through a low granite doorway, almost silent
> drone; 49-58 s the granite King's Chamber, a second warm majestic swell with
> deep drum hits and choir, resolving into a long low drone that fades out at
> the very end. No vocals with words, no modern synth leads, no electronic
> beats, no pop elements.

The rendered film also mixes in two quiet ElevenLabs sound-effect loops (a
torch crackle and sandal footsteps on limestone); they are not shipped here.

Image and music models are not deterministic, so a new run gives different
stone, sky and score.
