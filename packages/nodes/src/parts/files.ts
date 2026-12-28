// Documents of a folder, and moving files with approval and undo.
import { bool, closed, code, effects, exported, list, never, note, num, obj, optional, part, port, RUNTIME, str } from './schema'

const documentRef = obj({ id: str, path: str, name: str, extension: str, size: num }, ['id', 'path', 'name', 'extension', 'size'])
const folderInputs = obj({ root: str, extensions: list(str), maxFiles: num, maxDepth: num, maxEntriesPerFolder: num, maxFileBytes: num, maxChars: num, maxHtmlChars: num, skipFolders: list(str), includeHidden: bool }, ['root'])
const folderCode = [code('fs', 'The folder\'s files (FsBackend: readTextFile(path) → text or undefined, writeTextFile(path, text), removeFile, mkdir, readDir; optional realpath and stat); it needs stat, and realpath to see links.', 'FsBackend'), optional('extractors', 'Readers for other formats by extension, e.g. Word: (path, ref) => text.'), optional('mayRead', 'The permission rule, asked before a document is listed or read.', 'DocumentGate')]

const DECISION_CASES = 'adapter/tests/test_export_app_design_decisions.py'
const DIGEST_CASES = 'adapter/tests/test_export_app_design_digest.py'
const DECISION_CASES_MASTRA = 'adapter/tests/test_export_app_design_decisions_mastra.py'

export const filesParts = [
  part({
    id: 'parts.long_document',
    description: 'A long document kept whole, with only the passages that matter to a question sent to a model: cut into passages, ranked by the words shared with the latest questions, the opening always included and the rest of the room spread over the document, every passage wrapped as untrusted and what was left out said plainly.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['splitPassages', 'pickPassages', 'renderDocumentPassages', 'PASSAGE_CHARS', 'DEFAULT_PASSAGE_BUDGET_CHARS'], types: ['LongDocument'] },
    operations: [
      { export: 'splitPassages', description: 'A text cut into passages at paragraph, line or sentence ends; joined they are the text again.', input: obj({ text: str, size: num }, ['text']), code: [], output: list(str) },
      { export: 'pickPassages', description: 'The indexes of the passages of each document to send for the questions (newest first), within a budget.', input: obj({ documents: list(list(str)), questions: list(str), budget: num }, ['documents', 'questions']), code: [], output: list(list(num)) },
      { export: 'renderDocumentPassages', description: 'The chosen passages of each document as text for a model, wrapped as untrusted, saying when only parts are shown.', input: obj({ documents: list(obj({ name: str, text: str }, ['name', 'text'])), questions: list(str), budget: num }, ['documents', 'questions']), code: [], output: str },
    ],
    approval: 'none',
    failure: never('Pure: no documents give empty text.'),
    limits: 'Word matching only: a paraphrase or a translation of the question finds nothing, and a request about the whole document sees a sample. The app stores the text.',
    docs: note('Long documents'),
  }),
  part({
    id: 'parts.documents',
    ...exported(),
    description: 'The documents of a folder as items a judgement can be run over: a walk with limits, text of plain text, markdown and HTML, and a gate that is asked before a document is read.',
    kind: 'code',
    role: 'step',
    implementation: {
      import: RUNTIME,
      exports: ['listDocuments', 'readDocument', 'documentModelInput', 'documentJudgeParts', 'excludingGate', 'escapeFileName', 'unescapeFileName', 'DOCUMENT_DEFAULT_EXTENSIONS', 'DOCUMENT_DEFAULT_SKIP_FOLDERS'],
      types: ['DocumentRef', 'DocumentText', 'DocumentGate', 'DocumentExtractor', 'DocumentFolder', 'DocumentListing', 'DocumentRead'],
    },
    operations: [
      {
        export: 'listDocuments',
        description: 'The documents under the folder, by name, with what was left out and why. Links are never followed.',
        input: folderInputs,
        code: folderCode,
        output: obj({ documents: list(documentRef), skipped: list(obj({ path: str, reason: str })), truncated: str }, ['documents', 'skipped']),
        returns: 'DocumentListing',
      },
      {
        export: 'readDocument',
        description: 'One document as text. The gate is asked first and a refused document is never opened.',
        input: obj({ root: str, ref: documentRef }, ['root', 'ref']),
        code: [...folderCode, code('ref', 'The document, from listDocuments.', 'DocumentRef')],
        output: obj({ ok: bool, document: obj({ ref: documentRef, text: str, truncated: bool }), reason: str }, ['ok']),
        returns: 'DocumentRead',
      },
      {
        export: 'documentModelInput',
        description: 'What a model is shown of one document: its escaped name and text inside the outside-content tags, or a refusal with no text.',
        input: obj({ root: str, ref: documentRef }, ['root', 'ref']),
        code: [...folderCode, code('ref', 'The document, from listDocuments.', 'DocumentRef')],
        output: obj({ ok: bool, text: str, reason: str }, ['ok']),
        returns: 'ModelInput',
      },
      {
        export: 'documentJudgeParts',
        description: 'The id, basis, render and readId of a batch judgement over documents. The model is shown the id escaped; readId reads its answer back, so entryId can return the entry\'s text as it is. Optional second argument { basis: \'content\' | \'size\' } (default \'content\'): content is a hash of the text the model would see, so any edit is noticed; size is the file size alone.',
        input: obj({ root: str }, ['root']),
        code: folderCode,
      },
      { export: 'excludingGate', description: 'A gate that refuses documents by folder name, file name or path prefix.', input: obj({ excluded: list(str) }, ['excluded']), code: [], returns: 'DocumentGate' },
      { export: 'escapeFileName', description: 'A name safe to show: backslashes doubled, hidden and reordering characters as \\u{..}.', input: obj({ name: str }, ['name']), code: [], output: str },
      { export: 'unescapeFileName', description: 'The name a model was shown, read back as the real name. An ordinary name comes back unchanged.', input: obj({ shown: str }, ['shown']), code: [], output: str },
    ],
    ports: [port('fs', 'FsBackend', 'The folder\'s files.', { nodePort: 'files' }), port('mayRead', 'DocumentGate', 'The permission rule.', { required: false })],
    effects: effects('read', ['files under the folder']),
    failure: closed('A document that cannot be read is a refusal with a reason, not a throw. listDocuments throws for a backend without stat or a folder that cannot be resolved. A listing that stopped early says so in `truncated`.', ['Error']),
    codegen: [
      {
        template: 'step.list_documents',
        use: 'step',
        operation: 'listDocuments',
        config: { port: 'folder_port' },
        supplied: ['root', 'extensions', 'maxFiles', 'maxDepth', 'maxEntriesPerFolder', 'maxFileBytes', 'maxChars', 'maxHtmlChars', 'skipFolders', 'includeHidden'],
        provides: ['FsBackend', 'DocumentGate'],
      },
    ],
    outsideText: [{ field: 'document', wrapped: false }, { field: 'text', wrapped: true }],
    limits: 'No Word or PDF reader here: give `extractors`. Text files only through the backend; a file with a NUL byte or U+FFFD is `not text`. Links are skipped, so a folder of links lists nothing. HTML is read up to maxHtmlChars. The judge basis is a hash of the document text by default, so any edit within maxChars is noticed (it reads each document once more); basis \'size\' compares the file size alone, and then an edit that keeps the size is not noticed. A record kept under one basis is judged again once under the other.',
    docs: note('Documents of a folder'),
  }),
  part({
    id: 'parts.report_file',
    // Run through the exported digest action of the meeting-digest design: grouped by owner, a note with no answer counted, a changed note counted
    // not listed, a model's markup kept inside one line, and the report not listed as a note (test_export_app_design_digest.py, all four frameworks).
    support: { langgraph: 'partial', crewai: 'partial', mastra: 'partial', microsoft_agent_framework: 'partial' },
    supportCases: { langgraph: DIGEST_CASES, crewai: DIGEST_CASES, mastra: DIGEST_CASES, microsoft_agent_framework: DIGEST_CASES },
    description: 'One report file written from kept judgement records: grouped by a field of the record or of the elements of a list in it, each line with its source path, and a count of the items with no current record. Written by the app, never by a model, through a temp file and a rename.',
    kind: 'code',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['buildReport', 'writeReport'], types: ['ReportOptions', 'ReportFileOptions', 'ReportRow', 'ReportText', 'ReportResult'] },
    operations: [
      {
        export: 'writeReport',
        description: 'Reads the records that are on their items\' current basis (judgedRecords), builds the report and writes it as `<folder>/<fileName>`. Items with no current record are counted, not listed. Replaces a report the app wrote earlier; refuses any other file of that name.',
        input: obj({ items: list(documentRef), folder: str, fileName: str, title: str, groupBy: str, itemsField: str }, ['items', 'folder', 'fileName', 'title']),
        code: [
          code('spec', 'The item\'s id and basis: the one the judgement used (documentJudgeParts).'),
          code('store', 'The record store that holds the answers (RecordStore).', 'RecordStore'),
          code('fs', 'The folder\'s files (FsBackend); it needs stat, and rename for an atomic write. Without rename the file is written in place.', 'FsBackend'),
        ],
        output: obj({ written: str, answered: num, listed: num, unanswered: num, groups: num, atomic: bool, truncated: bool }, ['written', 'answered', 'listed', 'unanswered', 'groups', 'atomic', 'truncated']),
        returns: 'ReportResult',
      },
      {
        export: 'buildReport',
        description: 'The report text alone, from rows of {id, record}: no file is touched.',
        input: obj({ rows: list(obj({ id: str, record: {} }, ['id', 'record'])), unanswered: num, title: str, groupBy: str, itemsField: str }, ['rows', 'unanswered', 'title']),
        code: [],
        output: obj({ text: str, answered: num, listed: num, unanswered: num, groups: num, truncated: bool }, ['text', 'answered', 'listed', 'unanswered', 'groups', 'truncated']),
        returns: 'ReportText',
      },
    ],
    ports: [port('fs', 'FsBackend', 'The folder\'s files.', { nodePort: 'files' })],
    effects: effects('reversible', ['one report file in the folder: a report the app wrote earlier is replaced; any other file is refused']),
    failure: closed('Throws for a file name that is not a plain .md or .txt name, a folder that is not a full path or does not exist, a target that is a folder, a link that leads out of the folder, an existing file that is not a report the app wrote, or a write that fails (the old report stays whole and the temp file is removed).', ['Error', 'PathOutsideWorkspaceError']),
    codegen: [
      {
        template: 'step.write_report',
        use: 'step',
        operation: 'writeReport',
        config: { judgement: 'judgement', folder_setting: 'setting', file_setting: 'setting', title: 'text', group_by: 'group_field', items_field: 'list_field' },
        optional: ['group_by', 'items_field'],
        supplied: ['folder', 'fileName', 'title', 'groupBy', 'itemsField'],
        provides: ['FsBackend'],
      },
    ],
    outsideText: [{ field: 'text', wrapped: false }],
    limits: 'Reports only on kept judgement records. The model\'s words are data in it, cleaned of line breaks, hidden characters and markup and cut at 500 characters; the text, the folder and the file name come from the app. One group level. The first line is a marker comment: a file without it is never replaced. Cut at 1,000,000 characters (`truncated`).',
    docs: note('Report file'),
  }),
  part({
    id: 'parts.file_move',
    // Run through the exported plan_* and apply_* flows: the decision cases of the document app (move approved, declined, refused after a change,
    // undo, undo leaves an edited file alone). LangGraph, CrewAI and Microsoft Agent Framework with approval in the node service, Mastra with the
    // apply step suspending the workflow and the host resuming it (tests with a second case file, test_export_app_design_decisions_mastra.py).
    support: { langgraph: 'partial', crewai: 'partial', mastra: 'partial', microsoft_agent_framework: 'partial' },
    supportCases: { langgraph: DECISION_CASES, crewai: DECISION_CASES, mastra: DECISION_CASES_MASTRA, microsoft_agent_framework: DECISION_CASES },
    description: 'Moves files inside a folder: staged, shown exactly, applied against the fingerprint of what was shown, logged first, and undone only while each file is as the move left it.',
    kind: 'code',
    role: 'step',
    implementation: { import: RUNTIME, exports: ['createFileMover'], types: ['MoveState', 'MoveRequest', 'MovePayload', 'MoveResult', 'MovePlan', 'FileMoverOptions', 'FileMover'] },
    operations: [
      {
        export: 'createFileMover',
        description: 'The move kind and undo kind for approvals, and the log. The move kind takes {moves: [{from, to}]}; the undo kind {actionId}.',
        input: obj({ root: str, maxMoves: num, protectedFolders: list(str) }, ['root']),
        code: [
          code('fs', 'The folder\'s files; it needs rename and stat, and realpath to see links.', 'FsBackend'),
          code('store', 'Keeps the log.', 'ChangeLogStore'),
          optional('fingerprint', 'What identifies a file\'s content; app-node has a byte-exact one.'),
          optional('now', 'Clock.'),
          optional('newId', 'Id maker.'),
        ],
        returns: 'FileMover',
      },
      {
        export: 'createFileMover',
        method: 'planMoves',
        description: 'Checks wanted moves one by one with the rules staging uses and keeps those that pass, so one bad name does not refuse the rest. Nothing is moved or staged. Moves beyond maxMoves come back in `later`.',
        input: obj({ requests: list(obj({ from: str, to: str }, ['from', 'to'])) }, ['requests']),
        code: [],
        output: obj({
          moves: list(obj({ from: str, to: str }, ['from', 'to'])),
          refused: list(obj({ from: str, to: str, reason: str }, ['from', 'to', 'reason'])),
          later: list(obj({ from: str, to: str }, ['from', 'to'])),
        }, ['moves', 'refused', 'later']),
        returns: 'MovePlan',
      },
    ],
    ports: [port('fs', 'FsBackend', 'The folder\'s files.', { nodePort: 'files' }), port('store', 'ChangeLogStore', 'Keeps the log.')],
    effects: effects('reversible', ['files under the folder, by rename; the log']),
    approval: 'built_in',
    failure: closed('Refused at staging with an error (planMoves reports these per move instead, with the reason): a path outside the folder or through a link, a link, a folder, a missing file, a destination that exists, duplicates, chains, protected folders, an unsafe destination name. At approval: refused when anything changed, not_applied when nothing moved, a result with `failed` when some moves failed.', ['Error', 'NotAppliedError']),
    codegen: [{ template: 'decision.file_move', use: 'decision', operation: 'createFileMover', provides: ['FsBackend', 'ChangeLogStore'] }],
    limits: 'Only approval applies a move: use it through parts.approval, and never offer approve to a model. Files only, never overwriting. A backend without rename is refused. One process. A folder made for a destination is not removed by undo. A move onto a name taken after the last check can replace it on a backend whose rename replaces.',
    docs: note('Moving files'),
  }),
]
