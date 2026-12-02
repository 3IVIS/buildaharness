// @vitest-environment node
// The report step (parts.report_file) and the custom actions of an app design, checked against the real part descriptions. The design is the
// meeting digest of the generator's tests.
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { formatIssues, validateDesign, type DesignIssue, type PartCatalogue } from '@buildaharness/flow-spec/design'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const catalogue = JSON.parse(readFileSync(join(ROOT, 'packages/nodes/parts.json'), 'utf8')) as PartCatalogue
const design = JSON.parse(readFileSync(join(ROOT, 'packages/app-generator/test/fixtures/meeting-digest/meeting-digest.app.json'), 'utf8')) as Record<string, any>

function check(change: (d: Record<string, any>) => void, options = {}): DesignIssue[] {
  const copy = structuredClone(design)
  change(copy)
  const result = validateDesign(copy, catalogue, options)
  return result.ok ? [] : result.issues
}

function expectIssue(issues: DesignIssue[], path: string, fragment: string): void {
  expect(issues.find((i) => i.path === path && i.message.includes(fragment)), `expected "${path}: …${fragment}…" in\n${formatIssues(issues)}`).toBeDefined()
}

const report = (d: Record<string, any>) => d.actions.digest.flow.nodes.find((n: { id: string }) => n.id === 'report')
const at = 'actions.digest.flow.nodes[2]'

describe('an action built from parts.report_file', () => {
  it('is valid in the meeting digest', () => {
    expect(check(() => undefined)).toEqual([])
  })

  it('needs no model of its own and works with or without grouping', () => {
    expect(check((d) => { delete report(d).config.group_by; delete report(d).config.items_field })).toEqual([])
    expect(check((d) => { delete report(d).config.items_field; report(d).config.group_by = 'summary' })).toEqual([])
  })

  it('refuses a config that names what is not there', () => {
    expectIssue(check((d) => { report(d).config.judgement = 'nope' }), `${at}.config.judgement`, 'not in judgements')
    expectIssue(check((d) => { report(d).config.folder_setting = 'nope' }), `${at}.config.folder_setting`, 'not a setting')
    expectIssue(check((d) => { report(d).config.file_setting = 'budgetUsd' }), `${at}.config.file_setting`, 'string setting')
    expectIssue(check((d) => { report(d).config.file_setting = 'apiKey' }), `${at}.config.file_setting`, 'not a secret')
    expectIssue(check((d) => { report(d).config.items_field = 'summary' }), `${at}.config.items_field`, 'not a list')
    expectIssue(check((d) => { report(d).config.group_by = 'nope' }), `${at}.config.group_by`, 'elements of "items"')
    expectIssue(check((d) => { report(d).config.group_by = 'items' }), `${at}.config.group_by`, 'not a single value')
    expectIssue(check((d) => { delete report(d).config.title }), `${at}.config.title`, 'one line of text')
    expectIssue(check((d) => { report(d).config.title = 'two\nlines' }), `${at}.config.title`, 'one line')
    expectIssue(check((d) => { report(d).config.extra = 'x' }), `${at}.config.extra`, 'unknown config key')
    expectIssue(check((d) => { delete report(d).config.folder_setting }), `${at}.config.folder_setting`, 'is required')
  })

  it('takes its items only from documents listed from the judgement\'s folder', () => {
    expectIssue(check((d) => { report(d).input_map.items = '$.state.written' }), `${at}.input_map.items`, 'documents listed')
    expectIssue(check((d) => { delete report(d).input_map.items }), 'actions.digest.flow.nodes[2].input_map', 'required input "items"')
  })

  it('refuses a file name that is not a plain name, as the default of its setting', () => {
    expectIssue(check((d) => { d.settings.digestFile.default = '../x.md' }), `${at}.config.file_setting`, 'plain file name')
    expectIssue(check((d) => { d.settings.digestFile.default = 'x.exe' }), `${at}.config.file_setting`, 'plain file name')
  })

  it('refuses a report that would be written into the folder it is judged from, unless that file is left out or not read', () => {
    expectIssue(check((d) => { d.ports.notes.exclude = [] }), `${at}.config.file_setting`, 'would find it')
    expect(check((d) => { d.ports.notes.exclude = []; d.ports.notes.extensions = ['.md']; d.settings.digestFile.default = 'digest.txt' })).toEqual([])
    expectIssue(check((d) => { d.settings.digestFile.default = undefined }), `${at}.config.file_setting`, 'would find it')
    expect(check((d) => { d.settings.reportsFolder = { type: 'string' }; report(d).config.folder_setting = 'reportsFolder'; d.ports.notes.exclude = [] })).toEqual([])
  })

  it('is accepted by every export: its cases run in each framework (support partial)', () => {
    expect(check(() => undefined, { exportTo: ['langgraph', 'crewai', 'mastra', 'microsoft_agent_framework'] })).toEqual([])
  })
})

describe('custom actions', () => {
  const custom = { description: 'Archive the old notes.', input: { type: 'object', properties: { days: { type: 'integer' } }, required: ['days'] }, output: { type: 'object', properties: { moved: { type: 'number' }, note: { type: 'string' } }, required: ['moved'] } }

  it('are valid with a name, a description and the shape of what they take and give', () => {
    expect(check((d) => { d.custom_actions = { 'archive-old': custom } })).toEqual([])
    expect(check((d) => { d.custom_actions = { 'archive-old': { ...custom, stop: 'soft' } } })).toEqual([])
  })

  it('refuse a name an action or the command line already has, a property that is not there and a shape a screen cannot take', () => {
    expectIssue(check((d) => { d.custom_actions = { digest: custom } }), 'custom_actions.digest', 'also in actions')
    expectIssue(check((d) => { d.custom_actions = { config: custom } }), 'custom_actions.config', 'already has')
    expectIssue(check((d) => { d.custom_actions = { x: { ...custom, output: { ...custom.output, required: ['gone'] } } } }), 'custom_actions.x.output.required', 'not a property')
    expect(check((d) => { d.custom_actions = { x: { ...custom, input: { type: 'object', properties: { list: { type: 'array' } } } } } }).length).toBeGreaterThan(0)
    expect(check((d) => { d.custom_actions = { x: { ...custom, flow: {} } } }).length).toBeGreaterThan(0)
  })

  it('are refused by an export: it is made from the design alone and would lack the body', () => {
    const issues = check((d) => { d.custom_actions = { 'archive-old': custom } }, { exportTo: ['langgraph'] })
    expectIssue(issues, 'custom_actions.archive-old', 'hand-written action')
  })
})
