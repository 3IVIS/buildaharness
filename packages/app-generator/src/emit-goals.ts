// What a design's `goals` become: src/goals.ts (the goal tree over the shared store and scheduler: goals as threads, one in focus) and
// test/goals.test.ts. Nothing is written for a design that has no `goals`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { KIT, RT, assemble, type SectionFile, type, value } from './section-support.js'
import { Lines, str } from './text.js'

const CORE = `export type GoalThread = GoalThreadBase
export type GoalGraph = GoalGraphBase<GoalThread>

export interface GoalsPorts {
  /** Where each session's goals are kept (the design's \`goals.store\`). */
  memory: MemoryAdapter
  features?: GoalsFeaturesLike
  now?: () => string
}

/** A new goal thread as this app keeps it: the goal text is what it is for. */
const newThread: NewGoalThread<GoalGraph> = (init) => ({
  id: init.id,
  status: init.status,
  mode: init.mode,
  successCriteria: init.description,
  tasks: [],
  ...(init.relationToSiblings ? { relationToSiblings: init.relationToSiblings } : {}),
  ...(init.siblingIds ? { siblingIds: init.siblingIds } : {}),
  createdAt: init.now,
  updatedAt: init.now,
})

export class GoalsOffError extends Error {
  constructor() {
    super('Goals are off. Turn on the feature that enables them first.')
    this.name = 'GoalsOffError'
  }
}

export function createGoals(ports: GoalsPorts) {
  const now = ports.now ?? (() => new Date().toISOString())
  const store = createGoalTreeStore<GoalGraph>({ memory: ports.memory, memoryKey: (sessionId) => \`goals:\${GOALS.store}:\${sessionId}\`, parse: (v) => v as GoalGraph })
  const enabled = (): boolean => GOALS.feature === undefined || ports.features?.featureOn(GOALS.feature as never) === true
  const graph = async (sessionId: string): Promise<GoalGraph> => (await store.load(sessionId)) ?? { threads: [], activeThreadId: null, createdAt: now(), updatedAt: now() }
  const guard = (): void => {
    if (!enabled()) throw new GoalsOffError()
  }
  return {
    enabled,
    /** A new goal that takes focus at once; the one that had it is paused. */
    async start(sessionId: string, description: string): Promise<GoalGraph> {
      guard()
      const picked = startThread(await graph(sessionId), description, newThread)
      await store.save(sessionId, picked.record)
      return picked.record
    },
    /** A new goal that waits its turn (the current one keeps focus). */
    async add(sessionId: string, description: string): Promise<GoalGraph> {
      guard()
      const record = await graph(sessionId)
      const next = selectActiveThread(mintConcurrentReadyThread(record, description, getActiveThread(record)?.id, newThread)).record
      await store.save(sessionId, next)
      return next
    },
    /** A person's own switch of focus. Returns false when the goal cannot take focus (done, abandoned, blocked, or no such goal). */
    async focus(sessionId: string, goalId: string): Promise<boolean> {
      guard()
      const picked = focusThread(await graph(sessionId), goalId)
      if (picked.switched) await store.save(sessionId, picked.record)
      return picked.switched
    },
    async abandon(sessionId: string, goalId: string): Promise<GoalGraph> {
      guard()
      const next = abandonThread(await graph(sessionId), goalId)
      await store.save(sessionId, next)
      return next
    },
    /** The read view: each goal with how far it is, and which has focus. */
    async view(sessionId: string): Promise<GoalGraphView> {
      return goalGraphView(await store.load(sessionId))
    },
  }
}

export type Goals = ReturnType<typeof createGoals>`

type TurnsOf = Partial<Pick<AppDesign, 'turn'>>

/** The steering option of the first turn that has one: mid-turn messages, and finding the goal a message belongs to. */
export const steeringOf = (d: TurnsOf): NonNullable<NonNullable<AppDesign['turn']>[string]['steering']> | undefined => Object.values(d.turn ?? {}).find((t) => t.steering)?.steering
const identityOf = (d: TurnsOf): boolean => Object.values(d.turn ?? {}).some((t) => t.steering?.goal_identity === true)

const IDENTITY = `    /** Which goal a message belongs to: one the person was working on comes back into focus, anything else starts its own goal. No open goal: no model call. Never throws: no goal means the turn goes on as if goals were off. */
    async chooseThread(sessionId: string, message: string, llm: ILLMClient, onUsage?: (usage: TokenUsage) => void): Promise<string | undefined> {
      if (!enabled()) return undefined
      try {
        const chosen = await chooseGoalForMessage(await graph(sessionId), message, (m, candidates) => matchGoalIdentity(m, candidates, llm, undefined, onUsage), newThread)
        if (chosen.record) await store.save(sessionId, chosen.record)
        return chosen.threadId
      } catch {
        return undefined
      }
    },
    /** Copies the statuses of a run's tasks onto the goal thread (found by id, so a thread that was paused meanwhile still gets its result): a thread whose tasks all finished is done. */
    async syncThread(sessionId: string, threadId: string, tasks: TaskGraphTask[]): Promise<void> {
      if (!enabled()) return
      try {
        await store.save(sessionId, syncThreadFromTaskGraph(await graph(sessionId), threadId, tasks))
      } catch {
        // the goals are a record of the work: a failure to write them never fails the turn
      }
    },
`

const STEERING = `
export interface SteeringPorts {
  /** Where each session's goals are kept (the same store as the goals). */
  memory: MemoryAdapter
  /** The model that judges each message sent while a turn runs. */
  llm: ILLMClient
  onUsage?: (usage: TokenUsage) => void
  features?: GoalsFeaturesLike
  now?: () => string
}

/** What the harness is told when a message cancels the running task. */
export interface SteeringUpdate {
  pending_update: { cancel_current: true }
  constraints_changed: true
}

/** One turn's side of the steering: the channel the harness polls at the end of each of its iterations, and the notes the running turn takes in. */
export interface SteeringRun {
  /** Given to the harness run (updateChannel): each poll judges one waiting message (one model call) and answers an update only for a cancel. */
  channel: { poll(): Promise<SteeringUpdate | null> }
  /** The loop's model, changed so that before each call that may propose tools the notes judged so far are added to the conversation. */
  wrap(llm: ILLMClient): ILLMClient
  /** The messages this turn took in as notes, in the order they were taken. */
  absorbed(): string[]
  /** The turn is over: what it did not take in goes back to the inbox, oldest first. */
  end(): string[]
}

/**
 * Messages sent while a turn runs. \`send\` accepts a message at once and never drops it. Each is judged (a correction, a new step, a new goal, a
 * cancel; how urgent) and then either added to the running turn as a note or kept to run as the next turn (\`drain\`). What a message does to the
 * goals is the shared steering function; the model reads a note itself, no word of it is matched.
 */
export function createSteering(ports: SteeringPorts) {
  const now = ports.now ?? (() => new Date().toISOString())
  const inbox = new MessageInbox()
  const store = createGoalTreeStore<GoalGraph>({ memory: ports.memory, memoryKey: (sessionId) => \`goals:\${GOALS.store}:\${sessionId}\`, parse: (v) => v as GoalGraph })
  const enabled = (): boolean => GOALS.feature === undefined || ports.features?.featureOn(GOALS.feature as never) === true
  return {
    /** A message sent while a turn runs: accepted now, judged when the harness polls (the end of each of its iterations), run later if it is not a note the running turn can still take in. */
    send(message: string): { accepted: true; pending: number } {
      inbox.enqueue(message)
      return { accepted: true, pending: inbox.pendingCount }
    },
    /** The messages waiting to run as turns of their own, oldest first. */
    drain(): string[] {
      return inbox.poll().map((m) => m.message)
    },
    pending(): number {
      return inbox.pendingCount
    },
    /** Starts the steering of one turn of a session. Goals off: nothing is judged, the messages wait. */
    begin(sessionId: string): SteeringRun {
      const decide = async (next: InboxMessage): Promise<Delivery<SteeringUpdate>> => {
        const record = (await store.load(sessionId)) ?? { threads: [], activeThreadId: null, createdAt: now(), updatedAt: now() }
        const judged = await classifyScopeUrgency(next.message, { currentGoalDescription: getActiveThread(record)?.successCriteria ?? null }, ports.llm, undefined, ports.onUsage)
        const decision = reconcileSteering(record, next.message, judged.scopeRelation, judged.urgency, newThread)
        if (decision.record) await store.save(sessionId, decision.record)
        // A cancel also stops the running task; what the person wants instead runs as the next turn.
        return decision.cancelCurrent ? { to: decision.to, update: { pending_update: { cancel_current: true }, constraints_changed: true } } : { to: decision.to }
      }
      const reconciler = createInboxReconciler<SteeringUpdate>({ inbox, decide })
      const taken: string[] = []
      return {
        channel: { poll: () => reconciler.poll() },
        wrap(llm) {
          return {
            ...(llm.nativeToolCalls === undefined ? {} : { nativeToolCalls: llm.nativeToolCalls }),
            callChat: (messages, options) => llm.callChat(messages, options),
            callChatSync: (messages, options) => llm.callChatSync(messages, options),
            callChatStructured: async (messages, tools, options) => {
              if (enabled() && tools && tools.length > 0) {
                const notes = reconciler.takeNotes()
                if (notes.length > 0) {
                  taken.push(...notes)
                  messages.push({ role: 'user', content: \`\${STEERING_NOTE}\\n\${notes.map((n) => \`- \${n}\`).join('\\n')}\` })
                }
              }
              return llm.callChatStructured(messages, tools, options)
            },
          }
        },
        absorbed: () => [...taken],
        end() {
          const left = reconciler.drainUnconsumed().map((m) => m.message)
          for (const message of left) inbox.enqueue(message)
          return left
        },
      }
    },
  }
}

export type Steering = ReturnType<typeof createSteering>
`

export function goalsFile(d: Pick<AppDesign, 'goals' | 'features'> & TurnsOf, header: string): string {
  const g = d.goals!
  const code = new Lines()
  code.push('/** What the design says about goals. */')
  code.block('export const GOALS = {', () => code.push(`store: ${str(g.store)},`, `feature: ${g.feature ? str(g.feature) : 'undefined'} as string | undefined,`), '}')
  code.blank()
  code.push('interface GoalsFeaturesLike {', `  featureOn(id: ${d.features?.some((x) => x.kind === 'switch') ? 'SwitchId' : 'never'}): boolean`, '}', '')
  const steering = steeringOf(d)
  code.push(identityOf(d) ? CORE.replace('    /** The read view', IDENTITY + '    /** The read view') : CORE)
  if (steering) code.push(STEERING)
  if (steering) code.push('', `/** The words put before the notes in the message the model reads. */`, `const STEERING_NOTE = ${str(steering.note)}`)
  return assemble(header, code.toString(), [
    value(RT, 'abandonThread'), value(RT, 'createGoalTreeStore'), value(RT, 'focusThread'), value(RT, 'getActiveThread'), value(RT, 'goalGraphView'), value(RT, 'mintConcurrentReadyThread'), value(RT, 'selectActiveThread'), value(RT, 'startThread'),
    type(RT, 'GoalGraphBase'), type(RT, 'GoalGraphView'), type(RT, 'GoalThreadBase'), type(RT, 'MemoryAdapter'), type(RT, 'NewGoalThread'), type('./features.js', 'SwitchId'),
    value(RT, 'MessageInbox'), value(RT, 'createInboxReconciler'), value(RT, 'classifyScopeUrgency'), value(RT, 'reconcileSteering'), value(RT, 'chooseGoalForMessage'), value(RT, 'matchGoalIdentity'), value(RT, 'syncThreadFromTaskGraph'), type(RT, 'TaskGraphTask'),
    type(RT, 'Delivery'), type(RT, 'ILLMClient'), type(RT, 'InboxMessage'), type(RT, 'TokenUsage'),
  ])
}

export function goalsTestFile(d: Pick<AppDesign, 'goals'> & TurnsOf, header: string): string {
  const g = d.goals!
  const code = new Lines()
  code.push(`const features = { featureOn: () => true } as never`, 'const make = () => createGoals({ memory: new InMemoryAdapter(), features })', '')
  code.block("describe('goals', () => {", () => {
    code.block("it('a started goal takes focus, and another started goal pauses it', async () => {", () => {
      code.push(
        'const goals = make()',
        "await goals.start('s', 'Plan the trip')",
        "const two = await goals.start('s', 'Fix the roof')",
        "expect(two.threads.map((t) => t.status)).toEqual(['PAUSED', 'ACTIVE'])",
        "expect((await goals.view('s')).threads.filter((t) => t.id === two.activeThreadId)).toHaveLength(1)",
        "expect(two.threads.filter((t) => t.status === 'ACTIVE')).toHaveLength(1)",
      )
    }, '})')
    code.blank()
    code.block("it('an added goal waits its turn, and a person can move focus to it', async () => {", () => {
      code.push(
        'const goals = make()',
        "const first = await goals.start('s', 'First')",
        "const added = await goals.add('s', 'Second')",
        'expect(added.activeThreadId).toBe(first.activeThreadId)',
        "const second = added.threads.find((t) => t.successCriteria === 'Second')!",
        "expect(second.status).toBe('READY')",
        "expect(await goals.focus('s', 'no-such-goal')).toBe(false)",
        "expect(await goals.focus('s', second.id)).toBe(true)",
        "expect((await goals.view('s')).activeThreadId).toBe(second.id)",
        "const left = await goals.abandon('s', first.activeThreadId!)",
        "expect(left.threads.find((t) => t.id === first.activeThreadId)!.status).toBe('ABANDONED')",
      )
    }, '})')
    if (steeringOf(d)) {
      code.blank()
      code.block("it('a message sent while a turn runs is accepted at once, judged when the harness polls, and taken in as a note by the next model call', async () => {", () => {
        code.push(
          "const llm = scriptedModel([{ when: { system: 'A task is currently executing' }, reply: { json: { scopeRelation: 'SAME_TASK', urgency: 'IMMEDIATE' } } }, { reply: 'done' }])",
          'const steering = createSteering({ memory: new InMemoryAdapter(), llm, features })',
          "expect(steering.send('Answer in French.')).toEqual({ accepted: true, pending: 1 })",
          "const run = steering.begin('s')",
          'expect(await run.channel.poll()).toBeNull()',
          "const messages: ChatMessage[] = [{ role: 'user', content: 'hello' }]",
          "await run.wrap(llm).callChatStructured(messages, [{ name: 't', description: 'd', input_schema: { type: 'object', properties: {} } }])",
          "expect(messages.at(-1)!.content).toContain('- Answer in French.')",
          "expect(run.absorbed()).toEqual(['Answer in French.'])",
          'expect(run.end()).toEqual([])',
          'expect(steering.drain()).toEqual([])',
          "steering.send('Another thing.')",
          "const second = steering.begin('s')",
          'second.end()',
          "expect(steering.drain()).toEqual(['Another thing.'])",
        )
      }, '})')
    }
    if (g.feature) {
      code.blank()
      code.block(`it(${str(`goals stay off while ${g.feature} is off`)}, async () => {`, () => {
        code.push('const off = createGoals({ memory: new InMemoryAdapter(), features: { featureOn: () => false } as never })', "await expect(off.start('s', 'x')).rejects.toBeInstanceOf(GoalsOffError)", "expect((await off.view('s')).threads).toEqual([])")
      }, '})')
    }
  }, '})')
  return assemble(header, code.toString(), [value('../src/goals.js', 'createGoals'), value('../src/goals.js', 'createSteering'), value('../src/goals.js', 'GoalsOffError'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'InMemoryAdapter'), value(KIT, 'scriptedModel'), type(RT, 'ChatMessage')])
}

/** The files of a design's goals; none for a design without. */
export function goalFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.goals) return []
  return [
    { path: 'src/goals.ts', content: goalsFile(d, header) },
    { path: 'test/goals.test.ts', content: goalsTestFile(d, header) },
  ]
}
