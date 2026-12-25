import { describe, expect, it } from 'vitest'
import { createMemorySettingsStore } from '../parts/settings-store'
import { EMAIL_SUBCOMMANDS, emailUsageLines, formatEmailCommand, parseEmailCommand } from './mail-command'
import { nextMailFirstRunStep } from './mail-first-run'
import { loadLocalAccounts, loadLocalPrivacy, localAccountId, removeLocalAccountList, saveLocalAccounts, windowFor } from './mail-account-settings'
import { forwardDraft, pendingSuggestions, stagedFromDraft, suggestionPreview } from './mail-reply-compose'
import { SpendCapReachedError } from '../spend'
import { proposalDropped } from './mail-chat-proposal'
import { DEFAULT_REVIEW_WINDOW } from './mail-review-window'

describe('mail command', () => {
  it('parses a subcommand, in any case, and words the unknown and the unconnected', () => {
    expect(parseEmailCommand([])).toMatchObject({ kind: 'help' })
    expect(parseEmailCommand(['SPAM', 'move'])).toEqual({ kind: 'run', sub: 'spam', args: ['move'], message: expect.stringContaining('/email spam: ') })
    expect(parseEmailCommand(['nope'])).toMatchObject({ kind: 'unknown', word: 'nope' })
    expect(emailUsageLines()).toHaveLength(EMAIL_SUBCOMMANDS.length + 1)
    expect(formatEmailCommand(parseEmailCommand(['todo']), false)[1]).toContain('No mail account is connected')
    expect(formatEmailCommand(parseEmailCommand(['todo']), true)).toHaveLength(1)
  })
})

describe('mail first run', () => {
  it('asks for the account, then the AI, then is ready', () => {
    expect(nextMailFirstRunStep({ account: false, connection: true })).toBe('account')
    expect(nextMailFirstRunStep({ account: true, connection: false })).toBe('ai')
    expect(nextMailFirstRunStep({ account: true, connection: true })).toBe('ready')
  })
})

describe('account settings', () => {
  it('keeps the local accounts, defaults a local account to not readable and a window to the default', async () => {
    const settings = createMemorySettingsStore() as never as Parameters<typeof loadLocalAccounts>[0]
    expect(await loadLocalAccounts(settings)).toEqual([])
    await saveLocalAccounts(settings, [{ id: 'a', label: 'A' }])
    expect(await loadLocalAccounts(settings)).toEqual([{ id: 'a', label: 'A' }])
    expect(localAccountId('a')).toBe('local:a')
    expect(await loadLocalPrivacy(settings, 'a')).toEqual({ aieliaMayRead: false, excludedFolders: [], excludedSenders: [] })
    expect(await windowFor(settings, 'local:a')).toBe(DEFAULT_REVIEW_WINDOW)
    await removeLocalAccountList(settings)
  })
})

describe('reply compose', () => {
  const draft = { threadId: 't', to: [{ address: 'a@x.example' }], subject: 'Re: hi', body: 'text', meta: { suggestions: [{ state: 'pending', span: { quote: 'q' }, replacement: '' }, { state: 'accepted', span: { quote: 'z' }, replacement: 'y' }] } }
  it('lists what is pending, previews it, and stages the message', () => {
    expect(pendingSuggestions(draft)).toHaveLength(1)
    expect(suggestionPreview(draft.meta.suggestions[0]!)).toEqual({ before: 'q', after: '(removed)' })
    const m = stagedFromDraft(draft, { cc: 'c@x.example', to: 'b@x.example' })
    expect(m).toMatchObject({ threadId: 't', subject: 'Re: hi', textBody: 'text', to: [{ address: 'b@x.example' }], cc: [{ address: 'c@x.example' }], bcc: [] })
    expect(stagedFromDraft(draft).to).toEqual(draft.to)
  })
})

describe('small things said to the person', () => {
  it('a forwarded header gives the date as words, and keeps one it cannot read', () => {
    const body = (date: string): string => forwardDraft({ from: { address: 'a@b.c' }, to: [], date, subject: 's', textBody: 't' }).body
    expect(body('2026-10-31T04:00:00.000Z')).not.toContain('2026-10-31T')
    expect(body('yesterday')).toContain('Date: yesterday')
  })
  it('a cap under a cent is not reported as $0.00', () => {
    expect(new SpendCapReachedError(0.001, 0.0012).message).toContain('cap of $0.001 has been reached ($0.0012 spent)')
  })
  it('a dropped delete says that deleting is not available', () => {
    const can = { move: true, trash: false, saveDraft: true, send: false }
    expect(proposalDropped({ action: 'trash' }, can)).toMatch(/Deleting is not available/)
    expect(proposalDropped({ action: 'archive' }, can)).toMatch(/nothing here I can apply/)
  })
})
