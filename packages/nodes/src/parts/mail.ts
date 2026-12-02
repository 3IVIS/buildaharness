// The mail contract: the read side of a mailbox behind the privacy gate, the write side behind the account's switches, and the
// ItemSource a judgement reads from. Imported from the runtime's mail subpath (browser-safe). The host supplies the provider
// (IMAP, Apple Mail): a design's `mailbox` port names the route and what no model may read. Missing in every framework: an export has
// no place for a provider, and refuses a design with a mailbox port.
import { bool, code, effects, list, num, obj, part, port, reports, str, note } from './schema'

const MAIL = '@buildaharness/runtime/mail'

const thread = obj({ id: str, accountId: str, subject: str, messageIds: list(str), folderIds: list(str), lastMessageAt: str, unread: bool }, ['id', 'accountId', 'subject', 'messageIds', 'lastMessageAt'])
const page = obj({ items: list(thread), nextPageToken: str }, ['items'])
const permissions = obj({ move: bool, send: bool, delete: bool }, ['move', 'send', 'delete'])

export const mailParts = [
  part({
    id: 'parts.mail_source',
    description: 'The threads of a mailbox as items a judgement can read, behind the privacy gate: nothing is listed or returned while the account is not switched on for a model to read, or for a folder, sender or domain that is excluded. The read side of a mail provider carries nothing that changes mail.',
    kind: 'code',
    role: 'wiring',
    implementation: {
      import: MAIL,
      exports: ['mailSourceOf', 'mailThreadSource', 'listAllItems', 'mayReadText', 'mayReadMessage', 'senderExcluded', 'folderExcluded', 'loadMailPrivacy', 'saveMailPrivacy', 'applyMailPrivacy'],
      types: ['MailSource', 'ItemSource', 'ItemPage', 'ItemListOptions', 'ItemChanges', 'MailThreadSourceOptions', 'MailPrivacy', 'EmailProvider'],
    },
    operations: [
      { export: 'mailSourceOf', description: 'The read side of a provider.', input: obj(), code: [code('provider', 'The mail provider the host supplies.', 'EmailProvider')], returns: 'MailSource' },
      { export: 'mailThreadSource', description: 'The threads of one folder (default the inbox) as an ItemSource.', input: obj({ folderId: str }), code: [code('source', 'The read side of a provider.', 'MailSource')], returns: 'ItemSource' },
      { export: 'mailThreadSource', method: 'list', description: 'One page of readable threads.', input: obj({ pageToken: str, limit: num, since: str }), code: [], output: page, returns: 'ItemPage' },
      { export: 'mailThreadSource', method: 'get', description: 'One readable thread, or nothing.', input: obj({ id: str }, ['id']), code: [], output: thread },
      { export: 'listAllItems', description: 'Every item of a source, following the cursor.', input: obj({ since: str, pageSize: num, maxPages: num }), code: [code('source', 'The source.', 'ItemSource')], output: {} },
      { export: 'mayReadText', description: 'May the text of mail from a sender in a folder be given to a model?', input: obj({ folder: str, sender: str }, ['folder', 'sender']), code: [code('account', 'The account with its privacy switches.')], output: bool },
      { export: 'senderExcluded', description: 'Is a sender excluded, by address or @domain?', input: obj({ excludedSenders: list(str), sender: str }, ['excludedSenders', 'sender']), code: [], output: bool },
      { export: 'folderExcluded', description: 'Is a folder excluded, by id or name?', input: obj({ excludedFolders: list(str), folder: str }, ['excludedFolders', 'folder']), code: [], output: bool },
      { export: 'loadMailPrivacy', description: 'The privacy settings of an account; off when never set.', input: obj({ accountId: str }, ['accountId']), code: [code('store', 'The settings store.', 'SettingsStore')], returns: 'MailPrivacy' },
    ],
    ports: [port('provider', 'EmailProvider', 'The mail backend, written by the host for the route the design names.')],
    effects: effects('read', [], ['the mail server the provider talks to']),
    failure: reports('A provider failure is a rejected promise with an EmailProviderError (not_found, unauthorized, rate_limited, unavailable). A thread the gate refuses is absent, not an error.', [], ['EmailProviderError']),
    outsideText: [{ field: 'subject', wrapped: false }],
    limits: 'Subjects and bodies are outside text: wrap them before a model reads them. The gate is checked on every listing and every get; a message of a thread that fails it hides the whole thread.',
    docs: note('Mail contract'),
  }),
  part({
    id: 'parts.mail_writer',
    description: 'The write side of a mail provider behind the account\'s switches: moving, labelling, starring, marking read and saving a draft are allowed by default; sending and permanent deletion are off until the owner turns them on. A refused action never reaches the server, and the switches are read on every call.',
    kind: 'code',
    role: 'wiring',
    implementation: {
      import: MAIL,
      exports: ['mailWriterOf', 'GuardedProvider', 'normalisePermissions', 'DEFAULT_PERMISSIONS', 'EmailProviderError'],
      types: ['MailWriter', 'AccountPermissions', 'EmailProvider', 'DraftInput'],
    },
    operations: [
      { export: 'mailWriterOf', description: 'The write side of a provider, guarded.', input: obj(), code: [code('provider', 'The mail provider the host supplies.', 'EmailProvider'), code('permissions', 'Called on every action: the account\'s switches.')], returns: 'MailWriter' },
      { export: 'mailWriterOf', method: 'move', description: 'Move messages so their only folder is the one given.', input: obj({ messageIds: list(str), folderId: str }, ['messageIds', 'folderId']), code: [] },
      { export: 'mailWriterOf', method: 'send', description: 'Send a saved draft, if the send switch is on.', input: obj({ draftId: str }, ['draftId']), code: [] },
      { export: 'mailWriterOf', method: 'delete', description: 'Move to Trash; remove for good only if the delete switch is on.', input: obj({ messageIds: list(str) }, ['messageIds']), code: [] },
      { export: 'normalisePermissions', description: 'Fill the defaults: move on, send off, delete off.', input: obj({ move: bool, send: bool, delete: bool }), code: [], output: permissions, returns: 'AccountPermissions' },
    ],
    ports: [port('provider', 'EmailProvider', 'The mail backend, written by the host.')],
    effects: effects('irreversible', [], ['the mail server the provider talks to']),
    approval: 'caller',
    failure: closed_not_permitted(),
    limits: 'It enforces the switches, not the approval: a send or a move of several messages is shown to the person and approved by the app before it calls this.',
    docs: note('Mail contract'),
  }),
]

function closed_not_permitted() {
  return reports('A switched-off action rejects with an EmailProviderError of code not_permitted before the provider is called.', [], ['EmailProviderError'])
}

