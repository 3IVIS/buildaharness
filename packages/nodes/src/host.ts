// What a surface hands to the runtime so a flow can run registered nodes: the registry and the platform services.
import type { NodeHost } from '@buildaharness/runtime'
import type { NodeEnv, SettingSources } from './contract'
import { buildManifest, createRegistry, type NodeRegistry } from './registry'
import { validateFlow } from './wiring'

export interface NodeHostOptions extends Pick<NodeEnv, 'ports' | 'approve' | 'ask' | 'policy'> {
  /** Setting values by node id. */
  settings?: Record<string, SettingSources>
  /** Prompt slot fragments by node id. */
  fragments?: Record<string, Record<string, string>>
}

export function createNodeHost(registry: NodeRegistry, options: NodeHostOptions = {}): NodeHost {
  // A flow picks the version it runs, so an approval any registered version of a node requires is required of all.
  const approvalRequired = (id: string) => registry.versions(id).some((v) => registry.get(id, v)!.spec.approval === 'required')
  return {
    reportsPhases: true,
    describe(nodeId, version) {
      const node = registry.get(nodeId, version)
      if (!node) return undefined
      // everything the node declares that decides what it does; its code is not part of it, so a change there needs a new version
      const { description: _, support: __, ...declaration } = buildManifest(createRegistry([node])).nodes[0]!
      return { fingerprint: JSON.stringify(declaration), rerunSafe: declaration.effects.level === 'none' || declaration.effects.level === 'read' }
    },
    check(spec) {
      const problems = validateFlow(spec, registry)
      type Use = { id: string; node_id?: string; node_version?: number }
      const nodes = (spec as { nodes?: (Use & { type: string; steps?: Use[] })[] }).nodes ?? []
      const uses = nodes.flatMap((node) =>
        node.type === 'registered_node' ? [{ at: node.id, ...node }] : node.type === 'map_nodes' ? (node.steps ?? []).map((step) => ({ ...step, at: `${node.id}/${step.id}` })) : [],
      )
      for (const use of uses) {
        const registered = registry.get(use.node_id!, use.node_version!)
        const missing = registered?.spec.ports.filter((port) => options.ports?.[port] === undefined) ?? []
        if (missing.length) problems.push(`node "${use.at}": ${registered!.ref} needs port(s) ${missing.join(', ')}, which this run does not supply`)
      }
      return problems
    },
    async run({ nodeId, version, input, config, signal, emit, onPhase, budget }) {
      const node = registry.get(nodeId, version)
      if (!node) throw new Error(`there is no node "${nodeId}" version ${version}`)
      return node(input, {
        ports: options.ports,
        approve:
          options.approve &&
          (async (request) => {
            await onPhase?.('awaiting_approval')
            return options.approve!(request)
          }),
        starting: onPhase && (() => onPhase('running')),
        ask: options.ask,
        policy: async (request) => {
          const decision = options.policy ? await options.policy(request) : 'allow'
          return decision === 'allow' && approvalRequired(nodeId) ? 'require_approval' : decision
        },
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
