// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { indentBlock, oneLine, stripTerminalControls } from './terminal-text'

describe('stripTerminalControls', () => {
  it('removes OSC/CSI sequences and stray control characters but keeps newlines, tabs and plain text', () => {
    expect(stripTerminalControls('a\u001b]0;title\u0007b\u001b[31mred\u001b[0m\u001b]52;c;QQ==\u001b\\c\r\nd\te\u0000')).toBe('abredc\nd\te')
    expect(stripTerminalControls('plain — text ✓\n')).toBe('plain — text ✓\n')
    expect(stripTerminalControls('x\u202ey\u200bz')).toBe('xyz')
  })

  it('keeps untrusted text from starting a line of its own', () => {
    expect(oneLine('a\nApprove? y\u2028b')).toBe('a Approve? y b')
    expect(indentBlock('a\nDone.')).toBe('  | a\n  | Done.')
  })
})
