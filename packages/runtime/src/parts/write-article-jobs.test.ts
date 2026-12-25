import { checkFromChatFlow, exportArticleFlow, keepExportedVersion, prepareFromChatFlow, prepareFromText, publishFlow, verifyFromChatFlow, type ArticleJobStep } from './write-article-jobs'

const step = (): ArticleJobStep => Object.assign(vi.fn(), { quiet: vi.fn(), note: vi.fn(), stopped: () => false })

/** The screen's side: lines said, a job runner that runs the work at once. */
function screen(activeId: string | undefined = 'a1') {
  const said: string[] = []
  const lines: { from: string; text: string; model?: string }[] = []
  const bundles: unknown[] = []
  const s = step()
  const ran: { label: string; kind: string }[] = []
  return {
    said, lines, bundles, s, ran,
    base: {
      activeId,
      chatModel: () => 'chat-model',
      trace: (from: 'you' | 'aielia', text: string) => { lines.push({ from, text }) },
      sayInChat: (t: string) => { said.push(t) },
      addLine: (l: { from: 'aielia'; text: string; model: string }) => { lines.push(l) },
      chatRun: async (label: string, work: (st: ArticleJobStep) => Promise<void>, kind: string) => { ran.push({ label, kind }); await work(s).catch((e) => { lines.push({ from: 'thrown', text: String(e) }) }) },
      setBundle: (b: unknown) => { bundles.push(b) },
      failureText: (what: string, e: unknown) => `${what}: ${e instanceof Error ? e.message : e}`,
      isStopped: (e: unknown) => e instanceof Error && e.name === 'TurnAbortedError',
      modelLabel: (m: string) => m.toUpperCase(),
    },
  }
}
const flush = () => new Promise((r) => setTimeout(r, 0))

describe('verifyFromChatFlow', () => {
  const service = (r: Record<string, unknown>) => ({
    verifyClaims: vi.fn(async (_id: string, o: { onStep: (s: string) => void; onProgress: (d: number, t: number) => void; onEntry: (e: string) => void }) => { o.onStep('s'); o.onProgress(1, 2); o.onEntry('e'); return r as never }),
    get: vi.fn(async () => ({ meta: 'M' })),
  })

  it('says the writer\'s line, runs with the chat model, reports the result and refreshes the article', async () => {
    const sc = screen()
    const svc = service({ entries: [1], leftOver: 0 })
    verifyFromChatFlow({ ...sc.base, flushDraft: async () => {}, service: svc as never, stepText: (s) => `step ${s}`, entryLine: (e) => ({ text: `entry ${e}`, tone: 'good' }), reportText: (r, m) => `report ${r.entries.length} ${m}` })
    await flush()
    expect(sc.lines[0]).toEqual({ from: 'you', text: 'Search the web for sources and verify the claims' })
    expect(sc.ran).toEqual([{ label: 'Verifying with CHAT-MODEL', kind: 'verify' }])
    expect(sc.s.quiet).toHaveBeenCalledWith('step s (lookup 1)', 2, undefined)
    expect(sc.s.quiet).toHaveBeenCalledWith('step s (lookup 1)', 2, [1, 2])
    expect(sc.s.note).toHaveBeenCalledWith({ text: 'entry e', tone: 'good' })
    expect(sc.bundles).toEqual([{ meta: 'M' }])
    expect(sc.lines.at(-1)).toEqual({ from: 'aielia', text: 'report 1 M', model: 'chat-model' })
  })

  it('puts the stopped-early note first and drops what was left over; no line of the writer\'s for null', async () => {
    const sc = screen()
    verifyFromChatFlow({ ...sc.base, flushDraft: async () => {}, service: service({ stopped: true, entries: [1, 2], leftOver: 3 }) as never, stepText: String, entryLine: () => ({ text: '', tone: 'good' }), reportText: (r) => `left ${r.leftOver}` }, true, null)
    await flush()
    expect(sc.lines.some((l) => l.from === 'you')).toBe(false)
    expect(sc.lines.at(-1)?.text).toMatch(/^Stopped early: 2 claims were checked and 3 are left for another run\.\nleft 0$/)
  })

  it('says to open an article first, and turns a failure into a line unless it was a stop', async () => {
    const none = screen('')
    verifyFromChatFlow({ ...none.base, flushDraft: async () => {}, service: service({}) as never, stepText: String, entryLine: () => ({ text: '', tone: 'good' }), reportText: () => '' }, false, 'go')
    expect(none.said).toEqual(['Open or create an article first.'])
    expect(none.ran).toEqual([])
    const failing = screen()
    verifyFromChatFlow({ ...failing.base, flushDraft: async () => { throw new Error('boom') }, service: service({}) as never, stepText: String, entryLine: () => ({ text: '', tone: 'good' }), reportText: () => '' })
    await flush()
    expect(failing.lines.at(-1)).toEqual({ from: 'aielia', text: 'The check could not finish: boom' })
    const stopped = screen()
    const abort = Object.assign(new Error('stop'), { name: 'TurnAbortedError' })
    verifyFromChatFlow({ ...stopped.base, flushDraft: async () => { throw abort }, service: service({}) as never, stepText: String, entryLine: () => ({ text: '', tone: 'good' }), reportText: () => '' })
    await flush()
    expect(stopped.lines.at(-1)).toEqual({ from: 'thrown', text: 'TurnAbortedError: stop' })
  })
})

describe('checkFromChatFlow', () => {
  it('saves the text, analyzes when nothing changed, and says the result', async () => {
    const sc = screen()
    const service = { updateText: vi.fn(async () => ({ changedSectionIds: [] as string[] })), analyze: vi.fn(async () => ({ changedSectionIds: [], extraction: { status: 'done' }, resolution: { flagged: [1] } })), get: vi.fn(async () => ({ id: 'b' })) }
    checkFromChatFlow({ ...sc.base, takeDraft: () => 'text', service, factualStatuses: () => ['supported', 'none'] })
    await flush()
    expect(service.updateText).toHaveBeenCalledWith('a1', 'text', { model: 'chat-model' })
    expect(service.analyze).toHaveBeenCalledWith('a1', 'chat-model')
    expect(sc.ran[0]).toEqual({ label: 'Checking with CHAT-MODEL', kind: 'check' })
    expect(sc.lines[0].text).toBe('Find the factual claims and check them against their sources')
    expect(sc.lines.at(-1)?.text).toMatch(/^I found 2 factual claims: 1 supported, 1 without a checked source, 0 to look at\. 1 other section may need a look/)
  })

  it('does not announce when told not to, and skips analyze when the save already changed sections', async () => {
    const sc = screen()
    const service = { updateText: vi.fn(async () => ({ changedSectionIds: ['s'], extraction: { status: 'not_extracted' } })), analyze: vi.fn(), get: vi.fn(async () => ({})) }
    checkFromChatFlow({ ...sc.base, takeDraft: () => '', service: service as never, factualStatuses: () => [] }, false)
    await flush()
    expect(service.analyze).not.toHaveBeenCalled()
    expect(sc.lines.some((l) => l.from === 'you')).toBe(false)
    expect(sc.lines.at(-1)?.text).toBe('The check could not run, so nothing was marked as checked.')
  })
})

describe('prepareFromText and prepareFromChatFlow', () => {
  const make = () => {
    const calls: string[] = []
    const service = {
      get: vi.fn(async () => ({ meta: { brief: { tone: ' ' }, links: [{ kind: 'rests_on' }, { kind: 'other' }] } })),
      deriveStyleFromText: vi.fn(async () => { calls.push('style'); return { filled: ['tone'] } }),
      findDependencies: vi.fn(async () => { calls.push('links'); return { status: 'ok', added: [1, 2] } }),
    }
    return { service, calls }
  }

  it('moves the step on, in order, and sums up what was found', async () => {
    const { service, calls } = make()
    const set: unknown[] = []
    const stages: unknown[] = []
    const text = await prepareFromText({ service, setBundle: (b) => set.push(b) }, 'a1', 'm', (t, n) => stages.push([t, n]), 3)
    expect(calls).toEqual(['style', 'links'])
    expect(stages).toEqual([['', 3], ['', 4]])
    expect(set).toHaveLength(1)
    expect(text).toContain('drafted the style sheet (tone)')
    expect(text).toContain('found 2 possible links between sections to confirm')
  })

  it('from the chat: runs on the chat model, says the sentence, and reports a failure', async () => {
    const sc = screen()
    const { service } = make()
    prepareFromChatFlow({ ...sc.base, service, flushDraft: async () => {} })
    await flush()
    expect(sc.ran[0]).toEqual({ label: 'Filling in the style and links', kind: 'prepare' })
    expect(sc.lines[0]).toEqual({ from: 'you', text: 'Fill in the style and links from the article' })
    expect(sc.lines.at(-1)).toMatchObject({ from: 'aielia', model: 'chat-model' })
    const bad = screen()
    prepareFromChatFlow({ ...bad.base, service: { ...service, get: async () => { throw new Error('down') } } as never, flushDraft: async () => {} })
    await flush()
    expect(bad.lines.at(-1)).toEqual({ from: 'aielia', text: 'I could not do that: down' })
  })
})

describe('publishFlow', () => {
  const ports = (over: Record<string, unknown> = {}) => {
    const notices: string[] = []
    const service = {
      recheckSources: vi.fn(async () => ({ changed: [1], unreachable: [] })),
      recheckFolder: vi.fn(async () => ({ changed: [], missing: [] })),
      publish: vi.fn(async (_id: string, label: string | undefined) => ({ label })),
    }
    const p = {
      activeId: 'a1', sayInChat: vi.fn(), askLabel: async () => ' v1 ', flushDraft: async () => {}, recheckBeforePublish: () => true, folder: () => ({}), service,
      autoModel: () => 'auto', setBundle: vi.fn(), openItems: () => 2, setNotice: (t: string) => notices.push(t),
      run: async (_l: string, work: (s: (t: string, n?: number) => void) => Promise<void>) => { await work(() => {}) },
      ...over,
    }
    return { p: p as never, service, notices, raw: p }
  }

  it('rechecks, publishes with a trimmed label and says what was open', async () => {
    const { p, service, notices, raw } = ports()
    await publishFlow(p)
    expect(service.recheckSources).toHaveBeenCalledWith('a1', 'auto')
    expect(service.recheckFolder).toHaveBeenCalled()
    expect(service.publish).toHaveBeenCalledWith('a1', 'v1')
    expect((raw as { setBundle: ReturnType<typeof vi.fn> }).setBundle).toHaveBeenCalledWith({ label: 'v1' })
    expect(notices[0]).toMatch(/^Published as a frozen snapshot\. 2 items were still open; they are recorded with it\. 1 web source has changed since you read it: see Sources\./)
  })

  it('publishes nothing when the label question is closed', async () => {
    const closed = ports({ askLabel: async () => undefined })
    await publishFlow(closed.p)
    expect(closed.service.publish).not.toHaveBeenCalled()
    expect(closed.notices).toEqual([])
  })

  it('does not read again when the writer switched that off, and needs an open article', async () => {
    const off = ports({ recheckBeforePublish: () => false, askLabel: async () => '' })
    await publishFlow(off.p)
    expect(off.service.recheckSources).not.toHaveBeenCalled()
    expect(off.service.publish).toHaveBeenCalledWith('a1', undefined)
    const none = ports({ activeId: undefined })
    await publishFlow(none.p)
    expect(none.raw.sayInChat).toHaveBeenCalledWith('Open or create an article first.')
    expect(none.service.publish).not.toHaveBeenCalled()
  })
})

describe('exportArticleFlow', () => {
  const make = (over: Record<string, unknown> = {}) => {
    const said: string[] = []
    const downloads: string[][] = []
    const p = { activeId: 'a1', sayInChat: (t: string) => said.push(t), run: async (_l: string, w: () => Promise<void>) => { await w() }, service: { exportArticle: async () => ({ a: 1 }), get: async () => ({ markdown: '# Hi' }) }, meta: () => ({ name: 'Post' }), download: (n: string, t: string) => downloads.push([n, t]), ...over }
    return { p: p as never, said, downloads }
  }

  it('offers a download where the host has no save', async () => {
    const { p, said, downloads } = make()
    await exportArticleFlow(p)
    expect(downloads).toEqual([['Post.aielia-article.json', JSON.stringify({ a: 1 }, null, 2)]])
    expect(said).toEqual(['The article was exported as Post.aielia-article.json. Your browser has put it in your downloads.'])
  })

  it('uses the host\'s save when it has one', async () => {
    const saved: string[] = []
    const { p, said, downloads } = make({ saveFile: async (n: string) => { saved.push(n) } })
    await exportArticleFlow(p)
    expect(saved).toEqual(['Post.aielia-article.json'])
    expect(downloads).toEqual([])
    expect(said).toEqual(['The article was saved as Post.aielia-article.json.'])
  })

  it('gives the text in the asked format, after storing what is being typed', async () => {
    const order: string[] = []
    const got: [string, string | Uint8Array, string][] = []
    const { p, said } = make({ format: 'html', flushDraft: async () => { order.push('flush') }, service: { exportArticle: async () => ({}), get: async () => { order.push('get'); return { markdown: '# Hi' } } }, download: (n: string, d: string | Uint8Array, m: string) => got.push([n, d, m]) })
    await exportArticleFlow(p)
    expect(order).toEqual(['flush', 'get'])
    expect(got[0][0]).toBe('Post.html')
    expect(got[0][1]).toContain('<h1>Hi</h1>')
    expect(got[0][2]).toContain('text/html')
    expect(said[0]).toContain('Post.html')
  })
})

describe('what an export leaves behind (WR-04)', () => {
  const ports = (snapshots: { kind: string; markdown: string }[], on = true) => {
    const bundle = { markdown: '# Hi', snapshots }
    const service = {
      get: vi.fn(async () => bundle),
      recheckSources: vi.fn(async () => ({ changed: [], unreachable: [1] })),
      recheckFolder: vi.fn(async () => ({ changed: [], missing: [] })),
      publish: vi.fn(async () => ({ ...bundle, snapshots: [...snapshots, { kind: 'published', markdown: '# Hi' }] })),
    }
    return { service, p: { service, recheck: () => on, autoModel: () => 'auto', folder: () => undefined, setBundle: vi.fn(), openItems: () => 1 } as never }
  }

  it('reads the sources again and keeps the text once', async () => {
    const first = ports([])
    expect(await keepExportedVersion(first.p, 'a1')).toBe('A frozen copy of this version is in History. 1 item was still open; it is recorded with it. 1 could not be reached: see Sources.')
    expect(first.service.publish).toHaveBeenCalledWith('a1', 'Exported')
    const again = ports([{ kind: 'published', markdown: '# Hi' }], false)
    expect(await keepExportedVersion(again.p, 'a1')).toBe('')
    expect(again.service.publish).not.toHaveBeenCalled()
    expect(again.service.recheckSources).not.toHaveBeenCalled()
  })

  it('runs after a text export only, and not when saving was cancelled', async () => {
    const after = vi.fn(async () => {})
    const base = { activeId: 'a1', sayInChat: () => {}, run: async (_l: string, w: () => Promise<void>) => { await w() }, service: { exportArticle: async () => ({}), get: async () => ({ markdown: '# Hi' }) }, meta: () => ({ name: 'Post' }), download: () => {}, after }
    await exportArticleFlow({ ...base, format: 'backup' })
    await exportArticleFlow({ ...base, format: 'markdown', saveFile: async () => false })
    expect(after).not.toHaveBeenCalled()
    await exportArticleFlow({ ...base, format: 'markdown' })
    expect(after).toHaveBeenCalledTimes(1)
  })
})
