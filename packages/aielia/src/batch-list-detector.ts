import { findNameList, type NameListRules } from '@buildaharness/runtime'
import { getConnectorWords } from './lexical/patterns.js'
import { lexicalActive } from './lexical/lexical-mode.js'

export interface BatchListDetection {
  /** Exact strings as they appeared in the list (marker/bullet stripped), in message order. */
  items: string[]
}

const MIN_ITEMS = 3
// Batch targets (school names, addresses, product SKUs, ...) are short noun phrases — a line
// this long is far more likely to be an instruction sentence than a lookup target.
const MAX_WORDS_PER_ITEM = 8
const MIN_CAPITALIZED_RATIO = 0.6

const NUMBERED_MARKER = /^\d{1,2}[.)]\s+(.+)$/
const BULLET_MARKER = /^[-*]\s+(.+)$/

// Lowercase words that appear inside name-shaped phrases for grammatical reasons — English
// articles/prepositions and the handful of German ones the reference dataset ("Grundschule am
// Rüdesheimer Platz") actually uses. Excluded from the capitalization ratio so a real name isn't
// penalized for the connective tissue it needs, while an instruction sentence ("Add a submit
// button") still reads as mostly lowercase once its own articles are excluded the same way.
// Compiled from packages/aielia/src/lexical/patterns/batch-list-markers.json (see
// lexical/patterns.ts).
const CONNECTOR_WORDS = getConnectorWords()

// Known, accepted limitation (the internal plan, Decision 4): the capitalization-ratio signal structurally cannot fire for scripts with
// no letter case (Chinese, Japanese, Korean, Arabic, Thai, ...). The gate fails closed for those lines (falls through to the normal,
// non-batch-optimized tool loop), so the cost is a missed optimization, not a safety gap. The line reading is the shared name_list part.
const RULES: NameListRules = {
  numbered: NUMBERED_MARKER,
  bullet: BULLET_MARKER,
  connectors: CONNECTOR_WORDS,
  minItems: MIN_ITEMS,
  maxWordsPerItem: MAX_WORDS_PER_ITEM,
  minCapitalizedRatio: MIN_CAPITALIZED_RATIO,
}

/**
 * Zero-LLM-call gate for the one task shape this plan targets: an explicit, syntactically obvious
 * list of ≥3 lookup targets (newline-separated names, markdown bullets, or a numbered list).
 * Deliberately narrower than decomposition-classifier.ts's enumeration detection — no
 * comma-enumeration, no sequencing-word detection, no word-count fallback. Those stay that file's
 * problem; this one only fires on a shape unambiguous enough that a false positive should be
 * essentially impossible. Fails closed (returns null) for anything else, including a list where
 * most lines don't read as name-shaped (task instructions, not lookup targets) and a run below the
 * 3-item floor.
 */
export function detectHomogeneousBatchList(message: string): BatchListDetection | null {
  if (!lexicalActive('batch-list')) return null // lexicalMode: see lexical/lexical-mode.ts
  const items = findNameList(message, RULES)
  return items ? { items } : null
}
