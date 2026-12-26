// Precision / recall aggregation. Empty denominators are reported as N/A.
//   npm run bench:aggregate -- <reviewed.csv>   (uses reviewer_label)
import { readFileSync } from 'node:fs'

export interface Row {
  caseId: string
  run: string
  testId: string
  tested: boolean
  seeded: 'defect' | 'healthy'
  seededRule: string | null
  rule: string | null
  /** Independent reviewer label, when present. */
  label: 'defect' | 'healthy' | 'unsure' | null
}

export interface Metrics {
  tp: number
  fp: number
  fn: number
  tn: number
  excluded: number
  precision: number | 'N/A'
  recall: number | 'N/A'
  ruleMatches: number
  ruleMismatches: string[]
}

const ratio = (a: number, b: number): number | 'N/A' => (b === 0 ? 'N/A' : Math.round((a / b) * 1000) / 1000)

export function aggregate(rows: Row[], source: 'seeded' | 'reviewer'): { overall: Metrics; byRule: Record<string, Metrics> } {
  const make = (): Metrics => ({ tp: 0, fp: 0, fn: 0, tn: 0, excluded: 0, precision: 'N/A', recall: 'N/A', ruleMatches: 0, ruleMismatches: [] })
  const overall = make()
  const byRule: Record<string, Metrics> = {}
  for (const r of rows) {
    const label = source === 'seeded' ? r.seeded : r.label
    const ruleKey = r.rule ?? r.seededRule
    const bucket = ruleKey ? (byRule[ruleKey] ??= make()) : null
    for (const m of [overall, bucket].filter(Boolean) as Metrics[]) {
      if (!r.tested || !label || label === 'unsure') {
        m.excluded++
        continue
      }
      const flagged = r.rule !== null
      if (flagged && label === 'defect') m.tp++
      else if (flagged && label === 'healthy') m.fp++
      else if (!flagged && label === 'defect') m.fn++
      else m.tn++
      if (source === 'seeded' && flagged && label === 'defect') {
        if (r.rule === r.seededRule) m.ruleMatches++
        else m.ruleMismatches.push(`${r.caseId} expected ${r.seededRule} got ${r.rule}`)
      }
    }
  }
  for (const m of [overall, ...Object.values(byRule)]) {
    m.precision = ratio(m.tp, m.tp + m.fp)
    m.recall = ratio(m.tp, m.tp + m.fn)
  }
  return { overall, byRule }
}

export function renderSummary(a: ReturnType<typeof aggregate>, title: string): string {
  const line = (k: string, m: Metrics) => `| ${k} | ${m.tp} | ${m.fp} | ${m.fn} | ${m.tn} | ${m.excluded} | ${m.precision} | ${m.recall} |`
  return [
    `### ${title}`,
    '',
    '| Scope | TP | FP | FN | TN | Excluded | Precision | Recall |',
    '|---|---:|---:|---:|---:|---:|---:|---:|',
    line('All cases', a.overall),
    ...Object.keys(a.byRule)
      .sort()
      .map(k => line(k, a.byRule[k])),
    '',
    a.overall.ruleMismatches.length ? `Rule mismatches: ${a.overall.ruleMismatches.join('; ')}` : `Every true positive fired the seeded rule (${a.overall.ruleMatches}/${a.overall.tp}).`,
    '',
  ].join('\n')
}

function parseCsv(text: string): Record<string, string>[] {
  const lines = text.trim().split(/\r?\n/)
  const split = (l: string) => {
    const out: string[] = []
    let cur = ''
    let q = false
    for (let i = 0; i < l.length; i++) {
      const ch = l[i]
      if (q && ch === '"' && l[i + 1] === '"') {
        cur += '"'
        i++
      } else if (ch === '"') q = !q
      else if (ch === ',' && !q) {
        out.push(cur)
        cur = ''
      } else cur += ch
    }
    out.push(cur)
    return out
  }
  const head = split(lines[0])
  return lines.slice(1).map(l => Object.fromEntries(split(l).map((v, i) => [head[i], v])))
}

if (process.argv[1] && /aggregate\.ts$/.test(process.argv[1])) {
  const file = process.argv[2]
  if (!file) {
    console.error('usage: npm run bench:aggregate -- <reviewed.csv>')
    process.exit(2)
  }
  const rows: Row[] = parseCsv(readFileSync(file, 'utf8')).map(r => ({
    caseId: r.case_id,
    run: r.run,
    testId: r.test_id,
    tested: r.scanner_verdict !== 'NOT TESTED',
    seeded: r.seeded_label as Row['seeded'],
    seededRule: r.seeded_rule || null,
    rule: r.scanner_rule || null,
    label: (['defect', 'healthy', 'unsure'].includes(r.reviewer_label) ? r.reviewer_label : null) as Row['label'],
  }))
  const reviewed = rows.filter(r => r.label).length
  console.log(renderSummary(aggregate(rows, 'reviewer'), `Independent review (${reviewed}/${rows.length} cases labelled)`))
}
