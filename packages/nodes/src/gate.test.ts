// @vitest-environment node
// The four things a node has to do: run when called, run from a flow, appear in the manifest, and be refused when a
// flow wires it wrongly.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { z } from 'zod'
import { createExecutionContext, FlowRuntime, type NodeEventEvent } from '@buildaharness/runtime'
import { FlowSpec } from '@buildaharness/flow-spec'
import { buildManifest, createNodeHost, flowBuilder, greet, registry, validateFlow } from './index'
import { runNode, scriptedModel } from './testkit'

const readJson = (path: string) => JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'))
const flow = () => readJson('../flows/greet.flow.json')
const context = () => createExecutionContext({ llmClient: scriptedModel([]), nodes: createNodeHost(registry) })

describe('a trivial node', () => {
  it('runs when called directly, as a plain function', async () => {
    expect(await greet({ name: 'Ada' })).toEqual({ message: 'Hello, Ada!' })
    const { output, events } = await runNode(greet, { name: 'Ada' }, { config: { greeting: 'Hi' } })
    expect(output).toEqual({ message: 'Hi, Ada!' })
    expect(events).toEqual([{ type: 'progress', data: 'greeting Ada' }])
  })

  it('runs from a flow', async () => {
    const run = context()
    const events: NodeEventEvent[] = []
    run.eventBus.subscribe('node:event', (e) => events.push(e))
    const state = await new FlowRuntime().execute(flow(), { name: 'Ada' }, run)
    expect(state.get('message')).toBe('Hello, Ada!')
    expect(events.map((e) => [e.nodeId, e.event.data])).toEqual([['hello', 'greeting Ada']])
  })

  it('is described by the committed manifest', () => {
    const committed = readJson('../manifest.json')
    // out of date: npm run gen:manifest -w packages/nodes
    expect(committed).toEqual(JSON.parse(JSON.stringify(buildManifest(registry))))
    expect(committed.nodes).toContainEqual(
      expect.objectContaining({
        id: 'example.greet',
        version: 1,
        failure: 'closed',
        input: expect.objectContaining({ required: ['name'] }),
        support: { langgraph: 'missing', crewai: 'missing', mastra: 'missing', microsoft_agent_framework: 'missing' },
      }),
    )
  })

  it('has an example flow that the published schema accepts', () => {
    expect(FlowSpec.safeParse(flow()).success).toBe(true)
    expect(validateFlow(flow(), registry)).toEqual([])
  })

  it('is refused when mis-wired, with a message that says what is wrong, before anything runs', async () => {
    const broken = flow()
    broken.nodes[1].input_map = { nmae: '$.state.name' }
    const run = context()
    const started: string[] = []
    run.eventBus.subscribe('node:start', (e) => started.push(e.nodeId))
    await expect(new FlowRuntime().execute(broken, { name: 'Ada' }, run)).rejects.toThrow(
      'Flow "greet-flow" is mis-wired:\n' +
        '- node "hello": example.greet@1 requires input "name", which input_map does not supply\n' +
        '- node "hello": example.greet@1 has no input "nmae" (it takes: name)',
    )
    expect(started).toEqual([])
  })

  it('is built by the typed builder into the same flow', () => {
    const built = flowBuilder('greet-flow', z.object({ name: z.string() }))
      .step('hello', greet, { input: { name: 'name' }, output: { message: 'message' }, config: { greeting: 'Hello' } })
      .build()
    expect(built).toEqual(flow())
  })
})
