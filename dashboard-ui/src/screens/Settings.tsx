import { Moon, Sun } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, type Settings as SettingsData } from '../api'
import { Button, Card, CardTitle, Empty, Kv } from '../components/ui'

export function Settings() {
  const [s, setS] = useState<SettingsData | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    api.settings().then(setS, e => setError((e as Error).message))
  }, [])
  if (!s) return error ? <Empty title="Could not load settings">{error}</Empty> : <p className="text-muted">Loading…</p>
  const toggle = async () => {
    const next = s.theme === 'dark' ? 'light' : 'dark'
    await api.setTheme(next)
    document.documentElement.classList.toggle('dark', next === 'dark')
    setS({ ...s, theme: next })
  }
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <Card>
        <CardTitle>Appearance</CardTitle>
        <Button onClick={toggle} aria-label={`Switch to ${s.theme === 'dark' ? 'light' : 'dark'} theme`}>
          {s.theme === 'dark' ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          {s.theme === 'dark' ? 'Light theme' : 'Dark theme'}
        </Button>
      </Card>
      <Card>
        <CardTitle>Scan configuration (read-only)</CardTitle>
        {s.config ? (
          <Kv
            items={[
              ['File', <span className="font-mono text-xs">{s.config.file}</span>],
              ['Project', `${s.config.project} (${s.config.projectId})`],
              ['Scan mode', s.config.scanMode],
              ['Origin', <span className="font-mono">{s.config.origin}</span>],
              ['Routes', s.config.routes.join(', ')],
              ['Adapter', s.config.adapter],
              ['Policy', <span className="font-mono text-xs">{JSON.stringify(s.config.policy)}</span>],
              ['Exploration', <span className="font-mono text-xs">{JSON.stringify(s.config.explore)}</span>],
              ['Expectations', String(s.config.expectations)],
            ]}
          />
        ) : (
          <p className="text-sm text-muted">{s.configError ?? 'No config loaded. Start with ghostaudit dashboard --config ghost.config.json to run scans from here.'}</p>
        )}
        <p className="mt-3 text-xs text-muted">The dashboard never edits ghost.config.json; change scan settings in the file and review them in version control.</p>
      </Card>
      <Card>
        <CardTitle>Data and integrations</CardTitle>
        <Kv
          items={[
            ['Index', <span className="font-mono text-xs">{s.dataDir}</span>],
            ['Notifications', s.notifications],
          ]}
        />
      </Card>
    </div>
  )
}
