import { describe, expect, it } from 'vitest'
import { attachFiles } from './attach-files'

describe('attachFiles', () => {
  it('takes what can be read and says why the rest was left out', async () => {
    const files = [new File(['hi'], 'a.txt'), new File(['x'], 'p.png', { type: 'image/png' }), new File(['\u0000\u0001'], 'b.bin'), new File(['  '], 'empty.txt')]
    const { added, problems } = await attachFiles(files, [])
    expect(added).toEqual([{ name: 'a.txt', text: 'hi' }])
    expect(problems).toEqual(['p.png: the model you picked cannot read pictures. Pick one that can, or attach a text file.', 'b.bin is not a text, PDF, Word or PowerPoint file.', 'empty.txt has no text in it.'])
  })
})

describe('attached pictures', () => {
  it('keeps each picture for a model that reads them, up to four a message, and says when one cannot be read', async () => {
    const png = (name: string): File => new File(['x'], name, { type: 'image/png' })
    const keep = async (file: File): Promise<string> => {
      if (file.name === 'broken.png') throw new Error('broken')
      return `s.${file.name}`
    }
    const { pictures, problems } = await attachFiles([png('a.png'), png('broken.png'), png('b.png')], [], { accepted: true, already: 2, keep })
    expect(pictures).toEqual([{ name: 'a.png', id: 's.a.png' }, { name: 'b.png', id: 's.b.png' }])
    expect(problems).toEqual(['broken.png could not be read. PNG, JPEG, GIF and WebP pictures work.'])
    expect((await attachFiles([png('c.png')], [], { accepted: true, already: 4, keep })).problems).toEqual(['c.png was left out: one message takes 4 pictures.'])
  })
})

describe('long files', () => {
  it('keeps a long file whole beside the chat and says that only parts are sent', async () => {
    const kept: string[] = []
    const keep = async (text: string): Promise<string> => `s.${kept.push(text)}`
    const read = async (file: File): Promise<string> => (file.name === 'long.txt' ? 'x'.repeat(200_000) : 'hi')
    const { added, problems } = await attachFiles([new File([''], 'long.txt'), new File([''], 'short.txt')], [], undefined, read, keep)
    expect(added).toEqual([{ name: 'long.txt', text: '', document: { id: 's.1', chars: 200_000 } }, { name: 'short.txt', text: 'hi' }])
    expect(kept[0]).toHaveLength(200_000)
    expect(problems).toEqual([expect.stringContaining('each question sends only the parts that match it')])
  })
})

describe('a scanned PDF', () => {
  const scan = new File(['x'], 'scan.pdf', { type: 'application/pdf' })
  const draw = async (_f: File, max: number) => ({ pages: Array.from({ length: Math.min(max, 6) }, (_, i) => new File(['p'], `scan.pdf page ${i + 1}.jpg`, { type: 'image/jpeg' })), total: 6 })
  const intake = { accepted: true, already: 1, keep: async (f: File) => f.name }

  it('is attached as page pictures, as many as the message has room for, and says so', async () => {
    const r = await attachFiles([scan], [], intake, async () => '', undefined, draw)
    expect(r.pictures.map((p) => p.name)).toEqual(['scan.pdf page 1.jpg', 'scan.pdf page 2.jpg', 'scan.pdf page 3.jpg'])
    expect(r.added).toEqual([])
    expect(r.problems.join(' ')).toContain('first 3 of 6 pages')
  })
  it('asks for a model that reads pictures when the chosen one does not', async () => {
    const r = await attachFiles([scan], [], { ...intake, accepted: false }, async () => '', undefined, draw)
    expect(r.pictures).toEqual([])
    expect(r.problems.join(' ')).toContain('looks scanned')
  })
  it('says when the pages could not be drawn', async () => {
    const r = await attachFiles([scan], [], intake, async () => '', undefined, async () => { throw new Error('no canvas') })
    expect(r.problems.join(' ')).toContain('could not be drawn')
  })
})
