# Recorded speech for the face evaluation

Two read sentences from LibriSpeech, used by the face evaluation
([`../EVALUATION.md`](../EVALUATION.md)) as real speech with independent
reference timings.

LibriSpeech (c) 2014 by Vassil Panayotov, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
([openslr.org/12](https://www.openslr.org/12)). It is drawn from LibriVox
public-domain audiobook recordings. From the `dev-clean` subset:

| File | Utterance | Reader | Book, chapter | Length |
| --- | --- | --- | --- | ---: |
| `female.wav` | `3536-23268-0026` | Arielle Lipshaw (speaker 3536) | *A Simple Story*, Volume I, Chapter 7 (chapter 23268) | 8.8 s |
| `male.wav` | `7976-110124-0002` | JenniferRutters (speaker 7976) | *Islands of Magic*, "The Little Maid Who Was Wise" (chapter 110124) | 7.8 s |

Changes: converted from FLAC to 16 kHz mono 16-bit PCM WAV, otherwise
unchanged. `female.txt` and `male.txt` are the LibriSpeech transcripts with
case and punctuation added.

`female.TextGrid` and `male.TextGrid` are the Montreal Forced Aligner's
(3.4.5, MIT) alignment of those transcripts, with its `english_us_arpa`
acoustic model and dictionary (CC BY 4.0, Montreal Forced Aligner
contributors):

```sh
mfa align --clean --single_speaker corpus english_us_arpa english_us_arpa aligned
```

`female.phones.json` and `male.phones.json` are the reference sounds the
evaluation scores against, read from the TextGrids by
[`reference.mjs`](reference.mjs):

```sh
node examples/face/speech/reference.mjs examples/face/speech/female.TextGrid > examples/face/speech/female.phones.json
```

The clips, transcripts, TextGrids and reference files are under CC BY 4.0
with the attribution above.
