/** Reading the arguments of a model's tool call (`@buildaharness/runtime/tool-args`). No imports, so any package can use it. */

/** The string argument `key` of a tool call. Throws if it is missing or not a string. */
export function requireStringArg(input: Record<string, unknown>, key: string): string {
  const value = input[key]
  if (typeof value !== 'string') throw new Error(`"${key}" argument must be a string`)
  return value
}
