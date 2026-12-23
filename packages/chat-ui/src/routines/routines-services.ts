import { createRoutineRunner, createRoutineStore, routineProblems, type PersonalAssistant, type RoutineContextPort, type RoutineRunner, type RoutineRunnerPorts, type RoutineStore } from '@buildaharness/aielia'
import { IndexedDBAdapter, InMemoryAdapter, type ILLMClient, type MemoryAdapter } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'

/** The chat's model, as connected now. */
export interface RoutinesChat {
  llm: ILLMClient
  model: string
  suggestions: string[]
  setModel(model: string): void
  /** The usual assistant over the open routine, with no tools, for a message that is only answered. */
  assistant(port: RoutineContextPort, memory: MemoryAdapter): Promise<Pick<PersonalAssistant, 'turn'>>
}

/** What the Routines screen needs from the outside. Nothing here runs a schedule: a closed tab cannot. */
export interface RoutinesServices {
  store: RoutineStore
  /** What chat changed, so that it can be undone. */
  log: MemoryAdapter
  /** What the answer turn of the chat remembers. */
  chatMemory: MemoryAdapter
  /** Absent, or returning nothing, where there is no model: the chat then says how to add one. */
  chat?: () => RoutinesChat | undefined
  /** Runs, tests, approves and drops runs a person asks for. */
  runner(): RoutineRunner
  /** False where email cannot be sent, so a waiting email stays waiting. */
  canSend: boolean
  /** A person's run now, or a test that never sends. Refuses a routine that does not pass the checks. */
  runNow(id: string, trigger: 'person' | 'test'): Promise<void>
  /** Turns a routine on or off; a host with a runner also starts or drops its schedule. */
  setOn(id: string, on: boolean): Promise<void>
  /** Removes every routine and run record this screen keeps. */
  deleteAllData(): Promise<void>
}

export interface RoutinesHost {
  /** The model as connected now. It must return the same object while the connection is the same. */
  model?: () => RoutineRunnerPorts['model']
  steps?: RoutineRunnerPorts['steps']
  canSend?: boolean
  chat?: RoutinesServices['chat']
}

// a browser tab cannot read other sites or send mail; a step that needs that fails and says so
const tabSteps = (state: MemoryAdapter): RoutineRunnerPorts['steps'] => ({
  notify: async () => {},
  saveNote: async ({ id, title, text }) => { await state.set(`note:${id}`, { title, text }) },
  mailSend: { provider: createTransportProvider(async () => { throw new Error('this page cannot send email') }) },
})

export function createRoutinesServices(
  adapters: { routines: MemoryAdapter; runs: MemoryAdapter; flows?: MemoryAdapter; state?: MemoryAdapter; log?: MemoryAdapter; chat?: MemoryAdapter },
  host: RoutinesHost = {},
): RoutinesServices {
  const { routines, runs, flows = new InMemoryAdapter(), state = new InMemoryAdapter(), log = new InMemoryAdapter(), chat: chatMemory = new InMemoryAdapter() } = adapters
  const store = createRoutineStore({ routines, runs })
  let made: { model: RoutineRunnerPorts['model']; runner: RoutineRunner } | undefined
  const runner = (): RoutineRunner => {
    const model = host.model?.()
    if (!made || made.model !== model) made = { model, runner: createRoutineRunner({ store, flows, state, ...(model && { model }), steps: host.steps ?? tabSteps(state) }) }
    return made.runner
  }
  return {
    store,
    log,
    chatMemory,
    ...(host.chat && { chat: host.chat }),
    runner,
    canSend: host.canSend ?? false,
    async runNow(id, trigger) {
      const found = await store.get(id)
      if (found.status !== 'ok') throw new Error('there is no such routine')
      const problems = routineProblems(found.value)
      if (problems.length) throw new Error(`It cannot run yet: ${problems.map((p) => p.message).join('; ')}`)
      const answer = await runner().runNow(id, trigger)
      if (!answer.ok) throw new Error(answer.reason)
    },
    async setOn(id, on) {
      await runner().setOn(id, on)
    },
    async deleteAllData() {
      for (const adapter of [routines, runs, flows, state, log, chatMemory]) {
        if (adapter.clear) await adapter.clear()
        else if (adapter === routines) for (const r of (await store.list()).items) await store.remove(r.id)
      }
    },
  }
}

export function webRoutinesServices(host: RoutinesHost = {}): RoutinesServices {
  const kept = (namespace: string) => new IndexedDBAdapter({ namespace })
  return createRoutinesServices(
    { routines: kept('aielia-routines'), runs: kept('aielia-routine-runs'), flows: kept('aielia-routine-flows'), state: kept('aielia-routine-state'), log: kept('aielia-routine-changes'), chat: kept('aielia-routine-chat') },
    host,
  )
}
