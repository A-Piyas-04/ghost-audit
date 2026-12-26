#!/usr/bin/env node
// ghostaudit: the packaged command-line interface.
// Diagnostics go to stderr; results (human lines or --json) go to stdout.
// Exit codes: 0 success, 1 policy violation, 2 invalid input or incomplete infrastructure.
import { cpSync, existsSync, mkdirSync, readFileSync, appendFileSync } from 'node:fs'
import path from 'node:path'
import { asBaseline, compare, createBaseline, evaluatePolicy, parseBaseline, type Baseline, type Comparison, type PolicyOptions } from '../compare.ts'
import { loadConfig, staticConfig, type GhostConfig, type OutputFormat } from '../config.ts'
import { InfraError } from '../errors.ts'
import { renderMarkdown } from '../export/markdown.ts'
import { renderSarif } from '../export/sarif.ts'
import { CONFIDENCE_ORDER, SCANNER_VERSION, SEVERITY_ORDER, type Confidence, type ReportModel, type ScanMode, type Severity } from '../model.ts'
import { loadReport } from '../report/load.ts'
import { ReportFormatError } from '../report/reader.ts'
import { renderReport } from '../report/render.ts'
import { atomicWrite } from '../report/write.ts'
import { BOOLEAN_FLAGS, parseArgs, type Args } from './args.ts'

export const HELP = `GhostAudit ${SCANNER_VERSION}: finds clicks with no observable effect.

Usage: ghostaudit <command> [options]

Commands
  init [--dir .] [--force]          Write a starter ghost.config.json (static mode by default)
  doctor [--config file]            Check Node, Chromium, config and app reachability
  scan [options]                    Run a scan and write a report
  baseline create --from <run|report.json> --out <baseline.json> [--replace]
  compare <base> <head>             Compare a baseline or report with a newer report
  report --from <run|report.json> [--format html,md,sarif] [--out dir]
  dashboard [--port 0] [--data dir] Start the local dashboard (loopback only)
  pr-comment --from <run> [--compare baseline.json] [--out file]   Render a PR comment (dry run, never posts)
  notify --from <run> [--config file] [--compare baseline.json] [--send]   Slack/Discord summary (dry run unless --send)
  help | version

Scan options
  --config <file>                   Config file (default ./ghost.config.json when present)
  --mode static|browser|deep        Overrides scanMode from the config
  --source-root <dir>               Source to analyze (static mode works without a config)
  --origin <url> --out <dir>        Override the app origin / report directory
  --env-file <file>                 Extra environment (fixture nonce, store dir)
  --compare <baseline.json>         Classify findings as new, persistent, resolved, regressed, unverified
  --fail-on none|findings|new-findings
  --min-severity info|low|medium|high|critical  --min-confidence low|medium|high  --max-findings <n>
  --format json,html,md,sarif       Extra outputs (json is always written)
  --json                            Print a machine-readable summary on stdout
  --reverse-order                   Probe in reverse discovery order

Exit codes: 0 success (findings alone do not fail), 1 policy violated, 2 invalid input or incomplete run.
Infrastructure failures take precedence over policy.`

const err = (m: string) => process.stderr.write(m + '\n')
const out = (m: string) => process.stdout.write(m + '\n')

function readEnvFile(file: string): Record<string, string> {
  if (!existsSync(file)) throw new InfraError(`env file not found: ${file}`)
  const res: Record<string, string> = {}
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) res[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return res
}

function oneOf<T extends string>(v: string | undefined, allowed: readonly T[], flag: string): T | undefined {
  if (v === undefined) return undefined
  if (!(allowed as readonly string[]).includes(v)) throw new InfraError(`${flag} must be one of ${allowed.join(', ')}`)
  return v as T
}

function parseFormats(v: string | undefined): OutputFormat[] | undefined {
  if (!v) return undefined
  const list = v.split(',').map(s => s.trim()).filter(Boolean)
  for (const f of list) if (!['json', 'html', 'md', 'sarif'].includes(f)) throw new InfraError(`unknown format ${f}; use json, html, md or sarif`)
  return list as OutputFormat[]
}

export function resolveConfig(args: Args, cwd = process.cwd()): GhostConfig {
  const mode = oneOf<ScanMode>(args.get('mode'), ['static', 'browser', 'deep'], '--mode')
  const overrides: Record<string, unknown> = {}
  if (args.get('source-root')) overrides.sourceRoot = path.resolve(args.get('source-root')!)
  if (args.get('out')) overrides.outDir = path.resolve(args.get('out')!)
  if (args.get('origin')) overrides.origin = args.get('origin')
  const explicit = args.get('config')
  const file = path.resolve(cwd, explicit ?? 'ghost.config.json')
  if (explicit || existsSync(file)) return loadConfig(file, overrides, mode ? { scanMode: mode } : {})
  if (mode && mode !== 'static') throw new InfraError(`--mode ${mode} needs a config file (run ghostaudit init, then opt the app in)`)
  return staticConfig(path.resolve(args.get('source-root') ?? cwd), { ...overrides })
}

function policyFrom(args: Args, config: GhostConfig | null): PolicyOptions {
  const failOn = oneOf(args.get('fail-on'), ['none', 'findings', 'new-findings'] as const, '--fail-on') ?? config?.policy.failOn ?? 'none'
  const minSeverity = oneOf<Severity>(args.get('min-severity'), SEVERITY_ORDER, '--min-severity') ?? config?.policy.minSeverity ?? 'info'
  const minConfidence = oneOf<Confidence>(args.get('min-confidence'), CONFIDENCE_ORDER, '--min-confidence') ?? config?.policy.minConfidence ?? 'low'
  let maxFindings = config?.policy.maxFindings ?? 0
  if (args.get('max-findings') !== undefined) {
    maxFindings = Number(args.get('max-findings'))
    if (!Number.isInteger(maxFindings) || maxFindings < 0) throw new InfraError('--max-findings must be a non-negative integer')
  }
  return { failOn, minSeverity, minConfidence, maxFindings }
}

function readBaselineFile(file: string): Baseline {
  const abs = path.resolve(file)
  if (!existsSync(abs)) throw new InfraError(`baseline not found: ${abs} (create one with: ghostaudit baseline create --from <run> --out ${file})`)
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(abs, 'utf8'))
  } catch (e) {
    throw new InfraError(`baseline ${abs} is not valid JSON: ${(e as Error).message}`)
  }
  return parseBaseline(raw)
}

/** Writes derived outputs next to report.json; never rewrites report.json itself. */
export function writeExtras(dir: string, report: ReportModel, formats: OutputFormat[], comparison: Comparison | null): Record<string, string> {
  const written: Record<string, string> = {}
  if (formats.includes('md')) {
    written.md = path.join(dir, 'summary.md')
    atomicWrite(written.md, renderMarkdown(report, comparison, { reportLink: 'index.html' }))
  }
  if (formats.includes('sarif')) {
    written.sarif = path.join(dir, 'report.sarif')
    atomicWrite(written.sarif, JSON.stringify(renderSarif(report), null, 2) + '\n')
  }
  if (comparison) {
    written.comparison = path.join(dir, 'comparison.json')
    atomicWrite(written.comparison, JSON.stringify(comparison, null, 2) + '\n')
  }
  return written
}

async function cmdScan(args: Args): Promise<number> {
  const config = resolveConfig(args)
  const policy = policyFrom(args, config)
  const baseline = args.get('compare') ? readBaselineFile(args.get('compare')!) : null
  if (policy.failOn === 'new-findings' && !baseline) throw new InfraError('--fail-on new-findings needs --compare <baseline.json>')
  const env = { ...process.env, ...(args.get('env-file') ? readEnvFile(path.resolve(args.get('env-file')!)) : {}) }
  const { scan } = await import('../scanner/run.ts')
  const outcome = await scan({ config, env, reverse: args.has('reverse-order'), log: m => err(m) })
  const r = outcome.report
  let comparison: Comparison | null = null
  let compareError: string | null = null
  if (baseline) {
    try {
      comparison = compare(baseline, r, { base: path.basename(args.get('compare')!), head: r.run.runId })
    } catch (e) {
      compareError = (e as Error).message
    }
  }
  const formats = parseFormats(args.get('format')) ?? config.formats
  const extras = writeExtras(outcome.dir, r, formats, comparison)
  if (process.env.GITHUB_STEP_SUMMARY && !args.has('no-step-summary')) {
    try {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderMarkdown(r, comparison))
    } catch (e) {
      err(`[scan] could not write the GitHub step summary: ${(e as Error).message}`)
    }
  }
  let pol = evaluatePolicy(r, policy, comparison)
  if (compareError) pol = { exitCode: 2, violated: false, counted: 0, reasons: [`comparison failed: ${compareError}`] }
  const active = r.findings.filter(f => !f.suppressed).length
  if (args.has('json')) {
    out(
      JSON.stringify({
        status: r.run.status,
        partialReason: r.run.partialReason,
        exitCode: pol.exitCode,
        runId: r.run.runId,
        scanMode: r.run.scanMode,
        isolation: r.run.isolation,
        reportDir: outcome.dir,
        html: outcome.htmlPath,
        json: outcome.jsonPath,
        outputs: extras,
        coverage: r.coverage,
        findings: active,
        suppressed: r.findings.length - active,
        advisories: r.advisories.length,
        comparison: comparison ? comparison.counts : null,
        policy: { failOn: policy.failOn, violated: pol.violated, counted: pol.counted, reasons: pol.reasons },
        warnings: r.warnings,
      }),
    )
  } else {
    out(`[scan] ${r.run.status} ${r.run.scanMode} scan: tested ${r.coverage.tested}/${r.coverage.discovered}, attempts ${r.coverage.attempts}, findings ${active}, advisories ${r.advisories.length}, review ${r.counts.REVIEW}, inconclusive ${r.counts.INCONCLUSIVE}`)
    if (comparison) out(`[scan] vs baseline: ${Object.entries(comparison.counts).map(([k, v]) => `${k} ${v}`).join(', ')}`)
    out(`[scan] report: ${outcome.htmlPath}`)
    out(`[scan] json:   ${outcome.jsonPath}`)
    for (const [k, v] of Object.entries(extras)) out(`[scan] ${k.padEnd(6)}${v}`)
    for (const reason of pol.reasons) err(`[policy] ${reason}`)
    if (pol.violated) err(`[policy] --fail-on ${policy.failOn}: ${pol.counted} counted (allowed ${policy.maxFindings ?? 0})`)
  }
  return pol.exitCode
}

function cmdBaseline(args: Args, rest: string[]): number {
  if (rest[0] !== 'create') throw new InfraError('usage: ghostaudit baseline create --from <run|report.json> --out <baseline.json> [--replace]')
  const from = args.get('from')
  const to = args.get('out')
  if (!from || !to) throw new InfraError('baseline create needs --from and --out')
  const report = loadReport(from)
  const dest = path.resolve(to)
  let previous: Baseline | null = null
  if (existsSync(dest)) {
    if (!args.has('replace')) throw new InfraError(`baseline ${dest} already exists; baselines are never replaced silently. Pass --replace to replace it (resolved history is carried forward).`)
    previous = readBaselineFile(dest)
  }
  const b = createBaseline(report, previous)
  atomicWrite(dest, JSON.stringify(b, null, 2) + '\n')
  if (previous) {
    const before = new Set(previous.findings.map(f => f.fingerprint))
    const after = new Set(b.findings.map(f => f.fingerprint))
    const added = [...after].filter(f => !before.has(f)).length
    const removed = [...before].filter(f => !after.has(f)).length
    err(`[baseline] replaced ${dest}: +${added} / -${removed} findings; ${b.history.resolved.length} resolved fingerprints in history`)
  }
  out(`[baseline] wrote ${dest} from run ${report.run.runId}: ${b.findings.length} findings, ${b.tested.length} tested controls`)
  return 0
}

function loadEither(p: string): ReportModel | Baseline {
  const abs = path.resolve(p)
  if (existsSync(abs) && abs.endsWith('.json')) {
    try {
      const raw = JSON.parse(readFileSync(abs, 'utf8')) as { schema?: string }
      if (raw.schema?.startsWith('ghostaudit.baseline/')) return parseBaseline(raw)
    } catch (e) {
      if (e instanceof InfraError) throw e
    }
  }
  return loadReport(p)
}

function cmdCompare(args: Args, rest: string[]): number {
  if (rest.length !== 2) throw new InfraError('usage: ghostaudit compare <baseline.json|run-a> <run-b> [--format md|json] [--fail-on new-findings]')
  const base = loadEither(rest[0])
  const head = loadEither(rest[1])
  if ('schema' in head && head.schema.startsWith('ghostaudit.baseline/')) throw new InfraError('the second argument must be a report (run directory or report.json)')
  const report = head as ReportModel
  const c = compare(asBaseline(base), report, { base: rest[0], head: rest[1] })
  const fmt = oneOf(args.get('format'), ['md', 'json'] as const, '--format') ?? 'md'
  const text = fmt === 'json' ? JSON.stringify(c, null, 2) + '\n' : renderMarkdown(report, c)
  if (args.get('out')) atomicWrite(path.resolve(args.get('out')!), text)
  else process.stdout.write(text)
  for (const w of c.warnings) err(`[compare] ${w}`)
  const policy = policyFrom(args, null)
  if (policy.failOn === 'none') return report.run.status === 'complete' ? 0 : 2
  return evaluatePolicy(report, policy, c).exitCode
}

function cmdReport(args: Args): number {
  const from = args.get('from')
  if (!from) throw new InfraError('usage: ghostaudit report --from <run|report.json> [--format html,md,sarif] [--out dir]')
  const report = loadReport(from)
  const srcDir = path.dirname(path.resolve(from.endsWith('.json') ? from : path.join(from, 'report.json')))
  const formats = parseFormats(args.get('format')) ?? ['html', 'md']
  const dest = path.resolve(args.get('out') ?? path.join(srcDir, 'export'))
  if (path.resolve(dest) === srcDir) throw new InfraError('report --out must differ from the run directory; historical artifacts are never rewritten in place')
  mkdirSync(dest, { recursive: true })
  if (formats.includes('html')) {
    atomicWrite(path.join(dest, 'index.html'), renderReport(report))
    const shots = path.join(srcDir, 'shots')
    if (existsSync(shots)) cpSync(shots, path.join(dest, 'shots'), { recursive: true })
    out(`[report] html:  ${path.join(dest, 'index.html')}`)
  }
  if (formats.includes('json')) {
    atomicWrite(path.join(dest, 'report.json'), JSON.stringify(report, null, 2) + '\n')
    out(`[report] json:  ${path.join(dest, 'report.json')}`)
  }
  const extras = writeExtras(dest, report, formats, null)
  for (const [k, v] of Object.entries(extras)) out(`[report] ${k}: ${v}`)
  for (const w of report.warnings) err(`[report] ${w}`)
  return 0
}

export function detectProject(dir: string): { name: string; framework: 'next' | 'react' | 'unknown'; sourceRoot: string } {
  let name = path.basename(path.resolve(dir))
  let framework: 'next' | 'react' | 'unknown' = 'unknown'
  const pkgFile = path.join(dir, 'package.json')
  if (existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, 'utf8')) as { name?: string; dependencies?: Record<string, string>; devDependencies?: Record<string, string> }
      if (pkg.name) name = pkg.name
      const deps = { ...pkg.dependencies, ...pkg.devDependencies }
      framework = deps.next ? 'next' : deps.react ? 'react' : 'unknown'
    } catch {
      /* keep defaults */
    }
  }
  const sourceRoot = existsSync(path.join(dir, 'src', 'app')) || existsSync(path.join(dir, 'src', 'components')) ? './src' : '.'
  return { name, framework, sourceRoot }
}

function cmdInit(args: Args): number {
  const dir = path.resolve(args.get('dir') ?? '.')
  const file = path.join(dir, 'ghost.config.json')
  if (existsSync(file) && !args.has('force')) throw new InfraError(`${file} already exists; pass --force to overwrite it`)
  const p = detectProject(dir)
  const cfg = {
    project: p.name,
    scanMode: 'static',
    sourceRoot: p.sourceRoot,
    outDir: './ghostaudit-reports',
    formats: ['json', 'html', 'md'],
    policy: { failOn: 'none', minSeverity: 'medium', minConfidence: 'medium' },
  }
  atomicWrite(file, JSON.stringify(cfg, null, 2) + '\n')
  out(`[init] wrote ${file} (${p.framework === 'next' ? 'Next.js project detected' : p.framework === 'react' ? 'React project detected' : 'framework not detected'})`)
  out('[init] next: ghostaudit doctor, then ghostaudit scan (static, no browser needed)')
  out('[init] browser/deep scans need an explicit opt-in: add "mode": "disposable-fixture", "origin", "routes" and "readySelector"; see docs/config.md')
  return 0
}

async function cmdDoctor(args: Args): Promise<number> {
  const checks: { name: string; ok: boolean | null; detail: string }[] = []
  const [maj] = process.versions.node.split('.').map(Number)
  checks.push({ name: 'node', ok: maj >= 22, detail: `Node ${process.versions.node}${maj >= 22 ? '' : ' (22 or newer is required)'}` })
  try {
    await import('node:sqlite')
    checks.push({ name: 'sqlite', ok: true, detail: 'node:sqlite available (dashboard storage)' })
  } catch {
    checks.push({ name: 'sqlite', ok: null, detail: 'node:sqlite unavailable; the dashboard needs Node 22.5+' })
  }
  try {
    const { chromium } = await import('playwright')
    const exe = chromium.executablePath()
    checks.push({ name: 'chromium', ok: existsSync(exe) ? true : null, detail: existsSync(exe) ? `Chromium at ${exe}` : 'Chromium not installed (needed for browser/deep; run npx playwright install chromium)' })
  } catch (e) {
    checks.push({ name: 'chromium', ok: null, detail: `playwright not loadable: ${(e as Error).message.split('\n')[0]}` })
  }
  let config: GhostConfig | null = null
  try {
    config = resolveConfig(args)
    checks.push({ name: 'config', ok: true, detail: `${args.get('config') ?? 'ghost.config.json'}: ${config.scanMode} mode (${config.scanModeSource}), project ${config.projectId}` })
  } catch (e) {
    checks.push({ name: 'config', ok: false, detail: (e as Error).message })
  }
  if (config) {
    checks.push({ name: 'sourceRoot', ok: existsSync(config.sourceRoot), detail: config.sourceRoot })
    if (config.scanMode !== 'static') {
      try {
        const res = await fetch(new URL(config.routes[0], config.origin), { signal: AbortSignal.timeout(3000), redirect: 'manual' })
        await res.body?.cancel()
        checks.push({ name: 'origin', ok: true, detail: `${config.origin} answered HTTP ${res.status}` })
      } catch (e) {
        checks.push({ name: 'origin', ok: null, detail: `${config.origin} not reachable now (${(e as Error).message}); start the app before scanning` })
      }
      if (config.scanMode === 'browser') checks.push({ name: 'isolation', ok: null, detail: 'browser mode: no server reset; only interactions.allow controls are probed and isolation is partial' })
    }
  }
  if (args.has('json')) out(JSON.stringify({ ok: checks.every(c => c.ok !== false), checks }))
  else for (const c of checks) out(`${c.ok === true ? 'ok  ' : c.ok === false ? 'FAIL' : 'warn'} ${c.name.padEnd(10)} ${c.detail}`)
  return checks.some(c => c.ok === false) ? 2 : 0
}

function maybeCompare(args: Args, report: ReportModel): Comparison | null {
  return args.get('compare') ? compare(readBaselineFile(args.get('compare')!), report, { base: path.basename(args.get('compare')!), head: report.run.runId }) : null
}

async function cmdPrComment(args: Args): Promise<number> {
  const from = args.get('from')
  if (!from) throw new InfraError('usage: ghostaudit pr-comment --from <run|report.json> [--compare baseline.json] [--out file]')
  const report = loadReport(from)
  const { renderPrComment } = await import('../automation/prComment.ts')
  const body = renderPrComment(report, maybeCompare(args, report), { reportUrl: args.get('report-url') })
  if (args.get('out')) {
    atomicWrite(path.resolve(args.get('out')!), body)
    err(`[pr-comment] dry run: wrote ${path.resolve(args.get('out')!)}; GhostAudit never posts comments itself`)
  } else process.stdout.write(body)
  return 0
}

async function cmdNotify(args: Args): Promise<number> {
  const from = args.get('from')
  if (!from) throw new InfraError('usage: ghostaudit notify --from <run|report.json> [--config file] [--compare baseline.json] [--send]')
  const report = loadReport(from)
  const config = resolveConfig(args)
  const comparison = maybeCompare(args, report)
  const policy = policyFrom(args, config)
  const gate = evaluatePolicy(report, policy, comparison)
  const { notify } = await import('../automation/notify.ts')
  const results = await notify({ config: config.notifications, report, comparison, gateFailed: gate.exitCode !== 0, send: args.has('send') })
  if (args.has('json')) out(JSON.stringify(results))
  else for (const r of results) out(`[notify] ${r.channel}: ${r.status} (${r.detail})${r.payload ? '\n' + JSON.stringify(r.payload, null, 2) : ''}`)
  return results.some(r => r.status === 'failed') ? 2 : 0
}

async function cmdDashboard(args: Args): Promise<number> {
  const { startDashboard } = await import('../dashboard/server.ts')
  const port = args.get('port') ? Number(args.get('port')) : 0
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new InfraError('--port must be 0-65535')
  const dash = await startDashboard({ port, dataDir: path.resolve(args.get('data') ?? '.ghostaudit'), configFile: args.get('config') ? path.resolve(args.get('config')!) : undefined, log: m => err(m) })
  out(`[dashboard] ${dash.url}`)
  out('[dashboard] loopback only; the URL carries a per-session token. Ctrl+C to stop.')
  await new Promise<void>(resolve => {
    const stop = () => void dash.close().then(resolve)
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  })
  return 0
}

export async function main(argv: string[]): Promise<number> {
  const [cmd, ...restRaw] = argv
  const positional = restRaw.filter((a, i) => !a.startsWith('--') && !(i > 0 && restRaw[i - 1].startsWith('--') && !restRaw[i - 1].includes('=') && !BOOLEAN_FLAGS.has(restRaw[i - 1].slice(2))))
  const args = parseArgs(restRaw)
  switch (cmd) {
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      out(HELP)
      return cmd === undefined ? 2 : 0
    case 'version':
    case '--version':
    case '-v':
      out(SCANNER_VERSION)
      return 0
    case 'init':
      return cmdInit(args)
    case 'doctor':
      return cmdDoctor(args)
    case 'scan':
      return cmdScan(args)
    case 'baseline':
      return cmdBaseline(args, positional)
    case 'compare':
      return cmdCompare(args, positional)
    case 'report':
      return cmdReport(args)
    case 'dashboard':
      return cmdDashboard(args)
    case 'pr-comment':
      return cmdPrComment(args)
    case 'notify':
      return cmdNotify(args)
    default:
      err(`unknown command "${cmd}"\n`)
      err(HELP)
      return 2
  }
}

export function runCli(argv: string[]): void {
  main(argv).then(
    code => process.exit(code),
    e => {
      const infra = e instanceof InfraError || e instanceof ReportFormatError
      err(`[ghostaudit] ${infra ? 'error' : 'unexpected error'}: ${(e as Error).message}`)
      process.exit(2)
    },
  )
}
