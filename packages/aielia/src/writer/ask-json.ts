import { askModel, withCallType, type ChatMessage, type ILLMClient, type TokenUsage } from '@buildaharness/runtime'

/**
 * One structured question for a writer step, counted under the step's own call type. Gives the parsed JSON; the step checks
 * its shape. A failed call or an unreadable reply throws the underlying error, and each step turns that into its own result.
 */
export function askJson(
  client: ILLMClient,
  callType: string,
  question: { system: string; input: object; schema: Record<string, unknown>; model?: string; onUsage?: (usage: TokenUsage) => void; history?: readonly ChatMessage[] },
): Promise<unknown> {
  return askModel<unknown, never>({
    ...question,
    client: withCallType(client, callType),
    read: (parsed) => parsed,
    onUnusable: { failClosed: (failure) => { throw failure.error } },
  })
}
