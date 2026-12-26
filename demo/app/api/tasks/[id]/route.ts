import { mutate } from '../../../../lib/store'
import type { TaskStatus } from '../../../../lib/types'

export const dynamic = 'force-dynamic'
const STATUSES: TaskStatus[] = ['todo', 'in_progress', 'review', 'done']

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  const body = (await req.json().catch(() => ({}))) as { status?: string }
  if (!body.status || !STATUSES.includes(body.status as TaskStatus)) {
    return Response.json({ error: 'invalid status' }, { status: 400 })
  }
  const task = await mutate(db => {
    const t = db.tasks.find(x => x.id === id)
    if (!t) return null
    t.status = body.status as TaskStatus
    t.updatedAt = new Date().toISOString()
    return t
  })
  if (!task) return Response.json({ error: 'not found' }, { status: 404 })
  return Response.json({ task })
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  await mutate(db => {
    db.tasks = db.tasks.filter(t => t.id !== id)
  })
  return new Response(null, { status: 204 })
}
