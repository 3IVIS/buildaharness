// A description of a shared part, as data. It reuses the node declaration's words where they fit (id, version,
// description, kind, effects, support, JSON schemas) and says here where they do not: a shared part is a function or a
// set of functions, not one validated call, and many of its inputs are functions and stores that data cannot hold.
import type { AdapterName, SupportLevel } from '@buildaharness/flow-spec/editor'
import type { Effects, NodeKind, PortName } from '../contract'
import type { JsonSchema } from '../registry'

/** step: appears in a flow. wiring: added from a design's settings and stores. helper: used inside parts. */
export type PartRole = 'step' | 'wiring' | 'helper'

/** An input that cannot be written as data: a function, an object with methods, a signal. */
export interface PartCodeInput {
  name: string
  /** An exported type of the part's library, where it has a name there. */
  type?: string
  required: boolean
  description: string
}

/** A platform service or store the caller must supply. */
export interface PartPort {
  /** The name of the input that takes it. */
  name: string
  /** An exported type of runtime, or `fetch`. Absent for a function with no named type. */
  type?: string
  required: boolean
  description: string
  /** The node port (contract.ts) of the same type. Absent: nodes have no port for it. */
  nodePort?: PortName
}

export interface PartOperation {
  /** The export that is called, and the method of what it returns, if the operation is one. */
  export: string
  method?: string
  description: string
  /** The inputs that are data, by name: an argument, or a property of an options argument. */
  input: JsonSchema
  /** The inputs that are not data. */
  code: PartCodeInput[]
  /** The result where it is data; `{}` where the part does not fix its shape. */
  output?: JsonSchema
  /** The exported type of a result that is not data (it has methods), or that is better named than spelled out. */
  returns?: string
}

export interface PartFailure {
  /**
   * closed: throws or refuses. open: goes on with a fallback. caller: a required argument says which. reports: the
   * failure comes back in the result. never: cannot fail on typed input. (A node knows only closed, open and ask.)
   */
  behaviour: 'closed' | 'open' | 'caller' | 'reports' | 'never'
  description: string
  /** Every non-success value a caller must handle, as the source spells it. */
  statuses: string[]
  /** Error classes it can throw. */
  throws: string[]
}

/**
 * One reviewed code template a generator holds for a part. A part with no entry cannot be generated: a design that uses it is
 * refused. The id names the template; a generator lists the ids it has and a test compares both lists.
 */
export interface PartCodegen {
  /** `step.list_documents`: the template's id, `<use>.<name>`. */
  template: string
  /** step: a node of an action's flow. decision: a part used through a decision, never as a step. wiring: written into the app itself, from a section of the design. */
  use: 'step' | 'decision' | 'wiring'
  /** The operation (export) the template calls. */
  operation: string
  /**
   * step only: config keys besides `operation`, and what each names in the design: a folder port, a judgement, a string setting,
   * a plain text (one line, up to 200 characters), a field of the judgement's answer entry that is a list of objects (`list_field`),
   * and a scalar field of that entry, or of the elements of the list field when the step names one (`group_field`).
   */
  config?: Record<string, 'folder_port' | 'judgement' | 'setting' | 'text' | 'list_field' | 'group_field'>
  /** step only: the config keys that may be left out; every other key is required. */
  optional?: string[]
  /** step only: inputs of the operation the design supplies itself (from the port, the judgement), so a flow does not wire them. */
  supplied?: string[]
  /** Port types of the part the design can supply for this use. */
  provides: string[]
}

export interface PartDescription {
  id: string
  version: number
  description: string
  /** model: a prompt and a schema, no state. code: logic or state. */
  kind: NodeKind
  role: PartRole
  implementation: {
    /** What generated code imports from. */
    import: string
    /** The values this part covers. Each shared value export belongs to exactly one part. */
    exports: string[]
    /** Types it adds that no operation names. */
    types?: string[]
  }
  /** Empty for constants and types. */
  operations: PartOperation[]
  ports: PartPort[]
  /** Model calls one use makes, in words: a part has no fixed budget or time limit, unlike a node. */
  modelCalls: string
  effects: Effects
  /**
   * none: nothing to approve. built_in: the part is the approval step. caller: it can change things and asks no one.
   * (A node has `required`, enforced around its code; a plain function enforces nothing.)
   */
  approval: 'none' | 'built_in' | 'caller'
  failure: PartFailure
  /** Results that hold text from outside, and whether the part already wrapped it. `(value)` is the whole result. */
  outsideText?: { field: string; wrapped: boolean }[]
  /** The code templates a generator has for the part. Absent: the part cannot be generated (wiring and helper parts included). */
  codegen?: PartCodegen[]
  /** What the shape above does not carry. */
  limits?: string
  /** `missing` unless a test runs the part in that framework. */
  support: Record<AdapterName, SupportLevel>
  /** For each framework above `missing`: the test file that runs the part there. It must name the part's id. */
  supportCases?: Partial<Record<AdapterName, string>>
  /** The usage note, if there is one. */
  docs?: { file: string; heading?: string }
}

export interface PartsManifest {
  manifestVersion: 1
  parts: PartDescription[]
}
