import type { Edge } from './spec/schema'
import { GraphCycleError, FlowExecutionError } from './errors'

type NodeLike = { id: string; type: string; [key: string]: unknown }

type ConditionalEdge = Extract<Edge, { type: 'conditional' }>

// a conditional edge from one of these says nothing: the node (or the run's end) already decides where to go
const DECIDES_ITSELF = ['condition', 'parallel_fork', 'output']

export class FlowGraph {
  private nodeMap: Map<string, NodeLike>
  private fwd: Map<string, string[]>
  private bwd: Map<string, string[]>
  private order: string[]
  private allowCycles: boolean
  private conditional = new Map<string, ConditionalEdge>()

  constructor(nodes: NodeLike[], edges: Edge[], opts?: { allowCycles?: boolean }) {
    this.allowCycles = opts?.allowCycles ?? false
    this.nodeMap = new Map(nodes.map(n => [n.id, n]))
    this.fwd = new Map(nodes.map(n => [n.id, [] as string[]]))
    this.bwd = new Map(nodes.map(n => [n.id, [] as string[]]))

    for (const edge of edges) {
      if (edge.type === 'direct') {
        this._addEdge(edge.from, edge.to)
      } else if (edge.type === 'conditional') {
        for (const branch of edge.branches) {
          this._addEdge(edge.from, branch.to)
        }
        this._addEdge(edge.from, edge.default_target)
      }
    }

    if (this.nodeMap.size > 0 && !this._isConnected()) {
      throw new FlowExecutionError({ nodeId: 'graph', message: 'FlowSpec contains a disconnected subgraph — all nodes must be reachable from the root' })
    }

    this._collectConditional(edges)
    this.order = this._topoSort()
  }

  /** The conditional edge that decides where to go after a node, if it has one. */
  conditionalEdge(nodeId: string): ConditionalEdge | undefined {
    return this.conditional.get(nodeId)
  }

  private _collectConditional(edges: Edge[]): void {
    for (const edge of edges) {
      if (edge.type !== 'conditional') continue
      const source = this.nodeMap.get(edge.from)
      if (!source || DECIDES_ITSELF.includes(source.type)) continue
      // the exports would take both ways out; this runtime follows one, so it does not guess which
      if (edges.some((other) => other !== edge && other.from === edge.from)) {
        throw new FlowExecutionError({ nodeId: edge.from, message: `Node "${edge.from}" has a conditional edge and another edge out: put every way out on the conditional edge` })
      }
      this.conditional.set(edge.from, edge)
    }
  }

  /** Throws for a loop that no condition could leave. */
  private _checkLoopsCanEnd(): void {
    const reach = (from: string): Set<string> => {
      const seen = new Set<string>()
      const queue = [...this.fwd.get(from)!]
      while (queue.length > 0) {
        const id = queue.pop()!
        if (seen.has(id)) continue
        seen.add(id)
        queue.push(...(this.fwd.get(id) ?? []))
      }
      return seen
    }
    const reached = new Map([...this.nodeMap.keys()].map((id) => [id, reach(id)]))
    for (const id of this.nodeMap.keys()) {
      if (!reached.get(id)!.has(id)) continue
      // the steps that all lead to each other
      const loop = [...reached.get(id)!].filter((other) => reached.get(other)?.has(id))
      const canLeave = loop.some((member) => {
        const node = this.nodeMap.get(member)!
        if (node.type !== 'condition' && !this.conditional.has(member)) return false
        const branches = (node.type === 'condition' ? (node as { branches?: { target: string }[] }).branches ?? [] : []).map((b) => b.target)
        const fallback = node.type === 'condition' ? [(node as { default_target?: string }).default_target] : []
        return [...this.fwd.get(member)!, ...branches, ...fallback].some((to) => to !== undefined && !loop.includes(to))
      })
      if (!canLeave) throw new GraphCycleError({ nodeIds: loop })
    }
  }

  private _addEdge(from: string, to: string): void {
    this.fwd.get(from)?.push(to)
    this.bwd.get(to)?.push(from)
  }

  private _isConnected(): boolean {
    if (this.nodeMap.size <= 1) return true
    // Undirected reachability — treat all edges as bidirectional to detect
    // isolated components (e.g. orphan node with no edges at all)
    const startId = this.nodeMap.keys().next().value!
    const visited = new Set<string>()
    const queue = [startId]
    while (queue.length > 0) {
      const id = queue.shift()!
      if (visited.has(id)) continue
      visited.add(id)
      for (const nb of [...(this.fwd.get(id) ?? []), ...(this.bwd.get(id) ?? [])]) {
        if (!visited.has(nb)) queue.push(nb)
      }
    }
    return visited.size === this.nodeMap.size
  }

  private _topoSort(): string[] {
    const inDegree = new Map<string, number>()
    for (const id of this.nodeMap.keys()) {
      inDegree.set(id, this.bwd.get(id)!.length)
    }

    const queue: string[] = []
    for (const [id, deg] of inDegree) {
      if (deg === 0) queue.push(id)
    }

    const sorted: string[] = []
    while (queue.length > 0) {
      const id = queue.shift()!
      sorted.push(id)
      for (const succ of this.fwd.get(id)!) {
        const newDeg = inDegree.get(succ)! - 1
        inDegree.set(succ, newDeg)
        if (newDeg === 0) queue.push(succ)
      }
    }

    if (sorted.length !== this.nodeMap.size && !this.allowCycles) {
      // A loop is carried out when a condition in it can leave it; the run stops a step that repeats too often.
      this._checkLoopsCanEnd()
    }
    // with a cycle this is the acyclic portion; loops are traversed as the run routes

    return sorted
  }

  roots(): string[] {
    return [...this.nodeMap.keys()].filter(id => (this.bwd.get(id)?.length ?? 0) === 0)
  }

  leaves(): string[] {
    return [...this.nodeMap.keys()].filter(id => (this.fwd.get(id)?.length ?? 0) === 0)
  }

  successors(nodeId: string): string[] {
    return [...(this.fwd.get(nodeId) ?? [])]
  }

  predecessors(nodeId: string): string[] {
    return [...(this.bwd.get(nodeId) ?? [])]
  }

  getNode(nodeId: string): NodeLike | undefined {
    return this.nodeMap.get(nodeId)
  }

  topoOrder(): string[] {
    return [...this.order]
  }
}
