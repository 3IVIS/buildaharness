import type { ILLMClient, TokenUsage } from '@buildaharness/runtime'
import { getEnumerationPatterns, testAny } from './lexical/patterns.js'
import { lexicalActive } from './lexical/lexical-mode.js'
import { defineJudge } from '@buildaharness/runtime'

const enumeration = getEnumerationPatterns()

// Sequencing markers are a strong signal on their own for looksLikeEnumeratedItems below.
// The "first[,:]" branch above requires trailing punctuation — found via live testing: "First book
// the flight to Denver and reserve a rental car for the same dates" uses "First" as a plain
// sentence-initial adverb with no comma/colon after it, no "then", and no comma-enumeration, so it
// fell through every signal and was under-reported as a single-step request. A sentence-initial
// "First" (no comma/colon immediately after, so it doesn't double-match the branch above) followed
// somewhere later by "and" is the same two-step shape without the punctuation.
// Compiled from packages/aielia/src/lexical/patterns/enumeration-markers.json (see
// lexical/patterns.ts) — the historical rationale in this file documents each pattern's current
// shape; edit the JSON to change it, not this file.
const SEQUENCING_MARKERS = enumeration.sequencingMarkers

// A comma-separated enumeration ("I need to research the company, prepare answers, pick out
// what to wear, and plan my route") is just as much a multi-step request as one using
// then/first/next — it just never uses any of those words. Found via live testing: a 4-subtask
// interview-prep request phrased this way fell through both signals, so the model went on to
// create 4 separate reminders for it with no bulk-confirmation gate ever firing. At least 2
// commas before a closing "and"/"or" is a cheap, deliberately loose signal — a false positive here
// only costs one unnecessary confirmation. Also accepts "or" (not just "and") as the closing word —
// "email the landlord, text my sister, or call the plumber" is just as enumerated a list.
// A 3-item list WITHOUT the Oxford comma ("call the bank, email the landlord and pick up dry
// cleaning") has only 1 comma before the closing and/or, so the 2-comma alternative above doesn't
// catch it. Found via live testing: this exact phrasing silently bulk-created 3 reminders with
// zero confirmation (risk-classifier.ts's bulk-reminder gate depends on this same function), and
// separately under-reported an ordinary 3-subtask request as "one eligible task" in /layers. A
// single comma followed by and/or is ambiguous between this shape and an ordinary compound
// sentence ("I called the bank, and it was closed.") — the distinguishing signal used here is
// that a compound sentence's second clause almost always reintroduces its own subject right after
// and/or (I/we/you/he/she/it/they), while a list item continues straight into a verb/noun phrase
// instead. A false positive here (an ordinary 2-item compound imperative like "Buy milk, and lock
// the door.") just costs one extra confirmation, the same tradeoff this file already accepts
// elsewhere.
// The subject-reintroduction exclusion above only covered PRONOUNS -- found via live testing:
// "Remind me to call the bank, and my accountant's office is closed on Fridays anyway" reintroduces
// a new NOUN subject ("my accountant's office") rather than a pronoun, so it wasn't excluded and
// this single reminder plus an unrelated aside wrongly tripped the bulk-reminder confirmation gate.
// A possessive/article/demonstrative/bare-quantifier right after and/or (the same
// NOUN_CONTEXT_DETERMINERS shape risk-classifier.ts's noun-vs-verb patterns already use) is just as
// much a new subject being introduced as a bare pronoun is.
// Still doesn't cover a PROPER noun reintroducing the subject — found via live testing: "Remind me
// to call the bank, and Sarah will handle the rest of the emails." reintroduces the subject via a
// name ("Sarah"), not a pronoun or determiner, so it still matched and wrongly tripped the same
// gate. A capitalized word right after and/or, mid-message (so the capital letter is meaningful,
// not just sentence-initial capitalization), is checked separately below in isEnumeratedListShape
// rather than folded into this case-insensitive regex — the "i" flag needed for the pronoun/
// determiner alternation would otherwise make an upper-vs-lowercase check meaningless.
// h9: the subject-reintroduction exclusion only covered exact pronoun/determiner tokens — an
// indefinite pronoun like "someone"/"everybody"/"anybody" isn't one of those (and "some" as a
// substring doesn't match due to the \b boundary), so it wasn't excluded either — found via live
// testing: "Remind me to call the bank, and someone will follow up separately about the wire
// transfer paperwork." (a single reminder plus an unrelated aside) wrongly tripped the
// bulk-reminder confirmation gate.
// batch 10 re-probe (conv166/h10): existential "there" ("there's a package coming") isn't a
// pronoun/determiner/indefinite-pronoun either, and wasn't in the exclusion list — found via live
// testing: "Remind me to call the bank, and there's a package coming today too." (a single
// reminder plus an unrelated aside) wrongly tripped the bulk-reminder confirmation gate and got
// needlessly declined fails-closed, blocking a genuine single-reminder request outright.
// batch 19 (h10): the indefinite-pronoun exclusion only covered person-indefinite-pronouns
// (someone/somebody/anybody/...) — thing-indefinite-pronouns (something/anything/everything/
// nothing) are the same "an unrelated aside reintroduces its own subject" shape and were missing
// — found via live testing: "Remind me to call the bank, and something came up with my car
// insurance too." (one reminder + an unrelated aside) wrongly tripped the bulk-reminder
// confirmation gate.
// re-probing conv01/h2: TWO_COMMA_LIST_MARKER never got the subject-reintroduction exclusion all
// the fixes just above gave ONE_COMMA_LIST_MARKER — a single "remind me" with an unrelated
// two-comma rambling aside ending "and I..." ("Remind me to call the bank, honestly I'm not sure
// why, and I still haven't figured out what to do about dinner tonight.") matched as if it were a
// 3+-item enumeration. Ported the same lookahead exclusion onto this marker too.
const ONE_COMMA_LIST_MARKER = enumeration.oneCommaListMarker
const TWO_COMMA_LIST_MARKER = enumeration.twoCommaListMarker

function isEnumeratedListShape(trimmed: string): boolean {
  if (testAny(TWO_COMMA_LIST_MARKER, trimmed)) return true
  for (const pattern of ONE_COMMA_LIST_MARKER) {
    const match = pattern.exec(trimmed)
    if (match) return !/^[A-Z]/.test(match[1])
  }
  return false
}

// Two more enumeration shapes found via live testing that ENUMERATED_LIST_MARKER's comma-based
// match doesn't cover: a semicolon-separated list with no "and"/"or" at all ("research the
// company; prepare answers; iron my suit; plan my route"), and a numbered list with no commas and
// no SEQUENCING_MARKERS word like "step" ("1. Call the moving company 2. Buy packing boxes ...").
// Both slipped through the same way the comma-list gap originally did.
//
// 2+ semicolons (3+ items) is a strong signal on its own. A genuine 2-subtask request needs only
// 1 semicolon ("Look up the weather...; also find me a good vegetarian restaurant...") and was
// still falling through every other signal — but a bare single-semicolon check is too loose: it also matches an ordinary
// compound sentence that just happens to use a semicolon grammatically ("The meeting is at 3;
// let me know if that works.", covered by this file's own test), which is one thought, not two
// subtasks. Requiring an explicit second-task cue word (also/additionally/plus) right after a
// lone semicolon distinguishes the two: it catches convJ's shape without flagging every
// semicolon-joined compound sentence.
const SEMICOLON_LIST_MARKER = enumeration.semicolonListMarker
const NUMBERED_LIST_ITEM = enumeration.numberedListItem

function hasNumberedList(text: string): boolean {
  return NUMBERED_LIST_ITEM.some((pattern) => {
    const matches = text.match(pattern)
    return matches !== null && matches.length >= 2
  })
}

// An unrelated fact/aside followed by exactly one "remind me" ("I'm vegan, and remind me to buy
// oat milk on the way home tonight") isn't a bulk-reminder list — it's one reminder request
// continuing after a comma+and, and ONE_COMMA_LIST_MARKER's subject-reintroduction exclusion
// doesn't cover "remind" (it can't, safely: a genuine bulk request phrased as "Remind me to call
// the bank, and remind me to email the landlord" also has "remind" right after "and", and that one
// MUST still gate). The distinguishing signal is that a genuine bulk request repeats "remind" for
// each item, while a single fact+reminder combo has exactly one "remind" in the whole message —
// found via live testing: this ordinary everyday phrasing wrongly forced an unnecessary
// bulk-reminder confirmation.
const FACT_THEN_SINGLE_REMINDER = enumeration.factThenSingleReminder

function isFactThenSingleReminder(trimmed: string): boolean {
  const remindMatchCount = enumeration.remindWord.reduce((count, pattern) => count + (trimmed.match(pattern)?.length ?? 0), 0)
  return remindMatchCount === 1 && testAny(FACT_THEN_SINGLE_REMINDER, trimmed)
}

/**
 * True if `message` looks like an enumeration of multiple distinct items — the strong signals
 * above (sequencing markers, comma/semicolon/numbered lists), deliberately WITHOUT a word-count
 * fallback: a single long reminder isn't multiple reminders just because it's wordy. Used by
 * risk-classifier.ts to gate bulk reminder creation on confirmation instead of letting the model
 * silently create several reminders in one turn.
 */
export function looksLikeEnumeratedItems(message: string): boolean {
  // lexicalMode: with the enumeration family off this decomposition heuristic reports nothing and
  // only the LLM's own `decomposedTasks` split applies. The bulk-reminder safety gate uses the
  // un-gated `looksLikeEnumeratedItemsLexical` below, so turning this family off never removes it.
  if (!lexicalActive('enumeration')) return false
  return looksLikeEnumeratedItemsLexical(message)
}

/** The raw lexical enumeration check, used inside `classifyRisk`'s bulk-reminder gate — which is itself switched by lexicalMode's `risk` family. */
export function looksLikeEnumeratedItemsLexical(message: string): boolean {
  const trimmed = message.trim()
  if (isFactThenSingleReminder(trimmed)) return false
  return testAny(SEQUENCING_MARKERS, trimmed) || isEnumeratedListShape(trimmed) || testAny(SEMICOLON_LIST_MARKER, trimmed) || hasNumberedList(trimmed)
}

export interface DecomposedTaskSpec {
  id: string
  description: string
  depends_on: string[]
  /**
   * Per-task risk (LOW/MEDIUM/HIGH), not the turn-level risk broadcast across every task —
   * see Phase 4.2 of the harness layer activation plan: a step like "delete the draft file"
   * shouldn't inherit an unrelated sibling step's risk profile just because they were rendered
   * from the same turn. classifyTurnIntent's LLM call judges this directly for ad hoc
   * decompositions; buildPlanFromTemplate (plan-builder.ts) attaches it from the template's own
   * already-curated per-task risk_level instead of asking the LLM to re-derive it.
   */
  riskLevel: 'LOW' | 'MEDIUM' | 'HIGH'
}

const REFRAME_SCHEMA = {
  type: 'object',
  properties: {
    description: { type: 'string' },
  },
  required: ['description'],
}

const REFRAME_SYSTEM_PROMPT =
  "Restate the user's message as a single task description, starting with the concrete subject " +
  'or object it acts on (e.g. "the login tests: rerun after the config fix" rather than "rerun the ' +
  'login tests after the config fix"), so later comparisons against this task\'s completion/failure ' +
  'beliefs share matching vocabulary. Preserve the original meaning exactly — do not add, drop, or ' +
  'invent information. Respond with JSON only: {"description": string}.'

const reframeJudge = defineJudge<string, string | null>({
  marker: "Restate the user's message as a single task description",
  system: REFRAME_SYSTEM_PROMPT,
  schema: REFRAME_SCHEMA,
  input: (message) => message,
  read: (parsed) => {
    const { description } = parsed as { description?: unknown }
    if (typeof description !== 'string' || !description.trim()) return undefined
    return description.trim()
  },
  unusable: { failOpen: () => null },
})

/**
 * Reframes a single-task turn's description to lead with its subject — the same phrasing
 * classifyTurnIntent's own decomposedTasks and buildPlanFromTemplate (plan-builder.ts) already
 * produce for their own tasks, applied here for the much more common case where a turn goes
 * through neither: an ad hoc single-task turn whose description otherwise stays the raw verbatim userMessage (see
 * assistant.ts's initialTasks fallback). Without this, only decomposed/planned tasks got
 * subject-first descriptions, so the "Completed: <description>" belief statementsOpposed/
 * isNegation compare against was structured for some tasks and not others. Deliberately not
 * called unconditionally — the caller gates this behind looksLikeCodingFact AND riskLevel !==
 * 'LOW' (the actual precondition for a single task's description to ever reach that belief; see
 * assistant.ts's call site for why looksLikeCodingFact alone isn't a safe gate for a new call).
 * Falls back to null (caller keeps the original message) on any parse failure or LLM error,
 * matching this codebase's other LLM-backed classifiers.
 */
export async function reframeTaskDescriptionWithLLM(
  message: string,
  llmClient: ILLMClient,
  model?: string,
  onUsage?: (usage: TokenUsage) => void,
): Promise<string | null> {
  return reframeJudge(message, { client: llmClient, model, onUsage })
}
