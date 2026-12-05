import { parseHeadings, type ParsedHeading } from './text-selection'

/**
 * Part: sections of a text from its headings. The headings of the Markdown define the sections; when the text changes, each section keeps its
 * id when its heading is unchanged, or when it is the one heading that was renamed in an otherwise unchanged outline. Anything less certain
 * gets a new id and the old record is reported as removed, never dropped silently. A kept section carries over its purpose and its review
 * from the section it matched; a new one starts with the review the app gives. Pure.
 */

/** What the part reads and writes of a section. */
export interface HeadingSection {
  id: string
  heading: string
  level: number
  order: number
  parentId?: string
  purpose?: string
  span: { start: number; end: number }
  review: unknown
}

export interface ReconcileSectionsResult<S extends HeadingSection> {
  sections: S[]
  /** Ids kept, with the old heading when it was renamed. */
  kept: { id: string; renamedFrom?: string }[]
  created: string[]
  /** Previous sections that no longer match anything. */
  removed: S[]
}

export interface ReconcileSectionsOptions<S extends HeadingSection> {
  /** A new id, given the ids taken; default `nextSectionId`. */
  newId?: (taken: ReadonlySet<string>) => string
  /** The review a section with no earlier record starts with. */
  freshReview: S['review']
  /** What a heading is; default `parseHeadings`. */
  headingsOf?: (markdown: string) => ParsedHeading[]
}

/** `s1`, `s2` ...: the first number above the count of taken ids that is not taken. */
export function nextSectionId(taken: ReadonlySet<string>): string {
  let n = taken.size + 1
  while (taken.has(`s${n}`)) n++
  return `s${n}`
}

export function reconcileHeadingSections<S extends HeadingSection>(previous: readonly S[], markdown: string, options: ReconcileSectionsOptions<S>): ReconcileSectionsResult<S> {
  const parsed = (options.headingsOf ?? parseHeadings)(markdown)
  const newId = options.newId ?? nextSectionId
  const taken = new Set(previous.map((s) => s.id))
  const assigned: (S | undefined)[] = new Array(parsed.length).fill(undefined)
  const used = new Set<string>()

  // 1. same heading and level, in order
  parsed.forEach((p, i) => {
    const hit = previous.find((s) => !used.has(s.id) && s.heading === p.heading && s.level === p.level)
    if (hit) {
      assigned[i] = hit
      used.add(hit.id)
    }
  })
  // 2. exactly one unmatched new heading and one unmatched old section: the one heading that was renamed. Two or more is a guess, so none is paired.
  const freeNew = parsed.map((_, i) => i).filter((i) => !assigned[i])
  const freeOld = previous.filter((s) => !used.has(s.id)).sort((a, b) => a.order - b.order)
  const renamed = new Map<number, string>()
  if (freeNew.length === 1 && freeOld.length === 1) {
    freeNew.forEach((i, k) => {
      assigned[i] = freeOld[k]
      used.add(freeOld[k].id)
      renamed.set(i, freeOld[k].heading)
    })
  }

  const kept: ReconcileSectionsResult<S>['kept'] = []
  const created: string[] = []
  const sections = parsed.map((p, i) => {
    const prev = assigned[i]
    let id: string
    if (prev) {
      id = prev.id
      kept.push(renamed.has(i) ? { id, renamedFrom: renamed.get(i) } : { id })
    } else {
      id = newId(taken)
      taken.add(id)
      created.push(id)
    }
    return {
      id,
      heading: p.heading,
      level: p.level,
      order: i,
      purpose: prev?.purpose,
      span: { start: p.start, end: p.end },
      review: prev?.review ?? options.freshReview,
    } as S
  })
  // parents: the nearest earlier section with a lower level
  sections.forEach((s, i) => {
    for (let j = i - 1; j >= 0; j--) {
      if (sections[j].level < s.level && sections[j].level > 0) {
        s.parentId = sections[j].id
        break
      }
    }
  })
  return { sections, kept, created, removed: previous.filter((s) => !used.has(s.id)) }
}

/** The title of a text: its first top-level heading with words in it, trimmed; nothing when it has none. */
export function titleFromSections(sections: readonly { heading: string; level: number }[]): string | undefined {
  return sections.find((x) => x.level === 1 && x.heading.trim() !== '')?.heading.trim()
}

/** The section that holds a position of the text: the one with the latest start among those whose span contains it (a subsection over its parent), or nothing. */
export function sectionAt<S extends { id: string; span: { start: number; end: number } }>(sections: readonly S[], position: number): S | undefined {
  return [...sections].filter((sec) => position >= sec.span.start && position < sec.span.end).sort((a, b) => b.span.start - a.span.start)[0]
}

/**
 * Marks the items whose id is in `ids` as used (the material a suggestion wrote in): `state` is set, and `where` (a field) says the section
 * it went into, or keeps what it had when there is none. Other items are returned as they are. Pure.
 */
export function markItemsUsed<T extends { id: string }>(items: readonly T[], ids: readonly string[] | undefined, rule: { stateField: string; state: string; whereField?: string; where?: string }): T[] {
  return items.map((item) => {
    if (!ids?.includes(item.id)) return item
    const next: Record<string, unknown> = { ...item, [rule.stateField]: rule.state }
    if (rule.whereField) next[rule.whereField] = rule.where ?? (item as Record<string, unknown>)[rule.whereField]
    return next as T
  })
}

/** The ids of the sections that are new, or whose text (what their span holds) differs from the one they had before. */
export function changedSectionIds<S extends { id: string; span: { start: number; end: number } }>(before: { markdown: string; sections: readonly S[] }, after: { markdown: string; sections: readonly S[] }): string[] {
  const old = new Map(before.sections.map((s) => [s.id, s]))
  const text = (markdown: string, s: S): string => markdown.slice(s.span.start, s.span.end)
  return after.sections.filter((s) => {
    const was = old.get(s.id)
    return !was || text(before.markdown, was) !== text(after.markdown, s)
  }).map((s) => s.id)
}
