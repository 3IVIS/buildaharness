// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PersonalAssistant } from './assistant.js'
import { createScriptedLLMClient } from './scripted-llm-client.js'
import { evaluateToolPolicy, isDeclaredTool, type ToolPolicyDecision } from './tool-policy.js'

/**
 * The tool policy asks for approval for any tool it does not know. This test finds every tool the product defines
 * by reading the sources (a new file is picked up without editing this test) and fails when one is undeclared.
 */

const SRC = fileURLToPath(new URL('.', import.meta.url))
/** Shared tool definitions moved out of the app into the runtime's parts and mail folders; they are still checked. */
const SHARED = ['../../runtime/src/parts', '../../runtime/src/mail'].map((d) => join(SRC, d))

/** Run by their own fixed read-only loop over a repository checkout; their calls never reach evaluateToolPolicy. */
const OWN_LOOP_FILES: Record<string, string[]> = { 'writer/repo-verify-loop.ts': ['search', 'read', 'list'], '../../runtime/src/parts/repo-verify.ts': ['search', 'read', 'list'] }

function sources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sources(path)
    return /\.(ts|tsx|mjs)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })
}

function definedTools(): { file: string; name: string }[] {
  return [SRC, ...SHARED].flatMap((root) => sources(root)).flatMap((path) => {
    const text = readFileSync(path, 'utf8')
    const file = relative(SRC, path)
    // A ToolDefinition literal (name, description, input_schema), and an MCP server's registerTool('name', …).
    const literal = [...text.matchAll(/\bname:\s*'([A-Za-z0-9_]+)',\s*description\b(?:(?!\bname:\s*')[\s\S])*?\binput_schema\b/g)]
    const mcp = [...text.matchAll(/\bregisterTool\(\s*'([A-Za-z0-9_]+)'/g)]
    return [...literal, ...mcp].map((m) => ({ file, name: m[1] }))
  })
}

/** The decision each existing tool gets at the baseline (LOW risk, no control state, user origin). */
const EXPECTED: Record<string, ToolPolicyDecision> = {
  read_file: 'ALLOW',
  list_directory: 'ALLOW',
  list_reminders: 'ALLOW',
  create_reminder: 'ALLOW',
  recall_memory: 'ALLOW',
  web_search: 'ALLOW',
  fetch_url: 'ALLOW',
  write_file: 'REQUIRE_APPROVAL',
  run_shell_command: 'REQUIRE_APPROVAL',
  send_email: 'REQUIRE_APPROVAL',
  mail_search: 'ALLOW',
  mail_read_thread: 'ALLOW',
  mail_list_folders: 'ALLOW',
  mail_summarise: 'ALLOW',
  mail_list_todo: 'ALLOW',
  mail_count: 'ALLOW',
  mail_catch_up: 'ALLOW',
  mail_move: 'ALLOW',
  mail_label: 'ALLOW',
  mail_archive: 'ALLOW',
  mail_mark_read: 'ALLOW',
  mail_flag: 'ALLOW',
  mail_snooze: 'ALLOW',
}

describe('every tool the product defines is declared to the tool policy', () => {
  const tools = definedTools().filter((t) => !OWN_LOOP_FILES[t.file]?.includes(t.name))

  it('the source scan finds the tool definitions', () => {
    const names = new Set(tools.map((t) => t.name))
    for (const name of Object.keys(EXPECTED)) expect(names, name).toContain(name)
  })

  it('has no undeclared tool', () => {
    expect(tools.filter((t) => !isDeclaredTool(t.name))).toEqual([])
  })

  it('keeps each existing tool\'s decision', () => {
    for (const [name, decision] of Object.entries(EXPECTED)) {
      expect(evaluateToolPolicy({ toolName: name, riskHint: 'LOW' }).decision, name).toBe(decision)
    }
  })
})

describe('a made-up tool name in the tool loop', () => {
  it('goes back to the model as an unknown-tool error: no approval is asked and the turn is not escalated', async () => {
    const seen: string[] = []
    const scripted = createScriptedLLMClient({
      responses: [{ content: '', toolCalls: [{ id: 'c1', name: 'delete_everything', input: {} }] }, { content: 'I cannot do that.', toolCalls: [] }],
      streamChunks: ['I cannot do that.'],
    })
    const callChatStructured = scripted.callChatStructured.bind(scripted)
    scripted.callChatStructured = async (messages, tools, options) => {
      seen.push(...messages.filter((m) => m.role === 'tool').map((m) => String(m.content)))
      return callChatStructured(messages, tools, options)
    }
    const events: string[] = []
    const assistant = new PersonalAssistant({
      llmClient: scripted,
      fileTools: { backend: {} as never, workspaceRoot: '/workspace' },
      onTrace: (e) => events.push(e.kind),
    })

    const result = await assistant.turn('please tidy up', { sessionId: 'made-up-tool' })

    expect(result.status).toBe('ok')
    expect(seen).toContain('Error: Unknown tool: delete_everything')
    expect(events).not.toContain('tool_policy_decision')
  })
})
