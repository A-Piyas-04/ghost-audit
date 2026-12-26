// npm run audit:demo / npm run audit:fixed
// Flags: --variant broken|fixed  --port 3417  --reverse-order  --fail-on findings
import { InfraError } from '../config.ts'
import { runDemoAudit } from '../fixture/demoAudit.ts'
import { headlineCount } from '../model.ts'
import { exitCodeFor, parseArgs } from './args.ts'

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2))
  const variant = args.get('variant') ?? 'broken'
  if (variant !== 'broken' && variant !== 'fixed') throw new InfraError('--variant must be broken or fixed')
  const failOn = args.get('fail-on')
  if (failOn !== undefined && failOn !== 'findings') throw new InfraError('--fail-on accepts only "findings"')
  const port = args.get('port') ? Number(args.get('port')) : 3417
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new InfraError('--port must be an integer between 1024 and 65535')
  const res = await runDemoAudit({ variant, port, reverse: args.has('reverse-order') })
  const r = res.report
  console.log('')
  console.log(`GhostAudit ${r.run.status} run ${r.run.runId} (${variant} fixture, build ${res.sourceHash})`)
  console.log(`  tested ${r.coverage.tested}/${r.coverage.discovered} · attempts ${r.coverage.attempts} · skipped ${r.coverage.skipped}`)
  console.log(`  findings ${headlineCount(r)} (gap ${r.counts.POSSIBLE_RUNTIME_GAP}, error ${r.counts.ERROR_OBSERVED}, inert ${r.counts.LIKELY_INERT}) · review ${r.counts.REVIEW} · inconclusive ${r.counts.INCONCLUSIVE} · effect ${r.counts.EFFECT_OBSERVED}`)
  if (r.run.partialReason) console.log(`  partial: ${r.run.partialReason}`)
  console.log(`  report: ${res.htmlPath}`)
  return exitCodeFor(r.run.status, headlineCount(r), failOn)
}

main().then(
  code => process.exit(code),
  err => {
    console.error(`[audit] ${err instanceof InfraError ? 'infrastructure error' : 'error'}: ${(err as Error).message}`)
    process.exit(2)
  },
)
