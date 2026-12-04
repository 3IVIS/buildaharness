// Approval, changes that can be undone, files in a workspace, and the tool gate.
import { anything, bool, closed, code, effects, list, note, num, obj, oneOf, optional, part, port, reports, RUNTIME, str } from './schema'

const shown = obj({ summary: str, details: str, items: list(obj({ id: str, label: str })), warnings: list(str), reversible: bool }, ['summary', 'reversible'])
const pending = obj({ id: str, kind: str, payload: anything, basis: anything, shown, fingerprint: str, stagedAt: str, origin: oneOf('user', 'untrusted') }, ['id', 'kind', 'fingerprint', 'shown'])
const applied = obj({ status: oneOf('applied', 'refused', 'not_applied', 'outcome_unknown'), result: anything, next: pending, reason: oneOf('unknown', 'in_progress', 'changed', 'invalid'), current: pending, error: str }, ['status'])
const conflicts = list(obj({ id: str, reason: oneOf('changed_since', 'not_found', 'failed') }))
const refused = oneOf('not_found', 'already_undone', 'in_progress', 'unsettled')
const changeResult = obj({ status: oneOf('applied', 'partial', 'nothing', 'needs_confirmation', 'over_ceiling', 'failed'), record: obj(), failed: list(obj({ id: str, reason: str })), error: str }, ['status'])
const logRecord = obj({ actionId: str, kind: str, label: str, at: str, status: str, entries: list(obj()), notUndoable: list(obj({ id: str, reason: str })) })
const entries = list(obj({ id: str, before: anything, after: anything }))
const idArg = obj({ id: str }, ['id'])
const actionArg = obj({ actionId: str }, ['actionId'])

export const changeParts = [
  part({
    id: 'parts.approval',
    description: 'Approval bound to what was shown: an action is staged and previewed, and applied only against the fingerprint of that preview.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createApprovals', 'memoryStore', 'fileStore', 'chatPendingCodec', 'NotAppliedError', 'MAYBE_APPLIED_WARNING'], types: ['Shown', 'Pending', 'ActionKind', 'ApplyContext', 'PendingStore', 'ApproveResult', 'Approvals', 'FileStoreOptions', 'ChatPendingCodecOptions'] },
    operations: [
      { export: 'createApprovals', description: 'The approvals of an app.', input: obj(), code: [code('kinds', 'The kinds of action, by name (each an ActionKind).'), code('store', 'Where pending actions are kept.', 'PendingStore'), optional('now', 'Clock.'), optional('newId', 'Id maker.')], returns: 'Approvals' },
      { export: 'createApprovals', method: 'stage', description: 'Preview and keep an action. No effects.', input: obj({ kind: str, payload: anything, origin: oneOf('user', 'untrusted') }, ['kind', 'payload']), code: [], output: pending, returns: 'Pending' },
      { export: 'createApprovals', method: 'approve', description: 'Apply exactly what was shown.', input: obj({ id: str, fingerprint: str, items: list(str) }, ['id', 'fingerprint']), code: [optional('signal', 'Stop.')], output: applied, returns: 'ApproveResult' },
      { export: 'createApprovals', method: 'reject', description: 'Drop a pending action.', input: idArg, code: [], output: bool },
      { export: 'createApprovals', method: 'get', description: 'One pending action, previewed afresh.', input: idArg, code: [], output: pending },
      { export: 'createApprovals', method: 'list', description: 'All pending actions.', input: obj(), code: [], output: list(pending) },
      { export: 'createApprovals', method: 'sweep', description: 'Drop old pending actions.', input: obj({ maxAgeMs: num }, ['maxAgeMs']), code: [], output: list(str) },
      { export: 'createApprovals', method: 'recover', description: 'Make an abandoned claimed action approvable again.', input: idArg, code: [], output: pending },
      { export: 'memoryStore', description: 'Pending actions in memory.', input: obj(), code: [], returns: 'PendingStore' },
      { export: 'fileStore', description: 'Pending actions as files. With decode and encode it reads and writes an older app\'s record shape; claim \'in_place\' keeps `<id>.json` and holds the claim in this process (default: a `.claimed` rename).', input: obj({ dir: str, claim: oneOf('rename', 'in_place') }, ['dir']), code: [code('fs', 'Files.', 'FsBackend'), optional('decode', 'Reads records of another shape.'), optional('encode', 'Writes records in that shape.')], returns: 'PendingStore' },
      { export: 'chatPendingCodec', description: 'The decode and encode pair for Chat\'s `.pending-actions` records, byte for byte. Not yet used by an app.', input: obj({ formatVersion: num }), code: [], output: obj() },
    ],
    ports: [
      port('store', 'PendingStore', 'Keeps pending actions.'),
      port('fs', 'FsBackend', 'For fileStore.', { required: false, nodePort: 'files' }),
    ],
    effects: effects('irreversible', ['pending actions; whatever the approved kind changes']),
    approval: 'built_in',
    failure: reports('approve reports what happened; stage throws on an unknown kind or a bad payload. After outcome_unknown only a new approval runs it again.', ['refused', 'unknown', 'in_progress', 'changed', 'invalid', 'not_applied', 'outcome_unknown'], ['Error']),
    limits: 'The effects are those of the kinds given, which are functions: a design needs a named kind. approve must never be offered to a model as a tool.',
    docs: note('Approval bound to what was shown'),
  }),
  part({
    id: 'parts.approval_kinds',
    description: 'Ready kinds of action for approval: write a file in a workspace, run a shell command in it.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['fileWriteKind', 'shellKind', 'trustedByConversation', 'trustedByConversationKind', 'trustedStamp', 'TRUSTED_BY_CONVERSATION', 'TRUSTED_BASIS', 'TRUSTED_SHOWN'], types: ['FileWritePayload', 'FileWriteResult', 'ShellPayload', 'ShellExecutionResult'] },
    operations: [
      { export: 'fileWriteKind', description: 'The kind that writes a text file; payload {path, content}.', input: obj({ root: str }, ['root']), code: [code('fs', 'Files.', 'FsBackend'), optional('details', 'The preview text.'), optional('write', 'How the write is done.')], returns: 'ActionKind' },
      { export: 'shellKind', description: 'The kind that runs a command; payload {command, cwd}.', input: obj({ root: str, reversible: bool }, ['root']), code: [code('fs', 'Files.', 'FsBackend'), code('execute', 'The shell executor.')], returns: 'ActionKind' },
      { export: 'trustedByConversation', description: 'Marks an existing kind as approved by id after a yes in the conversation: a legacy record (no stored fingerprint) of it is approved with the fingerprint computed over its stored payload. The kind keeps its own preview and apply.', input: obj(), code: [code('kind', 'The ActionKind to mark.', 'ActionKind')], returns: 'ActionKind' },
      { export: 'trustedByConversationKind', description: 'A kind approved by id after a yes in the conversation: the preview holds no state, so the fingerprint is a hash over the stored payload and the shared approve works unchanged. A record decoded from a shape with no fingerprint (legacy) is never approved.', input: obj(), code: [code('parse', 'Returns the payload from a stored record, or throws.'), code('apply', 'Does the work: (payload, ctx) => result.'), optional('lockKey', 'Actions with the same key run one at a time.')], returns: 'ActionKind' },
      { export: 'trustedStamp', description: 'Returns a promise of {basis, shown, fingerprint}: what a record staged under trusted_by_conversation stores beside its payload (format version 2).', input: obj({ kind: str, payload: anything }, ['kind', 'payload']), code: [optional('opts', 'origin and unknownOutcomes, when set.')], returns: 'Shown' },
    ],
    ports: [
      port('fs', 'FsBackend', 'The workspace files.', { nodePort: 'files' }),
      port('execute', undefined, 'The shell: (command, cwd, signal) => ShellExecutionResult, for shellKind. Nodes have no shell port.', { required: false }),
    ],
    effects: effects('irreversible', ['files in the workspace; whatever a command changes'], ['whatever a command reaches']),
    approval: 'caller',
    failure: closed('apply throws NotAppliedError when nothing happened; any other throw means it may have. A non-zero exit is a result.', ['NotAppliedError', 'PathOutsideWorkspaceError']),
    limits: 'The factories do nothing; the effects happen when the kind is applied. Use them only through parts.approval.',
    docs: note('Approval bound to what was shown'),
  }),
  part({
    id: 'parts.write_preview',
    description: 'What a person is shown before a file write is approved: the lines that change, numbered and signed, with three lines of context, or the first lines of a new file.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['formatWriteDiff', 'previewContent', 'renderDiffEntries', 'DIFF_INDENT'], types: ['DiffEntry'] },
    operations: [
      { export: 'formatWriteDiff', description: 'The preview of a write against the text it replaces (undefined: nothing to diff, so the new text is previewed).', input: obj({ oldContent: str, newContent: str, maxLines: num }, ['newContent']), code: [], output: str },
      { export: 'previewContent', description: 'The first lines of a text, with a mark where the rest was cut.', input: obj({ content: str, maxLines: num }, ['content']), code: [], output: str },
      { export: 'renderDiffEntries', description: 'The same preview from the changed and context lines a diff engine of the app found (line number, sign, text): for an app that must keep its engine\'s choice among equal diffs. No entries is "(no changes)".', input: obj({ entries: list(obj({ lineNumber: num, sign: str, content: str }, ['lineNumber', 'sign', 'content'])), maxLines: num }, ['entries']), code: [], output: str },
    ],
    ports: [],
    effects: effects('none', []),
    failure: closed('Pure: it never throws for text. Lines are compared whole, with their end of line, so a lost final newline shows as a changed line.', []),
    limits: 'A line-by-line comparison; a block that moved shows as removed and added. At most 20 lines are shown by default.',
  }),
  part({
    id: 'parts.workspace_path',
    description: 'Keeps a path inside a workspace folder, as text and after following links.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['resolveInWorkspace', 'assertRealPathInWorkspace', 'PathOutsideWorkspaceError'] },
    operations: [
      { export: 'resolveInWorkspace', description: 'Resolve against the root.', input: obj({ workspaceRoot: str, requestedPath: str }, ['workspaceRoot', 'requestedPath']), code: [], output: str },
      { export: 'assertRealPathInWorkspace', description: 'Check where links lead.', input: obj({ workspaceRoot: str, resolvedPath: str }, ['workspaceRoot', 'resolvedPath']), code: [code('backend', 'Files.', 'FsBackend')] },
    ],
    ports: [port('backend', 'FsBackend', 'For the link check.', { required: false, nodePort: 'files' })],
    effects: effects('read', ['file system paths']),
    failure: closed('Throws on a path outside the root or one that cannot be followed. The link check does nothing on a backend without realpath.', ['PathOutsideWorkspaceError']),
  }),
  part({
    id: 'parts.change_log',
    description: 'Makes a change, logs it first, and undoes it. Undo never overwrites an item that changed since.',
    kind: 'code',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['createChangeLog', 'adapterLogStore', 'fileLogStore', 'chatUndoCodec', 'undoKind'], types: ['Subject', 'ChangeEntry', 'LogRecord', 'ChangeLogStore', 'ChangeLog', 'ChangePreview', 'ChangeResult', 'UndoPreview', 'UndoOutcome', 'UndoRefusal', 'FileLogOptions', 'ChatUndoCodecOptions'] },
    operations: [
      { export: 'createChangeLog', description: 'The log of one kind of thing.', input: obj({ kind: str, ceiling: num }, ['kind']), code: [code('subject', 'Reads, writes and compares an item.', 'Subject'), code('store', 'Keeps the log.', 'ChangeLogStore'), optional('now', 'Clock.'), optional('newId', 'Id maker.')], returns: 'ChangeLog' },
      { export: 'createChangeLog', method: 'preview', description: 'What would change.', input: obj({ wanted: list(obj({ id: str, locator: anything })) }, ['wanted']), code: [code('next', 'On each wanted item: its new state, null to remove it.')], output: obj({ rows: list(obj()), unchanged: list(str), missing: list(str), overCeiling: bool, needsConfirmation: bool }), returns: 'ChangePreview' },
      { export: 'createChangeLog', method: 'apply', description: 'Make the previewed change.', input: obj({ preview: obj(), label: str, confirmed: bool }, ['preview', 'label']), code: [], output: changeResult, returns: 'ChangeResult' },
      { export: 'createChangeLog', method: 'record', description: 'Log effects done elsewhere.', input: obj({ entries, label: str, notUndoable: list(obj({ id: str, reason: str })) }, ['entries', 'label']), code: [], output: logRecord, returns: 'LogRecord' },
      { export: 'createChangeLog', method: 'previewUndo', description: 'What an undo would restore.', input: actionArg, code: [], output: obj({ label: str, restorable: entries, conflicts, unchecked: list(str), refused }), returns: 'UndoPreview' },
      { export: 'createChangeLog', method: 'undo', description: 'Restore.', input: actionArg, code: [], output: obj({ restored: list(str), conflicts, refused }), returns: 'UndoOutcome' },
      { export: 'createChangeLog', method: 'list', description: 'Records, newest first.', input: obj(), code: [], output: list(logRecord) },
      { export: 'createChangeLog', method: 'latestUndoable', description: 'The newest record that can be undone.', input: obj(), code: [], output: logRecord, returns: 'LogRecord' },
      { export: 'adapterLogStore', description: 'The log over a memory adapter.', input: obj({ prefix: str, retain: num }, ['prefix', 'retain']), code: [code('adapter', 'Storage.', 'MemoryAdapter')], returns: 'ChangeLogStore' },
      { export: 'fileLogStore', description: 'The log as one JSON file per record, newest kept; encode and decode give it another shape.', input: obj({ dir: str, retain: num }, ['dir', 'retain']), code: [code('fs', 'Files.', 'FsBackend'), optional('decode', 'Reads a stored value as a record.'), optional('encode', 'The value written for a record.')], returns: 'ChangeLogStore' },
      { export: 'chatUndoCodec', description: 'The decode and encode pair for Chat\'s `.undo-log` entries, byte for byte. Not yet used by an app.', input: obj({ formatVersion: num }), code: [], output: obj() },
      { export: 'undoKind', description: 'Undo as an approved action; payload {actionId}.', input: obj(), code: [code('log', 'The log.', 'ChangeLog')], returns: 'ActionKind' },
    ],
    ports: [
      port('subject', 'Subject', 'What an item is; parts.file_changes has one for text files.'),
      port('store', 'ChangeLogStore', 'Keeps the log.'),
      port('adapter', 'MemoryAdapter', 'For adapterLogStore.', { required: false, nodePort: 'storage' }),
      port('fs', 'FsBackend', 'For fileLogStore.', { required: false, nodePort: 'files' }),
    ],
    effects: effects('reversible', ['the items of the subject; the log, which holds their prior content']),
    approval: 'caller',
    failure: reports('Refusals and conflicts are results. Nothing is written if the change cannot be logged. record throws if it cannot store.', ['partial', 'nothing', 'needs_confirmation', 'over_ceiling', 'failed', 'changed_since', 'not_found', 'already_undone', 'in_progress', 'unsettled']),
    limits: 'The subject is code. `confirmed` is only asked for above one item. One process.',
    docs: note('Change log and undo'),
  }),
  part({
    id: 'parts.file_changes',
    description: 'Text files as a change-log subject, and snapshots of a workspace to see what a command changed.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['fileSubject', 'workspaceSnapshot', 'diffSnapshots', 'snapshotEntries', 'looksBinary', 'SNAPSHOT_MAX_FILE_BYTES', 'SNAPSHOT_MAX_FILES', 'SNAPSHOT_EXCLUDED_DIRS'], types: ['WorkspaceSnapshot', 'WorkspaceDiff'] },
    operations: [
      { export: 'fileSubject', description: 'One text file per id under the root.', input: obj({ root: str }, ['root']), code: [code('fs', 'Files.', 'FsBackend')], returns: 'Subject' },
      { export: 'workspaceSnapshot', description: 'Capture the text files.', input: obj({ workspaceRoot: str }, ['workspaceRoot']), code: [code('backend', 'Files.', 'FsBackend')], returns: 'WorkspaceSnapshot' },
      { export: 'diffSnapshots', description: 'What differs.', input: obj({ before: obj(), after: obj() }, ['before', 'after']), code: [], output: obj({ added: list(str), modified: list(obj()), deleted: list(obj()), unsnapshottableChanges: list(str) }), returns: 'WorkspaceDiff' },
      { export: 'snapshotEntries', description: 'The difference as change-log entries.', input: obj({ before: obj(), after: obj() }, ['before', 'after']), code: [], output: obj({ entries, notUndoable: list(obj({ id: str, reason: str })) }) },
    ],
    ports: [port('fs', 'FsBackend', 'The workspace files.', { nodePort: 'files' })],
    effects: effects('irreversible', ['files under the root, through the subject']),
    approval: 'caller',
    failure: closed('The subject reports a failed write per item and refuses a file that is not text. A snapshot too large, or a backend without stat, is marked truncated.', ['PathOutsideWorkspaceError']),
    limits: 'Text only. Writing through the subject alone cannot be undone: use parts.change_log. The snapshot functions only read.',
    docs: note('Change log and undo'),
  }),
  part({
    id: 'parts.tool_gate',
    description: 'Decides whether a tool call may go ahead, from the declared effect of the tool and the state around the call.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['evaluateToolGate', 'toolPolicyFrom'], types: ['ToolEffect', 'ToolManifest', 'ToolGateInput', 'ToolGateRule', 'ToolGateResult'] },
    operations: [
      {
        export: 'evaluateToolGate',
        description: 'Decide one call.',
        input: obj({ tool: str, manifest: obj(), risk: oneOf('LOW', 'MEDIUM', 'HIGH', 'UNKNOWN'), controlState: obj(), origin: oneOf('user', 'untrusted') }, ['tool', 'manifest']),
        code: [],
        output: obj({ decision: oneOf('allow', 'require_approval', 'deny'), rule: str, reason: str, origin: oneOf('user', 'untrusted') }, ['decision', 'rule', 'reason']),
        returns: 'ToolGateResult',
      },
      { export: 'toolPolicyFrom', description: "The gate as a flow's tool policy.", input: obj({ manifest: obj() }, ['manifest']), code: [optional('context', 'State read at each call.'), optional('approve', 'Asks the person.')], returns: 'ToolPolicy' },
    ],
    failure: reports('Never throws; an entry that cannot be read counts as unlisted. A caller that cannot ask a person treats require_approval as a refusal.', ['require_approval', 'deny']),
    limits: "Decides on the tool's name only, never its arguments, and runs nothing.",
    docs: note('Tool policy gate'),
  }),
]

