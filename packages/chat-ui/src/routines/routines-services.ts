import { createRoutineRunner, createRoutineStore, routineProblems, type AssistantConfig, type PersonalAssistant, type RoutineContextPort, type RoutineRunner, type RoutineRunnerPorts, type RoutineStore, type RoutineTestOptions } from '@buildaharness/aielia'
import { createCappedClient, createSpendMeter, IndexedDBAdapter, InMemoryAdapter, webLocksClaim, type FileLock, type ILLMClient, type MemoryAdapter, type ModelPricing } from '@buildaharness/runtime'
import { createTransportProvider } from '@buildaharness/runtime/mail'

/** The chat's model, as connected now. */
export interface RoutinesChat {
  llm: ILLMClient
  model: string
  /** Which backend it calls. */
  backend?: AssistantConfig['llmBackend']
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
  /** What chat, runs and tests have cost so far, for the header. */
  spend(): Promise<{ usd: number; byType: { id: string; usd: number; calls: number }[] }>
  /** Runs, tests, approves and drops runs a person asks for. */
  runner(): RoutineRunner
  /** False where email cannot be sent, so a waiting email stays waiting. */
  canSend: boolean
  /** A person's run now, or a test that never sends. Refuses a routine that does not pass the checks. */
  runNow(id: string, trigger: 'person' | 'test', options?: RoutineTestOptions): Promise<void>
  /** A test on text the person pasted in place of what a step would read (keyed by address, query or `mail`). Sends nothing. */
  tryOut(id: string, given: Record<string, string>, options?: RoutineTestOptions): Promise<void>
  /** Turns a routine on or off; a host with a runner also starts or drops its schedule. */
  setOn(id: string, on: boolean): Promise<void>
  /** Ends runs that a closed or reloaded page left unfinished. Only where nothing else carries them on. */
  recover?(): Promise<void>
  /** Removes every routine and run record this screen keeps. */
  deleteAllData(): Promise<void>
}

export interface RoutinesHost {
  /** The model as connected now. It must return the same object while the connection is the same. */
  model?: () => RoutineRunnerPorts['model']
  steps?: RoutineRunnerPorts['steps']
  canSend?: boolean
  /** The connected mail account's own address. */
  ownAddress?: string
  emailMeFailed?: RoutineRunnerPorts['emailMeFailed']
  /** `counted` adds what the client's calls cost to the header's total. */
  chat?: (counted: (client: ILLMClient) => ILLMClient) => RoutinesChat | undefined
  /** Where more than one process can run the same routines. */
  lock?: RoutineRunnerPorts['lock']
  /** No schedule runs here that would carry an unfinished run on, so it is ended when the screen is opened. */
  endsInterrupted?: boolean
  /** Told when the runner turns a routine off by itself. */
  switchedOff?: RoutineRunnerPorts['switchedOff']
}

// a browser tab cannot read other sites or send mail; a step that needs that fails and says so
const tabSteps = (state: MemoryAdapter): RoutineRunnerPorts['steps'] => ({
  notify: async () => {},
  saveNote: async ({ id, title, text }) => { await state.set(`note:${id}`, { title, text }) },
  mailSend: { provider: createTransportProvider(async () => { throw new Error('this page cannot send email') }) },
})

export function createRoutinesServices(
  adapters: ({ store: RoutineStore } | { routines: MemoryAdapter; runs: MemoryAdapter }) & { flows?: MemoryAdapter; state?: MemoryAdapter; log?: MemoryAdapter; chat?: MemoryAdapter },
  host: RoutinesHost = {},
): RoutinesServices {
  const { flows = new InMemoryAdapter(), state = new InMemoryAdapter(), log = new InMemoryAdapter(), chat: chatMemory = new InMemoryAdapter() } = adapters
  const store = 'store' in adapters ? adapters.store : createRoutineStore(adapters)
  const items = 'store' in adapters ? [] : [adapters.routines, adapters.runs]
  let made: { model: RoutineRunnerPorts['model']; runner: RoutineRunner } | undefined

  // the total is read and written with each call, so the screen and the desktop's background runs add to the same one
  const settings = { getSetting: (key: string) => state.get(key), setSetting: (key: string, value: unknown) => state.set(key, value) }
  const meter = (pricing: ModelPricing) => createSpendMeter(settings, pricing, { total: 'routines:spent-usd', byType: 'routines:spent-by-type' })
  const counted = (inner: ILLMClient, pricing: ModelPricing, type: string): ILLMClient => {
    const capped = async () => createCappedClient(inner, await meter(pricing), { getCapUsd: () => undefined, classify: () => type })
    return {
      ...(inner.nativeToolCalls === false ? { nativeToolCalls: false as const } : {}),
      async *callChat(messages, options) { yield* (await capped()).callChat(messages, options) },
      callChatSync: async (messages, options) => (await capped()).callChatSync(messages, options),
      callChatStructured: async (messages, tools, options) => (await capped()).callChatStructured(messages, tools, options),
    }
  }
  // the price of a model the backend reports no cost for
  const pricingNow = (): ModelPricing => host.model?.()?.pricing ?? { backend: 'proxy', model: '' }
  const runner = (): RoutineRunner => {
    const model = host.model?.()
    if (!made || made.model !== model) {
      const own = model && { client: counted(model.client, model.pricing, 'Runs and tests'), pricing: model.pricing }
      made = { model, runner: createRoutineRunner({ store, flows, state, canSend: host.canSend ?? false, ...(host.lock && { lock: host.lock }), ...(host.switchedOff && { switchedOff: host.switchedOff }), ...(host.ownAddress && { ownAddress: host.ownAddress }), ...(host.emailMeFailed && { emailMeFailed: host.emailMeFailed }), ...(own && { model: own }), steps: host.steps ?? tabSteps(state) }) }
    }
    return made.runner
  }
  return {
    store,
    log,
    chatMemory,
    ...(host.chat && { chat: () => host.chat!((client) => counted(client, pricingNow(), 'chat')) }),
    async spend() {
      const total = await meter(pricingNow())
      return { usd: total.spentUsd(), byType: Object.entries(total.byType()).map(([id, t]) => ({ id, ...t })).sort((a, b) => b.usd - a.usd) }
    },
    runner,
    canSend: host.canSend ?? false,
    async runNow(id, trigger, options) {
      const found = await store.get(id)
      if (found.status !== 'ok') throw new Error('there is no such routine')
      const problems = routineProblems(found.value)
      if (problems.length) throw new Error(`It cannot run yet: ${problems.map((p) => p.message).join('; ')}`)
      const answer = await runner().runNow(id, trigger, options)
      if (!answer.ok) throw new Error(answer.reason)
    },
    async tryOut(id, given, options) {
      const answer = await runner().tryOut(id, given, options)
      if (!answer.ok) throw new Error(answer.reason)
    },
    async setOn(id, on) {
      await runner().setOn(id, on)
    },
    ...(host.endsInterrupted && {
      async recover() {
        for (const r of (await store.list()).items) await runner().recover(r.id)
      },
    }),
    async deleteAllData() {
      // through the runner first: it knows what each routine and its runs keep, also where a store cannot be emptied (files)
      for (const r of (await store.list()).items) await runner().remove(r.id)
      await state.delete('routines:spent-usd')
      await state.delete('routines:spent-by-type')
      for (const adapter of [...items, flows, state, log, chatMemory]) await adapter.clear?.()
    },
  }
}

/** The browser's locks, shared by every tab of this page and freed when a tab goes. Undefined where the browser has none. */
function tabLock(): FileLock | undefined {
  if (!globalThis.navigator?.locks) return undefined
  const locks = webLocksClaim()
  const claim = (name: string) => locks.claim(`aielia-routines:${name}`)
  return {
    claim,
    async tryLock(name) {
      const release = await claim(name)
      return release && { held: async () => true, release }
    },
  }
}

export function webRoutinesServices(host: RoutinesHost = {}): RoutinesServices {
  const lock = tabLock()
  const kept = (namespace: string) => new IndexedDBAdapter({ namespace })
  return createRoutinesServices(
    { routines: kept('aielia-routines'), runs: kept('aielia-routine-runs'), flows: kept('aielia-routine-flows'), state: kept('aielia-routine-state'), log: kept('aielia-routine-changes'), chat: kept('aielia-routine-chat') },
    { ...(lock && { lock, endsInterrupted: true }), ...host },
  )
}
