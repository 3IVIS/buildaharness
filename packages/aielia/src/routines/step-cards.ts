// What a screen says about each step of a routine, and which earlier steps a step can be pointed at. Pure, so every surface
// says the same about what asks first and what leaves the device (plans/aielia_routines_plan.html, section 7).
import { messages } from '@buildaharness/runtime/i18n'
import { allAllowed, grantAllowance } from '@buildaharness/runtime'
import { gives } from './checks.js'
import { unattendedRecipients } from './model.js'
import type { Routine, RoutineStep, RoutineStepType } from './model.js'

const labelsEnglish = {
  fetch_page: 'Fetch a page',
  changed_since_last: 'Changed since last run?',
  web_search: 'Search the web',
  read_mail: 'Read mail',
  ask_model: 'Ask the model',
  write_email: 'Draft an email',
  send_email: 'Send an email',
  notify: 'Notify me',
  save_note: 'Save a note',
}
const labels = messages('aielia.routine-steps', labelsEnglish)

export const ROUTINE_STEP_LABELS: Record<RoutineStepType, string> = {
  get fetch_page() { return labels('fetch_page') },
  get changed_since_last() { return labels('changed_since_last') },
  get web_search() { return labels('web_search') },
  get read_mail() { return labels('read_mail') },
  get ask_model() { return labels('ask_model') },
  get write_email() { return labels('write_email') },
  get send_email() { return labels('send_email') },
  get notify() { return labels('notify') },
  get save_note() { return labels('save_note') },
}

export interface StepRefChoice {
  id: string
  /** "2. Changed since last run?" */
  label: string
}

export interface StepCard {
  id: string
  type: RoutineStepType
  /** Position from 1. */
  number: number
  title: string
  /** The step's own values in one line; empty when nothing is filled in. */
  detail: string
  /** "only if step 2 says yes"; absent without a condition. */
  condition?: string
  asksFirst: boolean
  /** What leaves the device when it runs; absent when nothing does. */
  leaves?: string
  /** The earlier steps this one can name, by what they give. */
  choices: { yesNo: StepRefChoice[]; text: StepRefChoice[]; draft: StepRefChoice[]; output: StepRefChoice[] }
}

const sorted = (routine: Routine): RoutineStep[] => [...routine.steps].sort((a, b) => a.order - b.order)
const titleOf = (step: RoutineStep): string => step.title.trim() || ROUTINE_STEP_LABELS[step.type]

function detail(step: RoutineStep): string {
  switch (step.type) {
    case 'fetch_page': return step.url
    case 'web_search': return step.query
    case 'read_mail': return [step.folder, step.from && `from ${step.from}`, step.sinceHours && `last ${step.sinceHours} hours`].filter(Boolean).join(', ')
    case 'ask_model': return step.task === 'judge' ? step.instructions && `Yes or no: ${step.instructions}` : step.instructions
    case 'write_email': return step.instructions
    case 'send_email': return step.to.length ? `to ${step.to.join(', ')}` : ''
    case 'notify': return step.message
    case 'save_note': return step.noteTitle
    case 'changed_since_last': return step.about ? `only the part about ${step.about}` : ''
  }
}

function leaves(step: RoutineStep): string | undefined {
  switch (step.type) {
    case 'changed_since_last': return step.about?.trim() ? 'When the text differs, the old and new text go to the model provider.' : undefined
    case 'fetch_page': return 'The address is requested from the web.'
    case 'web_search': return 'The query goes to the search service.'
    case 'ask_model':
    case 'write_email': return 'The instructions and the chosen outputs go to the model provider.'
    case 'send_email': return 'The draft goes to the recipients.'
    default: return undefined
  }
}

/** The numbers of the steps that use this one's output or answer: what breaks if it is removed. */
export function stepsUsing(routine: Routine, stepId: string): number[] {
  return sorted(routine).flatMap((s, i) => {
    const uses = [s.onlyIf, s.type === 'changed_since_last' && s.input, s.type === 'send_email' && s.draft, ...('inputs' in s ? s.inputs : [])]
    return uses.includes(stepId) ? [i + 1] : []
  })
}

/** A stored step output as words: a yes/no answer says so, a text is the text, anything else is shown as it is. */
export function stepOutputText(output: string): string {
  // the start of the part's own JSON, which is still there when a long output was clipped
  const answer = /^\{"yes":(true|false)(,"assumed":true)?/.exec(output)
  if (answer) return answer[2] ? 'yes (assumed, because this is a test)' : answer[1] === 'true' ? 'yes' : 'no'
  try {
    const { text } = JSON.parse(output) as { text?: unknown }
    return typeof text === 'string' ? text : output
  } catch {
    return output
  }
}

/** What a "changed since last run?" step found to differ, from its stored (possibly clipped) output. */
export function stepChanges(output: string): { type: 'add' | 'del'; text: string }[] | undefined {
  const found = /^\{"yes":true,"first":false,"diff":("(?:[^"\\]|\\.)*")/.exec(output)
  if (!found) return undefined
  const lines = (JSON.parse(found[1]!) as string).split('\n').filter((l) => /^[+-] /.test(l))
  return lines.length ? lines.map((l) => ({ type: l.startsWith('+') ? 'add' as const : 'del' as const, text: l.slice(2) })) : undefined
}

export function routineStepCards(routine: Routine): StepCard[] {
  const steps = sorted(routine)
  const allowed = grantAllowance(unattendedRecipients(routine), routine.revision)
  return steps.map((step, i) => {
    const earlier = steps.slice(0, i).map((s, n) => ({ kind: gives(s), id: s.id, label: `${n + 1}. ${titleOf(s)}` }))
    const of = (...kinds: string[]): StepRefChoice[] => earlier.filter((e) => e.kind && kinds.includes(e.kind)).map(({ id, label }) => ({ id, label }))
    const at = step.onlyIf === undefined ? -1 : steps.findIndex((s) => s.id === step.onlyIf)
    const out = leaves(step)
    return {
      id: step.id,
      type: step.type,
      number: i + 1,
      title: titleOf(step),
      detail: detail(step) ?? '',
      ...(step.onlyIf !== undefined && { condition: at < 0 ? 'only if a removed step says yes (choose another)' : `only if step ${at + 1} says yes` }),
      asksFirst: step.type === 'send_email' && !allAllowed(allowed, routine.revision, step.to),
      ...(out && { leaves: out }),
      choices: { yesNo: of('yes_no'), text: of('text'), draft: of('draft'), output: of('text', 'yes_no', 'draft') },
    }
  })
}
