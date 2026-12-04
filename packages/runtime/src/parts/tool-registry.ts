/**
 * A table of tool handlers by name. The app registers what each tool does (and throws its own "not configured" error from a handler);
 * the registry only finds the handler. A name nobody registered is `Unknown tool: <name>`.
 */
export type ToolHandler<Ctx> = (input: Record<string, unknown>, ctx: Ctx, name: string) => Promise<string> | string

export interface ToolHandlerRegistry<Ctx> {
  /** Whether a handler is registered under this name. */
  has(name: string): boolean
  /** Runs the handler. Throws `Unknown tool: <name>` when there is none; a handler's own error passes through unchanged. */
  execute(name: string, input: Record<string, unknown>, ctx: Ctx): Promise<string>
}

/** One handler may serve several names (pass `[names, handler]` pairs); it is told which name was called. */
export function createToolRegistry<Ctx>(entries: readonly (readonly [readonly string[], ToolHandler<Ctx>])[]): ToolHandlerRegistry<Ctx> {
  const table = new Map<string, ToolHandler<Ctx>>()
  for (const [names, handler] of entries) for (const name of names) table.set(name, handler)
  return {
    has: (name) => table.has(name),
    async execute(name, input, ctx) {
      const handler = table.get(name)
      if (!handler) throw new Error(`Unknown tool: ${name}`)
      return handler(input, ctx, name)
    },
  }
}
