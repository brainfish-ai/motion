---
name: audio-and-beat-sync
description: Place cuts, layout changes and sound hits on a beat grid without drift.
category: audio
priority: p0
---

## Grid
`frames_per_beat = fps * 60 / BPM`. Compute each beat from its index:
`frame(i) = round(i * fps * 60 / BPM)`. Never add a rounded step repeatedly; it drifts.

At 24 fps and 120 BPM a beat is 12 frames and a bar of 4 is 48.

## Picture
- Cuts land on beats.
- Layout changes land on bars.
- A visual impact (landing, click, stamp) lands on a beat.
- Store the beats with `SetTimeline` `markers`; export can sync beat markers from them.

## Sound
- A sound effect starts 1 frame after its visual impact.
- Hits sit 3 to 6 dB above the music bed.
- Fade the bed out over the end card (about 1 s).
- Export takes one audio track, so mix hits into the bed before export. Give the user the hit
  list (time, frame, sound).

## Silence
A silent film longer than 15 s must be flagged in your final reply: say it has no sound and ask
for a track or a BPM. Without one, keep building on a 120 BPM grid and say so.

## Banned
| Tell | Why | Fix |
| --- | --- | --- |
| Cuts a few frames off the beat | Feels late | Recompute from the beat index |
| A sound on every motion | Noise | Hits for 1 event per bar at most |
| A licensed song you did not receive | Cannot be published | Name the track you need in your reply |
