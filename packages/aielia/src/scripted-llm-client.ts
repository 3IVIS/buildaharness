import { createScriptedClient, FORGOTTEN_SCREEN_MARKER, type ChatMessage, type ILLMClient, type LLMStructuredResponse } from '@buildaharness/runtime'

/**
 * A deterministic, network-free {@link ILLMClient} for tests and demos — the one publicly
 * supported way to drive a real `PersonalAssistant` turn end to end without a proxy, an API key,
 * or a live model. Built for the internal plan phase B1 (the browser-e2e lane
 * that unblocks the `ASSISTANT_ONE_LOOP` default-flip), and reusable by chat-ui's `demo-seed.ts`.
 *
 * It mirrors the shape of the internal `ScriptedToolLLMClient` that `assistant.test.ts` has used
 * for a long time: every turn spends exactly one mandatory `classifyTurnIntent` call up front,
 * which this client recognises (by a distinctive phrase from that classifier's system prompt) and
 * answers on its own from a lightweight, deterministic default — so `responses` only has to
 * script the *tool loop / one-loop proposer's* own calls, not that bookkeeping call.
 *
 * `responses` entries are consumed in order, one per non-classifier, non-side-call
 * `callChatStructured` call:
 *   - a plain `string` → `{ content: string }` (a final answer, no tool calls)
 *   - an `LLMStructuredResponse` → use as-is (set `toolCalls` to simulate the model calling a tool)
 *
 * A handful of other calls are auxiliary semantic escalations (the change reviewer, the failure
 * matcher, the LLM injection classifier) that a tool-using turn can trigger without any script
 * author asking for them — with lexicalMode's default now `disabled`, the lexical checks these
 * sit on top of never short-circuit them, so they fire on every qualifying call, not just ones a
 * scenario is specifically testing. Answered from a safe, inert default (see SIDE_CALL_MARKERS)
 * so they never silently consume a `responses` slot meant for the real tool loop — the exact
 * silent-consumption bug that broke chat-ui's W5 proxy e2e test when the default flipped. Override
 * or add to this list via `sideResponses` for a test that specifically wants one of these calls to
 * answer something else (e.g. a genuine injection flag).
 *
 * `callChat`/`callChatSync` (the no-tools reply path, and post-approval synthesis) stream
 * `streamChunks` (default: `['']`).
 */
export interface ScriptedLLMClientScript {
  /** Ordered structured responses for the tool loop / one-loop proposer. A bare string is shorthand for a final answer with no tool calls. */
  responses?: Array<string | LLMStructuredResponse>
  /** Chunks streamed from `callChat`/`callChatSync`. Defaults to `['']`. */
  streamChunks?: string[]
  /**
   * Per-user-message override of the auto-answered `classifyTurnIntent` JSON fields (e.g.
   * `{ isTrivial: true }`, `{ riskLevel: 'HIGH' }`, `{ decomposedTasks: [...] }`). Return
   * `undefined` to keep the derived default for that message.
   */
  classify?: (userMessage: string) => Record<string, unknown> | undefined
  /**
   * Overrides/extends SIDE_CALL_MARKERS' default answers for a system-prompt substring — checked
   * before the built-in defaults, so a test can make the change reviewer/failure matcher/injection
   * classifier answer something other than "nothing to see here" without it consuming a
   * `responses` slot either way. `[marker, rawJsonContent]` pairs, same shape as the built-ins.
   */
  sideResponses?: Array<[string, string]>
}

/**
 * Known auxiliary semantic-escalation system prompts and their safe, inert default answer — see
 * ScriptedLLMClientScript's doc comment. Kept in sync by hand with each check's own system prompt
 * (review-checker.ts, failure-mode-matcher.ts, runtime's parts/untrusted.ts, grounding-check.ts, task-completion-check.ts, constraint-check.ts, semantic-compaction.ts, source-reliability.ts, semantic-hypotheses.ts, episodic-digest.ts, memory-consolidation.ts, memory-reviewer.ts, writer/writer-chat-capture.ts, email/triage.ts, email/mail-tools.ts, email/voice.ts) since there's no shared constant
 * to import without a circular dependency back into this package's own public surface.
 */
export const SIDE_CALL_MARKERS: Array<[string, string]> = [
  [FORGOTTEN_SCREEN_MARKER, '{"mentions":[]}'],
  ['You check whether a proposed action genuinely conflicts', '{"conflict":false}'],
  ['You match a set of observed symptoms against a curated library', 'null'],
  ['You are a security classifier analyzing untrusted external content', '{"flagged":false}'],
  ['You check whether an assistant\'s reply is faithful to the raw results', '{"verdict":"grounded"}'],
  ['You judge whether an assistant actually accomplished a task', '{"done":true}'],
  ['You decide whether a user\'s request to an assistant with file and shell tools fully determines the', '{"ambiguous":false,"question":""}'],
  ['You read a message about a project plan for what belongs in its record', '{"entries":[]}'],
  ['You read the newest message a person sent to their project planning assistant', '{"intent":"answer","links":[]}'],
  ['You turn a message about a project plan into operations on that plan', '{"operations":[],"reply":""}'],
  ['You review a project plan', '{"findings":[]}'],
  ['You draft the tasks of a project plan', '{"questions":[],"operations":[],"reply":""}'],
  ['You condense the earlier part of a conversation', '{"summary":""}'],
  ['You judge whether an assistant\'s reply violates constraints', '{"violations":[]}'],
  ['You weigh the reliability of the sources an assistant read', '{"assessments":[],"weighed":true}'],
  ['You propose competing explanations for an underdetermined request', '{"hypotheses":[]}'],
  ['You decide which explanations a set of new observations rules out', '{"contradicted":[]}'],
  ['You write a session handoff digest', '{"digest":null}'],
  ['You consolidate a small store of remembered facts about a user', '{"proposals":[]}'],
  ['You review what a user said across several turns', '{"ops":[]}'],
  ['You check proposed memory entries against what a user actually said', '{"verdicts":[]}'],
  ['You triage email threads for their owner', '{"triage":[]}'],
  ['You summarise email for their owner', 'No summary available.'],
  ['You describe how an email writer writes', '{"voices":{}}'],
  ['You write an email reply for its owner', '{"body":""}'],
  ['A writer is working with an assistant on one or more articles', '{"articleId":null,"ops":[]}'],
  ['You diagnose why an assistant run went wrong', '{"terminalCause":"none","criticality":"unknown","mechanism":"other","other":"","addressableByHarness":false,"incorrectStepIds":[],"reasoning":""}'],
  ['You propose changes to an assistant harness', '{"bundles":[]}'],
  ['You critique one proposed harness change', '{"verdict":"reject","reasons":["inert"]}'],
]

/**
 * A test double for the classifier model's risk answer, NOT a production check (the lexical risk classifier was removed 2026-12-09):
 * a state-changing verb reads HIGH (approval required), a reminder or a booking MEDIUM (approval only when a reminder lists several), anything else LOW.
 */
export function scriptedRisk(message: string): { riskLevel: 'LOW' | 'MEDIUM' | 'HIGH'; requiresApproval: boolean; reason: string } {
  const text = message.toLowerCase().replace(/[^a-z ]/g, ' ')
  const words = new Set(text.split(' ').filter(Boolean))
  const has = (...w: string[]): boolean => w.some((x) => words.has(x))
  if (has('send', 'email')) return { riskLevel: 'HIGH', requiresApproval: true, reason: "Request sends a message on the user's behalf." }
  if (has('delete', 'remove', 'wipe', 'pay', 'purchase', 'buy', 'publish', 'cancel')) return { riskLevel: 'HIGH', requiresApproval: true, reason: 'scripted: state-changing request' }
  if (text.includes('remind')) return { riskLevel: 'MEDIUM', requiresApproval: message.includes(',') && words.has('and'), reason: 'scripted: reminder request' }
  if (text.trim().startsWith('please schedule') || text.trim().startsWith('please book') || text.includes('book the ') || text.includes('book a ')) {
    return { riskLevel: 'MEDIUM', requiresApproval: false, reason: 'Request books or schedules something.' }
  }
  return { riskLevel: 'LOW', requiresApproval: false, reason: 'scripted: no risk judgment' }
}

/** The phrase that opens `turn-intent-classifier.ts`'s system prompt — stable, and how every scripted client tells that mandatory call apart from a real tool-loop call. */
const TURN_INTENT_MARKER = ' independent judgments'

function isTurnIntentRequest(messages: ChatMessage[]): boolean {
  return messages.some((m) => m.role === 'system' && m.content.includes(TURN_INTENT_MARKER))
}

/**
 * The deterministic stand-in for what a real model would return for `classifyTurnIntent` —
 * everything is inert (risk LOW, no keyword judgment) (not trivial, not a reminder, no decomposition, no plan template) unless `override`
 * says otherwise. `isTrivial` defaults to `false` so a scripted turn actually exercises the
 * harness loop (the interesting case for one-loop parity tests); pass `{ isTrivial: true }` via
 * `classify` for the triviality fast path.
 */
function deriveTurnIntentJSON(messages: ChatMessage[], override?: Record<string, unknown>): string {
  const userContent = messages.find((m) => m.role === 'user')?.content ?? ''
  const risk = scriptedRisk(userContent)
  const isReminderRequest = risk.reason.includes('reminder')
  const base = {
    riskLevel: risk.riskLevel,
    riskReason: risk.reason,
    isTrivial: false,
    decomposedTasks: [],
    isReminderRequest,
    isBulkReminderRequest: isReminderRequest && risk.requiresApproval,
    isAbandonRequest: false,
    isPlanQuestion: false,
    isUnderdetermined: false,
    matchedPlanTemplate: null,
    needsMultiStepPlan: false,
    statesDurableFacts: [],
  }
  return JSON.stringify({ ...base, ...override })
}

/**
 * Builds a scripted {@link ILLMClient}. See {@link ScriptedLLMClientScript}. The returned value
 * is a plain `ILLMClient` — pass it straight to `PersonalAssistant.create({ llmClient })`. The client itself is the shared
 * scripted_client part; the classifier answer, the side-call markers and the error name are this app's.
 */
export function createScriptedLLMClient(script: ScriptedLLMClientScript = {}): ILLMClient {
  return createScriptedClient(script, {
    sideCalls: SIDE_CALL_MARKERS,
    name: 'createScriptedLLMClient',
    intercept: (messages) => {
      if (!isTurnIntentRequest(messages)) return undefined
      const userContent = messages.find((m) => m.role === 'user')?.content ?? ''
      return deriveTurnIntentJSON(messages, script.classify?.(userContent))
    },
  })
}
