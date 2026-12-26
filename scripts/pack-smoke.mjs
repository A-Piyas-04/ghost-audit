// npm run pack:smoke: builds, packs the real tarball, installs it into a fresh
// temporary consumer project and runs the installed `ghostaudit` binary there:
// --version, help, init, doctor, a static scan, and a browser-mode scan against
// the Taskpad example on loopback. Writes a log to .ghost/logs/pack-smoke.json.
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const isWin = process.platform === 'win32'
const npm = isWin ? 'npm.cmd' : 'npm'
const steps = []
const keep = process.argv.includes('--keep')

function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: isWin, windowsHide: true, ...opts })
  return { code: r.status ?? -1, out: `${r.stdout ?? ''}${r.stderr ?? ''}` }
}
function step(name, ok, detail = '') {
  steps.push({ name, ok, detail: detail.slice(-1200) })
  console.log(`${ok ? '  ✔' : '  ✘'} ${name}${ok ? '' : `\n${detail.slice(-1200)}`}`)
  if (!ok) finish(1)
}
function finish(code) {
  mkdirSync(path.join(root, '.ghost', 'logs'), { recursive: true })
  writeFileSync(path.join(root, '.ghost', 'logs', 'pack-smoke.json'), JSON.stringify({ finishedAt: new Date().toISOString(), ok: code === 0, steps }, null, 2))
  if (!keep && work) rmSync(work, { recursive: true, force: true })
  console.log(code === 0 ? '\npack smoke: all steps passed' : '\npack smoke: FAILED')
  process.exit(code)
}

console.log('GhostAudit pack smoke test')
let work = ''
const b = sh(npm, ['run', 'build'], { cwd: root })
step('npm run build', b.code === 0, b.out)

const dry = sh(npm, ['pack', '--dry-run', '--json'], { cwd: root })
let files = []
try {
  files = JSON.parse(dry.out.slice(dry.out.indexOf('['))).flatMap(x => x.files.map(f => f.path))
} catch {
  /* reported below */
}
const forbidden = files.filter(f => /^(demo|demo-repair|src|tests|examples|scripts|artifacts|verify-artifacts|\.ghost|\.github|brief)\//.test(f) || /\.env|db\.json$/.test(f))
step('package allowlist: only dist, docs and top-level docs', files.includes('dist/ghostaudit.mjs') && files.includes('package.json') && forbidden.length === 0, `files: ${files.length}; forbidden: ${forbidden.join(', ')}`)
step('dashboard UI is in the package', files.some(f => f.startsWith('dist/dashboard-ui/') && f.endsWith('index.html')), files.filter(f => f.startsWith('dist/')).join(', '))

work = mkdtempSync(path.join(os.tmpdir(), 'ghostaudit-pack-'))
const packed = sh(npm, ['pack', '--pack-destination', work], { cwd: root })
const tgz = packed.out.trim().split(/\r?\n/).map(l => l.trim()).filter(l => /^[\w@.-]+\.tgz$/.test(l)).pop()
step('npm pack produced a tarball', packed.code === 0 && !!tgz && existsSync(path.join(work, tgz)), packed.out)

const consumer = path.join(work, 'consumer')
mkdirSync(path.join(consumer, 'src', 'components'), { recursive: true })
writeFileSync(path.join(consumer, 'package.json'), JSON.stringify({ name: 'smoke-consumer', version: '1.0.0', private: true, type: 'module', dependencies: { react: '19.3.1' } }, null, 2))
writeFileSync(
  path.join(consumer, 'src', 'components', 'Panel.tsx'),
  `export function Panel() {\n  return (\n    <div>\n      <button data-testid="noop">Does nothing</button>\n      <button data-testid="ok" onClick={() => fetch('/api/x', { method: 'POST' })}>Send ping</button>\n    </div>\n  )\n}\n`,
)
const inst = sh(npm, ['install', '--no-audit', '--no-fund', path.join(work, tgz)], { cwd: consumer })
step('install the tarball into a fresh consumer project', inst.code === 0, inst.out)

const binJs = path.join(consumer, 'node_modules', 'ghostaudit', 'dist', 'ghostaudit.mjs')
const bin = (args, opts = {}) => sh(isWin ? 'npx.cmd' : 'npx', ['--no-install', 'ghostaudit', ...args], { cwd: consumer, ...opts })
const v = bin(['--version'])
const pkgVersion = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version
step('installed binary: ghostaudit --version', v.code === 0 && v.out.trim().endsWith(pkgVersion), v.out)
step('installed binary has a shebang', readFileSync(binJs, 'utf8').startsWith('#!/usr/bin/env node'))
const h = bin(['help'])
step('ghostaudit help lists the commands', h.code === 0 && /baseline create/.test(h.out) && /dashboard/.test(h.out), h.out)
const i = bin(['init'])
const cfg = existsSync(path.join(consumer, 'ghost.config.json')) ? JSON.parse(readFileSync(path.join(consumer, 'ghost.config.json'), 'utf8')) : null
step('ghostaudit init writes a static config', i.code === 0 && cfg?.scanMode === 'static' && cfg.sourceRoot === './src', i.out)
const again = bin(['init'])
step('ghostaudit init refuses to overwrite', again.code === 2, again.out)
const d = bin(['doctor'])
step('ghostaudit doctor exits 0', d.code === 0, d.out)
const s = bin(['scan', '--json', '--format', 'json,html,md,sarif'])
let sj = null
try {
  sj = JSON.parse(s.out.split(/\r?\n/).filter(l => l.startsWith('{')).pop())
} catch {
  /* reported below */
}
step('static scan from the installed package: complete, advisory found, exports written', s.code === 0 && sj?.status === 'complete' && sj.advisories >= 1 && existsSync(sj.outputs.sarif) && existsSync(sj.outputs.md), s.out)
const b2 = bin(['baseline', 'create', '--from', sj?.reportDir ?? '-', '--out', 'baseline.json'])
const s2 = bin(['scan', '--compare', 'baseline.json', '--fail-on', 'new-findings', '--json'])
step('baseline + compare gate from the installed package', b2.code === 0 && s2.code === 0, b2.out + s2.out)

// Browser mode against the Taskpad example on loopback, using the installed package.
const port = 3530
const app = spawn(process.execPath, [path.join(root, 'examples', 'taskpad', 'server.mjs')], { env: { ...process.env, PORT: String(port), STORAGE: 'memory' }, stdio: 'ignore', windowsHide: true })
try {
  let up = false
  for (let k = 0; k < 60 && !up; k++) {
    try {
      up = (await fetch(`http://127.0.0.1:${port}/api/audit-ready`)).ok
    } catch {
      await new Promise(r => setTimeout(r, 200))
    }
  }
  step('taskpad example app started on loopback', up)
  writeFileSync(
    path.join(consumer, 'ghost.browser.json'),
    JSON.stringify({ project: 'smoke', projectId: 'smoke', scanMode: 'browser', mode: 'disposable-fixture', origin: `http://127.0.0.1:${port}`, routes: ['/lab'], sourceRoot: './src', readySelector: '[data-audit-ready=true]', interactions: { allow: ['[data-testid=lab-save-prefs]', '[data-testid=lab-widget]'] }, outDir: './reports-browser' }, null, 2),
  )
  const br = bin(['scan', '--config', 'ghost.browser.json', '--json'], { env: { ...process.env, GHOST_AUDIT_NONCE: '' } })
  let bj = null
  try {
    bj = JSON.parse(br.out.split(/\r?\n/).filter(l => l.startsWith('{')).pop())
  } catch {
    /* reported below */
  }
  step('browser-mode scan from the installed package finds GA004 and GA008', br.code === 0 && bj?.status === 'complete' && bj.isolation === 'partial' && bj.findings === 2, br.out)
} finally {
  app.kill()
}
finish(0)
