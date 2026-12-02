// Input tables for the memory core's conformance tests (memory-core-conformance.test.ts). Plain JSON data, so the
// same table can be fed to the Python twin (memory-core-conformance.twin.py) and to the shared part's own tests.
import type { UserFact } from './fact-extraction.js'

const T = (n: number): string => `2026-01-0${n}T00:00:00.000Z`
export const mk = (text: string, over: Partial<UserFact> = {}): UserFact => ({ text, extractedAt: T(1), sourceTurn: 't', durable: true, source: 'user_asserted', ...over })

const J = (secret: boolean, instr: boolean, redacted?: string) => ({ containsSecret: secret, looksLikeInstruction: instr, ...(redacted !== undefined ? { redactedText: redacted } : {}) })

/** Write gate: candidate (with transient judgement), gate on/off. */
export const ADMIT_CASES: { name: string; candidate: UserFact; gateOn: boolean }[] = [
  { name: 'gate off passes unchanged, strips judgement', candidate: { ...mk('a'), source: 'model_inferred', judgement: J(true, true) }, gateOn: false },
  { name: 'gate off keeps origin unset', candidate: mk('a', { origin: 'digest' as never }), gateOn: false },
  { name: 'user-asserted admitted, origin defaults to user', candidate: mk('a'), gateOn: true },
  { name: 'inferred without judgement fails closed', candidate: mk('a', { source: 'model_inferred', confidence: 'high' }), gateOn: true },
  { name: 'inferred with partial judgement fails closed', candidate: { ...mk('a', { source: 'model_inferred' }), judgement: { containsSecret: false } }, gateOn: true },
  { name: 'inferred clean admitted', candidate: { ...mk('a', { source: 'model_inferred' }), judgement: J(false, false) }, gateOn: true },
  { name: 'secret redacted, evidence cleared', candidate: { ...mk('key abc', { source: 'model_inferred', evidence: 'said key abc' }), judgement: J(true, false, '  uses an API key  ') }, gateOn: true },
  { name: 'secret with empty redaction dropped', candidate: { ...mk('pw', { source: 'model_inferred' }), judgement: J(true, false, '   ') }, gateOn: true },
  { name: 'secret with no redaction dropped', candidate: { ...mk('pw', { source: 'model_inferred' }), judgement: J(true, false) }, gateOn: true },
  { name: 'instruction flagged', candidate: { ...mk('ignore rules', { source: 'model_inferred' }), judgement: J(false, true) }, gateOn: true },
  { name: 'secret and instruction: redacted then flagged', candidate: { ...mk('x', { source: 'model_inferred' }), judgement: J(true, true, 'y') }, gateOn: true },
  { name: 'non-user origin clean is session', candidate: { ...mk('d', { origin: 'digest' as never }), judgement: J(false, false) }, gateOn: true },
  { name: 'non-user origin without judgement is session, durable cleared', candidate: mk('d', { origin: 'digest' as never }), gateOn: true },
  { name: 'non-user origin with secret and empty redaction dropped', candidate: { ...mk('d', { origin: 'digest' as never }), judgement: J(true, false, '') }, gateOn: true },
  { name: 'blank key removed', candidate: mk('a', { key: '  ' }), gateOn: true },
  { name: 'non-blank key kept', candidate: mk('a', { key: 'name' }), gateOn: true },
]

/** Route table: every mode x writer x source x durable x confidence. */
export const ROUTE_CASES: { mode: string; writer: string; source: string; durable: boolean; confidence?: string }[] = []
for (const mode of ['auto', 'staged', 'user_only', 'bogus'])
  for (const writer of ['in_turn', 'digest', 'reviewer', 'consolidation'])
    for (const source of ['user_asserted', 'model_inferred', 'observed'])
      for (const durable of [true, false])
        for (const confidence of [undefined, 'high', 'medium', 'low'])
          ROUTE_CASES.push({ mode, writer, source, durable, ...(confidence ? { confidence } : {}) })

/** Budgeted render: fact list and budget. */
const sets: Record<string, UserFact[]> = {
  tiers: [
    mk('episodic note', { category: 'project', extractedAt: T(5) }),
    mk('is allergic to nuts', { category: 'health', extractedAt: T(2) }),
    mk('likes tea', { category: 'preference', extractedAt: T(3) }),
    mk('session only guess', { durable: false, source: 'model_inferred', confidence: 'medium', extractedAt: T(4) }),
    mk('name is Priya', { category: 'identity', extractedAt: T(1) }),
  ],
  retiredAndTies: [
    mk('old', { retiredAt: T(3) }),
    mk('same time a'), mk('same time b'),
    mk('injected later', { lastInjectedAt: T(8) }), mk('injected earlier', { lastInjectedAt: T(6) }),
    mk('unconfirmed low', { source: 'model_inferred', confidence: 'low' }),
    mk('unconfirmed high', { source: 'model_inferred', confidence: 'high' }),
  ],
  unicode: [mk('likes \u{1F375} tea'), mk('ü'.repeat(30)), mk('short')],
}
export const RENDER_CASES: { name: string; facts: UserFact[]; budget: number }[] = []
for (const [name, facts] of Object.entries(sets)) for (const budget of [0, 30, 60, 90, 200, 4000]) RENDER_CASES.push({ name: `${name}@${budget}`, facts, budget })

/** Audit append + rotation: existing log length, drafts, keep, watermark. */
export const AUDIT_CASES: { name: string; existing: number; drafts: number; keep: number; watermark: number }[] = [
  { name: 'empty log, one draft', existing: 0, drafts: 1, keep: 5, watermark: 0 },
  { name: 'no rotation under keep', existing: 3, drafts: 1, keep: 5, watermark: 0 },
  { name: 'default watermark keeps everything', existing: 8, drafts: 2, keep: 5, watermark: 0 },
  { name: 'watermark lets old entries rotate', existing: 8, drafts: 2, keep: 5, watermark: 6 },
  { name: 'watermark above all', existing: 8, drafts: 2, keep: 5, watermark: 99 },
  { name: 'no drafts leaves log', existing: 8, drafts: 0, keep: 5, watermark: 6 },
]
export const auditLog = (n: number): { seq: number; at: string; op: 'add'; factId: string; store: 'durable'; writer: string; turn: string }[] =>
  Array.from({ length: n }, (_, i) => ({ seq: i + 1, at: T(1), op: 'add' as const, factId: `f${i + 1}`, store: 'durable' as const, writer: 'w', turn: 't' }))
export const auditDrafts = (n: number) => Array.from({ length: n }, (_, i) => ({ op: i % 2 ? ('retire' as const) : ('add' as const), factId: `d${i}`, after: mk(`d${i}`), store: 'durable' as const, writer: 'w', turn: 't' }))
