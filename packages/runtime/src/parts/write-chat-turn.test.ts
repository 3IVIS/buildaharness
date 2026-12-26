import { describe, it, expect, vi } from 'vitest'
import { runWriteJob, sendChatTurn, STOPPED_BEFORE_CHANGE, resendLastTurn, verifyInRepoFlow, pickRepoFolderFlow, dropFilesFlow, importArticleWork, openPageWork, type ChatTurnPorts, type TurnLine, type TurnStep, type JobTrace } from './write-chat-turn'
import { createJobRunner } from './job'
import { textFingerprint } from './write-view'

const snap = { usd: 0, inputTokens: 0, outputTokens: 0, calls: 0 }
const step = (): TurnStep => Object.assign(vi.fn(), { quiet: vi.fn(), signal: new AbortController().signal })

function jobPorts(over: { calls?: number } = {}) {
  const log: string[] = []
  let holder: JobTrace<string> | null = null
  let spendCalls = 0
  let lastId = 0
  const p = {
    jobs: createJobRunner(),
    spend: { snapshot: () => ({ ...snap, calls: spendCalls }) },
    lastLineId: () => lastId,
    traceHolder: { get: () => holder, set: (v: JobTrace<string> | null) => { holder = v } },
    callsModel: (k: string) => k === 'edit',
    changesText: (k: string) => k === 'edit',
    trace: (from: string, t: string) => { log.push(`trace ${from}: ${t}`); lastId++ },
    sayInChat: (t: string) => { log.push(`say ${t}`); lastId++ },
    makeStep: () => 'step',
    usually: async () => undefined,
    begin: (i: { label: string }) => log.push(`begin ${i.label}`),
    setUsually: () => undefined,
    onEvent: () => undefined,
    recorded: () => undefined,
    markTextBefore: () => log.push('mark'),
    clearTextMark: () => log.push('unmark'),
    setRunning: () => undefined,
    running: () => null,
    reloadActive: async () => { log.push('reload') },
    showHeld: (l: string[]) => log.push(`held ${l.length}`),
    attachUsage: (mark: number, u: string) => log.push(`usage ${mark} ${u === '' ? 'empty' : 'text'}`),
    end: () => log.push('end'),
    finishProgress: () => log.push('finish'),
    clearProgress: (s: number | null) => log.push(`clear ${s === null ? 'now' : 'later'}`),
    later: (fn: () => void) => { fn() },
    callsAfter: () => { spendCalls = over.calls ?? 0 },
  }
  return { p, log, setCalls: (n: number) => { spendCalls = n } }
}

describe('runWriteJob', () => {
  it('announces, runs the work and says done when nothing else was said', async () => {
    const { p, log } = jobPorts()
    await runWriteJob(p, 'Renaming', async () => undefined, { doneNote: ' Ok.' })
    expect(log.slice(0, 2)).toEqual(['trace you: Renaming', 'begin Renaming'])
    expect(log).toContain('say Renaming: done. Ok.')
    expect(log.indexOf('end')).toBeGreaterThan(log.indexOf('say Renaming: done. Ok.'))
    expect(log).toContain('finish')
  })
  it('marks the text for a job that changes it, and does not announce when told not to', async () => {
    const { p, log } = jobPorts()
    await runWriteJob(p, 'Editing', async () => undefined, { announce: false, kind: 'edit', saysDone: false })
    expect(log[0]).toBe('begin Editing')
    expect(log).toContain('mark')
    expect(log.some((l) => l.startsWith('say'))).toBe(false)
  })
  it('says a failure, clears progress at once and reloads a stopped job', async () => {
    const a = jobPorts()
    await runWriteJob(a.p, 'Saving', async () => { throw new Error('boom') })
    expect(a.log).toContain('say Saving did not finish: boom')
    expect(a.log).toContain('clear now')
    const b = jobPorts()
    await runWriteJob(b.p, 'Saving', async () => { const e = new Error('x'); e.name = 'TurnAbortedError'; throw e })
    expect(b.log).toContain('reload')
  })
  it('shows held lines only when the model was called', async () => {
    const a = jobPorts()
    await runWriteJob(a.p, 'Opening', async () => { a.p.traceHolder.get()?.held.push('line') })
    expect(a.log.some((l) => l.startsWith('held'))).toBe(false)
    const b = jobPorts()
    await runWriteJob(b.p, 'Opening', async () => { b.p.traceHolder.get()?.held.push('line'); b.setCalls(2) })
    expect(b.log).toContain('held 1')
  })
})

interface Ctx { added: TurnLine[]; said: string[]; calls: string[]; bundle: { markdown: string; meta: { suggestions: { id: string }[] } } }

function turn(over: Record<string, unknown> = {}) {
  const c: Ctx = { added: [], said: [], calls: [], bundle: { markdown: 'Text', meta: { suggestions: [{ id: 's1' }] } } }
  const ports = {
    service: {
      updateText: async (id: string) => { c.calls.push(`updateText ${id}`) },
      create: async () => { c.calls.push('create'); return 'new' },
      get: async () => c.bundle,
      draftFromChat: async () => { c.calls.push('draft'); return { status: 'drafted', name: 'N', savedAs: 'v1' } },
      editFromChat: async () => { c.calls.push('edit'); return { status: 'applied', savedAs: 'v2', applied: [1], change: 'moved' } },
      editOutlineFromChat: async () => { c.calls.push('outline'); return { status: 'applied', savedAs: 'v3' } },
      suggest: async () => { c.calls.push('suggest'); return { status: 'ok', added: ['s1'] } },
    },
    services: {
      intent: async () => ({ intent: 'answer' as const, links: [], scope: 'text' as const }),
      readReferences: async () => ({ block: '\nPAGE', failed: [] }),
      chat: async () => ({ reply: 'hello', model: 'm' }),
      record: async () => ({ model: 'm', recorded: true }),
      canSearch: false,
    },
    addLine: (l: TurnLine) => { c.added.push(l) },
    sayInChat: (t: string) => { c.said.push(t) },
    setChatInput: (t: string) => { c.calls.push(`input ${t}`) },
    chatRun: async (_l: string, work: (s: TurnStep) => Promise<void>) => { await work(step()) },
    flushDraft: async () => undefined,
    checkFromChat: () => { c.calls.push('checkFromChat') },
    verifyFromChat: () => { c.calls.push('verifyFromChat') },
    refreshList: async () => undefined,
    select: async (id: string) => { c.calls.push(`select ${id}`) },
    reload: async () => { c.calls.push('reload') },
    setBundle: () => { c.calls.push('setBundle') },
    showCurrent: () => { c.calls.push('showCurrent') },
    streamInto: () => ({ push: () => undefined, end: () => undefined }),
    typeInto: () => ({ push: () => undefined, end: () => undefined }),
    describeChange: (x: string) => `(${x})`,
    summarizeChange: () => 'both',
    failureText: (w: string, e: unknown) => `${w}: ${String(e)}`,
    ...over,
  }
  return { c, ports: ports as unknown as ChatTurnPorts<typeof c.bundle, { status: string; name?: string; savedAs?: string }, { status: string; savedAs?: string; applied?: unknown[]; change?: string }, { status: string; savedAs?: string; applied?: unknown[]; change?: string }, string, string> }
}
const state = (o: Record<string, unknown> = {}) => ({ draft: 'Some text', chatInput: '', chat: [], mode: 'answer' as const, view: 'text' as const, activeId: 'a1', ...o })
const names = { nameOpen: '<', nameClose: '>' }

describe('sendChatTurn', () => {
  it('ignores an empty message and clears the box after a typed one', async () => {
    const t = turn()
    await sendChatTurn(t.ports, state(), { ...names })
    expect(t.c.added).toEqual([])
    await sendChatTurn(t.ports, state({ chatInput: ' hi ' }), { ...names })
    expect(t.c.calls[0]).toBe('input ')
    expect(t.c.added.map((l) => l.text)).toEqual(['hi', 'hello'])
    expect(t.c.added[1]).toMatchObject({ from: 'aielia', model: 'm', session: true })
  })
  it('answers in the chat mode without reading the message', async () => {
    const intent = vi.fn()
    const t = turn({ services: { ...turn().ports.services, intent } })
    await sendChatTurn(t.ports, state(), { override: 'why?', ...names })
    expect(intent).not.toHaveBeenCalled()
    expect(t.c.calls).toContain('setBundle')
  })
  it('edits: records, edits, reloads and carries an undo', async () => {
    const t = turn()
    await sendChatTurn(t.ports, state({ mode: 'edit' }), { override: 'shorten', ...names })
    expect(t.c.calls).toEqual(['updateText a1', 'edit', 'reload', 'showCurrent'])
    const reply = t.c.added.at(-1)!
    expect(reply.text).toContain('Undo from History')
    expect(reply.undo).toEqual({ articleId: 'a1', label: 'v2', after: textFingerprint('Text') })
  })
  it('writes a first draft when no article is open, making one first', async () => {
    const t = turn()
    await sendChatTurn(t.ports, state({ mode: 'edit', activeId: undefined, draft: '' }), { override: 'write about tea', ...names })
    expect(t.c.calls).toEqual(['create', 'select new', 'draft', 'reload', 'showCurrent'])
    expect(t.c.added.at(-1)?.text).toContain('Wrote the first draft')
    expect(t.c.added.at(-1)?.undo?.label).toBe('v1')
  })
  it('suggests and counts what was added', async () => {
    const t = turn()
    await sendChatTurn(t.ports, state({ mode: 'suggest' }), { override: 'ideas', ...names })
    expect(t.c.calls).toContain('suggest')
    expect(t.c.added.at(-1)?.text.length).toBeGreaterThan(0)
  })
  it('in Auto, a check or a verify request runs that action and a failed reading counts as no turn', async () => {
    const check = turn({ services: { ...turn().ports.services, intent: async () => ({ intent: 'check', links: [], scope: 'text' }) } })
    await sendChatTurn(check.ports, state({ mode: 'auto' }), { override: 'check it', ...names })
    await Promise.resolve(); await Promise.resolve()
    expect(check.c.calls).toContain('checkFromChat')
    const verify = turn({ services: { ...turn().ports.services, intent: async () => ({ intent: 'verify', links: [], scope: 'text' }) } })
    await sendChatTurn(verify.ports, state({ mode: 'auto' }), { override: 'find sources', ...names })
    expect(verify.c.said[0]).toContain('Web search is not set up')
    const none = turn({ chatRun: async () => undefined })
    await sendChatTurn(none.ports, state({ mode: 'auto' }), { override: 'x', ...names })
    expect(none.c.calls).toEqual([])
  })
  it('hands pages the message points to into the instruction and tells which could not be read', async () => {
    const seen: string[] = []
    const t = turn({
      services: { ...turn().ports.services, intent: async () => ({ intent: 'edit', links: ['http://x'], scope: 'text' }), readReferences: async () => ({ block: '\nPAGE', failed: [{ url: 'http://y', reason: 'down' }] }) },
    })
    t.ports.service.editFromChat = async (_i, ask) => { seen.push(ask); return { status: 'applied', savedAs: 'v' } }
    await sendChatTurn(t.ports, state({ mode: 'auto' }), { override: 'use x', ...names })
    expect(seen[0]).toBe('use x\nPAGE')
    expect(t.c.added.at(-1)?.text).toContain('http://y (down)')
  })
  it('says a model failure in the chat and lets a stop pass', async () => {
    const t = turn()
    t.ports.services.chat = async () => { throw new Error('offline') }
    await sendChatTurn(t.ports, state(), { override: 'hi', ...names })
    expect(t.c.added.at(-1)?.text).toBe('The model call failed: Error: offline')
    const stop = turn()
    stop.ports.services.chat = async () => ({ reply: '', model: 'm', stopped: true })
    await expect(sendChatTurn(stop.ports, state(), { override: 'hi', ...names })).rejects.toMatchObject({ name: 'TurnAbortedError' })
  })
})

describe('sendChatTurn and Stop', () => {
  // A job whose Stop is pressed while its work runs: the signal of that job is aborted, the next job has a new one.
  const stoppedDuring = (label: string) => async (l: string, work: (s: TurnStep) => Promise<void>) => {
    const ac = new AbortController()
    const s = Object.assign(vi.fn(), { quiet: vi.fn(), signal: ac.signal }) as unknown as TurnStep
    const running = work(s)
    if (l === label) ac.abort()
    await running
  }
  for (const label of ['Reading your message', 'Reading the pages you pointed to']) {
    it(`does nothing more once stopped during "${label}"`, async () => {
      const chat = vi.fn()
      const record = vi.fn()
      const t = turn({ chatRun: stoppedDuring(label), services: { ...turn().ports.services, chat, record, intent: async () => ({ intent: 'edit', links: ['http://x'], scope: 'text' }) } })
      await sendChatTurn(t.ports, state({ mode: 'auto' }), { override: 'use x', ...names })
      expect(chat).not.toHaveBeenCalled()
      expect(record).not.toHaveBeenCalled()
      expect(t.c.calls).toEqual([])
      expect(t.c.added.map((x) => x.from)).toEqual(['you', 'aielia'])
      expect(t.c.added[1].text).toBe(STOPPED_BEFORE_CHANGE)
    })
  }
})

describe('resendLastTurn', () => {
  const lines = [{ id: 1, from: 'you', text: 'one' }, { id: 2, from: 'aielia', text: 'done', undo: { articleId: 'a', label: 'v2', after: textFingerprint('now') }, session: true }]
  const base = (over: Record<string, unknown> = {}) => {
    const calls: string[] = []
    const p = {
      chat: lines, busy: false, activeId: 'a',
      service: { get: async () => ({ markdown: 'now' }), history: async () => [{ label: 'v2', index: 4 }], restore: async (_i: string, n: number) => { calls.push(`restore ${n}`); return { markdown: 'before' } } },
      confirm: async () => { calls.push('confirm'); return true },
      reload: async () => { calls.push('reload') }, refreshList: async () => undefined, bumpVersions: () => { calls.push('bump') },
      undoLastTurn: async () => { calls.push('undoTurn') }, setChat: (k: unknown[]) => { calls.push(`set ${k.length}`) },
      send: async (t: string, _k: unknown, r: string | undefined) => { calls.push(`send ${t} ${r}`) },
      ...over,
    }
    return { p, calls }
  }
  it('puts the version back when untouched, forgets the exchange and sends again', async () => {
    const { p, calls } = base()
    await resendLastTurn(p)
    expect(calls).toEqual(['restore 4', 'reload', 'bump', 'undoTurn', 'set 0', 'send one before'])
  })
  it('asks first when the article changed since, and sends without restoring on Cancel', async () => {
    const { p, calls } = base({ service: { get: async () => ({ markdown: 'edited' }), history: async () => [], restore: async () => ({ markdown: '' }) }, confirm: async () => false })
    await resendLastTurn(p)
    expect(calls).toEqual(['undoTurn', 'set 0', 'send one undefined'])
  })
  it('does nothing while busy or with no own message', async () => {
    const a = base({ busy: true }); await resendLastTurn(a.p); expect(a.calls).toEqual([])
    const b = base({ chat: [] }); await resendLastTurn(b.p); expect(b.calls).toEqual([])
  })
})

describe('repository flows', () => {
  const mk = (over: Record<string, unknown> = {}) => {
    const log: string[] = []
    const reader = { files: async () => [] }
    const p = {
      trace: (f: string, t: string) => log.push(`${f}: ${t}`), sayInChat: (t: string) => log.push(`say ${t}`), activeId: 'a', attachedRepoCount: () => 0,
      parseAddress: (t: string) => (t.includes('github.com/') ? { t } : undefined), openRepo: async () => reader, pickFolder: async () => reader,
      attach: () => log.push('attach'), repoChanged: () => log.push('tick'), showListing: (_b: string, l: string) => log.push(`show ${l}`), hideListing: () => log.push('hide'), clearNotice: () => log.push('clear'), verify: () => log.push('verify'),
      ...over,
    }
    return { p, log }
  }
  it('lists a typed address, attaches it and verifies', async () => {
    const { p, log } = mk()
    verifyInRepoFlow(p, ' github.com/o/r ')
    await vi.waitFor(() => expect(log).toContain('verify'))
    expect(log).toEqual(['you: Verify the claims against github.com/o/r', 'show Listing github.com/o/r', 'clear', 'attach', 'tick', 'hide', 'verify'])
  })
  it('tells a bad address, a missing article and nothing to use', () => {
    const a = mk(); verifyInRepoFlow(a.p, 'nope'); expect(a.log[1]).toContain('is not a GitHub address')
    const b = mk({ activeId: undefined }); verifyInRepoFlow(b.p, 'x'); expect(b.log[1]).toContain('Open or create an article first')
    const c = mk(); verifyInRepoFlow(c.p, ''); expect(c.log[1]).toContain('Type a GitHub address')
  })
  it('does not verify when listing failed', async () => {
    const { p, log } = mk({ openRepo: async () => { throw new Error('private') } })
    verifyInRepoFlow(p, 'github.com/o/r')
    await vi.waitFor(() => expect(log).toContain('hide'))
    expect(log.some((l) => l.includes('could not list'))).toBe(true)
    expect(log).not.toContain('verify')
  })
  it('picks a folder, or says none was chosen', async () => {
    const a = mk(); pickRepoFolderFlow(a.p); await vi.waitFor(() => expect(a.log).toContain('verify'))
    const b = mk({ pickFolder: async () => undefined }); pickRepoFolderFlow(b.p); await vi.waitFor(() => expect(b.log.some((l) => l.includes('No folder was chosen'))).toBe(true))
    expect(b.log).not.toContain('verify')
  })
})

describe('dropFilesFlow', () => {
  const file = (name: string) => ({ name })
  const mk = (over: Record<string, unknown> = {}) => {
    const log: string[] = []
    const p = {
      activeId: 'a', parkDrop: (f: unknown[], say: boolean) => log.push(`park ${f.length} ${say}`), createArticle: (n: string) => log.push(`create ${n}`),
      change: (label: string, work: (id: string, s: (t: string, n?: number) => void) => Promise<void>) => { log.push(`change ${label}`); void work('a', () => undefined) },
      kindForFile: (f: { name: string }) => (f.name.endsWith('.bin') ? undefined : f.name.endsWith('.ts') ? 'code' : 'upload'),
      readText: async (f: { name: string }) => (f.name === 'empty.md' ? ' ' : f.name === 'bad.md' ? Promise.reject(new Error('nope')) : `text of ${f.name}`),
      offerFileVersion: async (_i: string, n: string) => ({ status: n === 'again.md' ? 'offered' : 'no_match', impacts: [] }),
      addSourceAndPlace: async (s: { address: string }) => { log.push(`add ${s.address}`) }, addLine: (l: TurnLine) => log.push(`line ${l.text} ${l.model}`), setNotice: (t: string) => log.push(`notice ${t}`), chatModel: 'M',
      ...over,
    }
    return { p, log }
  }
  it('with no article, parks the files and makes one named after the first', () => {
    const { p, log } = mk({ activeId: undefined })
    dropFilesFlow(p, [file('notes.md')], false, true)
    expect(log).toEqual(['park 1 true', 'create notes'])
    const none = mk({ activeId: undefined }); dropFilesFlow(none.p, [], false); expect(none.log).toEqual([])
  })
  it('adds each file, telling every skipped one, in a notice or in the chat', async () => {
    const a = mk()
    dropFilesFlow(a.p, [file('a.md'), file('x.bin'), file('empty.md'), file('bad.md'), file('again.md'), file('c.ts')], true)
    await vi.waitFor(() => expect(a.log.some((l) => l.startsWith('notice'))).toBe(true))
    expect(a.log.filter((l) => l.startsWith('add '))).toEqual(['add a.md', 'add c.ts'])
    expect(a.log.at(-1)).toContain('c.ts: added as code.')
    const b = mk()
    dropFilesFlow(b.p, [file('a.md')], false, true)
    await vi.waitFor(() => expect(b.log.some((l) => l.startsWith('line'))).toBe(true))
    expect(b.log.at(-1)).toMatch(/ M$/)
  })
})

describe('import work', () => {
  const mk = () => {
    const log: string[] = []
    const ok = (id: string) => async () => ({ ok: true as const, id })
    const p = {
      service: { importTextFile: ok('t'), importArticle: async (f: Record<string, string>) => { log.push(`article ${Object.keys(f)}`); return { ok: true as const, id: 'j' } }, importPage: async () => ({ ok: false as const, reason: 'blocked' }) },
      refreshList: async () => { log.push('list') }, select: async (id: string) => { log.push(`select ${id}`) }, setNotice: (t: string) => log.push(`notice ${t}`),
      prepareFromText: async (id: string, _s: unknown, at: number) => `prepared ${id} ${at}`,
    }
    return { p, log }
  }
  const f = (name: string, body: string) => ({ name, text: async () => body })
  it('opens an exported article as it was and a text file as a prepared copy', async () => {
    const a = mk(); await importArticleWork(a.p, f('x.JSON', '{"a":"1","article.md":"x"}'), () => undefined)
    expect(a.log).toEqual(['article a,article.md', 'list', 'select j'])
    const b = mk(); await importArticleWork(b.p, f('x.md', '# hi'), () => undefined)
    expect(b.log).toEqual(['list', 'select t', 'notice This is a copy of the file. Editing it does not change the original. prepared t 2'])
  })
  it('refuses a file that is not an exported article and a page that cannot be read', async () => {
    await expect(importArticleWork(mk().p, f('x.json', 'not json'), () => undefined)).rejects.toThrow('That file is not an exported article.')
    await expect(importArticleWork(mk().p, f('x.json', '{"a":"1"}'), () => undefined)).rejects.toThrow('That file is not an exported article.')
    await expect(openPageWork(mk().p, 'http://x', () => undefined)).rejects.toThrow('blocked')
  })
})

describe('a check asked for in the chat when the text cannot be saved', () => {
  it('says why it did not start instead of doing nothing', async () => {
    const t = turn({ flushDraft: async () => { throw new Error('no room') }, failureText: (what: string, e: unknown) => `${what}: ${(e as Error).message}`, services: { ...turn().ports.services, intent: async () => ({ intent: 'check', links: [], scope: 'text' }) } })
    await sendChatTurn(t.ports, state({ mode: 'auto' }), { override: 'check it', ...names })
    await new Promise((r) => setTimeout(r, 0))
    expect(t.c.added.at(-1)).toEqual({ from: 'aielia', text: 'The check did not start: no room' })
  })
})
