// The only way a routine's steps, schedule and limits change (plans/aielia_routines_plan.html, section 8), by hand or by a model: typed
// operations, checked, applied all or none. The rules plug into the shared operation_batch part; applyRoutineOperations runs the same
// rules in memory. No operation can turn a routine on or allow a send: those are the person's own actions. A step may be incomplete
// (checks.ts says what is missing); it may not be malformed. Reasons are sent back to a model, so they are plain sentences. Pure.
import { z } from 'zod'
import { addTreeItem, applyOperations, carryAllowance, moveTreeItem, recurrenceProblem, removeTreeItem } from '@buildaharness/runtime'
import type { BatchDraft, OperationRules } from '@buildaharness/runtime'
import { scheduleProblemWords } from './checks.js'
import { ROUTINE_STEP_PARAMS, RoutineLimitsSchema, RoutineScheduleSchema, RoutineStepSchema } from './model.js'
import type { Routine, RoutineStep } from './model.js'

const id = z.string().min(1)
const index = z.number().int().min(0).optional()

/** A step as typed in `add_step`: its type and parameters; the rest is filled with blanks. */
const newStep = z.object({ type: z.enum(Object.keys(ROUTINE_STEP_PARAMS) as [RoutineStep['type'], ...RoutineStep['type'][]]), title: z.string().optional() }).passthrough()

export const RoutineOperationSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add_step'), id, index, step: newStep }).strict(),
  /** `set` replaces the named fields; `onlyIf: null` removes the condition. The type cannot change. */
  z.object({ op: z.literal('update_step'), id, set: z.record(z.string(), z.unknown()) }).strict(),
  z.object({ op: z.literal('move_step'), id, index: z.number().int().min(0) }).strict(),
  z.object({ op: z.literal('remove_step'), id }).strict(),
  z.object({ op: z.literal('set_schedule'), schedule: RoutineScheduleSchema }).strict(),
  /** `null` removes a spend cap. */
  z.object({ op: z.literal('set_limits'), perRunUsd: z.number().positive().nullable().optional(), perDayUsd: z.number().positive().nullable().optional(), runMinutes: z.number().positive().optional() }).strict(),
  z.object({ op: z.literal('update_routine'), name: z.string().min(1).optional(), description: z.string().optional() }).strict(),
])
export type RoutineOperation = z.infer<typeof RoutineOperationSchema>

/** The routine as the items operation_batch and the change log work on: `routine` and `step:<id>`. */
export type RoutineHeader = Omit<Routine, 'steps' | 'revision'>
export type RoutineItem = RoutineHeader | RoutineStep

export function routineItems(routine: Routine): { id: string; state: RoutineItem }[] {
  const { steps, revision: _revision, ...header } = routine
  return [{ id: 'routine', state: header }, ...steps.map((s) => ({ id: `step:${s.id}`, state: s }))]
}

export function routineFromItems(items: readonly { id: string; state: RoutineItem }[], revision: number): Routine {
  const header = items.find((i) => i.id === 'routine')?.state as RoutineHeader
  const steps = items.filter((i) => i.id.startsWith('step:')).map((i) => i.state as RoutineStep).sort((a, b) => a.order - b.order)
  return { ...header, steps, revision }
}

const stepsIn = (draft: BatchDraft<RoutineItem>): RoutineStep[] =>
  draft.ids().filter((i) => i.startsWith('step:')).map((i) => draft.get(i) as RoutineStep).sort((a, b) => a.order - b.order)
const header = (draft: BatchDraft<RoutineItem>): RoutineHeader => draft.get('routine') as RoutineHeader

/** Writes a changed step list: only the items that differ. A change of steps withdraws the send allowance. */
function putSteps(draft: BatchDraft<RoutineItem>, before: readonly RoutineStep[], after: readonly RoutineStep[]): void {
  const old = new Map(before.map((s) => [s.id, s]))
  let changed = false
  for (const step of after) {
    if (JSON.stringify(old.get(step.id)) !== JSON.stringify(step)) { draft.set(`step:${step.id}`, step); changed = true }
    old.delete(step.id)
  }
  for (const gone of old.keys()) { draft.delete(`step:${gone}`); changed = true }
  const { allowance, ...rest } = header(draft)
  if (changed && allowance) draft.set('routine', rest)
}

const BLANKS: Record<string, unknown> = { url: '', input: '', query: '', instructions: '', inputs: [], draft: '', to: [], message: '', noteTitle: '' }

function blanks(type: RoutineStep['type']): Record<string, unknown> {
  const found: Record<string, unknown> = type === 'ask_model' ? { task: 'summarise' } : {}
  for (const key of Object.keys(ROUTINE_STEP_PARAMS[type])) if (key in BLANKS) found[key] = structuredClone(BLANKS[key])
  return found
}

function parsedStep(candidate: unknown): RoutineStep | string {
  const parsed = RoutineStepSchema.safeParse(candidate)
  if (parsed.success) return parsed.data
  return fieldProblem(parsed.error.issues[0]!)
}

const FIELD_NAMES: Record<string, string> = {
  url: 'the page address', query: 'what to search for', maxResults: 'the number of results', sinceHours: 'the number of hours',
  to: 'the recipients', task: 'the task', instructions: 'the instructions', fields: 'what to extract', title: 'the title',
  perRunUsd: 'the spend cap per run', perDayUsd: 'the spend cap per day', runMinutes: 'the longest run', name: 'the name',
}

/** A value that does not fit, as a sentence that names the field as the screen does. */
function fieldProblem(issue: z.ZodIssue): string {
  const key = String(issue.path.filter((p) => typeof p === 'string').at(-1) ?? '')
  const field = FIELD_NAMES[key] ?? (key || 'the value')
  if (issue.code === 'too_big') return `${field} can be at most ${issue.maximum}`
  if (issue.code === 'too_small' && (issue.origin === 'number' || issue.origin === 'int')) return `${field} must be ${issue.inclusive ? 'at least' : 'more than'} ${issue.minimum}`
  return `${field} is not valid (${issue.message.toLowerCase()})`
}

export const routineRules: OperationRules<RoutineItem, RoutineOperation> = {
  apply(draft, raw) {
    const parsed = RoutineOperationSchema.safeParse(raw)
    if (!parsed.success) return fieldProblem(parsed.error.issues[0]!)
    const op = parsed.data
    const steps = stepsIn(draft)
    const missing = (stepId: string) => `there is no step ${stepId}`

    switch (op.op) {
      case 'add_step': {
        const step = parsedStep({ title: '', ...blanks(op.step.type), ...op.step, id: op.id, order: 0 })
        if (typeof step === 'string') return step
        const result = addTreeItem<RoutineStep & { parentId?: string }>(steps, step, { index: op.index })
        if (!result.ok) return `there is already a step ${op.id}`
        return putSteps(draft, steps, result.items)
      }
      case 'update_step': {
        const current = steps.find((s) => s.id === op.id)
        if (!current) return missing(op.id)
        for (const fixed of ['id', 'type', 'order']) if (fixed in op.set) return `"${fixed}" of a step cannot be changed`
        const next: Record<string, unknown> = { ...current, ...op.set }
        for (const [key, value] of Object.entries(op.set)) if (value === null) delete next[key]
        const step = parsedStep(next)
        if (typeof step === 'string') return step
        return putSteps(draft, steps, steps.map((s) => (s.id === op.id ? step : s)))
      }
      case 'move_step': {
        const result = moveTreeItem<RoutineStep & { parentId?: string }>(steps, op.id, { index: op.index })
        if (!result.ok) return missing(op.id)
        return putSteps(draft, steps, result.items)
      }
      case 'remove_step': {
        const result = removeTreeItem<RoutineStep & { parentId?: string }>(steps, op.id)
        if (!result.ok) return missing(op.id)
        return putSteps(draft, steps, result.items)
      }
      case 'set_schedule': {
        const problem = recurrenceProblem(op.schedule.rule)
        if (problem) return `the schedule cannot be used: ${scheduleProblemWords(problem)}`
        return draft.set('routine', { ...header(draft), schedule: op.schedule })
      }
      case 'set_limits': {
        const { op: _op, ...set } = op
        const limits: Record<string, unknown> = { ...header(draft).limits }
        for (const [key, value] of Object.entries(set)) {
          if (value === null) delete limits[key]
          else if (value !== undefined) limits[key] = value
        }
        return draft.set('routine', { ...header(draft), limits: RoutineLimitsSchema.parse(limits) })
      }
      case 'update_routine': {
        const { op: _op, ...set } = op
        return draft.set('routine', { ...header(draft), ...set })
      }
    }
  },
}

/** The revision after a change; an allowance that survived the change (steps untouched) carries over to it. */
export function withNextRevision(before: Routine, after: Routine): Routine {
  const revision = before.revision + 1
  const { allowance, ...rest } = after
  const held = carryAllowance(allowance && { targets: allowance.recipients, revision: allowance.revision }, before.revision, revision)
  return { ...rest, ...(held && { allowance: { recipients: held.targets, revision: held.revision } }), revision }
}

export type RoutineApplyResult =
  | { ok: true; routine: Routine; changed: boolean }
  | { ok: false; stale: boolean; reasons: { index?: number; reason: string }[] }

export function applyRoutineOperations(routine: Routine, ops: readonly unknown[], options: { baseRevision?: number } = {}): RoutineApplyResult {
  if (options.baseRevision !== undefined && options.baseRevision !== routine.revision) {
    return { ok: false, stale: true, reasons: [{ reason: `the routine is at revision ${routine.revision}, not ${options.baseRevision}` }] }
  }
  const result = applyOperations<RoutineItem, RoutineOperation>(routineItems(routine), ops as RoutineOperation[], routineRules)
  if (!result.ok) return { ok: false, stale: false, reasons: result.reasons }
  const { changed } = result
  if (!changed) return { ok: true, routine, changed }
  return { ok: true, routine: withNextRevision(routine, routineFromItems(result.items, 0)), changed }
}
