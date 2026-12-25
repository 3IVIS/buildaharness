import { addNoteFlow, addSourceAndPlaceFlow, placeSourceFlow, createArticleFlow, createArticleNamed, deriveStyleFlow, doubleClickSelectionStep, growSelectionStep, openVersionFlow, pickFolderFlow, removeRepoFlow, renameArticleFlow, shrinkSelectionStep, useFolderFileFlow, type ExpandSelection } from './write-article-actions'

type Range = { start: number; end: number }
const flush = () => new Promise((r) => setTimeout(r, 0))
const runner = (log: string[] = []) => async (label: string, work: (step: never) => Promise<void>, doneNote?: string) => { log.push(`run:${label}${doneNote ? `|${doneNote}` : ''}`); await work(((): void => {}) as never) }
const changer = (log: string[] = []) => (label: string, work: (id: string) => Promise<void>) => { log.push(`change:${label}`); void work('a1') }

describe('create and rename', () => {
  const ports = (log: string[]) => ({ run: runner(log), service: { create: async (t: string, md: string) => { log.push(`create:${t}:${JSON.stringify(md)}`); return 'new' } }, refreshList: async () => { log.push('list') }, select: async (id: string) => { log.push(`select:${id}`) } })

  it('makes an article with a heading of its own name, refreshes the list and opens it', async () => {
    const log: string[] = []
    await createArticleNamed(ports(log), 'Post')
    expect(log).toEqual(['run:Creating', 'create:Post:"# Post\\n\\n"', 'list', 'select:new'])
  })

  it('asks for a name, trims it, and does nothing for an empty answer', async () => {
    const log: string[] = []
    await createArticleFlow({ ...ports(log), askName: async () => '  Hi ' })
    expect(log).toContain('create:Hi:"# Hi\\n\\n"')
    const none: string[] = []
    await createArticleFlow({ ...ports(none), askName: async () => '   ' })
    await createArticleFlow({ ...ports(none), askName: async () => null })
    expect(none).toEqual([])
  })

  it('renames with the current name offered, and needs an open article', async () => {
    const log: string[] = []
    const said: string[] = []
    const base = { sayInChat: (t: string) => said.push(t), currentName: (id: string) => `name of ${id}`, run: runner(log), service: { rename: async (id: string, n: string) => { log.push(`rename:${id}:${n}`) } }, refreshList: async () => { log.push('list') }, reload: async (id: string) => { log.push(`reload:${id}`) } }
    const asked: string[] = []
    await renameArticleFlow({ ...base, activeId: 'a1', askName: async (initial) => { asked.push(initial); return ' New ' } })
    expect(asked).toEqual(['name of a1'])
    expect(log).toEqual(['run:Renaming| The article has its new name.', 'rename:a1:New', 'reload:a1', 'list'])
    await renameArticleFlow({ ...base, activeId: undefined, askName: async () => 'x' })
    expect(said).toEqual(['Open or create an article first.'])
  })
})

describe('folders and repositories', () => {
  it('chooses a folder, reads its files and says how many', async () => {
    const said: string[] = []
    const set: unknown[] = []
    const reader = { name: 'docs', files: async () => ['a.md', 'b.md'] }
    pickFolderFlow({ run: runner(), pickFolder: async () => reader, sayInChat: (t) => said.push(t), setFolder: (f) => set.push(f) })
    await flush()
    expect(set).toEqual([{ reader, files: ['a.md', 'b.md'] }])
    expect(said).toEqual(['Read 2 files from docs. Pick one in the Sources box to add it as a source.'])
    const none: string[] = []
    pickFolderFlow({ run: runner(), pickFolder: async () => undefined, sayInChat: (t) => none.push(t), setFolder: () => {} })
    await flush()
    expect(none).toEqual(['No folder was chosen.'])
  })

  it('adds a folder file with the automatic-checks model and places it when added', async () => {
    const log: string[] = []
    const base = {
      folder: { reader: 'R', files: [] as string[] }, change: changer(log), autoModel: () => 'auto', setNotice: (t: string) => log.push(`notice:${t}`),
      placeSource: async (id: string, say: boolean) => { log.push(`place:${id}:${say}`) },
      service: { addFolderFile: async (_id: string, r: string, path: string, m: string) => { log.push(`add:${r}:${path}:${m}`); return { status: 'added', impacts: [], sourceId: 's1' } } },
    }
    useFolderFileFlow(base, 'a.md')
    await flush()
    expect(log).toEqual(['change:Adding the file', 'add:R:a.md:auto', 'place:s1:true'])
    const quiet: string[] = []
    useFolderFileFlow({ ...base, folder: undefined, change: changer(quiet) }, 'a.md')
    expect(quiet).toEqual([])
  })

  it('detaches a repository and says so', () => {
    const log: string[] = []
    const base = { sayInChat: (t: string) => log.push(t), service: { detachRepo: (id: string, n: string) => { log.push(`detach:${id}:${n}`) } }, repoChanged: () => { log.push('changed') } }
    removeRepoFlow({ ...base, activeId: 'a1' }, 'owner/repo')
    expect(log).toEqual(['detach:a1:owner/repo', 'changed', 'owner/repo is no longer used for checking claims.'])
    const none: string[] = []
    removeRepoFlow({ ...base, sayInChat: (t) => none.push(t), activeId: undefined }, 'x')
    expect(none).toEqual(['Open or create an article first.'])
  })
})

describe('addNoteFlow', () => {
  const make = (selection: Range | null, comment: { ok: true } | { ok: false; reason: string } = { ok: true }) => {
    const log: string[] = []
    return {
      log,
      p: {
        selection, sayInChat: (t: string) => log.push(`say:${t}`), change: changer(log), setNotice: (t: string) => log.push(`notice:${t}`), looksLikeLink: (t: string) => t.startsWith('http'),
        service: { addComment: async (id: string, s: Range, t: string) => { log.push(`comment:${id}:${s.start}:${t}`); return comment } },
        addSourceAndPlace: async (input: unknown, say: boolean) => { log.push(`source:${JSON.stringify(input)}:${say}`) },
      },
    }
  }

  it('needs a selection', () => {
    const { p, log } = make(null)
    addNoteFlow(p, 'comment', 'x')
    expect(log).toEqual(['say:Select some text in the article first, then add it.'])
  })

  it('adds a comment, and shows the reason when it is refused', async () => {
    const ok = make({ start: 1, end: 2 })
    addNoteFlow(ok.p, 'comment', 'nice')
    await flush()
    expect(ok.log).toEqual(['change:Adding the comment', 'comment:a1:1:nice'])
    const no = make({ start: 1, end: 2 }, { ok: false, reason: 'too short' })
    addNoteFlow(no.p, 'comment', 'x')
    await flush()
    expect(no.log.at(-1)).toBe('notice:too short')
  })

  it('adds a link as a web source and anything else as the passage', async () => {
    const a = make({ start: 0, end: 1 })
    addNoteFlow(a.p, 'source', 'https://x.test')
    await flush()
    expect(a.log).toEqual(['change:Adding the source', 'source:{"kind":"web","address":"https://x.test"}:true'])
    const b = make({ start: 0, end: 1 })
    addNoteFlow(b.p, 'source', 'quoted text')
    await flush()
    expect(b.log.at(-1)).toBe('source:{"kind":"upload","passage":"quoted text"}:true')
  })
})

describe('openVersionFlow and deriveStyleFlow', () => {
  it('views a version, or flushes first and compares, then shows history and says which', async () => {
    const log: string[] = []
    const p = {
      activeId: 'a1', sayInChat: (t: string) => log.push(`say:${t}`), run: runner(log), flushDraft: async () => { log.push('flush') },
      service: { getVersion: async () => ({ markdown: 'old' }), compareWithCurrent: async () => 'DIFF' },
      show: (v: unknown) => log.push(`show:${JSON.stringify(v)}`), showHistory: () => log.push('history'), bringTextForward: () => log.push('text'),
    }
    openVersionFlow(p, 2, 'view')
    await flush()
    expect(log).toEqual(['run:Opening the version', 'show:{"mode":"view","index":2,"markdown":"old"}', 'history', 'text', 'say:That version is shown in the main window. Switch back with “Current”.'])
    log.length = 0
    openVersionFlow(p, 1, 'compare')
    await flush()
    expect(log.slice(0, 3)).toEqual(['run:Opening the version', 'flush', 'show:{"mode":"compare","index":1,"markdown":"old","diff":"DIFF"}'])
    expect(log.at(-1)).toBe('say:That version is compared with the article as it is now in the main window.')
  })

  it('reads the style and says what was filled, or that nothing was', async () => {
    const run = async (filled: string[], reason?: string) => {
      const log: string[] = []
      deriveStyleFlow({
        activeId: 'a1', sayInChat: () => {}, run: async (_l, w, kind) => { log.push(`kind:${kind}`); await w((() => {}) as never) }, flushDraft: async () => {}, autoModel: () => 'auto',
        service: { deriveStyleFromText: async () => ({ filled, reason }), get: async () => 'B' }, setStyleReading: (r) => log.push(`reading:${JSON.stringify(r)}`), setBundle: (b) => log.push(`bundle:${b}`), setNotice: (t) => log.push(`notice:${t}`),
      })
      await flush()
      return log
    }
    expect(await run(['tone', 'voice'])).toEqual(['kind:style', 'reading:{"id":"a1","state":"idle"}', 'bundle:B', 'notice:Filled in: tone, voice. Edit anything that is off.'])
    expect((await run([], 'no key'))).toEqual(['kind:style', 'reading:{"id":"a1","state":"failed","error":"no key"}', 'bundle:B', 'notice:The style could not be read from the text: no key'])
    expect((await run([]))).toContain('notice:I found nothing to add to the style.')
  })
})

describe('growing the selection', () => {
  // Units: a word is 3 characters, a "sentence" is 0-10, the whole is 0-20.
  const expand: ExpandSelection<Range, string> = (_t, from, o) => {
    if (from.end - from.start < 3) return { range: { start: Math.floor(from.start / 3) * 3, end: Math.floor(from.start / 3) * 3 + 3 }, unit: 'word' }
    if (from.end - from.start < 10) return { range: { start: 0, end: 10 }, unit: 'sentence' }
    return o?.wholeArticle === false ? undefined : { range: { start: 0, end: 20 }, unit: 'article' }
  }

  it('grows one unit at a time, pushing the old range, and says when the whole article is selected', () => {
    const a = growSelectionStep(expand, 't', { start: 4, end: 4 }, [])
    expect(a).toMatchObject({ whole: false, range: { start: 3, end: 6 }, unit: 'word', stack: [{ range: { start: 4, end: 4 }, unit: 'word' }] })
    if (a.whole) throw new Error('unexpected')
    const b = growSelectionStep(expand, 't', a.range, a.stack)
    if (b.whole) throw new Error('unexpected')
    expect(b.unit).toBe('sentence')
    const c = growSelectionStep(expand, 't', { start: 0, end: 20 }, b.stack)
    expect(c).toEqual({ whole: false, range: { start: 0, end: 20 }, unit: 'article', stack: expect.any(Array) })
    const none = growSelectionStep((() => undefined) as ExpandSelection<Range, string>, 't', { start: 0, end: 20 }, [])
    expect(none).toEqual({ whole: true })
  })

  it('shrinks back to the range before the last growth and the unit then shown', () => {
    const stack = [{ range: { start: 4, end: 4 }, unit: 'word' }, { range: { start: 3, end: 6 }, unit: 'sentence' }]
    const one = shrinkSelectionStep(stack)
    expect(one).toEqual({ back: { range: { start: 3, end: 6 }, unit: 'sentence' }, stack: [stack[0]], unit: 'word' })
    const two = shrinkSelectionStep(one.stack)
    expect(two).toEqual({ back: stack[0], stack: [], unit: undefined })
    expect(shrinkSelectionStep([])).toEqual({ back: undefined, stack: [], unit: undefined })
  })

  it('double-click starts at the unit under the pointer, grows when clicked inside the last selection, and starts over when it can grow no more', () => {
    const first = doubleClickSelectionStep(expand, 't', 4, undefined, [{ range: { start: 9, end: 9 }, unit: 'old' }])
    expect(first).toEqual({ range: { start: 3, end: 6 }, unit: 'word', stack: [{ range: { start: 4, end: 4 }, unit: 'word' }] })
    const second = doubleClickSelectionStep(expand, 't', 4, { start: 3, end: 6 }, first!.stack)
    expect(second).toMatchObject({ range: { start: 0, end: 10 }, unit: 'sentence' })
    expect(second!.stack).toHaveLength(2)
    // Inside a selection that cannot grow without the whole article: start again from the pointer.
    const again = doubleClickSelectionStep(expand, 't', 4, { start: 0, end: 10 }, second!.stack)
    expect(again).toEqual({ range: { start: 3, end: 6 }, unit: 'word', stack: [{ range: { start: 4, end: 4 }, unit: 'word' }] })
    const keep = [{ range: { start: 1, end: 2 }, unit: 'x' }]
    expect(doubleClickSelectionStep((() => undefined) as ExpandSelection<Range, string>, 't', 4, undefined, keep)).toEqual({ stack: keep })
    expect(doubleClickSelectionStep((() => undefined) as ExpandSelection<Range, string>, 't', 4, { start: 0, end: 9 }, keep)).toEqual({ stack: [] })
  })
})

describe('placeSourceFlow and addSourceAndPlaceFlow', () => {
  const make = (selection: Range | null, over: Record<string, unknown> = {}) => {
    const log: string[] = []
    const p = {
      activeId: 'a1', selection, chatModel: () => 'chat', setNotice: (t: string) => log.push(`notice:${t}`),
      service: {
        attachSourceToText: async (_id: string, s: Range, sid: string) => { log.push(`attach:${s.start}:${sid}`); return { ok: false as const, reason: 'overlaps' } },
        proposeLinksForSource: async (_id: string, sid: string, m: string) => { log.push(`propose:${sid}:${m}`); return { status: 'ok', added: [1] } },
        addSource: async (_id: string, src: { kind: string }) => { log.push(`add:${src.kind}`); return 's1' },
        readSource: async () => ({ status: 'unreachable', reason: 'timed out' }),
      },
      ...over,
    }
    return { p: p as never, log }
  }

  it('ties the source to the selection when asked to, else proposes the claims it bears on', async () => {
    const a = make({ start: 2, end: 5 })
    await placeSourceFlow(a.p, 's1', true)
    expect(a.log).toEqual(['attach:2:s1', 'notice:overlaps'])
    const b = make({ start: 2, end: 5 })
    await placeSourceFlow(b.p, 's1', false)
    expect(b.log).toEqual(['propose:s1:chat', 'notice:Source stored. It may back 1 claim: click in the text to confirm.'])
    const c = make(null)
    await placeSourceFlow(c.p, 's1', true)
    expect(c.log[0]).toBe('propose:s1:chat')
  })

  it('reads a web source first and says when the page could not be reached', async () => {
    const a = make(null)
    await addSourceAndPlaceFlow(a.p, { kind: 'web', address: 'https://x.test' }, false)
    expect(a.log).toEqual(['add:web', 'notice:Link stored. timed out Paste the passage instead.', 'propose:s1:chat', expect.stringMatching(/^notice:Source stored/)])
    const b = make(null)
    await addSourceAndPlaceFlow(b.p, { kind: 'upload', passage: 'p' }, false)
    expect(b.log[0]).toBe('add:upload')
    expect(b.log).toHaveLength(3)
    const c = make(null)
    await addSourceAndPlaceFlow(c.p, { kind: 'code', address: 'src/a.ts' }, false)
    expect(c.log[0]).toBe('add:code')
    expect(c.log).toHaveLength(3)
    const none = make(null, { activeId: undefined })
    await addSourceAndPlaceFlow(none.p, { kind: 'web', address: 'x' }, true)
    expect(none.log).toEqual([])
  })
})
