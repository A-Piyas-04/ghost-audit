# Report prototype | the first minute

Build an offline report that opens directly from disk. Generate escaped HTML with local CSS and small vanilla JS, no fetch of local JSON. Keep presentation independent of collector modules so a future React interface can reuse the model.

Use a warm paper background #F6F7F4, ink #172625, white panels, borders #D9E1DD and deep teal #00665B for active controls. Reserve rust for errors and ochre for review with visible text labels. System sans and monospace for source paths. Use 8px spacing increments, 12px radii and minimal shadow. No hero, fake live feed or vanity score.

1. Header shows GhostAudit, project, run time, fixture badge and a real JSON download. Below it show a sentence derived from counts, followed by tested / discovered, skipped, inconclusive and observation window. A partial run gets a persistent warning above findings.
2. At desktop width use a centered 1240px workspace with a 360px result list and flexible evidence pane. Filter by Findings, Review or All with counts. Search by label, route or file. Each row has label, verdict and path. Select the first runtime gap, then error, then inert candidate. Preserve selection in URL hash. Reflect filtered empty states with Clear filters.
3. Detail starts with the question a developer needs answered. Example for a silent guard: “The handler references fetch. Neither click sent a request or changed the visible page.” Generate only supported statements. Show the exact window and available sensors. Put file and line beside Copy repro. Fall back to selectable text if clipboard access fails.
4. Render the source chain as compact linked steps with a separate observed-events timeline. Never draw an inferred call as executed. Let users switch attempts, enlarge before/after images, inspect sanitized events and expand reset evidence. Display “Unavailable” for missing data. Include a short limitation near the verdict.
5. Below 760px use a single list opening a full-page detail with Back restoring scroll and focus. Stack screenshots. Wrap paths. Support keyboard selection, visible focus, Escape to close previews, reduced motion and 44px touch targets. Test at 390px and 1440px. No horizontal page scrolling.
6. Clean run shows coverage and “No flagged interactions in this run.” Zero tested shows “No controls tested” with reasons. Never imply all features work. Avoid dead buttons for future features.

Give the demo board credible details of its own. Include a project name, compact toolbar, seeded task rows, status pills and a useful detail drawer. Avoid visual hints that reveal defective controls. Keep it easy to record a click, switch to the report and compare the fixed run.
