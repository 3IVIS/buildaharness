// Hooks for Claude Code: recall when a prompt is submitted, save the conversation and what the tools did. Memory never
// gets in the way: the caller reports a failure and lets the session go on.
//
// The prompt hook also fires for things the person did not type (background reports, scheduled prompts, messages from
// other sessions), and its input does not say which. So nothing is saved from it. What the person said is taken from the
// transcript, only from entries marked as typed by a human; if there is no such mark, nothing is saved as theirs.
import { readFileSync } from 'node:fs'
import type { MemoryClient } from '../memory.js'
import type { Message } from '../types.js'

export interface HookInput {
  hook_event_name?: string
  session_id?: string
  cwd?: string
  transcript_path?: string
  prompt?: string
  last_assistant_message?: string
  tool_name?: string
  tool_input?: unknown
  tool_response?: unknown
  tool_use_id?: string
  error?: string
}

const AGENT = 'claude-code'
/** Text pasted in is not the person's own words. */
const PASTED = /<pasted_content\b[^>]*>[\s\S]*?(<\/pasted_content\b[^>]*>|$)/g

function typed(path: string): Message[] {
  const said: Message[] = []
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    let entry: any
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry?.type !== 'user' || entry.isSidechain || entry.isMeta || entry.origin?.kind !== 'human') continue
    const content = entry.message?.content
    const text = (typeof content === 'string' ? content : Array.isArray(content) ? content.flatMap((p: any) => (p?.type === 'text' ? [p.text] : [])).join('\n') : '')
      .replace(PASTED, '')
      .trim()
    if (text && typeof entry.uuid === 'string') said.push({ role: 'user', content: text, id: entry.uuid, timestamp: entry.timestamp })
  }
  return said
}

/** What the hook prints for Claude Code; empty for nothing. */
export async function runHook(memory: MemoryClient, userId: string, input: HookInput): Promise<string> {
  const runId = input.session_id
  if (!runId) return ''
  const filters = { userId }
  const scope = { userId, runId }
  const project = input.cwd
  switch (input.hook_event_name) {
    case 'UserPromptSubmit': {
      if (!input.prompt) return ''
      const { text } = await memory.buildContext(input.prompt, { filters: { ...filters, runId }, project })
      return text ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: text } }) : ''
    }
    case 'Stop': {
      const said = input.transcript_path ? typed(input.transcript_path) : []
      if (said.length === 0) return ''
      // Ids keep what was saved at an earlier stop from being saved again.
      const reply = input.last_assistant_message
      const replied: Message[] = reply ? [{ role: 'assistant', content: reply, id: `${said.at(-1)!.id}.reply` }] : []
      await memory.add([...said, ...replied], { ...scope, agentId: undefined, project })
      await memory.idle()
      return ''
    }
    case 'PostToolUse':
    case 'PostToolUseFailure': {
      const tool = input.tool_name
      // The memory's own tools would otherwise be remembered as things done.
      if (!tool || tool.startsWith('mcp__memory__')) return ''
      const failed = input.hook_event_name === 'PostToolUseFailure' || input.error !== undefined
      const result = input.error ?? (typeof input.tool_response === 'string' ? input.tool_response : JSON.stringify(input.tool_response ?? ''))
      await memory.recordAction(
        {
          ...(input.tool_use_id && { id: input.tool_use_id }),
          actor: AGENT,
          tool,
          summary: `${tool}: ${failed ? 'failed' : 'succeeded'}`,
          args: input.tool_input,
          result,
          outcome: failed ? 'failed' : 'succeeded',
          observedBy: 'runtime',
        },
        scope,
      )
      return ''
    }
    case 'SessionEnd':
      await memory.endConversation(runId, { ...scope, project })
      return ''
    default:
      return ''
  }
}

/** The settings that wire the hooks, for `.claude/settings.json`. */
export function hookSettings(command: string): { hooks: Record<string, unknown[]> } {
  const run = (timeout: number) => [{ hooks: [{ type: 'command', command, timeout }] }]
  return {
    hooks: { UserPromptSubmit: run(10), Stop: run(120), PostToolUse: run(15), PostToolUseFailure: run(15), SessionEnd: run(60) },
  }
}
