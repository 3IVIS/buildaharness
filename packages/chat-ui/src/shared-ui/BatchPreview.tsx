import type { BatchPreview as Preview } from '@buildaharness/runtime'

export interface BatchPreviewProps<S> {
  preview: Preview<S>
  /** One changed item in the app's words. `before` null is a new item, `after` null a removed one. */
  describe: (row: { id: string; before: S | null; after: S | null }) => React.ReactNode
  /** `confirmed` is true when the change log asked for the person's confirmation: this button is it. */
  onApply: (confirmed: boolean) => void
  onCancel: () => void
  busy?: boolean
}

/** What a batch of changes would do, before it is done (parts.operation_batch). */
export function BatchPreview<S>({ preview, describe, onApply, onCancel, busy = false }: BatchPreviewProps<S>): React.JSX.Element {
  const changes = preview.status === 'ready' ? preview.changes : undefined
  const count = changes?.rows.length ?? 0
  return (
    <section className="write__batch" aria-label="Proposed changes">
      {preview.status === 'stale' && <p role="alert">Something changed since these changes were worked out. Ask again.</p>}
      {preview.status === 'rejected' && (
        <>
          <p role="alert">These changes cannot be applied:</p>
          <ul className="write__rows">{preview.reasons.map((r, i) => <li key={i}>{r.reason}</li>)}</ul>
        </>
      )}
      {changes && (
        <>
          {count === 0 ? <p>Nothing would change.</p> : <ul className="write__rows">{changes.rows.map((row) => <li key={row.id}><div className="write__rowmain">{describe(row)}</div></li>)}</ul>}
          {changes.missing.length > 0 && <p className="write__muted">{changes.missing.length} item(s) no longer exist.</p>}
          {changes.overCeiling && <p role="alert">Too many changes to apply at once.</p>}
        </>
      )}
      {changes && count > 0 && !changes.overCeiling && <button type="button" disabled={busy} onClick={() => onApply(changes.needsConfirmation)}>Apply {count} change{count === 1 ? '' : 's'}</button>}
      <button type="button" disabled={busy} onClick={onCancel}>{changes && count > 0 ? 'Cancel' : 'Close'}</button>
    </section>
  )
}
