// Markdown summary for CI step summaries, PR comments and quick reading.
// Every number comes from the report model or the comparison.
import type { Comparison } from '../compare.ts'
import { HEADLINE_VERDICTS, type ReportModel } from '../model.ts'

const cell = (s: unknown) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ').replace(/[<>]/g, c => (c === '<' ? '&lt;' : '&gt;')).replace(/@/g, '@\u200b') // app text never @-mentions anyone

export function renderMarkdown(report: ReportModel, comparison?: Comparison | null, opts: { reportLink?: string; maxRows?: number } = {}): string {
  const r = report.run
  const max = opts.maxRows ?? 25
  const active = report.findings.filter(f => !f.suppressed)
  const lines: string[] = []
  lines.push(`## GhostAudit · ${cell(r.project)}`)
  lines.push('')
  lines.push(`**${r.status === 'complete' ? 'Complete' : 'Partial'}** ${r.scanMode} scan · isolation ${r.isolation} · run \`${r.runId}\`${r.git?.revision ? ` · commit \`${r.git.revision.slice(0, 12)}\`` : ''}`)
  if (r.partialReason) lines.push(`\n> **Partial run:** ${cell(r.partialReason)}. Untested controls are not evidence of anything.`)
  lines.push('')
  const c = report.coverage
  if (r.scanMode === 'static') {
    lines.push(`Static scan: ${c.sourceControls} source controls indexed, ${report.advisories.length} advisories. No browser was started; advisories are not findings.`)
  } else {
    const flagged = HEADLINE_VERDICTS.reduce((n, v) => n + report.counts[v], 0)
    lines.push(`Tested **${c.tested}** of ${c.discovered} discovered controls (${c.attempts} attempts, ${c.skipped} skipped, ${c.inconclusive} inconclusive). Rule findings: **${active.length}**${report.findings.length - active.length ? ` (+${report.findings.length - active.length} suppressed)` : ''}. Flagged verdicts: ${flagged}.`)
  }
  if (comparison) {
    const k = comparison.counts
    lines.push('')
    lines.push(`### Compared with ${cell(comparison.baseLabel)}`)
    lines.push('')
    lines.push(`| New | Regressed | Persistent | Resolved | Unverified |`)
    lines.push(`|---:|---:|---:|---:|---:|`)
    lines.push(`| ${k.new} | ${k.regressed} | ${k.persistent} | ${k.resolved} | ${k.unverified} |`)
    const shown = comparison.entries.filter(e => e.state !== 'persistent' || comparison.entries.length <= max).slice(0, max)
    if (shown.length) {
      lines.push('')
      lines.push('| State | Rule | Severity | Control | Route | Note |')
      lines.push('|---|---|---|---|---|---|')
      for (const e of shown) lines.push(`| ${e.state}${e.suppressed ? ' (suppressed)' : ''} | ${e.ruleId} | ${e.severity} | ${cell(e.controlLabel)} | \`${cell(e.route)}\` | ${cell(e.note)} |`)
      if (comparison.entries.length > shown.length) lines.push(`\n_${comparison.entries.length - shown.length} more entries in the JSON comparison._`)
    }
    for (const w of comparison.warnings) lines.push(`\n> ${cell(w)}`)
  } else if (report.findings.length) {
    lines.push('')
    lines.push('| Rule | Severity | Confidence | Control | Location | Explanation |')
    lines.push('|---|---|---|---|---|---|')
    for (const f of report.findings.slice(0, max)) {
      lines.push(`| ${f.ruleId}${f.suppressed ? ' (suppressed)' : ''} | ${f.severity} | ${f.confidence} | ${cell(f.controlLabel)} | \`${cell(f.source ? `${f.source.file}:${f.source.line}` : f.route)}\` | ${cell(f.explanation)} |`)
    }
    if (report.findings.length > max) lines.push(`\n_${report.findings.length - max} more findings in report.json._`)
  }
  if (report.warnings.length) {
    lines.push('')
    for (const w of report.warnings) lines.push(`> ⚠ ${cell(w)}`)
  }
  if (opts.reportLink) lines.push(`\n[Open the full report](${opts.reportLink})`)
  lines.push('')
  lines.push(`<sub>Findings are deterministic rule results over recorded evidence. A clean run does not mean every feature works.</sub>`)
  return lines.join('\n') + '\n'
}
