// Fixture handshake. Returns the per-run nonce shared with the audit runner via
// the local environment, plus the build stamp written before `next build`.
import buildInfo from '../../../lib/build-info.json'
import { readDb } from '../../../lib/store'

export const dynamic = 'force-dynamic'

export async function GET() {
  const nonce = process.env.GHOST_AUDIT_NONCE
  if (!nonce) return Response.json({ ready: false, reason: 'no nonce configured' }, { status: 503 })
  let fixture: string | null = null
  try {
    fixture = (await readDb()).fixture
  } catch {
    return Response.json({ ready: false, reason: 'store unavailable' }, { status: 503 })
  }
  return Response.json(
    { ready: true, nonce, mode: 'disposable-fixture', storage: 'fixture-json', fixture, build: buildInfo },
    { headers: { 'cache-control': 'no-store' } },
  )
}
