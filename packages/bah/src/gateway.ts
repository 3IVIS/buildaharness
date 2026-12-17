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
  const o = raw as { default?: unknown; tools?: unknown; capUsd?: unknown } | null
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
  return { ok: true, policy: { default: (o.default as Verdict | undefined) ?? 'ask', tools, ...(o.capUsd !== undefined ? { capUsd: o.capUsd as number } : {}) } }
}

export interface Gateway {
  call(request: ToolCallRequest): Promise<ToolCallDecision>
  /** Adds money the agent reports having spent. Returns the total and whether the cap is now reached. */
  report(costUsd: number): { spentUsd: number; capReached: boolean }
  status(): { spentUsd: number; capUsd?: number; capReached: boolean; calls: number; allowed: number; denied: number }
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
      let decision: 'allow' | 'deny'
      let reason: string
      if (capReached()) {
        decision = 'deny'
        reason = `the spending cap of $${policy.capUsd!.toFixed(2)} is reached`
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
      options.audit({ at: now().toISOString(), id, agent, tool: request.tool, input: summary, verdict, decision, reason })
      return { id, decision, reason }
    },
    report(costUsd) {
      if (Number.isFinite(costUsd) && costUsd > 0) spent += costUsd
      return { spentUsd: spent, capReached: capReached() }
    },
    status() {
      return { spentUsd: spent, ...(policy.capUsd !== undefined ? { capUsd: policy.capUsd } : {}), capReached: capReached(), ...counts }
    },
  }
}
