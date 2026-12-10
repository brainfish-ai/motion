# Juno

Hand-authored for the `face-singer` example (written by a person with an AI
assistant in an editor): an original character and an original vocalise,
both generated in code by `examples/ts/face-singer.ts`
(`node examples/ts/face-singer.ts > examples/face-singer.json` rewrites them).
No scanned, traced, sampled, recorded or third-party source.

- `juno.glb`: head and shoulders built with `@motion-sdk/scene/model`. The
  head carries ARKit-named mouth morph targets (`jawOpen`, `mouthClose`,
  `mouthFunnel`, `mouthPucker`, `mouthSmileLeft`, ...); teeth, tongue, eyes
  and eyelids are separate parts.
- `juno-song.wav`: a six-second wordless tune ("mah lah lah loh, moo fee sah
  lah") made by formant synthesis: a glottal pulse through vowel resonances,
  with vibrato and filtered hiss for the consonants. 22.05 kHz mono.

Dedicated to the public domain under CC0 1.0
(https://creativecommons.org/publicdomain/zero/1.0/).
