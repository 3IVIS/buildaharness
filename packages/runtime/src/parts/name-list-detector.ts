/**
 * Part: finds an explicit list of lookup targets in a message, with no model call, and fails closed. A line counts when, after a numbered or
 * bulleted marker is taken off, it is short and mostly capitalised words once connector words (articles, prepositions) are left out: a name,
 * not a sentence. The longest run of such lines (blank lines do not break a run) is the list, and only when it has the minimum number of
 * items. Scripts without letter case never match, which only costs a missed optimisation. The marker patterns, the connector words and the
 * limits are the app's.
 */

export interface NameListRules {
  /** A numbered marker with the rest of the line as group 1. */
  numbered: RegExp
  /** A bullet marker with the rest of the line as group 1. */
  bullet: RegExp
  /** Lowercase words left out of the capitalisation ratio. */
  connectors: ReadonlySet<string>
  minItems: number
  maxWordsPerItem: number
  minCapitalizedRatio: number
}

function isCapitalizedWord(word: string): boolean {
  const first = word.charAt(0)
  return first !== first.toLowerCase() && first === first.toUpperCase()
}

/** The line's content when it reads as a name, else null. */
export function nameShapedLine(trimmedLine: string, rules: NameListRules): string | null {
  const numbered = rules.numbered.exec(trimmedLine)
  const bulleted = rules.bullet.exec(trimmedLine)
  const content = (numbered?.[1] ?? bulleted?.[1] ?? trimmedLine).trim()
  if (!content) return null

  const words = content.split(/\s+/).filter(Boolean)
  if (words.length === 0 || words.length > rules.maxWordsPerItem) return null

  const significant = words.filter((w) => !rules.connectors.has(w.toLowerCase()))
  if (significant.length === 0) return null

  const capitalized = significant.filter(isCapitalizedWord)
  if (capitalized.length / significant.length < rules.minCapitalizedRatio) return null

  return content
}

/** The items of the longest name-shaped run, or null below the minimum. */
export function findNameList(message: string, rules: NameListRules): string[] | null {
  let bestRun: string[] = []
  let currentRun: string[] = []
  for (const rawLine of message.split('\n')) {
    const trimmed = rawLine.trim()
    if (trimmed === '') continue
    const content = nameShapedLine(trimmed, rules)
    if (content !== null) {
      currentRun.push(content)
    } else {
      if (currentRun.length > bestRun.length) bestRun = currentRun
      currentRun = []
    }
  }
  if (currentRun.length > bestRun.length) bestRun = currentRun
  return bestRun.length >= rules.minItems ? bestRun : null
}
