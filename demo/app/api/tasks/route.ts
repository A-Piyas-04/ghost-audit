import { readDb } from '../../../lib/store'
export const dynamic = 'force-dynamic'
export async function GET() {
  const db = await readDb()
  return Response.json({ tasks: db.tasks })
}
