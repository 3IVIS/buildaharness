// The code checks before a routine can be turned on (plans/aielia_routines_plan.html, section 8). Pure: no node:* and no DOM imports.
import { recurrenceProblem, stepRefProblems } from '@buildaharness/runtime'
import type { RecurrenceProblem, StepRef } from '@buildaharness/runtime'
import type { Routine, RoutineStep } from './model.js'

export type RoutineProblemCode =
  | 'no_steps' | 'bad_schedule' | 'missing_address' | 'bad_address' | 'missing_query' | 'missing_instructions' | 'missing_fields'
  | 'missing_message' | 'missing_recipient' | 'bad_recipient' | 'bad_only_if' | 'bad_input' | 'send_without_draft' | 'no_spend_cap'

export interface RoutineProblem {
  code: RoutineProblemCode
  stepId?: string
  /** A sentence for the person, also sent back to a model. */
  message: string
}

export const usesModel = (step: RoutineStep): boolean =>
  step.type === 'ask_model' || step.type === 'write_email' || (step.type === 'changed_since_last' && !!step.about?.trim())

/** The shape of one address, not a test that it exists. */
const isRecipient = (text: string): boolean => /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(text)

function isWebAddress(text: string): boolean {
  try {
    const url = new URL(text)
    return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password
  } catch {
    return false
  }
}

/** The kind of output a step gives, for the references of later steps. */
export function gives(step: RoutineStep): string | undefined {
  if (step.type === 'changed_since_last' || (step.type === 'ask_model' && step.task === 'judge')) return 'yes_no'
  if (step.type === 'write_email') return 'draft'
  if (step.type === 'send_email' || step.type === 'notify' || step.type === 'save_note') return undefined
  return 'text'
}

function refs(step: RoutineStep): StepRef[] {
  const found: StepRef[] = []
  if (step.onlyIf !== undefined) found.push({ name: 'onlyIf', to: step.onlyIf, kinds: ['yes_no'] })
  if (step.type === 'changed_since_last') found.push({ name: 'input', to: step.input, kinds: ['text'] })
  if (step.type === 'send_email') found.push({ name: 'draft', to: step.draft, kinds: ['draft'] })
  if ('inputs' in step) for (const to of step.inputs) found.push({ name: 'input', to })
  return found
}

const SCHEDULE_WORDS: Record<RecurrenceProblem, string> = {
  bad_kind: 'that kind of schedule is not one there is',
  bad_time: 'the time is not a time of day',
  bad_date: 'the date is not a date',
  bad_weekday: 'the day of the week is not one of the seven',
  bad_day: 'the day of the month must be from 1 to 31',
  bad_interval: 'the hours between runs must be a whole number, at least 1',
  bad_zone: 'there is no time zone with that name',
}
export const scheduleProblemWords = (problem: RecurrenceProblem): string => SCHEDULE_WORDS[problem]

/** Why the routine cannot be turned on; empty when it can. */
export function routineProblems(routine: Routine): RoutineProblem[] {
  const problems: RoutineProblem[] = []
  const add = (code: RoutineProblemCode, message: string, stepId?: string) => problems.push({ code, message, ...(stepId && { stepId }) })
  const steps = [...routine.steps].sort((a, b) => a.order - b.order)
  const label = (stepId: string) => `step ${steps.findIndex((s) => s.id === stepId) + 1}`

  if (steps.length === 0) add('no_steps', 'the routine has no steps')
  const schedule = recurrenceProblem(routine.schedule.rule)
  if (schedule) add('bad_schedule', `the schedule cannot be used: ${scheduleProblemWords(schedule)}`)

  for (const step of steps) {
    const at = label(step.id)
    const need = (value: string, code: RoutineProblemCode, what: string) => { if (!value.trim()) add(code, `${at} has no ${what}`, step.id) }
    switch (step.type) {
      case 'fetch_page':
        if (!step.url.trim()) add('missing_address', `${at} has no page address`, step.id)
        else if (!isWebAddress(step.url)) add('bad_address', `${at}: "${step.url}" is not a web address`, step.id)
        break
      case 'web_search': need(step.query, 'missing_query', 'search query'); break
      case 'ask_model':
        need(step.instructions, 'missing_instructions', 'instructions')
        if (step.task === 'extract' && !step.fields?.length) add('missing_fields', `${at} does not say what to extract`, step.id)
        break
      case 'write_email': need(step.instructions, 'missing_instructions', 'instructions'); break
      case 'notify': need(step.message, 'missing_message', 'message'); break
      case 'send_email':
        if (step.to.length === 0) add('missing_recipient', `${at} has no recipient`, step.id)
        for (const to of step.to) if (!isRecipient(to)) add('bad_recipient', `${at}: "${to}" is not an email address`, step.id)
        break
      default: break
    }
  }

  for (const p of stepRefProblems(steps, { refs, gives })) {
    const at = label(p.stepId)
    const code = p.name === 'draft' ? 'send_without_draft' : p.name === 'onlyIf' ? 'bad_only_if' : 'bad_input'
    if (p.code === 'missing') add(code, `${at} depends on a step that was removed; open it and choose another, or undo`, p.stepId)
    else if (p.name === 'draft') add('send_without_draft', `${at} sends without a draft written by an earlier step`, p.stepId)
    else if (p.name === 'onlyIf') add('bad_only_if', `${at}: "only if" must name an earlier step that answers yes or no`, p.stepId)
    else add('bad_input', `${at} uses the output of a step that comes after it or has none`, p.stepId)
  }

  if (steps.some(usesModel) && (routine.limits.perRunUsd === undefined || routine.limits.perDayUsd === undefined)) {
    add('no_spend_cap', 'a routine that uses a model needs a spend cap per run and per day')
  }
  return problems
}
