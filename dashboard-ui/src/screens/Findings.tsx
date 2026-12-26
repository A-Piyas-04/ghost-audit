import { FileSearch, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { Finding } from '../api'
import type { ScreenProps } from '../App'
import { Badge, Card, CardTitle, Empty, Kv, cx } from '../components/ui'

const SEV = ['critical', 'high', 'medium', 'low', 'info']

export function Findings({ report, scanId }: ScreenProps) {
  const [rule, setRule] = useState('')
  const [sev, setSev] = useState('')
  const [q, setQ] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const findings = report?.findings ?? []
  const rules = useMemo(() => [...new Set(findings.map(f => f.ruleId))].sort(), [findings])
  const shown = findings.filter(f => (!rule || f.ruleId === rule) && (!sev || f.severity === sev) && (!q || `${f.controlLabel} ${f.route} ${f.title} ${f.source?.file ?? ''}`.toLowerCase().includes(q.toLowerCase())))
  const current: Finding | undefined = shown.find(f => f.id === selected) ?? shown[0]

  if (!report) return <p className="text-muted">Loading…</p>
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-baseline gap-2">
        <h1 className="mr-auto text-2xl font-semibold tracking-tight">Findings</h1>
        <span className="font-mono text-xs text-muted">{scanId}</span>
      </div>
      {report.warnings.length > 0 && (
        <ul className="rounded-lg border border-warning/40 bg-warning/10 p-3 text-sm text-warning">
          {report.warnings.map(w => (
            <li key={w}>{w}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2" role="group" aria-label="Filter findings">
        <label className="relative min-w-0 flex-1 basis-56">
          <span className="sr-only">Search findings</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden="true" />
          <input value={q} onChange={e => setQ(e.target.value)} placeholder="Search control, route or file" className="min-h-11 w-full rounded-lg border border-divider bg-surface pr-3 pl-9 text-sm transition-[border-color,box-shadow] focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_25%,transparent)] focus:outline-none" />
        </label>
        <select aria-label="Rule" value={rule} onChange={e => setRule(e.target.value)} className="min-h-11 rounded-lg border border-divider bg-surface px-3 text-sm transition-[border-color,box-shadow] focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_25%,transparent)] focus:outline-none">
          <option value="">All rules</option>
          {rules.map(r => (
            <option key={r}>{r}</option>
          ))}
        </select>
        <select aria-label="Severity" value={sev} onChange={e => setSev(e.target.value)} className="min-h-11 rounded-lg border border-divider bg-surface px-3 text-sm transition-[border-color,box-shadow] focus:border-accent focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--color-accent)_25%,transparent)] focus:outline-none">
          <option value="">All severities</option>
          {SEV.map(s => (
            <option key={s}>{s}</option>
          ))}
        </select>
      </div>

      {findings.length === 0 ? (
        <Empty title="No rule findings in this run">{report.run.scanMode === 'static' ? 'Static scans produce advisories, listed under Coverage.' : 'No rule fired on the tested controls. This does not mean every feature works.'}</Empty>
      ) : shown.length === 0 ? (
        <Empty title="No findings match these filters" />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul className="flex flex-col gap-2" data-testid="finding-list">
            {shown.map(f => (
              <li key={f.id}>
                <button
                  type="button"
                  onClick={() => setSelected(f.id)}
                  aria-pressed={current?.id === f.id}
                  className={cx(
                    'relative w-full min-w-0 overflow-hidden rounded-xl border bg-surface py-3 pr-3 pl-5 text-left transition-[transform,border-color,box-shadow,background-color] duration-200 ease-out-soft hover:-translate-y-0.5 hover:bg-elevated',
                    current?.id === f.id ? 'border-accent/70 bg-elevated shadow-[0_16px_34px_-20px_var(--color-accent)]' : 'border-divider',
                    f.suppressed && 'opacity-70',
                  )}
                >
                  <span aria-hidden="true" className={cx('absolute inset-y-2 left-2 w-[3px] rounded-full', f.severity === 'high' || f.severity === 'critical' ? 'bg-error' : f.severity === 'medium' ? 'bg-warning' : 'bg-muted')} />
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-semibold text-accent">{f.ruleId}</span>
                    <Badge tone={f.severity}>{f.severity}</Badge>
                    <span className="text-xs text-muted">confidence {f.confidence}</span>
                    {f.suppressed && <Badge>suppressed</Badge>}
                  </span>
                  <span className="mt-1 block truncate font-medium">{f.controlLabel}</span>
                  <span className="block truncate font-mono text-xs text-muted">
                    {f.route}
                    {f.source ? ` · ${f.source.file}:${f.source.line}` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {current && (
            <Card data-testid="finding-detail" key={current.id} className="swing-in self-start lg:sticky lg:top-8">
              <CardTitle
                action={
                  <a className="inline-flex min-h-11 items-center gap-1 text-sm text-accent hover:underline" href={`#/evidence?scan=${scanId}&control=${current.controlId}`}>
                    <FileSearch className="h-4 w-4" aria-hidden="true" /> Evidence
                  </a>
                }
              >
                <span className="font-mono text-accent">{current.ruleId}</span> {current.title}
              </CardTitle>
              <div className="mb-4 flex flex-wrap gap-2">
                <Badge tone={current.severity}>{current.severity}</Badge>
                <Badge>confidence {current.confidence}</Badge>
                <Badge>{current.assertion}</Badge>
              </div>
              <p className="mb-5 text-lg leading-snug font-medium text-balance">{current.explanation}</p>
              {current.related.length > 0 && <p className="mb-4 text-sm text-muted">Related on this control: {current.related.map(r => `${r.ruleId} ${r.title}`).join('; ')}</p>}
              <Kv
                items={[
                  ['Control', `${current.controlLabel} (${current.route})`],
                  ['Source', current.source ? <span className="font-mono">{`${current.source.file}:${current.source.line}`}</span> : 'unresolved'],
                  ['Assertion', current.assertion],
                  ['Repair', current.repair],
                  ['Limitations', <ul className="list-disc pl-4">{current.limitations.map(l => <li key={l}>{l}</li>)}</ul>],
                  ['Reproduce', <ol className="list-decimal pl-4">{current.repro.map(s => <li key={s}>{s}</li>)}</ol>],
                  ['Fingerprint', <span className="font-mono text-xs">{current.fingerprint} · rule v{current.ruleVersion}</span>],
                  ...(current.suppressed ? ([['Suppressed', `${current.suppressed.reason} · ${current.suppressed.owner} · until ${current.suppressed.expires}`]] as [string, string][]) : []),
                ]}
              />
            </Card>
          )}
        </div>
      )}
    </div>
  )
}
