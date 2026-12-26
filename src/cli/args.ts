export interface Args {
  flags: Map<string, string | true>
  get(name: string): string | undefined
  has(name: string): boolean
}
/** Flags that never take a value, so "--json a b" keeps a and b positional. */
export const BOOLEAN_FLAGS = new Set(['json', 'replace', 'force', 'reverse-order', 'no-step-summary', 'no-open', 'help', 'dry-run', 'verbose', 'send'])

export function parseArgs(argv: string[]): Args {
  const flags = new Map<string, string | true>()
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (!a.startsWith('--')) continue
    const [k, inline] = a.slice(2).split('=', 2)
    if (inline !== undefined) flags.set(k, inline)
    else if (!BOOLEAN_FLAGS.has(k) && argv[i + 1] && !argv[i + 1].startsWith('--')) flags.set(k, argv[++i])
    else flags.set(k, true)
  }
  return {
    flags,
    get: n => {
      const v = flags.get(n)
      return typeof v === 'string' ? v : undefined
    },
    has: n => flags.has(n),
  }
}

/** 0 = scan completed; 1 = --fail-on findings policy violated; 2 = infrastructure invalid or run incomplete. */
export function exitCodeFor(status: 'complete' | 'partial', headline: number, failOn: string | undefined): number {
  if (status !== 'complete') return 2
  if (failOn === 'findings' && headline > 0) return 1
  return 0
}
