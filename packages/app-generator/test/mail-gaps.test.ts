// @vitest-environment node
// Waves 8 and 9 (Email proof gaps D1, D3-D11): the new design keys for mail, what they generate, what the validator refuses, and that a design
// without them generates what it did before. The runtime options (D5 `exceptKinds`, D7 `immediateRestore`, D8 `applyWithoutAsking`, D6 `changes()`,
// D11 `chunkBeforeRender`/`listWithheld`) exist since wave 9: the emitted text is pinned here and the proof (packages/proofs) runs it.
import { readFileSync, readdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GeneratorError, generateProject, loadCatalogue } from '../src/index.js'
import { REPO } from './support.js'
import type { Design } from './designs.js'

const MAIL = join(REPO, 'packages/app-generator/test/fixtures/mail-actions/mail-actions.app.json')
const PROOF = join(REPO, 'packages/proofs/fixtures/email-proof/email-proof.app.json')
const load = async (path: string): Promise<Design> => JSON.parse(await readFile(path, 'utf8'))
/** The cases of a fixture's folder: the generator wants the design's cases beside it. */
const casesOf = (path: string) => readdirSync(join(path, '..', 'cases')).map((f) => ({ name: f, text: readFileSync(join(path, '..', 'cases', f), 'utf8') }))
const MAIL_CASES = casesOf(MAIL)
const PROOF_CASES = casesOf(PROOF)
const gen = (d: Design) => generateProject(d, { cases: d.identity.id === 'email-proof' ? PROOF_CASES : MAIL_CASES })
const refusal = (d: Design): string => {
  try {
    gen(d)
  } catch (e) {
    return e instanceof GeneratorError ? e.issues.map((i) => `${i.path}: ${i.message}`).join('\n') : String(e)
  }
  return ''
}
const text = (d: Design, path: string): string => gen(d).find((f) => f.path === path)!.content

/** The mail-actions design with every new mail key. */
async function full(): Promise<Design> {
  const d = await load(MAIL)
  d.features = [{ id: 'organise-without-asking', description: 'Single changes apply at once.', kind: 'switch', who: 'user' }]
  d.ports.inbox.all_folders_except = ['sent', 'drafts', 'trash', 'junk']
  d.decisions.organise.apply_without_asking = { feature: 'organise-without-asking' }
  delete d.decisions.junk.irreversible
  d.decisions.restore.of = ['organise', 'junk']
  d.decisions.restore.undo = 'immediate'
  d.decisions.restore.change_log = 'exposed'
  d.ports.inbox.list_withheld = true
  return d
}

describe('mail design keys of wave 8', () => {
  it('a design without them generates none of their code', async () => {
    const d = await load(MAIL)
    const all = gen(d).map((f) => f.content).join('\n')
    for (const word of ['exceptKinds', 'applyWithoutAsking', 'immediateRestore', 'changes()', 'applied?: boolean', 'pinned:', 'own_untrusted']) expect(all).not.toContain(word)
  })

  it('D5 reads every folder but the kinds named, D8 asks the feature, D7 puts back at once, D6 gives the log, D10 one restore for two', async () => {
    const d = await full()
    expect(text(d, 'src/mailboxes.ts')).toContain("exceptKinds: ['sent', 'drafts', 'trash', 'junk']")
    expect(text(d, 'src/mailboxes.ts')).toContain('...(def.exceptKinds ? { exceptKinds: def.exceptKinds } : {})')
    const mail = text(d, 'src/decisions/mail.ts')
    expect(mail).toContain("applyWithoutAsking: () => features.on('organise-without-asking')")
    expect(mail).toContain('immediateRestore: true')
    expect(mail).toContain('features: Features')
    const app = text(d, 'src/app.ts')
    expect(app).toContain('createAppMailDecisions(platform.mailbox, config, features)')
    expect(app).toContain("changeLog: MailDecisions['changes']")
    expect(app).toContain('changeLog: () => mail.changes()')
    expect(text(d, 'src/actions/restore-mail.ts')).toContain("if ('applied' in r) return { staged: false, applied: true, count: r.count }")
  })

  it('D10 refuses a restore that names a decision twice or one that is not a change, and a change nothing restores', async () => {
    const twice = await full()
    twice.decisions.restore.of = ['organise', 'organise']
    expect(refusal(twice)).toContain('a decision is listed twice')
    const bad = await full()
    bad.decisions.restore.of = ['organise', 'send']
    expect(refusal(bad)).toContain('is not an organise or junk_move decision')
    const open = await full()
    open.decisions.restore.of = ['organise']
    expect(refusal(open)).toContain('nothing puts it back')
  })

  it('D5 D8 D9 are refused when they contradict the design', async () => {
    const both = await full()
    both.ports.inbox.folder = 'Archive'
    expect(refusal(both)).toContain('cannot also name one `folder`')
    const on = await full()
    on.features![0].default = true
    expect(refusal(on)).toContain('is on by default')
    const missing = await full()
    missing.decisions.organise.apply_without_asking = { feature: 'nope' }
    expect(refusal(missing)).toContain('is not a feature of the design')
  })

  it('an export refuses every one of them', async () => {
    const { validateDesign } = await import('@buildaharness/flow-spec/design')
    const result = validateDesign(await full(), loadCatalogue(), { exportTo: ['langgraph'] })
    expect(result.ok).toBe(false)
    const paths = !result.ok ? result.issues.map((i) => i.path) : []
    for (const at of ['ports.inbox.all_folders_except', 'decisions.organise.apply_without_asking', 'decisions.restore']) expect(paths).toContain(at)
  })
})

describe('D11 keys of wave 9', () => {
  it('list_withheld reaches mailThreadSource and chunk_before_render reaches judgeBatchFrom', async () => {
    const d = await load(PROOF)
    expect(text(d, 'src/mailboxes.ts')).toContain('...(def.listWithheld ? { listWithheld: true } : {})')
    expect(text(d, 'src/mailboxes.ts')).toContain('listWithheld: true')
    const flows = gen(d).filter((f) => f.path.startsWith('src/actions/')).map((f) => f.content).join('\n')
    expect(flows).toContain('chunkBeforeRender: true,')
    const plain = await load(MAIL)
    expect(gen(plain).map((f) => f.content).join('\n')).not.toMatch(/chunkBeforeRender|listWithheld/)
  })
  it('chunk_before_render needs a mailbox; exports refuse both keys', async () => {
    const { validateDesign } = await import('@buildaharness/flow-spec/design')
    const result = validateDesign(await load(PROOF), loadCatalogue(), { exportTo: ['langgraph'] })
    const paths = !result.ok ? result.issues.map((i) => i.path) : []
    for (const at of ['judgements.triage.chunk_before_render', 'ports.inbox.list_withheld']) expect(paths).toContain(at)
  })
})

describe('judgement keys of wave 8 (the email proof design)', () => {
  it('D1 D3 D4 are in the generated judgement and store; D9 leaves the cap without a default', async () => {
    const d = await load(PROOF)
    const j = text(d, 'src/judgements/triage.ts')
    expect(j).toContain('system: PROMPT,')
    expect(j).not.toContain('UNTRUSTED_CONTENT_PROMPT')
    expect(j).toContain('triagedAt: now(),')
    expect(j).toContain('userOverridden: false,')
    expect(j).toContain('waitingOn: z.object({ address: z.string(), name: z.string().optional() }).optional()')
    expect(j).toContain('new Date(Date.parse(entry.dueDate)).toISOString()')
    expect(text(d, 'src/app.ts')).toContain("{ pinned: (r) => r.userOverridden === true }")
    expect(text(d, 'src/settings.ts')).toMatch(/budgetUsd\?: number/)
  })

  it('refuses a record field that is also in the answer, a normaliser on the wrong field, a pin on nothing, an own notice without the tag, a default on an optional cap', async () => {
    const check = async (mutate: (d: Design) => void, wanted: string): Promise<void> => {
      const d = await load(PROOF)
      mutate(d)
      expect(refusal(d)).toContain(wanted)
    }
    await check((d) => { d.judgements.triage.record_fields.reason = { value: 'x' } }, 'is also a property of the entry')
    await check((d) => { d.judgements.triage.normalise = { priority: 'iso_instant' } }, 'is for a string without `enum`')
    await check((d) => { d.judgements.triage.normalise = { reason: 'iso_instant' } }, 'must be optional')
    await check((d) => { d.judgements.triage.pin = { field: 'nope', equals: true } }, 'is not a property of the entry or a record field')
    await check((d) => { d.judgements.triage.system = 'Triage.' }, 'does not mention <untrusted_external_content>')
    await check((d) => { d.settings.budgetUsd.default = 0.5 }, 'the cap is optional')
  })

  it('an export refuses them', async () => {
    const { validateDesign } = await import('@buildaharness/flow-spec/design')
    const result = validateDesign(await load(PROOF), loadCatalogue(), { exportTo: ['langgraph'] })
    const paths = !result.ok ? result.issues.map((i) => i.path) : []
    for (const at of ['judgements.triage.own_untrusted_notice', 'judgements.triage.record_fields', 'judgements.triage.normalise', 'judgements.triage.pin', 'judgements.triage.entry.properties.waitingOn', 'model.cap']) expect(paths).toContain(at)
  })
})
