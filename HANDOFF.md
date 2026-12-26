# GhostAudit handoff

Status: phase 2 (`GhostAudit_Implementation.md` §1–§9) is implemented and passes every local check: unit tests, end-to-end, dashboard, pack smoke and Postgres. All scan data comes from real runs on this machine. Nothing was pushed, published, posted or sent. Items that could not be run here are listed under [Unverified](#unverified-and-not-claimed).

Phase 1 (the one-command demo audit) is unchanged in behaviour. Its verify checks still pass as part of the 33 below.

## Environment

- Windows 11 Pro (10.0.26200), Git Bash and PowerShell.
- Node 22.14.0 (`node:sqlite` works and prints an ExperimentalWarning), npm 11.18.0.
- Pinned in `package-lock.json`:
  - Runtime dependencies: playwright 1.66.1 (Chromium 1260), ts-morph 29.1.1. Optional: pg 8.23.1.
  - Dev dependencies: typescript 5.9.3, tsx 4.23.16, esbuild 0.28.2, next 16.5.3, react 19.3.1, vite 8.4.6, tailwindcss 4.3.5, lucide-react 1.96.0, ajv 8.21.0.
- PostgreSQL 18 binaries at `E:\PostgreSQL\bin`, used only to create a disposable cluster. The machine's PostgreSQL service was not touched.
- Docker CLI is installed but the daemon is not running. It was not started, per the original "no Docker" instruction.
- Supabase CLI is not installed.

## Final gate: commands run and results

All were run after the last code change. Logs are in `.ghost/logs/`.

| Command | Result | Log / evidence |
|---|---|---|
| `npm run check` | exit 0. Root and dashboard `tsc` clean; **101/101** unit tests | `final-check.log` |
| `npm run verify` | exit 0. **33/33** checks in 430 s | `final-verify.log`, `verify-artifacts/summary.json` |
| `npm run build` | exit 0. `dist/ghostaudit.mjs` plus `dist/dashboard-ui/` | `final-build.log` |
| `npm run dashboard:test` | exit 0. **7/7**: security, 390/768/1440 px, findings, settings, SSE live scan, cancel → partial report | `final-dashboard.log`, `dashboard-artifacts/` (21 screenshots and a GIF) |
| `npm run pack:smoke` | exit 0. **15/15** steps: `npm pack`, install into a fresh consumer project, then version, shebang, help, init (and its refusal to overwrite), doctor, static scan with exports, baseline and compare gate, and a browser scan of Taskpad finding GA004 and GA008 | `final-pack.log`, `pack-smoke.json` |
| `GHOSTAUDIT_PG_BIN=E:\PostgreSQL\bin npm run verify:postgres` | exit 0. **3/3**: identity and loopback refusal, verified reset, deep scan finding GA005 and GA010 from the database. The cluster was stopped and its temp dir removed. | `final-postgres.log` |
| `npm run bench` (before the gate) | seeded agreement 15 TP / 0 FP / 0 FN / 23 TN over 38 cases | `benchmarks/out/summary.md`, [BENCHMARKS.md](BENCHMARKS.md) |
| Secret and personal-data scan | No emails, tokens, webhook URLs, private keys or absolute user paths in the tree (outside `.git/`) or in any artifact folder | grep patterns are listed in "Secret scan" below |
| `npm pack --dry-run` | 18 files, 175 KB: `dist/`, README, CHANGELOG, SECURITY, `docs/*.md`, package.json | – |

`npm run audit:demo` and `audit:fixed` run inside verify ([1], [4]). Their latest runs are in `artifacts/latest-broken.txt` and `latest-fixed.txt`.

### Front-end redesign (after the phase-2 gate)

The HTML report, the dashboard and the demo fixture were restyled with depth, hover and transition effects. Scanner behaviour and test assertions are unchanged. Re-run afterwards (logs `ui-*.log`):

| Command | Result |
|---|---|
| `npm run check` | exit 0, **101/101** |
| `npm run build` | exit 0 |
| `npm run dashboard:test` | exit 0, **7/7** |
| `npm run verify` | exit 0, **33/33** in 446 s. The restyled demo gives the same verdicts and findings as before. |
| `npm run pack:smoke` | exit 0, **15/15** |

- **Report** (`src/report/style.ts`, `render.ts`, `client.ts`):
  - a 3D control field in the header, with one block per control, raised by verdict severity; clicking a block selects it
  - before/after screenshots open like a book
  - a time ruler for events against the click and the observation window
  - a dashed wireframe for the static source chain
  - a dark/light theme toggle stored in `localStorage`
  - a flat severity strip on mobile
- **Dashboard** (`dashboard-ui/src/index.css`, `components/ui.tsx`, new `components/depth.tsx`, screens):
  - bundled Geist fonts
  - the same control field on Overview
  - pointer-tilt stats, extruded trend bars and coverage slabs
  - live progress, a sliding nav indicator and page transitions
- **Demo** (`demo/app/globals.css`, `layout.tsx`, `TaskBoard.tsx`, `UpNextCard.tsx`):
  - Bricolage Grotesque and Atkinson Hyperlegible Next fonts
  - a navy masthead with an isometric milestone bar (static markup, `aria-hidden`, plus a text key)
  - a card stack behind "Up next", a swinging drawer and a flipping toast
  - no new controls, no hover-revealed text, no opacity animation on controls, and `Toolbar.tsx` left untouched (the "renamed" verify test edits it)
- **Fonts** are dev dependencies (`@fontsource-variable/geist`, `geist-mono`, `bricolage-grotesque`, `@fontsource/atkinson-hyperlegible-next`), bundled locally, with no network fetch at runtime.
- **Test screenshots** in `tests/e2e/verify.ts` and `tests/dashboard/ui.ts` now pass Playwright's `animations: 'disabled'`. Chromium restarts CSS animations during full-page capture, which left elements mid-animation in evidence images. This changes only how the screenshots are captured; no assertion changed.
- All motion is disabled under `prefers-reduced-motion`.

### What verify covers now

- Sections [1]–[8] (phase 1): demo verdict table, reverse order, `--fail-on`, the repaired fixture, a renamed control, the `/lab` sensor bench, infrastructure failures (exit 2), and the report UI in Chromium.
- **[9]** Findings are separate from verdicts; `ghostaudit --version`/help; static scan with no browser or config; a baseline that is never replaced silently; a repaired defect resolving; a new defect breaking the gate; missing or malformed baselines exiting 2 before any scan; `report` exporting elsewhere without rewriting `report.json`; v1 migration; doctor.
- **[10]** Taskpad in browser mode: partial isolation, only allow-listed controls probed, lowered confidence. Taskpad in deep mode: GA003–GA010 each reproduced in a real browser while their paired negatives stay quiet. Depth-2 exploration and an approved form journey.

## Section status

Details per section are in [IMPLEMENTATION_STATUS.md](IMPLEMENTATION_STATUS.md).

| § | Status |
|---|---|
| 1 Baseline and status file | Done: baseline 41/41 and 23/23 before any phase-2 edit |
| 2 Protect existing product | Done: versioned reader, v1 migration test, historical reports never rewritten |
| 3 Adoption | Done: CLI with three modes, pack smoke, Next.js integration templates (templates only, not executed) |
| 4 Rules | Done: GA001–GA010 with positive, negative and ambiguous unit tests and real browser reproductions |
| 5 Comparison and automation | Done: fingerprints, baselines, compare states, suppressions, MD/SARIF, PR comment (dry run), notifications (off by default), workflows (**not run on GitHub**) |
| 6 Dashboard | Done |
| 7 Coverage and storage | Done: BFS exploration, form journeys, postgres adapter. Compose and Supabase are **unverified** |
| 8 Validation and release prep | Done: benchmarks harness, docs, release files. Independent review and LICENSE are **owner actions** |
| 9 Final gate | Done (this document) |

## Paths

- **CLI:** `src/cli/main.ts`, packaged as `dist/ghostaudit.mjs` (`npm run build`). From source: `npm run ghostaudit -- <command>`.
- **Engine:** `src/scanner/`, `src/rules/`, `src/compare.ts`, `src/export/`, `src/automation/`, `src/report/`.
- **Dashboard:** `src/dashboard/` (server and SQLite) and `dashboard-ui/` (React).
- **Fixtures:**
  - `demo/` and `demo-repair/` (Next.js).
  - `examples/taskpad/` (plain Node; storage memory, fixture-json or postgres).
  - `examples/nextjs-integration/` (templates).
  - `examples/taskpad/postgres/` (schema, seed, compose).
- **Docs:**
  - `README.md`, `docs/` (architecture, config, rules, frameworks, adapters, ci, limitations, release-checklist, demo).
  - `docs/sample-report/`: a copy of the broken-demo run `20261226T210605Z-447465` from the post-redesign verify (deep; GA001, GA002, GA004).
  - `BENCHMARKS.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`.
  - `.github/ISSUE_TEMPLATE/`, `.github/pull_request_template.md`.
- **Workflows:** `.github/workflows/ghostaudit.yml` (own CI plus a Postgres job), `ghostaudit-reusable.yml` (`workflow_call`), `ghostaudit-scheduled.yml` (manual dispatch only; the schedule is commented out).
- **Evidence:** `verify-artifacts/` (summary, runs, UI screenshots, postgres summary), `dashboard-artifacts/`, `artifacts/`, `benchmarks/out/`, `.ghost/logs/`. All are git-ignored.
- **Git:** no commits or pushes were made by the agent. At handoff, 25 paths show as modified or untracked in `git status` (the phase-2 work since the owner's last commit `f8e65f3`), and none of them are generated files.

## Deviations and decisions

- **Rule titles** follow the registry (for example GA001 "Inert interaction", GA004 "Apparent false success"). `docs/rules.md` is generated from the registry (`npm run docs:rules`).
- **Browser mode lowers confidence** for GA001–GA004 by one step, because server state carries over between probes. Deep mode keeps the computed confidence.
- **Expect-write:** a missing row counts as a violation when its parent collection exists, and as unverifiable when the collection itself is absent.
- **Dependencies:** next, react and tsx moved to dev dependencies. The package ships a bundled CLI, so it needs only playwright and ts-morph at runtime (plus `pg` for postgres).
- **Baseline location** recommended in the docs is `ghostaudit.baseline.json` at the repository root, not under `.ghostaudit/`, which is the dashboard's local data folder.
- **`node:sqlite`** is used instead of a native SQLite package, so no native build step is needed. It needs Node 22.5+ (`engines` is set accordingly) and prints an ExperimentalWarning, which the dashboard suppresses.
- **`package.json` keeps `"private": true`** and has no `license` field, so the package cannot be published by accident.

## Unverified and not claimed

- **GitHub workflows** were never run on GitHub (no push was authorized). Their Linux-only parts (`--with-deps`, the Postgres service container, `kill(-pid)` process-group cleanup) have not run anywhere. Locally, the Windows equivalents were used (`initdb` cluster, `taskkill /T`).
- **`examples/taskpad/postgres/docker-compose.yml`**: Docker daemon not available.
- **Local Supabase profile** (`docs/adapters.md`): Supabase CLI not installed. Documented as a postgres-adapter configuration only.
- **Next.js integration templates** (`examples/nextjs-integration/`): not executed. The `demo/` app is the verified Next.js integration.
- **Independent benchmark review:** the numbers in `BENCHMARKS.md` are agreement with author labels on purpose-built fixtures, not real-world accuracy.
- **Slack/Discord and PR comment delivery:** tested only against local mock webhooks and as dry runs. No real message was sent.

## Secret scan

The scan grepped the tree (excluding `node_modules`, `.git`, `.ghost`, `dist`, the lockfile) and every artifact folder for:

- email addresses
- `C:\Users` / `E:\Projects` paths
- `ghp_` / `github_pat_` / `sk-` / `xox[bp]-` / `AKIA…` tokens
- PEM private keys
- Slack and Discord webhook URLs

Nothing was found. The only matches anywhere were the owner's own commit metadata inside `.git/logs`.

## Owner actions

1. Choose a license (add `LICENSE` and the `license` field). Nothing was selected.
2. Review and commit the working tree, push, and confirm `.github/workflows/ghostaudit.yml` passes on `ubuntu-latest`.
3. Have someone independent fill the reviewer columns in `benchmarks/out/review.csv` (see `BENCHMARKS.md`), ideally on apps the authors did not build.
4. If wanted: start Docker and try the compose example, or install the Supabase CLI and try the profile. Then update the docs from "unverified".
5. Follow `docs/release-checklist.md` before any publish.

## Possible next improvements

- At 768 px the Findings detail pane sits below the list. A side-by-side layout from about 900 px would save scrolling.
- Project-specific sink configuration (today it is a code change in `classifyCall`).
- More fixture scenarios for the documented blind spots (custom spinners, toasts without live regions).
