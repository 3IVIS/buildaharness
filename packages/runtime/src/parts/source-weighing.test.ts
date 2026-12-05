import { describe, expect, it } from 'vitest'
import { createSourceExcerpts, createSourceWeigher } from './source-weighing'

type Src = { tool: string; path: string; excerpt: string }
const excerpts = createSourceExcerpts<Src>({
  rules: [
    { tools: ['read_file', 'list_directory'], key: (i) => String(i.path) },
    { tools: ['web_search', 'fetch_url'], key: (i) => String(i.query ?? i.url) },
  ],
  excerptChars: 5,
  make: (tool, path, excerpt) => ({ tool, path, excerpt }),
})

describe('source_weighing excerpts', () => {
  it('quotes the first characters under the key of the first rule naming the tool', () => {
    expect(excerpts.from('read_file', { path: 'a.txt' }, '0123456789')).toEqual({ tool: 'read_file', path: 'a.txt', excerpt: '01234' })
    expect(excerpts.from('web_search', { query: 'q', url: 'u' }, 'abc')?.path).toBe('q')
    expect(excerpts.from('fetch_url', { url: 'u' }, 'abc')?.path).toBe('u')
  })
  it('adds nothing for another tool', () => {
    const sources: Src[] = []
    expect(excerpts.push(sources, 'create_reminder', {}, 'x')).toBe(false)
    expect(excerpts.push(sources, 'read_file', { path: 'p' }, 'x')).toBe(true)
    expect(sources).toHaveLength(1)
  })
})

describe('source_weighing weigher', () => {
  const make = (weighing: { assessments: string[]; weighed: boolean } | undefined) => {
    const recorded: Array<[unknown, string[]]> = []
    const weigh = createSourceWeigher<string, { assessments: string[]; weighed: boolean }, { store?: unknown }>({
      assess: async () => weighing,
      record: (store, a) => recorded.push([store, a]),
      turnStore: 'turn',
      harnessStore: (ctx) => ctx.store,
      render: () => 'note',
    })
    return { weigh, recorded }
  }
  it('records in both stores once and asks for another answer only when the answer did not weigh the sources', async () => {
    const { weigh, recorded } = make({ assessments: ['a'], weighed: false })
    expect(await weigh('answer', { store: 'harness' })).toBe('note')
    expect(recorded).toEqual([['turn', ['a']], ['harness', ['a']]])
    expect(await weigh('answer again', { store: 'harness' })).toBeUndefined()
    expect(recorded).toHaveLength(2)
  })
  it('does nothing when the weighing is weighed already, empty, or could not be made', async () => {
    const done = make({ assessments: [], weighed: true })
    expect(await done.weigh('x', {})).toBeUndefined()
    expect(done.recorded).toEqual([])
    const none = make(undefined)
    expect(await none.weigh('x', {})).toBeUndefined()
    expect(await none.weigh('x', {})).toBeUndefined()
  })
  it('records only in the turn store when the harness has none', async () => {
    const { weigh, recorded } = make({ assessments: ['a'], weighed: true })
    await weigh('x', {})
    expect(recorded).toEqual([['turn', ['a']]])
  })
})
