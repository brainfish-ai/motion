# GPT-6.3 Astra × Seven Wonders

A 20-second launch film written end to end by `openai/gpt-6.3-astra` and rendered natively by Motion SDK. An OpenAI emblem opens it on a 6.3 plaque, a little robot collects four rival coins (Gemini, Anthropic, DeepSeek, Mistral) as it travels across the Seven Wonders of the World, and it closes on an `OpenAI × Motion SDK` end card.

Watch it at [motionsdk.dev/demos/gpt-63-astra](https://motionsdk.dev/demos/gpt-63-astra).

## What is here

| File | What it is |
| --- | --- |
| `gen_scene.py` | The scene generator GPT-6.3 Astra wrote: Python 3, standard library only. It builds the whole scene (609 nodes, 466 animation tracks, 14 shots, 606 frames at 30 fps) and checks its own timing, framing and grounding with asserts before writing anything. |
| `cues.json` | The four coin pickups and the end chime, in seconds. The generator writes it next to the scene; it was used to place the sound effects on the soundtrack. |
| `nb3_wonders/` | The seven backdrops (Great Wall, Petra, Colosseum, Chichén Itzá, Machu Picchu, Taj Mahal, Christ the Redeemer), generated with Nano Banana 3. `prompts.json` holds the prompt for each image. |
| `LICENSE.md` | Provenance of the generated files, and a note on the company marks the film draws. |

## How it was made

The model was called through the Vercel AI Gateway and wrote every change to `gen_scene.py` as search-and-replace edits, over five passes:

1. The OpenAI emblem on the opening plaque, the four rival coins as native SVG nodes with labels, and the native end card with the OpenAI and Motion SDK marks.
2. A self-critique of rendered frames: it fixed the Mistral mark's triangulation, the opacity of the Motion SDK mark, two unused materials and the coin framing.
3. The seven Wonder backdrops, as textured, unlit planes matched to each shot's camera, with opacity crossfades between them.
4. A second self-critique. It tried a travelling dissolve, saw that it washed the frames out, and
5. removed it again in favour of plain opaque crossfades.

The final scene validates clean: `motion-sdk validate scene.json --final` reports 0 errors and 0 warnings. Every frame of the published film comes straight from the renderer. There are no post-process overlays and no color grade; the encode step only muxed the frames with the soundtrack (a music bed, a chime at each time in `cues.json` and the end chime). The soundtrack is not part of this folder, so your render is silent.

## Run it

You need Python 3 and the `motion-sdk` CLI (from a checkout of this repository: `cargo install --locked --path crates/motion-sdk-cli`).

```sh
cd examples/gpt-63-astra

# Build the scene. Writes scene.json (about 3 MB) and rewrites cues.json.
python3 gen_scene.py scene.json

# Check it: 0 errors, 0 warnings.
motion-sdk validate scene.json --final

# One frame: the robot passing Chichén Itzá.
motion-sdk render scene.json --t 9 -o frame.png

# The whole film: 1920x1080, 30 fps, 20.2 s.
motion-sdk render scene.json --export x -o gpt-63-astra.mp4
```

Texture paths in the scene (`nb3_wonders/...`) are relative to the scene file, so keep `scene.json` in this folder or copy `nb3_wonders/` next to it. The generator seeds its own random numbers, so every run writes the same scene and every render gives the same pixels.
