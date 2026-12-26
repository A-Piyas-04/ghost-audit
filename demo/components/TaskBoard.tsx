'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { STATUS_LABEL, type BoardDb, type Task, type TaskStatus } from '../lib/types'
import { PreferencesPanel } from './PreferencesPanel'
import { PreviewCard } from './PreviewCard'
import { TaskDrawer } from './TaskDrawer'
import { TaskTable } from './TaskTable'
import { Toolbar } from './Toolbar'
import { UpNextCard } from './UpNextCard'

type PreviewMode = 'live' | 'snapshot'
const PIER_ORDER: TaskStatus[] = ['done', 'review', 'in_progress', 'todo']

export function TaskBoard({ initial }: { initial: BoardDb }) {
  const [ready, setReady] = useState(false)
  const [tasks, setTasks] = useState<Task[]>(initial.tasks)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const refreshes = useRef(0)
  const previewMode: PreviewMode = 'snapshot'

  useEffect(() => setReady(true), [])
  useEffect(() => {
    if (!notice) return
    const t = setTimeout(() => setNotice(null), 2400)
    return () => clearTimeout(t)
  }, [notice])

  const previewActions: Record<PreviewMode, () => void> = {
    live: () => window.location.reload(),
    snapshot: () => {
      refreshes.current += 1
    },
  }

  const focus = tasks.find(t => t.id === initial.focusTaskId) ?? tasks[0]
  const byStatus = PIER_ORDER.map(s => ({ status: s, n: tasks.filter(t => t.status === s).length }))
  const closeDrawer = useCallback(() => setDrawerOpen(false), [])

  return (
    <main className="board" data-audit-ready={ready ? 'true' : 'false'}>
      <header className="board-head">
        <div>
          <p className="eyebrow">{initial.project.id} · {initial.project.milestone}</p>
          <h1>{initial.project.name}</h1>
        </div>
        <span className="fixture-tag" title="Seeded local data; no real accounts">Controlled test fixture</span>
        <div className="pier-wrap">
          <div className="pier" aria-hidden="true">
            {byStatus.filter(b => b.n > 0).map(b => (
              <span key={b.status} className={`seg seg-${b.status}`} style={{ ['--n' as string]: b.n }} />
            ))}
          </div>
          <ul className="pier-key" aria-label="Milestone tasks by status">
            {byStatus.map(b => (
              <li key={b.status}>
                <i className={`seg-${b.status}`} aria-hidden="true" />
                <b>{b.n}</b> {STATUS_LABEL[b.status]}
              </li>
            ))}
          </ul>
        </div>
      </header>
      <Toolbar tasks={tasks} />
      <div className="layout">
        <TaskTable tasks={tasks} focusId={focus.id} />
        <div className="side">
          <UpNextCard
            task={focus}
            onOpen={() => setDrawerOpen(true)}
            onUpdated={t => setTasks(ts => ts.map(x => (x.id === t.id ? t : x)))}
          />
          <PreviewCard clinic="Harbor North" onRefresh={previewActions[previewMode]} />
          <PreferencesPanel initial={initial.preferences} onNotice={setNotice} />
        </div>
      </div>
      {drawerOpen && <TaskDrawer task={focus} onClose={closeDrawer} />}
      {notice && (
        <div className="toast" role="status">
          {notice}
        </div>
      )}
    </main>
  )
}
