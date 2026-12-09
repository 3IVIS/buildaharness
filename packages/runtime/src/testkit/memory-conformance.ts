// Conformance cases of the memory core, expanded from data. The tables live in `conformance` of spec/memory-core.json (the one file the
// TypeScript core and the Python twin share); this turns them into the inputs a test feeds to a memory core, so an app does not keep its
// own copy of the tables. Browser-safe, no test-framework import.

/** A fact as the cases write it: its fields minus the defaults. */
export type ConformanceFact = Record<string, unknown> & { text: string }
export interface ConformanceJudgement { containsSecret?: boolean; looksLikeInstruction?: boolean; redactedText?: string }

export interface MemoryConformanceSpec {
  fact_defaults: Record<string, unknown>
  admit_cases: { name: string; fact: ConformanceFact; judgement?: ConformanceJudgement; gateOn: boolean }[]
  route: { modes: string[]; writers: string[]; sources: string[]; durable: boolean[]; confidences: (string | null)[] }
  render: { budgets: number[]; sets: Record<string, ConformanceFact[]> }
  audit_cases: { name: string; existing: number; drafts: number; keep: number; watermark: number }[]
  audit_log: { at: string; writer: string; turn: string; draft_ops: string[] }
}

export interface MemoryConformanceCases<F extends object> {
  /** A fact: the defaults, then the given fields. */
  mk: (text: string, over?: Record<string, unknown>) => F
  admit: { name: string; candidate: F; gateOn: boolean }[]
  route: { mode: string; writer: string; source: string; durable: boolean; confidence?: string }[]
  render: { name: string; facts: F[]; budget: number }[]
  audit: { name: string; existing: number; drafts: number; keep: number; watermark: number }[]
  /** An audit log of n entries, seq 1..n. */
  auditLog: (n: number) => { seq: number; at: string; op: 'add'; factId: string; store: 'durable'; writer: string; turn: string }[]
  /** n drafts alternating add and retire, each carrying a fact. */
  auditDrafts: (n: number) => { op: string; factId: string; after: F; store: 'durable'; writer: string; turn: string }[]
}

export function expandMemoryConformance<F extends object = Record<string, unknown>>(spec: MemoryConformanceSpec): MemoryConformanceCases<F> {
  const mk = (text: string, over: Record<string, unknown> = {}): F => ({ ...spec.fact_defaults, text, ...over }) as F
  const fact = (f: ConformanceFact): F => mk(f.text, f)
  const admit = spec.admit_cases.map((c) => ({ name: c.name, candidate: { ...fact(c.fact), ...(c.judgement ? { judgement: c.judgement } : {}) } as F, gateOn: c.gateOn }))
  const route: MemoryConformanceCases<F>['route'] = []
  const r = spec.route
  for (const mode of r.modes) for (const writer of r.writers) for (const source of r.sources) for (const durable of r.durable) for (const confidence of r.confidences) route.push({ mode, writer, source, durable, ...(confidence ? { confidence } : {}) })
  const render: MemoryConformanceCases<F>['render'] = []
  for (const [name, facts] of Object.entries(spec.render.sets)) for (const budget of spec.render.budgets) render.push({ name: `${name}@${budget}`, facts: facts.map(fact), budget })
  const log = spec.audit_log
  return {
    mk, admit, route, render, audit: spec.audit_cases,
    auditLog: (n) => Array.from({ length: n }, (_, i) => ({ seq: i + 1, at: log.at, op: 'add' as const, factId: `f${i + 1}`, store: 'durable' as const, writer: log.writer, turn: log.turn })),
    auditDrafts: (n) => Array.from({ length: n }, (_, i) => ({ op: i % 2 ? log.draft_ops[1] : log.draft_ops[0], factId: `d${i}`, after: mk(`d${i}`), store: 'durable' as const, writer: log.writer, turn: log.turn })),
  }
}
