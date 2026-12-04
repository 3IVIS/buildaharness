// @vitest-environment node
import { describe, expect, it } from 'vitest'
import { DECLARED_TOOL_NAMES, declaredToolDefinition, toolDefinitionFromDesign } from './tool-declarations.js'
import { LIST_DIRECTORY_TOOL, READ_FILE_TOOL, WRITE_FILE_TOOL } from './file-tools.js'
import { RUN_SHELL_COMMAND_TOOL } from './shell-tools.js'
import { SEND_EMAIL_TOOL } from './action-tools.js'

/** The tool words are data (`chat-tools.design.json`, a design's `tools` shape); the definitions built from it are the ones the app's tool files hold, byte for byte. */
describe('tool declarations as data', () => {
  it('declares the file, shell and email tools', () => {
    expect([...DECLARED_TOOL_NAMES].sort()).toEqual(['list_directory', 'read_file', 'run_shell_command', 'send_email', 'write_file'])
  })

  it.each([
    ['read_file', READ_FILE_TOOL],
    ['list_directory', LIST_DIRECTORY_TOOL],
    ['write_file', WRITE_FILE_TOOL],
    ['run_shell_command', RUN_SHELL_COMMAND_TOOL],
    ['send_email', SEND_EMAIL_TOOL],
  ])('builds %s exactly as the tool file defines it (same text, same key order)', (name, live) => {
    const built = declaredToolDefinition(name)
    expect(built).toEqual(live)
    expect(JSON.stringify(built)).toBe(JSON.stringify(live))
  })

  it('follows the generator\'s rule for the schema: no input is no arguments, strict_input decides additionalProperties', () => {
    expect(toolDefinitionFromDesign('t', { description: 'd' }).input_schema).toEqual({ type: 'object', properties: {} })
    const input = { type: 'object' as const, properties: { a: { type: 'string' } }, required: ['a'] }
    expect(toolDefinitionFromDesign('t', { description: 'd', input }).input_schema).toEqual({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'], additionalProperties: false })
    expect(toolDefinitionFromDesign('t', { description: 'd', input, strict_input: false }).input_schema).toEqual({ type: 'object', properties: { a: { type: 'string' } }, required: ['a'] })
  })

  it('refuses a tool with no words, and a tool that is not declared', () => {
    expect(() => toolDefinitionFromDesign('t', {})).toThrow(/no description/)
    expect(() => declaredToolDefinition('nope')).toThrow(/not one of the chat tools/)
  })
})
