// Where one Routines chat message goes (plans/aielia_routines_plan.html, section 8), over the shared chat modes. No outcome here runs,
// sends, approves, allows or turns on anything: those have no operation and no intent. Pure: no node:* and no DOM imports.
import { unreadMessage } from '../error-classifier.js'
import type { AssistantConfig } from '../config.js'
import { applyProposal, InMemoryAdapter, routeChatMode } from '@buildaharness/runtime'
import type { ChangeProposal, ChatModeId, ChatOutcome, ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { askRoutineOperations, describeRoutineChange, missingLine, routineChangeBatch, routineChangeHistory, routineChangeWords as say } from './changes.js'
import type { RoutineChangePort } from './changes.js'
import { readRoutineIntent } from './intent.js'
import type { RoutineIntent } from './intent.js'
import { createRoutine } from './model.js'
import type { Routine } from './model.js'
import type { RoutineItem, RoutineOperation } from './operations.js'
import { createRoutineStore } from './store.js'

export type RoutineChatPort = RoutineChangePort & {
  /** The open routine, if any. */
  routineId(): string | undefined
  newId(): string
  today(): string
  timeZone(): string
}

/** A question waiting for the person's answer. `said` holds only what the person wrote. */
export interface RoutinePending {
  routineId?: string
  said: string
  question: string
}

/** A change shown and not yet made: to a stored routine, or a new routine that is not stored yet. */
export type RoutineProposal =
  | { kind: 'change'; routineId: string; line: string; before: Routine; after: Routine; change: ChangeProposal<RoutineOperation, RoutineItem> }
  | { kind: 'new'; line: string; routine: Routine }

export type RoutineChatTurn =
  /** The host runs the usual assistant turn. */
  | { kind: 'answer' }
  /** `reply` and `check` are words only; `unchanged` says why nothing was changed. */
  | { kind: 'reply' | 'check' | 'unchanged'; text: string }
  | { kind: 'question'; text: string; pending: RoutinePending }
  | { kind: 'applied'; text: string; routineId: string; actionId: string }
  | { kind: 'proposed'; text: string; proposal: RoutineProposal }

const OUTCOME_OF: Record<RoutineIntent, ChatOutcome> = { change: 'apply', suggest: 'propose', draft: 'draft', check: 'review', answer: 'answer' }

export async function runRoutineChatTurn(request: {
  message: string
  mode: ChatModeId
  pending?: RoutinePending
  port: RoutineChatPort
  llmClient: ILLMClient
  model?: string
  /** Which backend the client calls, to say what a refused key or token is. */
  backend?: AssistantConfig['llmBackend']
  onUsage?: (usage: TokenUsage) => void
  signal?: AbortSignal
}): Promise<RoutineChatTurn> {
  const { message, mode, port, llmClient, model, onUsage, signal } = request
  const openId = port.routineId()
  const open = openId === undefined ? undefined : await port.store.get(openId)
  const routine = open?.status === 'ok' ? open.value : undefined
  const call = { llmClient, model, onUsage, signal, today: port.today(), timeZone: port.timeZone() }
  const pending = mode !== 'answer' && request.pending && (request.pending.routineId === undefined || request.pending.routineId === routine?.id) ? request.pending : undefined
  const said = pending ? `${pending.said}\n${message}` : message
  const asQuestion = (question: string, routineId?: string): RoutineChatTurn => ({ kind: 'question', text: question, pending: { said, question, ...(routineId && { routineId }) } })

  const draft = async (): Promise<RoutineChatTurn> => {
    // Drafted in a store of its own, so nothing is saved before the person accepts it.
    const id = port.newId()
    const memory = (name: string) => new InMemoryAdapter({ scope: 'thread', namespace: `routine-draft-${name}-${id}` })
    const scratch: RoutineChangePort = { store: createRoutineStore({ routines: memory('items'), runs: memory('runs') }), log: memory('log') }
    await scratch.store.update(id, () => createRoutine({ id, name: 'New routine' }))
    const asked = await askRoutineOperations({ ...call, port: scratch, routineId: id, message: said, asked: pending?.question, newRoutine: true })
    if (asked.status === 'question') return asQuestion(asked.text)
    if (asked.status !== 'ready') return { kind: asked.status, text: asked.text }
    const created: Routine = { ...asked.after, on: false, revision: 0 }
    const line = `A new routine, "${created.name}". ${describeRoutineChange(asked.before, asked.change.ops, true)} It starts off.${missingLine(created)}`
    return { kind: 'proposed', text: line, proposal: { kind: 'new', line, routine: created } }
  }

  const change = async (suggest: boolean): Promise<RoutineChatTurn> => {
    if (!routine) return draft()
    const asked = await askRoutineOperations({ ...call, port, routineId: routine.id, message: said, asked: pending?.question, newRoutine: false })
    if (asked.status === 'question') return asQuestion(asked.text, routine.id)
    if (asked.status !== 'ready') return { kind: asked.status, text: asked.text }
    const { before, after, batch } = asked
    const ops = asked.change.ops
    // A routine that is on runs unattended, and a spend cap is the person's guard: both are shown before they change.
    const shown = suggest || before.on || ops.some((o) => o.op === 'set_limits')
    if (!shown) {
      const line = `${describeRoutineChange(before, ops)}${missingLine(after)}`
      // `confirmed`: the person asked for it, and it can be undone.
      const applied = await applyProposal(batch, asked.change, { label: 'change from chat', describe: () => line, confirmed: true })
      if (applied.status === 'applied') return { kind: 'applied', text: line, routineId: routine.id, actionId: applied.record.actionId }
      return { kind: 'unchanged', text: applied.status === 'failed' ? say('nothingChangedFailed', { reason: applied.reason }) : say('nothingChanged') }
    }
    const line = `${describeRoutineChange(before, ops, true)}${missingLine(after)}`
    return { kind: 'proposed', text: line, proposal: { kind: 'change', routineId: routine.id, line, before, after, change: asked.change } }
  }

  if (pending) return pending.routineId === undefined ? draft() : change(mode === 'suggest')

  let unread: { error: unknown } | undefined
  const route = await routeChatMode<RoutineIntent>({
    mode,
    read: () => readRoutineIntent({ message, routineIsOpen: routine !== undefined }, llmClient, model, onUsage, signal, (error) => { unread = { error } }),
    outcomeOf: (intent) => OUTCOME_OF[intent],
  })
  if (unread) {
    return { kind: 'unchanged', text: `${unreadMessage(unread.error, request.backend)} Then send it again.` }
  }
  if (route?.outcome === 'draft') return draft()
  if (route?.outcome === 'apply') return change(false)
  if (route?.outcome === 'propose') return change(true)
  if (route?.outcome !== 'review') return { kind: 'answer' }
  if (!routine) return { kind: 'check', text: 'No routine is open.' }
  return { kind: 'check', text: missingLine(routine).trim() || 'Nothing is missing: it can be turned on.' }
}

/** The person's yes to a preview. A change is refused if the routine changed since; a new routine is stored switched off. */
export async function acceptRoutineProposal(port: RoutineChatPort, proposal: RoutineProposal): Promise<RoutineChatTurn> {
  if (proposal.kind === 'new') {
    const { routine } = proposal
    const saved = await port.store.update(routine.id, (current) => current ?? routine)
    return saved ? { kind: 'reply', text: `${say('addedRoutine', { name: routine.name })}${missingLine(routine)}` } : { kind: 'unchanged', text: say('nothingAdded') }
  }
  const line = `${describeRoutineChange(proposal.before, proposal.change.ops)}${missingLine(proposal.after)}`
  const applied = await applyProposal(routineChangeBatch(port, proposal.routineId), proposal.change, { label: 'change from chat', describe: () => line, confirmed: true })
  if (applied.status === 'applied') return { kind: 'applied', text: line, routineId: proposal.routineId, actionId: applied.record.actionId }
  if (applied.status === 'stale') return { kind: 'unchanged', text: say('stale') }
  return { kind: 'unchanged', text: applied.status === 'failed' ? say('nothingChangedFailed', { reason: applied.reason }) : say('nothingChanged') }
}

/** The newest logged change of a routine that can still be undone, read from the change log so that it outlives the screen. */
export async function latestRoutineChange(port: RoutineChangePort, routineId: string): Promise<string | undefined> {
  return (await routineChangeHistory(port, routineId).latestUndoable())?.actionId
}

export async function undoRoutineChange(port: RoutineChangePort, routineId: string, actionId: string): Promise<{ ok: boolean; text: string }> {
  const outcome = await routineChangeBatch(port, routineId).undo(actionId)
  return outcome.restored.length > 0 && outcome.conflicts.length === 0
    ? { ok: true, text: 'The change was undone.' }
    : { ok: false, text: 'It could not be undone: the routine has changed since.' }
}
