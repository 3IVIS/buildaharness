/** What the prepare stage gathers before the prompt is built; the app's stores, wording and compaction stay behind the ports. */
export interface PrepareStagePorts<T, F, K> {
  /** Chat-held state of a writing app read from this message; empty text without a port. */
  writerBlock(): Promise<string>
  loadTranscript(): Promise<T>
  loadFacts(): Promise<{ facts: F; factsBlock: string; knownFactKeys: K }>
  remindersBlock(): Promise<string>
  recallBlock(): Promise<string>
  /** True when memory writes are off. */
  memoryOff(): Promise<boolean>
  /** The sentence that states outright what memory is doing now, for each state. */
  memoryState: { off: string; on: string }
  /** Builds the system prompt from the blocks, in the app's order and with its own fragments. */
  compose(blocks: { facts: string; recall: string; reminders: string; memoryState: string; writer: string }): string
}

export interface PrepareStageResult<T, F, K> {
  transcript: T
  facts: F
  knownFactKeys: K
  recallBlock: string
  systemPrompt: string
}

/** The prepare stage: the writer block, the transcript, the facts, the reminders, the recall pointer and the memory state, then the system prompt. The order of the reads is part of the contract. */
export async function runPrepareStage<T, F, K>(ports: PrepareStagePorts<T, F, K>): Promise<PrepareStageResult<T, F, K>> {
  const writer = await ports.writerBlock()
  const transcript = await ports.loadTranscript()
  const { facts, factsBlock, knownFactKeys } = await ports.loadFacts()
  const reminders = await ports.remindersBlock()
  const recall = await ports.recallBlock()
  const memoryState = (await ports.memoryOff()) ? ports.memoryState.off : ports.memoryState.on
  return { transcript, facts, knownFactKeys, recallBlock: recall, systemPrompt: ports.compose({ facts: factsBlock, recall, reminders, memoryState, writer }) }
}
