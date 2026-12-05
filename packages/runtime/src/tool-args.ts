/** Reading the arguments of a model's tool call (`@buildaharness/runtime/tool-args`). No imports, so any package can use it. */

/** The string argument `key` of a tool call. Throws if it is missing or not a string. */
export function requireStringArg(input: Record<string, unknown>, key: string): string {
  const value = input[key]
  if (typeof value !== 'string') throw new Error(`"${key}" argument must be a string`)
  return value
}

/** The non-blank string argument `key`. Throws what `fail` makes (default an `Error`) when it is missing, not a string or only spaces. */
export function requireNonEmptyStringArg(input: Record<string, unknown>, key: string, fail: (message: string) => Error = (m) => new Error(m)): string {
  const value = input[key]
  if (typeof value !== 'string' || value.trim() === '') throw fail(`"${key}" argument must be a non-empty string`)
  return value
}

/** The optional string argument `key`: undefined when absent, null or empty. Throws what `fail` makes when it is present and not a string. */
export function optionalStringArg(input: Record<string, unknown>, key: string, fail: (message: string) => Error = (m) => new Error(m)): string | undefined {
  const value = input[key]
  if (value === undefined || value === null || value === '') return undefined
  if (typeof value !== 'string') throw fail(`"${key}" argument must be a string`)
  return value
}
