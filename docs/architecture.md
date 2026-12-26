# Architecture

GhostAudit finds clicks that have no observable effect. It never asks a model whether a click "worked". It records evidence, applies deterministic rules, and reports what it saw and what it could not see.

```
            ┌───────────────┐
 config ───►│ config.ts     │  validation, scanMode resolution, opt-in checks (exit 2 on any problem)
            └──────┬────────┘
                   ▼
            ┌───────────────┐     static ─► analyzer/source.ts (ts-morph) ─► advisories
            │ scanner/run.ts│     browser ─► discover ─► probe (no reset, allow-list only)
            │ (engine)      │     deep    ─► adapter capabilities ─► discover ─► probe (reset + verify)
            └──────┬────────┘                                   └► explore (BFS) · form journeys
                   ▼
   probe.ts ── one attempt = fresh browser context · baseline · one click · observation window
               sensors: network, console, page errors, dialogs, downloads, popups, DOM (MutationObserver),
               live-region notifications, busy indicators, clipboard-write events, storage snapshot + diff,
               declared expectation checks (persist / expectWrite) after settleMs
                   ▼
   summarize.ts ─► flags (complete / effect / error / ambiguous) ─► verdict.mjs (the single classifier)
   correlate.ts ─► source match, static chain, repro steps
                   ▼
   rules/ ─────► GA001–GA010 (pure) ─► one primary finding per control + related signals + trace
   fingerprint.ts ─► fp1: project · route template · control key · rule (no lines, timestamps or ids)
                   ▼
   report/write.ts ─► report.json (ghostaudit.report/2) + index.html, plus md / sarif exports
                   ▼
   compare.ts ─► baselines, compare states, policy gate (0 / 1 / 2)
   dashboard/ ─► loopback server + SQLite index + React UI (reads the same report files)
```

## Boundaries

- **Scanner vs fixtures.** The scanner has no knowledge of the demo, Taskpad or any expected answer. Fixture-specific expectations live in the example configs and in the tests.
- **Verdicts vs findings.** `src/verdict.mjs` classifies each control from attempt flags (unchanged from v1). Rules read that verdict and the raw evidence and emit findings. A verdict never depends on a finding.
- **Engine vs presentation.** The HTML report, Markdown, SARIF, PR comment and dashboard only read `ReportModel`. Any report they show can be regenerated from `report.json`.
- **Reports are immutable history.** `report.json` is never rewritten. `src/report/reader.ts` validates every report at the boundary and migrates v1 in memory. Exports go to a different directory.

## Scan modes

| Mode | Browser | Server reset | Isolation | Probes | Typical use |
|---|---|---|---|---|---|
| `static` | no | – | `none` | none; source advisories only | any repo, first CI step |
| `browser` | yes | no | `partial` | only controls matching `interactions.allow` | local dev server with throwaway data |
| `deep` | yes | yes, verified | `full` | every eligible control, plus exploration and form journeys | disposable fixture with a storage adapter |

`scanMode` (analysis depth) is separate from `mode` (the `disposable-fixture` safety opt-in that every runtime scan needs). Legacy configs that set `mode` and an adapter but no `scanMode` resolve to `deep`. New configs default to `static`. Precedence: CLI `--mode`, then config, then default.

## Isolation and safety

- Origins must be loopback with an explicit port. Every request to another origin is aborted and recorded.
- Destructive, logout, purchase, send and upload labels are excluded by policy. Form submits run only as approved journeys or via `approvedSubmit`.
- Deep mode resets and verifies the seed digest before each attempt. A reset that fails verification stops the run with a partial report (exit 2).
- Browser mode probes only allow-listed controls, and every rule that depends on server state says that isolation was partial.
- Clipboard writes are detected as events; their content is never read. Request bodies are compared in memory for duplicate detection and never stored.

## Exploration

Breadth-first, bounded by `explore.depth` (default 2; legacy configs 1), `explore.maxControlsPerRoute` (30) and `explore.budgetMs`. A control behind another (for example a menu item) is probed by replaying the path from a fresh load after reset. Controls already seen at a shallower depth are skipped, which also prevents cycles. Anything cut by these bounds is listed as an exclusion (`explore-depth`, `explore-budget`, `capped`) and counted under `coverage.bounded`, separately from probes that lost evidence (`coverage.unavailable`).

## Dashboard

`ghostaudit dashboard` starts an HTTP server on `127.0.0.1` with a random port. Requests must carry a per-session token (handed over once via `/?token=…` and then kept in an HttpOnly, SameSite=Strict cookie), a Host header naming the loopback server, and, for state-changing requests, a matching Origin. A SQLite file (`node:sqlite`) indexes report files; the reports stay the source of truth. Live scans stream progress over Server-Sent Events, and cancelling one writes a partial report.
