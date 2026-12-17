// Scenarios for a design, proposed by a model and recorded from the app. A model is good at imagining situations (an empty folder, a
// document it finds nothing in, a declined move) and cannot know what the app will exactly do, so it is asked for the scenario only:
// the files, the scripted model's answers and the steps, with `expect` left empty. The app is then run on each scenario and what it
// did is recorded as the expectation (`recordExpectations`), written out in plain words (`describeObserved`) for the person to read
// and accept. A recorded case says what the app does now, not what it should do: it catches a later change, and only the person can
// say whether today's behaviour is the right one.
// Pure (no node:* or DOM). The reply is data: parsed and checked, never run here.
import { parseModelJson, type ChatMessage, type ILLMClient } from '@buildaharness/runtime'
import { parseCase } from '@buildaharness/runtime/testkit'
import type { Observed } from '@buildaharness/runtime/testkit'

export interface CaseText {
  name: string
  text: string
}

export interface CaseProposalOptions {
  /** The design file, as a parsed object. */
  design: unknown
  client: ILLMClient
  /** How many scenarios to ask for. Default 3. */
  count?: number
  /** What to probe, in the person's words (optional). */
  focus?: string
  /** Existing cases of this or a similar app, to show the format. They are shown whole. */
  examples: readonly CaseText[]
  /** Case names already taken: new names continue the numbering after them. */
  existing?: readonly string[]
  /** Whether the app can take the new cases (the generator's own check; the examples are not passed, they may belong to another app). Returns the problems, empty when fine. */
  check?: (cases: readonly CaseText[]) => string[] | Promise<string[]>
  /** How many times the problems are sent back for a correction. Default 2. */
  maxRepairs?: number
  model?: string
}

export type CaseProposalResult = { ok: true; cases: CaseText[]; attempts: number } | { ok: false; attempts: number; issues: string[]; reply: string }

const SYSTEM = [
  'You write test scenarios ("cases") for a small app, as JSON. Each case is an object:',
  '{"case_version":"0.1","name":"...","files":{"path":"text"},"model":[{"when":{"system":"<text the app\'s prompt to the model contains>"},"reply":{"json":<what the scripted model answers>}}],"steps":[{"run":"<an action of the design>"} | {"write":{"path":"text"}} | {"remove":["path"]} | {"decide":"<answer to a waiting question>"}],"expect":{}}',
  'Leave "expect" as {}: what the app does is recorded afterwards, not guessed. Use only actions the design has, and answer the scripted model in the shape the existing cases show.',
  'Reply with a JSON array of cases only: no prose, no code fences.',
].join('\n')

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'case'

/** The number after the highest `NN-` prefix among the names, so new cases sort after the old ones. */
function nextNumber(names: readonly string[]): number {
  return names.reduce((n, name) => Math.max(n, Number(/^(\d+)-/.exec(name)?.[1] ?? 0)), 0) + 1
}

function toCases(raw: unknown, taken: readonly string[]): { ok: true; cases: CaseText[] } | { ok: false; issues: string[] } {
  if (!Array.isArray(raw)) return { ok: false, issues: ['(reply): must be a JSON array of cases'] }
  if (raw.length === 0) return { ok: false, issues: ['(reply): the array has no cases'] }
  const out: CaseText[] = []
  const issues: string[] = []
  let n = nextNumber(taken)
  raw.forEach((item, i) => {
    try {
      const parsed = parseCase(item)
      const withoutExpect = { ...(item as Record<string, unknown>), expect: {} }
      out.push({ name: `${String(n++).padStart(2, '0')}-${slug(parsed.name)}.json`, text: `${JSON.stringify(withoutExpect, null, 2)}\n` })
    } catch (e) {
      issues.push(`case ${i + 1}: ${e instanceof Error ? e.message : String(e)}`)
    }
  })
  return issues.length ? { ok: false, issues } : { ok: true, cases: out }
}

export async function proposeCases(options: CaseProposalOptions): Promise<CaseProposalResult> {
  const max = options.maxRepairs ?? 2
  const count = options.count ?? 3
  const taken = [...(options.existing ?? []), ...options.examples.map((e) => e.name)]
  const user = [
    `The design:\n${JSON.stringify(options.design)}`,
    `Existing cases, to show the format (their "expect" is filled in; yours is {}):\n${options.examples.map((e) => e.text.trim()).join('\n')}`,
    `Write ${count} new scenarios that probe edge cases of this design (for example an empty folder, a document the model finds nothing in, a declined decision).${options.focus ? ` Focus on: ${options.focus}` : ''}`,
  ].join('\n\n')
  const messages: ChatMessage[] = [{ role: 'system', content: SYSTEM }, { role: 'user', content: user }]
  let attempts = 0
  let issues: string[] = []
  let reply = ''
  for (;;) {
    attempts++
    reply = await options.client.callChatSync(messages, { ...(options.model ? { model: options.model } : {}), temperature: 0 })
    let raw: unknown
    try {
      raw = parseModelJson(reply)
    } catch (e) {
      issues = [`(reply): was not JSON: ${e instanceof Error ? e.message : String(e)}`]
    }
    if (raw !== undefined) {
      const made = toCases(raw, taken)
      if (made.ok) {
        const problems = (await options.check?.(made.cases)) ?? []
        if (problems.length === 0) return { ok: true, cases: made.cases, attempts }
        issues = problems
      } else issues = made.issues
    }
    if (attempts > max) return { ok: false, attempts, issues, reply }
    messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `The cases did not pass the check. Fix exactly these problems and return the whole corrected JSON array only:\n${issues.join('\n')}` })
  }
}

/** The case with its `expect` filled from what the app did: the outcome of every step, the records and the files afterwards. */
export function recordExpectations(caseText: string, observed: Observed): string {
  const data = JSON.parse(caseText) as Record<string, unknown>
  const expect: Record<string, unknown> = { outcomes: observed.outcomes, files: observed.files }
  if (Object.keys(observed.records).length > 0) expect.records = observed.records
  return `${JSON.stringify({ ...data, expect }, null, 2)}\n`
}

/** What happened in a run, in plain lines for the person to read before accepting the case. */
export function describeObserved(observed: Observed): string[] {
  const lines: string[] = []
  observed.outcomes.forEach((step, i) => {
    const entries = Object.entries(step)
    lines.push(entries.length === 0 ? `Step ${i + 1}: nothing to do.` : `Step ${i + 1}: ${entries.map(([id, what]) => `${id} ${what}`).join('; ')}.`)
  })
  const files = Object.keys(observed.files)
  lines.push(files.length === 0 ? 'Afterwards the folder is empty.' : `Afterwards the folder holds ${files.join(', ')}.`)
  lines.push(observed.calls.length === 0 ? 'The model was not called.' : `The model was called ${observed.calls.length} time${observed.calls.length === 1 ? '' : 's'}.`)
  return lines
}
