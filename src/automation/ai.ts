// Optional AI wording provider. GhostAudit ships only an offline mock: it
// rewrites text for readability and never sees or changes verdicts, findings,
// fingerprints or policy. Any real provider would have to implement the same
// interface and is not included.
import type { Finding } from '../model.ts'
import { explainRepair } from './repair.ts'

export interface AiWording {
  provider: string
  findingFingerprint: string
  text: string
  disclaimer: string
}

export interface AiProvider {
  readonly name: string
  /** Receives a frozen copy; the return value is display text only. */
  describe(finding: Readonly<Finding>): Promise<AiWording>
}

export class OfflineMockProvider implements AiProvider {
  readonly name = 'offline-mock'
  async describe(finding: Readonly<Finding>): Promise<AiWording> {
    const steps = explainRepair(finding as Finding)
    return {
      provider: this.name,
      findingFingerprint: finding.fingerprint,
      text: `${finding.title} on “${finding.controlLabel}”. ${finding.explanation} Suggested next step: ${steps[1] ?? steps[0]}`,
      disclaimer: 'Generated offline from recorded evidence by a deterministic mock; it does not influence verdicts, findings or CI policy.',
    }
  }
}

/** Runs a provider over findings without letting it mutate them. */
export async function describeFindings(provider: AiProvider, findings: readonly Finding[]): Promise<AiWording[]> {
  const out: AiWording[] = []
  for (const f of findings) out.push(await provider.describe(Object.freeze(structuredClone(f))))
  return out
}
