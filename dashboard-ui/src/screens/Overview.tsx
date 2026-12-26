import { CircleStop, Play, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type Overview as OverviewData } from '../api'
import type { ScreenProps } from '../App'
import { go } from '../App'
import { ControlField } from '../components/depth'
import { Badge, Button, Card, CardTitle, Empty, Stat, cx, fmtTime } from '../components/ui'

interface LiveLine {
  seq: number
  text: string
}

export function Overview({ refreshScans, scanId, report }: ScreenProps) {
  const [data, setData] = useState<OverviewData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<{ id: string; lines: LiveLine[]; state: string; n: number; total: number } | null>(null)
  const es = useRef<EventSource | null>(null)

  const load = () => api.overview().then(setData, e => setError((e as Error).message))
  useEffect(() => {
    load()
    return () => es.current?.close()
  }, [])

  const follow = (id: string) => {
    es.current?.close()
    const src = new EventSource('/api/scans/live/events')
    es.current = src
    setLive({ id, lines: [], state: 'running', n: 0, total: 0 })
    const add = (text: string, seq: number) => setLive(l => (l ? { ...l, lines: [...l.lines.slice(-150), { seq, text }] } : l))
    const handler = (type: string) => (e: MessageEvent) => {
      const d = JSON.parse(e.data)
      const seq = Number(e.lastEventId)
      if (type === 'log') add(d.line, seq)
      else if (type === 'attempt') {
        add(`${d.n}/${d.total} ${d.label} → ${d.state}`, seq)
        setLive(l => (l ? { ...l, n: Number(d.n) || l.n, total: Number(d.total) || l.total } : l))
      }
      else if (type === 'phase') add(`· ${d.phase}: ${d.detail}`, seq)
      else if (type === 'finished') {
        setLive(l => (l ? { ...l, state: d.status === 'complete' ? 'complete' : `partial: ${d.partialReason}` } : l))
        src.close()
        load()
        refreshScans()
      } else if (type === 'failed') {
        setLive(l => (l ? { ...l, state: `failed: ${d.error}` } : l))
        src.close()
      } else if (type === 'cancelling') add('cancellation requested; a partial report will be written', seq)
    }
    for (const t of ['log', 'attempt', 'phase', 'finished', 'failed', 'cancelling']) src.addEventListener(t, handler(t) as EventListener)
  }

  const start = async () => {
    setError(null)
    try {
      const { id } = await api.startScan()
      follow(id)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (!data) return error ? <Empty title="Could not load the overview">{error}</Empty> : <p className="text-muted">Loading…</p>
  const latest = data.latest
  const maxTrend = Math.max(1, ...data.trend.map(t => t.findings))
  const running = live?.state === 'running'

  return (
    <div className="mx-auto flex max-w-6xl flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="mr-auto text-2xl font-semibold tracking-tight">Overview</h1>
        <Button variant="ghost" onClick={() => void api.reindex().then(() => (load(), refreshScans()))} aria-label="Re-index report folders">
          <RefreshCw className="h-4 w-4" aria-hidden="true" /> Re-index
        </Button>
        {running ? (
          <Button variant="danger" onClick={() => void api.cancelScan().catch(e => setError((e as Error).message))}>
            <CircleStop className="h-4 w-4" aria-hidden="true" /> Cancel scan
          </Button>
        ) : (
          <Button variant="primary" onClick={start} disabled={!data.config} title={data.config ? `Run a ${data.config.scanMode} scan` : 'Start the dashboard with --config to run scans'}>
            <Play className="h-4 w-4" aria-hidden="true" /> Run scan
          </Button>
        )}
      </div>
      {error && (
        <div role="alert" className="rounded-lg border border-error/40 bg-error/10 p-3 text-sm text-error">
          {error}
        </div>
      )}
      {data.configError && <p className="text-sm text-warning">Config: {data.configError}</p>}

      {live && (
        <Card aria-live="polite" className="overflow-hidden">
          <CardTitle hint={live.total ? `${live.n} of ${live.total} probes` : 'Preparing the browser and the fixture'} action={<Badge tone={running ? 'accent' : live.state === 'complete' ? 'complete' : 'partial'}>{live.state}</Badge>}>
            Live scan {live.id}
          </CardTitle>
          <div className="mb-4 h-2 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
            <div className={cx('h-full rounded-full bg-accent transition-[width] duration-500 ease-out-soft', running && 'sheen')} style={{ width: `${live.total ? Math.max(4, (live.n / live.total) * 100) : running ? 4 : 100}%` }} />
          </div>
          <ol className="max-h-64 overflow-auto rounded-lg border border-divider bg-canvas p-3 font-mono text-xs leading-relaxed text-muted" data-testid="live-log">
            {live.lines.map(l => (
              <li key={l.seq} className="break-words">
                {l.text}
              </li>
            ))}
          </ol>
        </Card>
      )}

      {!latest ? (
        <Empty title="No reports indexed yet">Run a scan from here (with --config) or with the CLI; reports in the configured outDir are picked up automatically.</Empty>
      ) : (
        <>
          <Card className="grid grid-cols-1 items-center gap-6 overflow-hidden lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
            <div className="min-w-0">
              <p className="text-sm text-muted">
                Latest run, {fmtTime(latest.startedAt)}
              </p>
              <p className="mt-2 text-2xl leading-tight font-semibold tracking-tight text-balance sm:text-[28px]">
                {latest.findings === 0
                  ? `No rule fired on ${latest.tested} tested controls.`
                  : `${latest.findings} ${latest.findings === 1 ? 'control needs' : 'controls need'} a look, out of ${latest.tested} tested.`}
              </p>
              <p className="mt-3 max-w-prose text-sm text-muted">
                {latest.scanMode === 'deep'
                  ? 'Deep scan: the fixture was reset and verified before every click, so each result stands on its own.'
                  : latest.scanMode === 'browser'
                    ? 'Browser scan: no server reset between clicks, so results that depend on stored state carry lower confidence.'
                    : 'Static scan: source was read but nothing was clicked.'}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <Badge tone={latest.status}>{latest.status}</Badge>
                <Badge>{latest.scanMode} scan</Badge>
                <Badge>isolation {latest.isolation}</Badge>
              </div>
            </div>
            {report && report.run.runId === latest.runId && report.results.length > 0 ? (
              <ControlField results={report.results} onPick={c => go({ screen: 'evidence', scan: scanId, control: c.id })} />
            ) : (
              <p className="text-sm text-muted">The control field appears once this run's results load.</p>
            )}
          </Card>
          {latest.partialReason && <p className="text-sm text-warning">Partial run: {latest.partialReason}. Untested controls are not evidence.</p>}
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Rule findings" value={latest.findings} hint={latest.suppressed ? `${latest.suppressed} suppressed` : 'active'} tone={latest.findings ? 'error' : 'success'} />
            <Stat label="Tested / discovered" value={`${latest.tested}/${latest.discovered}`} hint={`${latest.scanMode}, isolation ${latest.isolation}`} tone="accent" />
            <Stat label="Advisories" value={latest.advisories} hint="static, not findings" tone="warning" />
            <Stat label="Latest run" value={<Badge tone={latest.status}>{latest.status}</Badge>} hint={fmtTime(latest.startedAt)} tone={latest.status === 'complete' ? 'success' : 'warning'} />
          </div>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardTitle hint="Each bar is one run; open it to see its findings.">Findings per run</CardTitle>
              {data.trend.length < 2 ? (
                <p className="text-sm text-muted">A trend appears after two or more runs.</p>
              ) : (
                <div className="bars flex h-48 items-end gap-3 px-2 pt-4" role="img" aria-label={`Findings over the last ${data.trend.length} runs: ${data.trend.map(t => t.findings).join(', ')}`}>
                  {data.trend.map((t, i) => (
                    <a key={t.runId} href={`#/findings?scan=${t.runId}`} className="group flex min-w-0 flex-1 flex-col items-center gap-2 rounded-md outline-offset-4" title={`${t.runId}: ${t.findings} findings`}>
                      <span className="text-xs text-muted tabular-nums group-hover:text-ink">{t.findings}</span>
                      <div className="bar" style={{ ['--h' as string]: `${Math.max(6, (t.findings / maxTrend) * 130)}px`, ['--c' as string]: t.status === 'complete' ? 'var(--color-accent)' : 'var(--color-warning)', ['--i' as string]: i }}>
                        <span className="b-side" />
                        <span className="b-top" />
                        <span className="b-front" />
                      </div>
                    </a>
                  ))}
                </div>
              )}
            </Card>
            <Card>
              <CardTitle hint="Latest run">By rule</CardTitle>
              {Object.keys(data.byRule).length === 0 ? (
                <p className="text-sm text-muted">No rule fired in the latest run. This does not mean every feature works.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {Object.entries(data.byRule)
                    .sort((a, b) => b[1] - a[1])
                    .map(([rule, n]) => {
                      const top = Math.max(...Object.values(data.byRule))
                      return (
                        <li key={rule}>
                          <a className="group grid grid-cols-[4rem_minmax(0,1fr)_2rem] items-center gap-3 rounded-md py-1" href={`#/findings?scan=${scanId ?? ''}`}>
                            <span className="font-mono text-accent group-hover:underline">{rule}</span>
                            <span className="h-1.5 overflow-hidden rounded-full bg-canvas" aria-hidden="true">
                              <span className="block h-full rounded-full bg-accent/70 transition-[width] duration-700 ease-out-soft" style={{ width: `${(n / top) * 100}%` }} />
                            </span>
                            <span className="text-right tabular-nums">{n}</span>
                          </a>
                        </li>
                      )
                    })}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
