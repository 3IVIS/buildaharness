// The one way a flow reaches a tool (tool_invoke and agent_role): policy and approval first.
import type { ExecutionContext } from '../context'
import { ToolRefusedError } from '../errors'
import { untilStopped } from '../until-stopped'

export async function callTool(context: ExecutionContext, nodeId: string, tool: string, args: Record<string, unknown>, hooks: ToolHooks = {}): Promise<unknown> {
  const request = { nodeId: `${context.run?.prefix ?? ''}${nodeId}`, tool, args }
  const approval = context.toolRegistry.get(tool)?.approval
  const declared = typeof approval === 'function' ? approval(args) : approval === 'required'
  const decision = context.toolPolicy?.check ? await context.toolPolicy.check(request) : 'allow'
  if (decision === 'deny') throw new ToolRefusedError({ nodeId, toolName: tool, reason: 'denied by policy' })
  if (declared || decision !== 'allow') {
    const approve = context.toolPolicy?.approve
    if (!approve) throw new ToolRefusedError({ nodeId, toolName: tool, reason: 'needs approval, and nothing here can give it' })
    await hooks.asking?.()
    if ((await untilStopped(approve(request), context.signal, request.nodeId)) !== true) throw new ToolRefusedError({ nodeId, toolName: tool, reason: 'not approved' })
    context.signal.throwIfAborted()
  }
  await hooks.starting?.()
  return context.toolRegistry.invoke(nodeId, tool, args)
}

export interface ToolHooks {
  asking?(): Promise<void> | undefined
  starting?(): Promise<void> | undefined
}
