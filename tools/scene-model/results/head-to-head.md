| model | docs | split | n | type-check | runs | valid | renders | compare (refs, fails=0) | refs | out tokens | cost |
|---|---|---|---|---|---|---|---|---|---|---|---|
| base-0.5b | no | eval_iid | 8 | 0% | 0% | 0% | 0% | 0.000 | 1 | 330 |  |
| base-0.5b | no | eval_ood | 8 | 0% | 0% | 0% | 0% | 0.000 | 1 | 284 |  |
| base-0.5b | no | eval_hard | 8 | 0% | 0% | 0% | 0% | 0.000 | 1 | 385 |  |
| base-0.5b | no | overall | 24 | 0% | 0% | 0% | 0% | 0.000 | 3 | 333 |  |
| opus5-bare | no | eval_iid | 59 | 0% | 0% | 0% | 0% | 0.000 | 9 | 5895 |  |
| opus5-bare | no | overall | 59 | 0% | 0% | 0% | 0% | 0.000 | 9 | 5895 | $8.77 |
| opus5-docs | yes | eval_iid | 20 | 90% | 90% | 70% | 70% | 0.744 | 4 | 7277 |  |
| opus5-docs | yes | eval_ood | 20 | 90% | 90% | 70% | 70% | 0.502 | 4 | 8510 |  |
| opus5-docs | yes | eval_hard | 20 | 75% | 50% | 15% | 15% | 0.000 | 2 | 9074 |  |
| opus5-docs | yes | overall | 60 | 85% | 77% | 52% | 52% | 0.498 | 10 | 8287 | $12.97 |
| oracle | no | eval_iid | 59 | 100% | 100% | 100% | 100% | 1.000 | 9 | 0 |  |
| oracle | no | eval_ood | 40 | 100% | 100% | 100% | 100% | 1.000 | 11 | 0 |  |
| oracle | no | overall | 99 | 100% | 100% | 100% | 100% | 1.000 | 20 | 0 |  |
| tuned-0.5b | no | eval_iid | 20 | 80% | 80% | 80% | 80% | 0.660 | 4 | 2426 |  |
| tuned-0.5b | no | overall | 20 | 80% | 80% | 80% | 80% | 0.660 | 4 | 2426 |  |
| tuned-0.5b-featherless | no | eval_iid | 20 | 75% | 70% | 70% | 70% | 0.616 | 4 | 2404 |  |
| tuned-0.5b-featherless | no | eval_ood | 20 | 80% | 70% | 50% | 50% | 0.242 | 4 | 2812 |  |
| tuned-0.5b-featherless | no | eval_hard | 20 | 70% | 70% | 25% | 25% | 0.186 | 2 | 4002 |  |
| tuned-0.5b-featherless | no | overall | 60 | 75% | 70% | 48% | 48% | 0.381 | 10 | 3073 | $0.01 |

Notes:
- `tuned-0.5b-featherless` is the merged 0.5B model served on Featherless at **fp8** (`brainfish/motion-scene-coder-0.5b`). Eval used the exact training system prompt (no cheatsheet), temperature 0.2, max_tokens 6144, 4 concurrent requests.
- `tuned-0.5b` is the same merged checkpoint run locally on CPU in fp32, but only `eval_iid` finished before that job was stopped.
- One Featherless `eval_iid` prompt returned HTTP 401 and was scored as a failure (counted in `api_errors`).
- Several failures on every split are truncations at 6144 tokens (unclosed brackets/strings). On ood and hard, many replies type-check and run but fail `motion-sdk validate`.
- Opus 5 + cheatsheet `eval_hard` is a lower bound: 5/20 replies hit a $12 cost cap (API errors) and 5 more were truncated. Neither photo reference rendered.
- Checkpoint-236 was not scored (local CPU eval is too slow). Training loss fell to 0.05 and flattened after half an epoch, so later checkpoints may be overfit; ood is the weakest split, which is consistent with that.
