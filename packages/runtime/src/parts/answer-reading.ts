/**
 * Part: reading a model's JSON answer into the list a step works on. The shape check of `askAndApply`: the answer must be an object holding
 * an array under one key; anything else is not usable (undefined), so the step gives its failed result. Pure.
 */

/** A `read` for `askAndApply` that takes the array at `key` of the parsed answer, or undefined when it is not there. */
export function listAnswer<T = unknown>(key: string): (parsed: unknown) => T[] | undefined {
  return (parsed) => {
    const list = (parsed as Record<string, unknown> | null)?.[key]
    return Array.isArray(list) ? (list as T[]) : undefined
  }
}

/** A `read` that keeps the whole answer object when the array at `key` is there (the other keys are the step's to read). */
export function objectWithList<A extends object>(key: string): (parsed: unknown) => A | undefined {
  return (parsed) => (parsed && Array.isArray((parsed as Record<string, unknown>)[key]) ? (parsed as A) : undefined)
}

/** The string, trimmed, or the fallback when it is not a string or is blank. */
export function textOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim() ? value.trim() : fallback
}
