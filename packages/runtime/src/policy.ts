// What a surface requires before something with effects happens. It comes from the surface (and from what a tool or node
// declares), never from the flow, and it can only add to what is declared: nothing here can waive an approval.

export type PolicyDecision = 'allow' | 'require_approval' | 'deny'

export interface ToolRequest {
  /** The flow node asking, by path inside subgraphs. */
  nodeId: string
  tool: string
  args: Record<string, unknown>
}

export interface ToolPolicy {
  /** Asked before every tool call a flow makes. Anything but 'allow' and 'deny' counts as 'require_approval'. */
  check?(request: ToolRequest): PolicyDecision | Promise<PolicyDecision>
  /** Asks a person. Without it a call that needs approval is refused. */
  approve?(request: ToolRequest): Promise<boolean>
}
