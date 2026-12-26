# GhostAudit | build directive

Build a code-only QA automation tool for finding clicks with no observable effect in a controlled Next.js application. Implement the project here. Read brief/ENGINE.md, brief/UX.md, brief/VERIFY.md and the supplied source and tests. The original note is archived for context only. This directive and the three specifications resolve its competing proposals.

A developer should run one command with the browser closed and receive a reviewable report. No manual clicking, annotated expected outcomes in the scanner, external workflow builder, LLM runtime or fabricated evidence. The HTML report is the first UX prototype. Its data comes exclusively from the run. Keep the scanner independent of the fixture, its test answers and the presentation layer.

## Delivery order and approximate budget

- 0–30 min. Inspect local tools. Set up npm, TypeScript, tsx, Playwright Chromium, ts-morph, Next App Router and React with compatible pinned lockfile. Use one package with demo/ as Next project directory. Run the supplied node tests. Build a compact task board and deterministic seed adapter.
- 30–100 min. Make one complete browser scan work first. Discover controls, isolate, click, observe, save real JSON and screenshots. Demonstrate a healthy and a silent click before expanding.
- 100–145 min. Add AST traversal, source matching, correlation and repeat probes. Include the early-return example. Implement the remaining fixture cases.
- 145–185 min. Render and exercise the responsive report. Wire CLI exit codes and CI.
- 185–230 min. Test from clean install, retest after a real repair, check screenshots and write handoff. Use extra time to improve coverage and error handling.

Treat time as estimates. Keep moving without waiting for approval between milestones. Protect the browser loop, static matching, report and tests if time tightens. Defer Docker/Postgres, graph, advanced filters and extra adapters first. Do not claim a skipped capability. If blocked on browser installation, try installed compatible Chromium, then finish offline checks and mark browser work unverified. Never substitute canned scan data.

## Required interface

Provide npm run setup (install browser), npm run audit:demo (build or refresh production demo, start on loopback, await readiness, scan, render, print report path, shut down), npm run audit:fixed (same with repaired fixture), npm run check (types and unit tests), npm run verify (real end-to-end regression suite). Use portable Node scripts. Keep src/verdict.mjs as the single classifier with typed wrapper or declarations. Extend its tests as needed.

Implement npm run scan -- --config ghost.config.json for an already running, explicitly opted-in local fixture. Supply example config and adapter instructions. Implement --fail-on findings for CI. Default successful scan exits 0 even with findings, policy violation 1, invalid/incomplete infrastructure 2. CI workflow installs via npm ci and browser dependencies, runs check and verify, uploads sanitized fixture reports even on failure. Expected seeded findings must not fail verify. No deployment or publishing.

Deliver README.md with quickstart, architecture, supported subset, reset protocol, extension example, CI use and troubleshooting. HANDOFF.md records commands actually run, paths, results, deviations and remaining work. Keep generated files out of git. Leave latest local evidence available.
