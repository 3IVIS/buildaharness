import {
  UNTRUSTED_CONTENT_PROMPT,
  documentJudgeParts,
  type DocumentFolder,
  type DocumentRef,
  type JudgeSpec,
} from '@buildaharness/runtime'
import { z } from 'zod'

/** The instructions of the judgement, as in the design (design/doc-triage.app.json, judgements.needs_action.system). */
export const PROMPT =
  "You review documents for a person who wants to know which of them need action from them. " +
  "Each document is shown as \"Document: <path>\" followed by its text. " +
  "For every document, say whether the person has to do something (reply, pay, sign, decide, attend, follow up) and why, in one short sentence. " +
  "Give the due date as the document writes it when there is one. " +
  "Answer with JSON only, no other text: {\"judged\": [{\"documentId\": \"<the path exactly as shown after Document:>\", \"needsAction\": true or false, \"reason\": \"<one sentence>\", \"due\": \"<date as written>\"}]}. " +
  "Give one entry for each document, in any order, and leave out \"due\" when there is none."

/** What the design says about the judgement besides its prompt. */
export const NEEDS_ACTION = { listKey: 'judged', batchSize: 10, maxTokens: 2048, temperature: 0 } as const

/** One answer entry. A bad entry loses only itself. */
export const Entry = z.object({
  documentId: z.string(),
  needsAction: z.boolean(),
  reason: z.string(),
  due: z.string().optional(),
})
export type Entry = z.infer<typeof Entry>

/** What is kept for a document. The model's words are cut, so a long answer cannot fill the store. */
export interface Verdict {
  documentId: string
  needsAction: boolean
  reason: string
  due?: string
}

/**
 * The model is shown a document's name escaped (`escapeFileName`: hidden characters as \u{..}, a backslash doubled), and
 * answers with the name as it saw it. Reading it back gives the real name, so the answer is matched to the right file.
 */
export function unescapeFileName(shown: string): string {
  return shown.replace(/\\\\|\\u\{([0-9a-f]+)\}/g, (_match, hex?: string) => (hex ? String.fromCodePoint(Number.parseInt(hex, 16)) : '\\'))
}

export function needsAction(folder: DocumentFolder): JudgeSpec<DocumentRef, Entry, Verdict> {
  return {
    // id, basis (the size, so an edited file is judged again) and render (the permission gate, then the wrapped text)
    ...documentJudgeParts(folder),
    system: `${PROMPT}\n\n${UNTRUSTED_CONTENT_PROMPT}`,
    listKey: NEEDS_ACTION.listKey,
    entry: Entry,
    entryId: (entry) => unescapeFileName(entry.documentId),
    toRecord: (entry, item) => ({
      documentId: item.id,
      needsAction: entry.needsAction,
      reason: entry.reason.slice(0, 500),
      ...(entry.due ? { due: entry.due.slice(0, 100) } : {}),
    }),
  }
}
