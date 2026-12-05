/**
 * `/memory ...` run over ports: the words are routed by `routeMemoryCommand`; this asks the memory for what the request needs and
 * returns the text to show (or nothing, for an export the surface carries out itself).
 *
 * Pure over its ports: no node:* and no DOM imports. The memory, its outcomes and the formatters belong to the app.
 */
import { routeConsolidateCommand, routeMemoryCommand } from './command-handlers'

/** What `/memory` needs from the app's memory: reads and changes by selector, and the formatters of what they return. */
export interface MemoryCommandPorts {
  /** `/memory export [file]`: writing a file is the surface's. */
  exportMemory(args: string[]): Promise<void>
  /** The plain `/memory` view. */
  show(): Promise<string>
  confirmPendingFact(selector: string): Promise<any>
  rejectPendingFact(selector: string): Promise<any>
  forgetFact(selector: string, erase: boolean): Promise<{ ok: boolean }>
  forgetDigests(id: string | undefined): Promise<number>
  memoryEvents(limit: number, filter: { fact?: string }): Promise<any>
  memoryHistory(): Promise<any>
  memoryStatus(): Promise<any>
  forgetArchivedFact(selector: string): Promise<any>
  restoreArchivedMemory(selector: string): Promise<{ message: string }>
  listArchivedFacts(): Promise<any>
  restorableArchiveCount(): Promise<any>
  setMemoryEnabled(on: boolean): Promise<void>
  undoMemoryChange(selector: string): Promise<{ message: string }>
  acceptMemoryProposal(selector: string): Promise<{ message: string }>
  dismissMemoryProposal(selector: string): Promise<{ message: string }>
  consolidateMemory(): Promise<{ status: string; message: string }>
  memoryProposals(): Promise<{ kind: string; touchesUserAsserted?: boolean; text?: string; reason: string }[]>
  /** True when forgetting leaves the text in the audit log. */
  auditLogEnabled(): boolean
  format: {
    pendingOutcome(kind: 'confirmed' | 'rejected' | 'forgotten', outcome: any): string
    events(events: any): string
    history(history: any): string
    status(status: any): string
    archive(facts: any, restorable: any): string
  }
}

const MEMORY_OFF = '\nMemory writes are OFF for this install: nothing new will be saved (facts, pending guesses, digests). What is already stored stays readable; /memory forget and /memory reject still work. /memory on resumes.\n'

/** `/memory consolidate [accept <n>|dismiss <n>]`: the bare form runs the proposal pass and lists what is staged; nothing is applied until `accept`. */
async function consolidate(args: string[], ports: MemoryCommandPorts): Promise<string> {
  const route = routeConsolidateCommand(args)
  if (route.kind !== 'propose') {
    const outcome = route.kind === 'accept' ? await ports.acceptMemoryProposal(route.selector) : await ports.dismissMemoryProposal(route.selector)
    return `\n${outcome.message}\n`
  }
  const outcome = await ports.consolidateMemory()
  const proposals = await ports.memoryProposals()
  if (proposals.length === 0) return `\n${outcome.message}\n`
  return `\n${outcome.status === 'done' ? '' : `${outcome.message}\n`}Proposed changes (nothing applied yet):\n${proposals.map((p, i) => `  ${i + 1}. [${p.kind}]${p.touchesUserAsserted ? ' (touches something you said yourself)' : ''} ${p.text ? `-> "${p.text}" ` : ''}${p.reason}`).join('\n')}\n  Use /memory consolidate accept <n> or dismiss <n>.\n`
}

/** The text `/memory <words>` shows, or undefined when the surface already carried the request out (an export). */
export async function runMemoryCommand(args: readonly string[], ports: MemoryCommandPorts): Promise<string | undefined> {
  const route = routeMemoryCommand(args)
  switch (route.kind) {
    case 'export':
      await ports.exportMemory(route.args)
      return undefined
    case 'pending': {
      const selector = route.args[0]
      if (!selector) return `\nUsage: /memory ${route.action} <n> or /memory ${route.action} <category>\n`
      const outcome = route.action === 'confirm' ? await ports.confirmPendingFact(selector) : await ports.rejectPendingFact(selector)
      return `\n${ports.format.pendingOutcome(route.action === 'confirm' ? 'confirmed' : 'rejected', outcome)}\n`
    }
    case 'forget_digest': {
      // Episodic digests are covered by /memory forget: one by id, or all of them.
      const removed = await ports.forgetDigests(route.id)
      return `\nForgot ${removed} session digest${removed === 1 ? '' : 's'}.\n`
    }
    case 'forget': {
      const selector = route.args[0]
      if (!selector) return '\nUsage: /memory forget <n> [erase]\n'
      const erase = route.args[1] === 'erase'
      const outcome = await ports.forgetFact(selector, erase)
      const note = outcome.ok && !erase && ports.auditLogEnabled() ? ' The audit log still holds its text (see /memory history); use `/memory forget <n> erase` to remove that too.' : ''
      return `\n${ports.format.pendingOutcome('forgotten', outcome)}${note}\n`
    }
    case 'history_events': return `\n${ports.format.events(await ports.memoryEvents(50, route.fact ? { fact: route.fact } : {}))}\n`
    case 'history': return `\n${ports.format.history(await ports.memoryHistory())}\n`
    case 'status': return `\n${ports.format.status(await ports.memoryStatus())}\n`
    case 'archive_forget': return `\n${ports.format.pendingOutcome('forgotten', await ports.forgetArchivedFact(route.selector))}\n`
    case 'archive_restore': return `\n${(await ports.restoreArchivedMemory(route.selector)).message}\n`
    case 'archive': return `\n${ports.format.archive(await ports.listArchivedFacts(), await ports.restorableArchiveCount())}\n`
    case 'toggle':
      await ports.setMemoryEnabled(route.on)
      return !route.on ? MEMORY_OFF : '\nMemory writes are on.\n'
    case 'undo': return `\n${(await ports.undoMemoryChange(route.selector)).message}\n`
    case 'consolidate': return consolidate(route.args, ports)
    case 'show': return ports.show()
  }
}
