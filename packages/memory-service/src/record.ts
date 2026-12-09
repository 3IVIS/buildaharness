// POST /memory/facts: prepared candidates (not a user message to classify) go through the shared service in one transaction.
//
// In turn (`writer: in_turn`) the shared `recordFacts` writes; it reports no per-candidate outcome, so `planInTurnOutcomes` works out the
// `{route, fact}` list the endpoint answers with, from the same pure parts the service uses (`admitCandidate`, `resolveWriteRoute`,
// `sameKeyAs`) over the stores as they are read inside the request lock; a test pins the stored result to the answer in every case.
// A cross-turn writer (digest, reviewer, consolidation) goes through `submitCandidate`, the part's one entry point for them.
import { admitCandidate, resolveWriteRoute, sameKeyAs } from '@buildaharness/runtime'
import { STORE_KEYS, IN_TURN } from './contract'
import type { Fact, OwnerMemory } from './memory'
import { migrateFact } from './memory'
import type { CandidateIn, RecordRequest } from './validate'

export interface Outcome {
  route: string
  fact: Fact | null
}

export interface RecordResult {
  blocked: boolean
  outcomes: Outcome[]
}

/** A client candidate as a stored-shape fact: server-stamped `extractedAt` and `sourceTurn`, client fields only, the transient judgement attached. */
export function candidateFact(c: CandidateIn, sessionId: string, clock: () => string): Fact {
  const fact: Record<string, unknown> = {
    text: c.text,
    extractedAt: clock(),
    sourceTurn: `turn:${sessionId}`,
    durable: c.durable,
    source: c.source,
  }
  for (const k of ['confidence', 'category', 'key', 'project', 'origin', 'evidence', 'judgement'] as const) {
    if (c[k] !== undefined) fact[k] = c[k]
  }
  return fact as unknown as Fact
}

/** What `recordFacts` will do with `candidates`, as the endpoint reports it: dropped first, then admitted ones in order, then flagged ones. */
export async function planInTurnOutcomes(m: OwnerMemory, sessionId: string, candidates: Fact[]): Promise<{ outcomes: Outcome[]; facts: Fact[] }> {
  const outcomes: Outcome[] = []
  const admitted: Fact[] = []
  const flagged: Fact[] = []
  for (const candidate of candidates) {
    const decision = admitCandidate(candidate, m.flags.writeGate)
    if (decision.action === 'drop') { outcomes.push({ route: 'dropped', fact: null }); continue }
    const f = decision.fact.category === 'project' && m.project ? { ...decision.fact, project: m.project } : decision.fact
    ;(decision.action === 'flag' ? flagged : admitted).push(f)
  }
  if (admitted.length === 0 && flagged.length === 0) return { outcomes, facts: [] }
  let durable = (await m.list<Fact>(STORE_KEYS.durable)).map(migrateFact)
  let session = (await m.list<Fact>(`${STORE_KEYS.sessionPrefix}${sessionId}`)).map(migrateFact)
  for (let fact of admitted) {
    const route = resolveWriteRoute(m.writeMode, IN_TURN, fact)
    if (fact.key && route !== 'pending') {
      const sameKey = sameKeyAs(fact)
      const prior = [...durable, ...session].filter(sameKey)
      if (prior.some((f) => f.text === fact.text)) { outcomes.push({ route: 'skipped', fact }); continue }
      if (prior.length > 0 && route === 'durable') {
        durable = durable.filter((f) => !sameKey(f))
        session = session.filter((f) => !sameKey(f))
        fact = { ...fact, supersedes: prior[prior.length - 1].text }
      }
    }
    session = [...session, route === 'pending' && fact.confidence === 'high' ? { ...fact, confidence: 'medium' } : fact]
    if (route === 'durable') durable = [...durable, fact]
    outcomes.push({ route, fact })
  }
  for (const fact of flagged) outcomes.push({ route: 'pending', fact })
  return { outcomes, facts: [...admitted, ...flagged] }
}

export async function recordCandidates(m: OwnerMemory, req: RecordRequest): Promise<RecordResult> {
  const { sessionId } = req
  return m.store.transaction(m.owner, async () => {
    if (await m.isOff()) return { blocked: true, outcomes: [] }
    const candidates = req.candidates.map((c) => candidateFact(c, sessionId, m.clock))
    m.setAuditTurn(req.turn)
    try {
      if (req.writer !== IN_TURN) {
        const outcomes: Outcome[] = []
        for (const c of candidates) {
          const r = await m.service.submitCandidate(req.writer, c, sessionId)
          outcomes.push({ route: r.route, fact: r.fact ?? null })
        }
        return { blocked: false, outcomes }
      }
      const { outcomes } = await planInTurnOutcomes(m, sessionId, candidates)
      m.stageTurnFacts(candidates)
      await m.service.recordFacts(sessionId, '', [])
      return { blocked: false, outcomes }
    } finally {
      m.setAuditTurn(undefined)
    }
  })
}
