// A problem the design checker found, said so a person can act on it: where it is (the action and the step, by the names the canvas shows),
// what is wrong, and what to do. The checker's own path and message stay available as the detail. Reads the path's structure, not its prose.
import type { DesignIssue } from '@buildaharness/flow-spec/design'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export interface PlainProblem {
  /** The action and step it is in, when the path names one. */
  action?: string
  nodeId?: string
  /** "In “list”, the step “Judge”", or empty. */
  where: string
  /** What is wrong, in a line. */
  headline: string
  /** What to do about it. */
  next?: string
  issue: DesignIssue
}

const STEP_PATH = /^actions\.([^.\[\]]+)\.flow\.nodes\[(\d+)\](?:\.(.+))?$/

export function explainProblems(issues: readonly DesignIssue[], draft: unknown, titleOf: (action: string, node: string) => string): PlainProblem[] {
  const actions = isObj(draft) && isObj(draft.actions) ? draft.actions : {}
  return issues.map((issue): PlainProblem => {
    const m = STEP_PATH.exec(issue.path)
    if (!m) return { where: '', headline: issue.message, issue }
    const [, action, index, rest = ''] = m as unknown as [string, string, string, string | undefined]
    const flow = isObj(actions[action]) ? (actions[action] as Obj).flow : undefined
    const nodes = isObj(flow) && Array.isArray(flow.nodes) ? flow.nodes : []
    const node = nodes[Number(index)]
    const nodeId = isObj(node) && typeof node.id === 'string' ? node.id : undefined
    const where = nodeId ? `In “${action}”, the step “${titleOf(action, nodeId)}”` : `In “${action}”`
    const base = { action, ...(nodeId ? { nodeId } : {}), where, issue }
    const setting = /^config\.(.+)$/.exec(rest)
    if (setting) return { ...base, headline: `It needs a setting: ${setting[1]}.`, next: nodeId ? 'Open the step and choose it.' : 'Choose it in Settings.' }
    if (rest === 'input_map') return { ...base, headline: 'Something this step needs is not connected to anything.', next: nodeId ? 'Open the step and choose where each input comes from.' : 'Put a step that provides it before this one.' }
    return { ...base, headline: issue.message }
  })
}

/** For each step with a problem, a short line for its box on the canvas, so the box says it needs attention. */
export function problemMarks(problems: readonly PlainProblem[]): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const p of problems) {
    if (!p.action || !p.nodeId) continue
    const key = `${p.action}::${p.nodeId}`
    out.set(key, [...(out.get(key) ?? []), p.headline.replace(/\.$/, '')])
  }
  return out
}
