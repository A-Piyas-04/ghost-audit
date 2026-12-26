# Release checklist

Steps marked **owner** need a maintainer's decision or credentials. Nothing in this repository publishes automatically.

## Before tagging

- [ ] **owner:** choose a license and add `LICENSE` plus the `license` field in `package.json`. None is selected yet, so all rights are reserved by default and the package should not be published.
- [ ] **owner:** remove `"private": true` from `package.json` when you intend to publish to a registry.
- [ ] Version bumped in `package.json`. `CHANGELOG.md` has its `[Unreleased]` items moved under the new version with a date.
- [ ] `npm ci` from a clean clone.
- [ ] `npm run check`: types and unit tests.
- [ ] `npm run verify`: end-to-end suite (exit 0, all checks pass).
- [ ] `npm run build && npm run dashboard:test`. Look at the screenshots in `dashboard-artifacts/`.
- [ ] `npm run pack:smoke`: fresh-project install, help, init, doctor, static scan, baseline gate, browser scan.
- [ ] `npm run verify:postgres` with `GHOSTAUDIT_PG_BIN` set, or the CI Postgres job green.
- [ ] `npm run bench`. Update `BENCHMARKS.md` if the numbers changed. State clearly whether an independent review was done.
- [ ] `npm run docs:rules` if rules changed. Check that the docs match the CLI's `--help`.
- [ ] Secret scan of the tracked tree and `npm pack --dry-run` file list: no `.env`, tokens, personal paths or private data.
- [ ] Sample report (`docs/sample-report/`) regenerated from a real run if the report format changed.

## Tag and publish (owner)

- [ ] **owner:** push the release commit and tag `v<version>`.
- [ ] **owner:** confirm CI is green on the tag (`.github/workflows/ghostaudit.yml`).
- [ ] **owner:** `npm publish` (registry credentials). Or attach the `npm pack` tarball to a GitHub release.
- [ ] **owner:** enable private vulnerability reporting in repository settings (see `SECURITY.md`).
- [ ] **owner:** after publishing, update the reusable workflow's default `ghostaudit-package` input from a tarball path to `ghostaudit@<version>`.

## After

- [ ] Open the next `[Unreleased]` section in `CHANGELOG.md`.
