---
name: motion-sdk-export
description: Export Motion SDK scenes as MP4, GIF, PNG stills and sequences for X, LinkedIn, Instagram Reels, TikTok, slides and the web - presets, safe areas, captions, seamless loops, motion blur, size limits and the motion-sdk render CLI. Use when rendering, exporting or posting a scene, or when an export fails, jumps at the loop or is too big.
---

# Export and Social Presets

Add named entries to `exports`, then render one with the CLI.

```bash
motion-sdk render scene.json --export x               # writes scene-x.mp4
motion-sdk render scene.json --preset tiktok -o reel.mp4
motion-sdk render scene.json -t 1.5 -o poster.png     # one frame
```

## Presets

| Preset | Use |
| --- | --- |
| `x_16x9`, `x_1x1`, `x_9x16` | X video, landscape, square, portrait |
| `x_gif` | X GIF, under 15 MB |
| `x_image` | X still |
| `linkedin` | LinkedIn video |
| `instagram_reel`, `tiktok` | Vertical video with safe areas for the app UI |
| `slide_16x9`, `slide_4x3`, `slide_still` | Slides |
| `web_embed` | The browser player, 1920x1080 at 60 |

Override `width`, `height`, `fps`, `start`, `duration`, `format`, `quality`, `framing` (`contain` or `cover`) and `safe_area` per entry.

## Worked Example: One Scene, Three Platforms

```json
{
  "camera": { "position": [0, 1, 6], "target": [0, 0, 0], "move": { "preset": "orbit", "easing": "linear" } },
  "lighting": { "rig": "studio_soft" },
  "nodes": {
    "hero": { "mesh": { "geometry": { "torus_knot": {} }, "material": "preset:holographic" } }
  },
  "timeline": { "duration": 6, "loop": "loop" },
  "exports": {
    "x": {
      "preset": "x_1x1",
      "seamless_loop": true,
      "captions": [{ "start": 0, "end": 6, "text": "Rendered from 20 lines of JSON", "style": "bold_pop" }]
    },
    "reel": { "preset": "instagram_reel" },
    "gif": { "preset": "x_gif" }
  }
}
```

## Seamless Loops

1. `timeline.loop`: `loop`.
2. Every track ends where it starts, or a full turn on. Use `linear` easing on camera moves.
3. The export duration is a whole multiple of the timeline.
4. No text `animate_in` in the loop.

Set `seamless_loop: true`. The validator warns with `loop_seam`, and the CLI compares the first and last frames after rendering. Use `--require-seamless` to fail on a bad loop.

## Captions

X autoplays muted, so caption videos. Each caption has `start`, `end`, `text`, `style` (`bold_pop`, `minimal`, `karaoke`, `boxed`) and `position` (`top`, `center`, `bottom`). They stay inside the preset's safe area.

## Size and Quality

- GIF too big: lower `--width`, `--fps` or `--gif-colors`. `--dither fs` is smoother but bigger.
- MP4 sizes must be even (`odd_dimensions`).
- Each preset has a maximum duration (`platform_limit`).
- Fast motion: `--motion-blur 8`.
- `--encoder ffmpeg` uses libx264 from your PATH for smaller files.
- No GPU: `WGPU_BACKEND=vulkan` runs on a software adapter. It's slow but identical.

## Before You Post

1. `motion-sdk validate scene.json --final` with no errors.
2. Render stills at the start, middle and end, and look at them.
3. Render the export and check the loop line in the CLI output.

## Docs

- [Export](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/export.mdx), [CLI reference](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/reference/cli.mdx), [Social Exports guide](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/social-exports.mdx)
- Example: `examples/viral-x-loop.json` exports to X, TikTok, Reels and LinkedIn
