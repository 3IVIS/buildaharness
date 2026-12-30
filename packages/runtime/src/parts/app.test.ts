import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { createApprovals, memoryStore, NotAppliedError, type ActionKind } from './approval'
import { createAppSession, resultOf, type ActionSpec, type AppEvent, type Decision } from './app'
import { gate } from './fs.fixture'

function setup() {
  const world = { files: ['a', 'b'], removed: [] as string[], declined: [] as Decision[], words: [] as string[], fail: undefined as Error | undefined }
  const remove: ActionKind<{ name: string }, { left: number }> = {
    parse: (raw) => raw as { name: string },
    preview: async ({ name }) => ({ shown: { summary: `Remove ${name}`, reversible: false }, basis: world.files }),
    apply: async ({ name }) => {
      if (world.fail) throw world.fail
      world.removed.push(name)
      return { left: world.files.length - world.removed.length }
    },
  }
  const hold = gate()
  const session = createAppSession({
    name: 'test',
    approvals: createApprovals({ store: memoryStore(), kinds: { remove } }),
    onDeclined: async (d) => { world.declined.push(d) },
    onUserText: (t) => { world.words.push(t) },
    onAnswer: async (_q, response) => response.answers.length,
    actions: {
      list: { input: z.object({ prefix: z.string().default('') }), stop: 'none', takesMessages: false, run: async ({ prefix }: { prefix: string }) => world.files.filter((f) => f.startsWith(prefix)) },
      remove: { input: z.object({ name: z.string() }), stop: 'none', takesMessages: false, run: (i: { name: string }, ctx) => ctx.stage('remove', i) },
      count: {
        input: z.object({ say: z.string() }), stop: 'soft', takesMessages: true, userText: (i: { say: string }) => i.say,
        run: async (_i, ctx) => {
          ctx.progress({ kind: 'count', label: 'Counting', done: 0, total: 2 })
          await hold.promise
          return { stopped: ctx.shouldStop() }
        },
      },
      leak: { input: z.object({}), stop: 'none', takesMessages: false, run: async () => ({ at: new Date() }) },
      quiz: { input: z.object({}), stop: 'none', takesMessages: false, run: (_i, ctx) => ctx.ask([{ id: 'q', question: 'Which?' }]) },
    } satisfies Record<string, ActionSpec>,
  })
  const staged = async (): Promise<Decision> => resultOf(session.start('remove', { name: 'a' }))
  return { world, session, staged, hold }
}

const approve = (d: Decision) => ({ choice: 'approve' as const, fingerprint: d.fingerprint })

describe('app session', () => {
  it('runs an action on checked input and describes its actions', async () => {
    const { session } = setup()
    expect(await resultOf(session.start('list'))).toEqual(['a', 'b'])
    expect(await session.start('list', { prefix: 3 }).done).toMatchObject({ status: 'failed', retryable: false, partial: false })
    expect(await session.start('nope' as 'list').done).toMatchObject({ status: 'failed' })
    expect(session.describe().actions.find((a) => a.name === 'remove')).toEqual({
      name: 'remove', input: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] }, stop: 'none', takesMessages: false,
    })
    expect(session.describe().actions.map((a) => a.name)).not.toContain('resolve')
  })

  it('refuses what is not plain data', async () => {
    const { session } = setup()
    expect(await session.start('leak').done).toMatchObject({ status: 'failed', partial: true })
    expect(await session.start('list', { prefix: () => 'a' }).done).toMatchObject({ status: 'failed' })
  })

  it('stages an effect, reports it, and does it only once on approval', async () => {
    const { world, session } = setup()
    const job = session.start('remove', { name: 'a' })
    await job.done
    const events: AppEvent[] = []
    job.subscribe((e) => events.push(e))
    expect(events.map((e) => e.kind)).toEqual(['decision', 'done'])
    const d = await resultOf(job)
    expect(world.removed).toEqual([])
    expect(await session.pending()).toEqual([d])
    const both = await Promise.all([session.resolve(d.id, approve(d)).done, session.resolve(d.id, approve(d)).done])
    expect(both.map((o) => o.status).sort()).toEqual(['done', 'failed'])
    expect(await session.resolve(d.id, approve(d)).done).toMatchObject({ status: 'failed' })
    expect(world.removed).toEqual(['a'])
  })

  it('does nothing for a changed plan, a wrong fingerprint or a bad answer', async () => {
    const { world, session, staged } = setup()
    const d = await staged()
    world.files.push('c')
    const job = session.resolve(d.id, approve(d))
    const events: AppEvent[] = []
    job.subscribe((e) => events.push(e))
    expect(await job.done).toMatchObject({ status: 'failed', retryable: true })
    const fresh = events.find((e): e is Extract<AppEvent, { kind: 'decision' }> => e.kind === 'decision')!.request
    expect(fresh.fingerprint).not.toBe(d.fingerprint)
    expect(await session.resolve(d.id, { choice: 'decline', fingerprint: d.fingerprint }).done).toMatchObject({ status: 'failed' })
    expect(await session.resolve(d.id, { choice: 'yes' as 'approve', fingerprint: fresh.fingerprint }).done).toMatchObject({ status: 'failed' })
    expect(world.removed).toEqual([])
    expect(world.declined).toEqual([])
    await resultOf(session.resolve(d.id, approve(fresh)))
    expect(world.removed).toEqual(['a'])
  })

  it('records a decline and then refuses an approval', async () => {
    const { world, session, staged } = setup()
    const d = await staged()
    expect(await resultOf(session.resolve(d.id, { choice: 'decline', fingerprint: d.fingerprint }))).toEqual({ declined: true })
    expect(world.declined).toEqual([d])
    expect(await session.resolve(d.id, approve(d)).done).toMatchObject({ status: 'failed' })
    expect(world.removed).toEqual([])
  })

  it('tells apart "nothing happened" from "may have happened"', async () => {
    const { world, session, staged } = setup()
    const d = await staged()
    world.fail = new NotAppliedError('offline')
    expect(await session.resolve(d.id, approve(d)).done).toMatchObject({ status: 'failed', message: 'offline', retryable: true, partial: false })
    world.fail = new Error('connection lost')
    expect(await session.resolve(d.id, approve(d)).done).toMatchObject({ status: 'failed', retryable: false, partial: true })
    expect((await session.pending())[0]).toMatchObject({ warnings: [expect.any(String)] })
  })

  it('takes messages and soft stops where declared, and gives back what was not read', async () => {
    const { world, session, hold } = setup()
    const job = session.start('count', { say: 'go' })
    const events: AppEvent[] = []
    job.subscribe((e) => events.push(e))
    expect(session.tell(job.id, 'also this')).toBe('accepted')
    await new Promise((r) => setTimeout(r, 0))
    job.stop('hard') // soft only: the work still returns
    hold.open()
    expect(await job.done).toEqual({ status: 'done', result: { stopped: true }, stopRequested: true, unread: ['also this'] })
    expect(events.map((e) => e.kind)).toEqual(['count', 'done'])
    expect(world.words).toEqual(['also this', 'go'])
    expect(session.tell(job.id, 'late')).toBe('finished')
    expect(session.tell(session.start('list').id, 'x')).toBe('not_supported')
  })

  it('answers a question once', async () => {
    const { session } = setup()
    const q = await resultOf(session.start('quiz'))
    const answer = { answers: [{ questionId: 'q', kind: 'free_text' as const, freeText: 'that' }] }
    expect(await session.pending()).toEqual([q])
    expect(await session.answer(q.id, { answers: [] }).done).toMatchObject({ status: 'failed', retryable: true })
    expect(await resultOf(session.answer(q.id, answer))).toBe(1)
    expect(await session.answer(q.id, answer).done).toMatchObject({ status: 'failed' })
  })
})

describe('describe() of an input schema', () => {
  it('says types, choices, defaults and what is required', () => {
    const action = { stop: 'none', takesMessages: false, run: async () => undefined } as const
    const input = z.object({
      name: z.string().min(1),
      count: z.number().int().optional(),
      kind: z.enum(['a', 'b']),
      fixed: z.literal('yes'),
      tags: z.array(z.string()).default([]),
      either: z.union([z.string(), z.boolean()]),
      trimmed: z.string().transform((s) => s.trim()),
      checked: z.string().refine((s) => s !== ''),
    })
    const session = createAppSession({ name: 'test', actions: { one: { ...action, input } as unknown as ActionSpec } })
    expect(session.describe().actions[0]!.input).toEqual({
      type: 'object',
      properties: {
        name: { type: 'string' },
        count: { type: 'number' },
        kind: { type: 'string', enum: ['a', 'b'] },
        fixed: { const: 'yes' },
        tags: { type: 'array', items: { type: 'string' }, default: [] },
        either: { anyOf: [{ type: 'string' }, { type: 'boolean' }] },
        trimmed: { type: 'string' },
        checked: { type: 'string' },
      },
      required: ['name', 'kind', 'fixed', 'either', 'trimmed', 'checked'],
    })
  })
})
