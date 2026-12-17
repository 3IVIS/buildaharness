// The gateway core: the decision for each tool call an existing agent asks about, the spending total, and the audit line for every
// call. Pure of the network and the terminal: the person's answer is `ask`, a function the caller supplies, and time and the audit
// sink are parameters. It governs only the calls that are routed through it (docs/platform/gateway.md).
import { randomUUID } from 'node:crypto'
import { findSecret } from '@buildaharness/project'

export type Verdict = 'allow' | 'ask' | 'deny'

export interface GatewayPolicy {
  /** The verdict for a tool the policy does not name. */
  default: Verdict
  tools: Record<string, Verdict>
  /** Stop every call once this much has been reported spent, in dollars. */
  capUsd?: number
  /**
   * What each allowed call of a tool is assumed to cost, in dollars, by tool name. A tool call carries no cost of its own (an MCP call
   * says nothing of money), so this is the person's estimate, added to the total each time the call is allowed. A call that would take
   * the total past `capUsd` is denied before it runs.
   */
  callCostUsd?: Record<string, number>
  /** Allow at most this many calls in all; the next is denied. */
  maxCalls?: number
}

export interface ToolCallRequest {
  agent?: string
  tool: string
  input?: unknown
}

export interface ToolCallDecision {
  id: string
  decision: 'allow' | 'deny'
  reason: string
}

export interface AuditEntry {
  at: string
  id: string
  agent: string
  tool: string
  input: string
  verdict: Verdict
  decision: 'allow' | 'deny'
  reason: string
  /** The assumed cost added to the total for this call (only when it was allowed and the policy gives the tool a cost). */
  chargedUsd?: number
}

export interface GatewayOptions {
  policy: GatewayPolicy
  /** The person's answer for a call whose verdict is `ask`. Never called for allow or deny. */
  ask(request: { id: string; agent: string; tool: string; summary: string }): Promise<'approve' | 'decline'>
  audit(entry: AuditEntry): void
  now?: () => Date
}

const MAX_INPUT = 500

/** The input as a short line for the audit and for the person: truncated, and withheld wholesale if it looks like it holds a secret. */
export function summariseInput(input: unknown): string {
  let text: string
  try {
    text = typeof input === 'string' ? input : JSON.stringify(input ?? null)
  } catch {
    text = '[unreadable]'
  }
  if (findSecret(text)) return '[withheld: it looks like it holds a secret]'
  return text.length > MAX_INPUT ? `${text.slice(0, MAX_INPUT)}…` : text
}

export function parsePolicy(raw: unknown): { ok: true; policy: GatewayPolicy } | { ok: false; message: string } {
  const o = raw as { default?: unknown; tools?: unknown; capUsd?: unknown; callCostUsd?: unknown; maxCalls?: unknown } | null
  const verdicts: Verdict[] = ['allow', 'ask', 'deny']
  const isVerdict = (x: unknown): x is Verdict => typeof x === 'string' && (verdicts as string[]).includes(x)
  if (typeof o !== 'object' || o === null || Array.isArray(o)) return { ok: false, message: 'the policy must be a JSON object' }
  if (o.default !== undefined && !isVerdict(o.default)) return { ok: false, message: 'default must be "allow", "ask" or "deny"' }
  const tools: Record<string, Verdict> = {}
  if (o.tools !== undefined) {
    if (typeof o.tools !== 'object' || o.tools === null || Array.isArray(o.tools)) return { ok: false, message: 'tools must be an object of tool name to verdict' }
    for (const [name, v] of Object.entries(o.tools)) {
      if (!isVerdict(v)) return { ok: false, message: `tools.${name} must be "allow", "ask" or "deny"` }
      tools[name] = v
    }
  }
  if (o.capUsd !== undefined && !(typeof o.capUsd === 'number' && o.capUsd >= 0 && Number.isFinite(o.capUsd))) return { ok: false, message: 'capUsd must be a number of dollars, zero or more' }
  let callCostUsd: Record<string, number> | undefined
  if (o.callCostUsd !== undefined) {
    if (typeof o.callCostUsd !== 'object' || o.callCostUsd === null || Array.isArray(o.callCostUsd)) return { ok: false, message: 'callCostUsd must be an object of tool name to dollars' }
    callCostUsd = {}
    for (const [name, v] of Object.entries(o.callCostUsd)) {
      if (!(typeof v === 'number' && v >= 0 && Number.isFinite(v))) return { ok: false, message: `callCostUsd.${name} must be a number of dollars, zero or more` }
      callCostUsd[name] = v
    }
  }
  if (o.maxCalls !== undefined && !(typeof o.maxCalls === 'number' && Number.isInteger(o.maxCalls) && o.maxCalls >= 0)) return { ok: false, message: 'maxCalls must be a whole number, zero or more' }
  return {
    ok: true,
    policy: {
      default: (o.default as Verdict | undefined) ?? 'ask',
      tools,
      ...(o.capUsd !== undefined ? { capUsd: o.capUsd as number } : {}),
      ...(callCostUsd ? { callCostUsd } : {}),
      ...(o.maxCalls !== undefined ? { maxCalls: o.maxCalls as number } : {}),
    },
  }
}

export interface Gateway {
  call(request: ToolCallRequest): Promise<ToolCallDecision>
  /** Adds money the agent reports having spent. Returns the total and whether the cap is now reached. */
  report(costUsd: number): { spentUsd: number; capReached: boolean }
  status(): { spentUsd: number; capUsd?: number; maxCalls?: number; capReached: boolean; calls: number; allowed: number; denied: number }
}

export function createGateway(options: GatewayOptions): Gateway {
  const { policy } = options
  const now = options.now ?? (() => new Date())
  let spent = 0
  const counts = { calls: 0, allowed: 0, denied: 0 }
  const capReached = (): boolean => policy.capUsd !== undefined && spent >= policy.capUsd

  return {
    async call(request) {
      const id = randomUUID()
      const agent = request.agent ?? 'agent'
      const verdict = policy.tools[request.tool] ?? policy.default
      const summary = summariseInput(request.input)
      const charge = policy.callCostUsd?.[request.tool] ?? 0
      let decision: 'allow' | 'deny'
      let reason: string
      if (capReached()) {
        decision = 'deny'
        reason = `the spending cap of $${policy.capUsd!.toFixed(2)} is reached`
      } else if (policy.maxCalls !== undefined && counts.allowed >= policy.maxCalls) {
        decision = 'deny'
        reason = `the limit of ${policy.maxCalls} call${policy.maxCalls === 1 ? '' : 's'} is reached`
      } else if (policy.capUsd !== undefined && spent + charge > policy.capUsd) {
        decision = 'deny'
        reason = `this call (assumed $${charge.toFixed(2)}) would pass the spending cap of $${policy.capUsd.toFixed(2)}`
      } else if (verdict === 'allow') {
        decision = 'allow'
        reason = 'the policy allows this tool'
      } else if (verdict === 'deny') {
        decision = 'deny'
        reason = 'the policy denies this tool'
      } else {
        let answer: 'approve' | 'decline'
        try {
          answer = await options.ask({ id, agent, tool: request.tool, summary })
        } catch {
          answer = 'decline'
        }
        decision = answer === 'approve' ? 'allow' : 'deny'
        reason = answer === 'approve' ? 'approved by the person' : 'declined by the person, or not answered'
      }
      counts.calls++
      counts[decision === 'allow' ? 'allowed' : 'denied']++
      const chargedUsd = decision === 'allow' && charge > 0 ? charge : undefined
      if (chargedUsd !== undefined) spent += chargedUsd
      options.audit({ at: now().toISOString(), id, agent, tool: request.tool, input: summary, verdict, decision, reason, ...(chargedUsd !== undefined ? { chargedUsd } : {}) })
      return { id, decision, reason }
    },
    report(costUsd) {
      if (Number.isFinite(costUsd) && costUsd > 0) spent += costUsd
      return { spentUsd: spent, capReached: capReached() }
    },
    status() {
      return { spentUsd: spent, ...(policy.capUsd !== undefined ? { capUsd: policy.capUsd } : {}), ...(policy.maxCalls !== undefined ? { maxCalls: policy.maxCalls } : {}), capReached: capReached(), ...counts }
    },
  }
}
