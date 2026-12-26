import { mutate } from '../../../lib/store'
import type { Preferences } from '../../../lib/types'

export const dynamic = 'force-dynamic'

// Accepts the notification settings posted by the preferences panel.
function normalize(input: Record<string, any>): Preferences {
  const notifications = input.notifications
  return { emailDigest: Boolean(notifications.email), digestDay: String(notifications.day) }
}

export async function POST(req: Request) {
  try {
    const body = await req.json()
    const prefs = normalize(body)
    await mutate(db => {
      db.preferences = prefs
    })
    return Response.json({ ok: true })
  } catch {
    return Response.json({ error: 'preferences write failed' }, { status: 500 })
  }
}
