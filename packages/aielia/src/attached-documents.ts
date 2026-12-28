// Long files attached to a chat message. The message keeps only a line naming each one (attachments.ts); the whole text is kept beside it in the
// memory store, and each request to a model carries just the passages that matter to the latest question (runtime's long-document part).
// Export puts the text back into the message, and import takes it out again, so a saved conversation is whole.
import { renderDocumentPassages, type ChatMessage, type ILLMClient, type LongDocument, type MemoryAdapter } from '@buildaharness/runtime'
import { attachedDocumentRefs, cleanName, composeAttachedMessage, isLongAttachment, parseAttachedMessage, LONG_FILE_MAX_CHARS, type AttachedFile } from './attachments.js'

const KEY = 'document:'

/** Where the text is kept. As with pictures, an id begins with its conversation's, so a deleted conversation takes its files with it. */
export class DocumentStore {
  constructor(private readonly memory: MemoryAdapter) {}

  async add(sessionId: string, text: string): Promise<string> {
    const id = `${sessionId}.${crypto.randomUUID().slice(0, 8)}`
    await this.memory.set(`${KEY}${id}`, text)
    return id
  }

  async get(id: string): Promise<string | undefined> {
    const text = await this.memory.get(`${KEY}${id}`)
    return typeof text === 'string' ? text : undefined
  }

  async removeSession(sessionId: string): Promise<void> {
    for (const hit of await this.memory.search('', Number.MAX_SAFE_INTEGER, 0)) {
      if (typeof hit.key === 'string' && hit.key.startsWith(`${KEY}${sessionId}.`)) await this.memory.delete(hit.key)
    }
  }
}

async function withPassages(messages: ChatMessage[], store: DocumentStore): Promise<ChatMessage[]> {
  const asked = messages.filter((m) => m.role === 'user')
  const refs = new Map(asked.flatMap((m) => attachedDocumentRefs(m.content)).map((r) => [r.id, r]))
  if (refs.size === 0) return messages
  const documents: LongDocument[] = []
  const lost: string[] = []
  for (const ref of refs.values()) {
    const text = await store.get(ref.id)
    if (text === undefined) lost.push(`The text of the long file "${ref.name}" is no longer on this device, so none of it can be shown.`)
    else documents.push({ name: ref.name, text })
  }
  const questions = asked.slice(-3).reverse().map((m) => parseAttachedMessage(m.content).text)
  const added = [renderDocumentPassages(documents, questions), ...lost].filter((part) => part !== '').join('\n\n')
  const last = asked[asked.length - 1]!
  return messages.map((m) => (m === last ? { ...m, content: `${m.content}\n\n${added}` } : m))
}

/**
 * `client`, with the matching passages of any long file named in the conversation added to the newest user message of what it is sent. No
 * extra model call, and a conversation without a long file is passed on unchanged. Wrap this first, then the pictures, whose lines it follows.
 */
export function withAttachedDocuments(client: ILLMClient, store: DocumentStore): ILLMClient {
  const sending: ILLMClient = {
    async *callChat(messages, options) { yield* client.callChat(await withPassages(messages, store), options) },
    callChatSync: async (messages, options) => client.callChatSync(await withPassages(messages, store), options),
    callChatStructured: async (messages, tools, options) => client.callChatStructured(await withPassages(messages, store), tools, options),
  }
  return Object.assign(Object.create(client) as ILLMClient, sending)
}

/** The conversation with each long file's whole text back in its message, as a short file's is: for a saved copy. */
export async function inlineDocuments<M extends ChatMessage>(messages: readonly M[], store: DocumentStore): Promise<M[]> {
  return Promise.all(messages.map(async (m) => {
    if (m.role !== 'user' || attachedDocumentRefs(m.content).length === 0) return m
    const { text, files, pictures } = parseAttachedMessage(m.content)
    const whole = await Promise.all(files.map(async (f): Promise<AttachedFile> => {
      const kept = f.document && await store.get(f.document.id)
      return kept === undefined ? f : { name: f.name, text: kept }
    }))
    return { ...m, content: composeAttachedMessage(text, whole, pictures) }
  }))
}

/** A message read back from a saved copy, with the files too long to send kept beside the chat `sessionId` again. */
export async function keepLongFiles(content: string, sessionId: string, store: DocumentStore): Promise<string> {
  const { text, files, pictures } = parseAttachedMessage(content)
  const kept: AttachedFile[] = []
  let moved = false
  for (const file of files) {
    if (file.document || !isLongAttachment(file, kept)) { kept.push(file); continue }
    const whole = file.text.slice(0, LONG_FILE_MAX_CHARS)
    kept.push({ name: cleanName(file.name), text: '', document: { id: await store.add(sessionId, whole), chars: whole.length } })
    moved = true
  }
  return moved ? composeAttachedMessage(text, kept, pictures) : content
}
