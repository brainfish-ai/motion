---
name: visual-qa-review
description: Review beat sheets and cut strips before calling a film done, with ranked fixes.
category: review
priority: p0
requires: [render_preview]
---

Judge rendered pixels, not the scene description. Load `references/rubric.md` for severity rules.

## 1. Spend previews well
Previews are few (3 calls a turn by default) and one contact sheet holds several frames (up to 12
by default). Batch them, riskiest first: frame 0, the last frame, both sides of cuts, the smallest
text and the end card.

## 2. Beat contact sheet
Call `render_preview` with `frames` set to one frame per beat, taken at the middle of the beat,
with frame 0 and the last frame. With more beats than one sheet holds, keep the riskiest.

## 3. Cuts
For a cut at frame `c`, put `c-1` and `c` side by side on the sheet. Check for a white or black
flash, a jump in position, and a reversed direction of travel. A sheet cannot show timing or idle
motion: check dead stretches and loops in the keyframes and shot durations.

## 4. Phone width
Imagine the frame 390 px wide. Every line of text a viewer must read has a cap height of at
least 2.6% of the frame's short side. For an orthographic camera:
`minimum size = 0.026 * ortho_height` in landscape and square.

## 5. Stranger description
For each panel, write one sentence that a first-time viewer would say about it. If the sentence
misses the point of the beat, that beat is a finding.

## 6. Findings
One line per finding, ranked P0 first:

`P0 | 4.2 s (frame 101) | end card, lower third | CTA cap height is 1.4% | raise size from 0.07 to 0.14`

Fields: severity, time, where, problem, exact fix. No scores out of 10. No praise.
Fix every P0 and P1, then render the affected frames again while previews remain. Say in your
reply which fixes you could not check.
