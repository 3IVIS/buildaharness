// What a design's `transcript` becomes: src/transcript.ts (the conversation kept per session with a searchable index of its messages, over the
// shared `parts.transcript_index`; its `history` is the port the turn's guard loads and saves the conversation through) and
// test/transcript.test.ts. The store is a port: a memory adapter (get, set, search). Nothing is written for a design that has no `transcript`.
import type { AppDesign } from '@buildaharness/flow-spec/design'
import { RT, assemble, type SectionFile, type, value } from './section-support.js'
import { Lines, str } from './text.js'

export function transcriptFile(d: Pick<AppDesign, 'transcript'>, header: string): string {
  const t = d.transcript!
  const code = new Lines()
  code.push(`/** What the design says about the conversation: the records store that holds it. */`, `export const TRANSCRIPT = { store: ${str(t.store)} } as const`, '')
  code.push(
    '/** What the app gives the transcript: where the conversation and its index are kept. */',
    'export interface TranscriptPorts {',
    '  memory: MemoryAdapter',
    '  /** The time written on an index entry (ISO). Default: now. */',
    '  now?: () => string',
    '  /** Called with an error that is swallowed: an index that cannot be written, a search that fails. */',
    "  onError?: (where: 'index' | 'search' | 'backfill', err: unknown) => void",
    '}',
    '',
  )
  code.block('export function createTranscript(ports: TranscriptPorts) {', () => {
    code.push('const options = { ...(ports.now ? { now: ports.now } : {}), ...(ports.onError ? { onError: ports.onError } : {}) }')
    code.push('const load = async (sessionId: string): Promise<ChatMessage[]> => ((await ports.memory.get(transcriptKey(sessionId))) as ChatMessage[] | undefined) ?? []')
    code.block('return {', () => {
      code.push(
        '/** The conversation of a session, oldest first. */',
        'load,',
        '/** Adds a message and indexes it (`transcript-msg:<session>:<n>`); an index that cannot be written never loses the message. */',
        "append: (sessionId: string, message: { role: 'user' | 'assistant'; content: string }): Promise<void> => appendIndexedMessage(ports.memory, sessionId, message, options),",
        '/** Ranked search over every indexed message of every session. */',
        'search: (query: string, topK = 10): Promise<TranscriptHit[]> => searchIndexedMessages(ports.memory, query, topK, options),',
      )
      if (t.backfill) code.push('/** Indexes the conversations kept before the index existed, once per store; do not wait for it in a turn. */', 'backfill: (): Promise<void> => backfillMessageIndex(ports.memory, options),')
      code.push('/** The conversation port of the turn\'s guard (`guard.history`). */')
      code.block('history: {', () => {
        code.push('load,')
        code.push(
          '/**',
          ' * Messages added after the ones already kept are appended and indexed; a conversation that is not an extension of the kept one (a fold) replaces it',
          ' * and its summary is not indexed (the index holds what was said, and what a fold dropped stays findable).',
          ' */',
        )
        code.block('async save(sessionId: string, messages: ChatMessage[]): Promise<void> {', () => {
          code.push(
            'const kept = await load(sessionId)',
            'const extends_ = messages.length >= kept.length && kept.every((m, i) => m.role === messages[i]!.role && m.content === messages[i]!.content)',
            'if (!extends_) return ports.memory.set(transcriptKey(sessionId), messages)',
            "for (const m of messages.slice(kept.length)) if (m.role === 'user' || m.role === 'assistant') await appendIndexedMessage(ports.memory, sessionId, { role: m.role, content: m.content }, options)",
          )
        }, '},')
      }, '},')
    }, '}')
  })
  code.blank()
  code.push('export type Transcript = ReturnType<typeof createTranscript>')
  return assemble(header, code.toString(), [
    value(RT, 'appendIndexedMessage'), value(RT, 'searchIndexedMessages'), value(RT, 'backfillMessageIndex'), value(RT, 'transcriptKey'),
    type(RT, 'ChatMessage'), type(RT, 'MemoryAdapter'), type(RT, 'TranscriptHit'),
  ])
}

export function transcriptTestFile(d: Pick<AppDesign, 'transcript'>, header: string): string {
  const t = d.transcript!
  const code = new Lines()
  code.block(`describe(${str('transcript')}, () => {`, () => {
    code.block("it('a message is kept and indexed under transcript-msg:<session>:<n>, and a search finds it', async () => {", () => {
      code.push(
        'const memory = new InMemoryAdapter()',
        "const transcript = createTranscript({ memory, now: () => '2026-01-01T00:00:00.000Z' })",
        "await transcript.append('s', { role: 'user', content: 'my dentist appointment is on Friday' })",
        "await transcript.append('s', { role: 'assistant', content: 'Noted.' })",
        "expect(await transcript.load('s')).toHaveLength(2)",
        "expect(await memory.get('transcript-msg:s:1')).toEqual({ sessionId: 's', role: 'assistant', content: 'Noted.', at: '2026-01-01T00:00:00.000Z' })",
        "expect(await memory.get('transcript-msg-count:s')).toBe(2)",
        "expect((await transcript.search('dentist')).map((h) => h.content)).toEqual(['my dentist appointment is on Friday'])",
      )
    }, '})')
    code.blank()
    code.block("it('the guard saves an extension of the conversation as new indexed messages, and a fold replaces it without indexing the summary', async () => {", () => {
      code.push(
        'const memory = new InMemoryAdapter()',
        'const { history } = createTranscript({ memory })',
        "await history.save('s', [{ role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }])",
        "await history.save('s', [{ role: 'user', content: 'one' }, { role: 'assistant', content: 'two' }, { role: 'user', content: 'three' }, { role: 'assistant', content: 'four' }])",
        "expect(await memory.get('transcript-msg-count:s')).toBe(4)",
        "await history.save('s', [{ role: 'assistant', content: '[Earlier conversation summary]\\nx' }, { role: 'user', content: 'three' }, { role: 'assistant', content: 'four' }])",
        "expect(await history.load('s')).toHaveLength(3)",
        "expect(await memory.get('transcript-msg-count:s')).toBe(4)",
      )
    }, '})')
    if (t.backfill) {
      code.blank()
      code.block("it('conversations kept before the index existed are indexed once', async () => {", () => {
        code.push(
          'const memory = new InMemoryAdapter()',
          "await memory.set('transcript:old', [{ role: 'user', content: 'older words' }])",
          'await createTranscript({ memory }).backfill()',
          "expect(await memory.get('transcript-msg:old:0')).toMatchObject({ content: 'older words' })",
        )
      }, '})')
    }
  }, '})')
  return assemble(header, code.toString(), [value('../src/transcript.js', 'createTranscript'), value('vitest', 'describe'), value('vitest', 'expect'), value('vitest', 'it'), value(RT, 'InMemoryAdapter')])
}

/** The files of a design's transcript; none for a design without. */
export function transcriptFiles(d: AppDesign, header: string): SectionFile[] {
  if (!d.transcript) return []
  return [
    { path: 'src/transcript.ts', content: transcriptFile(d, header) },
    { path: 'test/transcript.test.ts', content: transcriptTestFile(d, header) },
  ]
}
