import { TaskBoard } from '../../components/TaskBoard'
import { readDb } from '../../lib/store'

export const dynamic = 'force-dynamic'

export default async function TasksPage() {
  const db = await readDb()
  return <TaskBoard initial={db} />
}
