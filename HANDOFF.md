# GhostAudit handoff

Status: the browser loop, static analysis, correlation, report, CLIs, unit tests and the end-to-end suite are implemented. All of it ran for real on this machine; no scan data is canned. The CI workflow is written but has **not** run on GitHub.

## Environment used

- Windows 11 Pro (10.0.26200), Git Bash and PowerShell. Docker was not used.
- Node v22.14.0, npm 11.18.0.
- Pinned in `package-lock.json`:
  - next 16.5.3 (Turbopack production build)
  - react / react-dom 19.3.1
  - playwright 1.66.1, using Chromium 161.0.8219.4 (`chromium-1260`)
  - ts-morph 29.1.1
  - tsx 4.23.16
  - typescript 5.9.3

## Commands actually run, and results

Final sequence from a clean install. `node_modules`, `.ghost/builds`, `artifacts` and `verify-artifacts` were deleted first. Logs are in `.ghost/logs/`.

| Command | Result |
| --- | --- |
| `npm ci` | exit 0. npm 11 printed an `allow-scripts` warning for esbuild's postinstall. That is harmless: the platform binary `@esbuild/win32-x64` is installed as an optional dependency, and tsx works. |
| `npm run setup` | exit 0. Chromium 1260 was already downloaded by an earlier `npm run setup` in this session (about 139 MiB headless shell). |
| `npm run check` | exit 0. `tsc` is clean; **41/41** tests pass (12 supplied verdict tests + 29 new). |
| `npm run verify` | exit 0. **23/23** checks pass in 308 s (`verify-artifacts/summary.json`). |
| `npm run audit:demo` | exit 0. Tested 8/10, 11 attempts, 2 skipped. Findings: 1 possible runtime gap, 1 error observed, 1 likely inert. 1 review, 4 effect observed. |
| `npm run audit:fixed` | exit 0. Tested 8/10, 9 attempts, 2 skipped. 0 findings, 1 review (Refresh preview), 7 effect observed. |

Also run during development:

- `npm run fixture:start -- --port 3430`, then `npm run scan -- --config ghost.config.json --env-file .ghost/fixture.env --source-root .ghost/builds/broken --origin http://127.0.0.1:3430`. Exit 0 with the same classifications.
- An earlier verify run failed 4 checks because of a shell-quoting bug in the test harness: the Node path contains a space. I fixed the harness. One later failure was a race in my reset-sabotage test, where the sabotage write landed between the next reset's identity check and its rename. I fixed the test timing; the product code was correct. Both fixes are in `tests/e2e/verify.ts`.
- After the clean-install run I changed three things: the mobile timeline CSS, a new `render` command and a new `--origin` flag. `check` and `verify` were then run once more, and both passed: **41/41** tests and **23/23** checks in 273 s. Their logs are `.ghost/logs/7-check-final.log` and `.ghost/logs/8-verify-final.log`.

## What verify covers (all real subprocess or browser runs)

1. `npm run audit:demo` → parses `report.json` and asserts the full fixture table:
   - Export: LIKELY_INERT after 2 probes.
   - Sync: POSSIBLE_RUNTIME_GAP after 2 probes, with the guard in the chain.
   - Save preferences: ERROR_OBSERVED, with 500 in the question.
   - View details, Download sample and Help: EFFECT_OBSERVED.
   - Mark complete: EFFECT_OBSERVED, with field delta `tasks[T-104].status`.
   - Invite: skipped as `disabled`.
   - Refresh preview: REVIEW.

   It also checks that every attempt has a verified seed reset and that every screenshot file exists.
2. `--reverse-order`: the same verdicts by stable control ID. Save preferences is probed first.
3. `--fail-on findings`: exit 1.
4. `npm run audit:fixed`: Export, Sync and Save preferences become EFFECT_OBSERVED with new evidence (a download, `POST /api/sync → 200` and `POST /api/preferences → 200`). Refresh preview stays REVIEW. The before/after comparison by stable ID is in `verify-artifacts/comparison.json`.
5. A temporary fixture copy with Export renamed to "Download table" and test ID `table-download` still gives LIKELY_INERT / NO_HANDLER.
6. The `/lab` sensor bench:
   - A delayed change (700 ms) is an effect.
   - A console-only handler gives EMPTY → LIKELY_INERT.
   - A successful `GET` with nothing else gives REVIEW, with `effect: null`.
   - An `aria-pressed` toggle is an effect.
   - A 4 s change is not counted (the blind spot).
   - A thrown exception gives ERROR_OBSERVED.
   - The label `<img src=x onerror=…>` is escaped in the HTML.
   - The external link is skipped as `external-link`.
7. Infrastructure, each exiting 2:
   - Non-loopback origin.
   - Wrong nonce (a partial report saying "No controls tested").
   - Store path outside the temp dir.
   - A reset failure mid-run (the store identity is replaced during a run). This gives a partial report with tested < eligible and a "Partial run" banner.
   - An occupied port. The unrelated listener stays alive.

   The standalone scan with `--fail-on findings` exits 1.
8. Report UI in Chromium:
   - Default selection is the runtime gap.
   - Findings / Review / All filters with counts, search, the empty state and Clear filters.
   - The hash updates on selection.
   - Arrow-key selection with a visible focus outline.
   - Attempt tabs, the enlarged screenshot and closing it with Escape.
   - The JSON link points at the real `report.json`.
   - No horizontal overflow at 1440 px or 390 px.
   - On mobile, the list opens a full-page detail, and Back restores scroll and focus.
   - Touch targets are at least 44 px.
   - No console errors.

   Screenshots: `verify-artifacts/ui/`.
9. Every probe across all runs used one identical seed digest.

## Paths

- Latest demo evidence:
  - Broken: `artifacts/20261226T190412Z-0bbb91/` (`index.html`, `report.json`, `shots/`)
  - Fixed: `artifacts/20261226T190451Z-912070/`

  Both HTML files were re-rendered from their JSON after the mobile CSS fix, using `npm run render`; the data is unchanged.
- Newest runs, written by the final verify with the final code: `artifacts/latest-broken.txt` points to `20261226T190743Z-9d8386` (the `--fail-on findings` run; its report is complete) and `artifacts/latest-fixed.txt` points to `20261226T190821Z-a8e604`. The other runs in `artifacts/` come from earlier verify passes.
- Verify evidence: `verify-artifacts/` (`summary.json`, `comparison.json`, `runs/{broken,fixed,lab}/`, `ui/*.png`).
- Fixture build copies: `.ghost/builds/{broken,fixed,renamed}/`. These are reused only when their source hash matches, and the handshake confirms the hash of the running build.
- All generated folders are covered by `.gitignore`. `git status --ignored` confirms that `node_modules/`, `.ghost/`, `artifacts/` and `verify-artifacts/` are ignored, and no generated file shows as untracked. A git repository with an `origin` remote was set up during the session, outside this agent. I did not create any commits or pushes. At handoff, these are uncommitted: `README.md`, `HANDOFF.md`, `.github/`, `src/cli/render.ts`, and changes to `package.json`, `src/cli/scan.ts`, `src/cli/fixture-start.ts`, `src/report/style.ts` and `tests/e2e/verify.ts`.

## Deviations from the brief, and decisions

- **TypeScript 5.9.3, not 7.x.** TypeScript 7 is the native port. I pinned 5.9.3 to stay safely compatible with Next's build type-check and with tsc in `check`.
- **Build copies.** `demo/` is the Next project source. Builds run in `.ghost/builds/<variant>/` copies, with `demo-repair/` overlaid for the fixed variant. That way the broken and fixed variants never share a build cache, and static analysis reads exactly the code that was built. The demo config's `sourceRoot` is `./demo`; `audit:*` overrides it with the build copy.
- **Store revision counter.** The fixture store increments `revision` on every write. A save that writes identical values still shows as a persisted delta.
- **Safety skips use label patterns** (delete, logout, purchase, send, upload) plus unapproved form submits. This is a safety policy applied before probing. It plays no part in classification.
- **Console errors count as errors.** That includes Chromium's own "Failed to load resource" line for HTTP failures, so a 500 shows two error events.
- **The Review filter includes Inconclusive results.** Each keeps its own badge, and the header shows the inconclusive count separately.
- **`--origin` flag on `scan`, and a new `render` command.** Both were added for the standalone flow and for re-rendering. They are not required by the brief.
- **esbuild `__name` shim.** tsx (esbuild) injects `__name()` into functions that Playwright serializes. An init script defines a no-op shim in each context.

## Not implemented (deferred, and not claimed)

- Docker/PostgreSQL adapter, the graph view, advanced filters and extra framework adapters.
- Supabase, authentication and RLS validation. Nothing in the tool implies them.
- Controls that only appear after interaction, such as drawers and menus. They are counted as "not visible at runtime" and not tested.
- Multi-step flows, typed input, hover menus and keyboard-only actions.
- Effects beyond the window, clipboard-only effects, background jobs and server-side outbound calls. These are documented blind spots.
- The CI workflow (`.github/workflows/ghostaudit.yml`) has not run on GitHub. Linux process-group cleanup (`detached` plus `kill(-pid)`) is implemented, but it was only exercised on Windows (`taskkill /T`).
- If a fixture process is killed hard (not with Ctrl+C), its `ghostaudit-fixture-*` temp store is left behind. I removed the two this session created.
- The field validation study (8–10 independent apps) from the brief has not been done. The seeded regression results do not establish real-world accuracy.

## Suggested next steps

1. Push to a GitHub repository and confirm the workflow passes on `ubuntu-latest`.
2. Optionally explore one level of revealed controls: after an effect opens a dialog, inventory and probe its controls from a clean seed.
3. Add a project-specific sink configuration (see the README extension example) before scanning a real app.
4. Run the independent validation study described in `brief/VERIFY.md`.
