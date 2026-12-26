// npm run bench: builds the review sheet from real reports.
//   default: uses the reports named in manifest.json (written by npm run verify)
//   --fresh: re-runs every scan first (demo broken/fixed, Taskpad deep/browser)
// Output: benchmarks/out/review.csv (reviewer columns empty, plus seeded labels)
//         benchmarks/out/results.json and benchmarks/out/summary.md via aggregate.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { REPO_ROOT } from '../src/fixture/harness.ts'
import { runDemoAudit } from '../src/fixture/demoAudit.ts'
import { runTaskpadAudit } from '../src/fixture/taskpad.ts'
import type { ReportModel } from '../src/model.ts'
import { loadReport } from '../src/report/load.ts'
import { aggregate, renderSummary, type Row } from './aggregate.ts'

interface Manifest {
  runs: { id: string; report: string; fresh: { kind: 'demo'; variant: 'broken' | 'fixed' } | { kind: 'taskpad'; mode: 'deep' | 'browser' } }[]
  cases: { run: string; testId: string; seeded: 'defect' | 'healthy'; rule?: string }[]
}

const csvCell = (v: unknown) => {
  const s = String(v ?? '')
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

async function main() {
  const fresh = process.argv.includes('--fresh')
  const manifest = JSON.parse(readFileSync(path.join(REPO_ROOT, 'benchmarks', 'manifest.json'), 'utf8')) as Manifest
  const out = path.join(REPO_ROOT, 'benchmarks', 'out')
  mkdirSync(out, { recursive: true })
  const reports = new Map<string, ReportModel>()
  for (const run of manifest.runs) {
    if (fresh) {
      const f = run.fresh
      const res = f.kind === 'demo' ? await runDemoAudit({ variant: f.variant, port: 3417, reverse: false }) : await runTaskpadAudit({ mode: f.mode })
      reports.set(run.id, res.report)
    } else {
      const p = path.join(REPO_ROOT, run.report)
      if (!existsSync(path.join(p, 'report.json'))) throw new Error(`${run.report} missing: run npm run verify first, or pass --fresh`)
      reports.set(run.id, loadReport(p))
    }
  }
  const rows: Row[] = []
  const csv = ['case_id,run,route,control,test_id,seeded_label,seeded_rule,scanner_rule,scanner_confidence,scanner_verdict,reviewer_label,reviewer,notes']
  manifest.cases.forEach((c, i) => {
    const r = reports.get(c.run)!
    const result = r.results.find(x => x.locator.testId === c.testId)
    const finding = result ? r.findings.find(f => f.controlId === result.id && !f.suppressed) : undefined
    const row: Row = { caseId: `B${String(i + 1).padStart(3, '0')}`, run: c.run, testId: c.testId, tested: !!result && result.attempts.some(a => a.complete), seeded: c.seeded, seededRule: c.rule ?? null, rule: finding?.ruleId ?? null, label: null }
    rows.push(row)
    csv.push([row.caseId, c.run, result?.route ?? '', result?.label ?? '', c.testId, c.seeded, c.rule ?? '', finding?.ruleId ?? '', finding?.confidence ?? '', result?.verdict ?? 'NOT TESTED', '', '', ''].map(csvCell).join(','))
  })
  writeFileSync(path.join(out, 'review.csv'), csv.join('\n') + '\n')
  const seeded = aggregate(rows, 'seeded')
  writeFileSync(path.join(out, 'results.json'), JSON.stringify({ generatedAt: new Date().toISOString(), source: fresh ? 'fresh scans' : 'verify-artifacts reports', reports: Object.fromEntries([...reports].map(([k, v]) => [k, v.run.runId])), seeded }, null, 2))
  writeFileSync(path.join(out, 'summary.md'), renderSummary(seeded, 'Seeded agreement (author labels; not an independent review)'))
  console.log(renderSummary(seeded, 'Seeded agreement (author labels; not an independent review)'))
  console.log(`review sheet: ${path.join(out, 'review.csv')} (fill reviewer_label with defect | healthy | unsure, then: npm run bench:aggregate -- benchmarks/out/review.csv)`)
}

main().catch(e => {
  console.error(e)
  process.exit(2)
})
