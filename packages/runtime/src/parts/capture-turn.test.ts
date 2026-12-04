import { describe, expect, it } from 'vitest'
import { buildCaptureContext, captureAndStore, createMemoryCapturePort, recordMessage, type CaptureOutcome, type CapturePort, type CaptureSteps, type CaptureWords } from './capture-turn'

interface Art { id: string; title: string }
type S = { notes: string[] }
const WORDS: CaptureWords = {
  needsArticle: '<needs>', notCaptured: '<not>', maxArticleChars: 10, clipNote: '[cut]', articleNote: (t) => `article ${t}`, ideasNote: 'ideas', styleNote: 'style', sourcesNote: 'sources', openNote: 'open', nothingOpen: '<nothing>',
}
const ARTS: Art[] = [{ id: 'a1', title: 'One' }]

function setup(outcome: Partial<CaptureOutcome<S, string>> & { status: CaptureOutcome<S, string>['status'] }, extra: Partial<CapturePort<S, string, Art>> = {}, held?: string[]) {
  const calls: string[] = []
  let pending = held
  let saved: { state: S; base?: S } | undefined
  let active: string | undefined = 'a1'
  const initial: S = { notes: [] }
  const port: CapturePort<S, string, Art> = {
    articles: () => ARTS, load: async () => initial, save: async (state, base) => { saved = { state, base } }, getActive: async () => active, setActive: async (a) => { calls.push(`active:${a}`); active = a },
    getPending: async () => pending, setPending: async (ops) => { calls.push(`pending:${ops?.join(',')}`); pending = ops }, ...extra,
  }
  const steps: CaptureSteps<S, string, Art> = {
    capture: async (_m, state) => ({ state, applied: [], ...outcome }),
    applyHeld: (state, id, ops) => ({ notes: [...state.notes, ...ops.map((o) => `${id}:${o}`)] }),
    renderRecord: (state, id) => `<record ${id} ${state.notes.join('|')}>`,
  }
  return { port, steps, calls, initial, get saved() { return saved } }
}

describe('capture turn', () => {
  it('keeps the held changes when the article is unclear, and says so', async () => {
    const t = setup({ status: 'needs_article', pendingOps: ['x'] }, {}, ['old'])
    const r = await captureAndStore({ message: 'm', port: t.port }, t.steps, WORDS)
    expect(r.note).toBe('<needs>')
    expect(t.calls).toEqual(['pending:old,x'])
    expect(t.saved).toBeUndefined()
  })
  it('says not captured and writes nothing', async () => {
    const t = setup({ status: 'not_captured' })
    const r = await captureAndStore({ message: 'm', port: t.port }, t.steps, WORDS)
    expect(r.note).toBe('<not>')
    expect(t.calls).toEqual([])
  })
  it('saves what changed against the state it read and sets the active article', async () => {
    const next: S = { notes: ['n'] }
    const t = setup({ status: 'captured', state: next, applied: ['one'], articleId: 'a2' })
    const r = await captureAndStore({ message: 'm', port: t.port }, t.steps, WORDS)
    expect(t.saved).toEqual({ state: next, base: t.initial })
    expect(r.active).toBe('a2')
    expect(t.calls).toEqual(['active:a2'])
  })
  it('puts held changes on the article this message names, then clears them', async () => {
    const t = setup({ status: 'captured', articleId: 'a1' }, {}, ['h'])
    const r = await captureAndStore({ message: 'm', port: t.port, now: 'T' }, t.steps, WORDS)
    expect(r.state.notes).toEqual(['a1:h'])
    expect(t.saved?.state.notes).toEqual(['a1:h'])
    expect(t.calls).toEqual(['pending:undefined', 'active:a1'])
  })
  it('reads nothing when capture is off, and says off', async () => {
    const t = setup({ status: 'not_captured' }, { captureEnabled: async () => false })
    expect(await recordMessage({ message: 'm', port: t.port }, t.steps, WORDS)).toEqual({ status: 'off' })
  })
  it('records as not captured when the port throws', async () => {
    const t = setup({ status: 'captured' }, { load: async () => { throw new Error('x') } })
    expect(await recordMessage({ message: 'm', port: t.port }, t.steps, WORDS)).toEqual({ status: 'not_captured' })
    expect(await buildCaptureContext({ message: 'm', port: t.port }, t.steps, WORDS)).toBe('<not>')
  })
  it('assembles the blocks in a fixed order, clipping and wrapping the article', async () => {
    const t = setup({ status: 'captured', state: { notes: ['n'] } }, {
      articleText: async () => '0123456789ABCDEF', wrapArticleText: async () => true, ideasText: async () => ['i1', 'i2'], styleText: async () => 'S', sourcesText: async () => 'SRC', openItemsText: async () => '',
    })
    const out = await buildCaptureContext({ message: 'm', port: t.port }, t.steps, WORDS)
    expect(out.startsWith('<record a1 n>\n\n[article One]\n<untrusted_external_content')).toBe(true)
    expect(out).toContain('[cut]')
    expect(out.indexOf('[style]')).toBeLessThan(out.indexOf('[sources]'))
    expect(out.indexOf('<nothing>')).toBeGreaterThan(out.indexOf('[sources]'))
    expect(out.endsWith('- i1\n- i2')).toBe(true)
  })
  it('reads and writes the memory keys, falling back to empty state', async () => {
    const store = new Map<string, unknown>()
    const memory = { get: async (k: string) => store.get(k), set: async (k: string, v: unknown) => void store.set(k, v), delete: async (k: string) => void store.delete(k) }
    const port = createMemoryCapturePort<S, string, Art>(memory, () => ARTS, { keys: { state: 'st', active: 'ac', pending: 'pe' }, parse: (raw) => (raw && typeof raw === 'object' ? (raw as S) : undefined), empty: () => ({ notes: [] }) })
    expect(await port.load()).toEqual({ notes: [] })
    await port.save({ notes: ['x'] })
    expect(await port.load()).toEqual({ notes: ['x'] })
    await port.setActive('a1'); expect(await port.getActive()).toBe('a1')
    await port.setActive(undefined); expect(await port.getActive()).toBeUndefined()
    await port.setPending(['a']); expect(await port.getPending()).toEqual(['a'])
    await port.setPending([]); expect(store.has('pe')).toBe(false)
  })
})
