import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { InfraError, parseConfig, resolveRoute, validateOrigin } from '../src/config.ts'
import { FixtureJsonAdapter, diffJson, validateStoreDir } from '../src/scanner/adapters/fixtureJson.ts'
import { policyReason } from '../src/scanner/run.ts'
import { exitCodeFor } from '../src/cli/args.ts'
import { esc, renderReport, summarySentence } from '../src/report/render.ts'
import { REPORT_SCHEMA, emptyCounts, type ReportModel } from '../src/model.ts'

const good = {
  origin: 'http://127.0.0.1:3417',
  routes: ['/tasks'],
  sourceRoot: './demo',
  readySelector: '[data-audit-ready=true]',
  mode: 'disposable-fixture',
  adapter: 'fixture-json',
  fixtureJson: { seedFile: './seed.json' },
}

test('origin must be exact loopback http with a port', () => {
  assert.equal(validateOrigin('http://127.0.0.1:3417'), 'http://127.0.0.1:3417')
  assert.equal(validateOrigin('http://localhost:4000/'), 'http://localhost:4000')
  for (const bad of ['https://127.0.0.1:3417', 'http://example.com:80', 'http://10.0.0.5:3417', 'http://127.0.0.1', 'http://127.0.0.1:3417/app', 'http://u:p@127.0.0.1:1']) {
    assert.throws(() => validateOrigin(bad), InfraError, bad)
  }
})

test('routes are validated after URL resolution', () => {
  assert.equal(resolveRoute('http://127.0.0.1:1', '/tasks/../help'), '/help')
  for (const bad of ['//evil.example/x', 'http://evil.example/', 'tasks', '/x?y=1']) assert.throws(() => resolveRoute('http://127.0.0.1:1', bad), InfraError, bad)
})

test('config requires explicit fixture mode and refuses reset commands', () => {
  assert.equal(parseConfig(good, process.cwd()).windowMs, 1800)
  assert.throws(() => parseConfig({ ...good, mode: 'live' }, '.'), /disposable-fixture/)
  assert.throws(() => parseConfig({ ...good, resetCommand: 'rm -rf /' }, '.'), /not supported/)
  assert.throws(() => parseConfig({ ...good, databaseUrl: 'postgres://remote' }, '.'), /not supported/)
  assert.throws(() => parseConfig({ ...good, origin: 'http://example.com:3417' }, '.'), InfraError)
  assert.throws(() => parseConfig({ ...good, windowMs: 10 }, '.'), /windowMs/)
})

test('store directory must be a ghostaudit- directory directly inside the OS temp dir', () => {
  const ok = mkdtempSync(path.join(os.tmpdir(), 'ghostaudit-t-'))
  const wrongPrefix = mkdtempSync(path.join(os.tmpdir(), 'other-'))
  const nested = path.join(ok, 'ghostaudit-nested')
  mkdirSync(nested)
  try {
    assert.ok(validateStoreDir(ok))
    assert.throws(() => validateStoreDir(wrongPrefix), /must start/)
    assert.throws(() => validateStoreDir(nested), /directly inside/)
    assert.throws(() => validateStoreDir(process.cwd()), InfraError)
    assert.throws(() => validateStoreDir(undefined), /not set/)
  } finally {
    rmSync(ok, { recursive: true, force: true })
    rmSync(wrongPrefix, { recursive: true, force: true })
  }
})

test('adapter resets atomically, verifies the digest and refuses a foreign store', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ghostaudit-t-'))
  const seedDir = mkdtempSync(path.join(os.tmpdir(), 'ga-seed-'))
  const seed = path.join(seedDir, 'seed.json')
  writeFileSync(seed, JSON.stringify({ fixture: 'f1', items: [{ id: 'a', v: 1, updatedAt: 'x' }] }))
  writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ fixture: 'f1', items: [{ id: 'a', v: 9 }] }))
  const opts = { seedFile: seed, storeDirEnv: 'X_STORE', identityKey: 'fixture', volatileKeys: ['updatedAt'] }
  try {
    const a = new FixtureJsonAdapter(opts, { X_STORE: dir })
    const r = a.reset()
    assert.equal(r.verified, true)
    assert.equal(r.observedDigest, a.seedDigest)
    writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ fixture: 'someone-else' }))
    assert.throws(() => a.reset(), /identity/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    rmSync(seedDir, { recursive: true, force: true })
  }
})

test('diffJson keys arrays by id, ignores volatile keys and never dumps free text', () => {
  const v = new Set(['updatedAt'])
  const d = diffJson(
    { tasks: [{ id: 'T-1', status: 'todo', note: 'secret text here', updatedAt: '1' }], n: 1 },
    { tasks: [{ id: 'T-1', status: 'done', note: 'other secret text', updatedAt: '2' }, { id: 'T-2' }], n: 1 },
    v,
  )
  const paths = d.map(x => `${x.path}:${x.change}`)
  assert.ok(paths.includes('tasks[T-1].status:changed'))
  assert.ok(paths.includes('tasks[T-2]:added'))
  assert.ok(!paths.some(p => p.includes('updatedAt')))
  const note = d.find(x => x.path === 'tasks[T-1].note')!
  assert.equal(note.to, '‹text›')
})

test('safety policy skips destructive, logout, purchase, send, upload and unapproved submit', () => {
  const raw = (name: string, extra: Partial<Parameters<typeof policyReason>[0]> = {}) => ({ tag: 'button', role: 'button' as const, name, testId: null, disabled: false, excluded: false, href: null, hrefOrigin: null, type: 'button', inForm: false, hasDownloadAttr: false, ...extra })
  assert.equal(policyReason(raw('Delete task'), [])?.reason, 'policy-destructive')
  assert.equal(policyReason(raw('Sign out'), [])?.reason, 'policy-logout')
  assert.equal(policyReason(raw('Buy now'), [])?.reason, 'policy-purchase')
  assert.equal(policyReason(raw('Send invoice'), [])?.reason, 'policy-send')
  assert.equal(policyReason(raw('Upload file'), [])?.reason, 'policy-upload')
  assert.equal(policyReason(raw('Go', { type: null, inForm: true }), [])?.reason, 'policy-submit')
  assert.equal(policyReason(raw('Go', { type: 'submit', testId: 'ok' }), ['ok']), null)
  assert.equal(policyReason(raw('Export CSV'), []), null)
})

test('exit codes: 0 success, 1 policy, 2 infrastructure', () => {
  assert.equal(exitCodeFor('complete', 3, undefined), 0)
  assert.equal(exitCodeFor('complete', 3, 'findings'), 1)
  assert.equal(exitCodeFor('complete', 0, 'findings'), 0)
  assert.equal(exitCodeFor('partial', 0, 'findings'), 2)
})

function report(over: Partial<ReportModel> = {}): ReportModel {
  return {
    schema: REPORT_SCHEMA,
    run: {
      runId: 'r1', project: '<script>x</script>', startedAt: '2026-01-01T00:00:00.000Z', durationMs: 1000, status: 'complete', partialReason: null,
      mode: 'disposable-fixture', adapter: 'fixture-json', origin: 'http://127.0.0.1:1', routes: ['/t'], analyzerVersion: '0', order: 'discovery',
      timing: { windowMs: 1800, baselineMs: 500, actionTimeoutMs: 3000, attemptCapMs: 20000, repeatSilent: 1 },
      sensors: { network: true, console: true, pageErrors: true, dialogs: true, downloads: true, popups: true, dom: true, storage: true, screenshots: true },
      handshake: { ok: true, fixture: 'f', detail: 'ok' },
      scanMode: 'deep', isolation: 'full', projectId: 'p', scannerVersion: '0', ruleVersions: {}, fingerprintVersion: 'fp1', git: null,
      adapterCapabilities: null, explore: null, expectations: 0, configScope: { routes: ['/t'], exclude: [], maxControls: 30 },
    },
    coverage: { discovered: 0, eligible: 0, tested: 0, attempts: 0, skipped: 0, inconclusive: 0, sourceControls: 0, sourceControlsNotSeen: 0 },
    counts: emptyCounts(),
    exclusions: [{ route: '/t', role: 'button', label: '<img src=x onerror=alert(1)>', reason: 'disabled', detail: 'd' }],
    results: [],
    findings: [],
    ruleTrace: [],
    advisories: [],
    warnings: [],
    notes: [],
    ...over,
  }
}

test('renderer escapes app strings and handles zero-tested and partial runs', () => {
  assert.equal(esc(`<a href="x">'&`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;')
  const html = renderReport(report({ run: { ...report().run, status: 'partial', partialReason: 'handshake failed' } }))
  assert.ok(!html.includes('<img src=x'))
  assert.ok(!html.includes('<script>x</script>'))
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.ok(html.includes('No controls tested'))
  assert.ok(html.includes('Partial run'))
  assert.equal(summarySentence(report()), 'No controls tested.')
  const clean = report({ coverage: { ...report().coverage, tested: 4 }, counts: { ...emptyCounts(), EFFECT_OBSERVED: 4 } })
  assert.match(summarySentence(clean), /No flagged interactions in this run/)
})
