// May this tool call go ahead? A pure function of what the app declares about its tools (the manifest) and of the state
// around the call. No tool names, no wording an app has to keep: the app passes its manifest and may phrase its own
// reasons from `rule`.
import type { ToolPolicy } from '../policy'

export type ToolEffect =
  | 'read' // looks only
  | 'local' // changes only the app's own small records (a reminder)
  | 'review' // creates something a person looks at before it matters (a draft)
  | 'reversible' // changes real things, undoable (move, label)
  | 'outward' // leaves the machine, destroys, writes files or runs code

export type ToolManifest = Readonly<Record<string, { readonly effect: ToolEffect }>>

export interface ToolGateInput {
  tool: string
  manifest: ToolManifest
  /** `UNKNOWN`: the risk could not be assessed. The other levels change nothing here. */
  risk?: 'LOW' | 'MEDIUM' | 'HIGH' | 'UNKNOWN'
  /** Structural subset of the harness's ControlState. */
  controlState?: {
    permission: 'ALLOW' | 'DENY'
    execution_mode: 'NORMAL' | 'CAUTIOUS' | 'RECOVERY'
    escalation: 'NONE' | 'HUMAN_REQUIRED' | 'SYSTEM_BREAKING'
  }
  /** `untrusted`: the call was proposed after the model read outside content. */
  origin?: 'user' | 'untrusted'
}

/** Which rule decided, for an app that words its own reasons. */
export type ToolGateRule = 'outward' | 'untrusted_origin' | 'control_deny' | 'escalation' | 'unknown_risk' | 'unlisted' | 'allowed'

export interface ToolGateResult {
  decision: 'allow' | 'require_approval' | 'deny'
  rule: ToolGateRule
  reason: string
  origin?: 'user' | 'untrusted'
}

const EFFECTS: readonly string[] = ['read', 'local', 'review', 'reversible', 'outward'] satisfies ToolEffect[]

/** The declared effect, or undefined: not in the manifest, or an entry that cannot be read. */
function declaredEffect(manifest: ToolManifest, tool: string): ToolEffect | undefined {
  try {
    if (!Object.prototype.hasOwnProperty.call(manifest, tool)) return undefined
    const effect = manifest[tool]?.effect
    return EFFECTS.includes(effect as string) ? effect : undefined
  } catch {
    return undefined
  }
}

function decide(i: ToolGateInput): Omit<ToolGateResult, 'origin'> {
  const effect = declaredEffect(i.manifest, i.tool)
  const ask = (rule: ToolGateRule, reason: string) => ({ decision: 'require_approval' as const, rule, reason })

  if (effect === 'outward') return ask('outward', `${i.tool} has an outward effect and always needs approval`)
  if ((effect === 'review' || effect === 'reversible') && i.origin === 'untrusted') {
    return ask('untrusted_origin', `${i.tool} was proposed after reading untrusted content`)
  }
  if (i.controlState?.permission === 'DENY') return { decision: 'deny', rule: 'control_deny', reason: 'the control state denies action' }
  const escalation = i.controlState?.escalation
  if (escalation === 'HUMAN_REQUIRED' || escalation === 'SYSTEM_BREAKING') {
    return ask('escalation', `the control state (${escalation}) needs a person`)
  }
  if (i.risk === 'UNKNOWN') return ask('unknown_risk', 'the risk could not be assessed')
  // Last, so that a control state that denies still denies a tool nobody declared.
  if (effect === undefined) return ask('unlisted', `${i.tool} is not a declared tool`)
  return { decision: 'allow', rule: 'allowed', reason: `${i.tool} may run` }
}

/** A caller that cannot ask a person must treat `require_approval` as a refusal. */
export function evaluateToolGate(input: ToolGateInput): ToolGateResult {
  const result = decide(input)
  return input.origin ? { ...result, origin: input.origin } : result
}

/**
 * The gate as a flow's `ToolPolicy`. `context` is read at every call. The flow's own declared approvals still apply:
 * a policy can only add to them.
 */
export function toolPolicyFrom(
  manifest: ToolManifest,
  context: () => Omit<ToolGateInput, 'tool' | 'manifest'> = () => ({}),
  approve?: ToolPolicy['approve'],
): ToolPolicy {
  return {
    check: (request) => evaluateToolGate({ ...context(), tool: request.tool, manifest }).decision,
    ...(approve ? { approve } : {}),
  }
}
