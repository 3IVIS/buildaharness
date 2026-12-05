// The two small sequences a full-screen terminal runs around a typed chat line, over ports: echo the line into the log as a turn of its own (blank
// margins on both sides, the turn begun), and refresh the status line and the plan graph after the work. Shared part (parts.terminal_turn).

export interface TurnEchoLog {
  pushTurnMargin(): void
  pushEchoLine(kind: '', line: string): void
  beginTurn(): void
}

/**
 * A genuine new chat turn gets blank margins around the echoed line, and the turn begins. (A resolved approval or clarification answer is not a
 * turn of its own and stays grouped with the turn it belongs to, so it does not go through here.) No label: the margins carry the separation.
 */
export function echoChatTurn(log: TurnEchoLog, line: string): void {
  log.pushTurnMargin()
  log.pushEchoLine('', line)
  log.pushTurnMargin()
  log.beginTurn()
}

export interface StatusRefreshPorts<I, N> {
  indicators(): Promise<I>
  setStatus(indicators: I): void
  planOpen(): boolean
  planNodes(): Promise<N | undefined>
  updatePlan(nodes: N): void
}

/** The status line is read again; the plan graph too, when it is open and has nodes. */
export async function refreshStatusAndPlan<I, N>(ports: StatusRefreshPorts<I, N>): Promise<void> {
  ports.setStatus(await ports.indicators())
  if (ports.planOpen()) {
    const nodes = await ports.planNodes()
    if (nodes) ports.updatePlan(nodes)
  }
}
