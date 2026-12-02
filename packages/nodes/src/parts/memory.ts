// Fact memory, layer 1 (core): the pure rules of the facts an assistant keeps about its user.
import { anything, bool, code, effects, list, num, obj, oneOf, part, reports, RUNTIME, str, note } from './schema'

const fact = obj({ text: str, extractedAt: str, durable: bool, source: str, confidence: str, key: str, project: str, origin: str, judgement: obj({ containsSecret: bool, redactedText: str, looksLikeInstruction: bool }) }, ['text', 'extractedAt', 'durable', 'source'])
const drafts = list(obj({ op: str, factId: str, store: oneOf('durable', 'pending', 'rejected'), writer: str, turn: str }, ['op', 'factId', 'store', 'writer', 'turn']))

export const memoryParts = [
  part({
    id: 'parts.fact_memory',
    description: 'The rules of a memory of facts about the user, without the storage: the write gate that redacts secrets and holds instruction-shaped claims, the route a candidate takes (durable, pending or session) by mode, a keyed fact replacing the one before it, rendering under a character budget, and an audit log with pre-images that can be undone. The app supplies the store, the clock and what a fact is made of.',
    kind: 'code',
    role: 'helper',
    implementation: {
      import: RUNTIME,
      exports: ['MEMORY_WRITE_MODES', 'DEFAULT_MEMORY_WRITE_MODE', 'factLine', 'isUnconfirmed', 'isNearDuplicateText', 'withoutBlankKey', 'sameKeyAs', 'admitCandidate', 'excludeInjectedBlock', 'resolveWriteRoute', 'resolveMemoryWriteMode', 'renderFactsBlock', 'planSupersession', 'appendAuditEntries', 'checkUndoable', 'undoGroupMembers', 'withholdForgotten', 'commitDurable', 'mergeFacts', 'mergeTurnFacts', 'sameFact', 'factId'],
      types: ['MemoryFactShape', 'FactStorePort', 'AdmitDecision', 'RenderedFacts', 'RenderOptions', 'SupersessionInput', 'AuditEntryOf', 'AuditDraftOf'],
    },
    operations: [
      { export: 'admitCandidate', description: 'The write gate for one candidate: admit, keep for the session only, flag for the pending queue, or drop. Never reads the wording; it reads the model\'s judgement.', input: obj({ candidate: fact, gateOn: bool }, ['candidate', 'gateOn']), code: [], output: obj({ action: oneOf('admit', 'session', 'flag', 'drop'), fact }), returns: 'AdmitDecision' },
      { export: 'resolveWriteRoute', description: 'Where a candidate may land: durable, pending or session, from its source, durable bit and confidence, the mode and the writer.', input: obj({ mode: oneOf('auto', 'staged', 'user_only'), writer: str, fact }, ['mode', 'writer', 'fact']), code: [], output: oneOf('durable', 'pending', 'session') },
      { export: 'renderFactsBlock', description: 'The facts block for the prompt under a character budget: by tier, then newest; what does not fit is counted.', input: obj({ facts: list(fact), budgetChars: num }, ['facts', 'budgetChars']), code: [code('options', 'The app\'s tier of a fact and the tier priorities.', 'RenderOptions')], output: obj({ block: str, shown: list(fact), droppedCount: num }), returns: 'RenderedFacts' },
      { export: 'planSupersession', description: 'What a keyed durable write replaces: the entries to retire, the audit drafts with their pre-images, and the replacement that records what it supersedes.', input: obj({ fact, priorLive: list(fact), retiredAt: str, writer: str, turn: str, dedupe: bool }, ['fact', 'priorLive', 'retiredAt', 'writer', 'turn', 'dedupe']), code: [code('isStored', 'Whether an entry is in the durable list.'), code('indexOf', 'Position of an entry in the durable list.')], output: obj({ retired: list(fact), audits: drafts, replacement: fact }) },
      { export: 'appendAuditEntries', description: 'The log after appending drafts with consecutive numbers, rotated but keeping any entry newer than the consolidation watermark.', input: obj({ log: list(anything), drafts, at: str, keep: num, watermark: num }, ['log', 'drafts', 'at', 'keep', 'watermark']), code: [], output: list(anything) },
      { export: 'commitDurable', description: 'The one way the durable list changes: replace it and record the change.', input: obj({ durableKey: str, next: list(anything), drafts }, ['durableKey', 'next', 'drafts']), code: [code('port', 'The app\'s store (list and put by key).', 'FactStorePort'), code('appendAudit', 'Records the drafts.')] },
    ],
    effects: effects('reversible', ['the app\'s fact lists, through its store']),
    approval: 'none',
    failure: reports('The rules do not throw for a fact of the right shape; a missing judgement fails closed (session, not durable). commitDurable throws what the store throws.', [], ['Error']),
    limits: 'Layer 1 only: no extraction of facts from a turn, no digests, recall, reviewer or consolidation, and no tiers (the app names its own). The Python twin (adapter/harness/agent_memory) follows the same contract (spec/memory-core.json) but its gate keeps a blank key that this one drops.',
    docs: note('Fact memory core'),
  }),
]
