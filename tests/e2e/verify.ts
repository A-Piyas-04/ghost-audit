// npm run verify: real end-to-end regression suite. Runs the CLIs as
// subprocesses against production builds of the fixture, parses the actual
// report JSON and asserts the fixture table. Expected outcomes live only here.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { chromium } from 'playwright'
import { createDisposableStore, prepareBuild, removeDisposableStore, REPO_ROOT, startFixtureServer } from '../../src/fixture/harness.ts'
import { runDemoAudit } from '../../src/fixture/demoAudit.ts'
import { runTaskpadAudit } from '../../src/fixture/taskpad.ts'
import type { ControlResult, ReportModel, Verdict } from '../../src/model.ts'
import { REPORT_SCHEMA } from '../../src/model.ts'

const OUT = path.join(REPO_ROOT, 'verify-artifacts')
const RUNS = path.join(OUT, 'runs')
const checks: { name: string; ok: boolean; detail: string; ms: number }[] = []

async function check(name: string, fn: () => Promise<void> | void) {
  const t0 = Date.now()
  try {
    await fn()
    checks.push({ name, ok: true, detail: '', ms: Date.now() - t0 })
    console.log(`  ✔ ${name} (${Date.now() - t0} ms)`)
  } catch (err) {
    const detail = (err as Error).message.split('\n').slice(0, 6).join(' | ')
    checks.push({ name, ok: false, detail, ms: Date.now() - t0 })
    console.log(`  ✘ ${name}: ${detail}`)
  }
}

interface Proc {
  code: number
  out: string
}
function run(cmd: string, args: string[], opts: { env?: NodeJS.ProcessEnv; onLine?: (l: string) => void } = {}): Promise<Proc> {
  return new Promise(resolve => {
    const child = spawn(cmd, args, { cwd: REPO_ROOT, env: { ...process.env, ...opts.env }, shell: process.platform === 'win32' && /npm(\.cmd)?$/.test(cmd), windowsHide: true })
    let out = ''
    let buf = ''
    const onData = (d: Buffer) => {
      out += d
      buf += d
      const lines = buf.split(/\r?\n/)
      buf = lines.pop() ?? ''
      for (const l of lines) opts.onLine?.(l)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    child.on('close', code => resolve({ code: code ?? -1, out }))
  })
}
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'
const tsx = (script: string, args: string[], opts?: Parameters<typeof run>[2]) => run(process.execPath, [path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), script, ...args], opts)

function reportPathFrom(out: string): string {
  const m = out.match(/report:\s+(.+index\.html)/)
  assert.ok(m, `no report path in output:\n${out.slice(-800)}`)
  return m[1].trim()
}
function loadReport(htmlPath: string): ReportModel {
  return JSON.parse(readFileSync(path.join(path.dirname(htmlPath), 'report.json'), 'utf8'))
}
function byTestId(r: ReportModel, id: string): ControlResult {
  const c = r.results.find(x => x.locator.testId === id)
  assert.ok(c, `no result for ${id}`)
  return c
}
function keep(htmlPath: string, name: string) {
  const dest = path.join(RUNS, name)
  rmSync(dest, { recursive: true, force: true })
  cpSync(path.dirname(htmlPath), dest, { recursive: true })
}

// Expected answers for the seeded fixture (verification only).
const BROKEN: Record<string, { verdict: Verdict; attempts?: number }> = {
  'toolbar-export': { verdict: 'LIKELY_INERT', attempts: 2 },
  'toolbar-sync': { verdict: 'POSSIBLE_RUNTIME_GAP', attempts: 2 },
  'prefs-save': { verdict: 'ERROR_OBSERVED' },
  'task-open': { verdict: 'EFFECT_OBSERVED' },
  'task-complete': { verdict: 'EFFECT_OBSERVED' },
  'toolbar-sample': { verdict: 'EFFECT_OBSERVED' },
  'nav-help': { verdict: 'EFFECT_OBSERVED' },
  'preview-refresh': { verdict: 'REVIEW', attempts: 2 },
}

function assertBrokenTable(r: ReportModel) {
  assert.equal(r.run.status, 'complete', r.run.partialReason ?? '')
  for (const [id, exp] of Object.entries(BROKEN)) {
    const c = byTestId(r, id)
    assert.equal(c.verdict, exp.verdict, `${id}: ${c.verdict} (${c.question})`)
    if (exp.attempts) assert.equal(c.attempts.length, exp.attempts, `${id} attempts`)
  }
  assert.ok(byTestId(r, 'prefs-save').question.includes('500'), 'Save preferences question names the 500 status')
  const done = byTestId(r, 'task-complete').attempts[0].fieldDeltas ?? []
  assert.ok(done.some(d => /^tasks\[.+\]\.status$/.test(d.path)), 'Mark complete has a status field delta')
  assert.ok(byTestId(r, 'toolbar-sync').chain.some(s => s.kind === 'guard'), 'Sync chain shows the guard')
  const invite = r.exclusions.find(e => e.testId === 'toolbar-invite')
  assert.equal(invite?.reason, 'disabled')
  assert.equal(r.results.length, new Set(r.results.map(x => x.id)).size, 'each control counted once')
  assert.equal(r.coverage.tested, r.results.length)
}

function assertSeedAndShots(r: ReportModel, htmlPath: string, seedDigests: Set<string>) {
  const dir = path.dirname(htmlPath)
  for (const c of r.results) {
    for (const a of c.attempts) {
      assert.ok(a.reset?.verified, `${c.label} attempt ${a.index} reset not verified`)
      assert.equal(a.reset!.observedDigest, a.reset!.seedDigest)
      seedDigests.add(a.reset!.seedDigest)
      for (const rel of [a.shots.before, a.shots.after]) {
        assert.ok(rel, `${c.label} attempt ${a.index} missing screenshot`)
        assert.ok(/^shots\/[0-9a-f]{10}-\d-(before|after)\.png$/.test(rel!), `screenshot name ${rel}`)
        assert.ok(existsSync(path.join(dir, rel!)), `missing file ${rel}`)
      }
    }
  }
}

async function portBusy(port: number): Promise<net.Server> {
  return new Promise((resolve, reject) => {
    const s = net.createServer(sock => sock.end('HTTP/1.1 200 OK\r\n\r\nnot a fixture'))
    s.once('error', reject)
    s.listen(port, '127.0.0.1', () => resolve(s))
  })
}

async function uiChecks(htmlPath: string) {
  const shotsDir = path.join(OUT, 'ui')
  mkdirSync(shotsDir, { recursive: true })
  const browser = await chromium.launch()
  try {
    const errors: string[] = []
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } })
    page.on('console', m => m.type() === 'error' && errors.push(m.text()))
    page.on('pageerror', e => errors.push(e.message))
    await page.goto(pathToFileURL(htmlPath).href)
    await check('ui: default selection is the runtime gap', async () => {
      const current = page.locator('.row[aria-current=true]')
      assert.equal(await current.count(), 1)
      assert.match((await current.innerText()).replace(/\s+/g, ' '), /Sync tasks/)
      assert.match(await page.locator('.detail:not([hidden]) .question').innerText(), /references fetch/)
    })
    await check('ui: filters, search, empty state and clear filters', async () => {
      await page.getByRole('button', { name: /^Review/ }).click()
      assert.equal(await page.locator('.rows li:not([hidden])').count(), 1)
      await page.getByRole('button', { name: /^All/ }).click()
      assert.equal(await page.locator('.rows li:not([hidden])').count(), 8)
      await page.fill('#q', 'PreferencesPanel')
      assert.equal(await page.locator('.rows li:not([hidden])').count(), 1)
      await page.fill('#q', 'zzz-no-match')
      assert.ok(await page.locator('#filtered-empty').isVisible())
      await page.getByRole('button', { name: 'Clear filters' }).click()
      assert.equal(await page.locator('.rows li:not([hidden])').count(), 8)
    })
    await check('ui: selecting a row updates detail and URL hash', async () => {
      await page.locator('.row', { hasText: 'Save preferences' }).click()
      assert.match(await page.locator('.detail:not([hidden]) .question').innerText(), /500/)
      assert.match(page.url(), /#c-[0-9a-f]{12}$/)
    })
    await check('ui: keyboard selection with visible focus', async () => {
      const first = page.locator('.rows li:not([hidden]) .row').first()
      await first.focus()
      await page.keyboard.press('ArrowDown')
      const focusedId = await page.evaluate(() => (document.activeElement as HTMLElement).dataset.id)
      const selected = await page.locator('.row[aria-current=true]').getAttribute('data-id')
      assert.equal(focusedId, selected)
      const outline = await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)
      assert.notEqual(outline, 'none')
    })
    await check('ui: attempt switch, enlarge screenshot and Escape', async () => {
      await page.locator('.row', { hasText: 'Sync tasks' }).click()
      const d = page.locator('.detail:not([hidden])')
      await d.getByRole('tab', { name: 'Attempt 1' }).click()
      assert.ok(await d.locator('.attempt[data-attempt="1"]').isVisible())
      assert.ok(!(await d.locator('.attempt[data-attempt="2"]').isVisible()))
      assert.match(page.url(), /\/1$/)
      await d.locator('.attempt[data-attempt="1"] .shot-btn').first().click()
      assert.ok(await page.locator('#lightbox').isVisible())
      const ok = await page.locator('#lightbox img').evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)
      assert.ok(ok, 'enlarged image loaded')
      await page.keyboard.press('Escape')
      assert.ok(!(await page.locator('#lightbox').isVisible()))
    })
    await check('ui: JSON link points at the real report.json', async () => {
      const href = await page.getByRole('link', { name: 'Download JSON' }).getAttribute('href')
      assert.equal(href, 'report.json')
      const j = JSON.parse(readFileSync(path.join(path.dirname(htmlPath), href!), 'utf8'))
      assert.equal(j.schema, REPORT_SCHEMA)
    })
    await page.locator('.row', { hasText: 'Sync tasks' }).click()
    await page.screenshot({ path: path.join(shotsDir, 'report-desktop-1440.png'), fullPage: true, animations: 'disabled' })
    await check('ui: desktop has no horizontal overflow and no console errors', async () => {
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true)
      assert.deepEqual(errors, [])
    })

    const m = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true })
    m.on('pageerror', e => errors.push(e.message))
    await m.goto(pathToFileURL(htmlPath).href)
    await m.screenshot({ path: path.join(shotsDir, 'report-mobile-390-list.png'), fullPage: true, animations: 'disabled' })
    await check('ui: mobile list → full-page detail → Back restores focus', async () => {
      assert.equal(await m.locator('.detail-pane').isVisible(), false)
      const row = m.locator('.row', { hasText: 'Save preferences' })
      await row.scrollIntoViewIfNeeded()
      const scrollBefore = await m.evaluate(() => window.scrollY)
      await row.click()
      assert.ok(await m.locator('.detail:not([hidden]) .question').isVisible())
      assert.equal(await m.locator('.list-pane').isVisible(), false)
      await m.screenshot({ path: path.join(shotsDir, 'report-mobile-390-detail.png'), fullPage: true, animations: 'disabled' })
      assert.equal(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), true, 'mobile detail overflow')
      await m.locator('.detail:not([hidden]) [data-back]').click()
      assert.ok(await m.locator('.list-pane').isVisible())
      const focused = await m.evaluate(() => (document.activeElement as HTMLElement)?.dataset?.id)
      assert.equal(focused, await row.getAttribute('data-id'))
      assert.ok(Math.abs((await m.evaluate(() => window.scrollY)) - scrollBefore) < 4, 'scroll restored')
    })
    await check('ui: mobile touch targets are at least 44px', async () => {
      const small = await m.evaluate(() =>
        Array.from(document.querySelectorAll('.filter, .row, .btn, .tab, .back, .search input'))
          .filter(el => (el as HTMLElement).offsetParent !== null)
          .filter(el => el.getBoundingClientRect().height < 44).length,
      )
      assert.equal(small, 0)
      assert.deepEqual(errors, [])
    })
  } finally {
    await browser.close()
  }
}

async function main() {
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(RUNS, { recursive: true })
  const seedDigests = new Set<string>()
  const t0 = Date.now()
  console.log('GhostAudit verify')

  // 1. Broken fixture, CLI subprocess, discovery order
  console.log('\n[1] npm run audit:demo (discovery order)')
  let brokenHtml = ''
  let broken: ReportModel | null = null
  await check('audit:demo exits 0 with seeded findings and matches the fixture table', async () => {
    const p = await run(npm, ['run', 'audit:demo'])
    assert.equal(p.code, 0, p.out.slice(-1500))
    assert.match(p.out, /\[scan\] .*attempt 1: .*reset verified/)
    brokenHtml = reportPathFrom(p.out)
    broken = loadReport(brokenHtml)
    assertBrokenTable(broken)
    keep(brokenHtml, 'broken')
  })
  await check('broken run: every attempt started from the verified seed; all screenshots exist', () => {
    assert.ok(broken)
    assertSeedAndShots(broken!, brokenHtml, seedDigests)
  })

  // 2. Reversed discovery order
  console.log('\n[2] npm run audit:demo -- --reverse-order')
  let reversed: ReportModel | null = null
  await check('reversed probe order yields the same classifications', async () => {
    const p = await run(npm, ['run', 'audit:demo', '--', '--reverse-order'])
    assert.equal(p.code, 0, p.out.slice(-1500))
    const html = reportPathFrom(p.out)
    reversed = loadReport(html)
    assert.equal(reversed.run.order, 'reverse')
    assertBrokenTable(reversed)
    assertSeedAndShots(reversed, html, seedDigests)
    const first = p.out.match(/\[scan\] 1\/\d+ \S+ \w+ “([^”]+)”/)
    assert.equal(first?.[1], 'Save preferences', 'reverse order probes the last control first')
    for (const c of broken!.results) assert.equal(reversed.results.find(x => x.id === c.id)?.verdict, c.verdict, `stable id ${c.id}`)
  })

  // 3. Policy mode on the broken fixture
  console.log('\n[3] npm run audit:demo -- --fail-on findings')
  await check('policy mode returns 1 for the broken fixture', async () => {
    const p = await run(npm, ['run', 'audit:demo', '--', '--fail-on', 'findings'])
    assert.equal(p.code, 1, p.out.slice(-800))
  })

  // 4. Repaired fixture
  console.log('\n[4] npm run audit:fixed')
  let fixed: ReportModel | null = null
  await check('audit:fixed: the three findings disappear because their evidence changed; review stays', async () => {
    const p = await run(npm, ['run', 'audit:fixed'])
    assert.equal(p.code, 0, p.out.slice(-1500))
    const html = reportPathFrom(p.out)
    fixed = loadReport(html)
    keep(html, 'fixed')
    assert.equal(fixed.run.status, 'complete')
    assertSeedAndShots(fixed, html, seedDigests)
    for (const id of ['toolbar-export', 'toolbar-sync', 'prefs-save']) assert.equal(byTestId(fixed, id).verdict, 'EFFECT_OBSERVED', id)
    const ev = (id: string) => byTestId(fixed!, id).attempts.flatMap(a => a.timeline.filter(e => e.phase === 'window').map(e => `${e.type} ${e.detail}`)).join(' | ')
    assert.match(ev('toolbar-export'), /download/)
    assert.match(ev('toolbar-sync'), /POST \/api\/sync → 200/)
    assert.match(ev('prefs-save'), /POST \/api\/preferences → 200/)
    assert.equal(byTestId(fixed, 'preview-refresh').verdict, 'REVIEW')
    const headline = fixed.counts.LIKELY_INERT + fixed.counts.POSSIBLE_RUNTIME_GAP + fixed.counts.ERROR_OBSERVED
    assert.equal(headline, 0)
    for (const c of broken!.results) assert.ok(fixed.results.find(x => x.id === c.id), `stable id ${c.id} present in fixed run`)
  })
  if (broken && fixed) {
    const b = broken as ReportModel
    const f = fixed as ReportModel
    const comparison = b.results.map(c => {
      const after = f.results.find(x => x.id === c.id)
      return { id: c.id, label: c.label, testId: c.locator.testId, before: c.verdict, after: after?.verdict ?? null }
    })
    writeFileSync(path.join(OUT, 'comparison.json'), JSON.stringify({ broken: b.run.runId, fixed: f.run.runId, comparison }, null, 2))
  }

  // 5. Renamed Export in a temporary fixture copy
  console.log('\n[5] renamed Export control in a temporary fixture')
  await check('renaming Export and changing its test ID keeps LIKELY_INERT', async () => {
    const res = await runDemoAudit({
      variant: 'renamed',
      repair: false,
      port: 3421,
      outDir: path.join(OUT, 'tmp-runs'),
      log: () => {},
      transform: (rel, content) => (rel === 'components/Toolbar.tsx' ? content.replace('data-testid="toolbar-export"', 'data-testid="table-download"').replace('Export CSV', 'Download table') : content),
    })
    const c = byTestId(res.report, 'table-download')
    assert.equal(c.label, 'Download table')
    assert.equal(c.verdict, 'LIKELY_INERT')
    assert.equal(c.kind, 'NO_HANDLER')
    assert.equal(c.source.method, 'testid')
  })

  // 6. Sensor bench
  console.log('\n[6] sensor bench (/lab)')
  await check('lab: delayed change, console-only, HTTP-only, toggle, late effect, exception, escaping, external link', async () => {
    const res = await runDemoAudit({ variant: 'broken', port: 3422, routes: ['/lab'], outDir: path.join(OUT, 'tmp-runs'), log: () => {} })
    const r = res.report
    keep(res.htmlPath, 'lab')
    assert.equal(r.run.status, 'complete', r.run.partialReason ?? '')
    assert.equal(byTestId(r, 'lab-delayed').verdict, 'EFFECT_OBSERVED')
    const consoleOnly = byTestId(r, 'lab-console')
    assert.equal(consoleOnly.kind, 'EMPTY')
    assert.equal(consoleOnly.verdict, 'LIKELY_INERT')
    const ping = byTestId(r, 'lab-ping')
    assert.equal(ping.verdict, 'REVIEW', 'a success response alone never implies business success')
    assert.equal(ping.attempts[0].effect, null)
    assert.equal(byTestId(r, 'lab-toggle').verdict, 'EFFECT_OBSERVED')
    const late = byTestId(r, 'lab-late')
    assert.notEqual(late.verdict, 'EFFECT_OBSERVED', 'effects later than the window are a documented blind spot')
    assert.equal(byTestId(r, 'lab-throw').verdict, 'ERROR_OBSERVED')
    const markup = byTestId(r, 'lab-markup')
    assert.equal(markup.verdict, 'LIKELY_INERT')
    const html = readFileSync(res.htmlPath, 'utf8')
    assert.ok(!html.includes('<img src=x onerror'), 'label markup is escaped')
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
    assert.equal(r.exclusions.find(e => e.testId === 'lab-external')?.reason, 'external-link')
  })

  // 7. Infrastructure failures (standalone scan CLI against a fixture we start)
  console.log('\n[7] infrastructure failures')
  const build = prepareBuild({ variant: 'broken', log: () => {} })
  const storeDir = createDisposableStore()
  const server = await startFixtureServer({ build, port: 3418, storeDir })
  const cfgDir = path.join(OUT, 'configs')
  mkdirSync(cfgDir, { recursive: true })
  const base = JSON.parse(readFileSync(path.join(REPO_ROOT, 'ghost.config.json'), 'utf8'))
  const writeCfg = (name: string, over: Record<string, unknown>) => {
    const f = path.join(cfgDir, name)
    writeFileSync(f, JSON.stringify({ ...base, origin: server.origin, sourceRoot: build.dir, fixtureJson: { ...base.fixtureJson, seedFile: path.join(REPO_ROOT, 'demo', 'fixture', 'seed.json') }, outDir: path.join(OUT, 'tmp-runs'), ...over }, null, 2))
    return f
  }
  const goodCfg = writeCfg('good.json', {})
  const goodEnv = { GHOST_AUDIT_NONCE: server.nonce, GHOST_FIXTURE_DIR: storeDir }
  try {
    await check('external origin in config is rejected with exit 2', async () => {
      const p = await tsx('src/cli/scan.ts', ['--config', writeCfg('external.json', { origin: 'http://example.com:3418' })], { env: goodEnv })
      assert.equal(p.code, 2, p.out)
      assert.match(p.out, /loopback/)
    })
    await check('failed handshake (wrong nonce) exits 2 with a partial report', async () => {
      const p = await tsx('src/cli/scan.ts', ['--config', goodCfg], { env: { ...goodEnv, GHOST_AUDIT_NONCE: 'wrong-nonce-wrong-nonce' } })
      assert.equal(p.code, 2, p.out)
      const r = loadReport(reportPathFrom(p.out))
      assert.equal(r.run.status, 'partial')
      assert.match(r.run.partialReason ?? '', /nonce/)
      assert.equal(r.coverage.tested, 0)
      assert.match(readFileSync(reportPathFrom(p.out), 'utf8'), /No controls tested/)
    })
    await check('invalid store path exits 2', async () => {
      const p = await tsx('src/cli/scan.ts', ['--config', goodCfg], { env: { ...goodEnv, GHOST_FIXTURE_DIR: REPO_ROOT } })
      assert.equal(p.code, 2, p.out)
      assert.match(p.out, /temp directory|must start/)
    })
    await check('standalone scan with --fail-on findings returns 1', async () => {
      const p = await tsx('src/cli/scan.ts', ['--config', goodCfg, '--fail-on', 'findings'], { env: goodEnv })
      assert.equal(p.code, 1, p.out.slice(-800))
      const r = loadReport(reportPathFrom(p.out))
      assert.equal(r.run.status, 'complete')
      assert.ok(r.counts.POSSIBLE_RUNTIME_GAP + r.counts.ERROR_OBSERVED + r.counts.LIKELY_INERT > 0)
    })
    await check('reset failure mid-run stops with exit 2 and reports partial coverage', async () => {
      let sabotaged = false
      const p = await tsx('src/cli/scan.ts', ['--config', goodCfg], {
        env: goodEnv,
        onLine: l => {
          if (!sabotaged && /attempt 1:/.test(l)) {
            sabotaged = true
            // wait until the next attempt's reset is done, so the following reset meets a foreign store
            setTimeout(() => writeFileSync(path.join(storeDir, 'db.json'), JSON.stringify({ fixture: 'not-the-seeded-fixture' })), 1200)
          }
        },
      })
      assert.equal(p.code, 2, p.out.slice(-800))
      const r = loadReport(reportPathFrom(p.out))
      assert.equal(r.run.status, 'partial')
      assert.match(r.run.partialReason ?? '', /reset/)
      assert.ok(r.coverage.tested >= 1 && r.coverage.tested < r.coverage.eligible, `partial coverage ${r.coverage.tested}/${r.coverage.eligible}`)
      assert.match(readFileSync(reportPathFrom(p.out), 'utf8'), /Partial run/)
    })
  } finally {
    await server.stop()
    removeDisposableStore(storeDir)
  }
  await check('occupied port: audit:demo exits 2 and leaves the other process running', async () => {
    const blocker = await portBusy(3499)
    try {
      const p = await run(npm, ['run', 'audit:demo', '--', '--port', '3499'])
      assert.equal(p.code, 2, p.out.slice(-800))
      assert.match(p.out, /already in use/)
      assert.ok(blocker.listening, 'unrelated listener still running')
    } finally {
      blocker.close()
    }
  })

  // 9. v2 findings, CLI commands and regression gates (real reports from steps 1 and 4)
  console.log('\n[9] findings, ghostaudit CLI and regression comparison')
  const bin = (args: string[], opts?: Parameters<typeof run>[2]) => tsx('src/cli/bin.ts', args, opts)
  const tmp = path.join(OUT, 'tmp-runs', 'cli')
  mkdirSync(tmp, { recursive: true })
  const brokenDir = path.join(RUNS, 'broken')
  const fixedDir = path.join(RUNS, 'fixed')
  await check('broken demo: findings GA001, GA002 and GA004 are separate from verdicts; repaired demo has none', () => {
    assert.ok(broken && fixed)
    const rules = Object.fromEntries(broken!.findings.map(f => [f.controlLabel, f.ruleId]))
    assert.equal(rules['Export CSV'], 'GA001')
    assert.equal(rules['Sync tasks'], 'GA002')
    assert.equal(rules['Save preferences'], 'GA004')
    for (const f of broken!.findings) assert.match(f.fingerprint, /^fp1:[0-9a-f]{20}$/)
    assert.equal(fixed!.findings.length, 0)
    assert.ok(broken!.ruleTrace.length >= broken!.results.length * 10)
  })
  await check('ghostaudit --version, help, and scan --mode static without a browser or config', async () => {
    const v = await bin(['--version'])
    assert.equal(v.code, 0)
    assert.match(v.out.trim(), /^\d+\.\d+\.\d+$/)
    const s = await bin(['scan', '--mode', 'static', '--source-root', 'demo', '--out', path.join(tmp, 'static'), '--json'])
    assert.equal(s.code, 0, s.out.slice(-600))
    const j = JSON.parse(s.out.trim().split(/\r?\n/).filter(l => l.startsWith('{')).pop()!)
    assert.equal(j.scanMode, 'static')
    assert.ok(j.advisories > 0, 'static advisories found')
    const rep = JSON.parse(readFileSync(j.json, 'utf8'))
    assert.equal(rep.results.length, 0)
    assert.equal(rep.run.handshake.detail, 'not applicable (static mode)')
  })
  const baselineFile = path.join(tmp, 'baseline.json')
  await check('baseline create, never replaced silently, then a repaired defect resolves', async () => {
    const c = await bin(['baseline', 'create', '--from', brokenDir, '--out', baselineFile])
    assert.equal(c.code, 0, c.out)
    const again = await bin(['baseline', 'create', '--from', brokenDir, '--out', baselineFile])
    assert.equal(again.code, 2)
    assert.match(again.out, /never replaced silently/)
    const cmp = await bin(['compare', baselineFile, fixedDir, '--format', 'json', '--fail-on', 'new-findings'])
    assert.equal(cmp.code, 0, cmp.out.slice(-600))
    const j = JSON.parse(cmp.out.slice(cmp.out.indexOf('{')))
    assert.equal(j.counts.resolved, 3, JSON.stringify(j.counts))
    assert.equal(j.counts.new, 0)
  })
  await check('a new defect breaks the gate: baseline from the repaired run, compare the broken run', async () => {
    const fixedBase = path.join(tmp, 'baseline-fixed.json')
    assert.equal((await bin(['baseline', 'create', '--from', fixedDir, '--out', fixedBase])).code, 0)
    const cmp = await bin(['compare', fixedBase, brokenDir, '--fail-on', 'new-findings'])
    assert.equal(cmp.code, 1, cmp.out.slice(-600))
    assert.match(cmp.out, /\| 3 \| 0 \| 0 \| 0 \| 0 \|/)
  })
  await check('missing baseline and malformed baseline exit 2 before any scan starts', async () => {
    const m = await bin(['scan', '--mode', 'static', '--source-root', 'demo', '--compare', path.join(tmp, 'missing.json')])
    assert.equal(m.code, 2)
    assert.match(m.out, /baseline not found/)
    writeFileSync(path.join(tmp, 'bad.json'), '{"schema":"nope"}')
    const b = await bin(['scan', '--mode', 'static', '--source-root', 'demo', '--compare', path.join(tmp, 'bad.json')])
    assert.equal(b.code, 2)
    assert.match(b.out, /unsupported baseline schema/)
  })
  await check('report exports html/md/sarif elsewhere and never rewrites report.json; v1 reports migrate in memory', async () => {
    const before = readFileSync(path.join(brokenDir, 'report.json'), 'utf8')
    const r = await bin(['report', '--from', brokenDir, '--format', 'html,md,sarif', '--out', path.join(tmp, 'export')])
    assert.equal(r.code, 0, r.out)
    for (const f of ['index.html', 'summary.md', 'report.sarif']) assert.ok(existsSync(path.join(tmp, 'export', f)), f)
    assert.equal(readFileSync(path.join(brokenDir, 'report.json'), 'utf8'), before)
    const sarif = JSON.parse(readFileSync(path.join(tmp, 'export', 'report.sarif'), 'utf8'))
    assert.equal(sarif.version, '2.1.0')
    assert.equal(sarif.runs[0].results.length, 3)
    const v1 = await bin(['report', '--from', path.join(REPO_ROOT, 'tests', 'fixtures', 'report-v1.json'), '--format', 'md', '--out', path.join(tmp, 'v1')])
    assert.equal(v1.code, 0, v1.out)
    assert.match(v1.out, /migrated in memory/)
    const inPlace = await bin(['report', '--from', brokenDir, '--out', brokenDir])
    assert.equal(inPlace.code, 2)
  })
  await check('doctor reports node, chromium and config; exit 0 without failures', async () => {
    const d = await bin(['doctor', '--config', 'ghost.config.json', '--json'])
    assert.equal(d.code, 0, d.out)
    const j = JSON.parse(d.out.slice(d.out.indexOf('{')))
    assert.ok(j.checks.find((c: { name: string; ok: boolean }) => c.name === 'chromium')?.ok)
    assert.ok(j.checks.find((c: { name: string; ok: boolean }) => c.name === 'config')?.ok)
  })

  // 10. Second app: browser mode (in-memory state, no reset) and deep mode (rules lab)
  console.log('\n[10] Taskpad example: browser mode and deep-mode rule reproductions')
  const quiet = () => {}
  let tpBrowser: ReportModel | null = null
  await check('browser mode: partial isolation, only allowed controls probed, findings with lowered confidence', async () => {
    const o = await runTaskpadAudit({ mode: 'browser', outDir: path.join(OUT, 'tmp-runs', 'taskpad-browser'), log: quiet })
    tpBrowser = o.report
    const r = o.report
    assert.equal(r.run.status, 'complete', r.run.partialReason ?? '')
    assert.equal(r.run.scanMode, 'browser')
    assert.equal(r.run.isolation, 'partial')
    assert.equal(r.run.adapter, 'none')
    assert.ok(r.results.every(x => x.attempts.every(a => a.reset === null)), 'no resets in browser mode')
    assert.ok(r.exclusions.some(e => e.reason === 'not-allowed-without-reset' && e.label === 'Sync notes'))
    const f = Object.fromEntries(r.findings.map(x => [x.controlLabel, x]))
    assert.equal(f['Save preferences']?.ruleId, 'GA004')
    assert.equal(f['Save preferences'].confidence, 'medium', 'state-dependent rule lowered in partial isolation')
    assert.ok(f['Save preferences'].limitations.some(l => /not reset/.test(l)))
    assert.equal(f['Open widget']?.ruleId, 'GA008')
    const copy = r.results.find(x => x.label === 'Copy link')!
    assert.equal(copy.attempts[0].clipboardWrites, 1)
    assert.ok(!JSON.stringify(copy).includes('http://127.0.0.1:3520/'), 'clipboard content is not recorded')
    keep(o.htmlPath, 'taskpad-browser')
  })
  let tpDeep: ReportModel | null = null
  await check('deep mode: each runtime rule reproduces in a real browser; negatives stay quiet', async () => {
    const o = await runTaskpadAudit({ mode: 'deep', outDir: path.join(OUT, 'tmp-runs', 'taskpad-deep'), log: quiet })
    tpDeep = o.report
    const r = o.report
    assert.equal(r.run.status, 'complete', r.run.partialReason ?? '')
    assert.equal(r.run.isolation, 'full')
    assert.ok(r.results.every(x => x.attempts.every(a => a.reset?.verified)), 'every attempt reset and verified')
    const rule = (label: string) => r.findings.find(x => x.controlLabel === label)?.ruleId ?? null
    assert.equal(rule('Save preferences'), 'GA004') // HTTP 500 + success toast
    assert.equal(rule('Mark reviewed'), 'GA003') // failed operation
    assert.equal(rule('Pin first note'), 'GA005') // UI changed, store did not
    assert.equal(rule('Generate report'), 'GA006') // spinner unresolved at deadline
    assert.equal(rule('Give feedback'), 'GA007') // duplicate submission
    assert.equal(rule('Open widget'), 'GA008') // runtime exception
    assert.equal(rule('Go to settings'), 'GA009') // disallowed navigation
    assert.equal(rule('Sync notes'), 'GA010') // 200 without the expected write
    // negatives / ambiguous
    assert.equal(rule('Star first note'), null, 'delayed durable write within settle interval')
    assert.equal(rule('Save title'), null, 'legitimate no-op save')
    assert.equal(rule('Store draft'), null, 'documented retry')
    assert.equal(rule('Refresh feed'), null, 'unrelated background 500')
    assert.equal(rule('Quick check'), null, 'spinner that resolves in time')
    assert.equal(rule('Open details'), null, 'allowed navigation')
    assert.equal(rule('Compact view'), null, 'local-only toggle')
    assert.equal(rule('Export notes'), null, 'download')
    const pref = r.findings.find(x => x.controlLabel === 'Save preferences')!
    assert.deepEqual(pref.related.map(x => x.ruleId), ['GA003'], 'one primary finding per control')
    keep(o.htmlPath, 'taskpad-deep')
  })
  await check('exploration (depth 2) and an approved form journey are replayed from a fresh load', () => {
    assert.ok(tpDeep)
    const dup = tpDeep!.results.find(x => x.label === 'Duplicate note')
    assert.ok(dup, 'control behind the menu was explored')
    assert.deepEqual(dup!.path, ['More actions'])
    assert.equal(dup!.verdict, 'EFFECT_OBSERVED')
    assert.ok(dup!.attempts[0].setup?.ok)
    const journey = tpDeep!.results.find(x => x.label === 'form journey create-note')
    assert.ok(journey)
    assert.equal(journey!.verdict, 'EFFECT_OBSERVED')
    assert.ok(journey!.attempts[0].fieldDeltas?.some(d => d.change === 'added'), 'the journey wrote a note')
    assert.ok(tpDeep!.exclusions.some(e => e.reason === 'policy-submit' && e.label === 'Create note'), 'the bare submit stays excluded')
    assert.ok(tpBrowser)
  })

  // 8. Report UI
  console.log('\n[8] report UI in Chromium')
  if (brokenHtml) await uiChecks(path.join(RUNS, 'broken', 'index.html'))
  else checks.push({ name: 'ui checks', ok: false, detail: 'no broken report available', ms: 0 })

  await check('all probes across runs used one identical seed digest', () => {
    assert.equal(seedDigests.size, 1, [...seedDigests].join(','))
  })

  rmSync(path.join(OUT, 'tmp-runs'), { recursive: true, force: true })
  const failed = checks.filter(c => !c.ok)
  const summary = { finishedAt: new Date().toISOString(), durationMs: Date.now() - t0, passed: checks.length - failed.length, failed: failed.length, checks }
  writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify(summary, null, 2))
  console.log(`\nverify: ${summary.passed}/${checks.length} checks passed in ${Math.round(summary.durationMs / 1000)} s; details in verify-artifacts/summary.json`)
  process.exit(failed.length ? 1 : 0)
}

main().catch(err => {
  console.error('verify crashed:', err)
  process.exit(2)
})
