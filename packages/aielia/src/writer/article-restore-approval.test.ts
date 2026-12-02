import { describe, it, expect } from 'vitest'
import type { ILLMClient } from '@buildaharness/runtime'
import { ArticleService, createMemoryArticleStore } from './article-service.js'

const MD = '# Post\n\n## Latency\n\nThe p99 was 18 ms.\n'
const llm = { callChatStructured: async () => ({ content: '{}' }) } as unknown as ILLMClient

async function setup(needs?: () => Promise<boolean>) {
  const s = new ArticleService({ store: createMemoryArticleStore(), llm, restoreNeedsApproval: needs, newId: () => 'a1' })
  const id = await s.create('Post', MD)
  await s.saveVersion(id, 'Original')
  await s.updateText(id, MD.replace('18 ms', '41 ms'), { analyze: false })
  return { s, id }
}

describe('restoring a version behind the approval feature', () => {
  it('feature absent or off: the restore applies at once', async () => {
    for (const needs of [undefined, async () => false]) {
      const { s, id } = await setup(needs)
      expect((await s.restore(id, 0)).markdown).toBe(MD)
    }
  })
  it('feature on: refused without a fingerprint, with a stale one, and applied with the staged one', async () => {
    let on = true
    const { s, id } = await setup(async () => on)
    await expect(s.restore(id, 0)).rejects.toThrow('needs your approval')
    const staged = await s.stageRestore(id, 0)
    expect(staged).toMatchObject({ index: 0, kind: 'checkpoint', label: 'Original' })
    await expect(s.restore(id, 0, 'nope')).rejects.toThrow('needs your approval')
    await s.updateText(id, MD.replace('18 ms', '99 ms'), { analyze: false })
    await expect(s.restore(id, 0, staged.fingerprint)).rejects.toThrow('needs your approval')
    const again = await s.stageRestore(id, 0)
    expect((await s.restore(id, 0, again.fingerprint)).markdown).toBe(MD)
    on = false
    expect((await s.restore(id, 0)).markdown).toBe(MD)
  })
  it('a version that does not exist is refused the same way with the feature on or off', async () => {
    const { s, id } = await setup(async () => true)
    await expect(s.restore(id, 9)).rejects.toThrow('No version 9.')
    await expect(s.stageRestore(id, 9)).rejects.toThrow('No version 9.')
  })
})

describe('the article text as outside content, behind the wrapArticleText feature', () => {
  const OPEN = '<untrusted_external_content>'
  async function run(on: boolean) {
    const seen: string[] = []
    const model = { callChatStructured: async (m: { content: string }[]) => { seen.push(m[m.length - 1].content); return { content: JSON.stringify({ suggestions: [], markdown: '# N\n', name: 'N' }) } } } as unknown as ILLMClient
    const store = createMemoryArticleStore()
    if (on) await store.setSetting('writer:features', { wrapArticleText: true })
    const s = new ArticleService({ store, llm: model, newId: () => 'a1' })
    const id = await s.create('Post', MD)
    await s.suggest(id, 'tighten')
    await s.draftFromChat(id, 'rewrite it', undefined, false, undefined, undefined, undefined, true)
    return seen
  }
  it('off by default: both prompts carry the text as before', async () => {
    const seen = await run(false)
    expect(seen).toHaveLength(2)
    for (const u of seen) expect(u).not.toContain('untrusted_external_content')
  })
  it('on: the text is wrapped in the edit suggestions and in a rewrite', async () => {
    const seen = await run(true)
    expect(seen).toHaveLength(2)
    expect((JSON.parse(seen[0]) as { article: string }).article.startsWith(OPEN)).toBe(true)
    expect((JSON.parse(seen[1]) as { currentArticle: string }).currentArticle.startsWith(OPEN)).toBe(true)
  })
})

describe('the chat prompt shows the article text wrapped only when the feature is on', () => {
  it('port', async () => {
    const { createArticleChatPort } = await import('./article-service.js')
    const { processWriterMessage } = await import('./writer-chat-turn.js')
    const answering = { callChatStructured: async () => ({ content: '{}' }) } as unknown as ILLMClient
    for (const on of [false, true]) {
      const store = createMemoryArticleStore()
      if (on) await store.setSetting('writer:features', { wrapArticleText: true })
      const s = new ArticleService({ store, llm: answering, newId: () => 'a1' })
      const id = await s.create('Post', MD)
      const port = createArticleChatPort(store)
      await port.setActive(id)
      const block = await processWriterMessage({ port, message: 'hello' }, answering)
      expect(block.includes('<untrusted_external_content>')).toBe(on)
    }
  })
})
