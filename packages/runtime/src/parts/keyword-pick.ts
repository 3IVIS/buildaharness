/**
 * Part: picks one named item from a table by counting keyword hits in a text. Each name scores one point per keyword its list has inside the
 * lower-cased text; the first name with the top score wins a tie (the table's order decides); a switched-off check scores every name zero.
 * `pickByKeywords` falls back to a default name on zero hits; `pickIfConfident` returns null instead, so "no real match" can be told from a
 * weak match. Also the safe lookup of a name that may come from model output: an own property only, so "constructor" is not found. The keyword
 * lists, the default and the table are the app's.
 */

export type KeywordTable = Record<string, string[]>

/** Hits per name, in the table's order. */
export function scoreByKeywords(text: string, table: KeywordTable, active = true): Record<string, number> {
  const lower = text.toLowerCase()
  const scores: Record<string, number> = Object.fromEntries(Object.keys(table).map((name) => [name, 0]))
  if (!active) return scores
  for (const [name, keywords] of Object.entries(table)) {
    for (const keyword of keywords) {
      if (lower.includes(keyword)) scores[name]++
    }
  }
  return scores
}

/** The first-encountered maximum on ties. */
export function bestScoring(scores: Record<string, number>): [string, number] {
  return Object.entries(scores).reduce((best, entry) => (entry[1] > best[1] ? entry : best))
}

/** The best name, or `fallback` on zero hits. */
export function pickByKeywords(text: string, table: KeywordTable, fallback: string, active = true): string {
  const [name, score] = bestScoring(scoreByKeywords(text, table, active))
  return score > 0 ? name : fallback
}

/** The best name, or null on zero hits. */
export function pickIfConfident(text: string, table: KeywordTable, active = true): string | null {
  const [name, score] = bestScoring(scoreByKeywords(text, table, active))
  return score > 0 ? name : null
}

/** The item called `name`, or throws with `describe(name)`; inherited members are not found. */
export function lookupOwn<T>(all: Record<string, T>, name: string, describe: (name: string) => string): T {
  const found = Object.prototype.hasOwnProperty.call(all, name) ? all[name] : undefined
  if (!found) throw new Error(describe(name))
  return found
}
