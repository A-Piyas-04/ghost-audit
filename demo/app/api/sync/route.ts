import { mutate } from '../../../lib/store'
export const dynamic = 'force-dynamic'
export async function POST() {
  const result = await mutate(db => {
    db.sync = { lastSyncedAt: new Date().toISOString(), syncedCount: db.tasks.length }
    return db.sync
  })
  return Response.json({ synced: result.syncedCount })
}
