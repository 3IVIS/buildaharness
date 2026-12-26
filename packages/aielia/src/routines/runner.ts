// The routine runner: the shared scheduled_runs part with this app's routines, steps and limits. The desktop app and
// the command line give it the same file store and lock. No node:* and no DOM imports.
import { createCapMeter, createCappedClient, deleteFlowRun, createScheduledRuns, createStagedMemory, editWaitingStep, fingerprintPassage, lastMomentRefusal, NotAppliedError } from '@buildaharness/runtime'
import type { FunctionNode, ActRefusal, WaitingStep, FileLock, ILLMClient, MemoryAdapter, ModelPricing, ScheduledRuns, ScheduledRunsPorts, TickResult, RunAnswer } from '@buildaharness/runtime'
import { advanceRoutineRun, createRoutineRun, routinePlan } from './compile.js'
import { unattendedRecipients } from './model.js'
import type { Routine, RoutineRun, RoutineStepType } from './model.js'
import { createRoutineNodes, routineStepsMissingHere } from './steps.js'
import type { RoutineStepPorts } from './steps.js'
import type { RoutineStore } from './store.js'
import { readableRun } from './reasons.js'
import { createEmailMe, type EmailMeStatus } from './email-me.js'

export interface RoutineApproval {
  stepId: string
  /** Of what was shown as waiting. */
  fingerprint: string
}

export interface RoutineRunnerPorts {
  store: RoutineStore
  /** The stored flow runs. */
  flows: MemoryAdapter
  /** What the runner remembers: schedule times, costs, what each routine last saw. */
  state: MemoryAdapter
  lock?: FileLock
  steps: Omit<RoutineStepPorts, 'model' | 'seen'>
  /** Absent where there is no model. The client is capped here, per run. */
  model?: { client: ILLMClient; pricing: ModelPricing }
  /** False where a waiting email could never be sent. Default: whether there is a way to send at all. */
  canSend?: boolean
  now?: () => number
  newId?: () => string
  switchedOff?: (routine: Routine, reason: string) => void | Promise<void>
  /** The person's own mail address, for "email me when something waits". Never typed in Routines and never from a model. */
  ownAddress?: string
  /** The note could not be sent. The run waits as before. */
  emailMeFailed?: (reason: string) => void | Promise<void>
}

export interface RoutineTestOptions {
  /** A test goes on as if a watched page had changed. Default true; false answers the question truthfully. */
  pretendChanged?: boolean
  /** Try-out only: what a step "said last time", by the same key as the pasted text. The comparison then answers truthfully. */
  lastTime?: Record<string, string>
}

export interface RoutineRunner extends ScheduledRuns<Routine, RoutineRun, RoutineApproval> {
  /** `options` count for a test only. */
  runNow(itemId: string, trigger?: 'person' | 'test', options?: RoutineTestOptions): Promise<RoutineRunAnswer>
  /** What a run waits for, to be shown before `approve`. Undefined when it does not wait (any more). Changes nothing. */
  waiting(runId: string): Promise<WaitingStep | undefined>
  /** The person's correction of a waiting email. What then waits has a new fingerprint and still needs their yes. */
  /** Why a run or test of this routine cannot get through here, in plain words; empty when it can. */
  missingHere(routine: Routine, trigger: 'person' | 'test'): string[]
  editDraft(runId: string, shown: RoutineApproval, draft: { subject: string; body: string }): Promise<{ ok: true } | { ok: false; reason: string }>
  /**
   * A test in which the person's own text stands in for what a step would have read: by page address, by search query, or under `mail` for mail.
   * Nothing is sent, and the text is forgotten afterwards.
   */
  tryOut(itemId: string, given: Record<string, string>, options?: RoutineTestOptions): Promise<RoutineRunAnswer>
  /** Removes a routine with its run records and the page text kept to compare with. */
  remove(itemId: string): Promise<void>
  /** "Email me when something waits": off unless the person switched it on. */
  emailMe(): Promise<EmailMeStatus>
  /** The person's own switch. False where it cannot be switched on here. */
  setEmailMe(on: boolean): Promise<boolean>
}
export type RoutineTickResult = TickResult<RoutineRun>
export type RoutineRunAnswer = RunAnswer<RoutineRun>

const givenKey = (routineId: string) => `given:${routineId}`
const asItIsKey = (routineId: string) => `as-it-is:${routineId}`
const lastTimeKey = (routineId: string) => `last-time:${routineId}`
/** What a step reads, as the key a pasted text is given under. */
const readKey = (step: Routine['steps'][number]): string | undefined =>
  step.type === 'fetch_page' ? step.url : step.type === 'web_search' ? step.query : step.type === 'read_mail' ? 'mail' : undefined

/** What a comparison finds as "last time" in a try-out: the pasted earlier text of the step it compares. Nothing is written. */
function lastTimeSeen(routine: Routine, texts: Record<string, string>, seen: RoutineStepPorts['seen']): RoutineStepPorts['seen'] {
  const earlier = new Map<string, string>()
  for (const step of routine.steps) {
    if (step.type !== 'changed_since_last') continue
    const source = routine.steps.find((s) => s.id === step.input)
    const key = source && readKey(source)
    const text = key === undefined ? undefined : texts[key]
    if (text?.trim()) earlier.set(`seen:${routine.id}/${step.id}`, text)
  }
  return {
    get: async (key) => {
      const text = earlier.get(key)
      return text === undefined ? seen!.get(key) : { runId: '', now: fingerprintPassage(text), text }
    },
    set: async () => {},
  }
}

/** Steps that read the outside answer with what the person pasted. */
function givenNodes(given: Record<string, string>): Partial<Record<RoutineStepType, FunctionNode>> {
  const read = (key: (config: Record<string, unknown>) => unknown): FunctionNode => ({
    rerunSafe: true,
    run: async (_input, config) => {
      const text = given[String(key(config))]
      if (!text?.trim()) throw new Error('nothing was pasted for this step')
      return { text }
    },
  })
  return { fetch_page: read((c) => c.url), web_search: read((c) => c.query), read_mail: read(() => 'mail') }
}

const ENDED: ReadonlySet<RoutineRun['state']> = new Set(['done', 'stopped', 'failed', 'skipped', 'missed'])

const NOT_SENT: Record<ActRefusal, string> = {
  taken_over: 'another process has taken over this run',
  changed: 'the routine changed, so nothing was sent',
  withdrawn: 'sending without asking is not allowed any more, so nothing was sent',
}

export function createRoutineRunner(ports: RoutineRunnerPorts): RoutineRunner {
  const { store, flows, state, lock, model, now = Date.now } = ports
  const seen = (runId: string) => createStagedMemory(state, runId)
  const canSend = ports.canSend ?? !!ports.steps.mailSend
  const emailMe = createEmailMe({ state, provider: canSend ? ports.steps.mailSend?.provider : undefined, ownAddress: ports.ownAddress })

  const advance: ScheduledRunsPorts<Routine, RoutineRun, RoutineApproval>['advance'] = async (routine, run, context, approval) => {
    const settings = { getSetting: (key: string) => state.get(key), setSetting: (key: string, value: unknown) => state.set(key, value) }
    // the meter is stored under the run, so its cost and cap hold across a wait or a crash
    const meter = model && (await createCapMeter(settings, model.pricing, { keys: { total: `spent:${run.id}`, byType: `spent-types:${run.id}` } }))
    let latest = routine
    const readLatest = async () => {
      const found = await store.get(routine.id)
      // a removed or unreadable routine allows nothing
      latest = found.status === 'ok' ? found.value : { ...routine, allowance: undefined, revision: routine.revision + 1 }
      return latest
    }
    const allowedAtStart = unattendedRecipients(await readLatest())
    const { mailSend } = ports.steps
    const given = run.trigger === 'test' ? ((await state.get(givenKey(routine.id))) as Record<string, string> | null | undefined) : undefined
    const asItIs = run.trigger === 'test' && (await state.get(asItIsKey(routine.id))) === true
    const lastTime = run.trigger === 'test' ? ((await state.get(lastTimeKey(routine.id))) as Record<string, string> | null | undefined) : undefined
    const nodes = createRoutineNodes(run, {
      ...ports.steps,
      ...(asItIs && { assumeChanged: false }),
      seen: lastTime ? lastTimeSeen(routine, lastTime, seen(run.id)) : seen(run.id),
      ...(meter && { model: { client: createCappedClient(model.client, meter, { getCapUsd: () => context.capUsd }) } }),
      ...(mailSend && {
        mailSend: {
          ...mailSend,
          // asked at the last moment: the lock, the routine as it is now and, without a yes, the allowance
          beforeSend: async () => {
            await mailSend.beforeSend?.()
            const refused = await lastMomentRefusal({
              held: context.held,
              current: async () => {
                const current = await readLatest()
                return { revision: current.revision, allowed: unattendedRecipients(current) }
              },
              revision: run.revision,
              allowedAtStart,
              approved: !!approval,
            })
            if (refused) throw new NotAppliedError(NOT_SENT[refused])
          },
        },
      }),
    }, given ? givenNodes(given) : {})
    const result = await advanceRoutineRun(
      routine,
      run,
      { nodes, store: flows, ...(lock && { claim: lock.claim }), signal: context.signal, now, current: () => latest },
      { ...(approval && { approve: approval }) },
    )
    // only for a run nobody is watching, and once: when it starts to wait
    const unwatched = run.trigger === 'schedule' || run.trigger === 'catch_up'
    if (unwatched && run.state !== 'waiting_for_approval' && result.run.state === 'waiting_for_approval' && (await context.held())) {
      await emailMe.tell().catch((error) => ports.emailMeFailed?.(error instanceof Error ? error.message : String(error)))
    }
    // the screen, the command line and a notification all read the recorded reason: it names the step, not the engine's node
    return { ...readableRun(routine, result.run), ...(meter && { costUsd: meter.spentUsd() }) }
  }

  const waiting: RoutineRunner['waiting'] = async (runId) => {
    const run = await store.getRun(runId)
    if (run.status !== 'ok' || run.value.state !== 'waiting_for_approval') return undefined
    const routine = await store.get(run.value.routineId)
    if (routine.status !== 'ok') return undefined
    const nodes = createRoutineNodes(run.value, { ...ports.steps })
    return (await advanceRoutineRun(routine.value, run.value, { nodes, store: flows, now }, {})).waiting
  }

  const runner = createScheduledRuns<Routine, RoutineRun, RoutineApproval>({
    store,
    state,
    ...(lock && { lock }),
    now,
    ...(ports.newId && { newId: ports.newId }),
    ...(ports.switchedOff && { switchedOff: ports.switchedOff }),
    item: ({ id, on, schedule, limits }) => ({
      id,
      on,
      rule: schedule.rule,
      missed: schedule.missed,
      perRunUsd: limits.perRunUsd,
      perDayUsd: limits.perDayUsd,
      maxRunMs: limits.runMinutes * 60_000,
    }),
    run: (run) => ({
      id: run.id,
      itemId: run.routineId,
      startedAt: run.startedAt,
      ended: ENDED.has(run.state),
      waiting: run.state === 'waiting_for_approval',
      ...(run.trigger !== 'test' && (run.state === 'done' || run.state === 'failed') && { outcome: run.state }),
      costUsd: run.costUsd ?? 0,
    }),
    switched: (routine, on) => ({ ...routine, on }),
    create: createRoutineRun,
    end: (run, { state: ended, reason, now: at }) => ({ ...run, state: ended, reason, endedAt: at }),
    advance,
    // what a step saw counts once the run succeeded, or the person said no: otherwise the next run reports it again
    ended: async (_routine, run, { discarded }) => {
      await (run.state === 'done' || discarded ? seen(run.id).commit() : seen(run.id).drop())
      // the stored flow holds page and mail text and nothing reads it once the run is over
      await deleteFlowRun(flows, run.id)
    },
  })
  const editDraft: RoutineRunner['editDraft'] = async (runId, shown, draft) => {
    const run = await store.getRun(runId)
    if (run.status !== 'ok' || run.value.state !== 'waiting_for_approval') return { ok: false, reason: 'that run is not waiting for approval' }
    const routine = await store.get(run.value.routineId)
    if (routine.status !== 'ok' || routine.value.revision !== run.value.revision) return { ok: false, reason: 'the routine has changed since this run started' }
    const done = await runner.whileHeld(routine.value.id, () =>
      editWaitingStep(routinePlan(routine.value, run.value.trigger), runId, flows, shown, { input: 'draft', value: { ...draft, text: `Subject: ${draft.subject}\n\n${draft.body}` } }))
    if (!done) return { ok: false, reason: 'the routine is running; try again in a moment' }
    return done.value ? { ok: true } : { ok: false, reason: 'that is not what is waiting any more' }
  }
  const missingHere: RoutineRunner['missingHere'] = (routine, trigger) => {
    const { web, search, mailRead } = ports.steps
    return routineStepsMissingHere(routine, { web: !!web, search: !!search, model: !!model, mailRead: !!mailRead, send: canSend }, trigger)
  }
  // a person's run is refused up front; a scheduled one fails at the step, with the same words, so it is seen
  /** A test as the person set it up; what was set up is forgotten afterwards. */
  const test = async (id: string, options: RoutineTestOptions, given?: Record<string, string>): Promise<RoutineRunAnswer> => {
    if (given) await state.set(givenKey(id), given)
    if (options.lastTime) await state.set(lastTimeKey(id), options.lastTime)
    // with an earlier text to compare with there is nothing to assume
    if (options.pretendChanged === false || options.lastTime) await state.set(asItIsKey(id), true)
    try {
      return await runner.runNow(id, 'test')
    } finally {
      await state.delete(givenKey(id))
      await state.delete(asItIsKey(id))
      await state.delete(lastTimeKey(id))
    }
  }
  const runNow: RoutineRunner['runNow'] = async (id, trigger = 'person', options = {}) => {
    const found = await store.get(id)
    const missing = found.status === 'ok' ? missingHere(found.value, trigger) : []
    if (missing.length) return { ok: false, reason: `It cannot run here: ${missing.join('; ')}.` }
    return trigger === 'test' ? test(id, options) : runner.runNow(id, trigger)
  }
  const tryOut: RoutineRunner['tryOut'] = (id, given, options = {}) => test(id, options, given)
  const remove: RoutineRunner['remove'] = async (id) => {
    const found = await store.get(id)
    if (found.status === 'ok') for (const step of found.value.steps) if (step.type === 'changed_since_last') await state.delete(`seen:${id}/${step.id}`)
    // what a waiting or unfinished run holds goes with it, and what the runner remembered about the routine
    for (const run of await store.runsOf(id)) {
      await deleteFlowRun(flows, run.id)
      await seen(run.id).drop()
    }
    await runner.setOn(id, false)
    await store.remove(id)
  }
  return { ...runner, runNow, waiting, editDraft, missingHere, tryOut, remove, emailMe: emailMe.status, setEmailMe: emailMe.set }
}
