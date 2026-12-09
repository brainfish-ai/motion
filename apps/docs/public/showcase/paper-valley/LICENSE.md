# Paper valley: source images and provenance

Source images generated with **Nano Banana 3** (Google's Gemini image model,
`google/gemini-nano-banana-3`, called through OpenRouter) for
`examples/ts/paper-valley.ts`. The scene is an original design made from the
prompts below; no photographs or third-party artwork were used. Google does not
claim ownership of content generated through the Gemini API; the derived files
here are MIT OR Apache-2.0 like the rest of the repo.

Four 16:9 layers, farthest first, made by `examples/gen/gen_paper_valley_layers.py`
from the generated 2720 x 1530 images, each downscaled to 2048 x 1152:

- `sky.jpg`: the sky, moon and far ridges (opaque; JPEG quality 85, about 380 KB).
- `hills.png`, `cabin.png`, `foreground.png`: the hills, the cabin slope and the
  foreground framing, chroma-keyed to alpha with despill and quantised to 256
  colours (about 210 to 260 KB each).

The window glow and the mist are CSS gradients in the scene, not images.

## Prompts

Each prompt is the style prefix followed by the layer's text. Each layer is 16:9
at 2K. Layers 2 to 4 were each sent with the previous layer's image as the
style reference, so the four share one look.

Style prefix:

> Layered cut-paper diorama art, soft layered paper textures with subtle
> drop-shadow edges, limited palette of deep indigo, teal, dusty violet and a
> small warm amber accent, original design, 16:9, no text.

1. Sky (`sky.jpg`):

   > LAYER 1 of 4 (farthest background): a night sky with a big pale moon, a few
   > stars, and two ranges of far misty mountain ridges, full frame, no
   > foreground objects, no trees.

2. Hills (`hills.png`):

   > LAYER 2 of 4 (middle distance), same style and palette as the reference
   > image: a rolling ridge of dark teal hills with a row of small pine-tree
   > silhouettes along the top of the ridge, occupying only the lower 60% of the
   > frame, and the whole upper area plus everything above the ridge is a
   > perfectly flat pure chroma green (#00FF00) background for keying.

3. Cabin slope (`cabin.png`):

   > LAYER 3 of 4 (near distance), same style and palette as the reference
   > image: a dark teal grassy slope along the bottom 45% of the frame with a
   > small wooden cabin with a glowing warm amber window and a chimney, a
   > winding pale path, and three tall dark pine trees; everything above the
   > slope and around the trees is perfectly flat pure chroma green (#00FF00)
   > for keying.

4. Foreground (`foreground.png`):

   > LAYER 4 of 4 (closest foreground), same style and palette as the reference
   > image: very dark navy cut-paper foreground framing elements only: tall
   > grass blades and fern leaves along the bottom edge, and one leafy pine
   > branch hanging in from the top-left corner; the large middle of the frame
   > is perfectly flat pure chroma green (#00FF00) for keying.

Image models are not deterministic, so a new run gives a different valley. The
scene places the window glow at (0.39, 0.656) of the cabin layer (from the top
left); move it in `examples/ts/paper-valley.ts` if your cabin lands elsewhere.
