// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createMemory, type MemoryOptions, type Model } from './index.js'
import { SqliteStore } from './sqlite-store.js'
import { removeTempDirs, stores, tempDir } from './test-stores.js'
import { ANSWER_MARKER, COMPARE_MARKER, EXTRACT_MARKER, SETTLE_MARKER, TOPIC_MARKER, type Claim, type Verdict } from './judge.js'

afterEach(removeTempDirs)

/**
 * Stands in for the model's judgement. A message written `attribute=value` states that the user's attribute is the value;
 * flags after it ("?" inferred, "!" sensitive, "+" safety, "^" a standing limit, "~" a retraction) set the matching judgements.
 */
function scripted(extra: { forgotten?: (claim: string, forgotten: string[]) => boolean; broken?: () => boolean; redact?: string } = {}) {
  const calls = { extract: 0, compare: 0 }
  const model: Model = {
    async complete(system, input) {
      if (extra.broken?.()) return { nonsense: true }
      const data = JSON.parse(input)
      if (system.startsWith(EXTRACT_MARKER)) {
        calls.extract++
        const claims: Claim[] = data.entries
          .filter((e: { new: boolean }) => e.new)
          .flatMap((e: { number: number; text: string }) => {
            const m = /^(\w+)=([^?!+~^]+)([?!+~^]*)$/.exec(e.text)
            if (!m) return []
            const [, attribute, value, flags] = m
            return [{
              claim: `user ${attribute} is ${value}`, subject: 'user', attribute: attribute!, from: [e.number], quote: e.text,
              how: flags!.includes('?') ? 'inferred' : 'said', stance: flags!.includes('~') ? 'retraction' : 'asserted', direct: true, lasting: true,
              sensitive: flags!.includes('!'), safety: flags!.includes('+'), limit: flags!.includes('^'),
            }]
          })
        const redact = data.entries.flatMap((e: { number: number; text: string }) => (extra.redact && e.text.includes(extra.redact) ? [{ entry: e.number, text: extra.redact }] : []))
        return { claims, redact }
      }
      if (system.startsWith(SETTLE_MARKER)) return { withdraw: [] }
      expect(system.startsWith(COMPARE_MARKER)).toBe(true)
      calls.compare++
      const of = (text: string) => /^user (\w+) is (.*)$/.exec(text)
      const verdicts: Verdict[] = data.claims.map((c: { index: number; text: string }) => {
        const mine = of(c.text)
        const same = data.remembered.find((r: { text: string }) => r.text === c.text)
        const other = data.remembered.find((r: { text: string; status: string }) => of(r.text)?.[1] === mine?.[1] && r.status !== 'replaced')
        const forgotten = extra.forgotten?.(c.text, data.forgotten) ?? data.forgotten.includes(c.text)
        return { index: c.index, forgotten, ...(same ? { id: same.id, relation: 'same' } : other ? { id: other.id, relation: 'replaces' } : { relation: 'unrelated' }) }
      })
      return { verdicts }
    },
  }
  return { model, calls }
}

describe.each(stores)('memories (%s)', (_name, open) => {
  function setup(options: Partial<MemoryOptions> = {}, extra: Parameters<typeof scripted>[0] = {}) {
    const { model, calls } = scripted(extra)
    const errors: unknown[] = []
    const memory = createMemory({ store: open(), model, onError: (e) => errors.push(e), ...options })
    const filters = { userId: 'alice' }
    const say = async (text: string, runId = 'c1', o: { timestamp?: string; project?: string } = {}) =>
      (await memory.add([{ role: 'user', content: text }], { userId: 'alice', runId, extract: 'now', ...o })).results
    const held = async () => (await memory.getAll({ filters })).results.map((m) => [m.memory, m.status, m.strength]).sort()
    return { memory, calls, errors, filters, say, held }
  }

  it('keeps what was plainly said, with where it came from', async () => {
    const { memory, say, filters } = setup()
    const [city] = await say('city=Gdansk')
    expect([city!.memory, city!.status, city!.strength, city!.origin]).toEqual(['user city is Gdansk', 'active', 'established', 'user'])
    const why = await memory.why(city!.id, { filters })
    expect(why.statements.map((s) => s.quote)).toEqual(['city=Gdansk'])
    expect(why.entries.map((e) => (e.kind === 'message' ? e.text : ''))).toEqual(['city=Gdansk'])
    expect(await memory.get(city!.id, { filters: { userId: 'bob' } })).toBeUndefined()
  })

  it('lets a correction that takes back the old value also state the new one', async () => {
    const { say, held } = setup()
    await say('cat=Bruno')
    await say('cat=gone~', 'c2')
    expect(await held()).toEqual([['user cat is Bruno', 'replaced', 'established'], ['user cat is gone', 'active', 'established']])
  })

  it('lists the newest changes, and takes a forgotten list that never had memories', async () => {
    const { memory, say, held, filters } = setup()
    await say('city=Gdansk')
    await say('pet=dog', 'c2')
    expect((await memory.changes({ filters, limit: 1 })).map((c) => c.after?.memory)).toEqual(['user pet is dog'])
    expect((await memory.changes({ filters })).map((c) => c.reason)).toEqual(['added', 'added'])
    await memory.neverLearn(['user diet is vegan'], { filters })
    await say('diet=vegan', 'c3')
    expect((await held()).map((h) => h[0])).toEqual(['user city is Gdansk', 'user pet is dog'])
  })

  it('keeps a message word for word when asked not to read it', async () => {
    const { memory, calls, held, filters } = setup()
    const scope = { userId: 'alice', runId: 'c1' }
    const { results } = await memory.add('Call me Sam, never Samuel', { ...scope, infer: false })
    expect(results.map((m) => [m.memory, m.status, m.strength])).toEqual([['Call me Sam, never Samuel', 'active', 'established']])
    await memory.add('city=Oslo', { ...scope, extract: 'now' })
    await memory.endConversation('c1', scope)
    expect((await held()).map((h) => h[0])).toEqual(['Call me Sam, never Samuel', 'user city is Oslo'])
    expect(calls.extract).toBe(1)
    expect((await memory.search('Samuel', { filters })).memories).toHaveLength(1)
  })

  it('carries metadata and an end date to the memories read from those messages, in a later batch too', async () => {
    let now = new Date('2026-03-01T00:00:00Z')
    const { memory, filters } = setup({ now: () => now })
    const scope = { userId: 'alice', runId: 'c1' }
    await memory.add('city=Oslo', { ...scope, metadata: { source: 'form', disputes: 'x' }, expirationDate: '2026-04-01' })
    await memory.add('pet=dog', { ...scope, infer: false, metadata: { source: 'note' } })
    await memory.endConversation('c1', scope)
    const all = (await memory.getAll({ filters })).results.map((m) => [m.memory, m.metadata, m.valid?.to]).sort()
    expect(all).toEqual([['pet=dog', { source: 'note' }, undefined], ['user city is Oslo', { source: 'form' }, '2026-04-01']])
    now = new Date('2026-05-01T00:00:00Z')
    expect((await memory.search('Oslo', { filters })).memories).toEqual([])
  })

  it('looks at a conversation read in pieces as a whole when it ends, and only then', async () => {
    const { model } = scripted()
    const asked: string[][] = []
    const settling: Model = {
      complete: async (s, input, schema) => {
        if (!s.startsWith(SETTLE_MARKER)) return model.complete(s, input, schema)
        const { items } = JSON.parse(input) as { items: { id: string; text: string }[] }
        asked.push(items.map((i) => i.text).sort())
        return { withdraw: [...items.filter((i) => i.text.includes('Tortuga')).map((i) => i.id), 'no-such-id'] }
      },
    }
    const memory = createMemory({ store: open(), model: settling })
    const filters = { userId: 'alice' }
    const say = (text: string, runId: string) => memory.add(text, { userId: 'alice', runId, extract: 'now' })
    await say('city=Tortuga', 'one')
    await memory.endConversation('one', { userId: 'alice', runId: 'one' })
    expect(asked).toEqual([]) // read in one piece: the model saw it whole
    await say('ship=Pearl', 'earlier')
    await say('port=Tortuga', 'game')
    await say('pet=dog?', 'game')
    const [pet] = (await memory.pending({ filters })).results
    await memory.confirm(pet!.id, { filters })
    await memory.endConversation('game', { userId: 'alice', runId: 'game' })
    // Only this conversation's, and not what the person confirmed.
    expect(asked).toEqual([['user port is Tortuga']])
    const states = (await memory.getAll({ filters })).results.map((m) => [m.memory, m.status]).sort()
    expect(states).toEqual([['user city is Tortuga', 'active'], ['user pet is dog', 'active'], ['user port is Tortuga', 'rejected'], ['user ship is Pearl', 'active']])
    await memory.endConversation('game', { userId: 'alice', runId: 'game' })
    expect(asked).toHaveLength(1)
    const withdrawn = (await memory.changes({ filters })).find((c) => c.reason === 'retracted')!
    await memory.undo(withdrawn.seq, { filters })
    expect((await memory.getAll({ filters, status: ['rejected'] })).results).toEqual([])
  })

  it('never keeps the old value alone when a later plain statement contradicts it', async () => {
    const { model } = scripted()
    const unsure: Model = {
      complete: async (s, input, schema) => {
        const answer = (await model.complete(s, input, schema)) as { verdicts?: Verdict[] }
        return { ...answer, ...(answer.verdicts && { verdicts: answer.verdicts.map((v) => (v.relation === 'replaces' ? { ...v, relation: 'contradicts' } : v)) }) }
      },
    }
    const memory = createMemory({ store: open(), model: unsure })
    await memory.add('city=Gdansk', { userId: 'alice', runId: 'a', extract: 'now' })
    await memory.add('city=Oslo', { userId: 'alice', runId: 'b', extract: 'now' })
    const states = (await memory.getAll({ filters: { userId: 'alice' } })).results.map((m) => [m.memory, m.status]).sort()
    expect(states).toEqual([['user city is Gdansk', 'disputed'], ['user city is Oslo', 'disputed']])
    // A guess does not unsettle what was stated.
    await memory.add('job=nurse', { userId: 'alice', runId: 'a', extract: 'now' })
    await memory.add('job=pilot?', { userId: 'alice', runId: 'b', extract: 'now' })
    const jobs = (await memory.getAll({ filters: { userId: 'alice' } })).results.filter((m) => m.memory.includes('job')).map((m) => [m.memory, m.status]).sort()
    expect(jobs).toEqual([['user job is nurse', 'active'], ['user job is pilot', 'waiting']])
  })

  it('reads in batches, at the end of a conversation, and never twice', async () => {
    const { memory, calls, held } = setup({ policy: { batchSize: 3 } })
    const scope = { userId: 'alice', runId: 'c1' }
    await memory.add([{ role: 'user', content: 'city=Gdansk' }], scope)
    await memory.add([{ role: 'assistant', content: 'noted' }], scope)
    await memory.idle()
    expect(calls.extract).toBe(0)
    await memory.add([{ role: 'user', content: 'pet=cat' }], scope)
    await memory.idle()
    expect(calls.extract).toBe(1)
    await memory.endConversation('c1', scope)
    expect(calls.extract).toBe(1)
    expect(await held()).toHaveLength(2)
  })

  it('takes nothing from what the assistant said', async () => {
    const { memory, held } = setup()
    await memory.add([{ role: 'assistant', content: 'city=Paris' }], { userId: 'alice', runId: 'c1', extract: 'now' })
    expect(await held()).toEqual([])
  })

  it('stores nothing on an unusable answer and reads the same messages again', async () => {
    let broken = true
    const { memory, say, held, calls } = setup({}, { broken: () => broken })
    await expect(say('city=Gdansk')).rejects.toThrow()
    expect(await held()).toEqual([])
    broken = false
    await memory.endConversation('c1', { userId: 'alice' })
    expect(calls.extract).toBe(1)
    expect(await held()).toHaveLength(1)
  })

  it('replaces a value, keeps the old one with its history, and marks the old message', async () => {
    const { memory, say, held, filters } = setup()
    const [first] = await say('city=Gdansk')
    await say('city=Oslo', 'c2')
    expect(await held()).toEqual([['user city is Gdansk', 'replaced', 'established'], ['user city is Oslo', 'active', 'established']])
    expect((await memory.history(first!.id, { filters })).map((c) => c.reason)).toEqual(['added', 'replaced'])
    const block = await memory.buildContext('Gdansk', { filters: { userId: 'alice', runId: 'now' } })
    expect(block.text).toContain('partly out of date; since then: user city is Oslo')
    // said again later, it holds again
    await say('city=Gdansk', 'c3')
    expect((await held()).map((h) => h.slice(0, 2))).toEqual([['user city is Gdansk', 'active'], ['user city is Oslo', 'replaced']])
  })

  it('gives the same result when the older statement is read later', async () => {
    const { say, held } = setup()
    await say('city=Oslo', 'c2', { timestamp: '2026-12-01T00:00:00Z' })
    await say('city=Gdansk', 'c1', { timestamp: '2026-01-01T00:00:00Z' })
    expect((await held()).map((h) => h.slice(0, 2))).toEqual([['user city is Gdansk', 'replaced'], ['user city is Oslo', 'active']])
  })

  it('holds an inference as waiting, uses it marked unconfirmed, and lets the person decide', async () => {
    const { memory, say, filters, held } = setup()
    const [guess] = await say('pet=dog?')
    expect([guess!.status, guess!.strength]).toEqual(['waiting', 'possible'])
    const block = await memory.buildContext('pet', { filters: { userId: 'alice', runId: 'other' } })
    expect(block.text).toContain('user pet is dog (unconfirmed; worked out, not said)')
    await memory.confirm(guess!.id, { filters })
    expect(await held()).toEqual([['user pet is dog', 'active', 'established']])
    await memory.reject(guess!.id, { filters })
    expect((await memory.buildContext('pet', { filters })).memories).toEqual([])
    await say('pet=dog?', 'c9')
    expect((await held())[0]![1]).toBe('rejected')
  })

  it('a guess repeated in another conversation is likely, and does not unseat a stated fact', async () => {
    const { say, held } = setup()
    await say('pet=dog?')
    await say('pet=dog?', 'c2')
    expect(await held()).toEqual([['user pet is dog', 'waiting', 'likely']])
    await say('city=Oslo')
    await say('city=Rome?', 'c3')
    expect(await held()).toContainEqual(['user city is Oslo', 'active', 'established'])
    expect(await held()).toContainEqual(['user city is Rome', 'waiting', 'possible'])
  })

  it('holds sensitive claims, and asks about one that matters for safety', async () => {
    const { memory, say } = setup()
    await say('allergy=peanuts!+')
    await say('religion=none!')
    const block = await memory.buildContext('what for dinner', { filters: { userId: 'alice', runId: 'new' } })
    expect(block.memories).toEqual([])
    expect(block.ask.map((m) => m.memory)).toEqual(['user allergy is peanuts'])
    expect(block.text).toContain('Ask before relying on it')
    expect(block.text).not.toContain('religion')
  })

  it('does not bring a held or rejected claim back through the message it was said in', async () => {
    const { memory, say, filters } = setup()
    await say('allergy=peanuts!')
    const [pet] = await say('pet=dog?', 'c2')
    await memory.reject(pet!.id, { filters })
    const block = await memory.buildContext('allergy pet', { filters: { ...filters, runId: 'new' } })
    expect([block.entries, block.memories]).toEqual([[], []])
    expect((await memory.search('allergy pet', { filters })).results).toHaveLength(2)
  })

  it('recalls a pinned fact that shares no word with the request', async () => {
    const { memory, say, filters } = setup({ policy: { sensitive: 'store' } })
    await say('allergy=peanuts+')
    const block = await memory.buildContext('plan dinner', { filters: { ...filters, runId: 'new' } })
    expect(block.memories.map((m) => m.memory)).toEqual(['user allergy is peanuts'])
  })

  it('includes a standing limit whatever is asked, up to ten of them', async () => {
    const { memory, say, filters } = setup()
    await say('diet=vegetarian^')
    await say('city=Gdansk')
    const context = async () => (await memory.buildContext('plan dinner', { filters: { ...filters, runId: 'new' } })).memories.map((m) => m.memory)
    expect(await context()).toEqual(['user diet is vegetarian'])
    for (let i = 0; i < 12; i++) await say(`limit${i}=number${i}^`)
    expect(await context()).toHaveLength(10)
  })

  it('does not ask about a limit held for being sensitive, as it does about safety', async () => {
    const { memory, say, filters } = setup()
    await say('health=diabetic!^')
    await say('allergy=peanuts!+')
    const block = await memory.buildContext('plan dinner', { filters: { ...filters, runId: 'new' } })
    expect(block.memories).toEqual([])
    expect(block.ask.map((m) => m.memory)).toEqual(['user allergy is peanuts'])
  })

  it('keeps project facts to their project', async () => {
    const { memory } = setup()
    await memory.add([{ role: 'user', content: 'ok' }], { userId: 'alice', runId: 'c1', facts: [{ claim: 'use tabs' }] })
    const [fact] = (await memory.getAll({ filters: { userId: 'alice' } })).results
    await memory.update(fact!.id, { appliesWhen: ['web'] }, { filters: { userId: 'alice' } })
    const ask = async (project?: string) => (await memory.buildContext('tabs', { filters: { userId: 'alice' }, project })).memories.length
    expect([await ask('web'), await ask('app'), await ask()]).toEqual([1, 0, 1])
    expect((await memory.buildContext('tabs', { filters: { userId: 'alice' } })).text).toContain('only in web')
  })

  it('a forgotten fact is not recalled, not found in the record, and not learned again', async () => {
    const { memory, say, filters, held } = setup({}, { forgotten: (claim, list) => list.some((f) => claim.includes(f.split(' is ')[1]!)) })
    const [city] = await say('city=Gdansk')
    await memory.delete(city!.id, { filters })
    expect(await held()).toEqual([])
    expect((await memory.search('Gdansk city', { filters })).results).toEqual([])
    expect((await memory.readRecord({ filters })).results).toEqual([])
    await say('home=Gdansk', 'c2')
    expect(await held()).toEqual([])
    expect((await memory.search('Gdansk', { filters })).results).toEqual([])
    // and it can be undone
    const change = (await memory.history(city!.id, { filters })).at(-1)!
    await memory.undo(change.seq, { filters })
    expect(await held()).toEqual([['user city is Gdansk', 'active', 'established']])
    expect((await memory.search('Gdansk', { filters })).results).toHaveLength(1)
  })

  it('forgetting also hides other messages that repeat it', async () => {
    const { memory, say, filters } = setup({}, { forgotten: (claim, list) => list.length > 0 && claim.includes('Gdansk') })
    const [city] = await say('city=Gdansk')
    await memory.add([{ role: 'assistant', content: 'So you are in Gdansk now.' }], { userId: 'alice', runId: 'c1' })
    await memory.delete(city!.id, { filters })
    expect((await memory.search('Gdansk', { filters })).results).toEqual([])
    await memory.add([{ role: 'assistant', content: 'Gdansk again' }], { userId: 'alice', runId: 'c2', extract: 'now' })
    expect((await memory.search('Gdansk', { filters })).results).toEqual([])
  })

  it('gives claims that are not the user\u2019s own words at most a third of recall', async () => {
    const { memory } = setup({ policy: { writeMode: 'auto' } })
    const scope = { userId: 'alice', runId: 'c1' }
    for (let i = 0; i < 6; i++) await memory.recordAction({ tool: 't', summary: `tool${i}=blue`, outcome: 'succeeded', observedBy: 'runtime' }, scope)
    await memory.endConversation('c1', scope)
    await memory.add([{ role: 'user', content: 'mine=blue' }], { ...scope, extract: 'now' })
    const got = (await memory.search('blue', { filters: { userId: 'alice' }, topK: 6 })).memories
    expect(got.map((m) => m.origin).sort()).toEqual(['tool', 'tool', 'user'])
  })

  it('exports memories with their evidence and imports them once', async () => {
    const { memory, say, filters } = setup()
    const [city] = await say('city=Gdansk')
    const data = await memory.export({ filters })
    const to = createMemory({ store: open() })
    const mine = { filters: { userId: 'dora' } }
    expect((await to.import(data, mine)).memories).toBe(1)
    expect((await to.import(data, mine)).memories).toBe(0)
    expect((await to.why(city!.id, mine)).entries).toHaveLength(1)
  })

  it('keeps two values that apply in different projects, whatever the model says', async () => {
    const { model } = scripted()
    const projects: Model = {
      complete: async (system, input, schema) => {
        const out = (await model.complete(system, input, schema)) as { claims?: Claim[] }
        out.claims?.forEach((c) => (c.projectOnly = true))
        return out
      },
    }
    const memory = createMemory({ store: open(), model: projects })
    await memory.add('indent=tabs', { userId: 'alice', runId: 'c1', extract: 'now', project: 'web' })
    await memory.add('indent=spaces', { userId: 'alice', runId: 'c2', extract: 'now', project: 'app' })
    const all = (await memory.getAll({ filters: { userId: 'alice' } })).results
    expect(all.map((m) => [m.memory, m.status, m.appliesWhen[0]]).sort()).toEqual([['user indent is spaces', 'active', 'app'], ['user indent is tabs', 'active', 'web']])
  })

  it('shows the model what was said before, oldest first', async () => {
    const seen: any[] = []
    const { model } = scripted()
    const spy: Model = { complete: (s, i, sc) => (s.startsWith(COMPARE_MARKER) && seen.push(JSON.parse(i)), model.complete(s, i, sc)) }
    const memory = createMemory({ store: open(), model: spy })
    for (const [run, text] of [['c1', 'city=Gdansk'], ['c2', 'city=Gdansk'], ['c3', 'city=Oslo']]) await memory.add(text!, { userId: 'alice', runId: run!, extract: 'now' })
    expect(seen.at(-1).remembered[0].said.map((s: { words: string }) => s.words)).toEqual(['city=Gdansk', 'city=Gdansk'])
    expect(seen.at(-1).claims[0].saidAt).toBeDefined()
  })

  it('shows a conflict instead of dropping it', async () => {
    const { memory, say, filters } = setup()
    await say('city=Oslo')
    await say('city=Rome?', 'c3')
    const block = await memory.buildContext('city', { filters: { ...filters, runId: 'new' } })
    expect(block.text).toContain('user city is Oslo (conflicts with: user city is Rome)')
    expect(block.text).toContain('user city is Rome (unconfirmed; worked out, not said; conflicts with: user city is Oslo)')
  })

  it('finds by subject and narrows by time', async () => {
    const { memory, filters } = setup()
    await memory.add('x', { userId: 'alice', runId: 'c1', facts: [{ claim: 'prefers mornings', subject: 'Bartek' }] })
    expect((await memory.search('Bartek', { filters })).memories).toHaveLength(1)
    expect((await memory.search('Bartek', { filters, until: '2020-01-01' })).memories).toEqual([])
  })

  it('does not count a repeat of a remembered note as new evidence', async () => {
    const { model } = scripted()
    let claimed = 0
    // The second time, the model says the message only repeats what was remembered.
    const echoing: Model = {
      complete: async (system, input, schema) => {
        const out = (await model.complete(system, input, schema)) as { claims?: Claim[] }
        out.claims?.forEach((c) => (c.echo = claimed++ > 0))
        return out
      },
    }
    const memory = createMemory({ store: open(), model: echoing })
    for (const run of ['c1', 'c2']) await memory.add('pet=dog?', { userId: 'alice', runId: run, extract: 'now' })
    expect((await memory.getAll({ filters: { userId: 'alice' } })).results.map((m) => m.strength)).toEqual(['possible'])
  })

  it('pages through memories and through an export', async () => {
    const { memory, filters } = setup()
    for (let i = 0; i < 5; i++) await memory.add(`n${i}`, { userId: 'alice', runId: `c${i}`, facts: [{ claim: `fact ${i}` }] })
    const first = await memory.getAll({ filters, limit: 2 })
    const rest = await memory.getAll({ filters, limit: 10, cursor: first.cursor })
    expect([first.results.length, rest.results.length, rest.cursor]).toEqual([2, 3, undefined])
    const to = createMemory({ store: open() })
    let cursor: string | undefined
    let pages = 0
    do {
      const page = await memory.export({ filters, limit: 2, cursor })
      await to.import(page, { filters: { userId: 'dora' } })
      cursor = page.cursor
      pages++
    } while (cursor)
    expect(pages).toBeGreaterThan(3)
    expect((await to.getAll({ filters: { userId: 'dora' } })).results).toHaveLength(5)
    expect((await to.readRecord({ filters: { userId: 'dora' } })).results).toHaveLength(5)
  })

  it('states facts without a model, and does not bring a forgotten one back', async () => {
    const memory = createMemory({ store: open() })
    const filters = { userId: 'alice' }
    const state = async (claim: string) => (await memory.add('x', { userId: 'alice', runId: 'c1', facts: [{ claim }] })).results
    await state('likes tea')
    await state('likes rain')
    const [tea] = await state('Likes tea.')
    expect((await memory.getAll({ filters })).results).toHaveLength(2)
    await memory.delete(tea!.id, { filters })
    expect(await state('likes tea')).toEqual([])
  })

  it('lists what a topic would remove, and removes it only when told', async () => {
    const { model } = scripted()
    const judging: Model = {
      complete: async (s, input, schema) =>
        s.startsWith(TOPIC_MARKER) ? { ids: JSON.parse(input).items.filter((i: { text: string }) => /peanut|diet/.test(i.text)).map((i: { id: string }) => i.id) } : model.complete(s, input, schema),
    }
    const memory = createMemory({ store: open(), model: judging, policy: { sensitive: 'store' } })
    const filters = { userId: 'alice' }
    for (const [run, text] of [['a', 'allergy=peanuts'], ['b', 'diet=vegan'], ['c', 'city=Oslo']]) await memory.add(text!, { userId: 'alice', runId: run!, extract: 'now' })
    const listed = await memory.forgetMatching('what I eat', { filters })
    expect(listed.matches.map((m) => m.about!.attribute).sort()).toEqual(['allergy', 'diet'])
    expect((await memory.getAll({ filters })).results).toHaveLength(3)
    await memory.forgetMatching('what I eat', { filters, dryRun: false })
    expect((await memory.getAll({ filters })).results.map((m) => m.memory)).toEqual(['user city is Oslo'])
    expect((await memory.search('peanuts vegan', { filters })).results).toEqual([])
  })

  it('asks about one guess per conversation, never again, and takes only a plain answer', async () => {
    const { model } = scripted()
    const answering: Model = {
      complete: async (s, input, schema) => {
        if (!s.startsWith(ANSWER_MARKER)) return model.complete(s, input, schema)
        const { reply } = JSON.parse(input)
        // A small model can say "no" to a reply about something else; `addresses` is what stops that.
        if (reply === 'what time is it') return { addresses: false, answer: 'no' }
        return { addresses: true, answer: reply === 'yes' || reply === 'no' ? reply : 'unclear' }
      },
    }
    const memory = createMemory({ store: open(), model: answering })
    const filters = { userId: 'alice' }
    for (const [run, text] of [['a', 'pet=dog?'], ['b', 'drink=tea?'], ['c', 'city=Oslo']]) await memory.add(text!, { userId: 'alice', runId: run!, extract: 'now' })
    const ask = async (runId: string, topic: string) => (await memory.openQuestions({ filters: { ...filters, runId }, topic })).results[0]
    expect(await ask('x', 'Oslo city')).toBeUndefined() // stated, nothing to ask
    const pet = await ask('x', 'my pet dog')
    expect(pet!.memory).toBe('user pet is dog')
    expect(await ask('x', 'tea drink')).toBeUndefined() // one per conversation
    expect(await ask('y', 'my pet dog')).toBeUndefined() // not asked twice
    expect(await memory.answer(pet!.id, 'what time is it', { filters })).toBe('unclear')
    expect((await memory.get(pet!.id, { filters }))!.status).toBe('waiting')
    await memory.answer(pet!.id, 'yes', { filters })
    expect((await memory.get(pet!.id, { filters }))!.status).toBe('active')
    const tea = await ask('z', 'tea drink')
    await memory.answer(tea!.id, 'no', { filters })
    expect((await memory.get(tea!.id, { filters }))!.status).toBe('rejected')
  })

  it('keeps values for different places apart and recalls by the place', async () => {
    const { model } = scripted()
    // A value written "x@place" was stated as holding there.
    const placed: Model = {
      complete: async (s, input, schema) => {
        const out = (await model.complete(s, input, schema)) as { claims?: Claim[] }
        for (const c of out.claims ?? []) {
          const [claim, place] = c.claim.split('@')
          Object.assign(c, { claim, conditions: place ? [{ facet: 'place', name: place }] : [] })
        }
        return out
      },
    }
    const memory = createMemory({ store: open(), model: placed })
    const filters = { userId: 'alice' }
    await memory.add('drink=coffee@office', { userId: 'alice', runId: 'a', extract: 'now' })
    await memory.add('drink=tea@home', { userId: 'alice', runId: 'b', extract: 'now' })
    expect((await memory.getAll({ filters })).results.map((m) => [m.appliesWhen[0], m.status]).sort()).toEqual([['place:home', 'active'], ['place:office', 'active']])
    const at = async (name?: string) =>
      (await memory.search('drink', { filters, context: name ? [{ facet: 'place', name }] : undefined })).memories.map((m) => m.memory).sort()
    expect(await at('Office')).toEqual(['user drink is coffee'])
    expect(await at()).toEqual(['user drink is coffee', 'user drink is tea'])
    expect((await memory.buildContext('drink', { filters })).text).toContain('only for place "office"')
  })

  it('checks the whole forgotten list, however long', async () => {
    const seen: number[] = []
    const store = open()
    const { model } = scripted({ forgotten: (_c, list) => (seen.push(list.length), list.includes('forgotten-0')) })
    await store.commit('alice', Array.from({ length: 450 }, (_, i) => ({ collection: 'forgotten' as const, id: `f${String(i).padStart(4, '0')}`, data: { claim: `forgotten-${i}` } })))
    const memory = createMemory({ store, model })
    await memory.add([{ role: 'user', content: 'city=Oslo' }], { userId: 'alice', runId: 'c1', extract: 'now' })
    expect(seen.slice(0, 3)).toEqual([200, 200, 50])
    expect((await memory.getAll({ filters: { userId: 'alice' } })).results).toEqual([])
  })

  it('takes a secret the formats missed out of the record and the claim', async () => {
    const { memory, say, filters } = setup({}, { redact: 'blue-horse-9' })
    await say('door=blue-horse-9')
    const everything = JSON.stringify([(await memory.export({ filters })).entries, (await memory.getAll({ filters })).results])
    expect(everything).not.toContain('blue-horse')
    expect(everything).toContain('[redacted]')
  })

  it('counts only actions that happened as evidence', async () => {
    const { memory, held } = setup()
    const scope = { userId: 'alice', runId: 'c1' }
    await memory.recordAction({ tool: 'set', summary: 'city=Lima', outcome: 'failed', observedBy: 'runtime' }, scope)
    await memory.recordAction({ tool: 'set', summary: 'city=Kyiv', outcome: 'succeeded', observedBy: 'agent_report' }, scope)
    await memory.endConversation('c1', scope)
    expect(await held()).toEqual([])
    await memory.recordAction({ tool: 'set', summary: 'editor=vim', outcome: 'succeeded', observedBy: 'runtime' }, scope)
    await memory.endConversation('c1', scope)
    expect(await held()).toEqual([['user editor is vim', 'waiting', 'possible']])
  })
})

describe('erase', () => {
  it('leaves no text of the memory, its history or its messages in the file', async () => {
    const dir = tempDir()
    const { model } = scripted()
    const memory = createMemory({ store: new SqliteStore(join(dir, 'memory.db')), model })
    const filters = { userId: 'alice' }
    const add = await memory.add([{ role: 'user', content: 'city=Xanadu' }], { userId: 'alice', runId: 'c1', extract: 'now' })
    await memory.confirm(add.results[0]!.id, { filters })
    const bytes = (): string => readdirSync(dir).map((f) => readFileSync(join(dir, f)).toString('latin1')).join('').toLowerCase()
    expect(bytes()).toContain('xanadu')
    await memory.delete(add.results[0]!.id, { filters, erase: true })
    expect(bytes()).not.toContain('xanadu')
    await memory.close()
  })
})
