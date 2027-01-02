// Ready-made starting points for an empty screen. Each is ordinary operations on a new routine: addresses, queries and
// recipients are left empty for the person, and a new routine starts off. Pure.
import { messages } from '@buildaharness/runtime/i18n'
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

const KEY_POINTS =
  'Work out what kind of page this is and give, in a few short lines, what someone watching it would most want to know: for a product, its name, ' +
  'price, any earlier price or offer and whether it is available; for an event, its date, place and whether places are left; for an article or ' +
  'announcement, what is new. Leave out menus, adverts and other items. Say so if the page does not show it.'

const english = {
  digestName: 'Morning mail digest',
  digestAbout: 'On weekdays, summarise the last day of mail. Needs the desktop app and a mail account.',
  readNewMail: 'Read new mail',
  keepDigest: 'Keep the digest',
  mailDigest: 'Mail digest',
  watchName: 'Watch a page',
  watchAbout: 'Each Monday, tell you when what matters on a page changed. You give the address.',
  readPage: 'Read the page',
  pickOut: 'Pick out what matters',
  changedSince: 'Changed since last run?',
  tellMe: 'Tell me',
  pageChanged: 'The page changed.',
  searchName: 'Weekly search summary',
  searchAbout: 'Each Monday, search the web and keep a short summary. You give the search.',
  searchStep: 'Search',
  summariseStep: 'Summarise',
  keepSummary: 'Keep the summary',
  weeklySummary: 'Weekly summary',
}
const t = messages('aielia.routine-starters', english)

export const ROUTINE_STARTERS: readonly RoutineStarter[] = [
  {
    id: 'watch-page',
    get name() { return t('watchName') },
    get about() { return t('watchAbout') },
    ops: (zone) => [
      { op: 'add_step', id: 'page', step: { type: 'fetch_page', title: t('readPage'), url: '' } },
      { op: 'add_step', id: 'key', step: { type: 'ask_model', title: t('pickOut'), task: 'summarise', instructions: KEY_POINTS, inputs: ['page'] } },
      { op: 'add_step', id: 'changed', step: { type: 'changed_since_last', title: t('changedSince'), input: 'page', about: 'the main information of the page, not its menus, adverts or suggestions' } },
      { op: 'add_step', id: 'tell', step: { type: 'notify', title: t('tellMe'), message: t('pageChanged'), inputs: ['key'], onlyIf: 'changed' } },
      weekly(zone),
    ],
  },
  {
    id: 'weekly-search',
    get name() { return t('searchName') },
    get about() { return t('searchAbout') },
    ops: (zone) => [
      { op: 'add_step', id: 'search', step: { type: 'web_search', title: t('searchStep'), query: '' } },
      { op: 'add_step', id: 'summary', step: { type: 'ask_model', title: t('summariseStep'), task: 'summarise', instructions: 'Summarise what is new, in five short points.', inputs: ['search'] } },
      { op: 'add_step', id: 'note', step: { type: 'save_note', title: t('keepSummary'), noteTitle: t('weeklySummary'), inputs: ['summary'] } },
      weekly(zone),
    ],
  },
  {
    id: 'mail-digest',
    get name() { return t('digestName') },
    get about() { return t('digestAbout') },
    ops: (zone) => [
      { op: 'add_step', id: 'mail', step: { type: 'read_mail', title: t('readNewMail'), sinceHours: 24 } },
      { op: 'add_step', id: 'summary', step: { type: 'ask_model', title: t('summariseStep'), task: 'summarise', instructions: 'Say what needs an answer today, then the rest in one line each.', inputs: ['mail'] } },
      { op: 'add_step', id: 'note', step: { type: 'save_note', title: t('keepDigest'), noteTitle: t('mailDigest'), inputs: ['summary'] } },
      { op: 'set_schedule', schedule: { rule: { kind: 'weekdays', time: '07:30', zone }, missed: 'run_once' } },
    ],
  },
]

export function startRoutine(starter: RoutineStarter, id: string, timeZone: string): Routine {
  const made = applyRoutineOperations(createRoutine({ id, name: starter.name }), starter.ops(timeZone))
  if (!made.ok) throw new Error(made.reasons.map((r) => r.reason).join('; '))
  return made.routine
}
