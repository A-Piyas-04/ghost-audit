// fixture-json adapter: resets and snapshots a JSON document that lives in a
// disposable directory under the OS temp dir. It never runs commands and never
// touches a path outside that directory.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { InfraError, type FixtureJsonOptions } from '../../config.ts'
import type { AdapterCapabilities, FieldDelta, ResetEvidence } from '../../model.ts'
import type { StorageAdapter } from './types.ts'

export const DISPOSABLE_PREFIX = 'ghostaudit-'

export class ResetError extends InfraError {
  constructor(message: string) {
    super(message)
    this.name = 'ResetError'
  }
}

function sameOrInside(child: string, parent: string): boolean {
  const norm = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const rel = path.relative(norm(parent), norm(child))
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** Accepts only an existing directory directly inside the OS temp dir with the GhostAudit prefix. */
export function validateStoreDir(dir: string | undefined): string {
  if (!dir) throw new InfraError('the fixture store directory is not set in the environment')
  let real: string
  try {
    real = realpathSync(dir)
  } catch {
    throw new InfraError(`fixture store directory does not exist: ${dir}`)
  }
  const tmp = realpathSync(os.tmpdir())
  if (!sameOrInside(real, tmp) || path.dirname(real).toLowerCase() !== tmp.toLowerCase()) {
    throw new InfraError('fixture store directory must sit directly inside the OS temp directory')
  }
  if (!path.basename(real).startsWith(DISPOSABLE_PREFIX)) {
    throw new InfraError(`fixture store directory name must start with "${DISPOSABLE_PREFIX}"`)
  }
  return real
}

import type { Json } from './types.ts'

export function canonical(value: Json, volatile: Set<string>): Json {
  if (Array.isArray(value)) return value.map(v => canonical(v, volatile))
  if (value && typeof value === 'object') {
    const out: { [k: string]: Json } = {}
    for (const k of Object.keys(value).sort()) {
      if (!volatile.has(k)) out[k] = canonical(value[k], volatile)
    }
    return out
  }
  return value
}

export function digest(value: Json, volatile: Set<string>): string {
  return createHash('sha256').update(JSON.stringify(canonical(value, volatile))).digest('hex').slice(0, 16)
}

function safeValue(v: Json | undefined): string | undefined {
  if (v === undefined) return undefined
  if (v === null || typeof v === 'boolean' || typeof v === 'number') return String(v)
  if (typeof v === 'string') return /^[\w.-]{1,24}$/.test(v) ? v : '‹text›'
  return Array.isArray(v) ? `‹list of ${v.length}›` : '‹object›'
}

/** Field-level differences. Arrays of objects with an `id` are keyed by id. Values are summarized, never dumped. */
export function diffJson(a: Json, b: Json, volatile: Set<string>, base = ''): FieldDelta[] {
  const out: FieldDelta[] = []
  const isObj = (x: Json): x is { [k: string]: Json } => !!x && typeof x === 'object' && !Array.isArray(x)
  if (Array.isArray(a) && Array.isArray(b)) {
    const keyed = (arr: Json[]) =>
      arr.every(x => isObj(x) && (typeof x.id === 'string' || typeof x.id === 'number'))
        ? new Map(arr.map(x => [String((x as { id: Json }).id), x]))
        : null
    const ka = keyed(a)
    const kb = keyed(b)
    if (ka && kb) {
      for (const [id, va] of ka) {
        const p = `${base}[${id}]`
        if (!kb.has(id)) out.push({ path: p, change: 'removed' })
        else out.push(...diffJson(va, kb.get(id)!, volatile, p))
      }
      for (const id of kb.keys()) if (!ka.has(id)) out.push({ path: `${base}[${id}]`, change: 'added' })
      return out
    }
    if (JSON.stringify(canonical(a, volatile)) !== JSON.stringify(canonical(b, volatile))) {
      out.push({ path: base || '(root)', change: 'changed', from: safeValue(a), to: safeValue(b) })
    }
    return out
  }
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of [...keys].sort()) {
      if (volatile.has(k)) continue
      const p = base ? `${base}.${k}` : k
      if (!(k in b)) out.push({ path: p, change: 'removed' })
      else if (!(k in a)) out.push({ path: p, change: 'added', to: safeValue(b[k]) })
      else out.push(...diffJson(a[k], b[k], volatile, p))
    }
    return out
  }
  if (JSON.stringify(a) !== JSON.stringify(b)) out.push({ path: base || '(root)', change: 'changed', from: safeValue(a), to: safeValue(b) })
  return out
}

export class FixtureJsonAdapter implements StorageAdapter {
  readonly name = 'fixture-json'
  readonly capabilities: AdapterCapabilities = { identity: true, reset: true, snapshot: true, diff: true, cleanup: false, resetVerification: true }
  readonly storeDir: string
  readonly file: string
  private readonly seed: Json
  private readonly seedText: string
  private readonly volatile: Set<string>
  readonly seedDigest: string
  readonly identity: string

  constructor(private readonly opts: FixtureJsonOptions, env: NodeJS.ProcessEnv = process.env) {
    this.storeDir = validateStoreDir(env[opts.storeDirEnv])
    this.file = path.join(this.storeDir, 'db.json')
    try {
      this.seedText = readFileSync(opts.seedFile, 'utf8')
      this.seed = JSON.parse(this.seedText) as Json
    } catch (err) {
      throw new InfraError(`cannot read seed file: ${(err as Error).message}`)
    }
    const id = (this.seed as Record<string, Json>)[opts.identityKey]
    if (typeof id !== 'string' || !id) throw new InfraError(`seed file has no "${opts.identityKey}" identity value`)
    this.identity = id
    this.volatile = new Set(opts.volatileKeys)
    this.seedDigest = digest(this.seed, this.volatile)
  }

  /** Refuses to overwrite a store that does not carry the seed's identity. */
  checkIdentity(): void {
    if (!existsSync(this.file)) throw new InfraError('fixture store has no db.json; start the fixture with a seeded store first')
    const current = this.snapshot() as Record<string, Json>
    if (current[this.opts.identityKey] !== this.identity) {
      throw new InfraError('fixture store identity does not match the seed; refusing to reset it')
    }
  }

  snapshot(): Json {
    return JSON.parse(readFileSync(this.file, 'utf8')) as Json
  }

  /** Atomically restores the seed, then reads it back and verifies the canonical digest. */
  reset(): ResetEvidence {
    const t0 = performance.now()
    try {
      this.checkIdentity()
    } catch (err) {
      throw new ResetError(`reset refused: ${(err as Error).message}`)
    }
    const tmp = `${this.file}.reset-${process.pid}-${Date.now()}.tmp`
    writeFileSync(tmp, this.seedText, 'utf8')
    let lastErr: unknown
    for (let i = 0; i < 10; i++) {
      try {
        renameSync(tmp, this.file)
        lastErr = undefined
        break
      } catch (err) {
        lastErr = err
        const until = Date.now() + 20 * (i + 1)
        while (Date.now() < until) {
          /* brief spin; Windows may hold the file during a concurrent read */
        }
      }
    }
    if (lastErr) throw new ResetError(`could not replace the fixture store: ${(lastErr as Error).message}`)
    const observed = digest(this.snapshot(), this.volatile)
    const evidence: ResetEvidence = {
      seedDigest: this.seedDigest,
      observedDigest: observed,
      verified: observed === this.seedDigest,
      ms: Math.round(performance.now() - t0),
    }
    if (!evidence.verified) throw new ResetError(`seed mismatch after reset (expected ${this.seedDigest}, read ${observed})`)
    return evidence
  }

  digestOf(value: Json): string {
    return digest(value, this.volatile)
  }

  diff(before: Json, after: Json): FieldDelta[] {
    return diffJson(before, after, this.volatile)
  }

  /** The store directory belongs to whoever started the fixture; the adapter never deletes it. */
  cleanup(): void {}
}
