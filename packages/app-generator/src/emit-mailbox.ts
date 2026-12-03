// What a design's `mailbox` ports become: src/mailboxes.ts. The file holds what the design says about each mailbox (route, what no
// model may read, window) and one function that turns a host-supplied provider into the items a judgement reads, behind the shared
// privacy gate. The provider itself (IMAP, Apple Mail and so on) is platform code the host writes; nothing here opens a connection.
// Nothing is written for a design that has no mailbox port.
import type { AppDesign, DesignMailboxPort } from '@buildaharness/flow-spec/design'
import { Lines, importsUsed, prop, str, type ImportCandidate } from './text.js'

const MAIL = '@buildaharness/runtime/mail'

export const mailboxPorts = (d: Pick<AppDesign, 'ports'>): [string, DesignMailboxPort][] =>
  Object.entries(d.ports ?? {}).flatMap(([name, p]) => (p.kind === 'mailbox' ? [[name, p] as [string, DesignMailboxPort]] : []))

export function mailboxesFile(d: Pick<AppDesign, 'ports'>, header: string): string {
  const code = new Lines()
  const exceptKinds = mailboxPorts(d).some(([, p]) => p.all_folders_except !== undefined)
  const listWithheld = mailboxPorts(d).some(([, p]) => p.list_withheld)
  code.push('/** What the design says about one mailbox. */')
  code.block('export interface MailboxDef {', () => {
    code.push('readonly route: string', 'readonly readSetting: string', 'readonly excludeFolders: readonly string[]', 'readonly excludeSenders: readonly string[]', 'readonly folder?: string', ...(exceptKinds ? ["readonly exceptKinds?: readonly ('sent' | 'drafts' | 'trash' | 'junk')[]"] : []), ...(listWithheld ? ['readonly listWithheld?: boolean'] : []), 'readonly windowDays?: number', 'readonly maxThreads?: number')
  })
  code.blank()
  code.push('/** What the design says about each mailbox. The setting named here must be on before a model reads any mail from it. */')
  code.block('export const MAILBOXES = {', () => {
    for (const [name, p] of mailboxPorts(d)) {
      const parts = [
        `route: ${str(p.route)}`,
        `readSetting: ${str(p.read_setting)}`,
        `excludeFolders: [${(p.exclude_folders ?? []).map(str).join(', ')}]`,
        `excludeSenders: [${(p.exclude_senders ?? []).map(str).join(', ')}]`,
        ...(p.folder ? [`folder: ${str(p.folder)}`] : []),
        ...(p.all_folders_except ? [`exceptKinds: [${p.all_folders_except.map(str).join(', ')}]`] : []),
        ...(p.list_withheld ? ['listWithheld: true'] : []),
        ...(p.window_days !== undefined ? [`windowDays: ${p.window_days}`] : []),
        ...(p.maxThreads !== undefined ? [`maxThreads: ${p.maxThreads}`] : []),
      ]
      code.push(`${prop(name)}: { ${parts.join(', ')} },`)
    }
  }, '} as const satisfies Record<string, MailboxDef>')
  code.blank()
  code.push('/** The mailbox of a design as the app is given it: a host that has no mailbox connected fails here, when asked. */')
  code.block('export function connectMailbox(host: MailboxHost | undefined, name: MailboxName, mayRead: boolean): MailThreadItems {', () => {
    code.push('if (!host) throw new AppActionError(`No mailbox is connected (${name}).`)', 'return openMailbox(host, name, mayRead)')
  })
  code.blank()
  code.push('export type MailboxName = keyof typeof MAILBOXES', '')
  code.push('/** Written by the host: the provider for a route. Never opened here. */')
  code.block('export interface MailboxHost {', () => {
    code.push('provider(name: MailboxName, route: string): EmailProvider')
  })
  code.blank()
  code.push('/**', ' * The threads of a mailbox as items a judgement can read. Only reads: no change to the mail is reachable from it. While `mayRead` is false,', ' * or for a folder, sender or domain the design excludes, no thread is listed and none is returned by id.', ' */')
  code.block('export function openMailbox(host: MailboxHost, name: MailboxName, mayRead: boolean, now: () => number = Date.now): MailThreadItems {', () => {
    code.push('const def: MailboxDef = MAILBOXES[name]')
    code.push('const provider = host.provider(name, def.route)')
    code.push('const account = { ...provider.account, aieliaMayRead: mayRead, excludedFolders: [...def.excludeFolders], excludedSenders: [...def.excludeSenders] }')
    code.push('const source = { ...mailSourceOf(provider), account }')
    const extra = [...(exceptKinds ? ['...(def.exceptKinds ? { exceptKinds: def.exceptKinds } : {})'] : []), ...(listWithheld ? ['...(def.listWithheld ? { listWithheld: true } : {})'] : [])]
    code.push(`const inner = mailThreadSource(source, { folderId: def.folder${extra.map((e) => `, ${e}`).join('')} })`)
    code.push('const windowStart = (): string | undefined => (def.windowDays !== undefined ? new Date(now() - def.windowDays * 86_400_000).toISOString() : undefined)')
    code.block('return {', () => {
      code.push('...inner,', 'mail: source,')
      code.push('list: (options = {}) => inner.list({ since: windowStart(), ...(def.maxThreads !== undefined ? { limit: def.maxThreads } : {}), ...options }),')
    }, '}')
  })
  const candidates: ImportCandidate[] = [
    { module: MAIL, name: 'mailSourceOf' },
    { module: MAIL, name: 'mailThreadSource' },
    { module: MAIL, name: 'EmailProvider', type: true },
    { module: MAIL, name: 'MailThreadItems', type: true },
    { module: '@buildaharness/runtime', name: 'AppActionError' },
  ]
  const imports = importsUsed(code.toString(), candidates).render()
  return `${header}\n\n${imports}\n\n${code.toString()}\n`
}
