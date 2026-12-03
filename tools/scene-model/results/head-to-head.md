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
