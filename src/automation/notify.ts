// Slack / Discord notifications. Disabled by default: a channel sends only when
// the config enables it, its webhook env var is set, and the caller passes
// send: true. Payloads carry counts and rule titles, never screenshots,
// request bodies or stored data.
import { InfraError } from '../errors.ts'
import type { Comparison } from '../compare.ts'
import type { ReportModel } from '../model.ts'

export interface NotifyChannelConfig {
  enabled: boolean
  webhookEnv: string
  /** Only notify when the gate would fail (default true). */
  onlyOnFailure?: boolean
}
export interface NotifyConfig {
  slack?: NotifyChannelConfig
  discord?: NotifyChannelConfig
}

export function parseNotifyConfig(raw: unknown): NotifyConfig {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new InfraError('notifications must be an object')
  const out: NotifyConfig = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (k !== 'slack' && k !== 'discord') throw new InfraError(`notifications.${k} is not supported; use slack or discord`)
    const c = v as Record<string, unknown>
    if (!c || typeof c !== 'object') throw new InfraError(`notifications.${k} must be an object`)
    for (const key of Object.keys(c)) if (!['enabled', 'webhookEnv', 'onlyOnFailure'].includes(key)) throw new InfraError(`unknown key notifications.${k}.${key}`)
    if (typeof c.webhookEnv !== 'string' || !/^[A-Z][A-Z0-9_]*$/.test(c.webhookEnv)) throw new InfraError(`notifications.${k}.webhookEnv must name an environment variable`)
    out[k] = { enabled: c.enabled === true, webhookEnv: c.webhookEnv, onlyOnFailure: c.onlyOnFailure !== false }
  }
  return out
}

export function summaryLines(report: ReportModel, comparison: Comparison | null): string[] {
  const active = report.findings.filter(f => !f.suppressed)
  const lines = [`GhostAudit ${report.run.status} ${report.run.scanMode} scan of ${report.run.project}: ${active.length} finding(s), ${report.coverage.tested}/${report.coverage.discovered} controls tested.`]
  if (comparison) lines.push(`vs baseline: ${comparison.counts.new} new, ${comparison.counts.regressed} regressed, ${comparison.counts.resolved} resolved, ${comparison.counts.unverified} unverified.`)
  for (const f of active.slice(0, 5)) lines.push(`• ${f.ruleId} ${f.title}: ${f.controlLabel} (${f.route})`)
  if (active.length > 5) lines.push(`… and ${active.length - 5} more`)
  return lines
}

export function slackPayload(report: ReportModel, comparison: Comparison | null): object {
  return { text: summaryLines(report, comparison).join('\n') }
}
export function discordPayload(report: ReportModel, comparison: Comparison | null): object {
  return { content: summaryLines(report, comparison).join('\n').slice(0, 1900), allowed_mentions: { parse: [] } }
}

export interface NotifyResult {
  channel: 'slack' | 'discord'
  status: 'sent' | 'dry-run' | 'disabled' | 'skipped' | 'failed'
  detail: string
  payload?: object
}

export async function notify(o: { config: NotifyConfig; report: ReportModel; comparison: Comparison | null; gateFailed: boolean; send: boolean; env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch }): Promise<NotifyResult[]> {
  const env = o.env ?? process.env
  const doFetch = o.fetchImpl ?? fetch
  const results: NotifyResult[] = []
  for (const channel of ['slack', 'discord'] as const) {
    const c = o.config[channel]
    const payload = channel === 'slack' ? slackPayload(o.report, o.comparison) : discordPayload(o.report, o.comparison)
    if (!c || !c.enabled) {
      results.push({ channel, status: 'disabled', detail: 'not enabled in config' })
      continue
    }
    if (c.onlyOnFailure && !o.gateFailed) {
      results.push({ channel, status: 'skipped', detail: 'gate passed and onlyOnFailure is set' })
      continue
    }
    if (!o.send) {
      results.push({ channel, status: 'dry-run', detail: 'pass --send to deliver', payload })
      continue
    }
    const url = env[c.webhookEnv]
    if (!url) {
      results.push({ channel, status: 'failed', detail: `${c.webhookEnv} is not set` })
      continue
    }
    try {
      const res = await doFetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(10_000), redirect: 'error' })
      results.push(res.ok ? { channel, status: 'sent', detail: `HTTP ${res.status}` } : { channel, status: 'failed', detail: `HTTP ${res.status}` })
    } catch (e) {
      results.push({ channel, status: 'failed', detail: (e as Error).message })
    }
  }
  return results
}
