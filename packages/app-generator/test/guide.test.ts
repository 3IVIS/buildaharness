// @vitest-environment node
// The guide (docs/app-from-parts/README.md) is what a newcomer builds from. Its first design and case are generated here, so the
// guide cannot drift from what the generator accepts, and the generated cases run against the generated app's own tests elsewhere.
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { generateProject } from '../src/index.js'
import { CLAIM_LINE, COMMENT_LINE, EMPTY_LINES, VERSION_LINE } from '../src/outcome-strings.js'
import { OUTCOME_END, OUTCOME_START, renderOutcomeTable } from './outcome-table.js'

const here = dirname(fileURLToPath(import.meta.url))
const guide = readFileSync(join(here, '../../../docs/app-from-parts/README.md'), 'utf8')

/** The first fenced json block after `marker` that starts with `start`. */
function jsonAfter(marker: string, start: string): unknown {
  const from = marker === '' ? 0 : guide.indexOf(marker)
  expect(from, `guide has "${marker}"`).toBeGreaterThanOrEqual(0)
  const open = guide.indexOf('```json\n' + start, from)
  expect(open, `a json block starting ${start}`).toBeGreaterThanOrEqual(0)
  const body = guide.slice(open + '```json\n'.length, guide.indexOf('\n```', open))
  return JSON.parse(body)
}

describe('the guide', () => {
  it('first design and its case are generated without a refusal', () => {
    const design = jsonAfter('## 3. A first design', '{\n  "design_version"')
    const kase = jsonAfter('cases/01-keeps-and-drops.json', '{ "case_version"')
    const files = generateProject(design, { cases: [{ name: '01-keeps-and-drops.json', text: JSON.stringify(kase) }] })
    expect(files.map((f) => f.path)).toContain('src/actions/check.ts')
  })

  it('report step and custom action it shows are accepted by the generator', () => {
    const design = JSON.parse(readFileSync(join(here, 'fixtures/meeting-digest/meeting-digest.app.json'), 'utf8'))
    expect(design.actions.digest.flow.nodes.find((n: { id: string }) => n.id === 'report')).toEqual(jsonAfter('### A report file', '{ "id": "report"'))
    // the custom action block is the inside of an object: wrap it
    const from = guide.indexOf('### An action you write yourself')
    const open = guide.indexOf('```json\n"custom_actions"', from)
    const block = guide.slice(open + '```json\n'.length, guide.indexOf('\n```', open))
    design.custom_actions = JSON.parse(`{${block}}`).custom_actions
    const cases = readdirSync(join(here, 'fixtures/meeting-digest/cases')).map((name) => ({ name, text: readFileSync(join(here, 'fixtures/meeting-digest/cases', name), 'utf8') }))
    expect(generateProject(design, { cases }).map((f) => f.path)).toContain('src/actions/archive-old.ts')
  })

  it('feature switches it shows are accepted by the generator', () => {
    const design = JSON.parse(readFileSync(join(here, 'fixtures/switches/switch-demo.app.json'), 'utf8'))
    const from = guide.indexOf('### Feature switches')
    const open = guide.indexOf('```json\n"features"', from)
    const block = guide.slice(open + '```json\n'.length, guide.indexOf('\n```', open))
    design.features = JSON.parse(`{${block}}`).features
    design.custom_actions['ask-first'].needs_features = ['hypotheses']
    design.custom_actions['review-answer'].needs_features = ['reviewer-revision']
    const files = generateProject(design, { cases: [] })
    expect(files.map((f) => f.path)).toContain('src/features.ts')
    expect(files.find((f) => f.path === 'src/features.ts')!.content).toContain("'approval-staging'")
  })

  it('the judges it shows are accepted by the generator', () => {
    const design = JSON.parse(readFileSync(join(here, 'fixtures/judges/judges-demo.app.json'), 'utf8'))
    const from = guide.indexOf('**`judges`**')
    const open = guide.indexOf('```json\n"judges"', from)
    const block = guide.slice(open + '```json\n'.length, guide.indexOf('\n```', open))
    design.judges = JSON.parse(`{${block}}`).judges
    const files = generateProject(design, { cases: [] })
    expect(files.find((f) => f.path === 'src/judges.ts')!.content).toContain('isInstructionJudge')
  })

  it('the texts, claims, ask_and_apply and generated-body blocks it shows are the ones of the note editor example', () => {
    const example = JSON.parse(readFileSync(join(here, '../examples/note-editor/design/note-editor.app.json'), 'utf8'))
    const from = guide.indexOf('**`texts`, `claims` and `ask_and_apply`')
    expect(from).toBeGreaterThanOrEqual(0)
    const blockAt = (start: string): Record<string, unknown> => {
      const open = guide.indexOf('```json\n' + start, from)
      expect(open, start).toBeGreaterThanOrEqual(0)
      return JSON.parse(guide.slice(open + '```json\n'.length, guide.indexOf('\n```', open)))
    }
    expect(blockAt('{\n  "texts"').texts).toEqual(example.texts)
    expect(blockAt('{\n  "claims"').claims).toEqual(example.claims)
    expect(blockAt('{\n  "ask_and_apply"').ask_and_apply).toEqual(example.ask_and_apply)
    const actions = blockAt('{\n  "custom_actions"').custom_actions as Record<string, unknown>
    for (const [name, action] of Object.entries(actions)) expect(action).toEqual(example.custom_actions[name])
  })

  it('prints the whole note editor design, and it is the file of the example', () => {
    const example = JSON.parse(readFileSync(join(here, '../examples/note-editor/design/note-editor.app.json'), 'utf8'))
    const shown = jsonAfter('**The whole note-editor design.**', '{\n  "design_version"')
    expect(shown).toEqual(example)
    // every section a newcomer needs next to the texts is in it
    for (const key of ['judges', 'tools', 'loops', 'turn', 'chat_app', 'texts', 'claims', 'ask_and_apply', 'custom_actions', 'cases']) expect(Object.keys(shown as object), key).toContain(key)
    expect((shown as any).tools.propose_edit.stage).toEqual({ app: 'proposal' })
  })

  it('the table of exact outcome strings and the retry nudge are the ones the code writes', () => {
    const from = guide.indexOf(OUTCOME_START)
    const to = guide.indexOf(OUTCOME_END)
    expect(from).toBeGreaterThanOrEqual(0)
    expect(to).toBeGreaterThan(from)
    expect(guide.slice(from + OUTCOME_START.length, to).trim()).toBe(renderOutcomeTable().trim())
    // and the generator writes those same expressions into the generated actions
    const example = JSON.parse(readFileSync(join(here, '../examples/note-editor/design/note-editor.app.json'), 'utf8'))
    const files = generateProject(example, { cases: readdirSync(join(here, '../examples/note-editor/cases')).map((name) => ({ name, text: readFileSync(join(here, '../examples/note-editor/cases', name), 'utf8') })) })
    const text = (path: string): string => files.find((f) => f.path === path)!.content
    expect(text('src/actions/comments.ts')).toContain(COMMENT_LINE)
    expect(text('src/actions/versions.ts')).toContain(VERSION_LINE)
    expect(text('src/claims.ts')).toContain(CLAIM_LINE)
    expect(text('src/actions/check.ts')).toContain(EMPTY_LINES.claims)
  })

  it('documents the options of texts, the generated bodies and the seed', () => {
    for (const word of ['texts.name', 'text_suggest', 'text_accept', 'text_section_undo', 'per_section', 'seed_versions', 'Before a large change', 'examples/meeting-minutes', '[automatic reply check]', 'approvalRequired']) expect(guide, word).toContain(word)
  })

  it('names every command it shows', () => {
    for (const word of ['buildaharness-generate', '--check', '--out', 'cases/']) expect(guide).toContain(word)
  })
})
