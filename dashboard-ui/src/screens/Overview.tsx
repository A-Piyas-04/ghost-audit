import { CircleStop, Play, RefreshCw } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, type Overview as OverviewData } from '../api'
import type { ScreenProps } from '../App'
import { Badge, Button, Card, CardTitle, Empty, Stat, fmtTime } from '../components/ui'

interface LiveLine {
  seq: number
  text: string
}

export function Overview({ refreshScans, scanId }: ScreenProps) {
  const [data, setData] = useState<OverviewData | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [live, setLive] = useState<{ id: string; lines: LiveLine[]; state: string } | null>(null)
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
    setLive({ id, lines: [], state: 'running' })
    const add = (text: string, seq: number) => setLive(l => (l ? { ...l, lines: [...l.lines.slice(-150), { seq, text }] } : l))
    const handler = (type: string) => (e: MessageEvent) => {
      const d = JSON.parse(e.data)
      const seq = Number(e.lastEventId)
      if (type === 'log') add(d.line, seq)
      else if (type === 'attempt') add(`${d.n}/${d.total} ${d.label} → ${d.state}`, seq)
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
        <h1 className="mr-auto text-2xl font-semibold">Overview</h1>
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
        <Card aria-live="polite">
          <CardTitle action={<Badge tone={running ? 'accent' : live.state === 'complete' ? 'complete' : 'partial'}>{live.state}</Badge>}>Live scan {live.id}</CardTitle>
          <ol className="max-h-64 overflow-auto font-mono text-xs leading-relaxed text-muted" data-testid="live-log">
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
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Rule findings" value={latest.findings} hint={latest.suppressed ? `${latest.suppressed} suppressed` : 'active'} />
            <Stat label="Tested / discovered" value={`${latest.tested}/${latest.discovered}`} hint={`${latest.scanMode} · isolation ${latest.isolation}`} />
            <Stat label="Advisories" value={latest.advisories} hint="static, not findings" />
            <Stat label="Latest run" value={<Badge tone={latest.status}>{latest.status}</Badge>} hint={fmtTime(latest.startedAt)} />
          </div>
          {latest.partialReason && <p className="text-sm text-warning">Partial run: {latest.partialReason}. Untested controls are not evidence.</p>}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardTitle>Findings per run</CardTitle>
              {data.trend.length < 2 ? (
                <p className="text-sm text-muted">A trend appears after two or more runs.</p>
              ) : (
                <div className="flex h-40 items-end gap-2" role="img" aria-label={`Findings over the last ${data.trend.length} runs: ${data.trend.map(t => t.findings).join(', ')}`}>
                  {data.trend.map(t => (
                    <a key={t.runId} href={`#/findings?scan=${t.runId}`} className="group flex min-w-0 flex-1 flex-col items-center gap-1" title={`${t.runId}: ${t.findings} findings`}>
                      <span className="text-xs tabular-nums text-muted">{t.findings}</span>
                      <span className={`w-full rounded-t ${t.status === 'complete' ? 'bg-accent/70 group-hover:bg-accent' : 'bg-warning/60'}`} style={{ height: `${Math.max(4, (t.findings / maxTrend) * 120)}px` }} />
                    </a>
                  ))}
                </div>
              )}
            </Card>
            <Card>
              <CardTitle>By rule (latest)</CardTitle>
              {Object.keys(data.byRule).length === 0 ? (
                <p className="text-sm text-muted">No rule fired in the latest run. This does not mean every feature works.</p>
              ) : (
                <ul className="flex flex-col gap-2 text-sm">
                  {Object.entries(data.byRule)
                    .sort((a, b) => b[1] - a[1])
                    .map(([rule, n]) => (
                      <li key={rule} className="flex items-center justify-between gap-2">
                        <a className="font-mono text-accent hover:underline" href={`#/findings?scan=${scanId ?? ''}`}>
                          {rule}
                        </a>
                        <span className="tabular-nums">{n}</span>
                      </li>
                    ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  )
}
