// GA001–GA010. Each rule is a pure function of one control's immutable evidence.
// No rule knows any fixture label, selector or expected answer.
import type { AttemptRecord, Confidence, EvidenceRef, RequestRecord } from '../model.ts'
import { requestMatches } from '../expectations.ts'
import type { Rule, RuleContext, RuleOutcome } from './types.ts'

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
const lower = (c: Confidence): Confidence => (c === 'high' ? 'medium' : 'low')

function complete(ctx: RuleContext): readonly AttemptRecord[] {
  return ctx.attempts.filter(a => a.complete)
}

/** Requests that failed, attributed to the action, not expected, not cancelled and not later retried successfully. */
export function relevantFailures(a: AttemptRecord, ctx: RuleContext): { failures: RequestRecord[]; excluded: string[] } {
  const excluded: string[] = []
  const reqs = a.requests ?? []
  const failures: RequestRecord[] = []
  reqs.forEach((r, i) => {
    if (r.phase !== 'window') return
    if (r.outcome !== 'http-error' && r.outcome !== 'network-error') {
      if (r.outcome === 'cancelled') excluded.push(`${r.method} ${r.path} was cancelled`)
      return
    }
    if (r.relevance === 'ignored') return void excluded.push(`${r.method} ${r.path} matches ignored telemetry`)
    if (r.relevance === 'baseline-pattern') return void excluded.push(`${r.method} ${r.path} also failed or ran before the click (background polling)`)
    if (r.relevance === 'framework') return
    if (ctx.expectations.some(e => e.expectFailure?.some(p => requestMatches(p, r.method, r.path)))) return void excluded.push(`${r.method} ${r.path} is a declared expected failure`)
    const retried = reqs.some((o, j) => j > i && o.retryOf === i && o.outcome === 'ok')
    if (retried) return void excluded.push(`${r.method} ${r.path} failed once and was retried successfully`)
    failures.push(r)
  })
  return { failures, excluded }
}

function reqRef(controlId: string, attempt: number, r: RequestRecord): EvidenceRef {
  return { controlId, attempt, kind: 'request', t: r.t, note: `${r.method} ${r.path} → ${r.status ?? r.outcome}` }
}

/** Server responses can depend on state left by earlier probes when nothing was reset. */
function stateDependent(ctx: RuleContext, c: Confidence): Confidence {
  return ctx.isolation === 'full' ? c : lower(c)
}

const notApplicable = (reason: string): RuleOutcome => ({ status: 'not-applicable', reason })
const skipped = (reason: string): RuleOutcome => ({ status: 'skipped', reason })

function isolationNote(ctx: RuleContext): string[] {
  return ctx.isolation === 'partial' ? ['Server state was not reset between probes (browser mode); earlier probes may have changed it.'] : []
}

export const RULES: Rule[] = [
  {
    id: 'GA001',
    version: 1,
    name: 'inert-interaction',
    title: 'Inert interaction',
    shortDescription: 'A control did nothing observable on two clean attempts and has an empty or missing binding.',
    severity: 'medium',
    precedence: 30,
    repair: 'Bind the intended handler to this control, or remove or disable the control until the feature exists. If the action is intentionally a no-op, mark the control disabled or exclude it.',
    evaluate(ctx) {
      const r = ctx.result
      if (r.verdict !== 'LIKELY_INERT') return notApplicable(`verdict is ${r.verdict}`)
      if (r.source.status !== 'MATCHED') return notApplicable('source match is not reliable')
      if (!['NO_HANDLER', 'EMPTY'].includes(r.kind)) return notApplicable(`static kind ${r.kind}`)
      const atts = complete(ctx)
      let confidence: Confidence = r.source.method === 'testid' ? 'high' : 'medium'
      if (ctx.isolation !== 'full') confidence = lower(confidence)
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA001',
          severity: 'medium',
          confidence,
          assertion: 'inferred',
          title: 'Inert interaction',
          explanation: `${r.kind === 'NO_HANDLER' ? 'No click binding exists in source' : 'The bound handler is empty or only logs'}, and ${atts.length} clean attempts produced no request, navigation, dialog, download, visible change or stored change.`,
          evidence: [
            { controlId: r.id, kind: 'chain', note: r.kindReason },
            ...atts.map(a => ({ controlId: r.id, attempt: a.index, kind: 'attempt' as const, note: a.reasons[a.reasons.length - 1] ?? 'quiet' })),
          ],
          limitations: ['Listeners attached outside the analyzed JSX would not be seen statically.', ...isolationNote(ctx)],
        },
      }
    },
  },
  {
    id: 'GA002',
    version: 1,
    name: 'runtime-execution-gap',
    title: 'Possible runtime execution gap',
    shortDescription: 'Source reaches an effect sink, but repeated clean attempts observed no corresponding activity.',
    severity: 'high',
    precedence: 40,
    repair: 'Trace the handler from the binding to the sink shown in the chain and check each guard, flag and early return on the way. Confirm the configuration the guard depends on is present in this environment.',
    evaluate(ctx) {
      const r = ctx.result
      if (r.verdict !== 'POSSIBLE_RUNTIME_GAP') return notApplicable(`verdict is ${r.verdict}`)
      const sink = r.chain.find(s => s.kind === 'sink')
      const guard = r.chain.find(s => s.kind === 'guard')
      const atts = complete(ctx)
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA002',
          severity: 'high',
          confidence: ctx.isolation === 'full' ? 'medium' : 'low',
          assertion: 'inferred',
          title: 'Possible runtime execution gap',
          explanation: `Source can reach ${sink?.note ?? 'an effect sink'}${sink ? ` at ${sink.file}:${sink.line}` : ''}, but ${atts.length} clean attempts observed no corresponding activity.${guard ? ` A guard (${guard.text}) sits on the path; its presence alone does not prove it caused the silence.` : ''}`,
          evidence: [
            ...(sink ? [{ controlId: r.id, kind: 'chain' as const, note: `sink ${sink.file}:${sink.line}` }] : []),
            ...(guard ? [{ controlId: r.id, kind: 'chain' as const, note: `guard ${guard.file}:${guard.line}` }] : []),
            ...atts.map(a => ({ controlId: r.id, attempt: a.index, kind: 'attempt' as const, note: 'no activity in window' })),
          ],
          limitations: ['Static reachability is syntax only; the effect may be slower than the window or outside the sensors.', ...isolationNote(ctx)],
        },
      }
    },
  },
  {
    id: 'GA003',
    version: 1,
    name: 'failed-operation',
    title: 'Failed operation',
    shortDescription: 'A request attributed to the action failed or returned an error status.',
    severity: 'high',
    precedence: 80,
    repair: 'Reproduce the request shown in the evidence, read the server log for that route and fix the handler or the payload. Make the client check the response status and surface the failure.',
    evaluate(ctx) {
      const atts = complete(ctx)
      if (!atts.length) return skipped('no complete attempt')
      if (atts.some(a => !a.sensors.network)) return skipped('network sensor unavailable')
      if (atts.every(a => a.requests === undefined)) return skipped('request records unavailable (report predates request evidence)')
      const per = atts.map(a => ({ a, ...relevantFailures(a, ctx) }))
      const hit = per.filter(p => p.failures.length)
      if (!hit.length) {
        const ex = [...new Set(per.flatMap(p => p.excluded))]
        return notApplicable(ex.length ? `no relevant failure (${ex.slice(0, 2).join('; ')})` : 'no failed request in the window')
      }
      const first = hit[0].failures[0]
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA003',
          severity: 'high',
          confidence: stateDependent(ctx, hit.length === atts.length ? 'high' : 'medium'),
          assertion: 'observed',
          title: 'Failed operation',
          explanation: `${first.method} ${first.path} returned ${first.status ?? first.outcome} ${Math.max(0, first.t)} ms after the click (${hit.length} of ${atts.length} attempts).`,
          evidence: hit.flatMap(p => p.failures.map(f => reqRef(ctx.result.id, p.a.index, f))),
          limitations: ['Attribution is by time window and request origin; a concurrent failure from another source would look the same.', ...isolationNote(ctx)],
        },
      }
    },
  },
  {
    id: 'GA004',
    version: 1,
    name: 'apparent-false-success',
    title: 'Apparent false success',
    shortDescription: 'A new success notification appeared while a relevant operation failed.',
    severity: 'high',
    precedence: 100,
    repair: 'Show the success message only after the response is confirmed successful; show an error state on failure. Fix the failing operation itself as well.',
    evaluate(ctx) {
      const atts = complete(ctx)
      if (!atts.length) return skipped('no complete attempt')
      if (atts.every(a => a.notifications === undefined)) return skipped('notification records unavailable')
      for (const a of atts) {
        const success = (a.notifications ?? []).filter(n => n.tone === 'success' && n.t >= 0)
        if (!success.length) continue
        const { failures, excluded } = relevantFailures(a, ctx)
        if (!failures.length) {
          if (excluded.length) return notApplicable(`success notice with unrelated traffic only (${excluded[0]}); left for review`)
          continue
        }
        const f = failures[0]
        const n = success[0]
        return {
          status: 'fired',
          signal: {
            ruleId: 'GA004',
            severity: 'high',
            confidence: stateDependent(ctx, 'high'),
            assertion: 'observed',
            title: 'Apparent false success',
            explanation: `“${n.text}” appeared at +${n.t} ms while ${f.method} ${f.path} returned ${f.status ?? f.outcome} at +${f.t} ms.`,
            evidence: [
              { controlId: ctx.result.id, attempt: a.index, kind: 'notification', t: n.t, note: n.text },
              reqRef(ctx.result.id, a.index, f),
            ],
            limitations: ['Success wording is classified with a configurable pattern list; unusual phrasing may be missed.', ...isolationNote(ctx)],
          },
        }
      }
      return notApplicable('no success notification together with a relevant failure')
    },
  },
  {
    id: 'GA005',
    version: 1,
    name: 'persistence-mismatch',
    title: 'Persistence mismatch',
    shortDescription: 'An expected durable field changed visibly but a fresh read after the settle interval disagreed.',
    severity: 'high',
    precedence: 85,
    repair: 'Make the action write the field the UI shows (check the request payload and the server handler), and render state from the stored value after saving.',
    evaluate(ctx) {
      const exp = ctx.expectations.filter(e => e.persist?.length)
      if (!exp.length) return notApplicable(ctx.expectations.some(e => e.localOnly) ? 'declared local-only setting' : 'no persist expectation')
      const checks = complete(ctx).flatMap(a => (a.expectationChecks ?? []).filter(c => c.kind === 'persist').map(c => ({ a, c })))
      if (!checks.length) return skipped('persistence was not checked (needs deep mode with a snapshot-capable adapter)')
      const unverifiable = checks.filter(x => x.c.outcome === 'unverifiable')
      const violated = checks.filter(x => x.c.outcome === 'violated')
      if (!violated.length) return unverifiable.length === checks.length ? skipped(unverifiable[0].c.detail) : notApplicable('stored value matched the visible state')
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA005',
          severity: 'high',
          confidence: violated.length === checks.length ? 'high' : 'medium',
          assertion: 'expectation',
          title: 'Persistence mismatch',
          explanation: violated[0].c.detail,
          evidence: violated.map(x => ({ controlId: ctx.result.id, attempt: x.a.index, kind: 'expectation' as const, note: `${x.c.expectationId}: ${x.c.detail}` })),
          limitations: ['Writes slower than the configured settle interval are reported as mismatches.'],
        },
      }
    },
  },
  {
    id: 'GA006',
    version: 1,
    name: 'unresolved-loading',
    title: 'Unresolved loading state',
    shortDescription: 'A busy state entered after the click was still present at the deadline.',
    severity: 'medium',
    precedence: 55,
    repair: 'Clear the loading state in every completion path (success, error and cancellation), and add a timeout with a visible error.',
    evaluate(ctx) {
      const atts = complete(ctx)
      if (!atts.length) return skipped('no complete attempt')
      if (atts.every(a => !a.busy)) return skipped('busy-state sensor unavailable')
      const hits = atts.filter(a => a.busy && a.busy.atDeadline !== null && a.busy.before !== null && a.busy.atDeadline > a.busy.before && (a.busy.after ?? 0) > a.busy.before)
      if (!hits.length) {
        const resolved = atts.some(a => a.busy?.enteredAtMs !== null && a.busy?.enteredAtMs !== undefined)
        return notApplicable(resolved ? 'busy state resolved before the deadline' : 'no busy state entered')
      }
      const b = hits[0].busy!
      const pending = (hits[0].requests ?? []).filter(r => r.outcome === 'pending').length
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA006',
          severity: 'medium',
          confidence: hits.length === atts.length ? 'high' : 'medium',
          assertion: ctx.expectations.some(e => e.loadingDeadlineMs !== undefined) ? 'expectation' : 'observed',
          title: 'Unresolved loading state',
          explanation: `A busy indicator appeared after the click and was still present ${b.deadlineMs} ms later and at the end of the ${ctx.settings.windowMs} ms window (${pending} request${pending === 1 ? '' : 's'} pending). It may resolve later; this is not evidence of an infinite hang.`,
          evidence: hits.map(a => ({ controlId: ctx.result.id, attempt: a.index, kind: 'busy' as const, note: `busy before ${a.busy!.before}, at deadline ${a.busy!.atDeadline}, at end ${a.busy!.after}` })),
          limitations: ['Busy indicators are detected via aria-busy, role=progressbar and indeterminate <progress>; custom spinners without these are not seen.'],
        },
      }
    },
  },
  {
    id: 'GA007',
    version: 1,
    name: 'possible-duplicate-submission',
    title: 'Possible duplicate submission',
    shortDescription: 'One action produced repeated equivalent mutating requests.',
    severity: 'medium',
    precedence: 60,
    repair: 'Ensure the handler sends the mutation once (guard against double invocation, effects that re-run, or duplicated listeners) and make the endpoint idempotent.',
    evaluate(ctx) {
      const atts = complete(ctx)
      if (!atts.length) return skipped('no complete attempt')
      if (atts.every(a => a.requests === undefined)) return skipped('request records unavailable')
      for (const a of atts) {
        const groups = new Map<string, RequestRecord[]>()
        for (const [i, r] of (a.requests ?? []).entries()) {
          if (r.phase !== 'window' || !MUTATING.has(r.method) || !r.equivalenceKey || r.relevance !== 'action') continue
          if (r.retryOf !== undefined) continue
          if ((a.requests ?? []).some((o, j) => j < i && o.equivalenceKey === r.equivalenceKey && (o.outcome === 'http-error' || o.outcome === 'network-error'))) continue
          const list = groups.get(r.equivalenceKey) ?? []
          list.push(r)
          groups.set(r.equivalenceKey, list)
        }
        for (const list of groups.values()) {
          if (list.length < 2) continue
          const r = list[0]
          if (ctx.expectations.some(e => e.allowDuplicateRequests?.some(p => requestMatches(p, r.method, r.path)))) return notApplicable(`${r.method} ${r.path} repetition is declared intentional`)
          return {
            status: 'fired',
            signal: {
              ruleId: 'GA007',
              severity: 'medium',
              confidence: 'medium',
              assertion: 'observed',
              title: 'Possible duplicate submission',
              explanation: `${list.length} equivalent ${r.method} ${r.path} requests (same method, path and body, compared in memory) followed one click.`,
              evidence: list.map(x => reqRef(ctx.result.id, a.index, x)),
              limitations: ['Payloads are compared in memory only and never stored; batching that sends identical bodies on purpose should be declared via allowDuplicateRequests.'],
            },
          }
        }
      }
      return notApplicable('no repeated equivalent mutation')
    },
  },
  {
    id: 'GA008',
    version: 1,
    name: 'runtime-exception',
    title: 'Runtime exception',
    shortDescription: 'A new page exception or unhandled rejection occurred after the action.',
    severity: 'high',
    precedence: 75,
    repair: 'Open the exception message in the evidence, reproduce it with the repro steps and handle the failing code path; add error boundaries or catch handlers where appropriate.',
    evaluate(ctx) {
      const atts = complete(ctx)
      if (!atts.length) return skipped('no complete attempt')
      if (atts.some(a => !a.sensors.pageErrors)) return skipped('page exception sensor unavailable')
      const baseline = new Set(atts.flatMap(a => a.timeline.filter(e => e.phase === 'baseline' && e.type === 'page exception').map(e => e.detail)))
      const hits = atts.flatMap(a => a.timeline.filter(e => e.phase === 'window' && e.type === 'page exception' && !baseline.has(e.detail)).map(e => ({ a, e })))
      if (!hits.length) return notApplicable(baseline.size ? 'only exceptions already present in the baseline' : 'no new page exception')
      const unique = [...new Map(hits.map(h => [h.e.detail, h])).values()]
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA008',
          severity: 'high',
          confidence: 'high',
          assertion: 'observed',
          title: 'Runtime exception',
          explanation: `${unique.length} distinct new exception${unique.length === 1 ? '' : 's'} after the click: ${unique[0].e.detail}`,
          evidence: unique.map(h => ({ controlId: ctx.result.id, attempt: h.a.index, kind: 'event' as const, t: h.e.t, note: h.e.detail })),
          limitations: ['Exceptions from timers started earlier could be attributed to this click when they fire inside its window.'],
        },
      }
    },
  },
  {
    id: 'GA009',
    version: 1,
    name: 'unexpected-navigation',
    title: 'Unexpected navigation',
    shortDescription: 'The click navigated somewhere a declared navigation expectation does not allow.',
    severity: 'medium',
    precedence: 50,
    repair: 'Point the link or router call at the intended destination, or update the declared allowed destinations if the new route is correct.',
    evaluate(ctx) {
      const exp = ctx.expectations.find(e => e.navigation)
      if (!exp) return notApplicable('no navigation expectation; undeclared navigation is an observed effect')
      const atts = complete(ctx)
      if (!atts.length) return skipped('no complete attempt')
      const path = (u: string | null): string | null => {
        if (!u) return null
        try {
          return new URL(u, 'http://ghostaudit.invalid').pathname
        } catch {
          return u.split(/[?#]/)[0]
        }
      }
      const bad = atts.filter(a => path(a.urlAfter) !== path(a.urlBefore) && !exp.navigation!.allowed.some(p => (p.endsWith('/*') ? (path(a.urlAfter) ?? '').startsWith(p.slice(0, -2)) : p === path(a.urlAfter))))
      if (!bad.length) return notApplicable('navigation stayed within declared destinations')
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA009',
          severity: 'medium',
          confidence: 'high',
          assertion: 'expectation',
          title: 'Unexpected navigation',
          explanation: `The click navigated to ${path(bad[0].urlAfter)}; allowed destinations are ${exp.navigation!.allowed.join(', ')}.`,
          evidence: bad.map(a => ({ controlId: ctx.result.id, attempt: a.index, kind: 'expectation' as const, note: `${exp.id}: ${a.urlBefore} → ${a.urlAfter}` })),
          limitations: ['Only the URL at the end of the window is compared.'],
        },
      }
    },
  },
  {
    id: 'GA010',
    version: 1,
    name: 'suspected-stub-response',
    title: 'Success response without the expected write',
    shortDescription: 'A successful response conflicts with an expected durable change verified through the adapter.',
    severity: 'high',
    precedence: 90,
    repair: 'Check that the endpoint performs the write it acknowledges (it may be a placeholder or write to the wrong record), and return an error when it does not.',
    evaluate(ctx) {
      const exp = ctx.expectations.filter(e => e.expectWrite?.length)
      if (!exp.length) return notApplicable('no expectWrite expectation')
      const atts = complete(ctx)
      const checks = atts.flatMap(a => (a.expectationChecks ?? []).filter(c => c.kind === 'expect-write').map(c => ({ a, c })))
      if (!checks.length) return skipped('expected writes were not checked (needs deep mode with a snapshot-capable adapter)')
      const hits = checks.filter(x => x.c.outcome === 'violated' && (x.a.requests ?? []).some(r => r.phase === 'window' && r.relevance === 'action' && MUTATING.has(r.method) && r.outcome === 'ok'))
      if (!hits.length) {
        if (checks.every(x => x.c.outcome === 'unverifiable')) return skipped(checks[0].c.detail)
        return notApplicable('expected write observed, or no successful mutating response')
      }
      const ok = (hits[0].a.requests ?? []).find(r => r.phase === 'window' && MUTATING.has(r.method) && r.outcome === 'ok')!
      return {
        status: 'fired',
        signal: {
          ruleId: 'GA010',
          severity: 'high',
          confidence: hits.length === checks.length ? 'high' : 'medium',
          assertion: 'expectation',
          title: 'Success response without the expected write',
          explanation: `${ok.method} ${ok.path} returned ${ok.status}, but ${hits[0].c.detail}. This does not prove the backend is a stub.`,
          evidence: [reqRef(ctx.result.id, hits[0].a.index, ok), ...hits.map(x => ({ controlId: ctx.result.id, attempt: x.a.index, kind: 'expectation' as const, note: `${x.c.expectationId}: ${x.c.detail}` }))],
          limitations: ['Writes slower than the settle interval, or to fields outside the declared paths, are not seen.'],
        },
      }
    },
  },
]

export const RULE_VERSIONS: Record<string, number> = Object.fromEntries(RULES.map(r => [r.id, r.version]))
export const RULE_BY_ID = new Map(RULES.map(r => [r.id, r]))
