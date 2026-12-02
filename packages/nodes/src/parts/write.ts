// Parts taken from Aielia Write: finding a quoted passage again in changing text, and proposed replacements of it that change nothing until accepted.
import { anything, bool, code, list, num, obj, oneOf, optional, part, reports, never, RUNTIME, str, note } from './schema'

const range = obj({ start: num, end: num }, ['start', 'end'])
const anchor = obj({ quote: str, start: num, before: str, after: str }, ['quote', 'start'])
const found = obj({ found: bool, start: num, end: num, how: oneOf('exact', 'tolerant', 'context') }, ['found'])
const span = obj({ start: num, end: num, quote: str }, ['start', 'end', 'quote'])
const proposal = obj({ id: str, span, replacement: str, state: oneOf('pending', 'accepted', 'rejected', 'edited_accepted', 'stale') }, ['id', 'span', 'replacement', 'state'])

export const writeParts = [
  part({
    id: 'parts.text_anchor',
    description: 'Finding a quoted passage again in text that changes: the occurrence nearest where it was, a match that allows white space to differ, a choice between equal passages by the words around them, and a result that says not found instead of failing. Also the sentence or selection under a cursor.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['findNearest', 'findTolerant', 'findWithContext', 'contextAround', 'locateAnchor', 'refreshAnchors', 'sentenceAround', 'textUnitAt'], types: ['TextRange', 'TextUnit', 'Anchor', 'AnchorHow', 'AnchorFound'] },
    operations: [
      { export: 'findNearest', description: 'The occurrence of a quote nearest the hint, or -1.', input: obj({ text: str, quote: str, hint: num }, ['text', 'quote']), code: [], output: num },
      { export: 'findTolerant', description: 'The occurrence nearest the hint where any run of white space equals any other, as a range, or nothing.', input: obj({ text: str, quote: str, hint: num }, ['text', 'quote']), code: [], output: range, returns: 'TextRange' },
      { export: 'findWithContext', description: 'Among equal passages, the one whose surroundings agree most with the remembered words before and after.', input: obj({ text: str, anchor }, ['text', 'anchor']), code: [], output: num },
      { export: 'contextAround', description: 'The words before and after a range, to remember with an anchor.', input: obj({ text: str, range, size: num }, ['text', 'range']), code: [], output: obj({ before: str, after: str }, ['before', 'after']) },
      { export: 'locateAnchor', description: 'Where an anchor is in the text now, by the exact, context and tolerant rules, or not found.', input: obj({ text: str, anchor, rules: list(oneOf('exact', 'tolerant', 'context')) }, ['text', 'anchor']), code: [], output: found, returns: 'AnchorFound' },
      { export: 'refreshAnchors', description: 'Follow every item\'s anchor through an edit; the app decides what a moved or gone item becomes. Nothing is dropped.', input: obj({ text: str }, ['text']), code: [code('items', 'The items.'), code('anchorOf', 'The anchor of an item, or nothing.'), code('settle', 'The item as kept, given where its anchor is now.'), optional('rules', 'Which rules may be used.')], output: list(anything) },
      { export: 'sentenceAround', description: 'The sentence around a range.', input: obj({ text: str, start: num, end: num }, ['text', 'start', 'end']), code: [], output: range, returns: 'TextRange' },
      { export: 'textUnitAt', description: 'The selection, or the sentence around the cursor, never across a blank line.', input: obj({ text: str, start: num, end: num }, ['text', 'start']), code: [], output: obj({ start: num, end: num, quote: str }, ['start', 'end', 'quote']), returns: 'TextUnit' },
    ],
    approval: 'none',
    failure: never('Pure: a passage that is not found is a result.'),
    limits: 'Text only, no formats: the offsets are characters of the string given. Context is as long as the app remembered.',
    docs: note('Text anchor'),
  }),
  part({
    id: 'parts.anchored_proposals',
    description: 'Proposed replacements of quoted text. Nothing changes the text until a proposal is accepted; one whose quoted text is no longer where it was cannot be accepted as it stands. Accept (with the person\'s own wording when given), reject, edit and accept as the two steps, refresh, expire, and a fingerprint of what the person was shown.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['proposeReplacement', 'refreshProposals', 'acceptProposal', 'rejectProposal', 'editProposal', 'expireProposals', 'proposalFingerprint', 'nextProposalId', 'DEFAULT_PROPOSAL_MESSAGES'], types: ['Proposal', 'ProposalState', 'ProposalStatus', 'ProposalMessages', 'ProposeResult', 'AcceptResult', 'ProposalChangeResult'] },
    operations: [
      { export: 'proposeReplacement', description: 'Record a pending proposal for a quote found in the text; the text is not changed.', input: obj({ text: str, quote: str, replacement: str, from: num, idPrefix: str }, ['text', 'quote', 'replacement', 'idPrefix']), code: [code('list', 'The proposals so far.', 'Proposal'), code('make', 'Builds the app\'s own proposal from the base one.'), optional('messages', 'The words of a refusal.')], output: obj({ ok: bool, list: list(proposal), proposal, status: str, reason: str }, ['ok']), returns: 'ProposeResult' },
      { export: 'refreshProposals', description: 'Pending proposals whose text is gone become stale; moved ones get the new span.', input: obj({ text: str }, ['text']), code: [code('list', 'The proposals.', 'Proposal')], output: list(proposal) },
      { export: 'acceptProposal', description: 'Apply a pending proposal (or the person\'s own wording) if its quote is still there; later ones shift, overlapping ones go stale.', input: obj({ text: str, id: str, edited: str }, ['text', 'id']), code: [code('list', 'The proposals.', 'Proposal'), optional('messages', 'The words of a refusal.')], output: obj({ ok: bool, text: str, list: list(proposal), accepted: proposal, at: num, status: oneOf('unknown', 'not_pending', 'stale'), reason: str }, ['ok']), returns: 'AcceptResult' },
      { export: 'rejectProposal', description: 'Mark a pending proposal rejected.', input: obj({ id: str }, ['id']), code: [code('list', 'The proposals.', 'Proposal')], output: obj({ ok: bool, list: list(proposal), status: str, reason: str }, ['ok']), returns: 'ProposalChangeResult' },
      { export: 'editProposal', description: 'Change a pending proposal\'s replacement: step one of an edited accept.', input: obj({ id: str, replacement: str }, ['id', 'replacement']), code: [code('list', 'The proposals.', 'Proposal')], output: obj({ ok: bool, list: list(proposal), status: str, reason: str }, ['ok']), returns: 'ProposalChangeResult' },
      { export: 'expireProposals', description: 'Pending proposals older than a time become stale, never dropped.', input: obj({ now: num, ttlMs: num }, ['now', 'ttlMs']), code: [code('list', 'The proposals.', 'Proposal'), code('createdOf', 'The creation time of a proposal.')], output: list(proposal) },
      { export: 'proposalFingerprint', description: 'A hash of the quote, the replacement and the text at the span, for a decision.', input: obj({ p: proposal, text: str }, ['p', 'text']), code: [], output: str },
      { export: 'nextProposalId', description: 'The next unused id with a prefix.', input: obj({ prefix: str }, ['prefix']), code: [code('list', 'The proposals.')], output: str },
    ],
    approval: 'none',
    failure: reports('A refusal is a result with a status and a reason; nothing throws.', ['invalid', 'unknown', 'not_pending', 'stale']),
    limits: 'Pure: the list and the text go in and come out; the app stores them, and does its own follow-up of an accept. The approval of an accept is the app\'s, bound to proposalFingerprint.',
    docs: note('Anchored proposals'),
  }),
]
