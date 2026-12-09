# Layered puppet: source images and provenance

Source images generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) for
`examples/ts/layered-puppet.ts`. The character is an original design made from
the prompts below; no photographs or third-party artwork were used. Google
does not claim ownership of content generated through the Gemini API; the
derived files here are MIT OR Apache-2.0 like the rest of the repo.

**How the parts were made.** These are not Nano Banana 3's native layer
output (the API route used here does not offer it). The full character was
generated first, on flat chroma green. Then the full picture was sent back
four times as the reference, each time with a prompt asking Nano Banana 3 to
keep only one part on the same canvas and fill in what that part hid. So the
character was drawn as separate parts by the model, one edit per part.
`examples/gen/gen_layered_puppet_parts.py` keys each edit to alpha, splits the
arms edit into the two arms, and crops and quantises every part to 256
colours: `hair.png`, `body.png`, `arm_r.png`, `arm_l.png` and `head.png`
(about 410 KB in total). The full character itself is not shipped.

The rig, the breathing, the head turns and the camera are the scene's.

## Prompts

1. Full character (not shipped), 3:4, 2K:

   > Full-body character illustration of ONE original character, standing
   > straight, facing the viewer, centred, whole body inside the frame with
   > margin: a cheerful young apprentice inventor girl in clean modern anime
   > cel-shaded style, very long flowing teal hair down to her waist with a
   > short fringe, big amber eyes, small smile, oversized mustard-yellow work
   > jacket with rolled sleeves over a white shirt, a brown leather tool belt
   > with a wrench, dark green shorts, striped knee socks and chunky brown
   > boots. Pose: relaxed A-pose, both arms hanging down and slightly away
   > from the body so there is a clear gap of background between each arm and
   > the torso, hands open, feet slightly apart. Flat even lighting, crisp
   > clean line art. The entire background is perfectly flat pure chroma green
   > (#00FF00) with no shadow and no floor. Original design, no text, no
   > logos.

Each part prompt below was sent with the full character as the reference and
ends with: "Same canvas size, same framing, same position and scale,
pixel-aligned with the reference so the parts stack back together exactly;
the same art style, line art and colours; everything else is perfectly flat
pure chroma green (#00FF00). No text."

2. Back hair (`hair.png`):

   > Edit this character illustration: keep ONLY the part of her hair that
   > hangs behind her head and body (the long teal back hair visible on both
   > sides and behind her shoulders, down to the waist), as it would look with
   > the girl herself removed, with the hidden middle of the back hair filled
   > in naturally. Remove the face, the fringe, the body, the clothes, the arms
   > and the legs.

3. Head (`head.png`):

   > Edit this character illustration: keep ONLY her head: the face, eyes,
   > mouth, ears, the fringe and the hair on top of her head and framing her
   > face down to the jaw, plus the neck down to the collar. Remove all the
   > long hair that hangs below the jaw, the body, the jacket, the shirt, the
   > arms and the legs.

4. Body (`body.png`):

   > Edit this character illustration: keep ONLY her body without the arms
   > and without the head: the white shirt collar, the jacket torso, the tool
   > belt with the wrench, the shorts, the legs, the striped socks and the
   > boots. Remove the head, the neck, all of the hair and both arms
   > completely, and redraw the sides of the jacket torso where the arms and
   > hair covered them, with the shoulders ending in neat closed jacket seams.

5. Arms (`arm_r.png`, `arm_l.png`):

   > Edit this character illustration: keep ONLY her two arms: each
   > mustard-yellow jacket sleeve from the shoulder seam down, the rolled
   > cuffs, the forearms and the open hands, exactly where they are now, with
   > the parts hidden behind the hair filled in. Remove the head, all of the
   > hair, the torso, the shirt, the belt, the shorts and the legs.

Image models are not deterministic, so a new run gives a different character,
and the crop boxes printed by the script and the bone pivots in the scene
(`PARTS` and `BONES`) need updating to match.
