/**
 * Part: the order of what happens when the writer's text changed, in order, over ports. Structure first and without a model (re-anchor the sections,
 * refresh the title, suggestions, comments and links that went stale, follow the claims to their sentences, keep a checkpoint of a large
 * rewrite) and save; then, unless analysis is off or no section changed, the model judgements (extract and check, resolve what the edit
 * means for the other sections) and a second save. The part owns the order and the decisions: a claim whose sentence is gone is dropped
 * only when no extraction follows, a checkpoint is kept before the first save, and the second save carries the resolved article.
 *
 * Pure over its ports: no node:* and no DOM imports. How a section is matched, what a suggestion is and what a model is asked are the app's.
 */

export interface TextUpdatePorts<Bundle, Meta, Snapshots, Section, Outcome, Resolution> {
  /** Re-anchors the sections of the stored article in the new text. */
  reconcile(before: Bundle, markdown: string): { sections: Section[]; removedHeadings: string[]; changedSectionIds: string[] }
  /** The article's meta with the new sections: title from the first heading, suggestions, comments, and links whose reason is stale. */
  refreshStructure(before: Bundle, sections: Section[], markdown: string, changedSectionIds: readonly string[]): Meta
  /** Claims followed to their sentences in the new text; `dropGone` removes a claim whose sentence is gone (and the links to it). */
  followClaims(meta: Meta, markdown: string, dropGone: boolean): Meta
  /** The snapshots after this edit (a checkpoint of the old text when the change is large). */
  snapshotsFor(before: Bundle, markdown: string): Snapshots
  build(before: Bundle, markdown: string, meta: Meta, snapshots: Snapshots): Bundle
  save(bundle: Bundle): Promise<void>
  /** The outcome as it stands after the structural save. */
  startOutcome(bundle: Bundle, changedSectionIds: string[], removedHeadings: string[]): Outcome
  /** Claim extraction and the automatic checks; fills the outcome; a failed model step leaves its part as it was. */
  extractAndCheck(meta: Meta, markdown: string, outcome: Outcome): Promise<Meta>
  /** What the edit means for the other sections; the meta after it when resolved. */
  resolve(before: Bundle, meta: Meta, markdown: string, changedSectionIds: string[]): Promise<{ resolution: Resolution; meta: Meta | undefined }>
  /** Puts the final bundle and the resolution into the outcome. */
  finishOutcome(outcome: Outcome, bundle: Bundle, resolution: Resolution): void
}

export async function runTextUpdate<Bundle, Meta, Snapshots, Section, Outcome, Resolution>(
  before: Bundle,
  markdown: string,
  options: { analyze?: boolean },
  ports: TextUpdatePorts<Bundle, Meta, Snapshots, Section, Outcome, Resolution>,
): Promise<Outcome> {
  const rec = ports.reconcile(before, markdown)
  let meta = ports.refreshStructure(before, rec.sections, markdown, rec.changedSectionIds)
  // Only when no extraction follows: one that does matches a reworded sentence to its old claim, which needs the old claim to be there.
  meta = ports.followClaims(meta, markdown, options.analyze === false)
  const snapshots = ports.snapshotsFor(before, markdown)
  let bundle = ports.build(before, markdown, meta, snapshots)
  await ports.save(bundle)
  const outcome = ports.startOutcome(bundle, rec.changedSectionIds, rec.removedHeadings)
  if (options.analyze === false || rec.changedSectionIds.length === 0) return outcome

  meta = await ports.extractAndCheck(meta, markdown, outcome)
  const resolved = await ports.resolve(before, meta, markdown, rec.changedSectionIds)
  if (resolved.meta) meta = resolved.meta
  bundle = ports.build(before, markdown, meta, snapshots)
  await ports.save(bundle)
  ports.finishOutcome(outcome, bundle, resolved.resolution)
  return outcome
}
