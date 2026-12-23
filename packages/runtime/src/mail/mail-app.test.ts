import { describe, expect, it } from 'vitest'
import { FakeEmailProvider, generateSyntheticMailbox } from './testkit/index'
import { InMemoryEmailCache } from './mail-cache'
import { syncAccount } from './mail-sync'
import { EmailActionLog, undoAction } from './mail-change'
import { OrganiseSession, SnoozeStore, runMailOrganiseTool, type OrganisePolicy } from './mail-organise-tools'
import { RuleStore, proposeUserStatedRule, approveRule } from './mail-rules'
import { applyRulesToNewMailWith, previewRuleOnExistingWith, rescanFiled, type RunOrganise } from './mail-rules-apply'
import { createMailboxEmailAppWith, EMAIL_ACTION_INPUTS } from './mail-app'
import { resultOf } from '../parts/app'
import { MailWorkbench } from './mail-workbench'

// A policy that allows every read-only organising tool: the host binds its own in a real app.
const policy: OrganisePolicy = { evaluate: () => ({ decision: 'ALLOW', reason: 'test' }), classOf: () => 'reversible' }
const runOrganise: RunOrganise = (name, args, d) => runMailOrganiseTool(name, args, d, policy)
const NOW = () => '2026-11-02T00:00:00.000Z'

async function open() {
  const provider = new FakeEmailProvider(generateSyntheticMailbox())
  const cache = new InMemoryEmailCache()
  await syncAccount(provider, cache)
  return { provider, cache }
}

describe('parts.mail_app', () => {
  it('without a workbench only search is there; with one the organise actions are too', async () => {
    const { provider, cache } = await open()
    expect(createMailboxEmailAppWith({ provider }, runOrganise).describe().actions.map((a) => a.name)).toEqual(['search'])
    const wb = new MailWorkbench({ provider, cache, model: async () => '{}', now: NOW, ports: { readTools: { definitions: [], isTool: () => false, run: async () => ({ ok: true, text: '', citations: [] }) }, draft: async () => ({ ok: false, reason: 'none' }) } })
    await wb.refresh()
    const names = createMailboxEmailAppWith({ provider, workbench: wb }, runOrganise).describe().actions.map((a) => a.name)
    for (const n of Object.keys(EMAIL_ACTION_INPUTS).filter((k) => k !== 'reply' && k !== 'review')) expect(names).toContain(n)
  })
  it('one message moves at once and undoChange puts it back; several wait for a decision', async () => {
    const { provider, cache } = await open()
    const wb = new MailWorkbench({ provider, cache, model: async () => '{}', now: NOW, ports: { readTools: { definitions: [], isTool: () => false, run: async () => ({ ok: true, text: '', citations: [] }) }, draft: async () => ({ ok: false, reason: 'none' }) } })
    await wb.refresh()
    const app = createMailboxEmailAppWith({ provider, workbench: wb }, runOrganise)
    const ids = (await provider.listMessages('fld-inbox', { limit: 100 })).items.map((m) => m.id)
    const one = await resultOf(app.start('organise', { tool: 'mail_move', args: { messageIds: [ids[0]], folder: 'Projects' } }))
    expect(one.status).toBe('applied')
    expect((await resultOf(app.start('undoChange', { actionId: one.actionId })))[0]).toMatch(/restored/)
    const many = await resultOf(app.start('organise', { tool: 'mail_move', args: { messageIds: ids.slice(0, 3), folder: 'Projects' } }))
    expect(many.status).toBe('preview')
    expect(many.decision).toBeDefined()
    expect((await provider.listMessages('fld-projects', { limit: 100 })).items).toEqual([])
  })
  it('a task whose every model call fails ends in an error that says so, not in an empty result', async () => {
    const { provider, cache } = await open()
    const wb = new MailWorkbench({ provider, cache, model: async () => { throw new Error('Failed to authenticate: login expired') }, now: NOW, ports: { readTools: { definitions: [], isTool: () => false, run: async () => ({ ok: true, text: '', citations: [] }) }, draft: async () => ({ ok: false, reason: 'none' }) } })
    await wb.refresh()
    const app = createMailboxEmailAppWith({ provider, workbench: wb }, runOrganise)
    for (const [name, input] of [['filing', { days: 30 }], ['spam', { days: 30 }], ['catchUp', { window: 30 }]] as const) {
      const out = await app.start(name as 'filing', input as never).done
      expect(out.status, name).toBe('failed')
      expect(JSON.stringify(out)).toMatch(/The AI did not answer/)
      expect(JSON.stringify(out)).toMatch(/login expired/)
    }
  })
})

describe('parts.mail_rules_apply', () => {
  it('a rule on existing mail is only a preview; a missing or inactive rule gives nothing', async () => {
    const { provider, cache } = await open()
    const store = new RuleStore()
    const account = provider.account
    const sender = (await cache.queryMessages({}, { offset: 0, limit: 10 })).items[0]!.from.address
    const rule = proposeUserStatedRule(store, account.id, { kind: 'sender', address: sender }, { type: 'mark_read' }, NOW)!
    const organise = { account, action: { cache, provider, log: new EmailActionLog(), now: NOW }, session: new OrganiseSession(), snoozes: new SnoozeStore() }
    const d = { store, organise, account, cache, gate: { check: async () => ({ eligible: true as const }) }, now: NOW, model: async () => '{}' }
    expect(await previewRuleOnExistingWith('nope', [], d as never)).toBeUndefined()
    expect(await previewRuleOnExistingWith(rule.id, [], d as never)).toBeUndefined() // proposed, not active
    approveRule(store, rule.id)
    const r = await applyRulesToNewMailWith([], d as never, runOrganise)
    expect(r).toMatchObject({ applied: [], pending: [] })
  })
  it('rescanFiled leaves a store with no filings alone', async () => {
    const { provider, cache } = await open()
    const ctx = { cache, provider, log: new EmailActionLog() }
    expect(await rescanFiled(new RuleStore(), { check: async () => ({ eligible: true }) }, ctx as never, NOW)).toEqual([])
    void undoAction
  })
})
