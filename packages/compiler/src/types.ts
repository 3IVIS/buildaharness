/** A FlowSpec as parsed from JSON, before any schema has filled in defaults. */
export type RawSpec = Record<string, unknown> & {
  id?: string
  nodes?: unknown[]
  edges?: unknown[]
  memory_stores?: Record<string, unknown>
}

export interface CompileResult {
  code: string
  warnings: string[]
}
