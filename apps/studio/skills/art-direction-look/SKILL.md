---
name: art-direction-look
description: Lock a numeric LOOK line (palette, type, ground, accent share) before the first scene.
category: look
priority: p0
---

Write one `LOOK` line before you create any object. Every value is a number, a hex color or a
font id.

`LOOK: bg=#f6f3ec surface=#ffffff ink=#17181c muted=#6b6f78 accent=#d9481f accent_share=8% display=space_grotesk body=inter bold=inter_bold mono=jetbrains_mono stage=opaque margin=6%`

Rules:
- `accent` comes from the brand or the subject. Take it from a supplied logo or screenshot.
- 2 ground tones, 2 ink tones, 1 accent. A sixth color needs a reason (real product UI).
- `accent_share` between 5% and 10% of the frame area.
- Contrast of `ink` on `bg` at least 7:1, `muted` on `bg` at least 4.5:1.
- At most 2 families plus 1 mono. At most 2 weights per family.
- `stage=opaque`: a full-bleed background or `cyclorama_color` equal to `bg`.
- `margin` between 5% and 8% of the short side.

Name materials after the roles (`mat_bg`, `mat_ink`, `mat_accent`) so one edit restyles the film.
Save the line to project notes so later turns reuse it.

A reference sets grammar (grid, type scale, pacing, shot length), never content. Do not copy its
logos, wording, characters or layout one to one.

## Banned
| Tell | Why | Fix |
| --- | --- | --- |
| Dark navy with a violet-to-cyan glow | Says nothing about the subject | Flat ground, one brand accent |
| A new color in each scene | The film reads as unrelated clips | Reuse the LOOK roles |
| Accent on headlines, borders and icons at once | Nothing is emphasized | Accent on one thing per frame |
