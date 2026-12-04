/**
 * Part: a record's list of ideas, material the writer or an assistant collects for a text. Generic over the app's idea type. Nothing in the
 * list is in the text until it is written in; adding one that is already on the list (and not dropped) is refused, an idea may be tied to one
 * section, and putting an idea back to open forgets where it was used. Pure: the list goes in and the new list comes out. The words are the app's.
 */
import { nextNumberedId } from './text-store'

export interface IdeaLike {
  id: string
  text: string
  state: string
  sectionId?: string
  usedIn?: unknown
}

export interface IdeaWords {
  noText: string
  noSection: (id: string) => string
  duplicate: string
  noIdea: (id: string) => string
}

export type IdeaListResult<I> = { ok: true; ideas: I[]; idea: I } | { ok: false; reason: string }

/** The next idea id: `id` and the first number above the list's length that no idea uses. */
export function nextIdeaId(ideas: readonly { id: string }[]): string {
  return nextNumberedId(ideas.map((i) => i.id), (n) => `id${n}`, ideas.length + 1)
}

/** Adds an idea in state `openState` (a dropped one does not count as a duplicate). `make` builds the app's idea from the base. */
export function addIdeaToList<I extends IdeaLike>(
  ideas: readonly I[],
  input: { text: string; sectionId?: string; origin: string; model?: string },
  rule: { sectionExists: (id: string) => boolean; openState: string; droppedState: string; now: string; words: IdeaWords; make: (base: IdeaLike & { origin: string; model?: string; createdAt: string }) => I },
): IdeaListResult<I> {
  const text = input.text.trim()
  if (!text) return { ok: false, reason: rule.words.noText }
  if (input.sectionId && !rule.sectionExists(input.sectionId)) return { ok: false, reason: rule.words.noSection(input.sectionId) }
  if (ideas.some((i) => i.text === text && i.state !== rule.droppedState)) return { ok: false, reason: rule.words.duplicate }
  const idea = rule.make({ id: nextIdeaId(ideas), text, origin: input.origin, ...(input.model ? { model: input.model } : {}), ...(input.sectionId ? { sectionId: input.sectionId } : {}), state: rule.openState, createdAt: rule.now })
  return { ok: true, idea, ideas: [...ideas, idea] }
}

/** Sets an idea's state; back to the open state it forgets where it was used. */
export function setIdeaStateIn<I extends IdeaLike>(ideas: readonly I[], id: string, state: string, rule: { openState: string; words: Pick<IdeaWords, 'noIdea'> }): IdeaListResult<I> {
  const idea = ideas.find((i) => i.id === id)
  if (!idea) return { ok: false, reason: rule.words.noIdea(id) }
  const next = { ...idea, state, ...(state === rule.openState ? { usedIn: undefined } : {}) } as I
  return { ok: true, idea: next, ideas: ideas.map((i) => (i.id === id ? next : i)) }
}

/** Edits an idea's text and section (`null` clears the section); an empty text or an unknown section is refused. */
export function editIdeaIn<I extends IdeaLike>(ideas: readonly I[], id: string, patch: { text?: string; sectionId?: string | null }, rule: { sectionExists: (id: string) => boolean; words: IdeaWords }): IdeaListResult<I> {
  const idea = ideas.find((i) => i.id === id)
  if (!idea) return { ok: false, reason: rule.words.noIdea(id) }
  const text = patch.text !== undefined ? patch.text.trim() : idea.text
  if (!text) return { ok: false, reason: rule.words.noText }
  if (patch.sectionId && !rule.sectionExists(patch.sectionId)) return { ok: false, reason: rule.words.noSection(patch.sectionId) }
  const next = { ...idea, text, sectionId: patch.sectionId === null ? undefined : (patch.sectionId ?? idea.sectionId) } as I
  return { ok: true, idea: next, ideas: ideas.map((i) => (i.id === id ? next : i)) }
}
