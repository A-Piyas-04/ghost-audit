// Builders for synthetic evidence used by rule, compare and export tests.
// These describe recorded observations, never fixture answers.
import type { AttemptRecord, ControlResult, NotificationRecord, ReportModel, RequestRecord, Verdict } from '../src/model.ts'
import { REPORT_SCHEMA, emptyCounts } from '../src/model.ts'

export const ALL_SENSORS = { network: true, console: true, pageErrors: true, dialogs: true, downloads: true, popups: true, dom: true, storage: true, screenshots: true }

export function attempt(over: Partial<AttemptRecord> = {}, index = 1): AttemptRecord {
  return {
    index,
    startedAt: '2026-01-01T00:00:00.000Z',
    durationMs: 2500,
    complete: true,
    effect: false,
    error: false,
    ambiguous: false,
    reasons: ['no observable effect'],
    failures: [],
    reset: { seedDigest: 'a', observedDigest: 'a', verified: true, ms: 3 },
    sensors: { ...ALL_SENSORS },
    urlBefore: 'http://127.0.0.1:1/t',
    urlAfter: 'http://127.0.0.1:1/t',
    counts: { requests: 0, failedRequests: 0, pageErrors: 0, consoleErrors: 0, domChanges: 0, fieldDeltas: 0 },
    timeline: [],
    diff: null,
    fieldDeltas: [],
    shots: { before: null, after: null },
    requests: [],
    notifications: [],
    busy: { before: 0, atDeadline: 0, after: 0, deadlineMs: 1000, enteredAtMs: null },
    expectationChecks: [],
    clipboardWrites: 0,
    setup: null,
    ...over,
  }
}

export function req(over: Partial<RequestRecord> = {}): RequestRecord {
  return { t: 40, phase: 'window', method: 'POST', path: '/api/x', resourceType: 'fetch', status: 200, outcome: 'ok', relevance: 'action', equivalenceKey: 'k1', ...over }
}

export function note(text: string, tone: NotificationRecord['tone'], t = 120): NotificationRecord {
  return { t, text, tone, source: 'live-region' }
}

export function result(over: Partial<ControlResult> = {}, attempts: AttemptRecord[] = [attempt()]): ControlResult {
  return {
    id: 'c-1',
    route: '/t',
    role: 'button',
    label: 'Save',
    locator: { strategy: 'testid', testId: 'save', role: 'button', name: 'Save' },
    source: { method: 'testid', status: 'MATCHED', file: 'components/A.tsx', line: 10, candidates: 1, note: 'matched' },
    kind: 'REACHES_SINK',
    kindReason: 'reaches fetch',
    chain: [],
    verdict: 'EFFECT_OBSERVED' as Verdict,
    question: 'q',
    rationale: [],
    limitation: 'l',
    repro: ['Open /t', 'Click Save'],
    attempts,
    ...over,
  }
}

export function report(results: ControlResult[], over: Partial<ReportModel['run']> = {}): ReportModel {
  const counts = emptyCounts()
  for (const r of results) counts[r.verdict]++
  return {
    schema: REPORT_SCHEMA,
    run: {
      runId: 'r1', project: 'P', startedAt: '2026-01-01T00:00:00.000Z', durationMs: 1, status: 'complete', partialReason: null, mode: 'disposable-fixture',
      adapter: 'fixture-json', origin: 'http://127.0.0.1:1', routes: ['/t'], analyzerVersion: '0', order: 'discovery',
      timing: { windowMs: 1800, baselineMs: 500, actionTimeoutMs: 3000, attemptCapMs: 20000, repeatSilent: 1 }, sensors: { ...ALL_SENSORS },
      handshake: { ok: true, fixture: 'f', detail: 'ok' }, scanMode: 'deep', isolation: 'full', projectId: 'p', scannerVersion: '0.2.0',
      ruleVersions: { GA001: 1 }, fingerprintVersion: 'fp1', git: null, adapterCapabilities: null, explore: null, expectations: 0,
      configScope: { routes: ['/t'], exclude: [], maxControls: 30 }, ...over,
    },
    coverage: { discovered: results.length, eligible: results.length, tested: results.length, attempts: results.length, skipped: 0, inconclusive: 0, sourceControls: 0, sourceControlsNotSeen: 0 },
    counts,
    exclusions: [],
    results,
    findings: [],
    ruleTrace: [],
    advisories: [],
    warnings: [],
    notes: [],
  }
}
