# CI

## Exit codes

| Code | Meaning |
|---|---|
| 0 | The scan completed. Findings alone never fail a run unless a policy asks for it. |
| 1 | Policy violated (`--fail-on findings` or `--fail-on new-findings`). |
| 2 | Invalid input or incomplete infrastructure: bad config, missing or incompatible baseline, failed handshake, failed reset, cancelled run. **Takes precedence over policy.** |

## Regression gate

```bash
# once, on main, from a complete run
npx ghostaudit baseline create --from ghostaudit-reports/<run> --out ghostaudit.baseline.json

# every pull request
npx ghostaudit scan --compare ghostaudit.baseline.json --fail-on new-findings --format json,html,md,sarif
```

Commit `ghostaudit.baseline.json` so pull requests compare against it. Keep it out of `.ghostaudit/`, which is the dashboard's local data folder.

Compare states:

| State | Meaning |
|---|---|
| `new` | In this run, not in the baseline. |
| `regressed` | Was resolved in an earlier baseline (recorded in its history) and is back. |
| `persistent` | In both. |
| `resolved` | In the baseline, and the same control was tested in this complete run without the rule firing. |
| `unverified` | In the baseline, but this run did not test that control (excluded, out of scope, not discovered, incomplete). Never counted as resolved. |

Fingerprints (`fp1:`) are built from the project id, route template, a durable control key (test id, else source file + role + name) and the rule id. Line numbers, timestamps and record ids are not included, so moving code does not change them. A baseline with another fingerprint version or project id is rejected (exit 2). A baseline is never overwritten unless you pass `--replace`; replacing carries resolved history forward.

Thresholds: `--min-severity`, `--min-confidence` and `--max-findings` (an allowance before failing).

## GitHub Actions

- `.github/workflows/ghostaudit.yml` is this repository's own CI. It runs check, verify, build, dashboard tests and the pack smoke test, writes a step summary, uploads the fixture reports, and runs a Postgres job against a service container.
- `.github/workflows/ghostaudit-reusable.yml` is a reusable workflow (`on: workflow_call`) for adopting projects: install, doctor, scan, upload reports and optionally upload SARIF. Until a registry release exists, pass a tarball path or git URL as `ghostaudit-package`.
- `.github/workflows/ghostaudit-scheduled.yml` is an opt-in scheduled scan. It runs only via manual dispatch until you uncomment its schedule.

`ghostaudit scan` appends a Markdown summary to `$GITHUB_STEP_SUMMARY` when that variable exists (use `--no-step-summary` to skip).

## PR comments and notifications

- `ghostaudit pr-comment --from <run> --compare baseline.json --out comment.md` renders a comment body with a hidden marker and fix steps. GhostAudit never posts it. Posting it is a separate workflow step with its own token, and that is your decision.
- `ghostaudit notify --from <run>` prints Slack/Discord payloads (dry run). It delivers only with `--send` and a channel enabled in config whose webhook env var is set.

## SARIF

`--format sarif` writes `report.sarif` (SARIF 2.1.0, validated in tests against the official schema). Results point at the source file and line when the control was matched, otherwise at the route as a logical location. The fingerprint is included as a partial fingerprint, and suppressions are exported as accepted external suppressions.
