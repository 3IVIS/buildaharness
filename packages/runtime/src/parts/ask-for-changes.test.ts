import { describe, it, expect, vi } from 'vitest'
import type { ChatMessage, ILLMClient, LLMStructuredResponse } from '../llm-client'
import { applyProposal, askForChanges, ANSWER_UNREADABLE, type AskForChanges } from './ask-and-apply'
import { createAskClarification } from './ask-clarification'
import { adapterLogStore, createChangeLog } from './change-log'
import { createOperationBatch } from './operation-batch'
import { InMemoryAdapter } from '../memory/in-memory'

interface Book {
  title: string
  shelf: string
}
type Move = { id: string; shelf: string }
type Answer = { moves: Move[]; ask?: string }

class Scripted {
  inputs: string[] = []
  constructor(private readonly replies: (string | Error)[]) {}
  callChatStructured = async (messages: ChatMessage[]): Promise<LLMStructuredResponse> => {
    this.inputs.push(messages[messages.length - 1].content as string)
    const reply = this.replies[this.inputs.length - 1]
    if (reply instanceof Error) throw reply
    return { content: reply ?? '' }
  }
}

const moves = (...list: Move[]) => JSON.stringify({ moves: list })

function library(replies: (string | Error)[]) {
  const books = new Map<string, Book>([['a', { title: 'Atlas', shelf: 'low' }], ['b', { title: 'Bees', shelf: 'low' }]])
  const log = createChangeLog<Book>({
    kind: 'book',
    store: adapterLogStore(new InMemoryAdapter(), { prefix: 'log:', retain: 100 }),
    subject: {
      read: async (id) => structuredClone(books.get(id) ?? null),
      write: async (changes) =>
        changes.map(({ id, to }) => {
          if (to === null) books.delete(id)
          else books.set(id, structuredClone(to))
          return { id }
        }),
      same: (x, y) => JSON.stringify(x) === JSON.stringify(y),
    },
  })
  const batch = createOperationBatch<Book, Move>({
    log,
    read: async () => ({ items: [...books].map(([id, state]) => ({ id, state })) }),
    rules: {
      apply(draft, op) {
        const book = draft.get(op.id)
        if (!book) return `No book ${op.id}.`
        draft.set(op.id, { ...book, shelf: op.shelf })
      },
    },
  })
  const client = new Scripted(replies)
  const request: AskForChanges<Answer, Move, Book> = {
    client: client as unknown as ILLMClient,
    callType: 'shelve',
    system: 'S',
    input: 'Put them up high.',
    schema: { type: 'object' },
    read: (parsed) => (Array.isArray((parsed as Answer | null)?.moves) ? (parsed as Answer) : undefined),
    operations: (answer) => answer.moves,
    questions: (answer) => (answer.ask ? [{ id: 'q1', question: answer.ask, type: 'free_text' } as never] : []),
    batch,
    mode: 'apply',
    label: 'Move books',
    describe: (ops) => `Moved ${ops.map((o) => o.id).join(', ')}.`,
    confirmed: true,
  }
  return { books, batch, client, request }
}

describe('askForChanges', () => {
  it('applies the operations and words the line from them', async () => {
    const { books, batch, request } = library([moves({ id: 'a', shelf: 'high' })])
    const result = await askForChanges(request)
    expect(result).toMatchObject({ status: 'applied', line: 'Moved a.' })
    expect(books.get('a')?.shelf).toBe('high')
    if (result.status === 'applied') await batch.undo(result.record.actionId)
    expect(books.get('a')?.shelf).toBe('low')
  })

  it('proposes without writing, then applies what was accepted', async () => {
    const { books, batch, request } = library([moves({ id: 'b', shelf: 'high' })])
    const result = await askForChanges({ ...request, mode: 'propose' })
    expect(books.get('b')?.shelf).toBe('low')
    if (result.status !== 'proposed') throw new Error(result.status)
    const applied = await applyProposal(batch, result.proposal, { label: 'Move', describe: request.describe, confirmed: true })
    expect(applied.status).toBe('applied')
    expect(books.get('b')?.shelf).toBe('high')
  })

  it('sends the reasons back once, and applies the corrected answer', async () => {
    const { books, client, request } = library([moves({ id: 'a', shelf: 'high' }, { id: 'z', shelf: 'high' }), moves({ id: 'b', shelf: 'high' })])
    expect((await askForChanges(request)).status).toBe('applied')
    expect(client.inputs).toHaveLength(2)
    expect(client.inputs[1]).toContain('No book z.')
    // Nothing of the refused batch was written.
    expect(books.get('a')?.shelf).toBe('low')
    expect(books.get('b')?.shelf).toBe('high')
  })

  it('stops after the second refusal and changes nothing', async () => {
    const bad = moves({ id: 'z', shelf: 'high' })
    const { books, client, request } = library([bad, bad, moves({ id: 'a', shelf: 'high' })])
    expect(await askForChanges(request)).toMatchObject({ status: 'rejected', reasons: [{ index: 0, reason: 'No book z.' }] })
    expect(client.inputs).toHaveLength(2)
    expect(books.get('a')?.shelf).toBe('low')
  })

  it('retries an unreadable answer but not a failed call', async () => {
    const unreadable = library(['no', 'no'])
    expect(await askForChanges(unreadable.request)).toEqual({ status: 'failed', reason: ANSWER_UNREADABLE })
    expect(unreadable.client.inputs).toHaveLength(2)
    const down = library([new Error('down')])
    expect(await askForChanges(down.request)).toEqual({ status: 'failed', reason: 'down' })
    expect(down.client.inputs).toHaveLength(1)
  })

  it('is stale when an item changed while the model worked, and throws when stopped', async () => {
    const { books, request } = library([moves({ id: 'a', shelf: 'high' })])
    const inner = request.client.callChatStructured.bind(request.client)
    request.client.callChatStructured = async (...args: Parameters<typeof inner>) => {
      books.set('b', { title: 'Bees', shelf: 'attic' })
      return inner(...args)
    }
    expect((await askForChanges(request)).status).toBe('stale')
    expect(books.get('a')?.shelf).toBe('low')

    const stopped = library([moves({ id: 'a', shelf: 'high' })])
    const controller = new AbortController()
    controller.abort()
    await expect(askForChanges({ ...stopped.request, signal: controller.signal })).rejects.toThrow('Turn stopped')
    expect(stopped.books.get('a')?.shelf).toBe('low')
  })

  it('returns questions first, ready to be staged, and changes nothing', async () => {
    const { books, request } = library([JSON.stringify({ moves: [{ id: 'a', shelf: 'high' }], ask: 'Which shelf?' })])
    const result = await askForChanges(request)
    if (result.status !== 'questions') throw new Error(result.status)
    expect(books.get('a')?.shelf).toBe('low')

    const needsClarification = vi.fn((p: { questions: unknown[] }) => p.questions.length)
    const clarification = createAskClarification<{ riskLevel: string }, null, never, number>({
      store: new InMemoryAdapter(),
      appendUserMessage: async () => undefined,
      onEscalation: () => undefined,
      formatAnswer: () => '',
      discardPausedRun: async () => undefined,
      resumeRun: async () => 0,
      escalatedResult: () => 0,
      needsClarification,
      notPending: () => -1,
    })
    const staged = await clarification.stageAndRespond({
      sessionId: 's', transcriptKey: 't', userMessage: 'Put them up high.', questions: result.questions,
      classification: { riskLevel: 'LOW' }, activePlan: null, facts: [], draftReply: '',
    })
    expect(staged).toBe(1)
  })
})
