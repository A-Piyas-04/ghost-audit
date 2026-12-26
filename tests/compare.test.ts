import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import AjvModule from 'ajv'
import { compare, createBaseline, evaluatePolicy, parseBaseline } from '../src/compare.ts'
import { renderMarkdown } from '../src/export/markdown.ts'
import { renderSarif } from '../src/export/sarif.ts'
import type { ReportModel } from '../src/model.ts'
import { recomputeFindings } from '../src/report/load.ts'
import { ReportFormatError, parseReport } from '../src/report/reader.ts'
import { DEFAULT_FAILURE_PATTERNS, DEFAULT_SUCCESS_PATTERNS, evaluateFindings } from '../src/rules/evaluate.ts'
import { attempt, report, req, result } from './helpers.ts'

const settings = { loadingDeadlineMs: 1000, windowMs: 1800, successPatterns: DEFAULT_SUCCESS_PATTERNS, failurePatterns: DEFAULT_FAILURE_PATTERNS }
const V1 = JSON.parse(readFileSync(new URL('./fixtures/report-v1.json', import.meta.url), 'utf8'))

function withFindings(r: ReportModel): ReportModel {
  const ev = evaluateFindings(r.results, { projectId: r.run.projectId, expectations: [], scanMode: r.run.scanMode, isolation: r.run.isolation, settings })
  r.findings = ev.findings
  return r
}
const inert = (testId: string, over = {}) => result({ id: `c-${testId}`, label: testId, verdict: 'LIKELY_INERT', kind: 'NO_HANDLER', locator: { strategy: 'testid', testId, role: 'button', name: testId }, ...over })
const healthy = (testId: string) => result({ id: `c-${testId}`, label: testId, locator: { strategy: 'testid', testId, role: 'button', name: testId } }, [attempt({ effect: true })])

// --- versioned reader / migration -----------------------------------------------
test('v1 report migrates in memory with defaults, warning and recomputed findings', () => {
  const before = JSON.stringify(V1)
  const r = parseReport(V1, { recomputeV1Findings: recomputeFindings })
  assert.equal(JSON.stringify(V1), before, 'input object is not mutated')
  assert.equal(r.schema, 'ghostaudit.report/2')
  assert.equal(r.run.migratedFrom, 'ghostaudit.report/1')
  assert.equal(r.run.scanMode, 'deep')
  assert.equal(r.run.isolation, 'full')
  assert.match(r.warnings[0], /migrated in memory/)
  const rules = r.findings.map(f => f.ruleId).sort()
  assert.ok(rules.includes('GA001') && rules.includes('GA002'), `v1 findings recomputed: ${rules}`)
  // request-level rules are skipped, not negative, on v1 evidence
  assert.ok(r.ruleTrace.filter(t => t.ruleId === 'GA003').every(t => t.outcome === 'skipped'))
})
test('reader rejects newer schemas with an upgrade hint, foreign JSON and unsafe screenshot paths', () => {
  assert.throws(() => parseReport({ ...V1, schema: 'ghostaudit.report/3' }), (e: Error) => e instanceof ReportFormatError && /upgrade GhostAudit/.test(e.message))
  assert.throws(() => parseReport({ hello: 1 }), /not a GhostAudit report/)
  assert.throws(() => parseReport({ ...V1, run: { ...V1.run, runId: '../../etc' } }), /runId/)
  const bad = structuredClone(V1)
  bad.results[0].attempts[0].shots = { before: '../../secret.png', after: 'shots/ok_1.png' }
  const r = parseReport(bad)
  assert.equal(r.results[0].attempts[0].shots.before, null)
  assert.equal(r.results[0].attempts[0].shots.after, 'shots/ok_1.png')
  assert.match(r.warnings.join(' '), /unsafe screenshot/)
})
test('v2 report round-trips through the reader', () => {
  const r = withFindings(report([inert('a')]))
  const back = parseReport(JSON.parse(JSON.stringify(r)))
  assert.deepEqual(back.findings, r.findings)
})

// --- baselines and comparison -----------------------------------------------------
test('compare: new, persistent, resolved, regressed and unverified', () => {
  const r1 = withFindings(report([inert('a'), inert('b'), inert('c', { route: '/other' })], { routes: ['/t', '/other'] }))
  const base = createBaseline(r1)
  assert.equal(base.findings.length, 3)
  // run 2: a persists, b repaired (tested, healthy), c's route out of scope, d new
  const r2 = withFindings(report([inert('a'), healthy('b'), inert('d')]))
  const c = compare(base, r2)
  const st = Object.fromEntries(c.entries.map(e => [e.controlLabel, e.state]))
  assert.deepEqual(st, { a: 'persistent', b: 'resolved', c: 'unverified', d: 'new' })
  assert.match(c.entries.find(e => e.controlLabel === 'c')!.note, /scope/)
  // replace baseline with run 2: b goes into resolved history, so it returning is "regressed"
  const base2 = createBaseline(r2, base)
  assert.ok(base2.history.resolved.length >= 1)
  const r3 = withFindings(report([inert('a'), inert('b'), inert('d')]))
  assert.equal(compare(base2, r3).entries.find(e => e.controlLabel === 'b')!.state, 'regressed')
})
test('compare: excluded/untested control stays unverified, not resolved', () => {
  const base = createBaseline(withFindings(report([inert('a'), inert('b')])))
  const r2 = withFindings(report([inert('a')]))
  assert.equal(compare(base, r2).entries.find(e => e.controlLabel === 'b')!.state, 'unverified')
})
test('compare: incompatible fingerprint version, other project and malformed baseline are infrastructure errors', () => {
  const base = createBaseline(withFindings(report([inert('a')])))
  const r = withFindings(report([inert('a')]))
  assert.throws(() => compare({ ...base, fingerprintVersion: 'fp0' }, r), /fingerprints fp0/)
  assert.throws(() => compare({ ...base, projectId: 'other' }, r), /project/)
  assert.throws(() => parseBaseline({ schema: 'nope' }), /unsupported baseline schema/)
  assert.throws(() => createBaseline({ ...r, run: { ...r.run, status: 'partial', partialReason: 'x' } }), /partial/)
})
test('compare: rule version changes are reported as warnings', () => {
  const base = createBaseline(withFindings(report([inert('a')])))
  const r = withFindings(report([inert('a')], { ruleVersions: { GA001: 2 } }))
  assert.match(compare(base, r).warnings.join(' '), /GA001 changed from v1 to v2/)
})

// --- policy gate ----------------------------------------------------------------------
test('policy: a new defect breaks the gate, a repaired one passes, infra failure wins over policy', () => {
  const base = createBaseline(withFindings(report([inert('a')])))
  const p = { failOn: 'new-findings' as const, minSeverity: 'info' as const, minConfidence: 'low' as const }
  const broken = withFindings(report([inert('a'), inert('new')]))
  assert.equal(evaluatePolicy(broken, p, compare(base, broken)).exitCode, 1)
  const repaired = withFindings(report([healthy('a')]))
  assert.equal(evaluatePolicy(repaired, p, compare(base, repaired)).exitCode, 0)
  const partial = { ...broken, run: { ...broken.run, status: 'partial' as const, partialReason: 'reset failed' } }
  assert.equal(evaluatePolicy(partial, p, compare(base, broken)).exitCode, 2)
  assert.equal(evaluatePolicy(broken, p, null).exitCode, 2, 'new-findings without a baseline is an input error')
})
test('policy: thresholds and allowance', () => {
  const r = withFindings(report([inert('a')])) // GA001 is medium severity, high confidence
  assert.equal(evaluatePolicy(r, { failOn: 'findings', minSeverity: 'high', minConfidence: 'low' }).exitCode, 0)
  assert.equal(evaluatePolicy(r, { failOn: 'findings', minSeverity: 'medium', minConfidence: 'high' }).exitCode, 1)
  assert.equal(evaluatePolicy(r, { failOn: 'findings', minSeverity: 'info', minConfidence: 'low', maxFindings: 1 }).exitCode, 0)
  assert.equal(evaluatePolicy(r, { failOn: 'none', minSeverity: 'info', minConfidence: 'low' }).exitCode, 0)
})

// --- exporters ------------------------------------------------------------------------
test('SARIF 2.1.0 output validates against the official schema', () => {
  const schema = JSON.parse(readFileSync(new URL('./fixtures/sarif-2.1.0.schema.json', import.meta.url), 'utf8'))
  const Ajv = (AjvModule as unknown as { default: typeof AjvModule }).default ?? AjvModule
  const ajv = new (Ajv as unknown as new (o: object) => { compile(s: object): ((d: unknown) => boolean) & { errors?: unknown[] | null } })({ strict: false, allErrors: true, validateFormats: false })
  const validate = ajv.compile(schema)
  const r = withFindings(report([inert('a'), result({ id: 'c-e', verdict: 'ERROR_OBSERVED', source: { method: 'none', status: 'UNRESOLVED', candidates: 0, note: 'x' } }, [attempt({ requests: [req({ status: 500, outcome: 'http-error' })] })])]))
  r.findings[0].suppressed = { reason: 'known', owner: 'qa', expires: '2099-01-01' }
  const sarif = renderSarif(r) as { runs: { results: { locations: unknown[]; partialFingerprints: Record<string, string> }[] }[] }
  assert.ok(validate(sarif), JSON.stringify(validate.errors?.slice(0, 3)))
  assert.equal(sarif.runs[0].results.length, 2)
  assert.match(sarif.runs[0].results[0].partialFingerprints.ghostauditFingerprint, /^fp1:/)
})
test('markdown summary escapes table cells and reports comparison counts', () => {
  const r = withFindings(report([inert('a', { label: 'x | <b>y</b>' })]))
  const md = renderMarkdown(r, compare(createBaseline(withFindings(report([]))), r))
  assert.match(md, /\| New \| Regressed/)
  assert.ok(!md.includes('<b>'))
  assert.match(md, /x \\\| &lt;b&gt;y/)
})
