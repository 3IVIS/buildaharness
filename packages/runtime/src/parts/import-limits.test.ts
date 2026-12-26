import { describe, expect, it, vi } from 'vitest'
import { importPage, importTextFile, unreadableAsText, NOT_TEXT_REASON } from './source-upkeep'

const files = { supported: () => true, toArticle: (t: string) => ({ title: 'T', markdown: t }), maxHtmlChars: 1000, maxTextChars: 10, maxTitleChars: 10, create: async () => 'id', words: { unsupported: 'no', noText: 'empty' } }

describe('bringing in a file or a page', () => {
  it('says when only the first part was kept, and nothing when all of it was', async () => {
    expect(await importTextFile('a.md', 'x'.repeat(11), files)).toEqual({ ok: true, id: 'id', cutAt: 10 })
    expect(await importTextFile('a.md', 'short', files)).toEqual({ ok: true, id: 'id' })
    const page = await importPage('http://x', { ...files, isAddress: () => true, fetchWeb: async () => 'y'.repeat(11), fetchAddress: (u: string) => u, addSource: async () => undefined, maxPassageChars: 5, words: { badAddress: '', noReader: '', couldNotRead: () => '', noText: '' } })
    expect(page).toEqual({ ok: true, id: 'id', cutAt: 10 })
  })

  it('refuses a file that is not text, and creates nothing', async () => {
    const create = vi.fn(async () => 'id')
    expect(await importTextFile('a.md', 'ab\u0000cd', { ...files, create })).toEqual({ ok: false, reason: NOT_TEXT_REASON })
    expect(create).not.toHaveBeenCalled()
    expect(unreadableAsText('\uFFFD'.repeat(20))).toBe(true)
    expect(unreadableAsText('café, naïve, and one stray \uFFFD in a long enough text '.repeat(5))).toBe(false)
  })
})
