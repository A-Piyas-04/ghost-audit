// Pull-request comment renderer. Dry run only: GhostAudit prints the body; a
// workflow step (with its own token and permissions) decides whether to post it.
import type { Comparison } from '../compare.ts'
import { renderMarkdown } from '../export/markdown.ts'
import type { ReportModel } from '../model.ts'
import { explainRepair } from './repair.ts'

export const PR_MARKER = '<!-- ghostaudit:pr-comment -->'

export function renderPrComment(report: ReportModel, comparison: Comparison | null, opts: { reportUrl?: string } = {}): string {
  const md = renderMarkdown(report, comparison, { reportLink: opts.reportUrl, maxRows: 15 })
  const focus = comparison ? report.findings.filter(f => comparison.entries.some(e => (e.state === 'new' || e.state === 'regressed') && e.fingerprint === f.fingerprint)) : report.findings.filter(f => !f.suppressed)
  const details = focus
    .slice(0, 5)
    .map(f => `<details><summary>${f.ruleId} · ${escapeMd(f.controlLabel)}</summary>\n\n${explainRepair(f).map((s, i) => `${i + 1}. ${escapeMd(s)}`).join('\n')}\n\n</details>`)
    .join('\n')
  return `${PR_MARKER}\n${md}${details ? `\n#### How to fix\n\n${details}\n` : ''}`
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
const escapeMd = (s: string) => escapeHtml(s).replace(/@/g, '@\u200b')
