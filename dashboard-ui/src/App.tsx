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

  return (
    <div className="flex min-h-full flex-col lg:flex-row">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-divider bg-surface p-4 lg:flex" aria-label="Primary">
        <div className="mb-6 flex items-center gap-2 px-2">
          <GhostMark />
          <span className="text-lg font-semibold">GhostAudit</span>
        </div>
        <nav className="flex flex-col gap-1">
          {NAV.map(n => (
            <a
              key={n.id}
              href={`#/${n.id}${scanId && n.id !== 'settings' ? `?scan=${scanId}` : ''}`}
              aria-current={route.screen === n.id ? 'page' : undefined}
              className={cx('flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm', route.screen === n.id ? 'bg-accent/15 text-accent' : 'text-muted hover:bg-elevated hover:text-ink')}
            >
              <n.icon className="h-4 w-4" aria-hidden="true" />
              {n.label}
            </a>
          ))}
        </nav>
        <p className="mt-auto px-2 text-xs text-muted">Loopback only · session token required</p>
      </aside>

      <header className="sticky top-0 z-10 flex items-center gap-2 border-b border-divider bg-surface/95 px-4 py-3 backdrop-blur lg:hidden">
        <GhostMark className="h-6 w-6" />
        <span className="font-semibold">GhostAudit</span>
        <span className="ml-auto truncate text-xs text-muted">{NAV.find(n => n.id === route.screen)?.label}</span>
      </header>

      <main className="min-w-0 flex-1 px-4 pt-4 pb-24 sm:px-6 lg:px-8 lg:pt-8 lg:pb-8" id="main">
        {error && (
          <div role="alert" className="mb-4 rounded-lg border border-error/40 bg-error/10 p-3 text-sm text-error">
            {error}
          </div>
        )}
        {body}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-10 grid grid-cols-6 border-t border-divider bg-surface lg:hidden" aria-label="Primary">
        {NAV.map(n => (
          <a
            key={n.id}
            href={`#/${n.id}${scanId && n.id !== 'settings' ? `?scan=${scanId}` : ''}`}
            aria-current={route.screen === n.id ? 'page' : undefined}
            aria-label={n.label}
            className={cx('flex min-h-14 flex-col items-center justify-center gap-0.5 text-[10px]', route.screen === n.id ? 'text-accent' : 'text-muted')}
          >
            <n.icon className="h-5 w-5" aria-hidden="true" />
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
