// Versioned, durable fingerprints for findings. They use the project id, route
// template, stable control identity and rule id; never line numbers,
// timestamps, run directories or volatile record ids.
import { createHash } from 'node:crypto'

export const FINGERPRINT_VERSION = 'fp1'

const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase()

export function slug(s: string): string {
  return norm(s.replace(/\(.*?\)/g, '')).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'project'
}

/** Replaces ids in a route with :id so /tasks/123 and /tasks/456 share a template. */
export function routeTemplate(route: string): string {
  return (
    route
      .split('/')
      .map(seg => (/^\d+$/.test(seg) || /^[0-9a-f]{8,}$/i.test(seg) || /^[0-9a-f-]{36}$/i.test(seg) || /^[A-Z]{1,4}-\d+$/.test(seg) ? ':id' : seg))
      .join('/') || '/'
  )
}

export interface ControlIdentityInput {
  testId?: string | null
  role: string
  name: string
  sourceFile?: string | null
}

/** Prefers a durable test id; otherwise the owning source file plus role and accessible name. */
export function controlKey(c: ControlIdentityInput): { key: string; durability: 'testid' | 'source-role-name' | 'role-name' } {
  if (c.testId) return { key: `tid:${c.testId}`, durability: 'testid' }
  if (c.sourceFile) return { key: `src:${c.sourceFile}|${c.role}|${norm(c.name)}`, durability: 'source-role-name' }
  return { key: `rn:${c.role}|${norm(c.name)}`, durability: 'role-name' }
}

export function fingerprint(projectId: string, route: string, control: string, ruleId: string): string {
  const h = createHash('sha256').update([FINGERPRINT_VERSION, projectId, routeTemplate(route), control, ruleId].join('\n')).digest('hex')
  return `${FINGERPRINT_VERSION}:${h.slice(0, 20)}`
}
