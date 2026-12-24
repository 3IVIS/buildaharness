import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, type ChatMessage, type ILLMClient } from '@buildaharness/runtime'
import { composeAttachedMessage, parseAttachedMessage, quotableRequest } from './attachments.js'
import { modelAcceptsImages, PictureStore, withAttachedImages } from './attached-images.js'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

const store = (): PictureStore => new PictureStore(new InMemoryAdapter({ scope: 'thread', namespace: `pictures-${Math.random()}` }))

describe('attached pictures', () => {
  it('a message holds only the name and id of each picture, beside its text and files', () => {
    const message = composeAttachedMessage('What is this?', [{ name: 'n.txt', text: 'notes' }], [{ name: 'a] | b.png', id: 's.1' }])
    expect(parseAttachedMessage(message)).toEqual({ text: 'What is this?', files: [{ name: 'n.txt', text: 'notes' }], pictures: [{ name: 'a b.png', id: 's.1' }] })
    expect(parseAttachedMessage(composeAttachedMessage('', [], [{ name: 'c.png', id: 's.2' }]))).toEqual({ text: '', files: [], pictures: [{ name: 'c.png', id: 's.2' }] })
    expect(quotableRequest(message)).toBe('What is this? (attached: n.txt, a b.png)')
  })

  it('knows which models read pictures, and takes an unknown one as not reading them', () => {
    expect([['anthropic', undefined], ['proxy', undefined], ['openai', 'gpt-4o-mini'], ['openrouter', 'anthropic/claude-sonnet-5']].map(([b, m]) => modelAcceptsImages(b!, m))).toEqual([true, true, true, true])
    expect([['claude-cli', undefined], ['openai', 'o3-mini'], ['deepseek', undefined], ['local', 'llama3'], ['openrouter', 'meta/llama-3']].map(([b, m]) => modelAcceptsImages(b!, m))).toEqual([false, false, false, false, false])
  })

  it('puts the bytes on the user message only when it is sent, and forgets them with the conversation', async () => {
    const pictures = store()
    const id = await pictures.add('s', { mediaType: 'image/png', data: 'AAAA' })
    const seen: ChatMessage[][] = []
    const inner = createScriptedLLMClient()
    const spy: ILLMClient = { ...inner, callChatStructured: (messages, tools, options) => { seen.push([...messages]); return inner.callChatStructured(messages, tools, options) }, callChat: (m, o) => inner.callChat(m, o), callChatSync: (m, o) => inner.callChatSync(m, o) }
    const assistant = new PersonalAssistant({ llmClient: withAttachedImages(spy, pictures), memory: new InMemoryAdapter({ scope: 'thread', namespace: 'pictures-turn' }) })

    await assistant.turn(composeAttachedMessage('Describe it', [], [{ name: 'a.png', id }]), { sessionId: 's' })

    expect(seen.flat().some((m) => m.role === 'user' && m.images?.[0]?.data === 'AAAA')).toBe(true)
    expect((await assistant.getTranscript('s')).some((m) => m.images)).toBe(false)
    await pictures.removeSession('s')
    expect(await pictures.get(id)).toBeUndefined()
  })
})
