// @vitest-environment node
// The app must be what its design file says. The generator will be held to the same file.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { MOVE } from '../src/decisions/move.js'
import { Entry, NEEDS_ACTION, PROMPT } from '../src/judgements/needs-action.js'
import { DESTINATION, DOCS } from '../src/ports.js'
import { IDENTITY } from '../src/identity.js'
import { BACKENDS, settings } from '../src/settings.js'
import { setup } from './helpers.js'

const design = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../design/doc-triage.app.json'), 'utf8')) as Record<string, any>

describe('the design file', () => {
  it('names the app', () => {
    expect(IDENTITY).toEqual(design.identity)
  })

  it('has the settings of the app, with their types, defaults and variables', () => {
    expect(settings.keys.sort()).toEqual(Object.keys(design.settings).sort())
    expect(design.settings.backend.choices).toEqual([...BACKENDS])
    const config = settings.resolve({}, {}).config
    expect(config).toMatchObject({ backend: design.settings.backend.default, capUsd: design.settings.capUsd.default })
    expect(settings.fromEnv({ DOCTRIAGE_FOLDER: '/x' }, 'cli').values).toEqual({ folder: '/x' })
    for (const [key, def] of Object.entries<any>(design.settings)) {
      if (def.env) expect(settings.fromEnv({ [def.env]: def.type === 'positive' ? '2' : def.type === 'enum' ? def.choices[1] : 'x' }, 'cli').values, `${key} reads ${def.env}`).not.toEqual({})
    }
  })

  it('has the folder limits of the port', () => {
    const { kind, root_setting, ...limits } = design.ports.docs
    expect(kind).toBe('folder')
    expect(root_setting).toBe('folder')
    expect(DOCS).toEqual(limits)
  })

  it('asks what the judgement says', () => {
    const j = design.judgements.needs_action
    expect(PROMPT).toBe(j.system)
    expect(NEEDS_ACTION).toEqual({ listKey: j.list_key, batchSize: j.batch_size, maxTokens: j.max_tokens, temperature: j.temperature })
    expect(Object.keys(j.entry.properties).sort()).toEqual(Object.keys(Entry.shape).sort())
    expect(j.entry.required.sort()).toEqual(Object.entries(Entry.shape).filter(([, v]) => !v.isOptional()).map(([k]) => k).sort())
    expect(j.id_field).toBe('documentId')
  })

  it('has the move decision of the app', () => {
    const m = design.decisions.move
    expect(MOVE.maxMoves).toBe(m.maxMoves)
    expect(m.fingerprint).toBe('text') // the app passes no fingerprint function: the default is the text one
    expect(m.plan.to).toBe(`${DESTINATION}/{id}`)
    expect(m.plan.where).toEqual({ field: 'needsAction', equals: true })
    expect(DOCS.skipFolders).toContain(DESTINATION)
    expect(design.decisions.undo.of).toBe('move')
  })

  it('has the actions of the app, with the stop each declares and the decision each stages', () => {
    const described = setup().app.session.describe().actions
    expect(described.map((a) => a.name).sort()).toEqual(Object.keys(design.actions).sort())
    for (const a of described) expect(a.stop, a.name).toBe(design.actions[a.name].stop)
    const inputs = (name: string) => Object.keys(design.actions[name].flow.nodes[0].output_schema.properties)
    expect(inputs('review')).toEqual(['again'])
    expect(described.find((a) => a.name === 'review')!.input).toMatchObject({ properties: { again: { type: 'boolean' } } })
    expect(Object.entries<any>(design.actions).filter(([, a]) => a.decision).map(([n, a]) => [n, a.decision])).toEqual([['move', 'move'], ['undo', 'undo']])
  })

  it('returns what the review action of the design returns', async () => {
    const s = setup({ files: { 'a.txt': 'x' } })
    const r = (await s.run('review')).result
    const returned: string[] = design.actions.review.returns
    // the design names the state keys; the app keeps them in one result
    // `truncated` is only there when the listing stopped early, `firstError` only when a call went wrong
    for (const key of returned.filter((k) => k !== 'truncated' && k !== 'firstError')) expect(r, key).toHaveProperty(key)
    expect(returned).toEqual(expect.arrayContaining(Object.keys(r)))
  })
})
