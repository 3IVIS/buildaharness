import { describe, expect, it } from 'vitest'
import { fakeFs } from '../testkit/fs'
import { memoryRecordStore } from './judge-batch'
import { REPORT_MARKER, buildReport, writeReport } from './report-file'

type Rec = { noteId: string; summary: string; items: { what: string; owner: string; due?: string }[] }
const rec = (noteId: string, items: Rec['items']): Rec => ({ noteId, summary: `about ${noteId}`, items })
const spec = { id: (s: string) => s }

describe('buildReport', () => {
  const rows = [
    { id: 'b.md', record: rec('b.md', [{ what: 'call Bo', owner: 'Ann' }, { what: 'pay', owner: 'Zed', due: 'Fri' }]) },
    { id: 'a.md', record: rec('a.md', [{ what: 'send', owner: 'Ann' }]) },
    { id: 'c.md', record: rec('c.md', []) },
  ]

  it('groups the elements of a list field by one of their fields, sorted, with the source path and the counts', () => {
    const r = buildReport(rows, 2, { title: 'Action items', groupBy: 'owner', itemsField: 'items' })
    expect(r.text).toBe(
      ['# Action items', '', '3 items with an answer, 3 listed.', 'Items with no answer yet: 2.', '', '## Ann', '', '- what: send (`a.md`)', '- what: call Bo (`b.md`)', '', '## Zed', '', '- what: pay, due: Fri (`b.md`)', ''].join('\n'),
    )
    expect(r).toMatchObject({ answered: 3, listed: 3, unanswered: 2, groups: 2, truncated: false })
  })

  it('groups records by a record field when there is no list field, and lists the other scalar fields', () => {
    const r = buildReport([{ id: 'a', record: { id: 'a', kind: 'x', score: 3, tags: ['t'] } }, { id: 'b', record: { id: 'b', score: 1 } }], 0, { title: 'T', groupBy: 'kind' })
    expect(r.text).toContain('## (none)')
    expect(r.text).toContain('## x\n\n- score: 3 (`a`)')
    expect(r.text.indexOf('## x')).toBeLessThan(r.text.indexOf('## (none)'))
    expect(r.text).not.toContain('tags')
  })

  it('has no headings without groupBy, and says "1 item"', () => {
    const r = buildReport([{ id: 'a', record: { n: 1 } }], 0, { title: 'T' })
    expect(r.text).toBe(['# T', '', '1 item with an answer, 1 listed.', 'Items with no answer yet: 0.', '', '- n: 1 (`a`)', ''].join('\n'))
  })

  it('keeps a model\'s words as data: no line break, heading, link, tag or code can come out of them', () => {
    const evil = 'x\n# Heading\n[a](http://e) <b>*bold*</b> `code` \u202e'
    const r = buildReport([{ id: 'a`b', record: { text: evil } }], 0, { title: 'T\n# Injected', groupBy: 'text' })
    for (const line of r.text.split('\n')) expect(line).not.toMatch(/^#+ (Heading|Injected)/)
    expect(r.text).not.toMatch(/<b>|\[a\]\(|\u202e/)
    expect(r.text).toContain('# T # Injected')
    expect(r.text).toContain('(`a\'b`)')
  })

  it('ignores a list field that is not a list of objects, and counts the record as answered', () => {
    const r = buildReport([{ id: 'a', record: { items: 'no' } }, { id: 'b', record: { items: [1, null, { x: 'y' }] } }], 0, { title: 'T', itemsField: 'items' })
    expect(r).toMatchObject({ answered: 2, listed: 1 })
  })

  it('stops at a size limit and says so', () => {
    const big = Array.from({ length: 3000 }, (_, i) => ({ id: `f${i}`, record: { text: 'y'.repeat(400) } }))
    const r = buildReport(big, 0, { title: 'T' })
    expect(r.truncated).toBe(true)
    expect(r.text.length).toBeLessThan(1_100_000)
    expect(r.text).toContain('The report stops here')
  })
})

describe('writeReport', () => {
  const options = { title: 'Digest', groupBy: 'owner', itemsField: 'items', folder: '/notes', fileName: 'digest.md' }

  async function stored() {
    const store = memoryRecordStore<Rec>()
    await store.put('a.md', rec('a.md', [{ what: 'send', owner: 'Ann' }]), '1')
    await store.put('b.md', rec('b.md', [{ what: 'old', owner: 'Ann' }]), 'old')
    return store
  }

  it('writes from the records on their current basis, counts the items with none, and writes through a temp file and a rename', async () => {
    const fs = fakeFs()
    await fs.mkdir('/notes')
    const done: string[] = []
    const rename = fs.rename!
    fs.rename = async (from, to) => (done.push(`${from} -> ${to}`), rename(from, to))
    const r = await writeReport(['a.md', 'b.md', 'c.md'], { ...spec, basis: () => '1' }, await stored(), { ...options, fs })
    expect(r).toMatchObject({ written: '/notes/digest.md', answered: 1, unanswered: 2, atomic: true })
    expect(done).toEqual(['/notes/.digest.md.tmp -> /notes/digest.md'])
    expect(fs.files.get('/notes/digest.md')).toContain('Items with no answer yet: 2.')
    expect(fs.files.has('/notes/.digest.md.tmp')).toBe(false)
  })

  it('leaves the old report untouched when the write fails, and leaves no temp file', async () => {
    const fs = fakeFs()
    await fs.writeTextFile('/notes/digest.md', `${REPORT_MARKER}\nOLD`)
    fs.rename = async () => {
      throw new Error('EXDEV')
    }
    await expect(writeReport(['a.md'], { ...spec, basis: () => '1' }, await stored(), { ...options, fs })).rejects.toThrow('EXDEV')
    expect(fs.files.get('/notes/digest.md')).toBe(`${REPORT_MARKER}\nOLD`)
    expect(fs.files.has('/notes/.digest.md.tmp')).toBe(false)
  })

  it('replaces a report of its own, and never a file it did not write', async () => {
    const fs = fakeFs()
    await fs.writeTextFile('/notes/digest.md', `${REPORT_MARKER}\nOLD`)
    await writeReport(['a.md'], { ...spec, basis: () => '1' }, await stored(), { ...options, fs })
    expect(fs.files.get('/notes/digest.md')).toMatch(/^<!-- report: written by the app/)
    expect(fs.files.get('/notes/digest.md')).not.toContain('OLD')
    await fs.writeTextFile('/notes/mine.md', 'my own notes')
    await expect(writeReport(['a.md'], spec, await stored(), { ...options, fs, fileName: 'mine.md' })).rejects.toThrow(/not a report this app wrote/)
    expect(fs.files.get('/notes/mine.md')).toBe('my own notes')
  })

  it('falls back to a plain write on a backend without rename, and says so', async () => {
    const fs = fakeFs({ rename: false })
    await fs.mkdir('/notes')
    const r = await writeReport(['a.md'], { ...spec, basis: () => '1' }, await stored(), { ...options, fs })
    expect(r.atomic).toBe(false)
    expect(fs.files.has('/notes/digest.md')).toBe(true)
  })

  it('refuses a file name that is not a plain name, a folder that is missing, and a target that is a folder', async () => {
    const fs = fakeFs()
    await fs.mkdir('/notes')
    for (const fileName of ['../x.md', 'a/b.md', '.hidden.md', 'x.exe', 'x', '', 'a..b.md', 'x.md\n']) {
      await expect(writeReport(['a.md'], spec, await stored(), { ...options, fs, fileName })).rejects.toThrow(/file name/)
    }
    await expect(writeReport(['a.md'], spec, await stored(), { ...options, fs, folder: '/nope' })).rejects.toThrow(/folder/)
    await expect(writeReport(['a.md'], spec, await stored(), { ...options, fs, folder: '' })).rejects.toThrow(/folder/)
    await fs.mkdir('/notes/digest.md')
    await expect(writeReport(['a.md'], spec, await stored(), { ...options, fs })).rejects.toThrow(/folder/)
    expect([...fs.files.keys()]).toEqual([])
  })

  it('refuses a link that leads out of the folder', async () => {
    const fs = fakeFs()
    await fs.mkdir('/notes')
    fs.realpath = async (p) => (p === '/notes/digest.md' ? '/etc/digest.md' : p)
    await expect(writeReport(['a.md'], spec, await stored(), { ...options, fs })).rejects.toThrow(/outside/)
  })
})
