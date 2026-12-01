import { judgeBatch, listDocuments, type ActionSpec, type DocumentFolder, type RecordStore } from '@buildaharness/runtime'
import { z } from 'zod'
import { NEEDS_ACTION, needsAction, type Verdict } from '../judgements/needs-action.js'

const Input = z.object({ again: z.boolean().optional() }).strict()

export interface ReviewDeps {
  folder: DocumentFolder
  judged: RecordStore<Verdict>
  /** Makes the model, and fails here, before anything is read, if it cannot be made (no key). Other actions never need one. */
  ready(): Promise<void>
  ask(system: string, user: string, signal?: AbortSignal): Promise<string>
}

/** Every outcome is kept apart: written, already done, not judged (with why), no usable answer, call failed, never asked. */
export interface ReviewResult {
  status: 'complete' | 'stopped' | 'aborted' | 'budget_exhausted' | 'spend_cap'
  written: Verdict[]
  alreadyDone: string[]
  notJudged: { id: string; reason: string }[]
  unanswered: string[]
  failed: string[]
  notAsked: string[]
  failedCalls: number
  /** What the listing left out, with why. For the person only: never sent to a model. */
  skippedPaths: { path: string; reason: string }[]
  truncated?: string
}

export function review(deps: ReviewDeps): ActionSpec<z.infer<typeof Input>, ReviewResult> {
  return {
    input: Input,
    stop: 'soft',
    takesMessages: false,
    async run({ again }, ctx) {
      await deps.ready()
      const found = await listDocuments(deps.folder)
      const result = await judgeBatch(found.documents, needsAction(deps.folder), {
        ask: deps.ask,
        store: deps.judged,
        batchSize: NEEDS_ACTION.batchSize,
        ...(again ? { again } : {}),
        shouldStop: ctx.shouldStop,
        signal: ctx.signal,
        progress: { label: 'Reviewing', emit: ctx.progress },
      })
      return {
        status: result.status,
        written: result.written.map((w) => w.record),
        alreadyDone: result.alreadyDone,
        notJudged: result.skipped,
        unanswered: result.unanswered,
        failed: result.failed,
        notAsked: result.notAsked,
        failedCalls: result.failedCalls,
        skippedPaths: found.skipped,
        ...(found.truncated ? { truncated: found.truncated } : {}),
      }
    },
  }
}
