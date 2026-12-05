// Blocks of context added to the system prompt of one turn: each is a note that says what the text is and how to treat it, then the text.
// Pure: what to say and which text is the app's; the shape and the clipping are here.

/** One block: a blank line, the note in square brackets, then the body. Empty when there is no body. */
export function contextBlock(note: string, body: string | undefined | null): string {
  return body ? `\n\n[${note}]\n${body}` : ''
}

/** A text cut to `max` characters with a line saying the rest is not shown; unchanged when it fits. */
export function clipWithNote(text: string, max: number, note = '[... the rest is not shown]'): string {
  return text.length > max ? `${text.slice(0, max)}\n${note}` : text
}

/** A list as bullet lines, or undefined when it is empty. */
export function bulletLines(items: readonly string[]): string | undefined {
  return items.length > 0 ? items.map((t) => `- ${t}`).join('\n') : undefined
}
