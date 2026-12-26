import { parseAttachedMessage } from '@buildaharness/aielia'

/** A conversation as a document to read (PDF, Word, web page): who spoke, then what was said. Attached files are named, not copied in. */
export function conversationDocument(transcript: readonly { role: string; content: string }[]): string {
  const turns = transcript.filter((m) => m.role === 'user' || m.role === 'assistant').map((m) => {
    if (m.role === 'assistant') return `**Aielia:**\n\n${m.content}`
    const sent = parseAttachedMessage(m.content)
    const attached = [...sent.files, ...(sent.pictures ?? [])].map((f) => f.name)
    return `**You:**\n\n${sent.text}${attached.length > 0 ? `\n\n*Attached: ${attached.join(', ')}*` : ''}`
  })
  return `${turns.join('\n\n')}\n`
}
