// Reading a gateway audit file (the JSON lines `bah gateway --audit` writes) in the page. The file is read from the person's disk by
// the browser and goes nowhere; a line that is not an audit entry is counted, not guessed at.
export interface AuditRow {
  at: string
  id: string
  agent: string
  tool: string
  input: string
  verdict: 'allow' | 'ask' | 'deny'
  decision: 'allow' | 'deny'
  reason: string
}

export interface AuditSummary {
  rows: AuditRow[]
  /** Lines that were not an audit entry. */
  skipped: number
  allowed: number
  denied: number
  /** Calls the policy left to the person, and how many of those were approved. */
  asked: number
  approved: number
  /** Per tool: calls, allowed, denied. */
  byTool: { tool: string; calls: number; allowed: number; denied: number }[]
}

const isVerdict = (x: unknown): x is AuditRow['verdict'] => x === 'allow' || x === 'ask' || x === 'deny'
const isDecision = (x: unknown): x is AuditRow['decision'] => x === 'allow' || x === 'deny'

export function parseAudit(text: string): AuditSummary {
  const rows: AuditRow[] = []
  let skipped = 0
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue
    try {
      const o = JSON.parse(line) as Record<string, unknown>
      if (typeof o.at === 'string' && typeof o.tool === 'string' && typeof o.id === 'string' && isVerdict(o.verdict) && isDecision(o.decision)) {
        rows.push({ at: o.at, id: o.id, agent: typeof o.agent === 'string' ? o.agent : 'agent', tool: o.tool, input: typeof o.input === 'string' ? o.input : '', verdict: o.verdict, decision: o.decision, reason: typeof o.reason === 'string' ? o.reason : '' })
        continue
      }
    } catch {
      /* counted below */
    }
    skipped++
  }
  const tools = new Map<string, { tool: string; calls: number; allowed: number; denied: number }>()
  for (const r of rows) {
    const t = tools.get(r.tool) ?? { tool: r.tool, calls: 0, allowed: 0, denied: 0 }
    t.calls++
    if (r.decision === 'allow') t.allowed++
    else t.denied++
    tools.set(r.tool, t)
  }
  const asked = rows.filter((r) => r.verdict === 'ask')
  return {
    rows,
    skipped,
    allowed: rows.filter((r) => r.decision === 'allow').length,
    denied: rows.filter((r) => r.decision === 'deny').length,
    asked: asked.length,
    approved: asked.filter((r) => r.decision === 'allow').length,
    byTool: [...tools.values()].sort((a, b) => b.calls - a.calls),
  }
}
