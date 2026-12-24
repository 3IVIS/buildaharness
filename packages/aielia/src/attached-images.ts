// Pictures attached to a chat message. The message keeps only a line naming each one (attachments.ts), so the transcript, search and export
// stay text; the bytes are kept beside it in the memory store and are put on the message only when it is sent to a model that reads pictures.
import type { ChatImage, ChatMessage, ILLMClient, MemoryAdapter } from '@buildaharness/runtime'
import { defaultModelForBackend } from '@buildaharness/runtime'
import { parseAttachedMessage } from './attachments.js'

export const ACCEPTED_PICTURE_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp']

// OpenAI's families that read pictures; the small reasoning models (o1-mini, o3-mini) do not.
const OPENAI_WITH_PICTURES = /^(gpt-4o|gpt-4\.1|gpt-4\.5|gpt-4-turbo|gpt-5|chatgpt-4o|o4|o1(-2|$)|o3(-2|-pro|$))/

/**
 * Whether the chosen model is known to read pictures. Judged by the model's id, so an unknown one (a local server's, DeepSeek's) counts as
 * not reading them: a picture sent to such a model makes the whole request fail. The Claude command line takes text only.
 */
export function modelAcceptsImages(backend: string, model: string | undefined): boolean {
  const id = model || defaultModelForBackend(backend) || ''
  if (backend === 'anthropic') return true
  if (backend === 'proxy') return id.startsWith('claude-') || OPENAI_WITH_PICTURES.test(id)
  if (backend === 'openai') return OPENAI_WITH_PICTURES.test(id)
  if (backend === 'openrouter') {
    const [vendor, name = ''] = id.split('/')
    return (vendor === 'anthropic' && name.startsWith('claude-')) || (vendor === 'google' && name.startsWith('gemini-')) || (vendor === 'openai' && OPENAI_WITH_PICTURES.test(name))
  }
  return false
}

const KEY = 'picture:'

/** Where the bytes are kept. An id begins with its conversation's, so a deleted conversation takes its pictures with it. */
export class PictureStore {
  constructor(private readonly memory: MemoryAdapter) {}

  async add(sessionId: string, image: ChatImage): Promise<string> {
    const id = `${sessionId}.${crypto.randomUUID().slice(0, 8)}`
    await this.memory.set(`${KEY}${id}`, image)
    return id
  }

  async get(id: string): Promise<ChatImage | undefined> {
    return (await this.memory.get(`${KEY}${id}`)) as ChatImage | undefined
  }

  async removeSession(sessionId: string): Promise<void> {
    for (const hit of await this.memory.search('', Number.MAX_SAFE_INTEGER, 0)) {
      if (typeof hit.key === 'string' && hit.key.startsWith(`${KEY}${sessionId}.`)) await this.memory.delete(hit.key)
    }
  }
}

async function withPictures(messages: ChatMessage[], store: PictureStore): Promise<ChatMessage[]> {
  return Promise.all(messages.map(async (m) => {
    if (m.role !== 'user') return m
    const { pictures } = parseAttachedMessage(m.content)
    if (!pictures) return m
    const images = (await Promise.all(pictures.map((p) => store.get(p.id)))).filter((i): i is ChatImage => i !== undefined)
    return images.length > 0 ? { ...m, images } : m
  }))
}

/** `client`, with the pictures of any user message it is given put on that message. It is still the same kind of client to whoever asks. */
export function withAttachedImages(client: ILLMClient, store: PictureStore): ILLMClient {
  const sending: ILLMClient = {
    async *callChat(messages, options) { yield* client.callChat(await withPictures(messages, store), options) },
    callChatSync: async (messages, options) => client.callChatSync(await withPictures(messages, store), options),
    callChatStructured: async (messages, tools, options) => client.callChatStructured(await withPictures(messages, store), tools, options),
  }
  return Object.assign(Object.create(client) as ILLMClient, sending)
}
