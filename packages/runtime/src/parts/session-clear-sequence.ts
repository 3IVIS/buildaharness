/** The steps of ending a conversation, as ports. Each condition is read at its own moment (a flag may change while an earlier step runs). */
export interface SessionClearPorts {
  forgetSources(): void
  /** True when the session's digest is written at its end. */
  digestOn(): boolean
  endSession(): Promise<unknown>
  endDigestConversation(): Promise<unknown>
  /** True when the cross-turn memory reviewer runs at the session edge. */
  reviewerOn(): boolean
  abortReview(): void
  reviewNow(): Promise<unknown>
  resetReviewTrigger(): void
  /** Deletes the conversation itself. */
  clearSession(): Promise<unknown>
  /** True when consolidation of what the session left behind is wanted. */
  consolidateOn(): boolean
  consolidate(): Promise<unknown>
}

/**
 * Ends a conversation in a fixed order: the record of what it read goes, its digest is written (the digest conversation is closed even when
 * that fails), the reviewer looks once more (awaited, the transcript is about to go), then the conversation is deleted, and last a
 * consolidation of what it left behind starts without being awaited (zero foreground latency, failures swallowed).
 */
export async function clearSessionSequence(ports: SessionClearPorts): Promise<void> {
  ports.forgetSources()
  if (ports.digestOn()) {
    try {
      await ports.endSession()
    } finally {
      await ports.endDigestConversation()
    }
  }
  if (ports.reviewerOn()) {
    ports.abortReview()
    await ports.reviewNow()
  }
  ports.resetReviewTrigger()
  await ports.clearSession()
  if (ports.consolidateOn()) void ports.consolidate().catch(() => undefined)
}
