import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Expectation } from '../src/expectations.ts'
import { parseExpectations } from '../src/expectations.ts'
import type { ControlResult, Isolation } from '../src/model.ts'
import { DEFAULT_FAILURE_PATTERNS, DEFAULT_SUCCESS_PATTERNS, evaluateFindings, toneOf } from '../src/rules/evaluate.ts'
import { RULES } from '../src/rules/registry.ts'
import { attempt, note, req, result } from './helpers.ts'

const settings = { loadingDeadlineMs: 1000, windowMs: 1800, successPatterns: DEFAULT_SUCCESS_PATTERNS, failurePatterns: DEFAULT_FAILURE_PATTERNS }

function run(r: ControlResult, opts: { expectations?: Expectation[]; isolation?: Isolation } = {}) {
  return evaluateFindings([r], { projectId: 'p', expectations: opts.expectations ?? [], scanMode: 'deep', isolation: opts.isolation ?? 'full', settings })
}
const outcome = (r: ReturnType<typeof run>, rule: string) => r.trace.find(t => t.ruleId === rule)!
const primary = (r: ReturnType<typeof run>) => r.findings[0]?.ruleId ?? null

test('registry: ten typed rules with unique ids, versions and precedence', () => {
  assert.equal(RULES.length, 10)
  assert.deepEqual(RULES.map(r => r.id), ['GA001', 'GA002', 'GA003', 'GA004', 'GA005', 'GA006', 'GA007', 'GA008', 'GA009', 'GA010'])
  assert.equal(new Set(RULES.map(r => r.precedence)).size, 10)
  for (const r of RULES) assert.ok(r.version >= 1 && r.repair.length > 20 && r.title && r.shortDescription)
})

test('tone classification uses pattern lists', () => {
  assert.equal(toneOf('Preferences saved'), 'success')
  assert.equal(toneOf('Could not save preferences'), 'failure')
  assert.equal(toneOf('3 tasks'), 'neutral')
})

// GA001 ---------------------------------------------------------------------
test('GA001 positive: inert verdict with matched empty binding', () => {
  const r = run(result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER' }, [attempt(), attempt({}, 2)]))
  assert.equal(primary(r), 'GA001')
  assert.equal(r.findings[0].confidence, 'high')
  assert.match(r.findings[0].fingerprint, /^fp1:[0-9a-f]{20}$/)
})
test('GA001 negative: effect observed', () => {
  assert.equal(outcome(run(result()), 'GA001').outcome, 'not-applicable')
})
test('GA001 ambiguous: unresolved source never fires; partial isolation lowers confidence', () => {
  assert.equal(outcome(run(result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER', source: { method: 'none', status: 'UNRESOLVED', candidates: 0, note: 'x' } })), 'GA001').outcome, 'not-applicable')
  const p = run(result({ verdict: 'LIKELY_INERT', kind: 'EMPTY' }), { isolation: 'partial' })
  assert.equal(p.findings[0].confidence, 'medium')
  assert.ok(p.findings[0].limitations.some(l => /not reset/.test(l)))
})

// GA002 ---------------------------------------------------------------------
const earlyReturnChain = [
  { kind: 'guard' as const, text: 'if (!integration.enabled) return', file: 'components/Toolbar.tsx', line: 20 },
  { kind: 'sink' as const, text: 'fetch(...)', file: 'components/Toolbar.tsx', line: 22, note: 'network request' },
]
test('GA002 positive: early return before a reachable sink', () => {
  const r = run(result({ verdict: 'POSSIBLE_RUNTIME_GAP', chain: earlyReturnChain }, [attempt(), attempt({}, 2)]))
  assert.equal(primary(r), 'GA002')
  assert.match(r.findings[0].explanation, /guard/)
  assert.match(r.findings[0].explanation, /does not prove/)
})
test('GA002 negative: sink reached with activity', () => {
  assert.equal(outcome(run(result({ chain: earlyReturnChain })), 'GA002').outcome, 'not-applicable')
})
test('GA002 ambiguous: browser isolation reports low confidence', () => {
  assert.equal(run(result({ verdict: 'POSSIBLE_RUNTIME_GAP', chain: earlyReturnChain }), { isolation: 'partial' }).findings[0].confidence, 'low')
})

// GA003 ---------------------------------------------------------------------
test('GA003 positive: POST without the promised write fails with 500', () => {
  const r = run(result({ verdict: 'ERROR_OBSERVED' }, [attempt({ requests: [req({ status: 500, outcome: 'http-error' })] })]))
  assert.equal(primary(r), 'GA003')
  assert.equal(r.findings[0].assertion, 'observed')
})
test('GA003 negative: unrelated background 500 (baseline polling) is excluded', () => {
  const a = attempt({ requests: [req({ phase: 'baseline', method: 'GET', path: '/api/poll', status: 500, outcome: 'http-error' }), req({ method: 'GET', path: '/api/poll', status: 500, outcome: 'http-error', relevance: 'baseline-pattern' })] })
  const o = outcome(run(result({}, [a])), 'GA003')
  assert.equal(o.outcome, 'not-applicable')
  assert.match(o.reason, /background/)
})
test('GA003 negative: documented retry that succeeds; declared expected failure', () => {
  const a = attempt({ requests: [req({ status: 503, outcome: 'http-error' }), req({ t: 300, retryOf: 0 })] })
  assert.match(outcome(run(result({}, [a])), 'GA003').reason, /retried/)
  const exps = parseExpectations([{ id: 'e1', control: { testId: 'save' }, expectFailure: [{ method: 'POST', path: '/api/x' }] }])
  assert.match(outcome(run(result({}, [attempt({ requests: [req({ status: 409, outcome: 'http-error' })] })]), { expectations: exps }), 'GA003').reason, /expected failure/)
})
test('GA003 ambiguous: v1 evidence without request records is skipped, not negative', () => {
  const a = attempt()
  delete a.requests
  assert.equal(outcome(run(result({}, [a])), 'GA003').outcome, 'skipped')
})

// GA004 ---------------------------------------------------------------------
test('GA004 positive: HTTP 500 plus a success toast; GA003 grouped beneath it', () => {
  const a = attempt({ effect: true, requests: [req({ method: 'PUT', path: '/api/preferences', status: 500, outcome: 'http-error' })], notifications: [note('Preferences saved', 'success')] })
  const r = run(result({ verdict: 'ERROR_OBSERVED' }, [a]))
  assert.equal(primary(r), 'GA004')
  assert.equal(r.findings.length, 1, 'one primary finding per control')
  assert.deepEqual(r.findings[0].related.map(x => x.ruleId), ['GA003'])
  assert.equal(outcome(r, 'GA003').outcome, 'grouped')
})
test('GA004 negative: success toast with successful save', () => {
  assert.equal(outcome(run(result({}, [attempt({ requests: [req()], notifications: [note('Saved', 'success')] })])), 'GA004').outcome, 'not-applicable')
})
test('GA004 ambiguous: success toast with only an unrelated background failure is left for review', () => {
  const a = attempt({ requests: [req({ method: 'GET', path: '/api/poll', status: 500, outcome: 'http-error', relevance: 'baseline-pattern' })], notifications: [note('Saved', 'success')] })
  const r = run(result({}, [a]))
  assert.equal(primary(r), null)
  assert.match(outcome(r, 'GA004').reason, /review/)
})

// GA005 ---------------------------------------------------------------------
const persistExp = parseExpectations([{ id: 'pin', control: { testId: 'save' }, persist: [{ path: 'tasks[t1].pinned', ui: '[data-testid=pin]' }], settleMs: 300 }])
test('GA005 positive: UI changed but the fresh read disagrees', () => {
  const a = attempt({ effect: true, expectationChecks: [{ expectationId: 'pin', kind: 'persist', outcome: 'violated', detail: 'the UI shows true, but a fresh read 300 ms later has tasks[t1].pinned = false' }] })
  const r = run(result({}, [a]), { expectations: persistExp })
  assert.equal(primary(r), 'GA005')
  assert.equal(r.findings[0].assertion, 'expectation')
})
test('GA005 negative: delayed durable write within the settle interval matched; legitimate no-op save matched', () => {
  const a = attempt({ expectationChecks: [{ expectationId: 'pin', kind: 'persist', outcome: 'met', detail: 'matches the UI (no visible change)' }] })
  assert.equal(outcome(run(result({}, [a]), { expectations: persistExp }), 'GA005').outcome, 'not-applicable')
})
test('GA005 negative/ambiguous: local toggle declared localOnly; unverifiable store is skipped', () => {
  const local = parseExpectations([{ id: 'density', control: { testId: 'save' }, localOnly: true }])
  assert.match(outcome(run(result(), { expectations: local }), 'GA005').reason, /local-only/)
  const a = attempt({ expectationChecks: [{ expectationId: 'pin', kind: 'persist', outcome: 'unverifiable', detail: 'needs deep mode with a snapshot-capable adapter' }] })
  assert.equal(outcome(run(result({}, [a]), { expectations: persistExp }), 'GA005').outcome, 'skipped')
  assert.throws(() => parseExpectations([{ id: 'x', control: { testId: 'a' }, localOnly: true, persist: [{ path: 'a', ui: 'b' }] }]))
})

// GA006 ---------------------------------------------------------------------
test('GA006 positive: spinner that does not resolve', () => {
  const r = run(result({}, [attempt({ busy: { before: 0, atDeadline: 1, after: 1, deadlineMs: 1000, enteredAtMs: 30 }, requests: [req({ outcome: 'pending', status: null })] })]))
  assert.equal(primary(r), 'GA006')
  assert.match(r.findings[0].explanation, /not evidence of an infinite hang/)
})
test('GA006 negative: spinner that resolves in time', () => {
  const o = outcome(run(result({}, [attempt({ busy: { before: 0, atDeadline: 0, after: 0, deadlineMs: 1000, enteredAtMs: 30 } })])), 'GA006')
  assert.equal(o.outcome, 'not-applicable')
  assert.match(o.reason, /resolved/)
})
test('GA006 ambiguous: pre-existing busy indicator is not attributed; missing sensor is skipped', () => {
  assert.equal(outcome(run(result({}, [attempt({ busy: { before: 1, atDeadline: 1, after: 1, deadlineMs: 1000, enteredAtMs: null } })])), 'GA006').outcome, 'not-applicable')
  assert.equal(outcome(run(result({}, [attempt({ busy: null })])), 'GA006').outcome, 'skipped')
})

// GA007 ---------------------------------------------------------------------
test('GA007 positive: two equivalent POSTs from one click', () => {
  const r = run(result({}, [attempt({ requests: [req(), req({ t: 60 })] })]))
  assert.equal(primary(r), 'GA007')
})
test('GA007 negative: retry after failure, and different bodies', () => {
  assert.equal(outcome(run(result({}, [attempt({ requests: [req({ status: 503, outcome: 'http-error' }), req({ t: 300, retryOf: 0 })] })])), 'GA007').outcome, 'not-applicable')
  assert.equal(outcome(run(result({}, [attempt({ requests: [req(), req({ equivalenceKey: 'k2' })] })])), 'GA007').outcome, 'not-applicable')
})
test('GA007 ambiguous: declared intentional repetition', () => {
  const exps = parseExpectations([{ id: 'batch', control: { testId: 'save' }, allowDuplicateRequests: [{ method: 'POST', path: '/api/x' }] }])
  assert.match(outcome(run(result({}, [attempt({ requests: [req(), req()] })]), { expectations: exps }), 'GA007').reason, /intentional/)
})

// GA008 ---------------------------------------------------------------------
const exc = (phase: 'baseline' | 'window', detail = 'TypeError: x is undefined') => ({ t: phase === 'baseline' ? -100 : 50, phase, type: 'page exception', category: 'error' as const, detail })
test('GA008 positive: new exception after the click', () => {
  assert.equal(primary(run(result({ verdict: 'ERROR_OBSERVED' }, [attempt({ timeline: [exc('window')] })]))), 'GA008')
})
test('GA008 negative: no exception', () => {
  assert.equal(outcome(run(result()), 'GA008').outcome, 'not-applicable')
})
test('GA008 ambiguous: exception already present in the baseline is not new', () => {
  assert.match(outcome(run(result({}, [attempt({ timeline: [exc('baseline'), exc('window')] })])), 'GA008').reason, /baseline/)
})

// GA009 ---------------------------------------------------------------------
const navExp = parseExpectations([{ id: 'nav', control: { testId: 'save' }, navigation: { allowed: ['/tasks/*'] } }])
test('GA009 positive: navigation outside declared destinations', () => {
  const r = run(result({}, [attempt({ effect: true, urlAfter: 'http://127.0.0.1:1/help' })]), { expectations: navExp })
  assert.equal(primary(r), 'GA009')
})
test('GA009 negative: allowed destination; undeclared navigation is just an effect', () => {
  assert.equal(outcome(run(result({}, [attempt({ urlAfter: 'http://127.0.0.1:1/tasks/7' })]), { expectations: navExp }), 'GA009').outcome, 'not-applicable')
  assert.equal(outcome(run(result({}, [attempt({ urlAfter: 'http://127.0.0.1:1/help' })])), 'GA009').outcome, 'not-applicable')
})
test('GA009 ambiguous: incomplete attempts are skipped', () => {
  assert.equal(outcome(run(result({}, [attempt({ complete: false, effect: null })]), { expectations: navExp }), 'GA009').outcome, 'skipped')
})

// GA010 ---------------------------------------------------------------------
const writeExp = parseExpectations([{ id: 'sync', control: { testId: 'save' }, expectWrite: [{ path: 'tasks[t1].syncedAt' }] }])
test('GA010 positive: 200 response but the expected field did not change', () => {
  const a = attempt({ requests: [req()], expectationChecks: [{ expectationId: 'sync', kind: 'expect-write', outcome: 'violated', detail: 'stored tasks[t1].syncedAt was unchanged 300 ms after the window' }] })
  const r = run(result({}, [a]), { expectations: writeExp })
  assert.equal(primary(r), 'GA010')
  assert.match(r.findings[0].explanation, /does not prove/)
})
test('GA010 negative: write observed', () => {
  const a = attempt({ requests: [req()], expectationChecks: [{ expectationId: 'sync', kind: 'expect-write', outcome: 'met', detail: 'changed' }] })
  assert.equal(outcome(run(result({}, [a]), { expectations: writeExp }), 'GA010').outcome, 'not-applicable')
})
test('GA010 ambiguous: download / no successful mutation is not a stub; unchecked store is skipped', () => {
  const a = attempt({ timeline: [{ t: 30, phase: 'window', type: 'download', category: 'effect', detail: 'tasks.csv' }], expectationChecks: [{ expectationId: 'sync', kind: 'expect-write', outcome: 'violated', detail: 'unchanged' }] })
  assert.equal(outcome(run(result({}, [a]), { expectations: writeExp }), 'GA010').outcome, 'not-applicable')
  assert.equal(outcome(run(result(), { expectations: writeExp }), 'GA010').outcome, 'skipped')
})

// grouping, suppression, fingerprints ---------------------------------------
test('suppressions apply until expiry; expired ones warn and keep the finding active', () => {
  const r0 = run(result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER' }))
  const fp = r0.findings[0].fingerprint
  const base = { projectId: 'p', expectations: [], scanMode: 'deep' as const, isolation: 'full' as const, settings, now: new Date('2026-06-01') }
  const res = [result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER' })]
  const live = evaluateFindings(res, { ...base, suppressions: [{ fingerprint: fp, reason: 'known', owner: 'qa', expires: '2026-12-31' }] })
  assert.equal(live.findings[0].suppressed?.owner, 'qa')
  const expired = evaluateFindings(res, { ...base, suppressions: [{ fingerprint: fp, reason: 'known', owner: 'qa', expires: '2026-01-31' }] })
  assert.equal(expired.findings[0].suppressed, null)
  assert.match(expired.warnings.join(' '), /expired/)
})
test('a moved source line keeps the fingerprint; a different rule or control changes it', () => {
  const a = run(result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER' })).findings[0].fingerprint
  const moved = run(result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER', source: { method: 'testid', status: 'MATCHED', file: 'components/A.tsx', line: 87, candidates: 1, note: 'm' } })).findings[0].fingerprint
  assert.equal(moved, a)
  const other = run(result({ verdict: 'LIKELY_INERT', kind: 'NO_HANDLER', locator: { strategy: 'testid', testId: 'other', role: 'button', name: 'Save' } })).findings[0].fingerprint
  assert.notEqual(other, a)
})
