// An action's flow, rewritten into node types the compilers already handle (design 4.2): `parts.documents` becomes one code node,
// `parts.judge_batch` becomes select (code), map_nodes over the batches (judge: model, generated; record: code) and report (code),
// and an action with a decision becomes two flows, plan_* and apply_*. Approval never sits inside a flow that also asks a model: the
// apply flow has no model, so a repeated run cannot change what was shown.
import type { AppDesign, DesignAction, DesignCustomAction } from '@buildaharness/flow-spec/design'
import { stepIds, type StepsDesign } from './lib/steps-lib.js'
import { reportKey } from './plan.js'
import type { Issue } from './errors.js'

type Json = Record<string, any>

export type FlowRole = 'action' | 'plan' | 'apply'

export interface LoweredFlow {
  /** The file stem and the flow id: the action's name with `_`, or `plan_<action>` / `apply_<action>`. */
  name: string
  action: string
  role: FlowRole
  spec: Json
}

const flowName = (action: string): string => action.replace(/-/g, '_')

/** A state key the design does not use, derived from `base`. */
function freshKey(taken: Set<string>, base: string): string {
  let key = base
  while (taken.has(key)) key += '_'
  taken.add(key)
  return key
}

/** A custom action that names a function (`fn`): input, the one code step that calls it, output. The step reads its input from the state the input node fills and writes each output key back under its own name. */
export function lowerCustomAction(name: string, action: DesignCustomAction, design: AppDesign, steps: StepsDesign): LoweredFlow[] {
  const id = flowName(name)
  const props = { ...(action.input.properties as Record<string, unknown>), ...(action.output.properties as Record<string, unknown>) }
  const keys = (o: DesignCustomAction['input']): string[] => Object.keys(o.properties)
  const spec: Json = {
    spec_version: '1.0.0',
    id: id.replace(/_/g, '-'),
    name: id,
    model_defaults: { model: design.model?.export_model ?? 'gpt-5-mini' },
    state_schema: { type: 'object', properties: Object.fromEntries(Object.entries(props).map(([k, p]) => [k, { type: (p as { type: string }).type === 'integer' ? 'number' : (p as { type: string }).type }])) },
    nodes: [
      { id: 'start', type: 'input', output_schema: { type: 'object', properties: Object.fromEntries(Object.entries(action.input.properties as Record<string, { type: string }>).map(([k, p]) => [k, { type: p.type === 'integer' ? 'number' : p.type }])) } },
      {
        id: 'run',
        type: 'registered_node',
        node_id: stepIds.custom(steps.appId, name),
        node_version: 1,
        input_map: Object.fromEntries(keys(action.input).map((k) => [k, `$.state.${k}`])),
        output_map: Object.fromEntries(keys(action.output).map((k) => [k, k])),
      },
      { id: 'done', type: 'output' },
    ],
    edges: [
      { type: 'direct', from: 'start', to: 'run' },
      { type: 'direct', from: 'run', to: 'done' },
    ],
  }
  return [{ name: id, action: name, role: 'action', spec }]
}

/** Lowers one action. Returns one flow, or the plan and apply flows of an action with a decision. */
export function lowerAction(name: string, action: DesignAction, design: AppDesign, steps: StepsDesign, issues: Issue[]): LoweredFlow[] {
  const app = steps.appId
  const source = action.flow as unknown as Json
  const stateProps: Record<string, unknown> = { ...(source.state_schema?.properties ?? {}) }
  const taken = new Set(Object.keys(stateProps))
  const declare = (key: string, type: string): string => {
    stateProps[key] = { type }
    return key
  }
  const nodeIds = new Set<string>((source.nodes as Json[]).map((n) => String(n.id)))
  const freshNode = (base: string): string => {
    let id = base
    while (nodeIds.has(id)) id += '_'
    nodeIds.add(id)
    return id
  }

  const nodes: Json[] = []
  let edges: Json[] = (source.edges as Json[]).map((e) => ({ ...e }))

  for (const [index, n] of (source.nodes as Json[]).entries()) {
    if (n.type !== 'registered_node') {
      nodes.push(structuredClone(n))
      continue
    }
    const at = `actions.${name}.flow.nodes[${index}]`
    if (n.node_id === 'parts.documents') {
      const port = n.config?.port as string
      nodes.push({ id: n.id, type: 'registered_node', node_id: stepIds.list(app, port), node_version: 1, output_map: structuredClone(n.output_map ?? {}) })
    } else if (n.node_id === 'parts.judge_batch') {
      const judgement = n.config?.judgement as string
      const batches = freshKey(taken, `${n.id}_batches`)
      const already = freshKey(taken, `${n.id}_already_done`)
      const skipped = freshKey(taken, `${n.id}_skipped`)
      const reviews = freshKey(taken, `${n.id}_reviews`)
      for (const key of [batches, already, skipped, reviews]) declare(key, 'array')
      const mapId = freshNode(`${n.id}_map`)
      const reportId = freshNode(`${n.id}_report`)
      const wired = (field: string): Json => (n.input_map?.[field] !== undefined ? { [field]: n.input_map[field] } : {})
      nodes.push({
        id: n.id,
        type: 'registered_node',
        node_id: stepIds.select(app, judgement),
        node_version: 1,
        input_map: { ...wired('items'), ...wired('again') },
        output_map: { batches, alreadyDone: already, skipped },
      })
      nodes.push({
        id: mapId,
        type: 'map_nodes',
        over: `$.state.${batches}`,
        concurrency: 1,
        output_key: reviews,
        steps: [
          { id: 'judge', node_id: stepIds.judge(app, judgement), node_version: 1, input_map: { text: '$.item.text' } },
          { id: 'record', node_id: stepIds.record(app, judgement), node_version: 1, input_map: { ids: '$.item.ids', bases: '$.item.bases', entries: '$.steps.judge.entries' } },
        ],
      })
      nodes.push({
        id: reportId,
        type: 'registered_node',
        node_id: stepIds.report(app, judgement),
        node_version: 1,
        input_map: { reviews: `$.state.${reviews}`, batches: `$.state.${batches}`, alreadyDone: `$.state.${already}`, skipped: `$.state.${skipped}` },
        output_map: structuredClone(n.output_map ?? {}),
      })
      // what left the judge node now leaves the report node
      edges = edges.map((e) => (e.from === n.id ? { ...e, from: reportId } : e))
      edges.push({ type: 'direct', from: n.id, to: mapId }, { type: 'direct', from: mapId, to: reportId })
    } else if (n.node_id === 'parts.report_file') {
      nodes.push({ id: n.id, type: 'registered_node', node_id: stepIds.reportFile(app, reportKey(name, String(n.id))), node_version: 1, input_map: structuredClone(n.input_map ?? {}), output_map: structuredClone(n.output_map ?? {}) })
    } else {
      issues.push({ path: `${at}.node_id`, message: `"${n.node_id}" has no lowering: an export has a template only for parts.documents, parts.judge_batch and parts.report_file as steps` })
    }
  }

  const base = (flowId: string, extra: Json): Json => ({
    ...Object.fromEntries(Object.entries(source).filter(([k]) => !['nodes', 'edges', 'state_schema', 'id', 'name'].includes(k))),
    // the flow format wants a kebab-case id; the file stem keeps `_` so the compiled module can be imported
    id: flowId.replace(/_/g, '-'),
    name: flowId,
    model_defaults: design.model ? { model: design.model.export_model } : source.model_defaults,
    ...extra,
  })
  const withoutUndefined = (o: Json): Json => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined))

  if (!action.decision) {
    const id = flowName(name)
    return [{ name: id, action: name, role: 'action', spec: withoutUndefined(base(id, { state_schema: { type: 'object', properties: stateProps }, nodes, edges })) }]
  }

  // -- an action with a decision: plan_* ends with the plan and its fingerprint, apply_* takes both ---------------------------------
  const decision = design.decisions![action.decision]!
  const output = nodes.find((n) => n.type === 'output')
  if (!output) {
    issues.push({ path: `actions.${name}.flow.nodes`, message: 'has no output node' })
    return []
  }
  const keys = {
    staged: freshKey(taken, 'plan_staged'),
    count: freshKey(taken, 'plan_count'),
    waiting: freshKey(taken, 'plan_waiting'),
    notPlanned: freshKey(taken, 'plan_not_planned'),
    reason: freshKey(taken, 'plan_reason'),
    pendingId: freshKey(taken, 'plan_pending_id'),
    fingerprint: freshKey(taken, 'plan_fingerprint'),
    summary: freshKey(taken, 'plan_summary'),
  }
  declare(keys.staged, 'boolean')
  declare(keys.count, 'number')
  declare(keys.waiting, 'number')
  declare(keys.notPlanned, 'array')
  declare(keys.reason, 'string')
  declare(keys.pendingId, 'string')
  declare(keys.fingerprint, 'string')
  declare(keys.summary, 'string')
  const planId = freshNode(`${action.decision}_plan`)
  nodes.splice(nodes.indexOf(output), 0, {
    id: planId,
    type: 'registered_node',
    node_id: stepIds.plan(app, action.decision),
    node_version: 1,
    input_map: decision.operation === 'move' ? { documents: `$.state.${decision.plan.from_state}` } : {},
    output_map: { staged: keys.staged, count: keys.count, waiting: keys.waiting, notPlanned: keys.notPlanned, reason: keys.reason, pendingId: keys.pendingId, fingerprint: keys.fingerprint, summary: keys.summary },
  })
  edges = edges.map((e) => (e.to === output.id ? { ...e, to: planId } : e))
  edges.push({ type: 'direct', from: planId, to: output.id })

  const plan = `plan_${flowName(name)}`
  const apply = `apply_${flowName(name)}`
  const applyProps = { pendingId: { type: 'string' }, fingerprint: { type: 'string' }, status: { type: 'string' }, reason: { type: 'string' }, error: { type: 'string' }, result: { type: 'object' } }
  const applyFlow = base(apply, {
    state_schema: { type: 'object', properties: applyProps },
    nodes: [
      { id: 'start', type: 'input', output_schema: { type: 'object', properties: { pendingId: { type: 'string' }, fingerprint: { type: 'string' } }, required: ['pendingId', 'fingerprint'] } },
      {
        id: 'apply',
        type: 'registered_node',
        node_id: stepIds.apply(app, action.decision),
        node_version: 1,
        input_map: { pendingId: '$.state.pendingId', fingerprint: '$.state.fingerprint' },
        output_map: { status: 'status', reason: 'reason', error: 'error', result: 'result' },
      },
      { id: 'done', type: 'output' },
    ],
    edges: [
      { type: 'direct', from: 'start', to: 'apply' },
      { type: 'direct', from: 'apply', to: 'done' },
    ],
  })
  return [
    { name: plan, action: name, role: 'plan', spec: withoutUndefined(base(plan, { state_schema: { type: 'object', properties: stateProps }, nodes, edges })) },
    { name: apply, action: name, role: 'apply', spec: withoutUndefined(applyFlow) },
  ]
}
