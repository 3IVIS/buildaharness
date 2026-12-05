// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { judgesEverything, setup, type Setup } from './helpers.js'

const FILES = { 'a.txt': 'Please pay by Friday.', 'b.txt': 'Notes from lunch.', 'sub/c.md': 'Sign and return.' }
const needsAction = (id: string): boolean => id !== 'b.txt'

/** A reviewed folder, and the decision `move` puts up. */
async function planned(files: Record<string, string> = FILES, verdict = needsAction): Promise<{ s: Setup; decision: Awaited<ReturnType<Setup['run']>>['decisions'][number] }> {
  const s = setup({ files, model: judgesEverything(verdict) })
  await s.run('review')
  const { decisions } = await s.run('move')
  return { s, decision: decisions[0]! }
}

describe('move', () => {
  it('moves nothing until a person approves what was shown, then moves exactly that', async () => {
    const { s, decision } = await planned()
    expect(decision).toMatchObject({ summary: 'Move 2 files', reversible: true })
    expect(decision.items!.map((i) => i.label).sort()).toEqual(['a.txt -> needs-action/a.txt', 'sub/c.md -> needs-action/sub/c.md'])
    expect(Object.keys(s.files()).sort()).toEqual(['a.txt', 'b.txt', 'sub/c.md'])
    expect(await s.app.session.pending()).toHaveLength(1)

    const done = await s.resolve(decision, 'approve')
    expect(done.result).toMatchObject({ moved: ['a.txt', 'sub/c.md'], failed: [] })
    expect(Object.keys(s.files()).sort()).toEqual(['b.txt', 'needs-action/a.txt', 'needs-action/sub/c.md'])
    expect(s.files()['needs-action/a.txt']).toBe(FILES['a.txt'])
    expect(await s.app.session.pending()).toEqual([])
  })

  it('declines: nothing moves and nothing stays pending', async () => {
    const { s, decision } = await planned()
    expect((await s.resolve(decision, 'decline')).result).toEqual({ declined: true })
    expect(Object.keys(s.files()).sort()).toEqual(['a.txt', 'b.txt', 'sub/c.md'])
    expect(await s.app.session.pending()).toEqual([])
    // the same decision cannot be used again
    expect((await s.resolve(decision, 'approve')).outcome).toMatchObject({ status: 'failed' })
    expect(Object.keys(s.files())).not.toContain('needs-action/a.txt')
  })

  it('moves only the files the person left ticked', async () => {
    const { s, decision } = await planned()
    const first = decision.items![0]!.id
    const done = await s.resolve(decision, 'approve', [first])
    expect(done.result.moved).toHaveLength(1)
    expect(Object.keys(s.files()).filter((p) => p.startsWith('needs-action/'))).toHaveLength(1)
  })

  it('refuses a file that changed after it was shown, and shows the new state', async () => {
    const { s, decision } = await planned()
    s.fs.files.set('/docs/a.txt', 'Quite different now, and longer.')
    const refused = await s.resolve(decision, 'approve')
    expect(refused.outcome).toMatchObject({ status: 'failed', retryable: true })
    expect(Object.keys(s.files()).sort()).toEqual(['a.txt', 'b.txt', 'sub/c.md'])
    // what is shown again differs, and approving that one moves the new file
    const [again] = refused.decisions
    expect(again).toBeDefined()
    expect(again!.fingerprint).not.toBe(decision.fingerprint)
    expect((await s.resolve(again!, 'approve')).result.moved).toContain('a.txt')
    expect(s.files()['needs-action/a.txt']).toBe('Quite different now, and longer.')
  })

  it('refuses a file that is gone, and one that appeared where it was to go', async () => {
    const gone = await planned()
    gone.s.fs.files.delete('/docs/a.txt')
    expect((await gone.s.resolve(gone.decision, 'approve')).outcome.status).toBe('failed')
    expect(Object.keys(gone.s.files())).not.toContain('needs-action/sub/c.md')

    const taken = await planned()
    taken.s.fs.files.set('/docs/needs-action/a.txt', 'someone put this here')
    expect((await taken.s.resolve(taken.decision, 'approve')).outcome.status).toBe('failed')
    expect(taken.s.files()['needs-action/a.txt']).toBe('someone put this here')
    expect(Object.keys(taken.s.files())).toContain('a.txt')
  })

  it('stages nothing when no judged document needs action', async () => {
    const { s } = await planned(FILES, () => false)
    const again = await s.run('move')
    expect(again.result).toMatchObject({ staged: false, count: 0 })
    expect(again.decisions).toEqual([])
  })

  it('plans only answers about the file as it is now', async () => {
    const s = setup({ files: FILES, model: judgesEverything(needsAction) })
    await s.run('review')
    s.fs.files.set('/docs/a.txt', 'Edited after the review, so judged again before it moves.')
    const r = (await s.run('move')).result
    expect(r.count).toBe(1)
    expect((await s.run('move')).decisions[0]!.items!.map((i) => i.label)).toEqual(['sub/c.md -> needs-action/sub/c.md'])
  })

  it('does not plan a name it would not be able to make', async () => {
    const files = { 'ok.txt': 'pay', 'rtl‮name.txt': 'pay', 'line\nbreak.txt': 'pay', 'trailing.': 'pay' }
    const s = setup({ files: { ...files, 'trailing.txt': 'pay' }, model: judgesEverything() })
    await s.run('review')
    const ran = await s.run('move')
    expect(ran.result.count).toBe(3 - 1) // ok.txt and trailing.txt; the two hidden-character names are left
    expect(ran.result.notPlanned.map((n: { id: string }) => n.id).sort()).toEqual(['line\nbreak.txt', 'rtl‮name.txt'])
    const moved = await s.resolve(ran.decisions[0]!, 'approve')
    expect(moved.result.moved.sort()).toEqual(['ok.txt', 'trailing.txt'])
    expect(Object.keys(s.files())).toContain('rtl‮name.txt')
  })

  it('takes at most the design\'s number of files at a time', async () => {
    const files = Object.fromEntries(Array.from({ length: 103 }, (_, i) => [`d${String(i).padStart(3, '0')}.txt`, `pay ${i}`]))
    const s = setup({ files, model: judgesEverything() })
    await s.run('review')
    const first = await s.run('move')
    expect(first.result).toMatchObject({ count: 100, waiting: 3 })
    await s.resolve(first.decisions[0]!, 'approve')
    const second = await s.run('move')
    expect(second.result).toMatchObject({ count: 3, waiting: 0 })
  })
})

describe('undo', () => {
  it('puts the files back, once approved', async () => {
    const { s, decision } = await planned()
    await s.resolve(decision, 'approve')
    const ran = await s.run('undo')
    expect(ran.decisions[0]!.summary).toMatch(/^Undo/)
    expect(ran.decisions[0]!.items?.map((i) => i.label) ?? ran.decisions[0]!.details).toBeDefined()
    // staging moved nothing
    expect(Object.keys(s.files())).toContain('needs-action/a.txt')
    const undone = await s.resolve(ran.decisions[0]!, 'approve')
    expect(undone.result.restored.sort()).toEqual(['a.txt', 'sub/c.md'])
    expect(Object.keys(s.files()).sort()).toEqual(['a.txt', 'b.txt', 'sub/c.md'])
    expect((await s.run('undo')).result).toEqual({ staged: false, reason: 'There is no move to undo.' })
  })

  it('leaves alone a file that was edited after the move', async () => {
    const { s, decision } = await planned()
    await s.resolve(decision, 'approve')
    s.fs.files.set('/docs/needs-action/a.txt', 'I worked on this since.')
    const { decisions } = await s.run('undo')
    const undone = (await s.resolve(decisions[0]!, 'approve')).result
    expect(undone.restored).toEqual(['sub/c.md'])
    expect(undone.conflicts).toEqual([{ id: 'a.txt', reason: 'changed_since' }])
    expect(s.files()['needs-action/a.txt']).toBe('I worked on this since.')
  })

  it('says so when there is nothing to undo', async () => {
    const s = setup({ files: FILES })
    expect((await s.run('undo')).result).toEqual({ staged: false, reason: 'There is no move to undo.' })
  })
})
