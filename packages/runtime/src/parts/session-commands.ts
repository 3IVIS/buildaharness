// The session-level commands behind `/memory` and `/plan`: reading a 1-based selector, then calling the store, and the sentence each outcome has.
// Shared part (parts.session_commands); the stores are the app's, reached through ports, and the facts are carried as a type parameter.
import type { TokenUsage } from '../llm-client'

export type PendingOutcome<Fact> = { ok: true; facts: Fact[]; conflictNotices: string[] } | { ok: false; error: string }
export type MessageOutcome = { ok: boolean; message: string }

/** `/memory`'s listings are 1-based for the person; the stores take a 0-based index. Undefined for anything that is not a positive whole number. */
export function parseListIndex(selector: string): number | undefined {
  const n = Number.parseInt(selector.trim(), 10)
  return Number.isInteger(n) && n >= 1 ? n - 1 : undefined
}

/** The category a selector names (case-insensitive), as opposed to a number. */
export function asCategory<C extends string>(selector: string, categories: readonly C[]): C | undefined {
  const normalized = selector.trim().toLowerCase()
  return categories.find((c) => c === normalized)
}

export interface PendingFactPorts<Fact, Category extends string> {
  categories: readonly Category[]
  confirmCategory(category: Category): Promise<{ fact: Fact; conflictNotice?: string }[]>
  confirmIndex(index: number): Promise<{ fact: Fact; conflictNotice?: string } | null | undefined>
  rejectCategory(category: Category): Promise<Fact[]>
  rejectIndex(index: number): Promise<Fact | null | undefined>
  forget(index: number, sessionId: string, erase: boolean): Promise<Fact | null | undefined>
  forgetArchived(index: number): Promise<Fact | null | undefined>
}

/** `/memory confirm <n|category>`: the conflict notices are advisory, every confirmed fact is promoted regardless. */
export async function confirmPendingFact<Fact, Category extends string>(ports: PendingFactPorts<Fact, Category>, selector: string): Promise<PendingOutcome<Fact>> {
  const category = asCategory(selector, ports.categories)
  if (category) {
    const outcomes = await ports.confirmCategory(category)
    if (outcomes.length === 0) return { ok: false, error: `No pending facts in category "${category}".` }
    return { ok: true, facts: outcomes.map((o) => o.fact), conflictNotices: outcomes.map((o) => o.conflictNotice).filter((n): n is string => Boolean(n)) }
  }
  const index = parseListIndex(selector)
  if (index === undefined) return { ok: false, error: 'Usage: /memory confirm <n> or /memory confirm <category>' }
  const outcome = await ports.confirmIndex(index)
  if (!outcome) return { ok: false, error: `No pending fact #${index + 1}.` }
  return { ok: true, facts: [outcome.fact], conflictNotices: outcome.conflictNotice ? [outcome.conflictNotice] : [] }
}

/** `/memory reject <n|category>`. */
export async function rejectPendingFact<Fact, Category extends string>(ports: PendingFactPorts<Fact, Category>, selector: string): Promise<PendingOutcome<Fact>> {
  const category = asCategory(selector, ports.categories)
  if (category) {
    const rejected = await ports.rejectCategory(category)
    if (rejected.length === 0) return { ok: false, error: `No pending facts in category "${category}".` }
    return { ok: true, facts: rejected, conflictNotices: [] }
  }
  const index = parseListIndex(selector)
  if (index === undefined) return { ok: false, error: 'Usage: /memory reject <n> or /memory reject <category>' }
  const fact = await ports.rejectIndex(index)
  if (!fact) return { ok: false, error: `No pending fact #${index + 1}.` }
  return { ok: true, facts: [fact], conflictNotices: [] }
}

/** `/memory forget <n>` over the listing of known facts (durable first, then the session's); there is no category form. */
export async function forgetListedFact<Fact, Category extends string>(ports: PendingFactPorts<Fact, Category>, selector: string, sessionId: string, erase: boolean): Promise<PendingOutcome<Fact>> {
  const index = parseListIndex(selector)
  if (index === undefined) return { ok: false, error: 'Usage: /memory forget <n>' }
  const fact = await ports.forget(index, sessionId, erase)
  if (!fact) return { ok: false, error: `No fact #${index + 1}.` }
  return { ok: true, facts: [fact], conflictNotices: [] }
}

/** `/memory archive forget <n>`: erases one archived entry for good. */
export async function forgetArchivedFact<Fact, Category extends string>(ports: PendingFactPorts<Fact, Category>, selector: string): Promise<PendingOutcome<Fact>> {
  const index = parseListIndex(selector)
  if (index === undefined) return { ok: false, error: 'Usage: /memory archive forget <n>' }
  const fact = await ports.forgetArchived(index)
  if (!fact) return { ok: false, error: `No archived fact #${index + 1}.` }
  return { ok: true, facts: [fact], conflictNotices: [] }
}

export interface MemoryChangePorts {
  acceptProposal(index: number, sessionId: string): Promise<MessageOutcome>
  dismissProposal(index: number): Promise<unknown>
  restoreArchived(index: number, sessionId: string): Promise<{ text: string } | null | undefined>
  undoAudit(seq: number, sessionId: string): Promise<MessageOutcome>
}

export async function acceptMemoryProposal(ports: MemoryChangePorts, selector: string, sessionId: string): Promise<MessageOutcome> {
  const n = parseListIndex(selector)
  if (n === undefined) return { ok: false, message: 'Usage: /memory consolidate accept <n>' }
  return ports.acceptProposal(n, sessionId)
}

export async function dismissMemoryProposal(ports: MemoryChangePorts, selector: string): Promise<MessageOutcome> {
  const n = parseListIndex(selector)
  if (n === undefined) return { ok: false, message: 'Usage: /memory consolidate dismiss <n>' }
  return (await ports.dismissProposal(n)) ? { ok: true, message: `Dismissed proposal #${n + 1}; it will not be raised again.` } : { ok: false, message: `No proposal #${n + 1}.` }
}

export async function restoreArchivedMemory(ports: MemoryChangePorts, selector: string, sessionId: string): Promise<MessageOutcome> {
  const n = parseListIndex(selector)
  if (n === undefined) return { ok: false, message: 'Usage: /memory archive restore <n>' }
  const fact = await ports.restoreArchived(n, sessionId)
  return fact ? { ok: true, message: `Restored: ${fact.text}` } : { ok: false, message: `No archived fact #${n + 1}.` }
}

export async function undoMemoryChange(ports: MemoryChangePorts, selector: string, sessionId: string): Promise<MessageOutcome> {
  const seq = Number(selector)
  if (!Number.isInteger(seq) || seq <= 0) return { ok: false, message: 'Usage: /memory undo <seq>' }
  return ports.undoAudit(seq, sessionId)
}

export interface SketchPorts<R extends { usage?: TokenUsage | undefined }> {
  /** The spend check that comes before any model call: allowed, or the reason it is not. */
  checkSpend(sessionId: string): Promise<{ allowed: boolean; reason?: string }>
  sketch(request: string, onUsage: (usage: TokenUsage) => void): Promise<R>
  refused(reason: string): R
  recordSpend(sessionId: string, usage: TokenUsage | undefined): Promise<unknown>
  /** What every result of this command carries (the kind of loop that drove it). */
  stamp(result: R): void
}

/** A plan sketch: a real model call, so it is spend-checked and recorded like a turn, but it classifies, stages and executes nothing. */
export async function sketchWithSpend<R extends { usage?: TokenUsage | undefined }>(ports: SketchPorts<R>, sessionId: string, request: string): Promise<R> {
  const check = await ports.checkSpend(sessionId)
  if (!check.allowed) return ports.refused(check.reason as string)
  let usage: TokenUsage | undefined
  const result = await ports.sketch(request, (u) => { usage = u })
  result.usage = usage
  ports.stamp(result)
  await ports.recordSpend(sessionId, usage)
  return result
}

export interface PlanGraphPorts<Graph extends { threads: unknown[] }, Plan> {
  loadGoalGraph(sessionId: string): Promise<Graph | null | undefined>
  loadPlan(sessionId: string): Promise<Plan | null>
}

/** The source of the plan graph view: the session's goal graph when it has threads, else its plan record, else null. Never throws, never creates a record. */
export async function readPlanGraph<Graph extends { threads: unknown[] }, Plan>(ports: PlanGraphPorts<Graph, Plan>, sessionId: string): Promise<Plan | Graph | null> {
  try {
    const goalGraph = await ports.loadGoalGraph(sessionId)
    if (goalGraph && goalGraph.threads.length > 0) return goalGraph
    return await ports.loadPlan(sessionId)
  } catch {
    return null
  }
}
