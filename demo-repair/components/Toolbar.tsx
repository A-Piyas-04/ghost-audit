'use client'
import Link from 'next/link'
import { useState } from 'react'
import { integration } from '../lib/integrations'
import type { Task } from '../lib/types'

const SAMPLE_CSV = 'title,assignee,status,due\n"Example task",Alex,todo,2027-02-01\n'

export function Toolbar({ tasks }: { tasks: Task[] }) {
  const [syncState, setSyncState] = useState<string | null>(null)

  async function syncTasks() {
    if (!integration.enabled) return
    setSyncState('Syncing…')
    const res = await fetch('/api/sync', { method: 'POST' })
    const body = (await res.json()) as { synced: number }
    setSyncState(`Synced ${body.synced} tasks`)
  }

  function exportCsv() {
    const header = 'id,title,assignee,status,due'
    const rows = tasks.map(t => [t.id, t.title, t.assignee, t.status, t.due].map(v => '"' + String(v).replace(/"/g, '""') + '"').join(','))
    const blob = new Blob([[header, ...rows].join('\n') + '\n'], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'tasks.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  function downloadSample() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'task-import-sample.csv'
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  return (
    <div className="toolbar" role="toolbar" aria-label="Board actions">
      <div className="toolbar-group">
        <button type="button" className="btn" data-testid="toolbar-sync" onClick={syncTasks}>
          Sync tasks
        </button>
        <button type="button" className="btn" data-testid="toolbar-export" onClick={exportCsv}>
          Export CSV
        </button>
        <button type="button" className="btn" data-testid="toolbar-sample" onClick={downloadSample}>
          Download sample
        </button>
      </div>
      <div className="toolbar-group">
        <span className="muted small" aria-live="polite">
          {syncState ?? `${tasks.length} tasks`}
        </span>
        <button type="button" className="btn" data-testid="toolbar-invite" disabled title="Invites are managed by the workspace admin">
          Invite
        </button>
        <Link className="btn btn-link" href="/help" data-testid="nav-help">
          Help
        </Link>
      </div>
    </div>
  )
}
