import { Activity, FileSearch, Gauge, Layers, ListChecks, Settings as SettingsIcon } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { api, type Report, type ScanRow } from './api'
import { GhostMark, cx } from './components/ui'
import { Coverage } from './screens/Coverage'
import { Evidence } from './screens/Evidence'
import { Findings } from './screens/Findings'
import { Overview } from './screens/Overview'
import { Scans } from './screens/Scans'
import { Settings } from './screens/Settings'

export type Screen = 'overview' | 'scans' | 'findings' | 'evidence' | 'coverage' | 'settings'
const NAV: { id: Screen; label: string; icon: typeof Gauge }[] = [
  { id: 'overview', label: 'Overview', icon: Gauge },
  { id: 'scans', label: 'Scans', icon: Layers },
  { id: 'findings', label: 'Findings', icon: ListChecks },
  { id: 'evidence', label: 'Evidence', icon: FileSearch },
  { id: 'coverage', label: 'Coverage', icon: Activity },
  { id: 'settings', label: 'Settings', icon: SettingsIcon },
]

interface Route {
  screen: Screen
  scan?: string
  control?: string
}

function parseHash(): Route {
  const [screen, query] = location.hash.replace(/^#\/?/, '').split('?')
  const q = new URLSearchParams(query ?? '')
  const s = (NAV.some(n => n.id === screen) ? screen : 'overview') as Screen
  return { screen: s, scan: q.get('scan') ?? undefined, control: q.get('control') ?? undefined }
}

export function go(r: Route) {
  const q = new URLSearchParams()
  if (r.scan) q.set('scan', r.scan)
  if (r.control) q.set('control', r.control)
  location.hash = `#/${r.screen}${q.size ? `?${q}` : ''}`
}

export function App() {
  const [route, setRoute] = useState<Route>(parseHash)
  const [scans, setScans] = useState<ScanRow[] | null>(null)
  const [report, setReport] = useState<{ id: string; report: Report } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const on = () => setRoute(parseHash())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])

  const refreshScans = useCallback(() => {
    api.scans().then(setScans, e => setError((e as Error).message))
  }, [])
  useEffect(refreshScans, [refreshScans])

  const scanId = route.scan ?? scans?.[0]?.id
  useEffect(() => {
    if (!scanId || report?.id === scanId) return
    api.scan(scanId).then(r => setReport({ id: scanId, report: r.report }), e => setError((e as Error).message))
  }, [scanId, report?.id])

  useEffect(() => {
    api.settings().then(s => document.documentElement.classList.toggle('dark', s.theme !== 'light'), () => {})
  }, [])

  const current = report && report.id === scanId ? report.report : null
  const body = useMemo(() => {
    const props = { scans, scanId, report: current, route, refreshScans }
    switch (route.screen) {
      case 'scans':
        return <Scans {...props} />
      case 'findings':
        return <Findings {...props} />
      case 'evidence':
        return <Evidence {...props} />
      case 'coverage':
        return <Coverage {...props} />
      case 'settings':
        return <Settings />
      default:
        return <Overview {...props} />
    }
  }, [route, scans, scanId, current, refreshScans])

  const activeIdx = Math.max(0, NAV.findIndex(n => n.id === route.screen))
  const hrefFor = (id: Screen) => `#/${id}${scanId && id !== 'settings' ? `?scan=${scanId}` : ''}`

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <aside className="hidden w-60 shrink-0 border-r border-divider bg-surface lg:block" aria-label="Primary">
        <div className="sticky top-0 flex h-screen flex-col p-4">
        <div className="mb-8 flex items-center gap-2.5 px-2 pt-1">
          <GhostMark drift />
          <span className="text-lg font-semibold tracking-tight">GhostAudit</span>
        </div>
        <nav className="relative flex flex-col gap-1">
          <span
            aria-hidden="true"
            className="absolute inset-x-0 top-0 h-11 rounded-lg border border-accent/30 bg-accent/12 shadow-[0_10px_24px_-14px_var(--color-accent)] transition-transform duration-300 ease-out-soft"
            style={{ transform: `translateY(${activeIdx * 48}px)` }}
          />
          {NAV.map(n => (
            <a
              key={n.id}
              href={hrefFor(n.id)}
              aria-current={route.screen === n.id ? 'page' : undefined}
              className={cx('relative flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm transition-colors', route.screen === n.id ? 'text-accent' : 'text-muted hover:text-ink')}
            >
              <n.icon className="h-4 w-4" aria-hidden="true" />
              {n.label}
            </a>
          ))}
        </nav>
        {current && (
          <div className="mt-8 rounded-xl border border-divider bg-canvas/60 p-3 text-xs">
            <p className="text-muted">Viewing run</p>
            <p className="mt-1 truncate font-mono text-[11px]">{current.run.runId}</p>
            <p className="mt-1 truncate text-muted">{current.run.project}</p>
          </div>
        )}
        <p className="mt-auto px-2 text-xs leading-relaxed text-muted">Runs on 127.0.0.1 only. Each session needs its own token.</p>
        </div>
      </aside>

      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-divider bg-surface/90 px-4 py-3 backdrop-blur lg:hidden">
        <GhostMark className="h-6 w-6" />
        <span className="font-semibold tracking-tight">GhostAudit</span>
        <span className="ml-auto truncate text-xs text-muted">{NAV.find(n => n.id === route.screen)?.label}</span>
      </header>

      <main className="min-w-0 flex-1 px-4 pt-4 pb-24 sm:px-6 lg:px-10 lg:pt-8 lg:pb-10" id="main">
        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-error/40 bg-error/10 p-3 text-sm text-error">
            {error}
          </div>
        )}
        <div key={route.screen} className="page-enter">
          {body}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-6 border-t border-divider bg-surface/95 backdrop-blur lg:hidden" aria-label="Primary">
        {NAV.map(n => (
          <a
            key={n.id}
            href={hrefFor(n.id)}
            aria-current={route.screen === n.id ? 'page' : undefined}
            aria-label={n.label}
            className={cx('relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[10px] transition-colors', route.screen === n.id ? 'text-accent' : 'text-muted')}
          >
            {route.screen === n.id && <span aria-hidden="true" className="absolute top-0 h-0.5 w-8 rounded-b bg-accent shadow-[0_0_12px_var(--color-accent)]" />}
            <n.icon className={cx('h-5 w-5 transition-transform duration-200', route.screen === n.id && '-translate-y-0.5')} aria-hidden="true" />
            <span className="max-w-full truncate px-0.5">{n.label}</span>
          </a>
        ))}
      </nav>
    </div>
  )
}

export interface ScreenProps {
  scans: ScanRow[] | null
  scanId: string | undefined
  report: Report | null
  route: Route
  refreshScans: () => void
}
