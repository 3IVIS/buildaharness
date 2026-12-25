// The sequencing behind a "what does it remember about me" panel and a diagnostics section: which reads load together, and what each panel action
// calls and says. The panel draws the lists and the buttons; the assistant (or any store with these methods) does the work, reached through a port.
// Pure over the port: nothing here touches a screen. Types of the data stay the caller's (generics), so the panel's own data type is unchanged.

/** The result of confirming, rejecting or forgetting a fact. */
export type FactOutcome = { ok: false; error: string } | { ok: true; facts: readonly { text: string }[]; conflictNotices: readonly string[] }

/** The words shown after a fact action: the error, or a line per fact and per conflict. */
export function factOutcomeMessage(verb: string, outcome: FactOutcome): string {
  if (!outcome.ok) return `✗ ${outcome.error}`
  return [...outcome.facts.map((f) => `✓ ${verb}: ${f.text}`), ...outcome.conflictNotices.map((n) => `⚠ ${n}`)].join('\n')
}

export const memoryEnabledMessage = (enabled: boolean): string =>
  enabled ? 'Memory writes are on.' : 'Memory writes are OFF: nothing new will be saved. What is already stored stays readable and removable.'

export const forgotDigestsMessage = (removed: number): string => `Forgot ${removed} session digest${removed === 1 ? '' : 's'}.`

export const memoryModeMessage = (mode: string): string => `Memory write mode: ${mode}.`

/** The reads of the memory panel, in one go. */
export interface MemoryPanelReadPort<Status, Summary, History, Archived, Proposal, Digest, Writers> {
  getMemoryStatus(sessionId: string): Promise<Status>
  getMemorySummary(sessionId: string): Promise<Summary>
  memoryHistory(limit: number): Promise<History>
  listArchivedFacts(): Promise<Archived>
  restorableArchiveCount(): Promise<number>
  memoryProposals(): Promise<Proposal>
  listSessionDigests(): Promise<Digest>
  memoryWriterFlags(): Writers
}

export interface MemoryPanelDataOf<Status, Summary, History, Archived, Proposal, Digest, Writers> {
  status: Status
  summary: Summary
  history: History
  archive: Archived
  restorableCount: number
  proposals: Proposal
  digests: Digest
  writers: Writers
}

/** Loads everything the memory panel shows; the history is capped at the 50 latest changes. */
export async function loadMemoryPanelData<Status, Summary, History, Archived, Proposal, Digest, Writers>(
  port: MemoryPanelReadPort<Status, Summary, History, Archived, Proposal, Digest, Writers>,
  sessionId: string,
): Promise<MemoryPanelDataOf<Status, Summary, History, Archived, Proposal, Digest, Writers>> {
  const [status, summary, history, archive, restorableCount, proposals, digests] = await Promise.all([
    port.getMemoryStatus(sessionId),
    port.getMemorySummary(sessionId),
    port.memoryHistory(50),
    port.listArchivedFacts(),
    port.restorableArchiveCount(),
    port.memoryProposals(),
    port.listSessionDigests(),
  ])
  return { status, summary, history, archive, restorableCount, proposals, digests, writers: port.memoryWriterFlags() }
}

/** The assistant's memory actions as the panel calls them. */
export interface MemoryActionPort<Data, Mode> {
  confirmPendingFact(selector: string): Promise<FactOutcome>
  rejectPendingFact(selector: string): Promise<FactOutcome>
  forgetFact(selector: string, sessionId: string, erase: boolean): Promise<FactOutcome>
  undoMemoryChange(seq: string, sessionId: string): Promise<{ message: string }>
  forgetArchivedFact(selector: string): Promise<FactOutcome>
  acceptMemoryProposal(selector: string, sessionId: string): Promise<{ message: string }>
  dismissMemoryProposal(selector: string): Promise<{ message: string }>
  restoreArchivedMemory(selector: string, sessionId: string): Promise<{ message: string }>
  forgetDigests(id?: string): Promise<number>
  exportMemory(sessionId: string): Promise<Data>
  consolidateMemory(sessionId: string): Promise<{ message: string }>
  setMemoryEnabled(enabled: boolean): Promise<unknown>
  setMemoryWriteMode(mode: Mode): unknown
}

/** Every panel action as a function of its arguments that does the call and returns the line to show. `save` and `keep` are the surface's (a download, saved settings). */
export function memoryPanelActions<Data, Mode extends string>(assistant: MemoryActionPort<Data, Mode>, sessionId: () => string) {
  return {
    confirm: async (selector: string): Promise<string> => factOutcomeMessage('confirmed', await assistant.confirmPendingFact(selector)),
    reject: async (selector: string): Promise<string> => factOutcomeMessage('rejected', await assistant.rejectPendingFact(selector)),
    forget: async (selector: string, erase?: boolean): Promise<string> => factOutcomeMessage(erase === true ? 'erased' : 'forgotten', await assistant.forgetFact(selector, sessionId(), erase === true)),
    undo: async (seq: number): Promise<string> => (await assistant.undoMemoryChange(String(seq), sessionId())).message,
    forgetArchived: async (selector: string): Promise<string> => factOutcomeMessage('erased', await assistant.forgetArchivedFact(selector)),
    acceptProposal: async (selector: string): Promise<string> => (await assistant.acceptMemoryProposal(selector, sessionId())).message,
    dismissProposal: async (selector: string): Promise<string> => (await assistant.dismissMemoryProposal(selector)).message,
    restoreArchived: async (selector: string): Promise<string> => (await assistant.restoreArchivedMemory(selector, sessionId())).message,
    forgetDigests: async (id?: string): Promise<string> => forgotDigestsMessage(await assistant.forgetDigests(id)),
    exportMemory: async (save: (data: Data) => void): Promise<string> => {
      save(await assistant.exportMemory(sessionId()))
      return 'Exported learned memory.'
    },
    consolidate: async (): Promise<string> => (await assistant.consolidateMemory(sessionId())).message,
    setEnabled: async (enabled: boolean): Promise<string> => {
      await assistant.setMemoryEnabled(enabled)
      return memoryEnabledMessage(enabled)
    },
    setMode: async (mode: Mode, keep: (mode: Mode) => Promise<void>): Promise<string> => {
      // Live on the shared assistant AND kept, so the next rebuild or reload keeps it.
      assistant.setMemoryWriteMode(mode)
      await keep(mode)
      return memoryModeMessage(mode)
    },
  }
}

/** The reads behind a diagnostics section. */
export interface DiagnosticsPort<Summary, Transcript extends readonly unknown[], Spend> {
  getMemorySummary(sessionId: string): Promise<Summary>
  getTranscript(sessionId: string): Promise<Transcript>
  getSpendState(sessionId: string): Promise<Spend>
}

/** Loads the diagnostics section's data together; `checks` runs the surface's own health checks, `spendLine` words the spend state (both the caller's). */
export async function loadDiagnosticsData<Summary, Transcript extends readonly unknown[], Spend, Check>(
  port: DiagnosticsPort<Summary, Transcript, Spend>,
  sessionId: string,
  checks: () => Promise<Check[]>,
  spendLine: (spend: Spend) => string | undefined,
): Promise<{ summary: Summary; transcriptLength: number; healthChecks: Check[]; spendCapLine: string | undefined }> {
  const [summary, transcript, healthChecks, spend] = await Promise.all([
    port.getMemorySummary(sessionId),
    port.getTranscript(sessionId),
    checks(),
    port.getSpendState(sessionId),
  ])
  return { summary, transcriptLength: transcript.length, healthChecks, spendCapLine: spendLine(spend) }
}
