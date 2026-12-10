/**
 * Part: the safe lookup of a name that may come from model output: an own property only, so "constructor" is not found.
 */

/** The item called `name`, or throws with `describe(name)`; inherited members are not found. */
export function lookupOwn<T>(all: Record<string, T>, name: string, describe: (name: string) => string): T {
  const found = Object.prototype.hasOwnProperty.call(all, name) ? all[name] : undefined
  if (!found) throw new Error(describe(name))
  return found
}
