// `aielia routines` and `/routines`: the argument handling and what is said, for any surface that types commands. Turning
// on and approving are the person's own typed commands. The runner and store come in as ports. No node:* and no DOM imports.
import { usdText } from './overview.js'
import { mailStepPreview } from '@buildaharness/runtime/mail'
import { approvalCode, recurrenceWords } from '@buildaharness/runtime'
import { routineProblems } from './checks.js'
import { runHeadline } from './history.js'
import type { Routine, RoutineRun } from './model.js'
import type { RoutineRunner } from './runner.js'
import type { RoutineStore } from './store.js'

export const ROUTINES_USAGE = [
  'routines list                  all routines',
  'routines show <routine>        steps, schedule, limits and what is missing',
  'routines run <routine>         run it now',
  'routines test <routine>        run it now without sending, as if a watched page had changed',
  'routines test --as-is <routine>  the same, comparing with the page as it is',
  'routines approve [<run> [code]]  what waits for you; with the code, send it',
  'routines discard <run>         drop a waiting run',
  'routines on|off <routine>      switch its schedule on or off',
  'routines pause | resume        stop or carry on all routines',
  'routines email-me [on|off]     email yourself when a scheduled run waits for you (off at first)',
  'routines history [<routine>]   past runs',
  'routines export <file> [<routine>]',
  'routines import <file>         imported routines arrive switched off',
  'routines daemon                run the schedules until stopped',
].join('\n')

export type RoutinesCommand =
  | { kind: 'list' | 'pause' | 'resume' | 'daemon' | 'help' }
  | { kind: 'show' | 'run' | 'on' | 'off'; routine: string }
  | { kind: 'test'; routine: string; asIs?: true }
  | { kind: 'approve'; run?: string; code?: string }
  | { kind: 'discard'; run: string }
  | { kind: 'email-me'; on?: boolean }
  | { kind: 'history'; routine?: string }
  | { kind: 'export'; file: string; routine?: string }
  | { kind: 'import'; file: string }
  | { kind: 'error'; message: string }

/** The words after `routines`. A routine's name may have spaces. */
export function parseRoutinesCommand(words: readonly string[]): RoutinesCommand {
  const [verb = 'list', ...rest] = words.filter(Boolean)
  const all = rest.join(' ')
  const wrong: RoutinesCommand = { kind: 'error', message: `"routines ${verb}" was not understood.\n${ROUTINES_USAGE}` }
  switch (verb) {
    case 'list': case 'pause': case 'resume': case 'daemon': case 'help':
      return rest.length ? wrong : { kind: verb }
    case 'show': case 'run': case 'on': case 'off':
      return all ? { kind: verb, routine: all } : wrong
    case 'test': {
      const name = rest.filter((w) => w !== '--as-is').join(' ')
      return name ? { kind: verb, routine: name, ...(name !== all && { asIs: true }) } : wrong
    }
    case 'approve':
      return rest.length > 2 ? wrong : { kind: 'approve', ...(rest[0] && { run: rest[0] }), ...(rest[1] && { code: rest[1] }) }
    case 'email-me':
      if (!rest.length) return { kind: verb }
      return rest.length === 1 && (rest[0] === 'on' || rest[0] === 'off') ? { kind: verb, on: rest[0] === 'on' } : wrong
    case 'discard':
      return rest.length === 1 ? { kind: 'discard', run: rest[0]! } : wrong
    case 'history':
      return { kind: 'history', ...(all && { routine: all }) }
    case 'export':
      return rest[0] ? { kind: 'export', file: rest[0], ...(rest.length > 1 && { routine: rest.slice(1).join(' ') }) } : wrong
    case 'import':
      return all ? { kind: 'import', file: all } : wrong
    default:
      return wrong
  }
}

export interface RoutinesCommandPorts {
  runner: RoutineRunner
  store: RoutineStore
  readFile(path: string): Promise<string>
  writeFile(path: string, text: string): Promise<void>
  /** False where no email transport is set up. */
  canSend: boolean
}

export interface RoutinesReply { ok: boolean; text: string }

const NO_EMAIL_ME = 'An email to you is not possible here: sending email with your own sender address has to be set up first (see /config).'
const yes = (text: string): RoutinesReply => ({ ok: true, text })
const no = (text: string): RoutinesReply => ({ ok: false, text })
const when = (at: number) => new Date(at).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'

/** One line for a run, with what to type when it waits. */
export function routineRunLine(run: RoutineRun, name: string): string {
  const cost = run.costUsd ? `, ${usdText(run.costUsd)}` : ''
  const why = run.reason ? `: ${run.reason}` : ''
  const sent = run.maybeSent ? ' (it may have been sent; check before doing anything)' : ''
  const next = run.state === 'waiting_for_approval' ? ` (see: routines approve ${run.id})` : ''
  return `${when(run.startedAt)}  ${name}  ${run.state.replace(/_/g, ' ')}${run.trigger === 'test' ? ' (test)' : ''}${cost}${why}${sent}${next}  [${run.id}]`
}

async function findRoutine(store: RoutineStore, wanted: string): Promise<Routine | string> {
  const { items } = await store.list()
  const name = wanted.toLowerCase()
  for (const match of [(r: Routine) => r.id === wanted, (r: Routine) => r.name.toLowerCase() === name, (r: Routine) => r.id.startsWith(wanted)]) {
    const found = items.filter(match)
    if (found.length === 1) return found[0]!
    if (found.length > 1) return `more than one routine matches "${wanted}": ${found.map((r) => r.id).join(', ')}`
  }
  return `there is no routine "${wanted}"`
}

async function allRuns(store: RoutineStore): Promise<{ run: RoutineRun; routine: Routine }[]> {
  const found: { run: RoutineRun; routine: Routine }[] = []
  for (const routine of (await store.list()).items) for (const run of await store.runsOf(routine.id)) found.push({ run, routine })
  return found.sort((a, b) => b.run.startedAt - a.run.startedAt)
}

async function findRun(store: RoutineStore, wanted: string): Promise<{ run: RoutineRun; routine: Routine } | string> {
  const found = (await allRuns(store)).filter(({ run }) => run.id.startsWith(wanted))
  const exact = found.find(({ run }) => run.id === wanted)
  if (exact) return exact
  if (found.length === 1) return found[0]!
  return found.length ? `more than one run starts with "${wanted}"` : `there is no run "${wanted}"`
}

/** A file system error's code in words; any other keeps its own. */
function fileProblem(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code
  if (code === 'ENOENT') return 'there is no such file or folder.'
  if (code === 'EACCES' || code === 'EPERM') return 'you do not have permission.'
  if (code === 'EISDIR') return 'that is a folder, not a file.'
  if (code === 'ENOSPC') return 'the disk is full.'
  return error instanceof Error ? error.message : String(error)
}

const problemText = (routine: Routine) => routineProblems(routine).map((p) => `  - ${p.message}`).join('\n')

function show(routine: Routine): string {
  const { limits } = routine
  const money = (value: number | undefined) => (value === undefined ? 'no cap' : `$${value}`)
  const steps = [...routine.steps].sort((a, b) => a.order - b.order)
  const number = (id: string) => steps.findIndex((s) => s.id === id) + 1
  const lines = steps.map((step, i) => {
    const { id: _id, order: _order, title, type, onlyIf, ...params } = step
    const detail = Object.entries(params).filter(([key]) => !['input', 'inputs', 'draft'].includes(key)).map(([key, value]) => `${key}=${Array.isArray(value) ? value.join(', ') : String(value)}`)
    return `  ${i + 1}. ${title || type} [${type}]${detail.length ? ` ${detail.join('; ')}` : ''}${onlyIf ? ` (only if step ${number(onlyIf)} says yes)` : ''}`
  })
  const problems = problemText(routine)
  return [
    `${routine.name}  [${routine.id}]  ${routine.on ? 'on' : 'off'}`,
    ...(routine.description ? [routine.description] : []),
    `Schedule: ${recurrenceWords(routine.schedule.rule)}`,
    `Limits: ${money(limits.perRunUsd)} a run, ${money(limits.perDayUsd)} a day, ${limits.runMinutes} ${limits.runMinutes === 1 ? 'minute' : 'minutes'}`,
    'Steps:',
    ...(lines.length ? lines : ['  (none)']),
    ...(problems ? ['Missing:', problems] : []),
  ].join('\n')
}

async function approve(command: { run?: string; code?: string }, { runner, store, canSend }: RoutinesCommandPorts): Promise<RoutinesReply> {
  if (!command.run) {
    const waiting = (await allRuns(store)).filter(({ run }) => run.state === 'waiting_for_approval')
    return yes(waiting.length ? waiting.map(({ run, routine }) => routineRunLine(run, routine.name)).join('\n') : 'Nothing is waiting for you.')
  }
  const found = await findRun(store, command.run)
  if (typeof found === 'string') return no(found)
  const waiting = await runner.waiting(found.run.id)
  if (!waiting) return no('that run is not waiting for approval')
  const code = approvalCode(waiting)
  if (!command.code) {
    const what = mailStepPreview(waiting) ?? JSON.stringify(waiting.content, null, 2)
    return yes(`${found.routine.name} waits to send:\n\n${what}\n\nTo send exactly this: routines approve ${found.run.id} ${code}\nTo drop it: routines discard ${found.run.id}`)
  }
  if (command.code !== code) return no('the code does not match what is waiting; look again before approving')
  if (!canSend) return no('sending email is not set up here, so it stays waiting (see /config)')
  const answer = await runner.approve(found.run.id, { stepId: waiting.stepId, fingerprint: waiting.fingerprint })
  return answer.ok ? { ok: answer.run.state !== 'failed', text: routineRunLine(answer.run, found.routine.name) } : no(answer.reason)
}

/** `daemon` is the host's to run: it is not handled here. */
export async function runRoutinesCommand(command: RoutinesCommand, ports: RoutinesCommandPorts): Promise<RoutinesReply> {
  const { runner, store } = ports
  switch (command.kind) {
    case 'help': return yes(ROUTINES_USAGE)
    case 'error': return no(command.message)
    case 'daemon': return no('Run "aielia routines daemon" in a terminal of its own.')
    case 'list': {
      const { items, damaged } = await store.list()
      const lines = items.map((r) => `${r.on ? 'on ' : 'off'}  ${r.name}  (${recurrenceWords(r.schedule.rule)})  [${r.id}]`)
      if (damaged.length) lines.push(`Cannot be read and left as they are: ${damaged.join(', ')}`)
      if (await runner.paused()) lines.unshift('All routines are paused (routines resume).')
      return yes(lines.length ? lines.join('\n') : 'No routines yet. Add some with: routines import <file>')
    }
    case 'pause':
    case 'resume':
      await runner.pauseAll(command.kind === 'pause')
      return yes(command.kind === 'pause' ? 'All routines are paused.' : 'Routines carry on. Times passed while paused are not caught up.')
    case 'approve': return approve(command, ports)
    case 'email-me': {
      if (command.on !== undefined && !(await runner.setEmailMe(command.on))) return no(NO_EMAIL_ME)
      const { address, on } = await runner.emailMe()
      if (on) return yes(`On. When a scheduled run waits for you, a short note goes to ${address}. It holds no routine, page or mail text.`)
      return yes(address ? `Off. "routines email-me on" sends a note to ${address} when a scheduled run waits for you.` : `Off. ${NO_EMAIL_ME}`)
    }
    case 'discard': {
      const found = await findRun(store, command.run)
      if (typeof found === 'string') return no(found)
      const answer = await runner.discard(found.run.id)
      return answer.ok ? yes(routineRunLine(answer.run, found.routine.name)) : no(answer.reason)
    }
    case 'history': {
      let runs = await allRuns(store)
      if (command.routine) {
        const routine = await findRoutine(store, command.routine)
        if (typeof routine === 'string') return no(routine)
        runs = runs.filter((r) => r.routine.id === routine.id)
      }
      return yes(runs.length ? runs.slice(0, 20).map(({ run, routine }) => `${when(run.startedAt)}  ${routine.name}  ${runHeadline(routine, run)}${run.maybeSent ? ' (it may have been sent; check before doing anything)' : ''}  [${run.id}]`).join('\n') : 'No runs yet.')
    }
    case 'export': {
      const routine = command.routine === undefined ? undefined : await findRoutine(store, command.routine)
      if (typeof routine === 'string') return no(routine)
      const text = await store.exportItems(routine && [routine.id])
      try {
        await ports.writeFile(command.file, text)
      } catch (error) {
        return no(`Could not write ${command.file}: ${fileProblem(error)}`)
      }
      return yes(`Written to ${command.file}.`)
    }
    case 'import': {
      let text: string
      try {
        text = await ports.readFile(command.file)
      } catch (error) {
        return no(`Could not read ${command.file}: ${fileProblem(error)}`)
      }
      const { added, refused } = await store.importItems(text)
      const lines = [...added.map((r) => `Added "${r.name}" [${r.id}], switched off.`), ...refused]
      return { ok: added.length > 0, text: lines.length ? lines.join('\n') : 'There was nothing in the file.' }
    }
    default: {
      const routine = await findRoutine(store, command.routine)
      if (typeof routine === 'string') return no(routine)
      if (command.kind === 'show') return yes(show(routine))
      if (command.kind === 'off') {
        await runner.setOn(routine.id, false)
        return yes(`"${routine.name}" is off.`)
      }
      // on, run and test: only what passes the checks, so nothing runs without its spend caps
      const problems = problemText(routine)
      if (problems) return no(`"${routine.name}" cannot ${command.kind === 'on' ? 'be switched on' : 'run'} yet:\n${problems}`)
      if (command.kind === 'on') {
        await runner.setOn(routine.id, true)
        return yes(`"${routine.name}" is on (${recurrenceWords(routine.schedule.rule)}). Schedules run while "aielia routines daemon" or the desktop app is running.`)
      }
      const answer = await runner.runNow(routine.id, command.kind === 'test' ? 'test' : 'person', { ...(command.kind === 'test' && command.asIs && { pretendChanged: false }) })
      if (!answer.ok) return no(answer.reason)
      return { ok: answer.run.state !== 'failed', text: routineRunLine(answer.run, routine.name) }
    }
  }
}
