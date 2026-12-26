import { escapeMarkdownText } from '@buildaharness/runtime'
import type { MemoryExport } from './assistant.js'

const oneLine = (text: string): string => escapeMarkdownText(text.replace(/\s*\n\s*/g, ' ')).trim()

/** What Aielia remembers, as a document to read (PDF, Word, web page). The JSON export is the whole record; this is what a person reads. */
export function memoryDocumentMarkdown(data: Pick<MemoryExport, 'exportedAt' | 'facts' | 'reminders' | 'pending'>): string {
  const out = ['# What Aielia remembers', '', `As of ${data.exportedAt.slice(0, 10)}.`]
  const list = (title: string, lines: string[]): void => { if (lines.length > 0) out.push('', `## ${title}`, '', ...lines.map((l) => `- ${l}`)) }
  list('Facts', data.facts.map((f) => oneLine(f.text)))
  list('Waiting to be confirmed', data.pending.map((f) => oneLine(f.text)))
  list('Reminders', data.reminders.filter((r) => !r.done).map((r) => `${oneLine(r.rawText)}${r.dueAt ? ` (due ${r.dueAt.slice(0, 16).replace('T', ' ')} UTC)` : ''}`))
  if (out.length === 3) out.push('', 'Nothing is remembered yet.')
  return `${out.join('\n')}\n`
}
