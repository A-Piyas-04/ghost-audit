# Benchmarks

## What is measured

`benchmarks/manifest.json` lists 38 controls across four real scans of the two bundled fixtures. Each one is labelled by what the fixture author built it to do (`defect` with the intended rule, or `healthy`):

| Run | Defects | Healthy |
|---|---:|---:|
| demo, broken variant (Next.js, deep) | 3 | 4 |
| demo, fixed variant | 0 | 3 |
| Taskpad, deep (`fixture-json`) | 8 | 12 |
| Taskpad, browser (no reset, allow-list) | 4 | 4 |

A control counts as positive when GhostAudit produced a finding for it. Controls that were excluded or not tested are counted separately, never as negatives. Precision or recall with an empty denominator is reported as `N/A`.

## Running

```bash
npm run verify          # writes the reports the manifest points at (verify-artifacts/runs/*)
npm run bench           # builds benchmarks/out/review.csv, results.json and summary.md
npm run bench -- --fresh  # re-runs all four scans first instead of reusing verify's reports
```

## Latest result: seeded agreement

Run locally on 2026-12-27 against the reports from `npm run verify`.

| Scope | TP | FP | FN | TN | Precision | Recall |
|---|---:|---:|---:|---:|---:|---:|
| All 38 cases | 15 | 0 | 0 | 23 | 1.0 | 1.0 |

Each of GA001–GA010 has at least one seeded true positive. Every true positive fired the intended rule (15/15).

**This is not an accuracy claim.** The fixtures and their labels were written by the same authors as the rules, so this measures agreement with the authors' intent on purpose-built cases. It shows that each rule fires where it should and stays quiet on the paired negatives. It does not estimate precision or recall on real applications.

## Independent review (pending)

To get independent numbers:

1. Give a reviewer who did not write the rules `benchmarks/out/review.csv` and the HTML reports. The reviewer columns start empty.
2. For each row the reviewer fills `reviewer_label` (`defect`, `healthy` or `unsure`), `reviewer` and `notes`, judging from the evidence and the app, not from the scanner columns.
3. Run `npm run bench:aggregate -- benchmarks/out/review.csv`. `unsure` rows are excluded and counted.

Better still, add cases from applications GhostAudit's authors did not build. Add a run to `manifest.json` with a report path and list its controls. No independent review has been done yet.
