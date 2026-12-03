// What a design's `goals` become: src/goals.ts (the goal tree over the shared store and scheduler: goals as threads, one in focus) and
// test/goals.test.ts. Nothing is written for a design that has no `goals`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, type SectionFile, type, value } from './section-support.js'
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

export function goalsFile(d: Pick<AppDesign, 'goals' | 'features'>, header: string): string {
  const g = d.goals!
  const code = new Lines()
  code.push('/** What the design says about goals. */')
  code.block('export const GOALS = {', () => code.push(`store: ${str(g.store)},`, `feature: ${g.feature ? str(g.feature) : 'undefined'} as string | undefined,`), '}')
  code.blank()
  code.push('interface GoalsFeaturesLike {', `  featureOn(id: ${d.features?.some((x) => x.kind === 'switch') ? 'SwitchId' : 'never'}): boolean`, '}', '')
  code.push(CORE)
  return assemble(header, code.toString(), [
    value(RT, 'abandonThread'), value(RT, 'createGoalTreeStore'), value(RT, 'focusThread'), value(RT, 'getActiveThread'), value(RT, 'goalGraphView'), value(RT, 'mintConcurrentReadyThread'), value(RT, 'selectActiveThread'), value(RT, 'startThread'),
    type(RT, 'GoalGraphBase'), type(RT, 'GoalGraphView'), type(RT, 'GoalThreadBase'), type(RT, 'MemoryAdapter'), type(RT, 'NewGoalThread'), type('./features.js', 'SwitchId'),
  ])
}

export function goalsTestFile(d: Pick<AppDesign, 'goals'>, header: string): string {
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
    if (g.feature) {
      code.blank()
      code.block(`it(${str(`goals stay off while ${g.feature} is off`)}, async () => {`, () => {
        code.push('const off = createGoals({ memory: new InMemoryAdapter(), features: { featureOn: () => false } as never })', "await expect(off.start('s', 'x')).rejects.toBeInstanceOf(GoalsOffError)", "expect((await off.view('s')).threads).toEqual([])")
      }, '})')
    }
  }, '})')
  return assemble(header, code.toString(), [value('../src/goals.js', 'createGoals'), value('../src/goals.js', 'GoalsOffError'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'InMemoryAdapter')])
}

/** The files of a design's goals; none for a design without. */
export function goalFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.goals) return []
  return [
    { path: 'src/goals.ts', content: goalsFile(d, header) },
    { path: 'test/goals.test.ts', content: goalsTestFile(d, header) },
  ]
}
