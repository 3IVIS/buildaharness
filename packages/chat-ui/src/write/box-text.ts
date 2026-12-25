/**
 * The text box of the article and the stored article. What is typed is noted the moment it is typed (shared-ui/drafts.ts), with the stored
 * text it was typed over, so that a job's result, another article, another screen or a reload never takes it away.
 */
export const textKey = (articleId: string): string => `write:text:${articleId}`

/** Where the cursor at `at` in `before` belongs once the box shows `after`. */
export function movedCursor(before: string, after: string, at: number): number {
  let head = 0
  while (head < before.length && head < after.length && before[head] === after[head]) head++
  if (at <= head) return at
  const lead = before.slice(Math.max(0, at - 30), at)
  const found = after.lastIndexOf(lead, at + Math.max(0, after.length - before.length))
  return lead && found >= 0 ? found + lead.length : Math.min(at, after.length)
}
