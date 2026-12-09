# Pyramid torch walk: source images, music and provenance

Images generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) and music generated
with **Eleven Music** (`eleven_music_v2_5`, ElevenLabs) for
`examples/ts/pyramid-torch-walk.ts`. Everything is original, made from the
prompts below; no photographs, scans, recordings or third-party artwork were
used. Google does not claim ownership of content generated through the Gemini
API; the derived files here are MIT OR Apache-2.0 like the rest of the repo.

The scene is set in Khufu's reign (4th Dynasty, about 2560 BCE), newly
finished and before the burial, so every prompt asks for freshly dressed,
intact stone, an open Ascending Passage, raised portcullis slabs, an empty
open coffer with its lid beside it, and no modern objects. The route and the
sizes in the prompts follow published surveys (Petrie 1883, Maragioglio and
Rinaldi, Lehner); see the header of the example for the artistic licence
taken.

## How the files are made

Same technique as the Relit room demo: each stage is one photographic plate,
plus a depth map and a normal map, relit live by the torch the viewer carries.
`examples/gen/gen_pyramid_plates.py` turns each photo + depth + normal into

- `<stage>.jpg`: the photo (2048 x 1152), used both as the lit colour map and
  as a dimmer self-lit layer so the unlit parts keep the photographed look;
- `<stage>_n.jpg`: the normal map (1536 x 864). Nano Banana returns normals in
  camera space, so the script converts each pixel into the tangent frame of
  the depth mesh before saving;
- `<stage>.glb`: a 160 x 90 grid pushed out along the camera rays of a 50
  degree lens to the depth of each pixel (near and far distances set per
  stage from the real sizes), cut where the depth jumps.

The Antechamber depth and normal maps were not generated: the image API
refused further requests once the account balance ran low, so
`ante.glb` and `ante_n.jpg` come from a procedural box room of the chamber's
real size with a little relief taken from the photo's luminance. The north
face is a flat plate (it is 70 m away), with no depth or normal map.

| File | From |
| --- | --- |
| `face.jpg` | prompt 2, then edit 3 |
| `descend.*` | prompt 1 (descend), edit 4 (descend), depth 5, normal 6 |
| `ascend.*` | prompt 1 (ascend), edit 4 (ascend), depth 5, normal 6 |
| `gallery.*` | prompt 1 (gallery), edit 4 (gallery), depth 5, normal 6 |
| `ante.*` | prompt 1 (ante), edit 4 (ante); maps procedural |
| `king.*` | prompt 1 (king), edit 4 (king), depth 5, normal 6 |
| `flame.jpg` | prompt 7, 2 x 2 flipbook for the torch flame |

All images were downscaled and saved as progressive JPEG for the web.

## Prompts

1. Stage plates (16:9, 2K). Each is the stage text followed by this shared
   style text:

   > Cinematic film still, real photography, shot on a full-frame cinema camera
   > with a 24mm lens at f/2.8, ISO 3200, lit only by the practical light of
   > one burning oil-and-linen torch held just out of frame at lower right,
   > close to the camera: warm flickering firelight that falls off quickly with
   > distance into deep black shadow, real stone grain and copper-chisel tool
   > marks, fine dust hanging in the torchlight, subtle film grain, natural
   > muted colour, true-to-life exposure. Historically accurate: the Great
   > Pyramid of Khufu, newly finished, about 2560 BCE, freshly dressed clean
   > stone, no modern lights, no rails, no handrails, no wooden walkways, no
   > signs, no graffiti, no damage. No CGI look, no video-game render, no
   > fantasy glow, no magic light, no people, no text, no logos.

   - descend:

     > Inside the Descending Passage of the Great Pyramid: a perfectly straight,
     > very narrow square tunnel, only 1.05 metres wide and 1.2 metres high,
     > sloping steeply DOWN away from the camera at 26 degrees, seen from inside
     > while crouching. Smooth fine white limestone walls, a flat floor and a
     > roof of large flat slabs, all with tight joints. The torchlight lights the
     > nearest few metres warmly and the tunnel recedes into total darkness, its
     > far end a black point. Claustrophobic, symmetrical one-point perspective.

   - ascend:

     > Inside the Ascending Passage of the Great Pyramid: a perfectly straight,
     > very narrow square tunnel, only 1.05 metres wide and 1.2 metres high,
     > sloping steeply UP away from the camera at 26 degrees, seen from inside
     > while crouching at the bottom. Smooth fine limestone walls with tight
     > joints, the passage open and empty, its floor rising ahead. The torchlight
     > lights the nearest few metres warmly and the tunnel climbs into total
     > darkness. Claustrophobic, symmetrical one-point perspective, the camera
     > tilted slightly up the slope.

   - gallery:

     > Inside the Grand Gallery of the Great Pyramid, the hero view, standing at
     > its lower end looking up its length. A very tall narrow corridor, 46
     > metres long, sloping up at 26 degrees, 8.6 metres high: vertical smooth
     > limestone walls for the lowest 2.3 metres, then seven corbelled courses
     > each overhanging the one below by a hand's breadth, so the walls step
     > inward to a narrow ceiling of slabs high above. Along each side of the
     > floor runs a low stone ramp about half a metre high and half a metre wide
     > with rectangular slots cut into its top at regular intervals; between the
     > ramps a sunken channel about one metre wide climbs the slope. Torchlight
     > warmly lights the lower walls and ramps nearby; the corbelled courses
     > climb into deep shadow and the far upper end vanishes into black. Awe-
     > inspiring scale, symmetrical perspective.

   - ante:

     > Inside the Antechamber of the Great Pyramid: a small narrow stone chamber
     > about 3 metres long, 1.65 metres wide and 3.8 metres high. The lower side
     > walls are polished red Aswan granite; cut into them are three pairs of
     > tall vertical grooves, and in the grooves hang three thick slabs of
     > granite raised up near the ceiling, held up by ropes passing over round
     > wooden logs resting in half-round notches across the top of the walls,
     > ready to be lowered. Ahead, a low dark square doorway about 1.1 metres
     > high leads on into blackness. Torchlight warmly lights the granite and the
     > ropes; the ceiling is in deep shadow.

   - king:

     > Inside the King's Chamber of the Great Pyramid: a large rectangular room
     > built entirely of huge polished red Aswan granite blocks laid in level
     > courses, 10.5 metres long, 5.2 metres wide and 5.8 metres high, with a
     > flat ceiling of enormous granite beams. At the far end of the room stands
     > the royal sarcophagus: a plain, undecorated, rectangular box of dark red
     > granite about 2.3 metres long and 1 metre high, open at the top, and its
     > heavy flat granite lid lying beside it on low wooden blocks on the floor.
     > The camera stands near the middle of the room looking toward the
     > sarcophagus. Torchlight warmly lights the floor, the sarcophagus and the
     > nearer walls; the corners and ceiling fall into deep black.

   (The first north-face prompt, `face`, was replaced by prompt 2.)

2. `face.jpg`, with the shared style text:

   > Night exterior photograph at the foot of the north face of the newly
   > finished Great Pyramid of Giza, about 2560 BCE. The camera stands on flat
   > desert sand about 40 metres out from the base, at the centre of the north
   > side, looking up at the colossal face: one single smooth, continuous
   > sloping plane of polished white Tura limestone casing at 51.8 degrees, its
   > joints so fine they are almost invisible, NOT stepped, no visible block
   > courses, rising to a sharp apex against the sky. About 17 metres up the
   > face, a little to the left of the centre line, the original entrance: one
   > small dark square doorway flush in the smooth white face. Clear moonless
   > sky full of stars with the Milky Way; the white casing glows faintly cold
   > blue-grey in the starlight; the sand in the foreground catches warm light
   > from a torch held just out of frame at lower right; no torch visible in
   > frame. Vast scale, utterly quiet, no other buildings, no people, no city
   > lights.

3. `face.jpg` edit, sent with the result of prompt 2:

   > Edit this photo: remove the doorway structure at the bottom left corner of
   > the pyramid so the casing there is the same smooth unbroken white
   > limestone as the rest of the face. Then add the original entrance in the
   > right place: one small dark square doorway set flush into the smooth
   > sloping face, about one tenth of the way up from the base to the apex, a
   > little to the left of the face's centre line, tiny compared with the vast
   > face. Keep the exact framing, composition, camera position, lens,
   > lighting, colours and every stone exactly as they are, photoreal, no CGI
   > look.

4. Torch removal edits (the plates first came back with a torch in frame),
   sent with each plate:

   - descend:

     > Edit this photo: remove the burning torch and its stick completely,
     > filling in the stone floor and walls behind it so they match their
     > surroundings; the warm firelight still comes from a torch just out of
     > frame at lower right, close to the camera. Also make it unmistakable that
     > the passage slopes steeply DOWN away from the camera at 26 degrees: the
     > floor drops away ahead and the roof slab line descends parallel to it,
     > like looking down a steep straight chute. Keep the exact framing,
     > composition, camera position, lens, lighting, colours and every stone
     > exactly as they are, photoreal, no CGI look.

   - ascend:

     > Edit this photo: remove the burning torch and its stick completely,
     > filling in the stone floor and walls behind it so they match their
     > surroundings; the warm firelight still comes from a torch just out of
     > frame at lower right, close to the camera. Also make it unmistakable that
     > the passage climbs steeply UP away from the camera at 26 degrees: the
     > floor rises ahead like a steep ramp and the roof rises parallel to it.
     > Keep the exact framing, composition, camera position, lens, lighting,
     > colours and every stone exactly as they are, photoreal, no CGI look.

   - gallery:

     > Edit this photo: remove the burning torch and its stick completely,
     > filling in the stone floor and walls behind it so they match their
     > surroundings; the warm firelight still comes from a torch just out of
     > frame at lower right, close to the camera. Keep the exact framing,
     > composition, camera position, lens, lighting, colours and every stone
     > exactly as they are, photoreal, no CGI look.

   - ante:

     > Edit this photo: remove the burning torch and its stick completely,
     > filling in the stone floor and walls behind it so they match their
     > surroundings; the warm firelight still comes from a torch just out of
     > frame at lower right, close to the camera. Keep the exact framing,
     > composition, camera position, lens, lighting, colours and every stone
     > exactly as they are, photoreal, no CGI look.

   - king:

     > Edit this photo: remove the burning torch and its stick completely,
     > filling in the stone floor and walls behind it so they match their
     > surroundings; the warm firelight still comes from a torch just out of
     > frame at lower right, close to the camera. Keep the exact framing,
     > composition, camera position, lens, lighting, colours and every stone
     > exactly as they are, photoreal, no CGI look.

5. Depth maps, sent with each edited plate:

   > Convert this photo into its depth map, pixel-aligned with exactly the same
   > framing, composition and every surface in the same place: greyscale, pure
   > white = closest to the camera, pure black = farthest (any sky or unlit
   > distant end of a tunnel is pure black), smooth continuous gradients along
   > the walls, floor and ceiling as they recede, crisp edges where nearer
   > objects overlap the surfaces behind them. Flat greyscale depth data only,
   > no texture detail, no shading, no lighting, no text.

6. Normal maps, sent with each edited plate:

   > Convert this photo into its tangent-space surface normal map, pixel-
   > aligned with exactly the same framing, composition and every surface in
   > the same place: OpenGL convention, red = surface facing right, green =
   > surface facing up, blue = facing the camera; flat surfaces facing the
   > camera are exactly RGB (128,128,255) lavender blue; the walls, floor and
   > ceiling of the passage shown with their true orientations, plus the relief
   > of every block joint, chisel mark, crack, ramp, slot and edge. Output only
   > the normal map, no shading, no lighting, no text.

7. `flame.jpg`:

   > > A sprite sheet on a pure black background: four frames of the same small
   > > hand-held torch flame in a 2 by 2 grid, each frame centred in its
   > quarter    > with black space around it, the flame flickering slightly
   > differently in    > each frame. Warm natural fire from an ancient oil-
   > soaked linen torch:    > bright yellow-white core, orange body, red tips
   > licking upwards, a few    > tiny sparks, no stick, no hand, no smoke,
   > nothing else. Photorealistic    > fire, pure black background, no text.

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
plates and score.
