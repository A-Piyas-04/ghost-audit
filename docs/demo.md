# Demo walkthrough (about 5 minutes)

Everything below runs locally against bundled fixtures. Every number shown comes from the run you just did.

## 1. The one-command audit

```bash
npm ci && npm run setup
npm run audit:demo
```

This builds the Next.js task board in `demo/`, starts it on loopback with a fresh fixture, scans it in deep mode, writes `artifacts/<run>/index.html` and shuts down. The exit code is 0 even though there are findings: findings are information, not failures.

Open the report and point out:

- **Export CSV**: `GA001 Inert interaction`, with the JSX location that lacks a binding.
- **Sync tasks**: `GA002 Possible runtime execution gap`. The static chain shows the early return.
- **Save preferences**: `GA004 Apparent false success`. The request record shows HTTP 500 while a "Saved" notification appears.
- The coverage panel: what was tested, what was excluded (destructive labels, duplicates) and why.

## 2. The repair

```bash
npm run audit:fixed
```

Same scan, against the repaired fixture: the three findings are gone and the healthy controls stay healthy.

## 3. More rules, two modes

```bash
npm run audit:taskpad -- --mode deep      # GA003–GA010 on the framework-free Taskpad app
npm run audit:taskpad -- --mode browser   # no reset, allow-listed controls, confidence lowered
```

Show the paired negatives that stay quiet: delayed write, no-op save, documented retry, background polling failure, quick spinner, allowed navigation, local toggle.

## 4. Regression gate

```bash
npm run ghostaudit -- baseline create --from artifacts/<broken-run> --out artifacts/demo-baseline.json
npm run ghostaudit -- compare artifacts/demo-baseline.json artifacts/<fixed-run>
npm run ghostaudit -- report --from artifacts/<broken-run> --format md,sarif
```

(Inside this repository, `npm run ghostaudit --` runs the CLI from source. In another project, use `npx ghostaudit`.)

Show `resolved` vs `unverified`, and that `--fail-on new-findings` exits 1 only for new findings.

## 5. Dashboard

```bash
npm run build && npm run ghostaudit -- dashboard --config ghost.config.json
```

Open the printed URL (it carries a one-time token). The dashboard indexes the config's `outDir` (`artifacts/`) and its own `.ghostaudit/runs`. Walk through Overview, Findings, Evidence and Coverage. Start a live scan and cancel it to show the partial report.

A recorded walkthrough is produced by `npm run dashboard:test` at `dashboard-artifacts/dashboard-walkthrough.gif`.
