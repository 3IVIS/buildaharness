// A typed way to write a straight-line flow of registered nodes. A wrong field name, a missing input or a wrong type is
// a TypeScript error; the result is ordinary FlowSpec JSON, which is the description of the flow (the builder's output
// is what gets checked in). Branches and parallel paths are written in the JSON.
import type { z } from 'zod'
import type { NodeFunction, ObjectSchema } from './contract'
import { createRegistry, jsonSchemaOf, type JsonSchema } from './registry'
import { validateFlow } from './wiring'

/** The state keys whose value a node input of type T accepts. */
type KeysHolding<State, T> = { [K in keyof State]-?: State[K] extends T ? K : never }[keyof State] & string
type InputWiring<State, Input> = { [F in keyof Input]: KeysHolding<State, Input[F]> }
type OutputWiring<Output> = Partial<Record<keyof Output, string>>
type Written<Output, Wiring> = {
  [F in keyof Wiring as Wiring[F] extends string ? Wiring[F] : never]: F extends keyof Output ? Output[F] : never
}

export interface BuiltFlow {
  spec_version: '1.0.0'
  id: string
  state_schema: { type: 'object'; properties: Record<string, { type: any }> }
  nodes: Record<string, unknown>[]
  edges: { type: 'direct'; from: string; to: string }[]
}

const ANY = ['string', 'number', 'integer', 'boolean', 'array', 'object', 'null']
const stateField = (schema: JsonSchema | undefined) => ({ type: schema?.type ?? ANY })

interface Step {
  id: string
  node: NodeFunction
  input: Record<string, string>
  output: Record<string, string>
  config?: Record<string, unknown>
}

export class FlowBuilder<State> {
  constructor(
    private readonly id: string,
    private readonly input: ObjectSchema,
    private readonly steps: Step[] = [],
  ) {}

  step<Input, Output, Config, const Wiring extends OutputWiring<Output>>(
    id: string,
    node: NodeFunction<Input, Output, Config>,
    wiring: {
      input: InputWiring<State, Input>
      output: Wiring & Record<Exclude<keyof Wiring, keyof Output>, never>
      config?: Config
    },
  ): FlowBuilder<Omit<State, keyof Written<Output, Wiring>> & Written<Output, Wiring>> {
    if (id === 'input' || id === 'output' || this.steps.some((s) => s.id === id)) throw new Error(`flow "${this.id}": step id "${id}" is taken`)
    const step: Step = {
      id,
      node,
      input: wiring.input as Record<string, string>,
      output: wiring.output as Record<string, string>,
      config: wiring.config as Record<string, unknown> | undefined,
    }
    return new FlowBuilder(this.id, this.input, [...this.steps, step])
  }

  /** The FlowSpec JSON. Throws if the wiring does not fit the nodes' schemas (for what the types cannot see). */
  build(): BuiltFlow {
    const input = jsonSchemaOf(this.input)
    const properties: BuiltFlow['state_schema']['properties'] = {}
    for (const [key, schema] of Object.entries(input.properties ?? {})) properties[key] = stateField(schema)
    for (const step of this.steps) {
      const output = jsonSchemaOf(step.node.spec.output)
      for (const [field, key] of Object.entries(step.output)) properties[key] = stateField(output.properties?.[field])
    }
    const ids = ['input', ...this.steps.map((s) => s.id), 'output']
    const spec: BuiltFlow = {
      spec_version: '1.0.0',
      id: this.id,
      state_schema: { type: 'object', properties },
      nodes: [
        { id: 'input', type: 'input', output_schema: input },
        ...this.steps.map((s) => ({
          id: s.id,
          type: 'registered_node',
          node_id: s.node.spec.id,
          node_version: s.node.spec.version,
          ...(s.config ? { config: s.config } : {}),
          input_map: Object.fromEntries(Object.entries(s.input).map(([field, key]) => [field, `$.state.${key}`])),
          output_map: s.output,
        })),
        { id: 'output', type: 'output' },
      ],
      edges: ids.slice(1).map((to, i) => ({ type: 'direct', from: ids[i]!, to })),
    }
    const problems = validateFlow(spec, createRegistry([...new Map(this.steps.map((s) => [s.node.ref, s.node])).values()]))
    if (problems.length) throw new Error(`Flow "${this.id}" is mis-wired:\n- ${problems.join('\n- ')}`)
    return spec
  }
}

export function flowBuilder<I extends ObjectSchema>(id: string, input: I): FlowBuilder<z.output<I>> {
  return new FlowBuilder<z.output<I>>(id, input)
}
