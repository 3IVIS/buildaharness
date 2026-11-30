// One process of a durable run, for durable-process.test.ts to start, kill and start again. Everything it keeps is in the
// directory it is given. Arguments: directory, flow (approval | breakpoint), start | resume, where to stop for the kill
// (approval | effect | none), and optionally the JSON of resumeRun's `interrupted`.
import { appendFile, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { createExecutionContext, FileSystemAdapter, FlowRuntime, loadFlowRun, type FsBackend } from '@buildaharness/runtime'
import { createNodeHost, createRegistry, defineNode } from '../src/index'
import type { NodeDeclaration } from '../src/contract'
import { scriptedModel } from '../src/testkit'

const [dir, which, mode, stopAt, interrupted] = process.argv.slice(2) as [string, 'approval' | 'breakpoint', 'start' | 'resume', string, string?]

const backend: FsBackend = {
  readTextFile: (path) => readFile(path, 'utf8').catch(() => undefined),
  writeTextFile: (path, contents) => writeFile(path, contents),
  removeFile: (path) => rm(path, { force: true }),
  mkdir: async (path) => void (await mkdir(path, { recursive: true })),
  readDir: (path) => readdir(path).catch(() => []),
}
const store = new FileSystemAdapter({ backend, baseDir: dir, namespace: 'runs' })
const checkpoint = { store, runId: 'run-1' }

/** Tells the test where we are, then waits to be killed. */
async function hold(where: string): Promise<never> {
  setInterval(() => {}, 1000)
  process.stdout.write(`HOLDING ${where}\n`)
  return new Promise<never>(() => {})
}

const effect = (line: string) => appendFile(`${dir}/effects.log`, `${line}\n`)

const base: Omit<NodeDeclaration, 'id'> = {
  version: 1,
  description: 'test node',
  kind: 'code',
  effects: { level: 'reversible', network: [], storage: [] },
  approval: 'none',
  budget: { modelCalls: 0, timeMs: 60_000 },
  events: [],
  support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
}
const mark = defineNode({
  ...base,
  id: 'test.mark',
  failure: 'closed',
  input: z.object({}),
  output: z.object({ line: z.string() }),
  config: z.object({ line: z.string() }),
  ports: [],
  run: async (_input, { config }) => {
    await effect(config.line)
    return { line: config.line }
  },
})
const send = defineNode({
  ...base,
  id: 'test.send',
  effects: { level: 'irreversible', network: ['mail.example'], storage: [] },
  approval: 'required',
  failure: 'closed',
  input: z.object({}),
  output: z.object({ sent: z.boolean() }),
  ports: [],
  run: async () => {
    await effect('send')
    if (stopAt === 'effect') await hold('effect')
    return { sent: true }
  },
})

const step = (id: string, node_id: string, extra: object = {}) => ({ id, type: 'registered_node', node_id, node_version: 1, ...extra })
const chain = (...ids: string[]) => ids.slice(1).map((to, i) => ({ type: 'direct', from: ids[i], to }))
const markStep = (id: string) => step(id, 'test.mark', { config: { line: id }, output_map: { line: id } })

// the approval sits inside a subgraph, in one of two parallel branches
const inner = {
  spec_version: '1.0.0',
  id: 'inner',
  nodes: [{ id: 'in', type: 'input' }, markStep('note'), step('send', 'test.send', { output_map: { sent: 'sent' } }), { id: 'out', type: 'output' }],
  edges: chain('in', 'note', 'send', 'out'),
}
const flows = {
  approval: {
    spec_version: '1.0.0',
    id: 'approval-flow',
    nodes: [
      { id: 'input', type: 'input' },
      markStep('first'),
      { id: 'fork', type: 'parallel_fork', targets: ['left', 'sub'] },
      markStep('left'),
      { id: 'sub', type: 'subgraph', flow_ref: 'inner', output_map: { sent: 'sent' } },
      { id: 'join', type: 'parallel_join' },
      { id: 'output', type: 'output' },
    ],
    edges: [...chain('input', 'first', 'fork', 'left', 'join', 'output'), ...chain('fork', 'sub', 'join')],
  },
  breakpoint: {
    spec_version: '1.0.0',
    id: 'breakpoint-flow',
    nodes: [
      { id: 'input', type: 'input' },
      markStep('first'),
      { id: 'review', type: 'hitl_breakpoint', output_key: 'review', resume_schema: { required: ['decision'] } },
      { id: 'output', type: 'output' },
    ],
    edges: chain('input', 'first', 'review', 'output'),
  },
}

const context = createExecutionContext({
  llmClient: scriptedModel([]),
  checkpoint,
  subgraphRegistry: new Map([['inner', inner]]),
  nodes: createNodeHost(createRegistry([mark, send]), {
    approve: async (request) => {
      process.stdout.write(`ASKED ${request.node}\n`)
      if (stopAt !== 'approval') return true
      // wait until the other branch is stored as finished, so that the kill finds one done and one waiting
      for (;;) {
        const record = await loadFlowRun(store, checkpoint.runId)
        if (record?.root.branches?.[0]?.next === 'join') break
        await new Promise((resolve) => setTimeout(resolve, 10))
      }
      return hold('approval')
    },
  }),
})
const runtime = new FlowRuntime()
context.eventBus.subscribe('flow:paused', (event) => {
  process.stdout.write(`PAUSED ${event.nodeId}\n`)
  if (stopAt === 'approval') void hold('approval')
  else queueMicrotask(() => runtime.resume(event.nodeId, { decision: 'yes' }))
})

try {
  const state =
    mode === 'start'
      ? await runtime.execute(flows[which], {}, context)
      : await runtime.resumeRun(flows[which], context, interrupted ? { interrupted: JSON.parse(interrupted) } : {})
  process.stdout.write(`DONE ${JSON.stringify(state.toJSON())}\n`)
} catch (error) {
  process.stdout.write(`FAILED ${(error as Error).name}: ${(error as Error).message}\n`)
  process.exitCode = 1
}
