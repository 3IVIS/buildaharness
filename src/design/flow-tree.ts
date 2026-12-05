/**
 * A flow as an ordered tree, for the design surface. Pure functions: no React, no DOM, no node:*.
 *
 * Share or keep (2026-12-02): KEPT in the canvas app (src/design), with design-state.ts. It reads the one shape the design
 * validator accepts for branching (`spec/design-validate.ts`): a straight line of steps, where a `condition` node has one
 * branch (the "true" side) and a `default_target` (the "false" side), and both sides run on to one later node where they
 * meet. A flow the tree cannot show (a branch that ends in its own output, a loop, an unknown node type, a node nothing
 * reaches) parses to null and the surface leaves it alone.
 *
 * The tree is the only thing the surface edits. `writeFlowTree` writes nodes and edges back from it, so the edges are always
 * consistent: each step has one edge, a condition has none and names its two targets.
 */
import type { Json } from './design-state'

type Obj = { [key: string]: Json }
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

/** A step (any node that is not the input, the output or a condition), or a condition with its two sides. */
export type TreeItem = { kind: 'step'; node: Obj } | { kind: 'condition'; node: Obj; yes: TreeItem[]; no: TreeItem[] }
export type Side = 'yes' | 'no'
/** Where a new or moved item goes: the end of the main line (omitted), or the end of one side of a condition. */
export type Place = { condition: string; side: Side }

export interface FlowTree {
  input: Obj
  output: Obj
  main: TreeItem[]
}

/** Node types that can sit in the tree as a step; the validator supports these and `condition`. */
const STEP_TYPES = ['registered_node', 'transform']

/** Parse a flow object. Null when the flow is not one the tree can hold. */
export function parseFlowTree(flow: Json | undefined): FlowTree | null {
  if (!isObj(flow) || !Array.isArray(flow.nodes) || !Array.isArray(flow.edges)) return null
  const nodes = flow.nodes
  if (!nodes.every((n): n is Obj => isObj(n) && typeof n.id === 'string' && typeof n.type === 'string')) return null
  const byId = new Map<string, Obj>()
  for (const n of nodes) {
    if (byId.has(String(n.id))) return null
    byId.set(String(n.id), n as Obj)
  }
  const inputs = nodes.filter((n) => isObj(n) && n.type === 'input') as Obj[]
  const outputs = nodes.filter((n) => isObj(n) && n.type === 'output') as Obj[]
  if (inputs.length !== 1 || outputs.length !== 1) return null
  if (!nodes.every((n) => isObj(n) && (['input', 'output', 'condition'].includes(String(n.type)) || STEP_TYPES.includes(String(n.type))))) return null

  const edgeTo = new Map<string, string[]>()
  for (const e of flow.edges) {
    if (!isObj(e) || e.type !== 'direct' || typeof e.from !== 'string' || typeof e.to !== 'string') return null
    edgeTo.set(e.from, [...(edgeTo.get(e.from) ?? []), e.to])
  }
  const targets = new Map<string, string[]>()
  for (const n of nodes as Obj[]) {
    const id = String(n.id)
    const out = edgeTo.get(id) ?? []
    if (n.type === 'output') {
      if (out.length) return null
      targets.set(id, [])
    } else if (n.type === 'condition') {
      const branch = Array.isArray(n.branches) && n.branches.length === 1 ? n.branches[0] : undefined
      if (out.length || !isObj(branch) || typeof branch.target !== 'string' || typeof n.default_target !== 'string') return null
      targets.set(id, [branch.target, n.default_target])
    } else {
      if (out.length !== 1) return null
      targets.set(id, out)
    }
    for (const t of targets.get(id) ?? []) if (!byId.has(t)) return null
  }

  const reach = (from: string): Set<string> => {
    const seen = new Set<string>()
    const stack = [from]
    while (stack.length) {
      const id = stack.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      stack.push(...(targets.get(id) ?? []))
    }
    return seen
  }
  const outputId = String(outputs[0]!.id)
  const inputId = String(inputs[0]!.id)
  // The first node both sides arrive at: it reaches every other node they share.
  const joinOf = (a: string, b: string): string | null => {
    const ra = reach(a)
    const rb = reach(b)
    const common = [...ra].filter((x) => rb.has(x))
    return common.find((c) => { const rc = reach(c); return common.every((o) => rc.has(o)) }) ?? null
  }

  const placed = new Set<string>([inputId, outputId])
  let ok = true
  const walk = (start: string, stop: string): TreeItem[] => {
    const items: TreeItem[] = []
    let cur = start
    while (ok && cur !== stop) {
      const node = byId.get(cur)
      if (!node || node.type === 'input' || node.type === 'output' || placed.has(cur)) { ok = false; break }
      placed.add(cur)
      const [first, second] = targets.get(cur) as [string, string]
      if (node.type === 'condition') {
        const join = joinOf(first, second)
        if (join === null || !ok) { ok = false; break }
        items.push({ kind: 'condition', node, yes: walk(first, join), no: walk(second, join) })
        cur = join
      } else {
        items.push({ kind: 'step', node })
        cur = first
      }
    }
    return items
  }
  const main = walk(targets.get(inputId)![0]!, outputId)
  if (!ok || placed.size !== nodes.length) return null
  return { input: inputs[0]!, output: outputs[0]!, main }
}

/** Every node in tree order: input, steps depth first (yes side then no side), output. */
export function treeNodes(tree: FlowTree): Obj[] {
  const out: Obj[] = [tree.input]
  const add = (items: TreeItem[]) => {
    for (const item of items) {
      out.push(item.node)
      if (item.kind === 'condition') { add(item.yes); add(item.no) }
    }
  }
  add(tree.main)
  out.push(tree.output)
  return out
}

/** Write the tree's nodes and edges into the flow object (mutates `flow`; the caller owns a copy). */
export function writeFlowTree(flow: Obj, tree: FlowTree): void {
  const edges: Obj[] = []
  const id = (n: Obj) => String(n.id)
  const head = (items: TreeItem[], after: string): string => (items[0] ? id(items[0].node) : after)
  const emit = (items: TreeItem[], after: string): void => {
    items.forEach((item, i) => {
      const next = items[i + 1] ? id(items[i + 1]!.node) : after
      if (item.kind === 'step') edges.push({ type: 'direct', from: id(item.node), to: next })
      else {
        const branches = item.node.branches as Obj[]
        branches[0] = { ...branches[0]!, target: head(item.yes, next) }
        item.node.default_target = head(item.no, next)
        emit(item.yes, next)
        emit(item.no, next)
      }
    })
  }
  edges.push({ type: 'direct', from: id(tree.input), to: head(tree.main, id(tree.output)) })
  emit(tree.main, id(tree.output))
  flow.nodes = treeNodes(tree)
  flow.edges = edges
}

/** Where an item is: the list that holds it and its index. */
export function locate(tree: FlowTree, nodeId: string): { list: TreeItem[]; index: number } | null {
  const search = (list: TreeItem[]): { list: TreeItem[]; index: number } | null => {
    for (let i = 0; i < list.length; i++) {
      const item = list[i]!
      if (String(item.node.id) === nodeId) return { list, index: i }
      if (item.kind === 'condition') {
        const found = search(item.yes) ?? search(item.no)
        if (found) return found
      }
    }
    return null
  }
  return search(tree.main)
}

/** The list at a place: the main line, or one side of a condition. Null when the condition is not in the tree. */
export function listAt(tree: FlowTree, place?: Place): TreeItem[] | null {
  if (!place) return tree.main
  const at = locate(tree, place.condition)
  const item = at?.list[at.index]
  return item && item.kind === 'condition' ? item[place.side] : null
}

/** True when `nodeId` is the item or lies inside it. */
export function contains(item: TreeItem, nodeId: string): boolean {
  if (String(item.node.id) === nodeId) return true
  return item.kind === 'condition' && [...item.yes, ...item.no].some((x) => contains(x, nodeId))
}

// ---------------------------------------------------------------------------
// Conditions
// ---------------------------------------------------------------------------

export type ConditionValue = string | number | boolean
export interface ParsedCondition { key: string; op: '==' | '!='; value: ConditionValue }

const CONDITION = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]*)\s*(==|!=)\s*(true|false|-?\d+(?:\.\d+)?|'[^']*'|"[^"]*")$/

/** Read a condition expression the validator accepts. Null for anything else. */
export function parseCondition(expr: unknown): ParsedCondition | null {
  const m = typeof expr === 'string' ? CONDITION.exec(expr) : null
  if (!m) return null
  const raw = m[3]!
  const value: ConditionValue = raw === 'true' ? true : raw === 'false' ? false : /^-?\d/.test(raw) ? Number(raw) : raw.slice(1, -1)
  return { key: m[1]!, op: m[2] as '==' | '!=', value }
}

/** The expression text for a condition, or null when the value cannot be written (a string with both kinds of quote). */
export function conditionExpr(c: ParsedCondition): string | null {
  const literal =
    typeof c.value === 'string'
      ? !c.value.includes("'") ? `'${c.value}'` : !c.value.includes('"') ? `"${c.value}"` : null
      : typeof c.value === 'number' ? (Number.isFinite(c.value) ? String(c.value) : null) : String(c.value)
  return literal === null ? null : `$.state.${c.key} ${c.op} ${literal}`
}

/** A first condition for a state key of this type: a flag is true, a text is not empty, a number is not zero. */
export function defaultCondition(key: string, type: unknown): ParsedCondition {
  if (type === 'boolean') return { key, op: '==', value: true }
  if (type === 'number' || type === 'integer') return { key, op: '!=', value: 0 }
  return { key, op: '!=', value: '' }
}
