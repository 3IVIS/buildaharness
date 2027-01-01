/**
 * Vercel AI SDK 7 (`@buildaharness/runtime/ai-sdk`): approval bound to what was shown, and a spending cap.
 * Only types come from `ai`, an optional peer dependency. Browser-safe, but approve where the person cannot edit the code.
 */
import type { LanguageModelMiddleware, ToolApprovalResponse } from 'ai'
import type { Approvals, ApproveResult, Pending } from './parts/approval'
import type { CapMeter } from './parts/capped-client'

/** What the model is told when a held tool did not run. */
export type NotRun = { status: 'refused' | 'not_applied' | 'outcome_unknown'; reason: string }

export interface HeldCall {
  /** From the SDK's request; give it back to `respond`. */
  approvalId: string
  toolCallId: string
  toolName: string
  /** What to show the person. */
  pending: Pending
}

/** The parts of a result that matter here: `result.content` of `generateText`, or `await result.content` of `streamText`. */
type ContentPart = { type: string }
type RequestPart = {
  type: 'tool-approval-request'
  approvalId: string
  isAutomatic?: boolean
  toolCall: { toolCallId: string; toolName: string; input: unknown }
}

export interface ToolApprovals<Name extends string> {
  /** Pass to `generateText`, `streamText` or `ToolLoopAgent`. Every governed tool waits for a person. */
  toolApproval: Record<Name, 'user-approval'>
  /** The `execute` of a governed tool. It applies what was held for this call, and refuses a call nothing was held for. */
  execute(name: Name): (input: unknown, options: { toolCallId: string; abortSignal?: AbortSignal }) => Promise<unknown>
  /** Holds each request in a result for a person. Call it once, where the request is shown. */
  hold(content: readonly ContentPart[]): Promise<HeldCall[]>
  /** The person's answer, as the message part the SDK wants. A no drops the held action. */
  respond(call: Pick<HeldCall, 'approvalId' | 'toolCallId'>, approved: boolean, reason?: string): Promise<ToolApprovalResponse>
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

function notRun(result: Exclude<ApproveResult<unknown>, { status: 'applied' }>): NotRun {
  if (result.status !== 'refused') return { status: result.status, reason: result.error }
  return { status: 'refused', reason: result.error ? `${result.reason}: ${result.error}` : result.reason }
}

/**
 * `kinds` names the approval kind behind each tool. Make one of these for each conversation: tool call ids are only unique
 * within one. What is held lives in memory, so after a restart an old approval is refused.
 */
export function createToolApprovals<Name extends string>(approvals: Approvals, kinds: Record<Name, string>): ToolApprovals<Name> {
  const held = new Map<string, { approvalId: string; toolName: string; input: unknown; pending: Pending }>()
  const names = Object.keys(kinds) as Name[]

  async function holdOne(part: RequestPart): Promise<HeldCall> {
    const { approvalId, toolCall: { toolCallId, toolName, input } } = part
    const before = held.get(toolCallId)
    // Read twice: the same preview, never a fresh one the person has not seen.
    if (before && before.approvalId === approvalId && before.toolName === toolName && same(before.input, input)) {
      return { approvalId, toolCallId, toolName, pending: before.pending }
    }
    if (before) {
      held.delete(toolCallId)
      await approvals.reject(before.pending.id)
    }
    const pending = await approvals.stage(kinds[toolName as Name], input)
    held.set(toolCallId, { approvalId, toolName, input, pending })
    return { approvalId, toolCallId, toolName, pending }
  }

  return {
    toolApproval: Object.fromEntries(names.map((name) => [name, 'user-approval'])) as Record<Name, 'user-approval'>,

    execute: (name) => async (_input, { toolCallId, abortSignal }) => {
      const mine = held.get(toolCallId)
      if (!mine || mine.toolName !== name) return { status: 'refused', reason: 'nothing was shown to a person for this call' } satisfies NotRun
      held.delete(toolCallId)
      const result = await approvals.approve(mine.pending.id, mine.pending.fingerprint, abortSignal ? { signal: abortSignal } : {})
      return result.status === 'applied' ? result.result : notRun(result)
    },

    async hold(content) {
      const calls: HeldCall[] = []
      for (const part of content) {
        if (part.type !== 'tool-approval-request') continue
        const request = part as RequestPart
        if (request.isAutomatic || !Object.hasOwn(kinds, request.toolCall.toolName)) continue
        calls.push(await holdOne(request))
      }
      return calls
    },

    async respond({ approvalId, toolCallId }, approved, reason) {
      const mine = held.get(toolCallId)
      const current = mine?.approvalId === approvalId
      if (mine && current && !approved) {
        held.delete(toolCallId)
        await approvals.reject(mine.pending.id)
      }
      const yes = approved && current
      const why = reason ?? (approved && !current ? 'This request is no longer waiting.' : undefined)
      return { type: 'tool-approval-response', approvalId, approved: yes, ...(why !== undefined ? { reason: why } : {}) }
    },
  }
}

export interface SpendCapOptions {
  /** From `createCapMeter`. */
  meter: CapMeter
  /** In dollars, read before each call; undefined = no cap. */
  getCapUsd: () => number | undefined
  /** The name the price is looked up under. Default: the wrapped model's own id. */
  model?: string
  callType?: string
}

/**
 * Starts no model call once the cap is reached, for `generateText` and `streamText`. Calls already running are not cut
 * short, and a stream that is abandoned before its end is not counted.
 */
export function spendCap({ meter, getCapUsd, model: named, callType = 'agent' }: SpendCapOptions): LanguageModelMiddleware {
  type Usage = { inputTokens: { total?: number | undefined }; outputTokens: { total?: number | undefined } }
  const record = (usage: Usage, model: string) =>
    meter.record({ inputTokens: usage.inputTokens.total ?? 0, outputTokens: usage.outputTokens.total ?? 0 }, callType, model)
  return {
    specificationVersion: 'v4',
    async wrapGenerate({ doGenerate, model }) {
      const name = named ?? model.modelId
      meter.assertWithinCap(getCapUsd(), name)
      const result = await doGenerate()
      await record(result.usage, name)
      return result
    },
    async wrapStream({ doStream, model }) {
      const name = named ?? model.modelId
      meter.assertWithinCap(getCapUsd(), name)
      const { stream, ...rest } = await doStream()
      return {
        ...rest,
        stream: stream.pipeThrough(
          new TransformStream({
            async transform(part, controller) {
              if (part.type === 'finish') await record(part.usage, name)
              controller.enqueue(part)
            },
          }),
        ),
      }
    },
  }
}
