// SARIF 2.1.0 export for code-scanning tools. Locations point at the owning
// source file and line when the control was matched; otherwise at the route.
import type { ReportModel, Severity } from '../model.ts'
import { RULES } from '../rules/registry.ts'

export const SARIF_SCHEMA = 'https://json.schemastore.org/sarif-2.1.0.json'

const LEVEL: Record<Severity, 'error' | 'warning' | 'note'> = { critical: 'error', high: 'error', medium: 'warning', low: 'note', info: 'note' }
const SECURITY_SEVERITY: Record<Severity, string> = { critical: '9.0', high: '7.0', medium: '5.0', low: '3.0', info: '1.0' }

export function renderSarif(report: ReportModel, opts: { srcRootPrefix?: string } = {}): object {
  const prefix = opts.srcRootPrefix ? opts.srcRootPrefix.replace(/\\/g, '/').replace(/\/?$/, '/') : ''
  const rules = RULES.map(r => ({
    id: r.id,
    name: r.name,
    shortDescription: { text: r.title },
    fullDescription: { text: r.shortDescription },
    help: { text: r.repair },
    defaultConfiguration: { level: LEVEL[r.severity] },
    properties: { 'rule-version': r.version, precedence: r.precedence, tags: ['ghostaudit', 'ui-behaviour'] },
  }))
  const ruleIndex = new Map(rules.map((r, i) => [r.id, i]))
  const results = report.findings.map(f => {
    const loc = f.source
      ? { physicalLocation: { artifactLocation: { uri: prefix + f.source.file.replace(/\\/g, '/'), uriBaseId: '%SRCROOT%' }, region: { startLine: Math.max(1, f.source.line) } } }
      : { logicalLocations: [{ name: f.route, kind: 'route' }] }
    const res: Record<string, unknown> = {
      ruleId: f.ruleId,
      ruleIndex: ruleIndex.get(f.ruleId) ?? -1,
      level: LEVEL[f.severity],
      message: { text: `${f.title}: ${f.controlLabel} on ${f.route}. ${f.explanation}` },
      locations: [loc],
      partialFingerprints: { ghostauditFingerprint: f.fingerprint },
      properties: { severity: f.severity, confidence: f.confidence, assertion: f.assertion, route: f.route, 'security-severity': SECURITY_SEVERITY[f.severity], limitations: f.limitations },
    }
    if (f.suppressed) res.suppressions = [{ kind: 'external', status: 'accepted', justification: `${f.suppressed.reason} (owner ${f.suppressed.owner}, expires ${f.suppressed.expires})` }]
    return res
  })
  return {
    $schema: SARIF_SCHEMA,
    version: '2.1.0',
    runs: [
      {
        tool: { driver: { name: 'GhostAudit', semanticVersion: report.run.scannerVersion, rules } },
        automationDetails: { id: `ghostaudit/${report.run.projectId}/${report.run.scanMode}/${report.run.runId}` },
        invocations: [{ executionSuccessful: report.run.status === 'complete', ...(report.run.partialReason ? { toolExecutionNotifications: [{ level: 'error', message: { text: report.run.partialReason } }] } : {}) }],
        originalUriBaseIds: { '%SRCROOT%': { description: { text: 'Repository root' } } },
        results,
      },
    ],
  }
}
