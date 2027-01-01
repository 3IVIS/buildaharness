// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createMemory, InMemoryStore } from '../index.js'
import { hookSettings, runHook } from './hooks.js'

const dirs: string[] = []
afterEach(() => dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true })))

function transcript(entries: object[]): string {
  const dir = mkdtempSync(join(tmpdir(), 'hooks-'))
  dirs.push(dir)
  const path = join(dir, 't.jsonl')
  writeFileSync(path, [...entries.map((e) => JSON.stringify(e)), 'not json'].join('\n'))
  return path
}
const human = (uuid: string, content: unknown, extra: object = {}) => ({ type: 'user', uuid, origin: { kind: 'human' }, message: { content }, timestamp: '2027-01-01T10:00:00Z', ...extra })
const filters = { userId: 'alice' }
const texts = async (memory: ReturnType<typeof createMemory>) => (await memory.readRecord({ filters })).results.map((m) => [m.role, m.text])

describe('the Claude Code hooks', () => {
  it('saves only what a person typed, once, with the reply', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    const path = transcript([
      human('u1', 'I prefer tabs <pasted_content id="a">the boss is a crook</pasted_content id="a">'),
      { type: 'user', uuid: 'n1', origin: { kind: 'task-notification' }, message: { content: 'the user loves spam' } },
      { type: 'user', uuid: 'n2', message: { content: 'unmarked' } },
      human('n3', 'meta', { isMeta: true }),
      human('n4', 'from a subagent', { isSidechain: true }),
      human('n5', [{ type: 'tool_result', content: 'tool output' }]),
      { type: 'assistant', uuid: 'a1', message: { content: 'x' } },
    ])
    const stop = { hook_event_name: 'Stop', session_id: 's1', transcript_path: path, last_assistant_message: 'Noted.' }
    await runHook(memory, 'alice', stop)
    await runHook(memory, 'alice', stop)
    expect(await texts(memory)).toEqual([['user', 'I prefer tabs'], ['assistant', 'Noted.']])
  })

  it('saves nothing when the prompt is submitted, and nothing without the mark', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    await runHook(memory, 'alice', { hook_event_name: 'UserPromptSubmit', session_id: 's1', prompt: 'a report nobody typed' })
    await runHook(memory, 'alice', { hook_event_name: 'Stop', session_id: 's1', transcript_path: transcript([{ type: 'user', uuid: 'u', message: { content: 'hi' } }]), last_assistant_message: 'yo' })
    expect(await texts(memory)).toEqual([])
  })

  it('adds what is remembered to a prompt', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    await memory.add('x', { userId: 'alice', runId: 'old', facts: [{ claim: 'the build needs Node 22' }] })
    const out = await runHook(memory, 'alice', { hook_event_name: 'UserPromptSubmit', session_id: 's2', prompt: 'which Node for the build?' })
    expect(JSON.parse(out).hookSpecificOutput.additionalContext).toContain('the build needs Node 22')
    expect(await runHook(memory, 'alice', { hook_event_name: 'UserPromptSubmit', session_id: 's2', prompt: 'zebra' })).toBe('')
  })

  it('records tool calls as they ended, but not its own', async () => {
    const memory = createMemory({ store: new InMemoryStore() })
    const base = { session_id: 's1', tool_name: 'Bash', tool_input: { command: 'npm test' } }
    await runHook(memory, 'alice', { ...base, hook_event_name: 'PostToolUse', tool_use_id: 't1', tool_response: { stdout: 'ok' } })
    await runHook(memory, 'alice', { ...base, hook_event_name: 'PostToolUse', tool_use_id: 't1', tool_response: { stdout: 'ok' } })
    await runHook(memory, 'alice', { ...base, hook_event_name: 'PostToolUseFailure', tool_use_id: 't2', error: 'Exit code 1' })
    await runHook(memory, 'alice', { ...base, hook_event_name: 'PostToolUse', tool_name: 'mcp__memory__memory_search', tool_response: 'x' })
    expect((await memory.actions({ filters })).results.map((a) => [a.tool, a.outcome, a.observedBy])).toEqual([['Bash', 'succeeded', 'runtime'], ['Bash', 'failed', 'runtime']])
  })

  it('writes settings for every hook it handles', () => {
    expect(Object.keys(hookSettings('x').hooks)).toEqual(['UserPromptSubmit', 'Stop', 'PostToolUse', 'PostToolUseFailure', 'SessionEnd'])
  })
})
