// Storage adapter contract. Capabilities are declared up front so a requested
// deep scan fails explicitly when one is missing instead of silently degrading.
import { CapabilityError } from '../../errors.ts'
import type { AdapterCapabilities, FieldDelta, ResetEvidence } from '../../model.ts'

export type Json = null | boolean | number | string | Json[] | { [k: string]: Json }

export interface StorageAdapter {
  readonly name: string
  readonly capabilities: AdapterCapabilities
  readonly identity: string
  readonly seedDigest: string
  checkIdentity(): void | Promise<void>
  reset(): ResetEvidence | Promise<ResetEvidence>
  snapshot(): Json | Promise<Json>
  digestOf(value: Json): string
  diff(before: Json, after: Json): FieldDelta[]
  cleanup(): void | Promise<void>
}

export const DEEP_REQUIRED: (keyof AdapterCapabilities)[] = ['identity', 'reset', 'resetVerification', 'snapshot', 'diff']

export function requireCapabilities(adapter: StorageAdapter, needed: (keyof AdapterCapabilities)[], purpose: string): void {
  const missing = needed.filter(k => !adapter.capabilities[k])
  if (missing.length) throw new CapabilityError(`${purpose} requires adapter capabilities [${missing.join(', ')}] that ${adapter.name} does not provide`)
}

/** Reads `a.b[id].c` from a snapshot; arrays of objects are addressed by their `id` (or `key`) field. */
export function getPath(root: Json, p: string): { found: boolean; value: Json | undefined } {
  const parts = p.match(/[^.[\]]+|\[[^\]]*\]/g) ?? []
  let cur: Json | undefined = root
  for (const raw of parts) {
    if (cur === null || cur === undefined) return { found: false, value: undefined }
    if (raw.startsWith('[')) {
      const id = raw.slice(1, -1)
      if (!Array.isArray(cur)) return { found: false, value: undefined }
      const byId: Json | undefined = cur.find(x => x && typeof x === 'object' && !Array.isArray(x) && String((x as { id?: Json; key?: Json }).id ?? (x as { key?: Json }).key) === id)
      cur = byId ?? (/^\d+$/.test(id) ? cur[Number(id)] : undefined)
    } else {
      if (typeof cur !== 'object' || Array.isArray(cur)) return { found: false, value: undefined }
      cur = (cur as { [k: string]: Json })[raw]
    }
  }
  return { found: cur !== undefined, value: cur }
}
