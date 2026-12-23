// Ready-made starting points for an empty screen. Each is ordinary operations on a new routine: addresses, queries and
// recipients are left empty for the person, and a new routine starts off. Pure.
import { createRoutine, type Routine } from './model.js'
import { applyRoutineOperations, type RoutineOperation } from './operations.js'

export interface RoutineStarter {
  id: string
  name: string
  /** One line saying what it does and what still has to be filled in. */
  about: string
  ops: (timeZone: string) => RoutineOperation[]
}

const weekly = (zone: string): RoutineOperation => ({ op: 'set_schedule', schedule: { rule: { kind: 'weekly', weekday: 1, time: '07:00', zone }, missed: 'run_once' } })

export const ROUTINE_STARTERS: readonly RoutineStarter[] = [
  {
    id: 'watch-page',
    name: 'Watch a page',
    about: 'Each Monday, say what changed on a page. You give the address.',
    ops: (zone) => [
      { op: 'add_step', id: 'page', step: { type: 'fetch_page', title: 'Read the page', url: '' } },
      { op: 'add_step', id: 'changed', step: { type: 'changed_since_last', title: 'Changed since last run?', input: 'page' } },
      { op: 'add_step', id: 'tell', step: { type: 'notify', title: 'Tell me', message: 'The page changed.', inputs: ['changed'], onlyIf: 'changed' } },
      weekly(zone),
    ],
  },
  {
    id: 'weekly-search',
    name: 'Weekly search summary',
    about: 'Each Monday, search the web and keep a short summary. You give the search.',
    ops: (zone) => [
      { op: 'add_step', id: 'search', step: { type: 'web_search', title: 'Search', query: '' } },
      { op: 'add_step', id: 'summary', step: { type: 'ask_model', title: 'Summarise', task: 'summarise', instructions: 'Summarise what is new, in five short points.', inputs: ['search'] } },
      { op: 'add_step', id: 'note', step: { type: 'save_note', title: 'Keep the summary', noteTitle: 'Weekly summary', inputs: ['summary'] } },
      weekly(zone),
    ],
  },
  {
    id: 'mail-digest',
    name: 'Morning mail digest',
    about: 'On weekdays, summarise the last day of mail. Needs the desktop app and a mail account.',
    ops: (zone) => [
      { op: 'add_step', id: 'mail', step: { type: 'read_mail', title: 'Read new mail', sinceHours: 24 } },
      { op: 'add_step', id: 'summary', step: { type: 'ask_model', title: 'Summarise', task: 'summarise', instructions: 'Say what needs an answer today, then the rest in one line each.', inputs: ['mail'] } },
      { op: 'add_step', id: 'note', step: { type: 'save_note', title: 'Keep the digest', noteTitle: 'Mail digest', inputs: ['summary'] } },
      { op: 'set_schedule', schedule: { rule: { kind: 'weekdays', time: '07:30', zone }, missed: 'run_once' } },
    ],
  },
]

export function startRoutine(starter: RoutineStarter, id: string, timeZone: string): Routine {
  const made = applyRoutineOperations(createRoutine({ id, name: starter.name }), starter.ops(timeZone))
  if (!made.ok) throw new Error(made.reasons.map((r) => r.reason).join('; '))
  return made.routine
}
