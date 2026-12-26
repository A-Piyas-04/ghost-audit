export type TaskStatus = 'todo' | 'in_progress' | 'review' | 'done'
export interface Task {
  id: string
  title: string
  assignee: string
  status: TaskStatus
  priority: 'low' | 'medium' | 'high'
  due: string
  estimate: number
  description: string
  updatedAt?: string
}
export interface Preferences { emailDigest: boolean; digestDay: string }
export interface BoardDb {
  fixture: string
  storage: string
  seedVersion: number
  revision: number
  project: { id: string; name: string; milestone: string; owner: string }
  focusTaskId: string
  tasks: Task[]
  preferences: Preferences
  sync: { lastSyncedAt: string | null; syncedCount: number }
}
export const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  review: 'In review',
  done: 'Done',
}
