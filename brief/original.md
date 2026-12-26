The Ghost Feature Detector\
Problem: An AI-generated application can contain features that exist in source code but are inaccessible, disconnected or non-functional in the running app. A successful build does not establish that all user journeys work.\
Automation workflow\
·         Map components: Inventory routes, buttons, handlers, API calls and database operations using static analysis.\
·         Exercise features: Launch a sandbox app and run known user journeys with Playwright, collecting navigation, network and database evidence.\
·         Find gaps: Flag unreachable routes, actions without expected effects and apparently unused endpoints; distinguish verified failures from uncertain findings.\
·         Report: Show the broken connection, affected files and reproducible steps. Recommend a repair for human review.\
MVP and development approach\
MVP: Support one Next.js and Supabase demo app with seeded tasks and accounts. Plant one disconnected export button, one unreachable route and one endpoint that lacks a known caller. Validate against declared expected behaviour.\
Suggested stack: TypeScript AST or ts-morph, Playwright, Next.js, Supabase/PostgreSQL test database, Docker and a simple graph-view dashboard.\
LinkedIn demonstration\
Demo: Show a visually complete application, then reveal the graph of frontend, API and database connections. Click the export button, prove no expected operation occurs and show the report.\
Hook: “How many features in your AI-generated application actually work?”\
Estimated difficulty: High.\
Differentiation and limitations\
Static dead-code detection and automated UI testing are established approaches. The proposed angle combines both with user-facing feature evidence. Dynamic routing, external API consumers and deliberately hidden features require explicit configuration; absence of observed usage is not proof that code is unused.

find flaws in this Autoamtion project idea, and provide me a realsitic feasible but realsitcally usefull scope. i am gonna build it. i just need yo to give me a technical judgement and guide

### The short version

The idea has a real kernel — AI-generated apps genuinely ship UI that is wired to nothing — but as scoped it has one fatal conceptual flaw and several expensive engineering ones. Three of the four pillars are either already commodity or are research problems in disguise. There's exactly one detection in here that's both tractable and non-commodity, and I'd build the whole project around it.

---

### Flaws, in order of severity

**1. The oracle problem, and the way your MVP dodges it collapses the value prop.**

"Features that are non-functional" requires knowing what functional means. Static analysis can tell you a button exists; nothing tells you it *should* produce a CSV. Your MVP solves this with "validate against declared expected behaviour" — i.e. a human writes a spec of expected effects per control.

But if the user can enumerate expected behaviours, they can write Playwright tests, and Playwright tests are a strictly better artifact (they run in CI, they regress-protect). You've built a worse test suite with extra steps. The differentiation lives entirely in *inferring* expectation without a spec, which your plan hand-waves.

This is fixable, and the fix is the project: don't infer what a button *should* do, detect that it does **nothing at all**. "Nothing" is a spec-free oracle. No network request, no navigation, no DB write, no DOM change beyond focus/hover — that's an objectively dead control regardless of intent. Narrow your claim from "broken features" to "controls with no observable effect" and the oracle problem disappears.

**2. Planted bugs make the detector self-fulfilling, and your three plants are the easy cases.**

Build a detector against one disconnected button, one orphan route and one orphan endpoint, and you'll get a tool that finds exactly those three things. Real AI-generated breakage is messier and mostly *not* of this shape:

- optimistic UI that renders success while the write silently fails
- a handler that writes to the wrong table, or the right table with a wrong FK
- RLS policies that reject the insert while the client swallows the error (`error` destructured and never checked — epidemic in AI-generated Supabase code)
- state that updates locally and never persists, so it works until refresh
- a form that validates, then POSTs to a stub handler returning `{ ok: true }`
- env var missing in one environment, so a guard clause early-returns

Note that several of those are *runtime* breakages where the static graph looks perfectly connected. Those are your actual product, and none of them are in your plant list.

**3. Two of your three detections are commodity or unworkable.**

*Unreachable route:* in the App Router every file is a route, so "unreachable" means "no JSX href points here." Breaks immediately on `router.push(variable)`, template-literal paths, config-driven nav arrays, and middleware rewrites. And a route with no inbound link is frequently intentional: `/auth/callback`, email-link landings, deep links, share URLs. High false-positive rate on a check nobody asked for. Demote it to an advisory with reasons, not a finding.

*Unused endpoint:* knip and ts-prune already cover the dead-export case. The genuinely hard case — fetch target strings resolved statically — fails on anything constructed at runtime, and you've already conceded external consumers and webhooks. Absence of a caller is weak evidence and you can't strengthen it. Cut this.

*Disconnected control:* this one is real, detectable, and not well served by existing tools. This is the product.

**4. Server Actions will break your model, and they're everywhere in AI-generated Next.js.**

A server action has no route file. The call compiles to a POST at the current path with an action ID. Your "frontend → API route → database" graph has no node for it. Either handle them explicitly (parse `"use server"`, treat the exported async function as an endpoint node, match the dynamic POST by action ID in the network log) or deliberately scope your demo app to route handlers only and say so. Do not discover this in week three.

**5. "Collecting database evidence" is underspecified and it's the part the demo rests on.**

"Click export, prove no expected operation occurs" is your money shot and you haven't said how. Options, honestly ranked:

- **`log_statement = 'mod'` on the test Postgres, tail the log, correlate by timestamp window around each Playwright action.** Logs every INSERT/UPDATE/DELETE. Half a day of work, gives you a real artifact to put in the report. Attribution is temporal, not causal, but in a single-session sandbox with one actor that's clean enough.
- Row-count / checksum snapshot of seeded tables before and after each action. Trivially cheap, catches writes the log misses, noisy on `updated_at` and session tables.
- pgaudit, logical decoding, pg_stat_statements: more fidelity, much more plumbing, not worth it at MVP.

Do the first two together. Skip the rest.

**6. "Run known user journeys" — known from where?**

Autonomous exploration of an unknown app is a research problem: state explosion, auth walls, destructive actions, modals, infinite scroll, forms that need valid input to proceed. If journeys are hand-authored, see flaw 1. You need a middle path: crawl the DOM for interactive elements per route and click them in isolation from a known-good seeded state, resetting the DB between actions. That's bounded, deterministic, and doesn't require journey definitions.

**7. Generalization is near zero.** You're hard-coupled to App Router + `@supabase/supabase-js` call shapes. Pages Router, tRPC, Prisma, React Query, Drizzle — each needs a new static adapter. That's fine for a portfolio project, but don't claim framework generality.

**8. Precision beats recall, and your report format fights that.** A graph dashboard with 40 nodes flagged, 30 of them false positives, is worse than no tool. One confirmed dead button with a reproduction is worth more than a complete graph.

**9. The demo as described proves nothing to a skeptical viewer.** You plant a bug, then find it. Anyone technical discounts that instantly.

---

### The scope I'd actually build

**Rename the thing in your head: a dead-interaction auditor, not a ghost-feature detector.** One detection, two independent evidence sources, high precision.

**Static pass.** With ts-morph, enumerate every interactive element in the repo: `<button>`, `<a>`, `[role="button"]`, `<form onSubmit>`, elements with `onClick`/`onChange`. For each, resolve the handler and do a shallow transitive call-graph walk (depth 3–4, same-repo only) asking one question: does this handler reach any **effect sink**? Sinks are: `fetch`/`axios`, a `supabase.*` call, `router.push/replace`, a server action import, `form.submit`, `window.location`. Classify each control:

- `NO_HANDLER` — no handler attached at all
- `EMPTY` — handler body empty, or only `console.log` / `preventDefault`
- `LOCAL_ONLY` — reaches `setState` and nothing else
- `REACHES_SINK` — reaches a network or navigation sink
- `UNRESOLVED` — handler passed as a prop, dynamic dispatch, can't follow

`UNRESOLVED` is going to be a big bucket. Don't fight it; that's what the dynamic pass is for.

**Dynamic pass.** Docker: app + Supabase Postgres with `log_statement='mod'`, seeded fixture data, a seeded authenticated session (inject the auth cookie/JWT directly; don't automate the login form). Playwright visits each known route, enumerates visible interactive elements, and for each one: snapshot DB → clear logs → click → wait a bounded window → record network requests, navigation, console errors, DOM mutations, statement log lines, row counts → **reset DB to seed**. Reset between clicks is what makes this deterministic and lets you skip journey definitions.

**Correlation — this is the intellectual core, and your actual differentiator.** Report the intersection of the two passes, bucketed by what the disagreement means:

| Static       | Dynamic                          | Verdict                                                                                                        |
| ------------ | -------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| no sink      | no observable effect             | **Confirmed dead control** — highest confidence, lead with these                                               |
| reaches sink | no observable effect             | **Runtime break** — guard clause, swallowed error, missing env, failed RLS. The most interesting finding type. |
| no sink      | effect observed                  | Static analysis gap — tune your resolver, don't report                                                         |
| unresolved   | no observable effect             | Needs review                                                                                                   |
| any          | network 4xx/5xx or console error | **Broken call** — separate, easy, valuable bucket                                                              |

Everything outside the top two rows goes in a low-confidence appendix the reader can ignore. Resist the urge to pad the headline count.

Row two is worth dwelling on — a handler that *looks* wired and produces nothing at runtime is precisely the failure static tools can't see and tests don't catch (because nobody wrote the test). Make that your headline finding type.

**Report.** JSON plus a rendered HTML page. Per finding: the control (file, line, rendered label), the verdict, the evidence (network log, statement log excerpt, screenshot before/after), and reproduction steps. The graph visualization is candy — build it last, or ship a static SVG of the component→sink edges and move on.

**Cut from MVP:** the orphan-endpoint detector, the unreachable-route finding (advisory only), auto-repair suggestions, autonomous journey discovery, any framework beyond App Router + Supabase, the interactive graph dashboard.

---

### Validation, and a much better demo

Here's the thing that will make or break credibility, and it costs you a weekend:

Generate 8–10 apps from prompts with v0, Lovable, Bolt or plain Claude/GPT. Don't touch them. Run your tool. Hand-verify every finding. Publish the precision number and the recall estimate honestly: "across 10 AI-generated apps, 23 findings, 19 confirmed by manual verification, 4 false positives; manual review found 7 dead controls the tool missed."

That corpus doubles as your test suite *and* your demo. Showing a genuine dead button in an app you didn't write is worth ten planted bugs. And the hook writes itself from real data rather than rhetoric — "I generated 10 apps with AI. 19 buttons did nothing" lands considerably harder than "how many of your features actually work?"

---

### Rough sequencing

1. Build the demo app + Docker + seed + reset harness first. Nothing works without a deterministic reset.
2. Dynamic pass alone, reporting every control and its observed effect. Already useful, already demoable.
3. Static classifier. Correlate.
4. The 10-app validation corpus. Tune for precision.
5. Report rendering, then graph if you have appetite.

Steps 1–2 are the hard infrastructure and where most of your time goes; most people building this underestimate it and over-invest in the AST work, which is the comparatively easy half.

Difficulty: high as originally scoped, moderate-to-high as rescoped — mainly because the dynamic harness is fiddly, not because any one piece is deep.