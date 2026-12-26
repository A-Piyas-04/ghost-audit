// Inputs are summaries of isolated attempts. Never pass fixture names or expected outcomes.
export function verdict(kind, attempts) {
  if (!attempts.length || attempts.some(a => a.complete !== true)) return 'INCONCLUSIVE'
  if (attempts.some(a => a.error)) return 'ERROR_OBSERVED'
  if (attempts.some(a => a.ambiguous)) return 'REVIEW'
  if (attempts.every(a => a.effect === true)) return 'EFFECT_OBSERVED'
  if (attempts.length < 2 || attempts.some(a => a.effect !== false)) return 'REVIEW'
  if (kind === 'REACHES_SINK') return 'POSSIBLE_RUNTIME_GAP'
  if (['NO_HANDLER','EMPTY'].includes(kind)) return 'LIKELY_INERT'
  return 'REVIEW'
}
