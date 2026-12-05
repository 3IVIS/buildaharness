// Drawing a first version of a sheet of settings from what a model read in a text: only what the person has not set is filled, and what is
// filled is flagged so it can be shown as drawn, never as the person's own words. Pure.

/** A model's value as plain text: a string, trimmed; anything else is nothing. */
export const readText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '')

/** The record with every empty field of `fields` set from `derived` where `derived` has text, and the names that were filled. A field that already has text is kept. */
export function fillEmptyFields<F extends string>(current: Partial<Record<F, string>> | undefined, derived: Record<string, unknown>, fields: readonly F[]): { value: Partial<Record<F, string>>; filled: F[] } {
  const value: Partial<Record<F, string>> = { ...(current ?? {}) }
  const filled: F[] = []
  for (const f of fields) {
    const v = readText(derived[f])
    if (v && !value[f]?.trim()) {
      value[f] = v
      filled.push(f)
    }
  }
  return { value, filled }
}

/** Whether a text has at least `min` words (runs of non-space characters). */
export function hasWords(text: string, min: number): boolean {
  return (text.match(/\S+/g)?.length ?? 0) >= min
}

/** Whether a sheet should be drawn from a text now: nothing is set in it yet and the text is long enough to describe. */
export function shouldFillFrom(sheet: { anySet: boolean }, text: string, minWords: number): boolean {
  return !sheet.anySet && hasWords(text, minWords)
}
