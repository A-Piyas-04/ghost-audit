import type { ScreenProps } from '../App'
import { Card, CardTitle, Empty, Stat } from '../components/ui'

export function Coverage({ report }: ScreenProps) {
  if (!report) return <p className="text-muted">Loading…</p>
  const c = report.coverage
  const byReason = new Map<string, typeof report.exclusions>()
  for (const e of report.exclusions) byReason.set(e.reason, [...(byReason.get(e.reason) ?? []), e])
  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Coverage</h1>
      <Card>
        <CardTitle hint="Each slab is a share of what was discovered. Anything that did not reach the last slab was not tested and is not evidence.">From discovered to tested</CardTitle>
        <div className="slabs flex flex-col gap-6 pb-3">
          {(
            [
              ['Discovered', c.discovered, 'bg-muted/60'],
              ['Eligible to click', c.eligible, 'bg-accent/45'],
              ['Tested', c.tested, 'bg-accent'],
            ] as const
          ).map(([label, n, color], i) => (
            <div key={label} className="slab">
              <div className="mb-1.5 flex items-baseline justify-between gap-3 text-sm">
                <span className="text-muted">{label}</span>
                <span className="font-semibold tabular-nums">{n}</span>
              </div>
              <div className={`slab-face ${color}`} style={{ width: `${c.discovered ? Math.max(3, (n / c.discovered) * 100) : 0}%`, animationDelay: `${i * 120}ms` }} />
            </div>
          ))}
        </div>
      </Card>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Tested / eligible" value={`${c.tested}/${c.eligible}`} hint={`${c.discovered} discovered`} />
        <Stat label="Attempts" value={c.attempts} />
        <Stat label="Evidence unavailable" value={c.unavailable ?? 0} hint="incomplete probes" />
        <Stat label="Bounded" value={c.bounded ?? 0} hint="budget, depth or caps" />
      </div>
      <p className="text-sm text-muted">
        Source: {c.sourceControls} JSX controls indexed; {c.sourceControlsNotSeen} in scanned routes were not reached at runtime. Untested controls are not evidence of anything.
      </p>
      <Card>
        <CardTitle>Skipped controls ({report.exclusions.length})</CardTitle>
        {report.exclusions.length === 0 ? (
          <p className="text-sm text-muted">No controls were skipped.</p>
        ) : (
          <div className="flex flex-col gap-4">
            {[...byReason.entries()].map(([reason, list]) => (
              <section key={reason}>
                <h3 className="mb-1 font-mono text-sm text-accent">
                  {reason} · {list.length}
                </h3>
                <ul className="flex flex-col gap-1 text-sm">
                  {list.map((e, i) => (
                    <li key={i} className="grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                      <span className="truncate">
                        {e.label} <span className="font-mono text-xs text-muted">{e.route}</span>
                      </span>
                      <span className="text-muted">{e.detail}</span>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        )}
      </Card>
      <Card>
        <CardTitle>Static advisories ({report.advisories.length})</CardTitle>
        {report.advisories.length === 0 ? (
          <Empty title="No advisories" />
        ) : (
          <ul className="flex flex-col gap-1 text-sm">
            {report.advisories.map(a => (
              <li key={a.id} className="grid grid-cols-1 gap-x-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <span className="truncate font-mono text-xs">
                  {a.file}:{a.line}
                </span>
                <span>
                  {a.label ?? 'control'} — {a.reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  )
}
