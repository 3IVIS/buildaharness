// Parts a chat app uses around its turn: what an undo asks, the answers to structured questions, the words for a failed turn, the instruction
// hints slots, the addresses a person typed, the reminder tools, a private event log, and web search through a proxy.
import { anything, bool, closed, code, effects, list, never, note, num, obj, part, RUNTIME, str } from './schema'

const open = (description: string) => ({ behaviour: 'open' as const, description, statuses: [], throws: [] })

const draft = obj({ selectedLabels: list(str), editText: str, freeText: str, showEdit: bool }, ['selectedLabels', 'editText', 'freeText'])

export const chatParts = [
  part({
    id: 'parts.undo_requests',
    description: 'Reads what an undo asks before anything is undone. `/undo-action` with no id lists the revertible effects, with an id stages a revert of that one through the ordinary approval. Before undoing the last turn, an empty transcript has nothing to undo, and a transcript whose last message is not the assistant\'s is a turn still waiting for approval.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['parseUndoActionCommand', 'planUndo'], types: ['UndoActionCommand', 'UndoRequestPlan'] },
    operations: [
      { export: 'parseUndoActionCommand', description: 'List when there is no argument, stage the first argument otherwise.', input: obj({ args: list(str) }, ['args']), code: [], output: obj({ kind: str, id: str }, ['kind']), returns: 'UndoActionCommand' },
      { export: 'planUndo', description: 'Whether the last turn can be undone and whether it was still waiting for approval, from the transcript before the undo.', input: obj({ transcriptBefore: list(obj({ role: str }, ['role'])) }, ['transcriptBefore']), code: [], output: obj({ nothingToUndo: bool, wasPendingApproval: bool }, ['nothingToUndo']), returns: 'UndoRequestPlan' },
    ],
    failure: never(),
    limits: 'The notices shown for each outcome, and the undo itself (the change log), are the app\'s and the change_log part\'s.',
    docs: note('Undo requests'),
  }),
  part({
    id: 'parts.ask_answers',
    description: 'Answering structured questions (the ask-question mechanism): the in-progress answer of one question, the order of its options (recommended first, stable otherwise), how a draft becomes the answer that is sent (selected, selected with a note, or free text; nothing while unanswered), and how questions and answers read as text. Generic over the app\'s question and answer types.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['emptyDraft', 'orderedOptions', 'draftToAnswer', 'formatAnswerLine', 'formatAskQuestions', 'formatAskResponse'], types: ['QuestionDraft', 'QuestionLike', 'QuestionOptionLike', 'AnswerLike'] },
    operations: [
      { export: 'emptyDraft', description: 'A draft with nothing chosen or typed.', input: obj(), code: [], returns: 'QuestionDraft' },
      { export: 'orderedOptions', description: 'The options of a question, recommended first and otherwise in their own order.', input: obj({ question: obj({ options: list(obj({ label: str, description: str, recommended: bool }, ['label'])) }) }, ['question']), code: [], output: list(obj({ label: str }, ['label'])) },
      { export: 'draftToAnswer', description: 'The answer that is sent for a draft, or null while it is unanswered. A chosen option with a note is `selected_with_edit` unless the note field is hidden.', input: obj({ questionId: str, draft }, ['questionId', 'draft']), code: [], output: obj({ questionId: str, kind: str }, ['questionId', 'kind']), returns: 'AnswerLike' },
      { export: 'formatAnswerLine', description: 'One answer as a line: the question (or its id), then what was chosen, noted or typed.', input: obj({ question: obj({ question: str }), answer: obj({ questionId: str, kind: str }, ['questionId', 'kind']) }, ['answer']), code: [], output: str },
      { export: 'formatAskQuestions', description: 'A batch of questions as text: each question, then its numbered options with their descriptions.', input: obj({ questions: list(obj({ id: str, question: str, options: list(obj({ label: str, description: str })) }, ['id', 'question'])) }, ['questions']), code: [], output: str },
      { export: 'formatAskResponse', description: 'A whole response as one transcript-ready message, one line per answer beside its question.', input: obj({ questions: list(obj({ id: str, question: str }, ['id', 'question'])), response: obj({ answers: list(obj({ questionId: str, kind: str }, ['questionId', 'kind'])) }, ['answers']) }, ['questions', 'response']), code: [], output: str },
    ],
    failure: never(),
    limits: 'Reads the question and answer types by their fields, so the harness\'s own types fit without being imported. Staging a question, validating the response against it and resuming the paused run are the harness\'s and the app\'s.',
    docs: note('Ask answers'),
  }),
  part({
    id: 'parts.error_classes',
    description: 'What a thrown turn error means to a person: the words to show and whether trying again is worth offering. Patterns are ordered most specific first. A failure to start the model command, a runtime FlowExecutionError (a 401 or 403 means a wrong key on a direct backend and a wrong token on the proxy; a 5xx means unavailable), a host that cannot be reached, and a retryable fallback that carries the underlying message cut to 300 characters.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['createErrorClassifier', 'MAX_FALLBACK_DETAIL_CHARS'], types: ['ErrorClassification', 'ErrorClassifier', 'ErrorClassifierOptions'] },
    operations: [
      { export: 'createErrorClassifier', description: 'A classifier for one app: `(error, backend?) => { message, retryable }`. The app gives the direct backends and the wording that names its proxy and its command.', input: obj({ directApiBackends: list(str), missingCommand: str, proxyRejected: str, proxyUnavailable: str, proxyError: str, proxyUnreachable: str }, ['directApiBackends', 'missingCommand', 'proxyRejected', 'proxyUnavailable', 'proxyError', 'proxyUnreachable']), code: [], returns: 'ErrorClassifier' },
    ],
    failure: never('Never throws: anything unrecognised is the retryable fallback.'),
    limits: 'The wording for the proxy and the missing command is the app\'s. Not an audit trail: the underlying message is shown, so do not use it for errors whose text may hold a secret.',
    docs: note('Error classes'),
  }),
  part({
    id: 'parts.instruction_fragments',
    description: 'Four size-capped slots of instruction text, one per phase (plan step, verification, failure recovery, tool use), loaded once at session start through the app\'s loader. A protected base paragraph follows every non-empty block and no fragment can remove it. With every slot empty the prompt is returned untouched, the same string. Judge and classifier prompts get no slot.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['FRAGMENT_PHASES', 'FRAGMENT_SLOT_CAP', 'PROTECTED_BASE_PARAGRAPH', 'EMPTY_FRAGMENTS', 'sanitizeFragment', 'parseFragments', 'loadInstructionFragments', 'renderFragmentBlock', 'withInstructionFragments'], types: ['FragmentPhase', 'InstructionFragments', 'FragmentLoader'] },
    operations: [
      { export: 'sanitizeFragment', description: 'A fragment with anything that could close or fake the block removed, the protected paragraph removed, spaces collapsed and the length capped at 600.', input: obj({ raw: anything }, ['raw']), code: [], output: str },
      { export: 'parseFragments', description: 'A clean set from whatever a loader returned; anything malformed is the empty set.', input: obj({ raw: anything }, ['raw']), code: [], returns: 'InstructionFragments' },
      { export: 'loadInstructionFragments', description: 'Reads the set once. A loader that throws or returns junk gives the empty set.', input: obj(), code: [code('loader', 'The app\'s function that returns the stored set.', 'FragmentLoader')], returns: 'InstructionFragments' },
      { export: 'renderFragmentBlock', description: 'The block for one phase, or an empty text when that phase\'s slot is empty.', input: obj({ fragments: obj({ version: str, slots: obj() }), phase: str }, ['phase']), code: [], output: str },
      { export: 'withInstructionFragments', description: 'The prompt with the phase\'s block added; the same prompt when the slot is empty.', input: obj({ prompt: str, fragments: obj({ version: str, slots: obj() }), phase: str }, ['prompt', 'phase']), code: [], output: str },
    ],
    failure: open('A malformed fragment set, or a loader that fails, is the empty set: the prompt passes through.'),
    limits: 'Where the fragments are stored and who adopts them is the app\'s. The only entry point is `withInstructionFragments`, called on the assistant\'s own system prompt.',
    docs: note('Instruction fragments'),
  }),
  part({
    id: 'parts.user_urls',
    description: 'The web addresses a person typed themselves, kept so that only these (and the ones a search returned) may be turned into a fetch capability through a signing proxy: the model cannot fetch an address it invented or lifted from untrusted page text. Remembers http and https addresses in a message without the sentence punctuation that trails them; keeps the newest 500.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['createUserUrlRegistry', 'MAX_REMEMBERED_URLS'], types: ['UserUrlRegistry'] },
    operations: [
      { export: 'createUserUrlRegistry', description: 'A registry that keeps the newest `max` addresses.', input: obj({ max: num }), code: [], returns: 'UserUrlRegistry' },
      { export: 'createUserUrlRegistry', method: 'remember', description: 'Record every http(s) address found in a message the person typed.', input: obj({ text: str }, ['text']), code: [] },
      { export: 'createUserUrlRegistry', method: 'has', description: 'Whether this address, normalised, was typed by the person.', input: obj({ url: str }, ['url']), code: [], output: bool },
    ],
    failure: never(),
    limits: 'In memory, per registry; a restart forgets them. An address that does not parse is ignored.',
    docs: note('User urls'),
  }),
  part({
    id: 'parts.reminder_tools',
    description: 'The two reminder tools a model can call, `create_reminder` and `list_reminders`, and running them over a reminder store. A create is refused when the text, or the message it came from, reads as a fact about the person rather than a to-do (a message with a reminder request of its own still creates one). The judgement of what reads as a fact is the app\'s.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['CREATE_REMINDER_TOOL', 'LIST_REMINDERS_TOOL', 'REMINDER_TOOLS', 'executeReminderToolWith'], types: ['ReminderJudgements'] },
    operations: [
      { export: 'executeReminderToolWith', description: 'Run one reminder tool; the result is the text for the model.', input: obj({ toolName: str, input: obj(), sourceUserMessage: str }, ['toolName', 'input']), code: [code('store', 'The reminder store.', 'ReminderStore'), code('judgements', 'The app\'s two judgements: reads as a fact, holds a reminder request.', 'ReminderJudgements')], output: str },
    ],
    ports: [{ name: 'store', type: 'ReminderStore', description: 'Where reminders are kept.', required: true }],
    effects: effects('reversible', ['one record per created reminder, in the reminder store']),
    failure: closed('An unknown tool name throws; a missing text argument throws.', ['Error']),
    limits: 'Stores the raw text only: there is no due-date parsing. What reads as a fact is the app\'s judgement.',
    docs: note('Reminder tools'),
  }),
  part({
    id: 'parts.jsonl_log',
    description: 'An append-only log of events, one JSON object per line (`at`, `sessionId`, `kind`, `content`), in a file only its owner can read. The content is not scrubbed, so a caller turns it on deliberately. The folder is made and a file left by an older version is restricted on the first write. A logging problem is given to the app\'s error hook and never reaches what is being logged.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['createJsonlLogger'], types: ['JsonlLogFiles', 'LoggedEvent'] },
    operations: [
      { export: 'createJsonlLogger', description: 'A function that appends one line per event to the file.', input: obj({ filePath: str }, ['filePath']), code: [code('files', 'The app\'s three file calls: make a private folder, append, restrict.', 'JsonlLogFiles')] },
    ],
    ports: [{ name: 'files', type: 'JsonlLogFiles', description: 'The file calls of the platform (owner-only folder, append, restrict).', required: true }],
    effects: effects('reversible', ['one line appended per event, in the log file']),
    failure: open('A failed write goes to the error hook and is not thrown.'),
    limits: 'Plain content, no redaction and no rotation. Reading the log back is not part of it.',
    docs: note('Jsonl log'),
  }),
  part({
    id: 'parts.proxy_web_tools',
    description: 'Web search and page fetching through a proxy, for a place that cannot do either itself (a browser tab). A search result carries a signed tag that is kept by address; a later fetch of that exact address presents it. An address the model did not get from a search is granted only when the person typed it, otherwise the fetch is refused. The address guard gets a fixed non-routable answer in place of DNS: the proxy makes the real check.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['createProxyWebTools', 'PROXY_MODE_DNS_SENTINEL'], types: ['ProxyWebConfig', 'ProxyWebTools'] },
    operations: [
      { export: 'createProxyWebTools', description: 'The search function, fetch function and resolver to give the web tools.', input: obj({ config: obj({ proxyUrl: str, authToken: str, braveApiKey: str }, ['proxyUrl']) }, ['config']), code: [code('isUserAuthoredUrl', 'Whether the person typed this address.')], returns: 'ProxyWebTools' },
    ],
    effects: effects('read', [], ['the configured proxy: /web/search, /web/grant and /web/fetch']),
    failure: closed('A proxy error throws with its own message; an address that was neither found by search nor typed throws before anything is sent.', ['Error']),
    limits: 'The proxy, its token and the search key are the app\'s settings. Page text is untrusted: wrap it before a model reads it.',
    docs: note('Proxy web tools'),
  }),
]
