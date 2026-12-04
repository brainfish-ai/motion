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
| tuned-0.5b-ckpt236-loop | no | yes | eval_iid | 20 | 100% | 100% | 100% | 100% | 0.870 | 4 | 2150 |  | 2.50 | $0.0011 |
| tuned-0.5b-ckpt236-loop | no | yes | eval_ood | 20 | 95% | 95% | 95% | 95% | 0.304 | 4 | 2945 |  | 3.70 | $0.0013 |
| tuned-0.5b-ckpt236-loop | no | yes | overall | 40 | 98% | 98% | 98% | 98% | 0.587 | 8 | 2548 | $0.05 | 3.10 | $0.0012 |
| tuned-0.5b-ckpt472-loop | no | yes | eval_iid | 20 | 90% | 90% | 90% | 90% | 0.834 | 4 | 2194 |  | 2.25 | $0.0010 |
| tuned-0.5b-ckpt472-loop | no | yes | eval_ood | 20 | 85% | 85% | 85% | 85% | 0.416 | 4 | 3260 |  | 2.60 | $0.0011 |
| tuned-0.5b-ckpt472-loop | no | yes | eval_hard | 20 | 90% | 90% | 85% | 85% | 0.186 | 2 | 3291 |  | 4.70 | $0.0019 |
| tuned-0.5b-ckpt472-loop | no | yes | overall | 60 | 88% | 88% | 87% | 87% | 0.537 | 10 | 2915 | $0.08 | 3.18 | $0.0014 |
| tuned-0.5b-featherless | no | no | eval_iid | 20 | 75% | 70% | 70% | 70% | 0.616 | 4 | 2404 |  |  |  |
| tuned-0.5b-featherless | no | no | eval_ood | 20 | 80% | 70% | 50% | 50% | 0.242 | 4 | 2812 |  |  |  |
| tuned-0.5b-featherless | no | no | eval_hard | 20 | 70% | 70% | 25% | 25% | 0.186 | 2 | 4002 |  |  |  |
| tuned-0.5b-featherless | no | no | overall | 60 | 75% | 70% | 48% | 48% | 0.381 | 10 | 3073 | $0.01 |  |  |
| tuned-0.5b-featherless-loop | no | yes | eval_iid | 20 | 95% | 95% | 90% | 90% | 0.883 | 4 | 2264 |  | 2.00 | $0.0008 |
| tuned-0.5b-featherless-loop | no | yes | eval_ood | 20 | 80% | 80% | 80% | 80% | 0.358 | 4 | 3032 |  | 2.90 | $0.0010 |
| tuned-0.5b-featherless-loop | no | yes | eval_hard | 20 | 75% | 75% | 55% | 55% | 0.186 | 2 | 3378 |  | 5.20 | $0.0023 |
| tuned-0.5b-featherless-loop | no | yes | overall | 60 | 83% | 83% | 75% | 75% | 0.534 | 10 | 2892 | $0.08 | 3.37 | $0.0014 |


Notes:
- `tuned-0.5b-featherless` is the merged 0.5B model served on Featherless at **fp8** (`brainfish/motion-scene-coder-0.5b`, final step 708). Eval used the exact training system prompt (no cheatsheet), temperature 0.2, max_tokens 6144.
- `tuned-0.5b-featherless-loop`, `tuned-0.5b-ckpt236-loop` and `tuned-0.5b-ckpt472-loop` use the same generate-check-repair loop (`--loop` / `loop.py`): up to 3 repair turns on checker errors (or a cut-off message if truncated), then up to 4 fresh samples at 0.7.
- `tuned-0.5b-ckpt236-loop` is checkpoint-236 (1 epoch, train loss 0.070), fp16 weights, Featherless fp8 serving. **eval_hard did not finish**: the job hung for 20+ minutes with no progress after the first four hard prompts and was stopped. Its overall row is iid+ood only (n=40).
- `tuned-0.5b-ckpt472-loop` is checkpoint-472 (2 epochs, train loss 0.060), scored on all three 20-prompt splits.
- `tuned-0.5b` is the final merged checkpoint run locally on CPU in fp32; only `eval_iid` finished before that job was stopped.
- Opus 5 + cheatsheet `eval_hard` is a lower bound: 5/20 replies hit a $12 cost cap and 5 more were truncated. Neither photo reference rendered.
