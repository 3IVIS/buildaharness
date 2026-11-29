import { looksLikeCodingFact } from './contradiction-checker.js'
import { getFactMarkerPatterns, testAny, splitOnAny } from './lexical/patterns.js'
import { lexicalActive } from './lexical/lexical-mode.js'
import type { FactConfidence, FactCategory } from './turn-intent-classifier.js'
import { TIER_RULES as CONTRACT_TIER_RULES } from './_memory-core-generated.js'

const factPatterns = getFactMarkerPatterns()

/**
 * Provenance of a captured fact — Phase 5 of the harness/personal-assistant remediation plan
 * (the internal plan), replacing the previous bare
 * `durable: boolean` with a typed source plus a promotion policy keyed off it (see
 * assistant.ts's recordFacts()). USER_ASSERTED is this file's own free lexical marker pass
 * (extractFactsFromTurn) — unchanged in behavior and still auto-promotable, exactly as before
 * this phase. MODEL_INFERRED is classifyTurnIntent's statesDurableFact free-form LLM read, only
 * ever consulted when the lexical pass found nothing — no longer auto-promoted to durable status
 * on its own (see recordFacts). OBSERVED and EXTERNALLY_VERIFIED have no producer in this
 * codebase yet (e.g. a future tool-observed state claim, or Phase 6's AnswerClaim evidence
 * trail) — defined now so a future producer has a typed slot to land in rather than overloading
 * MODEL_INFERRED for something with a different trust profile.
 *
 * Storage-taxonomy note (Phase 5b, superseded by Phase E's typed `MemoryTier` below): `UserFact`
 * is this codebase's Knowledge-shaped data ("what we believe") — `text`/`durable` is the belief
 * itself; `FactSource` is its provenance ("why we believe it"). See
 * packages/aielia/README.md's "Memory tiers" section for the full tier map this fits
 * into, and memory-service.ts's DURABLE_FACTS_KEY doc comment for where promoted facts are stored.
 */
export type FactSource = 'user_asserted' | 'model_inferred' | 'observed' | 'externally_verified'

export interface UserFact {
  text: string
  extractedAt: string
  sourceTurn: string
  /**
   * True for a fact currently promoted to the cross-session store that survives /new (name,
   * stated preference, health/dietary — see DURABLE_MARKERS below), false for a session-scoped
   * detail (current location, current job, "remember that"-style context, or an unconfirmed
   * MODEL_INFERRED claim) that's expected to change more often or hasn't earned promotion yet.
   * Derived from `source` via the promotion policy in recordFacts(), not set independently.
   * assistant.ts's recordFacts() stores promoted facts in a second, never-cleared store in
   * addition to the per-session one.
   */
  durable: boolean
  /** See FactSource. */
  source: FactSource
  /**
   * Confidence `classifyTurnIntent`'s `StatedFact.confidence` (turn-intent-classifier.ts) assigns
   * a `model_inferred` fact — undefined for `user_asserted`/`observed`/`externally_verified`
   * facts, which have no confidence gradient (they either matched a lexical pattern or didn't).
   * Added in Phase 2 of the internal plan for
   * `recordFacts()`'s three-way promotion policy; Phase 4 additionally uses it to adjust
   * `tierForFact()` and to annotate the per-turn facts prompt block. `migrateFact()` needs no
   * change for this field — a pre-existing on-disk fact with no `confidence` reads back as
   * `undefined`, which every reader here already treats as "no confidence signal, most
   * conservative".
   */
  confidence?: FactConfidence
  /**
   * `StatedFact.category` (turn-intent-classifier.ts) carried through onto the stored fact —
   * undefined for `user_asserted`/`observed`/`externally_verified` facts, same "no signal from
   * that source" convention `confidence` already follows. Added in Phase 3 of
   * the internal plan so a medium-confidence
   * fact queued to `facts:pending-confirmation` (memory-service.ts) carries the topic its
   * `/memory` grouping needs — see that file's `PendingFact`.
   */
  category?: FactCategory
  /**
   * The project label this fact is scoped to — undefined means global (always shown, regardless
   * of which project is active). Set by `MemoryService.recordFacts()`/`buildTurnFacts()` only for
   * a fact classified `category: 'project'` (see FactCategory), using whatever
   * `PersonalAssistant`'s `currentProject()` getter resolves to at capture time: an explicit
   * `config.activeProject` override if the user set one via `/project <name>`, else the workspace
   * root the assistant is running in. A fact in any other category is inherently about the user,
   * not a codebase, so it stays global on purpose even while a project is active.
   * `loadFacts()`/`getMemorySummary()` still return every fact regardless of `project` — only the
   * turn's `factsBlock` (what the model actually sees) filters to global-or-current-project, so
   * `/memory` stays a complete inventory the user can review/forget from regardless of which
   * project is currently active.
   */
  project?: string
  /**
   * M1 (agent memory framework): a model-chosen stable key for a fact naming a single-valued
   * attribute ("home_city", "preferred_editor"). A new fact with the same key replaces the old
   * one (see `MemoryService.recordFacts()`). Never derived from wording in code; undefined for
   * a fact that names no single-valued attribute, which keeps today's accumulate behaviour.
   */
  key?: string
  /** M1: set on the replacing fact — the text of the entry it retired. */
  supersedes?: string
  /** M1: set on an entry moved to `facts:retired` when a keyed fact replaced it. */
  retiredAt?: string
  /** M1 usage fields, updated lazily (batched, flushed from `recordFacts()`) when the fact is rendered into a prompt. */
  injectedCount?: number
  lastInjectedAt?: string
  /** M2: where the claim came from. Undefined = `user`. A non-`user` origin can only ever be episodic (see `tierForFact`). */
  origin?: FactOrigin
  /** M2: the user's own supporting words for a `model_inferred` claim, returned by the classifier. Stored for audit/`/memory` display, never string-matched. */
  evidence?: string
  /** M2: set on a pending entry the write gate's semantic injection judgement flagged as instruction-shaped; never auto-promoted. */
  flagged?: boolean
  /** M2: transient classifier judgement carried from `buildTurnFacts` to the write gate; stripped before anything is persisted. */
  judgement?: CandidateJudgement
}

/** M2: structured provenance next to `FactSource`; only `user` may reach a Knowledge tier. */
export type FactOrigin = 'user' | 'agent' | 'tool' | 'web'

/** M2: the classifier's per-fact judgement. Either field undefined means the judgement is missing (the gate fails closed). */
export interface CandidateJudgement {
  containsSecret?: boolean
  /** Fact text with the secret removed; empty/undefined when the whole claim is the secret. */
  redactedText?: string
  looksLikeInstruction?: boolean
}

/** Every fact has a certainty for `/memory` display purposes, even one with no `confidence` gradient (user_asserted/observed/externally_verified) — those are exactly as certain as a stated fact gets, so they display as 'high' rather than blank. Never used for promotion/tier logic, which still reads `fact.confidence` directly and treats undefined as "no LLM confidence signal" (see that field's own doc comment) — this is purely a rendering convenience. */
export function certaintyLabel(fact: UserFact): FactConfidence {
  return fact.confidence ?? 'high'
}

/** What to say next to a remembered fact that is not stored: held for confirmation in Pending, or kept for this conversation only. A stored (durable) fact needs no note, so this returns undefined. One rule for the CLI's /memory and the apps' Memory panel, so "Facts I know" never reads as stored when the assistant has said it was not. */
export function factStatusLabel(fact: Pick<UserFact, 'text' | 'durable'>, pending: readonly { text: string }[] = []): string | undefined {
  if (pending.some((p) => p.text === fact.text)) return 'not saved yet: waiting in Pending confirmation'
  if (!fact.durable) return 'this conversation only, not saved'
  return undefined
}

// Old, pre-Phase-5 on-disk facts (Dexie `entries` table, keys `facts:<sessionId>`/
// `facts:durable`) predate the `source` field entirely — Dexie treats `value` as an opaque
// payload (see packages/runtime/src/memory/indexeddb.ts's `.version(2)` passthrough comment), so
// a fact captured before this phase shipped reads back with `source: undefined`, not a crash or
// a dropped record. Applied wherever a UserFact[] is read from `this.memory` (assistant.ts) —
// defaults to USER_ASSERTED, the sensible choice since every fact captured before this phase
// existed came from either the lexical pass or the old auto-trusted LLM path, and a fact that's
// already `durable: true` on disk should stay promoted rather than being silently demoted by a
// migration that merely adds a label.
export function migrateFact(fact: UserFact): UserFact {
  const keyed = withoutBlankKey(fact)
  return keyed.source ? keyed : { ...keyed, source: 'user_asserted' }
}

/** A key of only whitespace names no attribute: left in place, two unrelated facts carrying one would supersede each other. */
export function withoutBlankKey<T extends UserFact>(fact: T): T {
  if (fact.key === undefined || fact.key.trim() !== '') return fact
  const { key: _blank, ...rest } = fact
  return rest as T
}

/**
 * The six-tier taxonomy (Phase E of the harness consolidation plan, criticism001 #8 /
 * criticism002 #6: "transcript ≠ memory"), made real as a type instead of the doc-comment-only
 * split this file's `FactSource` note above already described. `UserFact` only ever populates
 * four of these — `procedural` (the `ExperienceStore`) and `commitment` (`ReminderStore`) are
 * separate stores with their own writers and never routed through `tierForFact`; keeping them in
 * this union (rather than a narrower `UserFactTier`) is what lets `TIER_RULES.procedural`'s empty
 * `allowedSources` structurally enforce INV-16 (no Experience entry is ever reachable as a
 * `UserFact`, let alone a Knowledge one) instead of relying on every caller to remember to check.
 */
export type MemoryTier = 'episodic' | 'semantic' | 'procedural' | 'preference' | 'commitment' | 'identity'

export interface TierRule {
  /** FactSource values allowed to populate this tier — see TIER_RULES. */
  allowedSources: FactSource[]
  /** 'session': cleared with the rest of `facts:${sessionId}` on /new. 'durable': survives /new (DURABLE_FACTS_KEY today). */
  retention: 'session' | 'durable'
  /** Whether contradiction detection considers entries in this tier (see harness-bridge.ts's factExtractor). */
  contradictionChecked: boolean
}

/**
 * Retention / contradiction / (implicitly, via `retention`) deletion rule per tier, plus the
 * `FactSource` provenances allowed to populate it — the four properties Phase E's scope calls
 * for. `procedural` and `commitment` have an empty `allowedSources`: no `UserFact` is ever tagged
 * with either tier (see `tierForFact` below), so a `UserFact` can never populate the Experience or
 * Commitment stores through this path — that's the structural half of INV-16, not just a runtime
 * check.
 */
// Generated from spec/memory-core.json (tier_rules), shared with the Python twin; do not hand-edit the values here.
export const TIER_RULES: Record<MemoryTier, TierRule> = Object.fromEntries(
  Object.entries(CONTRACT_TIER_RULES).map(([tier, rule]) => [tier, { ...rule, allowedSources: [...rule.allowedSources] }]),
) as Record<MemoryTier, TierRule>

// Tier-classification only — deliberately separate from DURABLE_NAME_OR_PREFERENCE_MARKERS above
// (which gates *admission/durability*, not tier). Splitting FACT_MARKERS' hand-tuned admission
// regex to also carry tier information would risk the admission behavior itself (see this file's
// extensive live-testing history); a second, coarser pass here only ever narrows which durable
// tier an already-admitted fact lands in, never whether it's admitted or promoted at all.
const IDENTITY_TIER_PATTERN = /\b(my name is|i go by|call me|i'm called|everyone calls me)\b/i
const PREFERENCE_TIER_PATTERN = /\b(i (?:like|love|enjoy|prefer|hate|dislike)|my favorite)\b/i

/**
 * Routes a `UserFact` to its `MemoryTier` per Phase E / E3's rule, extended by Phase 4 of
 * the internal plan: `observed` (a future
 * tool-observed claim) always stays `episodic` — an uncorroborated observation, never Knowledge.
 * `model_inferred` (the LLM's `statesDurableFacts` guess) stays `episodic` too UNLESS it's both
 * `durable` and `confidence === 'high'` — Phase 1's own definition of high confidence ("the user
 * states it directly and unhedged about themselves in first person") is the same trust bar
 * `user_asserted` facts clear by construction, so a high-confidence durable guess is routed
 * exactly the same way from here on; medium/low confidence (or no confidence signal at all) stays
 * a musing until/unless it's promoted via `/memory confirm` or corroboration reaches high — see
 * `memory-service.ts`'s `promoteConfirmedFact()`, which re-sources a confirmed fact to
 * `externally_verified` rather than relying on this function's `durable` check, since a fact
 * queued via the low-confidence corroboration path isn't guaranteed to carry `durable: true`.
 * `user_asserted`/`externally_verified`/qualifying `model_inferred` facts land in the durable
 * `identity` or `preference` tier when the text itself reads as a name/preference statement and
 * the fact earned promotion (`durable: true`); every other such fact (a stated job, location, or
 * coding-fact-shaped claim — see `looksLikeCodingFact` — none of which are `durable` under
 * `isDurable()` above) is `semantic`: still a stated claim about what's currently true, still
 * eligible for contradiction detection (the "tests passed"/"tests failed" and nurse-vs-designer
 * job-flip cases this file's admission logic exists to support), just not promoted to
 * cross-session storage. Pure and total — every `UserFact` maps to exactly one tier, and
 * `procedural`/`commitment` are never returned (see `TIER_RULES`'s doc comment).
 */
export function tierForFact(fact: UserFact): MemoryTier {
  // M2 (extended INV-16): a non-user origin populates the episodic tier only.
  if (fact.origin !== undefined && fact.origin !== 'user') return 'episodic'
  if (fact.source === 'observed') return 'episodic'
  if (fact.source === 'model_inferred' && !(fact.durable && fact.confidence === 'high')) return 'episodic'
  if (fact.durable) {
    // M8: the structural rule (shared with the Python twin, see spec/memory-core.json tier_rules)
    // decides on the classifier's `category`. The two regexes below are only a fallback for a fact
    // that carries no category (the lexical pass), so their behaviour is unchanged there.
    if (fact.category !== undefined) {
      if (fact.category === 'identity') return 'identity'
      if (fact.category === 'preference') return 'preference'
      return 'semantic'
    }
    if (IDENTITY_TIER_PATTERN.test(fact.text)) return 'identity'
    if (PREFERENCE_TIER_PATTERN.test(fact.text)) return 'preference'
  }
  return 'semantic'
}

/**
 * The reliability the harness's world model should give this fact's belief — 'HIGH' (confidence
 * 1.0, the >= 0.8 bar the change reviewer and contradiction severity read) for a fact the user
 * stated directly or that has been externally verified, and for a `model_inferred` one that
 * cleared the same durable + high-confidence bar `tierForFact` uses to treat it as Knowledge;
 * everything else stays 'MEDIUM' (0.5), so an unconfirmed guess never reads as an established fact.
 */
export function factReliability(fact: UserFact): 'HIGH' | 'MEDIUM' {
  if (fact.source === 'model_inferred') return fact.durable && fact.confidence === 'high' ? 'HIGH' : 'MEDIUM'
  return fact.source === 'user_asserted' || fact.source === 'externally_verified' ? 'HIGH' : 'MEDIUM'
}

/** Whether `tier` counts as the Knowledge tier for contradiction-detection purposes — see harness-bridge.ts's factExtractor and TIER_RULES.*.contradictionChecked. */
export function isKnowledgeTier(tier: MemoryTier): boolean {
  return TIER_RULES[tier].contradictionChecked
}

// Cheap, zero-LLM-call gate — only messages that look like the user is stating
// something durable about themselves are captured. Deliberately dumb (verbatim
// capture of the whole message, no dedup/merge) — see transcript-compaction.ts's
// sibling tradeoff note in the personal-assistant README for why this stays
// free rather than spending a second LLM call per turn. Exported: reminder-tools.ts
// reuses this exact gate to refuse create_reminder for the same fact-shaped text,
// so a durable fact (an allergy, a preference, ...) can't end up filed as a to-do
// item in the reminders store — see that module's doc comment for why relying on
// the create_reminder tool description alone wasn't reliable enough on its own.
// "note that"/"please note that" is the same fact-introducing frame as "remember that" — added
// after live testing showed "Please note that I'm allergic to shellfish." dropped the fact
// entirely: with only "remember that" in this list, the message fell to the clause-scoped
// HEALTH_OR_DIETARY_MARKERS path below, where NON_CLAIM_MARKERS' "please" match rejected the
// clause outright (the polite request frame and the fact share one clause with no separator).
// Matching it here — unconditional on the whole message, exactly like "remember that" — sidesteps
// that rejection instead of trying to special-case "please" in NON_CLAIM_MARKERS.
// "I go by Alex" / "everyone calls me Ali" are as common a name-statement phrasing as "my name
// is"/"call me" but weren't recognized by either FACT_MARKERS or DURABLE_NAME_OR_PREFERENCE_MARKERS
// below — found via live testing: the name was never captured as a fact at all, so it was gone
// after /new (and unavailable even within the same session).
// batch 20 (h2, re-probing conv354): "i work (at|as|for)"/"i am a"/"i'm a" required strict literal
// adjacency to the pronoun-copula, with no modifier word allowed in between — a job-correction
// like "I'm actually a product manager now" never matches "i'm a" as a substring, so the
// correction is silently dropped from the facts store entirely (the harness still answers
// correctly in-conversation from raw transcript context, but /memory keeps showing the stale
// original job). Widened to the same 0-4-word modifier gap HEALTH_OR_DIETARY_MARKERS already
// uses below, for the same reason: a descriptive/temporal modifier needs headroom between the
// pronoun-copula and the marker word. Confirmed live for "actually" (conv354 originally found
// "now"); both are ordinary modifier words within the same gap, not special-cased individually.
// batch 23 (re-probing conv354/373): that fix only widened the gap AFTER "work" (between it and
// at/as/for) — "i work" itself was left as a literal, zero-gap substring, so "I currently work as
// a project manager..." (an adverb directly between "i" and "work") still never matched at all
// and the fact was silently never captured (not corrected-then-dropped — never a UserFact in the
// first place). Found via live testing: in a two-turn session ("I currently work as a project
// manager..." then "Actually, I'm now a senior project manager..."), /memory showed only the
// second (corrected) statement — the first was never admitted, so there was nothing to merge or
// supersede. Widened "i work" to the same 0-4-word gap already used everywhere else in this file.
// batch 21 (h2/convA, re-probing conv354): an ordinary pet-ownership/naming statement ("I have a
// golden retriever named Max", "My dog's name is Biscuit") matched none of this list's
// identity-statement phrasing, CODING_FACT_MARKERS, or HEALTH_OR_DIETARY_MARKERS — the same gap
// contradiction-checker.ts's own doc comment already named ("nothing else here or in
// fact-extraction.ts's other markers matches an ordinary pet-ownership statement") when explaining
// why "Biscuit passed away" produced a confusing out-of-context fact entry with no record of what
// it corrected. Found via live testing: "Also, I have a golden retriever named Max." never
// appeared in /memory's Facts list at all. Two additions below: widening "my name is" to allow an
// optional possessive noun in between ("my dog's name is") the same way other markers here already
// allow a modifier gap, and a general "i have a/an ... named X" naming construction that doesn't
// require the "name is" phrasing at all. Left non-durable (unlike "my name is"/"call me") since a
// pet's name is closer in kind to the other non-durable session facts (job, location) than to the
// user's own identity — narrower than the durable set until there's a stronger signal otherwise.
// batch 23 (re-probing conv380): "i live in" and "my ... name is" were the only two marker phrases
// in this list still requiring strict/near-strict adjacency — "i work"/"i am a"/"i'm a" already
// tolerate a 0-4-word modifier gap, but "i live in" required the exact three words in a row and
// "my (?:\w+'s\s+)?name is" only allowed a single possessive-noun token, not an adjective before
// it — found via live testing: "I currently live in a small apartment in Denver." and "My good
// friend's name is Marcus." both dropped the fact entirely (zero session or durable capture).
// Widened "i live in" to the same 0-4-word gap shape as the other i-prefixed branches, and "my
// ... name is" to a 0-3-word gap (covers an adjective plus a possessive noun, e.g. "good friend's",
// while staying narrower than the 0-4 gap used elsewhere, since this phrase has no pronoun/copula
// of its own to anchor on before "my"). Each gap word is `\w+(?:'s)?`, not a bare `\w+` — plain
// `\w` doesn't include an apostrophe, so a bare `\w+` gap would split "dog's" into "dog" + a
// dangling "'s" that couldn't match at all, silently breaking the existing possessive case
// ("my dog's name is Biscuit") this same branch already had to support before this widening.
// batch 25 (re-probing conv380): the batch 23 "i live in" widening only opened a gap BEFORE "live"
// (between the pronoun and the verb) — a modifier AFTER "live" but before "in" (a different
// position in the same phrase) still broke the match, since "live in" itself still had to appear
// as an exact, contiguous two-word literal. Found via live testing: "I live currently in Austin,
// Texas." was never captured as a fact at all (/memory showed no location fact), even though the
// pronoun-verb gap fix from batch 23 already handles "I currently live in Austin". Added a second,
// narrower 0-2-word gap between "live" and "in" for the same reason as the other gaps in this file.
// Compiled from packages/aielia/src/lexical/patterns/fact-markers.json's "en".factMarkers
// (see lexical/patterns.ts) — the historical rationale above documents that pattern's current
// shape; edit the JSON to change it, not this file.
const FACT_MARKERS = factPatterns.factMarkers

// Health/dietary self-statements ("I'm allergic to shellfish") are exactly the kind of durable,
// safety-relevant fact this store exists for, but never matched FACT_MARKERS' identity-statement
// phrasing ("my name is", "i'm a", ...) — same gap looksLikeCodingFact was added to close for
// build/test/service-state claims. Kept separate from FACT_MARKERS (rather than folded in)
// since it's a different semantic category with its own phrasing shape. The optional "not "/"no
// longer " lets a correction to a previously-stated fact ("I'm not vegetarian anymore", "I'm no
// longer allergic to shellfish") still match — the corrected state is itself exactly the kind of
// durable fact this store exists to capture, and without it the negation broke adjacency to the
// marker word and the whole regex silently failed to match, dropping the correction entirely.
// Exported so reminder-tools.ts and file-tools-mcp-server.mjs (the claude-cli backend's separate
// tool implementation, kept in sync by hand) can both refuse create_reminder for the same
// fact-shaped text this module captures as a UserFact — mirroring how FACT_MARKERS is already
// shared for that purpose.
// h6: the marker word originally had to be immediately adjacent to "i'm"/"i am" (only an
// optional "not "/"no longer " in between) — an intensifier like "severely"/"extremely" between
// them breaks that adjacency and silently drops the fact entirely (it doesn't hit FACT_MARKERS
// or looksLikeCodingFact either) — found via live testing: "I'm severely allergic to peanuts, so
// please keep that in mind for any food suggestions." never got captured as a known fact at all.
// Widened to the same 0-4-word modifier-gap shape risk-classifier.ts's nounContextLookbehind
// already uses, for the same reason: a descriptive modifier phrase needs headroom, and "not"/"no
// longer" are just ordinary modifier words within that same gap, so the negation-correction case
// keeps working unchanged.
// batch 10 re-probe (conv166/h11): the first (i'm/i am) branch got the 0-4-word modifier-gap
// widening above, but this second (i've/i have) branch never got the same treatment — it
// required the optional determiner-group or "allerg" to follow "i've"/"i have" with just a
// single space, no modifier gap at all. Found via live testing: "I've recently developed a
// peanut allergy, so please double check ingredient labels for me." has a verb ("recently
// developed") between "i've" and "a peanut allergy", breaking the match — the fact was silently
// dropped from /memory entirely, not even captured session-scoped. Widened with the same 0-4-word
// gap shape as the sibling branch.
// batch 19 (h9): "celiac" was missing from the i'm/i am marker-word alternation — found via live
// testing: "I am celiac, so please avoid recommending anything with wheat or gluten." was never
// captured as a durable fact at all (/memory showed "Facts I know: None yet" despite the
// assistant acknowledging it conversationally).
// Compiled from fact-markers.json's "en".healthOrDietaryMarkers — see FACT_MARKERS' note above.
const HEALTH_OR_DIETARY_MARKERS = factPatterns.healthOrDietaryMarkers

// The subset of FACT_MARKERS worth surviving /new: a name or a stated preference is durable and
// safety/identity-relevant the same way a health/dietary fact is, unlike a current location or
// current job (expected to change more often) or the generic "remember that"/"for future
// reference" phrasing (context-dependent — could be about anything transient). Deliberately a
// narrow subset, not all of FACT_MARKERS, so /new keeps clearing everything that isn't clearly
// meant to persist.
// batch (re-probing conv380/h8): batch 23's FACT_MARKERS widening of "my name is" to
// "my(?:\s+\w+(?:'s)?){0,3}\s+name is" (so "my full legal name is Jordan" is captured at all) was
// never mirrored here, so that same statement matched FACT_MARKERS but not this stricter,
// zero-gap "my name is" literal — isDurable() returned false and the name was recorded as a
// session-only fact, silently dropped by /new. Found via live testing: /memory correctly showed
// "My full legal name is Jordan Ellis Whitfield." right after stating it, but "What's my name?"
// after /new got "I don't have your name" — the plain-adjacency control case ("My name is
// Jordan.") survived /new correctly, isolating the gap to this marker specifically. Widened with
// a plain \w+ gap (deliberately NOT the `(?:'s)?` suffix FACT_MARKERS' own gap allows) so this
// still excludes "my dog's name is"/"my good friend's name is" — a possessive-noun gap word can't
// match a bare \w+ token (the apostrophe breaks it), so those keep falling through to the
// non-durable FACT_MARKERS-only path, unchanged from before this fix.
// Compiled from fact-markers.json's "en".durableNameOrPreferenceMarkers.
const DURABLE_NAME_OR_PREFERENCE_MARKERS = factPatterns.durableNameOrPreferenceMarkers

function isDurable(text: string): boolean {
  return testAny(DURABLE_NAME_OR_PREFERENCE_MARKERS, text) || testAny(HEALTH_OR_DIETARY_MARKERS, text)
}

// looksLikeCodingFact is a pure keyword match, so "please delete the old backup files" and
// "what does missing.txt say?" admit just as readily as "the tests passed" — the first is a
// request, the second a question; merely mentioning "files"/"missing" doesn't make either a
// claim about the world. Excluding request and question phrasing keeps admission scoped to
// actual state claims; FACT_MARKERS' phrases ("my name is", "remember that", ...) are already
// declarative by construction and don't need this filter.
// batch 19 (found while investigating conv178's re-probe, h7): the action-verb group (delete,
// remove, run, ...) is meant to catch an imperative directed at the assistant ("run the tests"),
// but as a bare keyword match it just as readily matched a first-person declarative statement
// using the same verb to describe the user's own routine behavior — found via live testing: "I
// always run a backup script before touching the server." was silently dropped from the Facts
// store entirely (not even session-scoped), because "run" tripped NON_CLAIM_MARKERS despite the
// clause being a plain statement of fact, not a request. A subject pronoun ("I"/"we") within a
// short word-gap directly before the verb is the same declarative-not-imperative signal
// risk-classifier.ts's nounContextLookbehind already uses for noun-vs-verb ambiguity — scoped to
// just the action-verb group (not the please/can-you/modal-request phrases, which are unambiguous
// requests regardless of any preceding subject).
// batch 29 (convR2, re-probing conv178/conv198/conv394): even with "commands?" added to
// CODING_FACT_MARKERS, "All the deploy commands are passing in CI right now." still never became
// a fact live — the action-verb group's subject-pronoun exemption above only recognized "i"/"we"
// directly before the verb, so "the deploy commands" (a noun-compound — commands *for*
// deployment, not a live "deploy X" imperative) still tripped NON_CLAIM_MARKERS' bare "deploy"
// match, same noun-vs-verb ambiguity risk-classifier.ts's NOUN_CONTEXT_DETERMINERS lookbehind
// exists to solve for order/pay/delete/cancel/etc. Widened the exemption to the same
// determiner/article/quantifier list, not just "i"/"we".
// Compiled from fact-markers.json's "en".nonClaimMarkers.
const NON_CLAIM_MARKERS = factPatterns.nonClaimMarkers

// Just the question-shaped half of NON_CLAIM_MARKERS (trailing "?" or a leading wh-word) — see
// extractFactsFromTurn's FACT_MARKERS branch for why the full pattern isn't used there.
const QUESTION_SHAPE = /\?\s*$|^(what|when|where|why|who|which|how)\b/i

// batch (re-probing conv178/h_fact178): CLAUSE_BOUNDARY's comma-before-conjunction split can
// fragment a single interrogative sentence into sub-clauses, separating the leading wh-word from
// a later, comma-enumerated coding-fact-shaped noun — "What do you remember about my repo,
// library, and branch names?" splits (at the ", and" boundary) into "What do you remember about
// my repo, library" and "branch names". The first sub-clause correctly matches QUESTION_SHAPE and
// is rejected, but the second no longer carries the sentence's leading "What", passes
// NON_CLAIM_MARKERS clean, and matches looksLikeCodingFact via "branch" — so the whole original
// question got stored verbatim as a UserFact (confirmed live). Splitting on sentence-ending
// punctuation first and skipping any whole sentence that itself reads as a question (before
// CLAUSE_BOUNDARY's finer comma-conjunction split ever fragments it) keeps the wh-word's scope
// tied to the sentence it actually belongs to. Deliberately a plain ASCII sentence-end, not
// sourced from CLAUSE_BOUNDARY's per-language JSON, for the same reason QUESTION_SHAPE itself
// isn't: this pre-check only makes sense paired with QUESTION_SHAPE's own already-English-only
// anchors, so scoping it the same way avoids a mismatched half-fix for zh.

// batch (re-probing conv B, h2's shell-decline follow-up): `splitOnAny([SENTENCE_END], trimmed)`
// below used to feed the per-sentence QUESTION_SHAPE filter, but `String.prototype.split()` on a
// non-capturing pattern discards the delimiter — so a single-sentence question with no internal
// wh-word (e.g. "Did that command actually run?") lost its only QUESTION_SHAPE signal (the
// trailing "?") before the filter ever saw it. With the "?" gone, "Did that command actually run"
// passed the filter, then matched looksLikeCodingFact via "command" and slipped past
// NON_CLAIM_MARKERS' action-verb check (its "run" alternative is itself exempted here, since "run"
// sits within 0-4 words of the determiner "that" — the same noun-context exemption that correctly
// protects "order me a pizza" vs. "my coffee order" elsewhere in this codebase) — so the whole
// question got admitted verbatim as a UserFact (confirmed live via convB). Splitting with a
// lookbehind keeps each sentence's own terminal punctuation attached, so QUESTION_SHAPE's trailing
// "?" check still has something to match.
function splitSentencesKeepingTerminator(text: string): string[] {
  return text
    .split(/(?<=[.!?;])\s+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

// NON_CLAIM_MARKERS is meant to reject a clause that IS a request/question, not to reject any
// message that merely contains a request-shaped clause anywhere — but scanning the whole
// message let an unrelated trailing clause's "please"/"can you" suppress a genuine fact-bearing
// clause elsewhere in the same sentence ("I'm diabetic, so please remind me to check sugar
// content" lost the diabetic fact entirely, because "please" appears later in the sentence).
// Splitting on clause boundaries (sentence punctuation, or a comma before a coordinating
// conjunction) and checking NON_CLAIM_MARKERS per clause keeps the request clause's words from
// reaching across into a separate, independent claim clause. "yet" is the same contrastive
// coordinating-conjunction shape as "but" ("I'm allergic to shellfish, yet please still
// recommend...") but wasn't in the list — found via live testing: the whole message fell to the
// unsplit path, so NON_CLAIM_MARKERS' "please" match (from the trailing clause) suppressed the
// allergy fact too, reproducing the exact bug class this clause-split fix was meant to close.
// Compiled from fact-markers.json's "en".clauseBoundary.
const CLAUSE_BOUNDARY = factPatterns.clauseBoundary

function splitClauses(text: string): string[] {
  return splitOnAny(CLAUSE_BOUNDARY, text)
}

/**
 * Extracts at most one durable fact from a user message — verbatim, not summarized. Returns []
 * when the message doesn't look like a fact statement.
 *
 * Also admits anything looksLikeCodingFact (contradiction-checker.ts) recognizes, unless the
 * message also reads as a request or a question rather than a claim — a build/test/service-state
 * claim like "the tests passed" is exactly what the World Model's belief/contradiction machinery
 * (CODING_FACT_MARKERS, NEGATION_PAIRS) is built to track, but FACT_MARKERS' personal-fact
 * phrasing never matched statements like that, so no belief was ever created for the
 * contradiction checks to compare — a "tests passed" / "tests failed" flip produced zero beliefs
 * and thus zero contradiction detection at any layer, lexical or LLM.
 */
export function extractFactsFromTurn(userMessage: string, sourceTurn: string): UserFact[] {
  // lexicalMode: with the fact-marker family off, this lexical pass admits nothing — only the LLM
  // `statesDurableFacts` path (classifyTurnIntent) forms beliefs. See lexical/lexical-mode.ts.
  if (!lexicalActive('fact-markers')) return []
  const trimmed = userMessage.trim()
  const admit = (): UserFact[] => [{ text: trimmed, extractedAt: new Date().toISOString(), sourceTurn, durable: isDurable(trimmed), source: 'user_asserted' }]
  // FACT_MARKERS' phrases are declarative by construction and matched against the whole message,
  // not per clause — but the widened "i (...) live in"/"i (...) work" gaps (0-4 words) mean the
  // literal phrase can now appear inside a genuine question too ("What city do I live in now?"
  // contains "I live in" verbatim), which used to be impossible when the phrases required an exact
  // adjacent match. Guarded with just the question-shaped half of NON_CLAIM_MARKERS (trailing "?"
  // or a leading wh-word) rather than the full pattern, since the request-verb half (please/can
  // you/delete/...) would wrongly reject a legitimate compound "My name is X, could you also..."
  // statement that FACT_MARKERS' whole-message (non-clause-split) matching still needs to admit.
  if (testAny(FACT_MARKERS, trimmed) && !QUESTION_SHAPE.test(trimmed)) return admit()
  const isClaimClause = splitSentencesKeepingTerminator(trimmed)
    .filter((sentence) => !QUESTION_SHAPE.test(sentence))
    .flatMap((sentence) => splitClauses(sentence))
    .some((clause) => (looksLikeCodingFact(clause) || testAny(HEALTH_OR_DIETARY_MARKERS, clause)) && !testAny(NON_CLAIM_MARKERS, clause))
  return isClaimClause ? admit() : []
}
