// Fixture JSON store. The file lives in a run-specific temp directory handed to
// the server through GHOST_FIXTURE_DIR. Writes are serialized in-process and
// replace the file atomically. Every read goes to disk so an external reset by
// the audit runner is visible to the next request.
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { BoardDb } from './types'

function storeFile(): string {
  const dir = process.env.GHOST_FIXTURE_DIR
  if (!dir) throw new Error('GHOST_FIXTURE_DIR is not set; the fixture needs a disposable store directory')
  return path.join(dir, 'db.json')
}

export async function readDb(): Promise<BoardDb> {
  const raw = await fs.readFile(storeFile(), 'utf8')
  return JSON.parse(raw) as BoardDb
}

let queue: Promise<unknown> = Promise.resolve()

export function mutate<T>(fn: (db: BoardDb) => T | Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const db = await readDb()
    const result = await fn(db)
    db.revision = (db.revision ?? 0) + 1
    await writeAtomic(db)
    return result
  })
  queue = run.catch(() => undefined)
  return run
}

async function writeAtomic(db: BoardDb): Promise<void> {
  const file = storeFile()
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), 'utf8')
  for (let attempt = 0; ; attempt++) {
    try {
      await fs.rename(tmp, file)
      return
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (attempt < 8 && (code === 'EPERM' || code === 'EBUSY' || code === 'EACCES')) {
        await new Promise(r => setTimeout(r, 25 * (attempt + 1)))
        continue
      }
      throw err
    }
  }
}
