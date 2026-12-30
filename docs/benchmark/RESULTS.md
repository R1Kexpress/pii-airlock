# Regex-layer benchmark results

**Status: draft — not final.** All labels in `tests/data/labeled-prompts.json` are synthetic (`labelSource: synthetic`, `reviewed: false`) until a human completes the [labeling worksheet](./labeling-worksheet.md). Do not cite these numbers as production accuracy.

## What is measured

| Scope | Included | Excluded |
| --- | --- | --- |
| Detection path | Regex detectors in `src/detection/regex.ts` | Model / hybrid inference (`detect-with-model`, Gemini Nano, etc.) |
| PII types | `ssn`, `credit_card`, `email`, `phone`, `api_key`, `iban` | Names, street addresses (see worksheet rows noted for model-only review) |
| Data | 150 synthetic prompts (`dataPolicy: synthetic-only`) | Real PII |

Matching is **exact**: a true positive requires the detected substring to equal the labeled `expected.text` for the same `type`.

## How to reproduce

```bash
npm run bench          # prints all-data + reviewed-only views
npm run test:precision-recall
```

## Current numbers (unreviewed labels)

*Generated from the dataset on the branch that introduced this file. Re-run `npm run bench` after label review.*

### All labeled data (`view=all`, 150 prompts)

| type | tp | fp | fn | precision | recall | F1 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| ssn | 17 | 1 | 0 | 0.944 | 1.000 | 0.971 |
| credit_card | 13 | 1 | 1 | 0.929 | 0.929 | 0.929 |
| email | 21 | 0 | 1 | 1.000 | 0.955 | 0.977 |
| phone | 13 | 14 | 1 | 0.481 | 0.929 | 0.634 |
| api_key | 13 | 0 | 0 | 1.000 | 1.000 | 1.000 |
| iban | 11 | 0 | 1 | 1.000 | 0.917 | 0.957 |
| **micro (span-level)** | | | | **0.846** | **0.957** | **0.898** |

Macro F1 (unweighted mean of per-type F1): **0.911**

### Reviewed labels only (`view=reviewed-only`)

No prompts have `reviewed: true` yet. This view will report metrics only on human-verified rows after worksheet completion.

## Known caveats

1. **Phone precision is low** on the draft set largely due to digit groups inside order/tracking strings and IBAN formatting being misclassified as phones (see priority rows in the worksheet).
2. **Some positives are not detected** by today’s regex (e.g. certain international phones, Amex 15-digit formatting, Unicode local-parts in email, some IBAN layouts). Whether those are detector bugs or label errors must be decided during review.
3. **Model path is not benchmarked** in this harness; on-device / cloud model detection may differ materially.
4. **Metrics are not final** until every prompt is reviewed and `labelStatus` is set to `verified`.

## After human review

1. Set `reviewed: true` (and optionally `labelSource: "human-reviewed"`) per prompt.
2. Set top-level `labelStatus` to `verified` when complete.
3. Re-run `npm run bench` and update the table in this file from the `reviewed-only` view for defensible reporting.