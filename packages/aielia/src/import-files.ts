// Reading back what Aielia saved: a conversation from its Markdown file, and memory from its JSON export. Pure: a surface reads the file and
// hands the text over. Both files are the person's to edit, so everything is checked and capped, and nothing is stored here.
import type { ReminderRecord } from '@buildaharness/runtime'
import type { UserFact, FactSource } from './fact-extraction.js'
import type { PendingFact } from './memory-service.js'

/** The most messages, facts and reminders one file may bring in, and the longest a fact or reminder may be. */
export const IMPORT_LIMITS = { messages: 2000, facts: 500, reminders: 500, text: 500 } as const

const SPEAKERS = [['**You:**', 'user'], ['**Assistant:**', 'assistant'], ['**Aielia:**', 'assistant']] as const

export interface ImportedMessage {
  role: 'user' | 'assistant'
  content: string
}

/** The messages of a conversation saved as Markdown (the app's Markdown file, or the command line's /export). */
export function parseConversationImport(text: string): { ok: true; messages: ImportedMessage[] } | { ok: false; reason: string } {
  const messages: Array<{ role: 'user' | 'assistant'; lines: string[] }> = []
  for (const line of text.replace(/^\uFEFF/, '').split('\r\n').join('\n').split('\n')) {
    const speaker = SPEAKERS.find(([mark]) => line.startsWith(mark))
    if (speaker) messages.push({ role: speaker[1], lines: [line.slice(speaker[0].length).trimStart()] })
    // Anything before the first speaker is the file's heading or note, not part of the conversation.
    else messages[messages.length - 1]?.lines.push(line)
  }
  const out = messages.map((m) => ({ role: m.role, content: m.lines.join('\n').trim() })).filter((m) => m.content)
  if (out.length === 0) return { ok: false, reason: 'That file is not a saved conversation. Choose a conversation you saved as Markdown.' }
  if (out.length > IMPORT_LIMITS.messages) return { ok: false, reason: `That conversation is too long to import (more than ${IMPORT_LIMITS.messages} messages).` }
  return { ok: true, messages: out }
}

export interface MemoryImport {
  /** Saved facts: the ones the file marks as kept across chats. */
  facts: UserFact[]
  /** Facts that were still waiting for a yes; they wait again. */
  pending: PendingFact[]
  /** Reminders not yet done. */
  reminders: Array<Pick<ReminderRecord, 'rawText' | 'dueAt'>>
}

const SOURCES: readonly FactSource[] = ['user_asserted', 'model_inferred', 'observed', 'externally_verified']

const CONFIDENCES = ['high', 'medium', 'low'] as const
const ORIGINS = ['user', 'agent', 'tool', 'web'] as const

const record = (value: unknown): Record<string, unknown> => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(record) : [])
const words = (value: unknown): string => (typeof value === 'string' && value.length <= IMPORT_LIMITS.text ? value.trim() : '')

function fact(raw: Record<string, unknown>, durable: boolean): UserFact | undefined {
  const text = words(raw['text'])
  if (!text) return undefined
  const out: UserFact = {
    text,
    extractedAt: words(raw['extractedAt']) || new Date(0).toISOString(),
    sourceTurn: words(raw['sourceTurn']) || 'import',
    durable,
    source: SOURCES.find((s) => s === raw['source']) ?? 'user_asserted',
  }
  // What limits where a fact is shown and how far it is trusted comes back with it: without these a project's fact would be shown
  // everywhere, and a web claim or a flagged one would read as the person's own word.
  for (const name of ['project', 'key', 'supersedes', 'category', 'evidence'] as const) {
    if (words(raw[name])) Object.assign(out, { [name]: words(raw[name]) })
  }
  const confidence = CONFIDENCES.find((c) => c === raw['confidence'])
  if (confidence) out.confidence = confidence
  if (raw['origin'] !== undefined) out.origin = ORIGINS.find((o) => o === raw['origin']) ?? 'tool'
  if (raw['flagged'] === true) out.flagged = true
  return out
}

/** A memory export, reduced to what can be brought back: saved facts, waiting facts and open reminders. */
export function parseMemoryImport(text: string): { ok: true; data: MemoryImport } | { ok: false; reason: string } {
  const bad = { ok: false as const, reason: 'That file is not an Aielia memory export. Choose the file made by "Export memory".' }
  let raw: Record<string, unknown>
  try { raw = record(JSON.parse(text)) } catch { return bad }
  if (!Array.isArray(raw['facts']) || !Array.isArray(raw['reminders'])) return bad
  const facts = list(raw['facts']).filter((f) => f['durable'] === true).flatMap((f) => fact(f, true) ?? []).slice(0, IMPORT_LIMITS.facts)
  // A proposal to retire a saved fact is not brought back: read as an ordinary waiting fact, a yes would add it instead.
  const pending = list(raw['pending']).filter((f) => f['proposedOp'] !== 'retire').flatMap((f) => {
    const read = fact(f, false)
    return read ? [{ ...read, category: words(f['category']) || 'other', ...(f['previouslyRejected'] === true ? { previouslyRejected: true } : {}) } as PendingFact] : []
  }).slice(0, IMPORT_LIMITS.facts)
  const reminders = list(raw['reminders']).filter((r) => r['done'] !== true && words(r['rawText']))
    .map((r) => ({ rawText: words(r['rawText']), dueAt: typeof r['dueAt'] === 'string' && !Number.isNaN(Date.parse(r['dueAt'])) ? r['dueAt'] : null }))
    .slice(0, IMPORT_LIMITS.reminders)
  return { ok: true, data: { facts, pending, reminders } }
}
