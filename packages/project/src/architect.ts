// The architect: from a request in plain words to a design file, by a model, checked by the design validator, repaired from the
// validator's own messages. Pure (no node:* or DOM): the caller supplies the model client, so a page, `bah` and a test all use it.
//
// The model's reply is data. It is parsed as JSON and checked as a design; it is never run, and nothing here writes a file. The result
// is a proposal: show `designDiff` to the person and let them accept it. Whether the proposal is good (it passes the validator, which
// is the structure and the parts used) is separate from whether it is what they meant, which only they can say.
import { formatIssues, validateDesign, type AppDesign, type DesignIssue, type PartCatalogue } from '@buildaharness/flow-spec/design'
import { parseModelJson, type ChatMessage, type ILLMClient } from '@buildaharness/runtime'

export interface ArchitectOptions {
  /** What the person wants, in their words. */
  request: string
  client: ILLMClient
  catalogue: PartCatalogue
  /** A design to start from; the model is asked to change it, and the result is shown as a difference from it. */
  current?: unknown
  /** A complete small design of the same format, shown to the model as the shape to follow. */
  example?: unknown
  /** How many times the validator's messages are sent back for a correction. Default 2. */
  maxRepairs?: number
  model?: string
}

export type ArchitectResult =
  | { ok: true; design: AppDesign; attempts: number; changes: DesignChange[]; /** What the person asked for that the parts cannot do, in the model's words. */ leftOut: string[] }
  | { ok: false; attempts: number; issues: DesignIssue[]; reply: string }

export interface DesignChange {
  path: string
  kind: 'added' | 'removed' | 'changed'
  before?: unknown
  after?: unknown
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** What differs between two designs, as paths. An unchanged design gives an empty list. */
export function designDiff(before: unknown, after: unknown, path = ''): DesignChange[] {
  if (same(before, after)) return []
  const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null
  if (Array.isArray(before) && Array.isArray(after)) {
    const out: DesignChange[] = []
    for (let i = 0; i < Math.max(before.length, after.length); i++) {
      if (i >= before.length) out.push({ path: `${path}[${i}]`, kind: 'added', after: after[i] })
      else if (i >= after.length) out.push({ path: `${path}[${i}]`, kind: 'removed', before: before[i] })
      else out.push(...designDiff(before[i], after[i], `${path}[${i}]`))
    }
    return out
  }
  if (isObj(before) && isObj(after) && !Array.isArray(before) && !Array.isArray(after)) {
    const out: DesignChange[] = []
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      const at = path ? `${path}.${key}` : key
      if (!(key in before)) out.push({ path: at, kind: 'added', after: after[key] })
      else if (!(key in after)) out.push({ path: at, kind: 'removed', before: before[key] })
      else out.push(...designDiff(before[key], after[key], at))
    }
    return out
  }
  return [{ path: path || '(design)', kind: 'changed', before, after }]
}

/** The parts a design may use, one line each, from the catalogue. Only parts a generator has code for are offered. */
export function partsForPrompt(catalogue: PartCatalogue): string {
  return catalogue.parts
    .filter((p) => (p.codegen?.length ?? 0) > 0)
    .map((p) => `- ${p.id} (${p.role}${p.modelCalls !== '0' ? `, calls a model ${p.modelCalls}` : ''}${p.approval !== 'none' ? `, approval: ${p.approval}` : ''}): ${(p as { description?: string }).description ?? ''}`.trimEnd())
    .join('\n')
}

const SYSTEM = (parts: string): string =>
  [
    'You design small apps as one JSON "app design" file, built only from the parts listed below.',
    'Reply with JSON only, no prose and no code fences: either the design file itself, or {"design": <the design file>, "leftOut": ["..."]}.',
    'When the request asks for something the parts cannot do, leave it out of the design (never invent a part) and say so in "leftOut", one short plain sentence each.',
    'Use only parts from the list. Anything that changes a file must stop for the person\'s approval. Never put a secret or a key in the design.',
    'If you are given a current design, change only what the request asks and return the whole design.',
    '',
    'Parts you may use:',
    parts,
  ].join('\n')

/** The model may answer with the design alone or with `{design, leftOut}`; a design has no `design` key of its own. */
function unwrap(raw: unknown): { design: unknown; leftOut: string[] } {
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && 'design' in raw) {
    const o = raw as { design: unknown; leftOut?: unknown }
    const leftOut = Array.isArray(o.leftOut) ? o.leftOut.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : []
    return { design: o.design, leftOut }
  }
  return { design: raw, leftOut: [] }
}

export async function proposeDesign(options: ArchitectOptions): Promise<ArchitectResult> {
  const max = options.maxRepairs ?? 2
  const messages: ChatMessage[] = [{ role: 'system', content: SYSTEM(partsForPrompt(options.catalogue)) }]
  const parts: string[] = []
  if (options.example !== undefined) parts.push(`An example of the format:\n${JSON.stringify(options.example)}`)
  if (options.current !== undefined) parts.push(`The current design:\n${JSON.stringify(options.current)}`)
  parts.push(`The request:\n${options.request}`)
  messages.push({ role: 'user', content: parts.join('\n\n') })

  let attempts = 0
  let issues: DesignIssue[] = []
  let reply = ''
  for (;;) {
    attempts++
    reply = await options.client.callChatSync(messages, { ...(options.model ? { model: options.model } : {}), temperature: 0 })
    let raw: unknown
    try {
      raw = parseModelJson(reply)
    } catch (e) {
      issues = [{ path: '(reply)', message: `was not JSON: ${e instanceof Error ? e.message : String(e)}` }]
    }
    if (raw !== undefined) {
      const { design: candidate, leftOut } = unwrap(raw)
      const checked = validateDesign(candidate, options.catalogue)
      if (checked.ok) return { ok: true, design: checked.design, attempts, changes: designDiff(options.current ?? {}, checked.design), leftOut }
      issues = checked.issues
    }
    if (attempts > max) return { ok: false, attempts, issues, reply }
    messages.push({ role: 'assistant', content: reply }, { role: 'user', content: `The design did not pass the check. Fix exactly these problems and return the whole corrected design as JSON only:\n${formatIssues(issues)}` })
  }
}
