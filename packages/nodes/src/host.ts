// What a surface hands to the runtime so a flow can run registered nodes: the registry and the platform services.
import type { NodeHost } from '@buildaharness/runtime'
import type { NodeEnv, SettingSources } from './contract'
import type { NodeRegistry } from './registry'
import { validateFlow } from './wiring'

export interface NodeHostOptions extends Pick<NodeEnv, 'ports' | 'approve' | 'ask'> {
  /** Setting values by node id. */
  settings?: Record<string, SettingSources>
  /** Prompt slot fragments by node id. */
  fragments?: Record<string, Record<string, string>>
}

export function createNodeHost(registry: NodeRegistry, options: NodeHostOptions = {}): NodeHost {
  return {
    check(spec) {
      const problems = validateFlow(spec, registry)
      const nodes = (spec as { nodes?: { id: string; type: string; node_id?: string; node_version?: number }[] }).nodes ?? []
      for (const node of nodes) {
        if (node.type !== 'registered_node') continue
        const registered = registry.get(node.node_id!, node.node_version!)
        const missing = registered?.spec.ports.filter((port) => options.ports?.[port] === undefined) ?? []
        if (missing.length) problems.push(`node "${node.id}": ${registered!.ref} needs port(s) ${missing.join(', ')}, which this run does not supply`)
      }
      return problems
    },
    async run({ nodeId, version, input, config, signal, emit, budget }) {
      const node = registry.get(nodeId, version)
      if (!node) throw new Error(`there is no node "${nodeId}" version ${version}`)
      return node(input, {
        ports: options.ports,
        approve: options.approve,
        ask: options.ask,
        settings: options.settings?.[nodeId],
        fragments: options.fragments?.[nodeId],
        config,
        signal,
        emit,
        budget,
      })
    },
  }
}
