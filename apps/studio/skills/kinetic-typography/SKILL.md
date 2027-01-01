---
name: kinetic-typography
description: Set, reveal and hold titles so they read at phone width.
category: typography
priority: p0
---

## Order of work
1. Place every title static in its final position and render it. Fix size, line breaks and
   margins.
2. Only then add the reveal. The last frame of the reveal matches the static layout.

## Size (cap height as a share of frame height)
- Title: 4 to 9%.
- Supporting line: 3 to 4.5%.
- Floor for anything that must be read: 2.6% of the short side.
`text.size` is the cap height in world units, so with an orthographic camera
`size = share * ortho_height` (a 6% title at `ortho_height` 5 is `0.3`).

## Reveals
Use `animate_in` `blur_in` or `fade_up` (stagger 0.02 to 0.05 per letter), a mask with
`clip`, or a wipe. Use `typewriter` only for code, a terminal or a brand that asks for it.

## Hold
`hold = 0.5 s + 0.3 s * words` after the reveal ends. 4 words hold 1.7 s. A landed title does
not move, scale or change color.

## Lines
At most 2 lines and 7 words per title. Break at phrase boundaries. No single-word last line.

## Banned
| Tell | Why | Fix |
| --- | --- | --- |
| Gradient or glowing letters | Lowers contrast, looks stock | One flat ink, accent on one word at most |
| Letters spinning or tumbling in | Unreadable until it ends | `blur_in` or `fade_up` |
| Title drifting while held | Forces the eye to track | Hold still |
| All caps paragraphs | Slow to read | Sentence case |
