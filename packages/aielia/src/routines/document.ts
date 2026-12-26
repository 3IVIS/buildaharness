import { escapeMarkdownText, recurrenceWords } from '@buildaharness/runtime'
import type { Routine } from './model.js'
import { routineStepCards } from './step-cards.js'

const oneLine = (text: string): string => escapeMarkdownText(text.replace(/\s*\n\s*/g, ' ')).trim()
const money = (value: number | undefined): string => (value === undefined ? 'no cap' : `$${value.toFixed(2)}`)

/** Routines as a document to read (PDF, Word, web page): when each runs, its limits and its steps. JSON is what another copy imports. */
export function routineDocumentMarkdown(routines: readonly Routine[]): string {
  const out: string[] = []
  for (const routine of routines) {
    out.push(`# ${oneLine(routine.name) || 'Untitled routine'}`, '')
    if (routine.description) out.push(oneLine(routine.description), '')
    out.push(`- **Runs:** ${recurrenceWords(routine.schedule.rule)}`, `- **Limits:** ${money(routine.limits.perRunUsd)} a run, ${money(routine.limits.perDayUsd)} a day, ${routine.limits.runMinutes} minutes`, `- **Switched:** ${routine.on ? 'on' : 'off'}`, '', '## Steps', '')
    const cards = routineStepCards(routine)
    for (const card of cards) {
      const notes = [card.condition, card.asksFirst ? 'asks first' : undefined, card.leaves].filter(Boolean).join('; ')
      out.push(`${card.number}. **${oneLine(card.title)}**${card.detail ? `: ${oneLine(card.detail)}` : ''}${notes ? ` *(${oneLine(notes)})*` : ''}`)
    }
    if (cards.length === 0) out.push('No steps yet.')
    out.push('')
  }
  return `${out.join('\n').trim()}\n`
}
