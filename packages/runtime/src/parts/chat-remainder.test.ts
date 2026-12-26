import { describe, expect, it } from 'vitest'
import { parseUndoActionCommand, planUndo } from './undo-requests'
import { draftToAnswer, emptyDraft, formatAskQuestions, formatAskResponse, orderedOptions } from './ask-answers'
import { createErrorClassifier } from './error-classes'
import { EMPTY_FRAGMENTS, FRAGMENT_SLOT_CAP, PROTECTED_BASE_PARAGRAPH, loadInstructionFragments, parseFragments, withInstructionFragments } from './instruction-fragments'
import { createUserUrlRegistry } from './user-urls'
import { createJsonlLogger } from './jsonl-log'
import { executeReminderToolWith, REMINDER_TOOLS } from './reminder-tools'
import { createProxyWebTools } from './proxy-web-tools'
import type { ReminderStore } from '../reminders/reminder-store'

describe('undo requests', () => {
  it('lists with no argument and stages the first id', () => {
    expect(parseUndoActionCommand([])).toEqual({ kind: 'list' })
    expect(parseUndoActionCommand(['a1', 'b'])).toEqual({ kind: 'stage', id: 'a1' })
  })
  it('knows an empty transcript, a pending approval and a finished turn', () => {
    expect(planUndo([])).toEqual({ nothingToUndo: true })
    expect(planUndo([{ role: 'user' }])).toEqual({ nothingToUndo: false, wasPendingApproval: true })
    expect(planUndo([{ role: 'user' }, { role: 'assistant' }])).toEqual({ nothingToUndo: false, wasPendingApproval: false })
  })
})

describe('ask answers', () => {
  const q = { id: 'q1', question: 'Which?', options: [{ label: 'A' }, { label: 'B', description: 'the second', recommended: true }, { label: 'C' }] }
  it('lists the recommended option first and keeps the rest in order', () => {
    expect(orderedOptions(q).map((o) => o.label)).toEqual(['B', 'A', 'C'])
    expect(orderedOptions({})).toEqual([])
  })
  it('collapses a draft to the answer that is sent, or nothing while unanswered', () => {
    expect(draftToAnswer('q1', emptyDraft())).toBeNull()
    expect(draftToAnswer('q1', { ...emptyDraft(), freeText: ' hi ' })).toEqual({ questionId: 'q1', kind: 'free_text', freeText: 'hi' })
    expect(draftToAnswer('q1', { ...emptyDraft(), selectedLabels: ['A'] })).toEqual({ questionId: 'q1', kind: 'selected', selectedLabels: ['A'] })
    expect(draftToAnswer('q1', { ...emptyDraft(), selectedLabels: ['A'], editText: ' n ' })).toEqual({ questionId: 'q1', kind: 'selected_with_edit', selectedLabels: ['A'], editText: 'n' })
    expect(draftToAnswer('q1', { ...emptyDraft(), selectedLabels: ['A'], editText: 'n', showEdit: false })).toEqual({ questionId: 'q1', kind: 'selected', selectedLabels: ['A'] })
  })
  it('writes questions with numbered options and answers beside their question', () => {
    expect(formatAskQuestions([q])).toBe('QUESTION: Which?\n  1. A\n  2. B — the second\n  3. C')
    expect(formatAskResponse([q], { answers: [{ questionId: 'q1', kind: 'selected_with_edit', selectedLabels: ['A'], editText: 'x' }, { questionId: 'zz', kind: 'free_text', freeText: 'y' }] })).toBe('Which?: A (note: x)\nzz: y')
  })
})

describe('error classes', () => {
  const classify = createErrorClassifier({ directApiBackends: ['anthropic'], missingCommand: 'no cmd', proxyRejected: 'rej', proxyUnavailable: 'unav', proxyError: 'err', proxyUnreachable: 'unreach' })
  const flow = (status: number) => Object.assign(new Error('x'), { name: 'FlowExecutionError', cause: { status } })
  it('tells a missing command from a failed file read', () => {
    expect(classify(Object.assign(new Error('x'), { code: 'ENOENT', syscall: 'spawn claude' }))).toEqual({ message: 'no cmd', retryable: false })
    expect(classify(Object.assign(new Error('x'), { code: 'ENOENT', syscall: 'open' })).message).toMatch(/^Something went wrong/)
  })
  it('words a bad key for a direct backend and a bad token for the proxy', () => {
    expect(classify(flow(401), 'anthropic')).toEqual({ message: 'The anthropic API rejected the request — check your apiKey.', retryable: true })
    expect(classify(flow(403), 'proxy')).toEqual({ message: 'rej', retryable: true })
    expect(classify(flow(503))).toEqual({ message: 'unav', retryable: true })
    expect(classify(flow(400))).toEqual({ message: 'err', retryable: true })
  })
  it('recognises an unreachable host and cuts a long fallback detail', () => {
    expect(classify(new TypeError('fetch failed'), 'anthropic').message).toMatch(/Couldn't reach the anthropic API/)
    expect(classify(new TypeError('Failed to fetch'))).toEqual({ message: 'unreach', retryable: true })
    expect(classify(new Error('z'.repeat(400))).message).toBe(`Something went wrong (${'z'.repeat(300)}…). Try again in a moment.`)
    expect(classify('nope').message).toBe('Something went wrong. Try again in a moment.')
  })
})

describe('instruction fragments', () => {
  it('passes the prompt through unchanged with no slot and adds a protected block with one', () => {
    expect(withInstructionFragments('P', EMPTY_FRAGMENTS, 'tool_use')).toBe('P')
    const f = parseFragments({ version: 'v 1!', slots: { tool_use: 'use [x] tools', plan_step: 7 } })
    expect(f).toEqual({ version: 'v1', slots: { tool_use: 'use x tools' } })
    expect(withInstructionFragments('P', f, 'tool_use')).toBe(`P\n\n[Advisor hint for tool use: use x tools ${PROTECTED_BASE_PARAGRAPH}]`)
    expect(withInstructionFragments('P', f, 'plan_step')).toBe('P')
  })
  it('caps a slot, drops a pasted base paragraph and gives the empty set for junk or a failing loader', async () => {
    expect(parseFragments({ slots: { verification: 'a'.repeat(FRAGMENT_SLOT_CAP + 50) } }).slots.verification).toHaveLength(FRAGMENT_SLOT_CAP)
    expect(parseFragments({ slots: { verification: `${PROTECTED_BASE_PARAGRAPH}` } })).toBe(EMPTY_FRAGMENTS)
    expect(await loadInstructionFragments(() => { throw new Error('x') })).toBe(EMPTY_FRAGMENTS)
    expect(await loadInstructionFragments(undefined)).toBe(EMPTY_FRAGMENTS)
  })
})

describe('user urls', () => {
  it('remembers typed http(s) addresses without trailing punctuation and keeps the newest', () => {
    const r = createUserUrlRegistry(2)
    r.remember('see (https://a.test/x), and HTTP://b.test/y. ftp://c.test/z')
    expect(r.has('https://a.test/x')).toBe(true)
    expect(r.has('http://b.test/y')).toBe(true)
    expect(r.has('ftp://c.test/z')).toBe(false)
    r.remember('https://d.test/')
    expect(r.has('https://a.test/x')).toBe(false)
    expect(r.has('https://d.test/')).toBe(true)
    r.clear()
    expect(r.has('https://d.test/')).toBe(false)
  })
})

describe('jsonl log', () => {
  it('writes a line per event, makes the folder and restricts once, and never throws', () => {
    const calls: string[] = []
    const log = createJsonlLogger({ makePrivateFolder: (p) => calls.push(`dir ${p}`), append: (p, t) => calls.push(`add ${p} ${t.trimEnd()}`), restrict: (p) => calls.push(`chmod ${p}`) }, '/a/b/log.jsonl', { now: () => new Date('2026-01-01T00:00:00Z') })
    log({ sessionId: 's', kind: 'k', content: 'c' })
    log({ sessionId: 's', kind: 'k2', content: 'c2' })
    expect(calls).toEqual(['dir /a/b', 'add /a/b/log.jsonl {"at":"2026-01-01T00:00:00.000Z","sessionId":"s","kind":"k","content":"c"}', 'chmod /a/b/log.jsonl', 'add /a/b/log.jsonl {"at":"2026-01-01T00:00:00.000Z","sessionId":"s","kind":"k2","content":"c2"}'])
    const errors: unknown[] = []
    createJsonlLogger({ makePrivateFolder: () => { throw new Error('no') }, append: () => undefined, restrict: () => undefined }, 'x.jsonl', { onError: (e) => errors.push(e) })({ sessionId: 's', kind: 'k', content: 'c' })
    expect(errors).toHaveLength(1)
  })
})

describe('reminder tools', () => {
  const made: string[] = []
  const store = { create: async (t: string) => { made.push(t); return { id: '1', rawText: t, done: false } }, list: async () => made.map((t) => ({ id: '1', rawText: t, done: false })) } as unknown as ReminderStore
  it('declares two tools', () => expect(REMINDER_TOOLS.map((t) => t.name)).toEqual(['create_reminder', 'list_reminders']))
  it('creates a reminder and lists', async () => {
    expect(await executeReminderToolWith(store, 'list_reminders', {})).toBe('No reminders yet.')
    expect(await executeReminderToolWith(store, 'create_reminder', { text: 'call Ann' })).toBe('Reminder created: "call Ann" (id 1).')
    expect(await executeReminderToolWith(store, 'create_reminder', { text: 'menu' })).toMatch(/^Reminder created/)
    expect(await executeReminderToolWith(store, 'list_reminders', {})).toBe('- call Ann\n- menu')
    await expect(executeReminderToolWith(store, 'nope', {})).rejects.toThrow('Unknown reminder tool: nope')
  })
})

describe('proxy web tools', () => {
  it('refuses an address that is neither found by search nor typed, and grants one that was typed', async () => {
    const calls: string[] = []
    const real = globalThis.fetch
    globalThis.fetch = (async (url: string, init: { body: string }) => {
      calls.push(`${url} ${init.body}`)
      const body = url.endsWith('/web/search') ? { results: [{ title: 't', url: 'https://f.test/', snippet: 's', fetchTag: 'tag1' }] } : url.endsWith('/web/grant') ? { fetchTag: 'tag2' } : { text: 'page', finalUrl: 'x', truncated: false }
      return { ok: true, status: 200, json: async () => body }
    }) as unknown as typeof fetch
    try {
      const tools = createProxyWebTools({ proxyUrl: 'http://p', authToken: 'k' }, (u) => u === 'https://typed.test/')
      expect(await tools.search('q')).toEqual([{ title: 't', url: 'https://f.test/', snippet: 's' }])
      expect(await (await tools.fetchImpl('https://f.test/')).text()).toBe('page')
      await expect(tools.fetchImpl('https://made-up.test/')).rejects.toThrow(/neither returned by web_search nor typed/)
      await tools.fetchImpl('https://typed.test/')
      expect(calls).toContain('http://p/web/grant {"url":"https://typed.test/"}')
      expect(calls).toContain('http://p/web/fetch {"url":"https://f.test/","fetchTag":"tag1"}')
      expect(await tools.dns('x')).toEqual(['203.0.113.1'])
    } finally {
      globalThis.fetch = real
    }
  })
})

describe('error classes: what the service said', () => {
  const classify = createErrorClassifier({ directApiBackends: ['anthropic'], missingCommand: 'no cmd', proxyRejected: 'rej', proxyUnavailable: 'unav', proxyError: 'err.', proxyUnreachable: 'unreach' })
  const refused = (message: string, cause: unknown): Error => Object.assign(new Error(message), { name: 'FlowExecutionError', cause })
  it('keeps the service\'s words for a refused request', () => {
    expect(classify(refused('The model service refused the request (HTTP 400). The service said: model not found', { status: 400 }), 'proxy').message).toBe('err. The service said: model not found')
    expect(classify(refused('The model service refused the request (HTTP 402). The service said: no credit', { status: 402 }), 'anthropic').message).toContain('no credit')
  })
  it('shows an unreadable answer in its own words', () => {
    expect(classify(refused('The model service sent an answer that could not be read.', { unreadable: true }), 'proxy').message).toBe('The model service sent an answer that could not be read.')
  })
})

describe('error classes: full storage', () => {
  const classify = createErrorClassifier({ directApiBackends: [], missingCommand: 'no cmd', proxyRejected: 'rej', proxyUnavailable: 'unav', proxyError: 'err', proxyUnreachable: 'unreach' })
  it('says the storage is full, also when a wrapping error only names it', () => {
    expect(classify(Object.assign(new Error('full |  QuotaExceededError: full'), { name: 'AbortError' })).message).toMatch(/storage .* is full/)
    expect(classify(Object.assign(new Error('x'), { name: 'QuotaExceededError' })).message).toMatch(/storage .* is full/)
  })
})
