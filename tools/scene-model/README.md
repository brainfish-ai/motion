# scene-model: a small model that writes `@motion-sdk/scene`

Goal: a tiny code model (Qwen2.5-Coder-0.5B-Instruct, Apache-2.0, LoRA) that writes typed `@motion-sdk/scene`
TypeScript from a text brief or a reference image, and beats frontier models at it. Every reply is checked by the
real toolchain, so the data, the eval and the training signal are all objective:

1. `tsc --strict` against `@motion-sdk/scene`
2. the file runs and its default export is a scene
3. `motion-sdk validate --final`
4. `motion-sdk render` produces a non-blank frame
5. reference-image tasks: `motion-sdk img2scene compare` score against the reference (silhouette IoU, palette ΔE, perceptual hash)

This directory holds the dataset builder, the eval harness, and the training recipe. **No data or weights are in git**;
they go under `/var/tmp/scene-model/` (or Hugging Face).

## Layout

| file | what |
|---|---|
| `props.py` | 37 original props built only from engine primitives: cars (sedan, SUV, pickup, sports car, taxi, van, bus), jointed people (6 poses, seated on chairs and benches), furniture, trees, buildings, robots, rockets, lamps with real lights, ... |
| `gen_scenes.py` | samples scenes (single object, or one of 13 layouts: street, living room, office, dining, park, village, city, space, market, desert, product shot, ...), lighting, camera, post, animation, and writes a description and TypeScript in three code styles (`literal`, `builders`, `helpers`) |
| `harvest.py` | pairs from the repo: `examples/ts`, committed example scenes, docs examples (with their docs captions) and complete docs snippets |
| `check.py` | the checker used by both the builder and the eval (tsc, run, validate, render, compare) |
| `build_dataset.py` | generate, harvest, check, keep passing pairs only, split, write chat JSONL and `stats.json` |
| `hard_prompts.py` | 24 hand-written free-form prompts (realistic cars, people, furniture, multi-object animated scenes) |
| `eval.py` | score any model: hosted API, local checkpoint (+ LoRA), or the gold `oracle` |
| `compare_models.py` | merge result summaries into one head-to-head table |
| `cheatsheet.md` | compact API reference, optionally appended to the system prompt (`--docs`) for models that were not trained on the API |
| `train_lora.py`, `config.yaml`, `requirements.txt` | the TRL + PEFT recipe |

## Needs

- Repo checkout with `npm ci` done, and the CLI built: `cargo build --release -p motion-sdk-cli -p motion-sdk-img2scene`
  (set `MOTION_SDK_BIN` / `MOTION_SDK_IMG2SCENE_BIN` or leave them in `target/release`).
- Python 3.10+ with `pillow` (data and eval). `requirements.txt` for training and local models.

## Build the dataset

```bash
python3 tools/scene-model/build_dataset.py --n-train 3600 --n-eval-iid 60 --n-eval-ood 40 --out /var/tmp/scene-model/data
```

About 25 minutes on 8 CPU cores (the CLI renders on llvmpipe). Output:

| file | what |
|---|---|
| `train.jsonl` | chat `messages` (system, user, assistant). Generated pairs plus the harvested ones, each harvested pair repeated 3x with a reworded request |
| `eval_iid.jsonl` | new seeds, same props and layouts as training |
| `eval_ood.jsonl` | every prompt contains at least one prop kind training never shows: lighthouse, windmill, snowman, trophy, teapot, fire hydrant, balloons, cactus (the builder asserts none leaked into `train`) |
| `eval_hard.jsonl` | 24 hand-written prompts plus two photo references (the img2scene mug and desk lamp) |
| `ref/*.png` | reference images. A reference task gives the camera, backdrop, bounding box and palette as text, so text-only models can attempt it; vision models also get the PNG |
| `stats.json`, `rejected.jsonl` | counts, token lengths, why pairs were dropped |

Every kept pair passed all four checks. Generated pairs pass at ~100%; harvested ones at 93% (the failures need
sibling files such as `.svg.ts` art).

## Eval

```bash
# hosted model (OpenRouter by default; OPENROUTER_API_KEY)
python3 tools/scene-model/eval.py --model api:anthropic/claude-opus-5 --name opus5-bare --images --max-cost 20
python3 tools/scene-model/eval.py --model api:anthropic/claude-opus-5 --name opus5-docs --docs --images --max-cost 20
# base and tuned small model (local weights)
python3 tools/scene-model/eval.py --model hf:Qwen/Qwen2.5-Coder-0.5B-Instruct --name base-0.5b
python3 tools/scene-model/eval.py --model hf:Qwen/Qwen2.5-Coder-0.5B-Instruct --adapter out/scene-model-0.5b-lora --name tuned-0.5b
# a served model (vLLM, llama.cpp)
python3 tools/scene-model/eval.py --model api:scene-model --base-url http://localhost:8000/v1 --api-key-env NONE --name tuned-0.5b
# Featherless-hosted merged model (fp8); uses FEATHERLESS_API_KEY and the training system prompt (no --docs)
python3 tools/scene-model/eval.py --model featherless:brainfish/motion-scene-coder-0.5b --name tuned-0.5b-featherless --limit 20 --max-tokens 6144 --temperature 0.2 --concurrency 4
# generate-check-repair loop (up to 3 error-repair turns, then up to 4 fresh samples at 0.7)
python3 tools/scene-model/eval.py --model featherless:brainfish/motion-scene-coder-0.5b --loop --name tuned-0.5b-featherless-loop --limit 20 --max-tokens 6144 --temperature 0.2 --concurrency 4 --max-cost 3
python3 tools/scene-model/compare_models.py tools/scene-model/results > head-to-head.md
```

Same prompts and system prompt for every model. Headline metrics per split: type-check pass, runs, validates,
renders (`render_ok`, the pass rate), and the compare score on reference tasks (a reply that does not render scores 0).
`--model oracle:gold` replays the gold solutions: it must score 100% and compare 1.0, and it is the ceiling.
Replies, checks and per-prompt scores are written to `results/<name>/`. `--loop` turns on the inference-time generate-check-repair loop in `loop.py`: the checker errors (or a 'reply was cut off' note) are sent back for up to 3 full-file repairs, then up to 4 fresh samples at 0.7; the first passing reply is kept, otherwise the best by stage reached.

## Train (one A100/H100, e.g. on Brev)

```bash
pip install -r tools/scene-model/requirements.txt
# put train.jsonl where config.yaml's `data:` points (default /var/tmp/scene-model/data)
cd tools/scene-model && python3 train_lora.py --config config.yaml --merge
```

Config: LoRA r=64, alpha=128 on all linear layers, lr 2e-4 cosine, 3 epochs, 16 sequences per step, max length
12288, bf16, gradient checkpointing, loss on the assistant reply only. The data is about 10.4M tokens per epoch
(Qwen tokenizer), 3765 sequences, so an epoch is about 235 optimizer steps.

Expected runtime (an estimate from 6 x params x tokens at 25-35% utilisation, not measured on a GPU): about 5-10 minutes
per epoch on an A100/H100, so 15-30 minutes for the 3 epochs, plus model download. Budget one hour and under $5
including setup and an eval pass. If LoRA plateaus, `mode: full` with `learning_rate: 2.0e-5` is the next try; 0.5B
trains fully on one 40 GB card.

Smoke test without a GPU: `python3 train_lora.py --max-steps 3 --cpu --max-length 384 --limit 4` with `lora_r: 8` in a copy of the config.
Verified on a 16 GB CPU box with TRL 1.19, transformers 5.25 and PEFT 0.22: 3 steps in 34 s, loss 1.41. With the full `lora_r: 64` it ran out of memory on that shared box (this is a CPU RAM limit, not a GPU problem). The GPU run itself has not been run yet, so the runtime above is an estimate.

After training, run the eval with `--adapter out/scene-model-0.5b-lora` and compare with `compare_models.py`.
For rounds 2+, sample several replies per training prompt from the tuned model, keep the ones `check.py` passes
(and best compare score on reference tasks), and add them to `train.jsonl` (rejection-sampling fine-tuning).

## Honest limits

- The generated scenes are built from primitives, so "realistic" means recognisable and well-proportioned, not
  photoreal. The geometry-ops work (extrude, lathe, loft) is on other branches; when it lands, add props that use it
  and rebuild: `props.py` is the only place to extend.
- Descriptions are templated (three registers, many phrasings), so the model sees less language variety than real
  users produce. `eval_hard` and the harvested pairs are the guard against overfitting to the templates.
- The reference tasks are rendered from the same primitives, plus two real demo photos. A model can score well
  on the synthetic ones by learning the prop library; the OOD split and `eval_hard` test generalisation.
- The compare score measures silhouette, palette and hash match from one camera, not 3D correctness.

## Phase 2 continue-train (not started)

A one-epoch continued LoRA, mixing the original train set with rejection-sampled
passing loop replies on *new* prompts (`build_rs.py`, `config-rs.yaml`). GPU spend
needs Ajain's approval in the Tiny Model bot chat; do not start this run here.

```bash
# on this box (CPU / Featherless only): write new prompts, then score them with --loop
python3 tools/scene-model/build_rs.py --prompts 300 --out /var/tmp/scene-model/data
python3 tools/scene-model/eval.py --model featherless:brainfish/motion-scene-coder-0.5b --loop \
    --data /var/tmp/scene-model/data --splits rs_prompts --name rs-loop --max-tokens 6144 \
    --temperature 0.2 --concurrency 4 --max-cost 1
python3 tools/scene-model/build_rs.py --from-results tools/scene-model/results/rs-loop --out /var/tmp/scene-model/data
# on the GPU host, after approval (~$5 cap, one epoch, resume the chosen adapter):
# copy train_rs.jsonl to <data>/train.jsonl and the adapter to init_adapter:
cd tools/scene-model && python3 train_lora.py --config config-rs.yaml --merge
```

`build_rs.py` refuses eval_iid / eval_ood / eval_hard prompts so the mix cannot leak the held-out set.
