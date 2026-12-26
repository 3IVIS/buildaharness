// A save the browser or app could not make, in words for the person. The storage's own error names itself ("QuotaExceededError: The quota has been
// exceeded.") and says nothing about what to do, and a model call that fails this way has nothing wrong with its key or model.

/** In the words for a full storage, so no advice about the model follows them. */
export const STORAGE_FULL_MARK = 'storage for this app is full'
export const STORAGE_FULL_MESSAGE = `It could not be saved because the ${STORAGE_FULL_MARK}. Free some space (delete articles or other things you no longer need, or clear other site data), then try again. Export anything you cannot lose.`

/** The plain words for a failed save, or nothing when the failure is something else. Takes the error or its message. */
export function storageProblem(err: unknown): string | undefined {
  const e = err as { name?: unknown; message?: unknown; inner?: { name?: unknown } } | null | undefined
  const said = typeof err === 'string' ? err : typeof e?.message === 'string' ? e.message : ''
  // A model service that refuses for its own quota answers over HTTP, and says its own words.
  if (said.includes('(HTTP')) return undefined
  const full = e?.name === 'QuotaExceededError' || e?.inner?.name === 'QuotaExceededError' || said.includes('QuotaExceededError') || said.includes('quota has been exceeded') || said.includes(STORAGE_FULL_MARK)
  return full ? STORAGE_FULL_MESSAGE : undefined
}
