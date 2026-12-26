// Drop-in readiness handshake for a Next.js App Router project.
// It exists only when GHOST_AUDIT_NONCE is set in the server's environment, so
// production deployments (which never set it) answer 404.
//
// storage: 'none' for browser mode (no reset), or the adapter name your deep
// scan uses ('fixture-json' | 'postgres'); fixture must equal the seed identity.
export const dynamic = 'force-dynamic'

export async function GET() {
  const nonce = process.env.GHOST_AUDIT_NONCE
  if (!nonce) return new Response('Not found', { status: 404 })
  return Response.json(
    {
      ready: true,
      nonce,
      mode: 'disposable-fixture',
      storage: process.env.GHOST_AUDIT_STORAGE ?? 'none',
      fixture: process.env.GHOST_AUDIT_FIXTURE ?? '',
    },
    { headers: { 'cache-control': 'no-store' } },
  )
}
