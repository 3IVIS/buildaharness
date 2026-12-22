// Where a step's data comes from and goes to. A step in a flow reads some of its inputs from the flow's state (`input_map`: input name to
// `$.state.<key>`) and writes its outputs to it (`output_map`: output name to key). The checker needs every input a step takes from the
// flow to be wired. A step added from the palette starts with neither, so this module wires it the way the reference designs are wired
// (outputs to state keys of the same name; each input to the best earlier output that fits) and lets a person change an input afterwards.
// Pure: no React.
import type { CataloguePart } from '@buildaharness/flow-spec/design'
import type { Json } from './design-state'
import type { FlowTree, TreeItem } from './flow-tree'

type Obj = { [key: string]: Json }
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export interface IoPort { name: string; type: Json | undefined; required: boolean }

/** The inputs a person wires (what the design does not itself supply) and the outputs of one operation of a part. */
export function stepIo(part: CataloguePart, operation: string): { inputs: IoPort[]; outputs: IoPort[] } {
  const op = part.operations.find((o) => o.export === operation)
  const supplied = (part.codegen ?? []).find((c) => c.use === 'step' && c.operation === operation)?.supplied ?? []
  const inSchema = isObj(op?.input) ? (op!.input as Obj) : {}
  const inProps = isObj(inSchema.properties) ? inSchema.properties : {}
  const required = Array.isArray(inSchema.required) ? inSchema.required.map(String) : []
  const outSchema = isObj(op?.output) ? (op!.output as Obj) : {}
  const outProps = isObj(outSchema.properties) ? outSchema.properties : {}
  const typeOf = (p: Json | undefined): Json | undefined => (isObj(p) ? (p.type as Json | undefined) : undefined)
  return {
    inputs: Object.keys(inProps).filter((k) => !supplied.includes(k)).map((k) => ({ name: k, type: typeOf(inProps[k]), required: required.includes(k) })),
    outputs: Object.keys(outProps).map((k) => ({ name: k, type: typeOf(outProps[k]), required: false })),
  }
}

/** True when a value of type `a` can go where `b` is wanted (an unknown type agrees with anything; an integer is a number). */
export function typesAgree(a: unknown, b: unknown): boolean {
  const names = (t: unknown): string[] | undefined => {
    const list = Array.isArray(t) ? t : typeof t === 'string' ? [t] : undefined
    return list?.map((x) => (x === 'integer' ? 'number' : String(x)))
  }
  const left = names(a)
  const right = names(b)
  return !left || !right || left.some((x) => right.includes(x))
}

export const stateRef = (key: string): string => `$.state.${key}`
const STATE_REF = /^\$\.state\.([A-Za-z_][A-Za-z0-9_]*)$/
/** The state key an input is wired to, or undefined. */
export const wiredKey = (ref: Json | undefined): string | undefined => (typeof ref === 'string' ? STATE_REF.exec(ref)?.[1] : undefined)

export interface Producer { key: string; type: Json | undefined; by: string | null }

/**
 * The state keys a step can read, nearest producer first: the outputs of the steps before it (the latest step first, an output in the
 * order the part lists them), then the keys that no step produces (the action's own inputs). `before` are the nodes before it, in order.
 */
export function availableKeys(flow: Obj, before: Obj[]): Producer[] {
  const props = isObj(flow.state_schema) && isObj(flow.state_schema.properties) ? flow.state_schema.properties : {}
  const typeOf = (k: string): Json | undefined => (isObj(props[k]) ? ((props[k] as Obj).type as Json | undefined) : undefined)
  const out: Producer[] = []
  const produced = new Set<string>()
  for (const n of [...before].reverse()) {
    if (!isObj(n.output_map)) continue
    for (const key of Object.values(n.output_map)) {
      if (typeof key !== 'string' || out.some((p) => p.key === key)) continue
      out.push({ key, type: typeOf(key), by: String(n.id) })
    }
  }
  for (const p of out) produced.add(p.key)
  // the state keys that no step of the flow writes (before or after this one) are the action's inputs
  const written = new Set<string>()
  const everyNode = Array.isArray(flow.nodes) ? (flow.nodes as Json[]).filter(isObj) : before
  for (const n of everyNode) if (isObj(n.output_map)) for (const k of Object.values(n.output_map)) if (typeof k === 'string') written.add(k)
  for (const k of Object.keys(props)) if (!produced.has(k) && !written.has(k)) out.push({ key: k, type: typeOf(k), by: null })
  return out
}

const uniqueKey = (name: string, taken: Set<string>): string => {
  if (!taken.has(name)) return name
  let n = 2
  while (taken.has(`${name}_${n}`)) n++
  return `${name}_${n}`
}

/**
 * Wires a step that was just added at the end of a flow: its outputs go to state keys (added to the flow's state, the key named after
 * the output), and each input the checker needs goes to the best earlier output that fits (nearest producer first). An optional input is
 * wired only when a key of the same name exists. `before`: the nodes before it, in order.
 */
export function wireNewStep(flow: Obj, node: Obj, part: CataloguePart, operation: string, before: Obj[]): void {
  const io = stepIo(part, operation)
  if (!isObj(flow.state_schema)) flow.state_schema = { type: 'object', properties: {} }
  const schema = flow.state_schema as Obj
  if (!isObj(schema.properties)) schema.properties = {}
  const props = schema.properties as Obj
  const available = availableKeys(flow, before)

  const inputMap: Obj = isObj(node.input_map) ? node.input_map : {}
  for (const input of io.inputs) {
    const same = available.find((a) => a.key === input.name && typesAgree(a.type, input.type))
    const pick = same ?? (input.required ? available.find((a) => typesAgree(a.type, input.type) && a.type !== undefined) : undefined)
    if (pick) inputMap[input.name] = stateRef(pick.key)
  }
  if (Object.keys(inputMap).length > 0) node.input_map = inputMap

  const taken = new Set(Object.keys(props))
  const outputMap: Obj = {}
  for (const out of io.outputs) {
    const key = uniqueKey(out.name, taken)
    taken.add(key)
    props[key] = out.type === undefined ? {} : { type: out.type }
    outputMap[out.name] = key
  }
  if (Object.keys(outputMap).length > 0) node.output_map = outputMap
}

/** The nodes that run before a node, in order (the flow's input first): what it can read from. Undefined when the node is not in the tree. */
export function nodesBefore(tree: FlowTree, nodeId: string): Obj[] | undefined {
  const all: Obj[] = [tree.input]
  const add = (items: TreeItem[]): void => items.forEach((i) => { all.push(i.node); if (i.kind === 'condition') { add(i.yes); add(i.no) } })
  add(tree.main)
  const at = all.findIndex((n) => n.id === nodeId)
  return at < 0 ? undefined : all.slice(0, at)
}
