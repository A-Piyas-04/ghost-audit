// Regression comparison: baselines, compare states and the CI policy gate.
// Pure functions over report models; file IO lives in the CLI.
import { InfraError } from './errors.ts'
import { controlKey } from './fingerprint.ts'
import { CONFIDENCE_ORDER, SEVERITY_ORDER, type Confidence, type Finding, type ReportModel, type Severity } from './model.ts'

export const BASELINE_SCHEMA = 'ghostaudit.baseline/1'

export interface BaselineFinding {
  fingerprint: string
  ruleId: string
  ruleVersion: number
  title: string
  severity: Severity
  confidence: Confidence
  route: string
  controlKey: string
  controlLabel: string
}

export interface Baseline {
  schema: typeof BASELINE_SCHEMA
  createdAt: string
  projectId: string
  fingerprintVersion: string
  ruleVersions: Record<string, number>
  scanMode: string
  source: { runId: string; startedAt: string; git: ReportModel['run']['git'] }
  /** Route + control keys that were tested in the source run (lets later runs tell resolved from unverified). */
  tested: string[]
  findings: BaselineFinding[]
  /** Fingerprints that were findings in an earlier baseline and resolved since (for "regressed"). */
  history: { resolved: string[] }
}

export type CompareState = 'new' | 'persistent' | 'resolved' | 'regressed' | 'unverified'

export interface CompareEntry {
  state: CompareState
  fingerprint: string
  ruleId: string
  title: string
  severity: Severity
  confidence: Confidence
  route: string
  controlLabel: string
  suppressed: boolean
  note: string
}

export interface Comparison {
  baseLabel: string
  headLabel: string
  entries: CompareEntry[]
  counts: Record<CompareState, number>
  warnings: string[]
}

const testedKey = (route: string, controlKey: string) => `${route}|${controlKey}`

function toBaselineFinding(f: Finding): BaselineFinding {
  return { fingerprint: f.fingerprint, ruleId: f.ruleId, ruleVersion: f.ruleVersion, title: f.title, severity: f.severity, confidence: f.confidence, route: f.route, controlKey: f.controlKey, controlLabel: f.controlLabel }
}

/** Control keys whose probes completed in this report, using the same keying as fingerprints. */
export function testedKeys(report: ReportModel): Set<string> {
  const keyById = new Map(report.findings.map(f => [f.controlId, f.controlKey]))
  const out = new Set<string>()
  for (const r of report.results) {
    if (!r.attempts.length || !r.attempts.some(a => a.complete)) continue
    const key = keyById.get(r.id) ?? controlKeyFromResult(r)
    out.add(testedKey(r.route, key))
  }
  return out
}

function controlKeyFromResult(r: ReportModel['results'][number]): string {
  return controlKey({ testId: r.locator.testId, role: r.role, name: r.locator.name, sourceFile: r.source.status === 'MATCHED' ? r.source.file : null }).key
}

export function createBaseline(report: ReportModel, previous?: Baseline | null, now = new Date()): Baseline {
  if (report.run.status !== 'complete') throw new InfraError(`cannot create a baseline from a ${report.run.status} run (${report.run.partialReason ?? 'incomplete'})`)
  const findings = report.findings.filter(f => !f.suppressed).map(toBaselineFinding)
  const current = new Set(findings.map(f => f.fingerprint))
  const resolved = new Set(previous?.history.resolved ?? [])
  for (const f of previous?.findings ?? []) if (!current.has(f.fingerprint)) resolved.add(f.fingerprint)
  for (const fp of current) resolved.delete(fp)
  return {
    schema: BASELINE_SCHEMA,
    createdAt: now.toISOString(),
    projectId: report.run.projectId,
    fingerprintVersion: report.run.fingerprintVersion,
    ruleVersions: { ...report.run.ruleVersions },
    scanMode: report.run.scanMode,
    source: { runId: report.run.runId, startedAt: report.run.startedAt, git: report.run.git },
    tested: [...testedKeys(report)].sort(),
    findings: findings.sort((a, b) => a.fingerprint.localeCompare(b.fingerprint)),
    history: { resolved: [...resolved].sort() },
  }
}

export function parseBaseline(raw: unknown): Baseline {
  if (!raw || typeof raw !== 'object') throw new InfraError('baseline is not a JSON object')
  const b = raw as Partial<Baseline>
  if (b.schema !== BASELINE_SCHEMA) throw new InfraError(`unsupported baseline schema ${String(b.schema)}; expected ${BASELINE_SCHEMA}`)
  if (typeof b.projectId !== 'string' || typeof b.fingerprintVersion !== 'string' || !Array.isArray(b.findings) || !Array.isArray(b.tested)) {
    throw new InfraError('baseline is missing projectId, fingerprintVersion, findings or tested')
  }
  for (const f of b.findings) if (!f || typeof f.fingerprint !== 'string' || typeof f.ruleId !== 'string') throw new InfraError('baseline contains a malformed finding')
  return { ...b, history: { resolved: Array.isArray(b.history?.resolved) ? b.history!.resolved : [] } } as Baseline
}

/** Turns a report into a baseline-shaped view so `compare a b` works on two reports. */
export function asBaseline(x: ReportModel | Baseline): Baseline {
  return 'schema' in x && x.schema === BASELINE_SCHEMA ? (x as Baseline) : createBaseline(x as ReportModel)
}

export function compare(base: Baseline, head: ReportModel, labels = { base: 'baseline', head: 'current run' }): Comparison {
  if (base.projectId !== head.run.projectId) throw new InfraError(`baseline belongs to project "${base.projectId}", this run is "${head.run.projectId}"`)
  if (base.fingerprintVersion !== head.run.fingerprintVersion) {
    throw new InfraError(`baseline uses fingerprints ${base.fingerprintVersion}, this run uses ${head.run.fingerprintVersion}; recreate the baseline with this version`)
  }
  const warnings: string[] = []
  for (const [rule, v] of Object.entries(head.run.ruleVersions)) {
    const bv = base.ruleVersions[rule]
    if (bv !== undefined && bv !== v) warnings.push(`${rule} changed from v${bv} to v${v} since the baseline; its new findings may reflect the rule change`)
  }
  const headTested = testedKeys(head)
  const inScope = new Set(head.run.routes)
  const resolvedBefore = new Set(base.history.resolved)
  const baseBy = new Map(base.findings.map(f => [f.fingerprint, f]))
  const entries: CompareEntry[] = []
  const seen = new Set<string>()
  for (const f of head.findings) {
    if (seen.has(f.fingerprint)) continue
    seen.add(f.fingerprint)
    const inBase = baseBy.has(f.fingerprint)
    const state: CompareState = inBase ? 'persistent' : resolvedBefore.has(f.fingerprint) ? 'regressed' : 'new'
    entries.push({
      state,
      fingerprint: f.fingerprint,
      ruleId: f.ruleId,
      title: f.title,
      severity: f.severity,
      confidence: f.confidence,
      route: f.route,
      controlLabel: f.controlLabel,
      suppressed: !!f.suppressed,
      note: state === 'regressed' ? 'was resolved in an earlier baseline and is back' : state === 'new' ? 'not in the baseline' : 'also in the baseline',
    })
  }
  for (const b of base.findings) {
    if (seen.has(b.fingerprint)) continue
    const tested = headTested.has(testedKey(b.route, b.controlKey))
    const routeScanned = inScope.has(b.route) || head.run.routes.some(r => b.route.startsWith(r.replace(/\/$/, '') + '/'))
    const state: CompareState = head.run.status === 'complete' && tested ? 'resolved' : 'unverified'
    const note =
      state === 'resolved'
        ? 'control was tested and the rule no longer fires'
        : !routeScanned
          ? 'route was not in this run’s scope'
          : head.run.status !== 'complete'
            ? 'run was partial'
            : 'control was not tested in this run (excluded, not discovered or incomplete)'
    entries.push({ state, fingerprint: b.fingerprint, ruleId: b.ruleId, title: b.title, severity: b.severity, confidence: b.confidence, route: b.route, controlLabel: b.controlLabel, suppressed: false, note })
  }
  const order: CompareState[] = ['regressed', 'new', 'persistent', 'unverified', 'resolved']
  entries.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || SEVERITY_ORDER.indexOf(b.severity) - SEVERITY_ORDER.indexOf(a.severity))
  const counts: Record<CompareState, number> = { new: 0, persistent: 0, resolved: 0, regressed: 0, unverified: 0 }
  for (const e of entries) counts[e.state]++
  return { baseLabel: labels.base, headLabel: labels.head, entries, counts, warnings }
}

// ---------------------------------------------------------------- policy gate

export interface PolicyOptions {
  failOn: 'none' | 'findings' | 'new-findings'
  minSeverity: Severity
  minConfidence: Confidence
  /** Allowed count before the gate fails (default 0). */
  maxFindings?: number
}

export interface PolicyResult {
  exitCode: 0 | 1 | 2
  violated: boolean
  counted: number
  reasons: string[]
}

export function meetsThreshold(sev: Severity, conf: Confidence, p: Pick<PolicyOptions, 'minSeverity' | 'minConfidence'>): boolean {
  // SEVERITY_ORDER and CONFIDENCE_ORDER are ascending (info → critical, low → high).
  return SEVERITY_ORDER.indexOf(sev) >= SEVERITY_ORDER.indexOf(p.minSeverity) && CONFIDENCE_ORDER.indexOf(conf) >= CONFIDENCE_ORDER.indexOf(p.minConfidence)
}

/** Infrastructure problems take precedence over policy: a partial run is exit 2 whatever the findings. */
export function evaluatePolicy(report: ReportModel, p: PolicyOptions, comparison?: Comparison | null): PolicyResult {
  if (report.run.status !== 'complete') return { exitCode: 2, violated: false, counted: 0, reasons: [`run is ${report.run.status}: ${report.run.partialReason ?? 'incomplete'}`] }
  if (p.failOn === 'none') return { exitCode: 0, violated: false, counted: 0, reasons: [] }
  const max = p.maxFindings ?? 0
  if (p.failOn === 'new-findings') {
    if (!comparison) return { exitCode: 2, violated: false, counted: 0, reasons: ['--fail-on new-findings needs --compare <baseline.json>'] }
    const hits = comparison.entries.filter(e => (e.state === 'new' || e.state === 'regressed') && !e.suppressed && meetsThreshold(e.severity, e.confidence, p))
    const violated = hits.length > max
    return { exitCode: violated ? 1 : 0, violated, counted: hits.length, reasons: violated ? hits.map(h => `${h.state}: ${h.ruleId} ${h.title} · ${h.controlLabel} (${h.route})`) : [] }
  }
  const hits = report.findings.filter(f => !f.suppressed && meetsThreshold(f.severity, f.confidence, p))
  const violated = hits.length > max
  return { exitCode: violated ? 1 : 0, violated, counted: hits.length, reasons: violated ? hits.map(f => `${f.ruleId} ${f.title} · ${f.controlLabel} (${f.route})`) : [] }
}
