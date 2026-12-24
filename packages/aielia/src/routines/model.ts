// The stored routine and run of Aielia Routines (plans/aielia_routines_plan.html, section 3): versioned schemas, and reading a stored
// record. A damaged record is refused with the reason, never loaded partly. Addresses, queries and recipients are typed values here; no
// field is ever filled from a model's run output. An incomplete step (no address yet) is a valid draft: checks.ts says why it cannot be
// turned on. Pure: no node:* and no DOM imports.
import { z } from 'zod'
import { allowedTargets, defineFormat } from '@buildaharness/runtime'
import type { FormatRead, RecurrenceRule } from '@buildaharness/runtime'

export const ROUTINE_VERSION = 1

const id = z.string().min(1)
const zoned = { zone: z.string(), time: z.string() }

/** The rule of parts.recurrence. Whether a zone or time can be used is `recurrenceProblem`'s to say. */
export const RoutineRuleSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('manual') }).strict(),
  z.object({ kind: z.literal('once'), date: z.string(), ...zoned }).strict(),
  z.object({ kind: z.literal('hours'), every: z.number() }).strict(),
  z.object({ kind: z.literal('daily'), ...zoned }).strict(),
  z.object({ kind: z.literal('weekdays'), ...zoned }).strict(),
  z.object({ kind: z.literal('weekly'), weekday: z.number(), ...zoned }).strict(),
  z.object({ kind: z.literal('monthly'), day: z.number(), ...zoned }).strict(),
]) satisfies z.ZodType<RecurrenceRule>

export const RoutineScheduleSchema = z.object({ rule: RoutineRuleSchema, missed: z.enum(['run_once', 'skip']) }).strict()

const base = {
  id,
  /** Position among the steps, from 0. */
  order: z.number().int().min(0),
  title: z.string(),
  /** The step runs only when this earlier yes/no step said yes. */
  onlyIf: id.optional(),
}
/** Ids of earlier steps whose output this one is given. */
const inputs = z.array(id)

/** The parameters of each step type, without what every step has. */
export const ROUTINE_STEP_PARAMS = {
  fetch_page: { url: z.string() },
  changed_since_last: { input: z.string(), about: z.string().optional() },
  web_search: { query: z.string(), maxResults: z.number().int().min(1).max(20).optional() },
  read_mail: { folder: z.string().optional(), from: z.string().optional(), sinceHours: z.number().int().min(1).max(8760).optional() },
  ask_model: { task: z.enum(['summarise', 'extract', 'judge']), instructions: z.string(), inputs, fields: z.array(z.string().min(1)).optional() },
  write_email: { instructions: z.string(), inputs },
  send_email: { draft: z.string(), to: z.array(z.string()) },
  notify: { message: z.string(), inputs },
  save_note: { noteTitle: z.string(), inputs },
} as const

const step = <T extends keyof typeof ROUTINE_STEP_PARAMS>(type: T) => ({ ...base, type: z.literal(type) })

export const RoutineStepSchema = z.discriminatedUnion('type', [
  z.object({ ...step('fetch_page'), ...ROUTINE_STEP_PARAMS.fetch_page }).strict(),
  z.object({ ...step('changed_since_last'), ...ROUTINE_STEP_PARAMS.changed_since_last }).strict(),
  z.object({ ...step('web_search'), ...ROUTINE_STEP_PARAMS.web_search }).strict(),
  z.object({ ...step('read_mail'), ...ROUTINE_STEP_PARAMS.read_mail }).strict(),
  z.object({ ...step('ask_model'), ...ROUTINE_STEP_PARAMS.ask_model }).strict(),
  z.object({ ...step('write_email'), ...ROUTINE_STEP_PARAMS.write_email }).strict(),
  z.object({ ...step('send_email'), ...ROUTINE_STEP_PARAMS.send_email }).strict(),
  z.object({ ...step('notify'), ...ROUTINE_STEP_PARAMS.notify }).strict(),
  z.object({ ...step('save_note'), ...ROUTINE_STEP_PARAMS.save_note }).strict(),
])
export type RoutineStep = z.infer<typeof RoutineStepSchema>
export type RoutineStepType = RoutineStep['type']

export const RoutineLimitsSchema = z.object({
  perRunUsd: z.number().positive().optional(),
  perDayUsd: z.number().positive().optional(),
  runMinutes: z.number().positive(),
}).strict()

/** Q4: what a new routine starts with. */
export const DEFAULT_ROUTINE_LIMITS = { perRunUsd: 0.2, perDayUsd: 1, runMinutes: 10 }

export const RoutineSchema = z.object({
  formatVersion: z.literal(ROUTINE_VERSION),
  id,
  name: z.string(),
  description: z.string(),
  on: z.boolean(),
  schedule: RoutineScheduleSchema,
  steps: z.array(RoutineStepSchema),
  limits: RoutineLimitsSchema,
  /** Who may be sent to without asking. Holds only for the revision it names (`unattendedRecipients`). */
  allowance: z.object({ recipients: z.array(z.string()), revision: z.number().int() }).strict().optional(),
  /** Only goes up. */
  revision: z.number().int().min(0),
})
export type Routine = z.infer<typeof RoutineSchema>

export function unattendedRecipients(routine: Routine): string[] {
  const { allowance } = routine
  return allowedTargets(allowance && { targets: allowance.recipients, revision: allowance.revision }, routine.revision)
}

/** Every address the routine's send steps name. */
export function routineRecipients(routine: Routine): string[] {
  return [...new Set(routine.steps.flatMap((s) => (s.type === 'send_email' ? s.to : [])))]
}

/**
 * The person's own yes to sending without being asked, or its withdrawal. Only a click or a typed command may call
 * this: it is not a routine operation, so chat cannot reach it.
 */
export function allowSending(routine: Routine, allow: boolean): Routine {
  const { allowance: _old, ...rest } = routine
  return allow ? { ...rest, allowance: { recipients: routineRecipients(routine), revision: routine.revision } } : rest
}

export const RoutineRunStateSchema = z.enum(['queued', 'running', 'waiting_for_approval', 'done', 'stopped', 'failed', 'skipped', 'missed'])

export const RoutineRunSchema = z.object({
  formatVersion: z.literal(ROUTINE_VERSION),
  id,
  routineId: id,
  revision: z.number().int().min(0),
  trigger: z.enum(['schedule', 'catch_up', 'person', 'test']),
  state: RoutineRunStateSchema,
  startedAt: z.number(),
  endedAt: z.number().optional(),
  /** Why it failed, was skipped or was stopped. */
  reason: z.string().optional(),
  /** Set when a send may have happened and was not confirmed; it is never repeated. */
  maybeSent: z.boolean().optional(),
  /** What the run's model calls have cost. */
  costUsd: z.number().optional(),
  steps: z.array(z.object({
    stepId: id,
    state: z.enum(['pending', 'running', 'waiting_for_approval', 'done', 'failed', 'skipped']),
    /** Clipped. */
    input: z.string().optional(),
    output: z.string().optional(),
    ms: z.number().optional(),
    costUsd: z.number().optional(),
  }).strict()),
})
export type RoutineRun = z.infer<typeof RoutineRunSchema>

const routineFormat = defineFormat<Routine>({ name: 'routine', current: ROUTINE_VERSION, schema: RoutineSchema })
const runFormat = defineFormat<RoutineRun>({ name: 'routine run', current: ROUTINE_VERSION, schema: RoutineRunSchema })

export const readRoutine = (raw: unknown): FormatRead<Routine> => routineFormat.read(raw)
export const readRoutineRun = (raw: unknown): FormatRead<RoutineRun> => runFormat.read(raw)

/** A new routine: off, by hand, with the default limits. */
export function createRoutine(o: { id: string; name: string; description?: string }): Routine {
  return { formatVersion: ROUTINE_VERSION, id: o.id, name: o.name, description: o.description ?? '', on: false, schedule: { rule: { kind: 'manual' }, missed: 'run_once' }, steps: [], limits: { ...DEFAULT_ROUTINE_LIMITS }, revision: 0 }
}
