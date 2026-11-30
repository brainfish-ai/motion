---
name: motion-sdk-recreate-reference
description: Recreate a reference video or animation as a Motion SDK scene - find the cuts, write a shot list, block out the scene, match the look and motion, then compare side by side. Use when given a video, GIF, post or screenshots to match, or asked to rebuild a Three.js demo in Motion SDK.
---

# Recreate a Reference

This is how the scenes in `examples/benchmarks/` were made, each from the video alone. Load `motion-sdk-camera` and `motion-sdk-look-dev` alongside this.

## 1. Study the Clip

```bash
ffprobe -v error -show_entries stream=width,height,r_frame_rate,duration reference.mp4
ffmpeg -i reference.mp4 -vf "select='gt(scene,0.3)',showinfo" -f null - 2>&1 | grep pts_time
ffmpeg -i reference.mp4 -vf fps=2 frames/%03d.png
```

Look at the frames. Write down:

- Size, fps, length, and whether it loops
- Each shot: start and end time, framing, lens (wide or long), how the camera moves
- The subjects and what repeats, like buildings, cars or people
- The light: time of day, key direction, colours, fog
- What moves and how

## 2. Shot List to Scene Skeleton

Turn cut times into shot durations, rounded to whole frames. They must add up to `timeline.duration`.

```json
{
  "canvas": { "width": 1920, "height": 1080, "fps": 24 },
  "timeline": { "duration": 8 },
  "lighting": { "rig": "golden_hour" },
  "environment": { "background": { "sky": {} } },
  "shots": [
    { "name": "aerial", "duration": 4, "camera": { "position": [30, 25, 30], "target": [0, 0, 0] }, "to": { "position": [24, 18, 26] } },
    { "name": "street", "duration": 4, "camera": { "position": [0, 1.6, 12], "target": [0, 1, 0], "fov": 35 } }
  ],
  "exports": { "x": { "preset": "x_16x9" } }
}
```

## 3. Block Out

- Big shapes first, in grey. Get the composition right from each shot's camera.
- Anything that repeats is a prefab with `repeat`, or `mesh.instances`. Keep the scene hand-written and small. The city block is 146 lines, with 18 buildings in one node using `repeat.each`.
- Render each shot's midpoint and put it next to the reference frame.

```bash
motion-sdk render scene.json -t 2 -o mine-1.png
ffmpeg -ss 2 -i reference.mp4 -frames:v 1 ref-1.png
ffmpeg -i ref-1.png -i mine-1.png -filter_complex hstack cmp-1.png
```

## 4. Match the Look

Sky and fog, then light, then materials, then post. Three.js demos often look washed out. `"post": {"color_management": "legacy", "tone_mapping": "none"}` matches them.

## 5. Match the Motion

- Traffic and crowds: `paths`, `follow`, `signals` and `stops`
- One-off moves: timeline tracks
- Smoke, snow, spray: particles
- Debris: `body` and `shatter`

## 6. Compare and Iterate

```bash
motion-sdk validate scene.json --final
motion-sdk render scene.json --export x
ffmpeg -i reference.mp4 -i scene-x.mp4 -filter_complex hstack side-by-side.mp4
```

Fix the biggest difference first. Re-render the same frames, since renders are deterministic.

## 7. Write Down the Gaps

Note what you couldn't match and why, like model detail, a missing feature or a timing guess. Every benchmark scene has a "where it falls short" list in `examples/benchmarks/README.md`. That list is how engine work gets prioritised.

## Docs

- [Recreate a Reference Video](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/guides/recreate-a-reference-video.mdx), [Shots](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/shots.mdx), [Paths](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/paths.mdx), [Prefabs](https://github.com/brainfish-ai/motion/blob/main/apps/docs/content/docs/features/prefabs.mdx)
- Examples: `examples/benchmarks/city-block.json`, `gas-station.json`, `night-airport.json`
