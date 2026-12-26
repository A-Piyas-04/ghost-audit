# Proof of automation

Only fixture code and test assertions may know the expected outcomes. No label checks, selector exceptions or fixture imports in classification. Keep expected answers out of the runtime config. Use stable neutral test IDs for source matching.

| Fixture action | Actual implementation | Expected report |
| --- | --- | --- |
| Export CSV | Plain type=button without binding | LIKELY_INERT after two probes |
| Sync tasks | Guard returns before a real fetch when integration is disabled | POSSIBLE_RUNTIME_GAP after two probes |
| Save preferences | Local route returns 500 while UI says saved | ERROR_OBSERVED with status |
| View details | React opens drawer | EFFECT_OBSERVED |
| Mark complete | Local PATCH persists status without changing row count | EFFECT_OBSERVED with field delta |
| Download sample | Blob download without HTTP | EFFECT_OBSERVED |
| Help | Native link to local help | EFFECT_OBSERVED |
| Invite | Disabled | Skipped with reason |
| Refresh preview | Callback supplied through unresolved prop, no effect | REVIEW |

For the fixed run connect Export to a real CSV download of seeded tasks, enable the Sync request with a real response and make Save preferences persist successfully. Use the same source IDs, scanner configuration and evidence rules. Ensure build cache or stale processes cannot reuse broken mode. Assert those three findings disappear because their evidence changes. Keep the unresolved example in review.

## Verification checklist

- Run unit tests and add cases for AST alias resolution, recursion, native defaults, ambiguous matches, noisy baselines, failed clicks and missing sensors.
- Execute the CLI as a subprocess with no report UI open. Parse actual JSON and assert the table. Test twice with reversed discovery order. Verify all probes start with identical seed data and all screenshot references exist. Verify that renaming Export and changing its ID in a temporary fixture still yields the same classification.
- Test a delayed visible change inside the observation window, a console-only handler, successful HTTP with no persistence and a state-only toggle. Confirm a success response never implies business success. A later-than-window effect is a documented blind spot.
- Test external origin rejection, failed handshake, reset failure, invalid path, occupied port and escaping of HTML in labels. Check that failed infrastructure exits 2 and reports partial coverage. Verify policy mode returns 1 for the broken fixture.
- Open generated reports with Playwright, exercise filters, navigation, attempt switch, enlarged images and JSON link. Check mobile overflow, keyboard focus and console errors. Save real desktop and mobile screenshots. Inspect them and correct obvious issues.
- Preserve a before/after comparison by stable ID. Record any unrun check explicitly. Avoid generated metrics based on expected answers.

## Honest demo

Show the seeded task board and identify it as a controlled test. Start the CLI. Show discovery, automatic clicks and reset output. Open the Sync result. Contrast the potential fetch in source with two observed quiet windows. Show the 500 behind the success message. Switch to the repaired run and show new evidence. Explain that changing the fixture was a developer repair. Never imply automatic repair.

Suggested description once verified: “I built a TypeScript QA automation tool that discovers clickable controls in a local Next.js fixture, exercises each from a clean state, and compares browser evidence with the source code. It flags interactions for developer review.”

Future validation belongs in a separate study. Use 8–10 independently generated, authorized disposable apps. Freeze detector version and record adapter changes. Review findings manually and independently inspect eligible controls for misses. Report confirmed findings / adjudicated flags, unknowns, exclusions and coverage per app. Estimate recall only with independent ground truth. Seeded regression results do not establish field accuracy. Document unsupported flows including multistep forms, clipboard-only effects, background jobs and actions beyond the observation window.
