import { mutate } from '../../../lib/store'
import type { Preferences } from '../../../lib/types'

export const dynamic = 'force-dynamic'

// Repair: read the shape the preferences panel actually posts.
function normalize(input: Record<string, unknown>): Preferences {
  return { emailDigest: input.emailDigest === true, digestDay: String(input.digestDay ?? 'monday') }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Record<string, unknown>
    const prefs = normalize(body)
    await mutate(db => {
      db.preferences = prefs
    })
    return Response.json({ ok: true })
  } catch {
    return Response.json({ error: 'preferences write failed' }, { status: 500 })
  }
}
