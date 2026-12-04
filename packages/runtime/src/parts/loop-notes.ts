// The wording of the notes put in front of the model during a tool turn (a pre-check conflict, a failed attempt, steering the user sent
// mid-turn, investigation findings): a table of headers, and the one rule that lays a list under a header. The app supplies the table
// (its own words); the layout lives here once. Pure: no node:* and no DOM imports.

/** One note's wording: the header line, and how the items follow it. */
export interface LoopNoteWording {
  header: string
  /** `bullets` (default): one `- item` line each. `paragraphs`: the items separated by a blank line, as they are. */
  layout?: 'bullets' | 'paragraphs'
}

export interface LoopNoteTable {
  review: LoopNoteWording
  recovery: LoopNoteWording
  steering: LoopNoteWording
  investigation: LoopNoteWording
}

/** The header, a newline, then the items laid out as the wording says. */
export function renderLoopNote(wording: LoopNoteWording, items: readonly string[]): string {
  const body = wording.layout === 'paragraphs' ? items.join('\n\n') : items.map((n) => `- ${n}`).join('\n')
  return `${wording.header}\n${body}`
}

/** The message builders of a wording table, in the shape the proposer's notes want (a list of bodies in, one message out). */
export function createLoopNoteMessages(table: LoopNoteTable): {
  review: (bodies: string[]) => string
  recovery: (bodies: string[]) => string
  steering: (notes: string[]) => string
  investigation: (findings: string[]) => string
} {
  return {
    review: (bodies) => renderLoopNote(table.review, bodies),
    recovery: (bodies) => renderLoopNote(table.recovery, bodies),
    steering: (notes) => renderLoopNote(table.steering, notes),
    investigation: (findings) => renderLoopNote(table.investigation, findings),
  }
}
