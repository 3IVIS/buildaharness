import { describe, expect, it } from 'vitest'
import { InMemoryAdapter, type ChatMessage, type ILLMClient } from '@buildaharness/runtime'
import { composeAttachedMessage, parseAttachedMessage, quotableRequest, type AttachedFile } from './attachments.js'
import { DocumentStore, inlineDocuments, keepLongFiles, withAttachedDocuments } from './attached-documents.js'
import { PictureStore, withAttachedImages } from './attached-images.js'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'

const memory = (): InMemoryAdapter => new InMemoryAdapter({ scope: 'thread', namespace: `documents-${Math.random()}` })
const long = `${'Nothing of note happened that week.\n\n'.repeat(3000)}The lighthouse keeper was paid 412 guilders.\n\n${'The harbour stayed quiet.\n\n'.repeat(3000)}`

function spying(seen: ChatMessage[][]): ILLMClient {
  const inner = createScriptedLLMClient()
  return {
    callChatStructured: (m, t, o) => { seen.push([...m]); return inner.callChatStructured(m, t, o) },
    callChat: (m, o) => { seen.push([...m]); return inner.callChat(m, o) },
    callChatSync: (m, o) => { seen.push([...m]); return inner.callChatSync(m, o) },
  }
}

describe('long attached files', () => {
  it('a message holds only the name, id and length, beside short files and pictures', () => {
    const files: AttachedFile[] = [{ name: 'n.txt', text: 'notes' }, { name: 'big.txt', text: '', document: { id: 's.1', chars: 90000 } }]
    const message = composeAttachedMessage('Read', files, [{ name: 'a.png', id: 's.2' }])
    expect(parseAttachedMessage(message)).toEqual({ text: 'Read', files, pictures: [{ name: 'a.png', id: 's.2' }] })
    expect(quotableRequest(message)).toBe('Read (attached: n.txt, big.txt, a.png)')
  })

  it('sends the matching passages for each question, keeps the transcript small, and forgets the text with the conversation', async () => {
    const shared = memory()
    const documents = new DocumentStore(shared)
    const pictures = new PictureStore(shared)
    const id = await documents.add('s', long)
    const picture = await pictures.add('s', { mediaType: 'image/png', data: 'AAAA' })
    const seen: ChatMessage[][] = []
    const assistant = new PersonalAssistant({ llmClient: withAttachedImages(withAttachedDocuments(spying(seen), documents), pictures), memory: memory() })
    const message = composeAttachedMessage('What was the lighthouse keeper paid?', [{ name: 'log.txt', text: '', document: { id, chars: long.length } }], [{ name: 'a.png', id: picture }])

    await assistant.turn(message, { sessionId: 's' })
    const sent = (): ChatMessage[] => seen.flat().filter((m) => m.role === 'user' && m.content.includes('412 guilders'))
    expect(sent().length).toBeGreaterThan(0)
    expect(sent().some((m) => m.images?.length === 1)).toBe(true)
    expect(Math.max(...seen.flat().map((m) => m.content.length))).toBeLessThan(60_000)

    seen.length = 0
    await assistant.turn('And in which currency?', { sessionId: 's' })
    expect(sent().some((m) => m.content.startsWith('And in which currency?'))).toBe(true)

    expect((await assistant.getTranscript('s')).some((m) => m.content.includes('412 guilders') && m.role === 'user')).toBe(false)
    await documents.removeSession('s')
    expect(await documents.get(id)).toBeUndefined()
    expect(await pictures.get(picture)).toBeDefined()
  })

  it('says so when the kept text is gone, and leaves a conversation without long files alone', async () => {
    const seen: ChatMessage[][] = []
    const client = withAttachedDocuments(spying(seen), new DocumentStore(memory()))
    const plain: ChatMessage[] = [{ role: 'user', content: composeAttachedMessage('hi', [{ name: 'n.txt', text: 'notes' }]) }]
    await client.callChatSync(plain)
    expect(seen[0]).toEqual(plain)
    await client.callChatSync([{ role: 'user', content: composeAttachedMessage('hi', [{ name: 'b.txt', text: '', document: { id: 's.9', chars: 5 } }]) }])
    expect(seen[1]![0]!.content).toContain('no longer on this device')
  })

  it('a saved copy holds the whole text, and reading it back keeps it beside the chat again', async () => {
    const documents = new DocumentStore(memory())
    const id = await documents.add('s', long)
    const message = composeAttachedMessage('Read', [{ name: 'log.txt', text: '', document: { id, chars: long.length } }])
    const [saved] = await inlineDocuments([{ role: 'user', content: message } as ChatMessage], documents)
    expect(saved!.content).toContain('412 guilders')
    const back = parseAttachedMessage(await keepLongFiles(saved!.content, 't', documents))
    expect(back.files[0]!.document!.id.startsWith('t.')).toBe(true)
    expect(await documents.get(back.files[0]!.document!.id)).toBe(long)
    const short = composeAttachedMessage('Read', [{ name: 'n.txt', text: 'notes' }])
    expect(await keepLongFiles(short, 't', documents)).toBe(short)
  })
})
