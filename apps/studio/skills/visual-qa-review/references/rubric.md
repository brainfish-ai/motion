# Review rubric

## Severity
- P0, blocker: a viewer cannot read or understand the beat, or a claim is false.
- P1, should fix: clearly visible craft fault that a second viewing exposes.
- P2, polish: small improvement with no effect on comprehension.

## Checks

| Check | Tell | Severity | Fix |
| --- | --- | --- | --- |
| Empty first frame | Frame 0 is a flat color | P0 | Start the hero element on frame 0 |
| Text floor | Cap height under 2.6% of the short side | P0 | Raise size or cut words |
| Contrast | Text under 4.5:1 against its ground | P0 | Darken the ground or lighten the ink |
| Clipping | Text or UI touches or leaves the frame | P0 | Keep a margin of 5% or more |
| Invented proof | Logo, quote or number the user never gave | P0 | Use a labelled placeholder and say what is needed |
| Blank seam | A cut frame is white or black | P1 | Add an opaque stage ground |
| Dead stretch | Nothing new for more than 3 s | P1 | Cut the hold or add the next event |
| Idle loop | Motion repeats with no cause | P1 | Delete the loop and hold still |
| Banned color | Purple or rainbow gradient, neon glow | P1 | One flat accent from the brand |
| Flat lighting | No contact shadow, uniform plastic sheen | P1 | Add a key and a rim light, raise roughness |
| Crowding | More than 3 things compete for attention | P1 | Keep one focal point per beat |
| Alignment | Edges that should align differ by over 0.5% | P2 | Snap to a shared margin |

## Verdict
Reply `PASS` only when no P0 or P1 remains. Never attach a score.
