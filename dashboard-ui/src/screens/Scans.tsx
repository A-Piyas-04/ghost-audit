import type { ScreenProps } from '../App'
import { Badge, Card, Empty, fmtTime } from '../components/ui'

export function Scans({ scans, scanId }: ScreenProps) {
  if (!scans) return <p className="text-muted">Loading…</p>
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Scans</h1>
      {scans.length === 0 ? (
        <Empty title="No scans yet">Reports written by the CLI to the configured outDir appear here.</Empty>
      ) : (
        <Card className="overflow-hidden p-0 sm:p-0">
          <ul className="divide-y divide-divider" data-testid="scan-list">
            {scans.map(s => (
              <li key={s.id}>
                <a href={`#/findings?scan=${s.id}`} aria-current={s.id === scanId ? 'true' : undefined} className={`relative grid min-h-14 grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 transition-[background-color,transform] duration-200 ease-out-soft hover:bg-elevated md:grid-cols-[minmax(0,1.4fr)_repeat(4,minmax(0,1fr))] md:hover:translate-x-1 ${s.id === scanId ? 'bg-accent/8 before:absolute before:inset-y-2 before:left-0 before:w-[3px] before:rounded-r before:bg-accent' : ''}`}>
                  <span className="min-w-0">
                    <span className="block truncate font-mono text-sm">{s.runId}</span>
                    <span className="block truncate text-xs text-muted">{s.project}</span>
                  </span>
                  <span className="justify-self-end md:justify-self-start">
                    <Badge tone={s.status}>{s.status}</Badge>
                  </span>
                  <span className="text-xs text-muted md:text-sm">
                    {s.scanMode} · {s.isolation}
                  </span>
                  <span className="text-xs md:text-sm">
                    <span className="tabular-nums">{s.findings}</span> findings · {s.tested}/{s.discovered} tested
                  </span>
                  <span className="col-span-2 text-xs text-muted md:col-span-1 md:text-sm">{fmtTime(s.startedAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  )
}
