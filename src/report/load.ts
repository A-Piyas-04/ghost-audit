// Loads a report from a run directory or report.json, migrating v1 in memory
// and recomputing its findings from stored evidence with the current rules.
import { existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { DEFAULT_FAILURE_PATTERNS, DEFAULT_SUCCESS_PATTERNS, evaluateFindings } from '../rules/evaluate.ts'
import { RULE_VERSIONS } from '../rules/registry.ts'
import type { ReportModel } from '../model.ts'
import { ReportFormatError, readReportFile } from './reader.ts'

export function resolveReportPath(p: string): string {
  const abs = path.resolve(p)
  if (existsSync(abs) && statSync(abs).isDirectory()) return path.join(abs, 'report.json')
  return abs
}

export function recomputeFindings(r: ReportModel): void {
  const ev = evaluateFindings(r.results, {
    projectId: r.run.projectId,
    expectations: [],
    scanMode: r.run.scanMode,
    isolation: r.run.isolation,
    settings: { loadingDeadlineMs: 1000, windowMs: r.run.timing.windowMs, successPatterns: DEFAULT_SUCCESS_PATTERNS, failurePatterns: DEFAULT_FAILURE_PATTERNS },
  })
  r.findings = ev.findings
  r.ruleTrace = ev.trace
  r.run.ruleVersions = { ...RULE_VERSIONS }
  r.warnings.push(...ev.warnings)
}

export function loadReport(p: string): ReportModel {
  const file = resolveReportPath(p)
  if (!existsSync(file)) throw new ReportFormatError(`no report at ${file}`)
  return readReportFile(file, { recomputeV1Findings: recomputeFindings })
}
