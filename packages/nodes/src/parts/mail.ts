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
  part({
    id: 'parts.mail_change',
    description: 'Organising mail as a decision: a change (move, label, archive, read, star) is previewed row by row (subject, folders and marks before and after), shown to a person, applied only for exactly the messages and change that were shown, logged with the state before, and put back through that log. A message that changed since is reported on undo, never touched. More than one message needs a confirmation; no more than 200 in a request. The log is in memory for the session.',
    kind: 'code',
    role: 'step',
    implementation: {
      import: MAIL,
      exports: ['previewChange', 'applyChange', 'undoAction', 'createMailDecisions', 'EmailActionLog', 'describeChange', 'pendingChangeKind', 'organiseApprovalKind', 'junkMoveApprovalKind', 'undoChangeKind', 'BULK_CEILING_PER_TURN'],
      types: ['EmailChange', 'MessageState', 'MailAction', 'PreviewRow', 'BulkPreview', 'UndoResult', 'ActionContext', 'MailCachePort', 'MailDecisions'],
    },
    operations: [
      {
        export: 'previewChange',
        description: 'What a change would touch, row by row. Changes nothing.',
        input: obj({ change: obj({ type: str, folderId: str, add: bool, starred: bool, read: bool }, ['type']), messageIds: list(str) }, ['change', 'messageIds']),
        code: [code('provider', 'The mail provider, behind the account\'s switches. The context also holds a cache (it may remember nothing), the log and the clock.', 'EmailProvider')],
        returns: 'BulkPreview',
      },
      {
        export: 'applyChange',
        description: 'Applies a change and logs it with the state before. Several messages need confirmed: true; more than the ceiling is refused.',
        input: obj({ change: obj({ type: str, folderId: str, add: bool, starred: bool, read: bool }, ['type']), messageIds: list(str), confirmed: bool }, ['change', 'messageIds']),
        code: [code('provider', 'As above.', 'EmailProvider')],
        returns: 'MailAction',
      },
      {
        export: 'undoAction',
        description: 'Puts each message back as it was, unless it changed since the action or is gone: those are reported.',
        input: obj({ actionId: str }, ['actionId']),
        code: [code('provider', 'As above.', 'EmailProvider')],
        returns: 'UndoResult',
      },
    ],
    ports: [port('provider', 'EmailProvider', 'The mail backend, written by the host.', { required: true })],
    effects: effects('reversible', ['the mailbox: folders, read and star marks'], ['the mail server the provider talks to']),
    approval: 'built_in',
    failure: reports('Refused with an EmailActionError: ceiling, needs_confirmation, not_found, already_undone; partial carries the changes that did happen so they can be undone. A provider failure is an EmailProviderError.', [], ['EmailActionError', 'EmailProviderError']),
    codegen: [
      { template: 'decision.mail_organise', use: 'decision', operation: 'applyChange', provides: ['EmailProvider'] },
      { template: 'decision.mail_junk_move', use: 'decision', operation: 'applyChange', provides: ['EmailProvider'] },
      { template: 'decision.mail_restore', use: 'decision', operation: 'undoAction', provides: ['EmailProvider'] },
    ],
    limits: 'Only an approval applies a change: use it through parts.approval and never offer approve to a model. The log lives in the session (no stored log yet), so a restore reaches changes made since the app opened. Mail text in a subject is outside text.',
    docs: note('Mail contract'),
  }),
  part({
    id: 'parts.mail_send',
    description: 'Sending mail as a decision: the message is staged and shown with every recipient (Cc and Bcc included) and a warning for one who is not on the thread; nothing leaves until a person approves exactly what was shown. Text with a marked gap or an unverified mark is refused. A send is claimed once; one that failed part way needs a new approval that says it may have gone. An optional delay holds an approved message as a draft, and undo inside the delay deletes it. The account\'s send switch stays the owner\'s.',
    kind: 'code',
    role: 'step',
    implementation: {
      import: MAIL,
      exports: ['createSendCoordinator', 'SendCoordinator', 'sendKind', 'fingerprintMessage', 'parseAddressList', 'offThreadRecipients', 'checkOutgoingText', 'findGaps', 'createProviderSender', 'EmailSendError', 'formatSendApproval', 'MAYBE_SENT_WARNING'],
      types: ['StagedMessage', 'StagedSend', 'SendOptions', 'SendStatus', 'OutgoingTextProblem'],
    },
    operations: [
      {
        export: 'createSendCoordinator',
        description: 'The coordinator that stages, restages, approves, releases and undoes sends over a provider.',
        input: obj({ delaySeconds: num }),
        code: [code('provider', 'The mail provider, behind the account\'s switches.', 'EmailProvider')],
        returns: 'SendCoordinator',
      },
      {
        export: 'createSendCoordinator',
        method: 'stage',
        description: 'Stages a message and shows it: the fingerprint to approve, the warnings and the approval text. Refuses no recipient and text with a gap or an unverified mark.',
        input: obj({ to: list(obj({ address: str }, ['address'])), cc: list(obj({ address: str }, ['address'])), bcc: list(obj({ address: str }, ['address'])), subject: str, textBody: str, threadId: str }, ['to', 'subject', 'textBody']),
        code: [],
        output: obj({ id: str, fingerprint: str, warnings: list(str), approvalText: str }, ['id', 'fingerprint', 'warnings', 'approvalText']),
      },
    ],
    ports: [port('provider', 'EmailProvider', 'The mail backend, written by the host.', { required: true })],
    effects: effects('irreversible', ['the Sent folder and the recipients\' mail; a draft while it is held'], ['the mail server the provider talks to']),
    approval: 'built_in',
    failure: reports('Refused with an EmailSendError: unknown_staged, needs_reapproval, not_pending, no_recipient, bad_address, unfilled_gap, unverified_text, maybe_sent (the message may have been sent). A send the account\'s switch refuses is not_permitted before the server is reached.', [], ['EmailSendError', 'EmailProviderError']),
    codegen: [{ template: 'decision.mail_send', use: 'decision', operation: 'createSendCoordinator', provides: ['EmailProvider'] }],
    limits: 'Only an approval sends: use it through parts.approval and never offer approve to a model. A sent message cannot be recalled; undo works only while it is held. Subjects and bodies are outside text.',
    docs: note('Mail contract'),
  }),
  part({
    id: 'parts.mail_providers',
    description: 'The three mail backends behind the one provider interface: Gmail and Microsoft Graph over a fetch-like network port and a token source, and IMAP over a transport port, with their pure protocol helpers (MIME header and body coding, IMAP wire parsing, provider presets). Credentials never enter the part: the token source and the transport are ports the host writes over its secret store and its sockets.',
    kind: 'code',
    role: 'step',
    implementation: {
      import: MAIL,
      exports: ['createGmailProvider', 'createGraphProvider', 'createImapProvider', 'GmailEmailProvider', 'GraphEmailProvider', 'ImapEmailProvider', 'networkFromFetch', 'imapPreset', 'IMAP_PRESETS', 'buildRawMessage', 'parseRawMessage', 'parseMail', 'parseHeaders', 'decodeEncodedWords', 'SignInNeededError'],
      types: ['NetworkPort', 'NetworkRequest', 'NetworkResponse', 'FetchLike', 'TokenSource', 'ImapTransport', 'ImapCommand', 'GmailProviderOptions', 'GraphProviderOptions', 'ImapProviderOptions', 'ImapPreset'],
    },
    operations: [
      {
        export: 'createGmailProvider',
        description: 'The Gmail provider for an account, over the Gmail REST API.',
        input: obj({}),
        code: [code('account', 'The account.', 'Account'), code('network', 'The network port.', 'NetworkPort'), code('tokens', 'The token source.', 'TokenSource')],
        returns: 'EmailProvider',
      },
      {
        export: 'createGraphProvider',
        description: 'The Microsoft Graph provider (Outlook mail) for an account.',
        input: obj({}),
        code: [code('account', 'The account.', 'Account'), code('network', 'The network port.', 'NetworkPort'), code('tokens', 'The token source.', 'TokenSource')],
        returns: 'EmailProvider',
      },
      {
        export: 'createImapProvider',
        description: 'The IMAP provider for an account, over a transport that runs raw commands.',
        input: obj({}),
        code: [code('account', 'The account.', 'Account'), code('transport', 'The IMAP transport.', 'ImapTransport')],
        returns: 'EmailProvider',
      },
    ],
    ports: [
      port('network', 'NetworkPort', 'A fetch-like request function, written by the host (the page fetch, or a native one).', { required: true }),
      port('tokens', 'TokenSource', 'A valid access token per account, or SignInNeededError when the person must sign in again.', { required: true }),
      port('transport', 'ImapTransport', 'Runs IMAP commands over a socket; only for IMAP.'),
    ],
    effects: effects('irreversible', ['the remote mailbox, through whatever the provider call does'], ['the mail server', 'the token endpoint']),
    approval: 'none',
    failure: reports('Rejects with an EmailProviderError (auth, not_found, rate_limited, network, unsupported, not_permitted); a sign-in problem is a SignInNeededError from the token source, left to propagate.', [], ['EmailProviderError', 'SignInNeededError']),
    limits: 'Wrap the provider in the guarded provider so a switched-off action never reaches a server. Mail text is outside text. Reading the mail already on this computer (Apple Mail) is not in this part yet.',
    docs: note('Mail contract'),
  }),
]

function closed_not_permitted() {
  return reports('A switched-off action rejects with an EmailProviderError of code not_permitted before the provider is called.', [], ['EmailProviderError'])
}

