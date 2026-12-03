| model | docs | loop | split | n | type-check | runs | valid | renders | compare (refs, fails=0) | refs | out tokens | cost | attempts | $/scene |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| base-0.5b | no | no | eval_iid | 8 | 0% | 0% | 0% | 0% | 0.000 | 1 | 330 |  |  |  |
| base-0.5b | no | no | eval_ood | 8 | 0% | 0% | 0% | 0% | 0.000 | 1 | 284 |  |  |  |
| base-0.5b | no | no | eval_hard | 8 | 0% | 0% | 0% | 0% | 0.000 | 1 | 385 |  |  |  |
| base-0.5b | no | no | overall | 24 | 0% | 0% | 0% | 0% | 0.000 | 3 | 333 |  |  |  |
| opus5-bare | no | no | eval_iid | 59 | 0% | 0% | 0% | 0% | 0.000 | 9 | 5895 |  |  |  |
| opus5-bare | no | no | overall | 59 | 0% | 0% | 0% | 0% | 0.000 | 9 | 5895 | $8.77 |  |  |
| opus5-docs | yes | no | eval_iid | 20 | 90% | 90% | 70% | 70% | 0.744 | 4 | 7277 |  |  |  |
| opus5-docs | yes | no | eval_ood | 20 | 90% | 90% | 70% | 70% | 0.502 | 4 | 8510 |  |  |  |
| opus5-docs | yes | no | eval_hard | 20 | 75% | 50% | 15% | 15% | 0.000 | 2 | 9074 |  |  |  |
| opus5-docs | yes | no | overall | 60 | 85% | 77% | 52% | 52% | 0.498 | 10 | 8287 | $12.97 |  |  |
| oracle | no | no | eval_iid | 59 | 100% | 100% | 100% | 100% | 1.000 | 9 | 0 |  |  |  |
| oracle | no | no | eval_ood | 40 | 100% | 100% | 100% | 100% | 1.000 | 11 | 0 |  |  |  |
| oracle | no | no | overall | 99 | 100% | 100% | 100% | 100% | 1.000 | 20 | 0 |  |  |  |
| tuned-0.5b | no | no | eval_iid | 20 | 80% | 80% | 80% | 80% | 0.660 | 4 | 2426 |  |  |  |
| tuned-0.5b | no | no | overall | 20 | 80% | 80% | 80% | 80% | 0.660 | 4 | 2426 |  |  |  |
| tuned-0.5b-featherless | no | no | eval_iid | 20 | 75% | 70% | 70% | 70% | 0.616 | 4 | 2404 |  |  |  |
| tuned-0.5b-featherless | no | no | eval_ood | 20 | 80% | 70% | 50% | 50% | 0.242 | 4 | 2812 |  |  |  |
| tuned-0.5b-featherless | no | no | eval_hard | 20 | 70% | 70% | 25% | 25% | 0.186 | 2 | 4002 |  |  |  |
| tuned-0.5b-featherless | no | no | overall | 60 | 75% | 70% | 48% | 48% | 0.381 | 10 | 3073 | $0.01 |  |  |
| tuned-0.5b-featherless-loop | no | yes | eval_iid | 20 | 95% | 95% | 90% | 90% | 0.883 | 4 | 2264 |  | 2.00 | $0.0008 |
| tuned-0.5b-featherless-loop | no | yes | eval_ood | 20 | 80% | 80% | 80% | 80% | 0.358 | 4 | 3032 |  | 2.90 | $0.0010 |
| tuned-0.5b-featherless-loop | no | yes | eval_hard | 20 | 75% | 75% | 55% | 55% | 0.186 | 2 | 3378 |  | 5.20 | $0.0023 |
| tuned-0.5b-featherless-loop | no | yes | overall | 60 | 83% | 83% | 75% | 75% | 0.534 | 10 | 2892 | $0.08 | 3.37 | $0.0014 |

Notes:
- `tuned-0.5b-featherless` is the merged 0.5B model served on Featherless at **fp8** (`brainfish/motion-scene-coder-0.5b`). Eval used the exact training system prompt (no cheatsheet), temperature 0.2, max_tokens 6144, 4 concurrent requests.
- `tuned-0.5b-featherless-loop` is the same Featherless fp8 endpoint with the inference-time generate-check-repair loop (`--loop` / `loop.py`): up to 3 repair turns on the exact checker errors (or a 'reply was cut off, write a shorter complete file' message if truncated), then up to 4 fresh samples at temperature 0.7. The first passing reply is kept; otherwise the best by stage reached (tsc → run → validate → render).
- `tuned-0.5b` is the same merged checkpoint run locally on CPU in fp32, but only `eval_iid` finished before that job was stopped.
- One Featherless no-loop `eval_iid` prompt returned HTTP 401 and was scored as a failure (counted in `api_errors`).
- Several no-loop failures were truncations at 6144 tokens. On ood and hard, many no-loop replies type-checked and ran but failed `motion-sdk validate`. The loop is meant to catch both.
- Opus 5 + cheatsheet `eval_hard` is a lower bound: 5/20 replies hit a $12 cost cap (API errors) and 5 more were truncated. Neither photo reference rendered.
- Checkpoint-236 was not scored. It would need a separate Hugging Face upload before it can be served on Featherless; local CPU eval is too slow. Training loss fell to 0.05 and flattened after half an epoch, so an earlier checkpoint may generalize better on ood.

- Intermediate checkpoints were merged to fp16 safetensors and uploaded as private HF repos:
  `brainfish/motion-scene-coder-0.5b-ckpt236` (1 epoch, train loss 0.070) and
  `brainfish/motion-scene-coder-0.5b-ckpt472` (2 epochs, train loss 0.060). They are not yet
  in the Featherless catalog (`model_not_found` / 404 as of the upload). The already-served
  final run `brainfish/motion-scene-coder-0.5b` (step 708) still answers. Ajain may need to
  add the two new repos on the Featherless Private Models page; once they answer, score them
  with `eval.py --loop` under a $3 cap and add the rows here. Checkpoint-236 is the leading
  overfitting check (loss had already flattened by half an epoch).
