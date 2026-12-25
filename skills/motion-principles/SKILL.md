---
name: motion-principles
description: Easing, duration, stagger and spring numbers for every entrance, exit and move.
category: motion
priority: p0
---

Frames = `round(seconds * fps)`.

## Easing by role
| Role | Easing | Duration |
| --- | --- | --- |
| Entrance | `ease_out` | 300 to 800 ms |
| Exit | `ease_in` | 40 to 50% shorter than its entrance |
| Move on screen | `ease_in_out` | 300 to 700 ms |
| Camera push or pan | `ease_in_out`, or `linear` inside a moving cut | 1 to 4 s |
| Counter or progress | `ease_out` or `linear` | ends before the hold |

Keyframe `easing` accepts `linear`, `ease_in`, `ease_out`, `ease_in_out` and `hold`. The easing
on a key shapes the travel to the next key. Shot and counter `easing` also accept the named
springs `spring_gentle`, `spring_snappy` and `spring_bouncy`; keep `spring_bouncy` off UI, text
and data.

## Stagger
40 to 80 ms between items. The whole group lands within 500 ms of the first item starting, so
for more than 6 items shorten the step or group them.

## Springs
Damping ratio = `damping / (2 * sqrt(stiffness * mass))`.
- UI, text and data: ratio 1.0 or higher (no overshoot).
- A hero object or mark: 0.8 to 1.0 (overshoot under 2%).
- Never under 0.8.
The `spring({ stiffness, damping, mass })` function exists only in scene script code from
`@motion-sdk/scene`; shots and keyframes cannot take it.

## Banned
| Tell | Why | Fix |
| --- | --- | --- |
| Elements bounce or wobble into place | Reads as a toy, delays reading | `ease_out`, or a spring with ratio 1.0 |
| Everything fades up together | No reading order | Stagger by importance |
| Constant drift or pulsing on a landed item | Competes with the next event | Hold perfectly still |
| Linear entrances | Looks mechanical | `ease_out` |
| Entries longer than 800 ms | Viewer waits | Shorten, or move a shorter distance |
