// npm run dashboard:test: drives the built dashboard in Chromium against real
// reports (verify-artifacts/runs) and a real live scan of the Taskpad example.
// Screenshots land in dashboard-artifacts/; a GIF is made when ffmpeg exists.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { chromium, type Page } from 'playwright'
import { startDashboard } from '../../src/dashboard/server.ts'
import { REPO_ROOT } from '../../src/fixture/harness.ts'
import { TASKPAD_DIR, startTaskpad } from '../../src/fixture/taskpad.ts'

const OUT = path.join(REPO_ROOT, 'dashboard-artifacts')
const UI = path.join(REPO_ROOT, 'dist', 'dashboard-ui')
const RUNS = path.join(REPO_ROOT, 'verify-artifacts', 'runs')
const checks: { name: string; ok: boolean; detail: string }[] = []
async function check(name: string, fn: () => Promise<void>) {
  try {
    await fn()
    checks.push({ name, ok: true, detail: '' })
    console.log(`  ✔ ${name}`)
  } catch (e) {
    const detail = (e as Error).message.split('\n').slice(0, 5).join(' | ')
    checks.push({ name, ok: false, detail })
    console.log(`  ✘ ${name}: ${detail}`)
  }
}

function raw(origin: string, opts: { path: string; method?: string; headers?: Record<string, string> }): Promise<number> {
  const u = new URL(origin)
  return new Promise((resolve, reject) => {
    const r = request({ host: u.hostname, port: u.port, path: opts.path, method: opts.method ?? 'GET', headers: opts.headers }, res => {
      res.resume()
      resolve(res.statusCode ?? 0)
    })
    r.on('error', reject)
    r.end()
  })
}

async function noOverflow(page: Page) {
  const { sw, iw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: window.innerWidth }))
  assert.ok(sw <= iw + 1, `horizontal overflow: ${sw} > ${iw}`)
}

async function main() {
  console.log('GhostAudit dashboard UI tests')
  if (!existsSync(path.join(UI, 'index.html'))) throw new Error('dashboard UI is not built: run npm run build')
  if (!existsSync(path.join(RUNS, 'taskpad-deep', 'report.json'))) throw new Error('run npm run verify first (needs verify-artifacts/runs)')
  rmSync(OUT, { recursive: true, force: true })
  mkdirSync(OUT, { recursive: true })
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'ghostaudit-dash-'))
  const tp = await startTaskpad({ storage: 'memory', port: 3540 })
  const cfgFile = path.join(dataDir, 'ghost.browser.json')
  const base = JSON.parse((await import('node:fs')).readFileSync(path.join(TASKPAD_DIR, 'ghost.browser.json'), 'utf8'))
  writeFileSync(cfgFile, JSON.stringify({ ...base, origin: tp.origin, sourceRoot: TASKPAD_DIR, outDir: path.join(dataDir, 'runs') }, null, 2))
  const dash = await startDashboard({ port: 0, dataDir, reportDirs: [RUNS], uiDir: UI, configFile: cfgFile })
  const browser = await chromium.launch()
  const deepId = JSON.parse((await import('node:fs')).readFileSync(path.join(RUNS, 'taskpad-deep', 'report.json'), 'utf8')).run.runId as string
  try {
    await check('security: token required, foreign Host and Origin rejected, loopback bind', async () => {
      assert.match(dash.origin, /^http:\/\/127\.0\.0\.1:\d+$/)
      assert.equal(await raw(dash.origin, { path: '/api/overview', headers: { host: new URL(dash.origin).host } }), 401)
      assert.equal(await raw(dash.origin, { path: '/api/overview', headers: { host: 'evil.example:80', 'x-ghostaudit-token': dash.token } }), 403)
      assert.equal(await raw(dash.origin, { path: '/api/scans', method: 'POST', headers: { host: new URL(dash.origin).host, origin: 'http://evil.example', 'x-ghostaudit-token': dash.token } }), 403)
      assert.equal(await raw(dash.origin, { path: '/?token=wrong', headers: { host: new URL(dash.origin).host } }), 403)
      assert.equal(await raw(dash.origin, { path: '/api/overview', headers: { host: new URL(dash.origin).host, 'x-ghostaudit-token': dash.token } }), 200)
      assert.equal(await raw(dash.origin, { path: '/api/scans/x/shots/..%2f..%2fsecret.png', headers: { host: new URL(dash.origin).host, 'x-ghostaudit-token': dash.token } }), 404)
    })

    for (const width of [390, 768, 1440]) {
      await check(`screens at ${width}px: no overflow, no console errors, screenshots`, async () => {
        const ctx = await browser.newContext({ viewport: { width, height: width === 390 ? 844 : 900 }, colorScheme: 'dark', ...(width === 1440 ? { recordVideo: { dir: path.join(OUT, 'video'), size: { width: 1440, height: 900 } } } : {}) })
        const page = await ctx.newPage()
        const errors: string[] = []
        page.on('console', m => m.type() === 'error' && errors.push(m.text()))
        page.on('pageerror', e => errors.push(e.message))
        await page.goto(dash.url)
        await page.waitForSelector('text=Rule findings')
        for (const screen of ['overview', 'scans', 'findings', 'evidence', 'coverage', 'settings']) {
          await page.goto(`${dash.origin}/#/${screen}${screen === 'settings' ? '' : `?scan=${deepId}`}`)
          await page.waitForTimeout(400)
          await page.waitForLoadState('networkidle')
          await noOverflow(page)
          await page.screenshot({ path: path.join(OUT, `${width}-${screen}.png`), fullPage: true, animations: 'disabled' })
        }
        // Touch targets on the mobile nav.
        if (width === 390) {
          const small = await page.$$eval('nav[aria-label=Primary] a', as => as.filter(a => a.getBoundingClientRect().height < 44 && a.getBoundingClientRect().width > 0).length)
          assert.equal(small, 0, 'mobile nav targets are at least 44px')
        }
        assert.deepEqual(errors, [])
        await ctx.close()
      })
    }

    await check('findings: list, filter by rule, detail with repair and evidence link with real screenshot', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await ctx.newPage()
      await page.goto(dash.url)
      await page.goto(`${dash.origin}/#/findings?scan=${deepId}`)
      await page.waitForSelector('[data-testid=finding-list] button')
      const n = await page.locator('[data-testid=finding-list] button').count()
      assert.ok(n >= 8, `deep taskpad findings listed: ${n}`)
      await page.selectOption('select[aria-label=Rule]', 'GA005')
      assert.equal(await page.locator('[data-testid=finding-list] button').count(), 1)
      await page.locator('[data-testid=finding-list] button').first().click()
      const detail = page.locator('[data-testid=finding-detail]')
      await assert.doesNotReject(detail.getByText('Persistence mismatch').first().waitFor())
      assert.match(await detail.innerText(), /fresh read/)
      await detail.getByRole('link', { name: 'Evidence' }).click()
      await page.waitForSelector('[data-testid=timeline]')
      const img = page.locator('figure img').first()
      await img.waitFor()
      await page.waitForFunction(el => (el as HTMLImageElement).complete && (el as HTMLImageElement).naturalWidth > 0, await img.elementHandle())
      await page.screenshot({ path: path.join(OUT, '1440-evidence-ga005.png'), fullPage: true, animations: 'disabled' })
      await ctx.close()
    })

    await check('settings: theme toggles to light and back, persisted by the server', async () => {
      const ctx = await browser.newContext({ viewport: { width: 768, height: 900 } })
      const page = await ctx.newPage()
      await page.goto(dash.url)
      await page.goto(`${dash.origin}/#/settings`)
      await page.getByRole('button', { name: /Switch to light theme/ }).click()
      await page.waitForFunction(() => !document.documentElement.classList.contains('dark'))
      await page.screenshot({ path: path.join(OUT, '768-settings-light.png'), fullPage: true, animations: 'disabled' })
      await page.reload()
      await page.waitForFunction(() => !document.documentElement.classList.contains('dark'))
      await page.getByRole('button', { name: /Switch to dark theme/ }).click()
      await page.waitForFunction(() => document.documentElement.classList.contains('dark'))
      await ctx.close()
    })

    await check('live scan over SSE, then cancellation writes a partial report', async () => {
      const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } })
      const page = await ctx.newPage()
      await page.goto(dash.url)
      await page.getByRole('button', { name: 'Run scan' }).click()
      await page.locator('[data-testid=live-log] li', { hasText: 'attempt 1' }).first().waitFor({ timeout: 60_000 })
      await page.screenshot({ path: path.join(OUT, '1440-live-scan.png'), animations: 'disabled' })
      await page.getByRole('button', { name: 'Cancel scan' }).click()
      await page.getByText('partial: cancelled by user').waitFor({ timeout: 60_000 })
      const scans = dash.store.list()
      const cancelled = scans.find(s => s.partialReason === 'cancelled by user')
      assert.ok(cancelled, 'cancelled scan indexed')
      assert.equal(cancelled!.status, 'partial')
      assert.ok(cancelled!.tested >= 1 && existsSync(cancelled!.reportPath), 'partial report written with what was tested')
      await ctx.close()
    })
  } finally {
    await browser.close()
    await dash.close()
    await tp.stop()
    rmSync(dataDir, { recursive: true, force: true })
  }

  // Optional GIF from the 1440px walkthrough video.
  let gif = 'skipped (ffmpeg not found)'
  const ff = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' })
  const videoDir = path.join(OUT, 'video')
  const webm = existsSync(videoDir) ? readdirSync(videoDir).find(f => f.endsWith('.webm')) : undefined
  if (ff.status === 0 && webm) {
    const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-i', path.join(videoDir, webm), '-vf', 'fps=6,scale=960:-1:flags=lanczos', path.join(OUT, 'dashboard-walkthrough.gif')], { encoding: 'utf8', shell: process.platform === 'win32' })
    gif = r.status === 0 ? 'dashboard-artifacts/dashboard-walkthrough.gif' : `failed: ${r.stderr.slice(-200)}`
  }
  const failed = checks.filter(c => !c.ok).length
  writeFileSync(path.join(OUT, 'summary.json'), JSON.stringify({ finishedAt: new Date().toISOString(), passed: checks.length - failed, failed, gif, checks }, null, 2))
  console.log(`\ndashboard: ${checks.length - failed}/${checks.length} checks passed; GIF ${gif}`)
  process.exit(failed ? 1 : 0)
}

main().catch(e => {
  console.error('dashboard tests crashed:', e)
  process.exit(2)
})
