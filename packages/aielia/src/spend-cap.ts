/**
 * The session ceiling of `/cost`: the ledger and the check live in the runtime; this adds what to type about a reached
 * ceiling, and the status line. PersonalAssistant owns the persisted SpendState and checks it once per turn, before any
 * model call for that turn.
 */
import { checkSpendCap as checkCeiling, type SpendCapCheck, type SpendCapConfig, type SpendState } from '@buildaharness/runtime'

export { EMPTY_SPEND_STATE, addTurnToSpend, type SpendCapCheck, type SpendCapConfig, type SpendState } from '@buildaharness/runtime'

/** What a surface with a settings screen says in place of the command; it has no /config, and tests its halted turn for this sentence. */
export const RAISE_IN_SETTINGS = 'Raise it in Settings → Limits to send more messages.'

export function checkSpendCap(state: SpendState, config: SpendCapConfig & { raiseIn?: 'settings' }): SpendCapCheck {
  return checkCeiling(state, config, config.raiseIn === 'settings' ? { cost: RAISE_IN_SETTINGS, calls: RAISE_IN_SETTINGS } : {
    cost: 'Raise it with "/config set sessionCostLimitUsd <amount>" to continue this session.',
    calls: 'Raise it with "/config set sessionCallLimit <count>" to continue this session.',
  })
}

/** Shared by /status and /cost (cli.ts) so the ceiling reads the same way in both places — undefined when no ceiling is configured, so callers can omit the line entirely rather than showing a meaningless "N% of nothing". */
export function formatSpendCapStatus(state: SpendState, config: SpendCapConfig): string | undefined {
  if (config.sessionCostLimitUsd === undefined && config.sessionCallLimit === undefined) return undefined
  const parts: string[] = []
  if (config.sessionCostLimitUsd !== undefined) {
    const pct = config.sessionCostLimitUsd > 0 ? Math.min(100, (state.cumulativeCostUsd / config.sessionCostLimitUsd) * 100) : 100
    parts.push(`$${state.cumulativeCostUsd.toFixed(4)} / $${config.sessionCostLimitUsd.toFixed(4)} (${pct.toFixed(0)}% of ceiling)`)
  }
  if (config.sessionCallLimit !== undefined) {
    parts.push(`${state.cumulativeCalls}/${config.sessionCallLimit} turns`)
  }
  return parts.join(', ')
}
