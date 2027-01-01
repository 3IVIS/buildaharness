// What the answer turn of the Routines chat is given: the open routine, what stops it being turned on, and its recent runs. Everything a
// step saw or produced is marked as outside content. The turn has no tools: a run can hold mail or page text, and nothing here may be sent
// anywhere. Pure: no node:* and no DOM imports.
import { usdText } from './overview.js'
import { stepOutputText } from './step-cards.js'
import { recurrenceWords, UNTRUSTED_CONTENT_PROMPT, wrapUntrusted } from '@buildaharness/runtime'
import type { TurnContextSource } from '@buildaharness/runtime'
import { buildAssistantOptions, type AssistantPlatform } from '../assistant-options.js'
import type { PersonalAssistantOptions } from '../assistant.js'
import type { AssistantConfig } from '../config.js'
import { routineProblems } from './checks.js'
import type { Routine, RoutineRun } from './model.js'
import type { RoutineStore } from './store.js'

export interface RoutineContextPort {
  store: Pick<RoutineStore, 'get' | 'runsOf'>
  /** The open routine, if any. */
  routineId(): string | undefined
  /** The run the person asked to have explained. */
  focusRunId?(): string | undefined
}

const RECENT_RUNS = 5
const MAX_STEP_CHARS = 600
const MAX_FOCUS_CHARS = 2000

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text)
const when = (at: number) => new Date(at).toISOString()

function runText(routine: Routine, run: RoutineRun, maxChars: number): string {
  const number = (stepId: string) => routine.steps.findIndex((s) => s.id === stepId) + 1 || stepId
  const lines = run.steps.map((s) => `  step ${number(s.stepId)}: ${s.state}${s.output ? `: ${clip(stepOutputText(s.output), maxChars)}` : ''}`)
  return [
    `Run started ${when(run.startedAt)} (${run.trigger}): ${run.state}${run.reason ? `, ${run.reason}` : ''}${run.maybeSent ? ', an email may have been sent' : ''}${run.costUsd !== undefined ? `, cost ${usdText(run.costUsd)}` : ''}`,
    ...lines,
  ].join('\n')
}

export async function renderRoutineContext(port: RoutineContextPort): Promise<string> {
  const id = port.routineId()
  const found = id === undefined ? undefined : await port.store.get(id)
  const role = 'You help the person with their routines. This reply cannot change, run, send, approve or turn on anything: never say you did. The buttons on the page do those. ' +
    'This chat also cannot open web pages, search or read mail, but the steps of a routine can. Asked for that, say so and offer to make a routine for it, ' +
    'which the person then accepts and starts with its run button; do not tell them to go and look themselves. ' +
    'It also cannot remember or record a setting or preference: never say something was noted or saved. Whether a routine sends email without asking is set only by the person, with the "Allow sending without asking" button on the routine in Aielia on the computer (the web page cannot send email). ' +
    'Answer in plain words: never quote JSON, field names or ids from the data below, and name a step by its number and title. ' +
    'Explain a failed run from its recorded reason only: a refused token or key will fail again until it is fixed, so do not call it temporary.'
  if (found?.status !== 'ok') return `[${role} No routine is open.]`
  const routine = found.value
  const focus = port.focusRunId?.()
  const all = [...(await port.store.runsOf(routine.id))].sort((a, b) => b.startedAt - a.startedAt)
  const runs = focus === undefined ? all.slice(0, RECENT_RUNS) : all.filter((r) => r.id === focus)
  const definition = JSON.stringify({ name: routine.name, description: routine.description, on: routine.on, schedule: recurrenceWords(routine.schedule.rule), limits: routine.limits, steps: routine.steps })
  const problems = routineProblems(routine).map((p) => p.message)
  const data = [
    `Routine: ${definition}`,
    problems.length ? `It cannot be turned on yet: ${problems.join('; ')}.` : '',
    runs.length ? runs.map((r) => runText(routine, r, focus === undefined ? MAX_STEP_CHARS : MAX_FOCUS_CHARS)).join('\n') : focus === undefined ? 'It has not run yet.' : 'That run is no longer stored.',
  ].filter(Boolean).join('\n')
  return `[${role} ${focus === undefined ? '' : 'Explain the run below: what each step did and why it ended as it did. '}${UNTRUSTED_CONTENT_PROMPT}]\n${wrapUntrusted(data)}`
}

export function routineContextSource(port: RoutineContextPort): TurnContextSource {
  return async () => renderRoutineContext(port)
}

/** The Routines chat's assistant: the shared options, plan mode off, the routine as context and no tool at all. */
export function buildRoutineAssistantOptions(config: AssistantConfig, platform: AssistantPlatform, port: RoutineContextPort): PersonalAssistantOptions {
  const { fileTools: _files, shellTools: _shell, actionTools: _actions, ...safe } = platform
  return { ...buildAssistantOptions({ ...config, planMode: 'legacy' }, safe), appContext: routineContextSource(port), toolAllowList: [] }
}
