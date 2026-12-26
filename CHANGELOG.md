# Changelog

All notable changes to this project. The format follows Keep a Changelog; versions follow SemVer (pre-1.0: minor versions may break).

## [Unreleased]

### Changed
- HTML report redesigned around the GhostAudit palette (dark by default, light theme remembered per browser):
  - a 3D "control field" in the header shows one block per tested control, raised and coloured by verdict; clicking a block opens it
  - before/after screenshots open like a book
  - a time ruler places each recorded event against the click and the observation window
  - source chains are drawn as dashed wireframes, because they were read from code rather than observed
- Dashboard uses the same control field on Overview, bundled Geist fonts, pointer-tilt stat cards, extruded bars for findings per run, a coverage funnel, a live-scan progress bar and depth transitions between screens.
- Demo fixture (Harbor Clinic Portal) restyled with its own identity: Bricolage Grotesque and Atkinson Hyperlegible Next, a navy masthead with a 3D milestone bar, a card stack behind "Up next", a drawer that swings in and a toast that flips up. All decoration is CSS or static markup; controls, labels and test ids are unchanged, so scan results are the same.
- All motion respects `prefers-reduced-motion`.

## [0.2.0] (prepared locally, not published)

### Added
- Packaged CLI `ghostaudit` (`dist/ghostaudit.mjs`): `init`, `doctor`, `scan`, `baseline create`, `compare`, `report`, `dashboard`, `pr-comment`, `notify`, `help` and `version`, with `--json` output, diagnostics on stderr and exit codes 0/1/2.
- Scan modes `static` (no browser), `browser` (no reset, allow-listed controls, partial isolation) and `deep` (verified reset through a storage adapter), selected by `scanMode` separately from the `mode` safety opt-in.
- Rules GA001–GA010 as findings separate from verdicts: one primary finding per control, related signals and a rule trace.
- New sensors: request records with attribution, live-region notifications and their tone, busy indicators, clipboard-write events (content never read), and declared expectation checks.
- Typed `expectations` config: persist, expectWrite, navigation, loading deadline, allowed duplicates, expected failures, localOnly.
- Versioned fingerprints (`fp1:`), baselines that are never silently replaced, comparison states new/persistent/resolved/regressed/unverified, and suppressions with reason, owner and expiry.
- Exports: Markdown, SARIF 2.1.0 (validated against the official schema), PR comment body (dry run), Slack/Discord payloads (disabled by default).
- Deterministic repair explanations; an offline mock AI provider that never decides verdicts.
- Bounded BFS exploration (depth 2 by default) with path replay, approved form journeys, and `coverage.bounded` / `coverage.unavailable`.
- PostgreSQL storage adapter (loopback only, identity marker table, transactional reset with digest verification) and a disposable-cluster test.
- Local dashboard (React, Vite, Tailwind, SQLite) on loopback with token, Host and Origin checks, live scans over SSE, and cancellation that writes a partial report.
- Taskpad: a second, framework-free fixture app with deep and browser configs. Next.js integration templates.
- Benchmark harness (manifest, review sheet, precision/recall with N/A).
- Docs, CI workflows (own CI, reusable, opt-in scheduled), contribution and security policies.

### Changed
- Report schema `ghostaudit.report/2`. v1 reports are read and migrated in memory, never rewritten.
- Runtime dependencies reduced to `playwright` and `ts-morph`. `pg` is optional.
- Legacy configs (with `mode` and an adapter but no `scanMode`) resolve to deep mode with exploration depth 1, matching 0.1 behaviour.

## [0.1.0]

- First working prototype: one-command demo audit of a seeded Next.js task board, verdict classifier, static correlation, HTML report and an end-to-end verify suite.
