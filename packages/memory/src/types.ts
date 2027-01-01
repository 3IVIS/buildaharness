// The public types (blueprint sections 3 and 5). No Node or DOM imports.

export type Id = string
export type Iso = string

export interface Scope {
  userId: string
  agentId?: string
  /** The conversation. */
  runId?: string
}

export interface Message {
  role: 'user' | 'assistant' | 'tool'
  content: string
  name?: string
  timestamp?: Iso
  /** The host's own id. A message with an id already in this conversation is not stored again. */
  id?: Id
  private?: boolean
}

export interface RecordMessage {
  kind: 'message'
  id: Id
  scope: Scope
  conversationId: string
  seq: number
  role: 'user' | 'assistant' | 'tool'
  name?: string
  text: string
  at: Iso
}

export type Outcome = 'succeeded' | 'failed' | 'denied' | 'not_run' | 'unknown'

export interface ActionInput {
  id?: Id
  /** Which agent acted. Defaults to the scope's agentId. */
  actor?: string
  requestedBy?: number
  tool: string
  summary: string
  args?: unknown
  result?: string
  outcome: Outcome
  observedBy: 'runtime' | 'agent_report'
  approval?: { by: 'user' | 'policy'; at: Iso }
  startedAt?: Iso
  endedAt?: Iso
  undoes?: Id
}

export interface Action extends Omit<ActionInput, 'id' | 'actor' | 'startedAt'> {
  kind: 'action'
  id: Id
  scope: Scope
  actor: string
  conversationId: string
  /** Numbered together with the messages, so a conversation is one line. */
  seq: number
  startedAt: Iso
}

export type TimelineEntry = RecordMessage | Action

export interface Page<T> {
  results: T[]
  /** Pass back to get the next page. Absent on the last one. */
  cursor?: string
}

export interface PageOptions {
  limit?: number
  cursor?: string
}

export interface MemoryExport {
  schemaVersion: 1
  entries: TimelineEntry[]
  cursor?: string
}

export interface Capabilities {
  record: boolean
  actions: boolean
  search: boolean
  memories: boolean
  approval: boolean
  provenance: boolean
  undo: boolean
  questions: boolean
}
