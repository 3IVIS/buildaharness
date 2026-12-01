import { describe, it, expect } from 'vitest'
import type { ILLMClient } from '@buildaharness/runtime'
import { ArticleService, createArticleChatPort, createMemoryArticleStore, serializeByArticle } from './article-service.js'
import { recordWriterMessage } from './writer-chat-turn.js'

const MD = '# Post\n\n## Latency\n\nThe p99 was 18 ms.\n'
const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))
const answering = (reply: unknown): ILLMClient => ({ callChatStructured: async () => ({ content: JSON.stringify(reply) }) }) as unknown as ILLMClient
const addComment = (text: string) => ({ articleId: null, ops: [{ op: 'add_comment', text }] })

/** A model whose calls wait until released, and can run something meanwhile. */
function held(reply: unknown): { llm: ILLMClient; release: () => void } {
  let release: () => void = () => undefined
  const gate = new Promise<void>((r) => { release = r })
  return { llm: { callChatStructured: async () => { await gate; return { content: JSON.stringify(reply) } } } as unknown as ILLMClient, release }
}

function setup(llm: ILLMClient) {
  const store = createMemoryArticleStore()
  const service = serializeByArticle(new ArticleService({ store, llm, newId: () => 'art1' }))
  return { store, service, port: createArticleChatPort(store, service) }
}

describe('chat capture and the article queue', () => {
  it('is not erased by a background step that read the article before it', async () => {
    const model = held({ suggestions: [{ quote: 'The p99 was 18 ms.', replacement: 'p99: 18 ms.', reason: 'shorter' }] })
    const { service, port } = setup(model.llm)
    const id = await service.create('Post', MD)
    const step = service.suggest(id, 'tighten')
    await tick()
    const capture = recordWriterMessage({ message: 'Dana: check the figure', port }, answering(addComment('check the figure')))
    for (let i = 0; i < 5; i++) await tick()
    model.release()
    await Promise.all([step, capture])
    const { meta } = await service.get(id)
    expect(meta.comments.map((c) => c.text)).toEqual(['check the figure'])
    expect(meta.suggestions).toHaveLength(1)
  })

  it('does not undo what changed the comments while the message was being read', async () => {
    const { service, port } = setup(answering({}))
    const id = await service.create('Post', MD)
    await recordWriterMessage({ message: 'first', port }, answering(addComment('first note')))
    const first = (await service.get(id)).meta.comments[0]
    const model = held(addComment('from chat'))
    const capture = recordWriterMessage({ message: 'second', port }, model.llm)
    for (let i = 0; i < 5; i++) await tick()
    await service.setCommentState(id, first.id, 'dismissed')
    const added = await service.addComment(id, { start: MD.indexOf('The p99'), end: MD.indexOf('The p99') + 7 }, 'by hand')
    expect(added.ok).toBe(true)
    model.release()
    await capture
    const { comments } = (await service.get(id)).meta
    expect(comments.map((c) => [c.text, c.state])).toEqual([['first note', 'dismissed'], ['by hand', 'open'], ['from chat', 'open']])
    expect(new Set(comments.map((c) => c.id)).size).toBe(3)
  })
})
