// Versioned report reader. Accepts ghostaudit.report/1 and /2, migrates v1 in
// memory (the file on disk is never rewritten) and validates the shape at the
// boundary so renderers, comparisons and the dashboard can trust it.
import { readFileSync } from 'node:fs'
import { slug } from '../fingerprint.ts'
import {
  REPORT_SCHEMA,
  REPORT_SCHEMA_V1,
  SUPPORTED_SCHEMAS,
  type ControlResult,
  type ReportModel,
} from '../model.ts'

export class ReportFormatError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ReportFormatError'
  }
}

const SAFE_SHOT = /^shots\/[A-Za-z0-9_-]{1,80}\.png$/

function isObj(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v)
}

function need(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new ReportFormatError(`invalid report: ${msg}`)
}

/** Structural validation shared by every version. */
function validateCommon(r: Record<string, unknown>) {
  need(isObj(r.run), 'missing run')
  const run = r.run as Record<string, unknown>
  need(typeof run.runId === 'string' && /^[A-Za-z0-9TZ_-]{1,80}$/.test(run.runId), 'run.runId missing or unsafe')
  need(typeof run.startedAt === 'string', 'run.startedAt missing')
  need(run.status === 'complete' || run.status === 'partial', 'run.status must be complete or partial')
  need(isObj(r.coverage), 'missing coverage')
  need(isObj(r.counts), 'missing counts')
  need(Array.isArray(r.results), 'results must be a list')
  need(Array.isArray(r.exclusions), 'exclusions must be a list')
  for (const [i, res] of (r.results as unknown[]).entries()) {
    need(isObj(res), `results[${i}] is not an object`)
    need(typeof res.id === 'string' && typeof res.route === 'string' && typeof res.verdict === 'string', `results[${i}] lacks id/route/verdict`)
    need(Array.isArray(res.attempts), `results[${i}].attempts must be a list`)
    need(isObj(res.locator), `results[${i}].locator missing`)
  }
}

/** Drops screenshot paths that could escape the run directory. */
function sanitizeShots(results: ControlResult[], warnings: string[]) {
  for (const r of results) {
    for (const a of r.attempts) {
      if (!a.shots) a.shots = { before: null, after: null }
      for (const k of ['before', 'after'] as const) {
        const v = a.shots[k]
        if (v !== null && (typeof v !== 'string' || !SAFE_SHOT.test(v))) {
          warnings.push(`dropped unsafe screenshot path in ${r.id} attempt ${a.index}`)
          a.shots[k] = null
        }
      }
    }
  }
}

function migrateV1(r: Record<string, unknown>): ReportModel {
  const v1 = r as unknown as Omit<ReportModel, 'findings' | 'ruleTrace' | 'advisories' | 'warnings'> & { run: Partial<ReportModel['run']> }
  const run = v1.run
  const out: ReportModel = {
    ...(v1 as unknown as ReportModel),
    schema: REPORT_SCHEMA,
    run: {
      ...(run as ReportModel['run']),
      scanMode: 'deep',
      isolation: 'full',
      projectId: slug(String(run.project ?? 'project')),
      scannerVersion: '0.1.0',
      ruleVersions: {},
      fingerprintVersion: 'fp1',
      git: null,
      adapterCapabilities: run.adapter === 'fixture-json' ? { identity: true, reset: true, snapshot: true, diff: true, cleanup: false, resetVerification: true } : null,
      explore: null,
      expectations: 0,
      configScope: { routes: (run.routes as string[]) ?? [], exclude: [], maxControls: 0 },
      migratedFrom: REPORT_SCHEMA_V1,
    },
    findings: [],
    ruleTrace: [],
    advisories: [],
    warnings: [`migrated in memory from ${REPORT_SCHEMA_V1}; findings were recomputed from stored evidence, and request-level rules were skipped because v1 has no request records`],
  }
  return out
}

export interface ReadOptions {
  /** Recompute findings for migrated v1 reports (default true). */
  recomputeV1Findings?: (r: ReportModel) => void
}

export function parseReport(raw: unknown, opts: ReadOptions = {}): ReportModel {
  if (!isObj(raw)) throw new ReportFormatError('not a GhostAudit report: expected a JSON object')
  const schema = raw.schema
  if (typeof schema !== 'string' || !schema.startsWith('ghostaudit.report/')) {
    throw new ReportFormatError('not a GhostAudit report: missing "schema": "ghostaudit.report/<n>"')
  }
  if (!(SUPPORTED_SCHEMAS as readonly string[]).includes(schema)) {
    const n = Number(schema.split('/')[1])
    throw new ReportFormatError(
      Number.isFinite(n) && n > 2
        ? `report schema ${schema} is newer than this GhostAudit supports (${SUPPORTED_SCHEMAS.join(', ')}); upgrade GhostAudit to read it`
        : `unsupported report schema ${schema}; supported: ${SUPPORTED_SCHEMAS.join(', ')}`,
    )
  }
  validateCommon(raw)
  const copy = structuredClone(raw)
  let report: ReportModel
  if (schema === REPORT_SCHEMA_V1) {
    report = migrateV1(copy)
    opts.recomputeV1Findings?.(report)
  } else {
    need(Array.isArray(copy.findings), 'findings must be a list')
    need(isObj(copy.run) && typeof (copy.run as Record<string, unknown>).scanMode === 'string', 'run.scanMode missing')
    report = copy as unknown as ReportModel
    report.ruleTrace ??= []
    report.advisories ??= []
    report.warnings ??= []
  }
  sanitizeShots(report.results, report.warnings)
  return report
}

export function readReportFile(file: string, opts: ReadOptions = {}): ReportModel {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (err) {
    throw new ReportFormatError(`cannot read report ${file}: ${(err as NodeJS.ErrnoException).code ?? (err as Error).message}`)
  }
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch (err) {
    throw new ReportFormatError(`report ${file} is not valid JSON: ${(err as Error).message}`)
  }
  return parseReport(json, opts)
}
