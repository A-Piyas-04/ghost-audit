import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { test } from 'node:test'
import { OfflineMockProvider, describeFindings } from '../src/automation/ai.ts'
import { notify, parseNotifyConfig } from '../src/automation/notify.ts'
import { PR_MARKER, renderPrComment } from '../src/automation/prComment.ts'
import { explainRepair } from '../src/automation/repair.ts'
import { compare, createBaseline } from '../src/compare.ts'
import type { ReportModel } from '../src/model.ts'
import { DEFAULT_FAILURE_PATTERNS, DEFAULT_SUCCESS_PATTERNS, evaluateFindings } from '../src/rules/evaluate.ts'
import { attempt, report, req, result } from './helpers.ts'

const settings = { loadingDeadlineMs: 1000, windowMs: 1800, successPatterns: DEFAULT_SUCCESS_PATTERNS, failurePatterns: DEFAULT_FAILURE_PATTERNS }
function sample(): ReportModel {
  const r = report([
    result({ id: 'c-a', label: 'Export @team', verdict: 'LIKELY_INERT', kind: 'NO_HANDLER', kindReason: 'no onClick', locator: { strategy: 'testid', testId: 'a', role: 'button', name: 'Export' } }),
    result({ id: 'c-b', label: 'Save', verdict: 'ERROR_OBSERVED' }, [attempt({ requests: [req({ method: 'PUT', path: '/api/prefs', status: 500, outcome: 'http-error' })] })]),
  ])
  r.findings = evaluateFindings(r.results, { projectId: 'p', expectations: [], scanMode: 'deep', isolation: 'full', settings }).findings
  return r
}

test('repair explanations are deterministic and cite recorded evidence', () => {
  const r = sample()
  const a = explainRepair(r.findings[1])
  assert.deepEqual(a, explainRepair(r.findings[1]))
  assert.match(a.join(' '), /PUT \/api\/prefs → 500/)
  assert.match(a[a.length - 1], /Re-run the scan/)
})

test('offline AI mock never mutates findings and only adds labelled wording', async () => {
  const r = sample()
  const before = JSON.stringify(r.findings)
  const out = await describeFindings(new OfflineMockProvider(), r.findings)
  assert.equal(JSON.stringify(r.findings), before)
  assert.equal(out.length, 2)
  assert.equal(out[0].findingFingerprint, r.findings[0].fingerprint)
  assert.match(out[0].disclaimer, /does not influence verdicts/)
})

test('PR comment is a dry-run body with a marker, comparison table and escaped mentions', () => {
  const r = sample()
  const body = renderPrComment(r, compare(createBaseline(report([])), r))
  assert.ok(body.startsWith(PR_MARKER))
  assert.match(body, /\| New \| Regressed/)
  assert.match(body, /How to fix/)
  assert.ok(!/@team/.test(body.replace(/@\u200bteam/g, '')), 'mentions are neutralised')
})

test('notify config validation', () => {
  assert.deepEqual(parseNotifyConfig(undefined), {})
  assert.throws(() => parseNotifyConfig({ teams: {} }), /not supported/)
  assert.throws(() => parseNotifyConfig({ slack: { enabled: true, webhookEnv: 'lower' } }), /environment variable/)
  assert.equal(parseNotifyConfig({ slack: { enabled: true, webhookEnv: 'SLACK_URL' } }).slack?.onlyOnFailure, true)
})

test('notifications: disabled by default, dry run unless send, delivered to a local mock when enabled', async () => {
  const received: { path: string; body: unknown }[] = []
  const server = createServer((rq, rs) => {
    let s = ''
    rq.on('data', d => (s += d))
    rq.on('end', () => {
      received.push({ path: rq.url ?? '', body: JSON.parse(s) })
      rs.writeHead(204).end()
    })
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  try {
    const r = sample()
    const none = await notify({ config: {}, report: r, comparison: null, gateFailed: true, send: true })
    assert.deepEqual(none.map(x => x.status), ['disabled', 'disabled'])
    const cfg = parseNotifyConfig({ slack: { enabled: true, webhookEnv: 'GA_SLACK' }, discord: { enabled: true, webhookEnv: 'GA_DISCORD', onlyOnFailure: false } })
    const env = { GA_SLACK: `${base}/slack`, GA_DISCORD: `${base}/discord` }
    const dry = await notify({ config: cfg, report: r, comparison: null, gateFailed: true, send: false, env })
    assert.deepEqual(dry.map(x => x.status), ['dry-run', 'dry-run'])
    assert.equal(received.length, 0)
    const passed = await notify({ config: cfg, report: r, comparison: null, gateFailed: false, send: true, env })
    assert.deepEqual(passed.map(x => x.status), ['skipped', 'sent'])
    const sent = await notify({ config: cfg, report: r, comparison: null, gateFailed: true, send: true, env })
    assert.deepEqual(sent.map(x => x.status), ['sent', 'sent'])
    assert.deepEqual(received.map(x => x.path), ['/discord', '/slack', '/discord'])
    const slack = received.find(x => x.path === '/slack')!.body as { text: string }
    assert.match(slack.text, /2 finding\(s\)/)
    assert.ok(!JSON.stringify(received).includes('shots/'), 'no screenshots or evidence payloads')
    const missing = await notify({ config: cfg, report: r, comparison: null, gateFailed: true, send: true, env: {} })
    assert.equal(missing[0].status, 'failed')
  } finally {
    server.close()
  }
})
