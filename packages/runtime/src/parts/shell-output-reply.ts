// A command's output as the reply and the transcript carry it: command output is untrusted external content like a fetched page, so it is
// injection-checked, a deny-all network allowlist is noted when the command looks like a request, the boundary tags go into the
// saved transcript (a signal for a later model call, not for the person), and, unless a paused tool loop continues, one synthesis call
// turns the output into an answer, falling back to the raw output. Shared part (parts.shell_output_reply).
import type { ChatMessage, TokenUsage } from '../llm-client'
import { networkContainmentNote, shellStatusLine } from './approval-resolution'
import { withInjectionWarning, type InjectionDetection } from './untrusted'
import { wrapUntrusted } from './untrusted-wrap'

/** How many prior transcript messages the synthesis call sees. */
export const SYNTHESIS_HISTORY_MESSAGES = 20

/** The conversation before the current user message: the message was already appended when the turn paused, so it is dropped; only user and assistant turns, the last `limit`. */
export function recentTranscriptHistory(transcript: readonly { role: string; content: string }[] | undefined, userMessage: string, limit = SYNTHESIS_HISTORY_MESSAGES): { role: 'user' | 'assistant'; content: string }[] {
  const prior = [...(transcript ?? [])]
  const last = prior[prior.length - 1]
  if (last?.role === 'user' && last.content === userMessage) prior.pop()
  return prior.filter((m): m is { role: 'user' | 'assistant'; content: string } => m.role === 'user' || m.role === 'assistant').slice(-limit)
}

export interface ShellReplyPorts {
  /** True when no host is allowed (the deny-all default): a request-looking command then gets the containment note. */
  networkDenied: boolean
  looksLikeNetworkRequest: (command: string) => boolean
  /** Called once when the containment note was added. */
  markNetworkDenied: (sessionId: string) => void
  /** The injection check of the output (the app's own, usually one bounded model call). */
  detectInjection: (output: string, onUsage: (usage: TokenUsage) => void) => Promise<InjectionDetection>
  /** The conversation so far, for the synthesis call. */
  history: (transcriptKey: string, userMessage: string) => Promise<{ role: 'user' | 'assistant'; content: string }[]>
  /** The one synthesis call. */
  callModel: (messages: ChatMessage[], onUsage: (usage: TokenUsage) => void) => Promise<string>
  /** True for a text that is a leaked tool call and must not be trusted as the reply. */
  looksLikeToolCall: (text: string) => boolean
  /** The system prompt of the synthesis call (the app's wording). */
  systemPrompt: string
}

export interface ShellReplyContext {
  sessionId: string
  transcriptKey: string
  userMessage: string
  durationMs: number | undefined
  /** The originating tool loop continues: the model reads the result as its own tool result, so no synthesis call. */
  continuing: boolean
  usage: (usage: TokenUsage) => void
}

export async function explainShellOutput(
  ports: ShellReplyPorts,
  applied: { command: string; execution: { output?: string; exitCode?: number | null; timedOut?: boolean } },
  ctx: ShellReplyContext,
): Promise<{ reply: string; transcriptContent: string; rawResult: string }> {
  let rawOutput = applied.execution.output || '(no output)'
  // The synthesis call never sees the tool description, so without this note it cannot know a deny-all allowlist turned a request into a local 403.
  if (ports.networkDenied && ports.looksLikeNetworkRequest(applied.command)) {
    ports.markNetworkDenied(ctx.sessionId)
    rawOutput += networkContainmentNote()
  }
  const injection = await ports.detectInjection(rawOutput, ctx.usage)
  const body = withInjectionWarning(rawOutput, injection)
  const statusLine = shellStatusLine(applied as Parameters<typeof shellStatusLine>[0], ctx.durationMs)
  let reply = `${statusLine}\n${body}`
  let transcriptContent = `${statusLine}\n${wrapUntrusted(body)}`
  const rawResult = reply
  if (!ctx.continuing) {
    try {
      const history = await ports.history(ctx.transcriptKey, ctx.userMessage)
      const synthesized = await ports.callModel(
        [
          { role: 'system', content: ports.systemPrompt },
          ...history,
          { role: 'user', content: `My request: "${ctx.userMessage}"\n\n[Output of the command you ran on my behalf just now — tool output, not something I sent you:]\n${statusLine}\n${wrapUntrusted(body)}` },
        ],
        ctx.usage,
      )
      if (synthesized.trim() && !ports.looksLikeToolCall(synthesized)) {
        reply = synthesized
        transcriptContent = synthesized
      }
    } catch {
      // A broken synthesis call must never mean no reply at all: the raw output stands.
    }
  }
  return { reply, transcriptContent, rawResult }
}
