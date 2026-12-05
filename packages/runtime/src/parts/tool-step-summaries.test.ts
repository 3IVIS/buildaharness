import { describe, expect, it } from 'vitest'
import { createToolStepSummaries, stripToolServerPrefix } from './tool-step-summaries'

const s = createToolStepSummaries({
  inProgress: { write_file: (i) => `Proposing ${i.path ?? '?'}`, constructor: () => 'own' },
  settled: { write_file: (i) => `Wrote ${i.path ?? '?'}` },
})

describe('tool_step_summaries', () => {
  it('reads the table, with Calling <tool> for an unknown tool (also a name that is only on Object.prototype)', () => {
    expect(s.summarize('write_file', { path: 'a' })).toBe('Proposing a')
    expect(s.summarize('nope', {})).toBe('Calling nope')
    expect(s.summarize('toString', {})).toBe('Calling toString')
  })
  it('settled entries override, everything else reads as in progress', () => {
    expect(s.summarizeSettled('write_file', { path: 'a' })).toBe('Wrote a')
    expect(s.summarizeSettled('constructor', {})).toBe('own')
    expect(s.summarizeSettled('nope', {})).toBe('Calling nope')
  })
  it('strips a tool-server prefix and leaves other names', () => {
    expect(stripToolServerPrefix('mcp__files__read_file')).toBe('read_file')
    expect(stripToolServerPrefix('mcp__a__b__c')).toBe('b__c')
    expect(stripToolServerPrefix('read_file')).toBe('read_file')
    expect(stripToolServerPrefix('mcp__a__')).toBe('mcp__a__')
    expect(stripToolServerPrefix('mcp____x')).toBe('mcp____x')
  })
})
