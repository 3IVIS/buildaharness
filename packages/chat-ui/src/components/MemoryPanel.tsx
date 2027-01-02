import type { MemorySummary, MemoryStatus, AuditEntry, MemoryWriteMode, ConsolidationProposal, SessionDigest } from '@buildaharness/aielia'
import { factStatusLabel } from '@buildaharness/aielia'
import { useButtonMenu } from '../shared-ui/menu'
import { useFilePicker } from '../shared-ui/useFilePicker'
import { MEMORY_MODE_OPTIONS, memorySavingLabel, showTidyButton, pendingFactRow, proposalLine, historyRows, canRestoreArchived, digestLine, listSelector, memoryPanelLists, formatTimestamp } from '@buildaharness/runtime'
import { SAVE_AS_CHOICES, type TextFormat } from '../shared-ui/export-document'
import { t } from '../messages/memory'

type Fact = MemorySummary['facts'][number]

/** Everything the panel shows, loaded by App.tsx through the shared PersonalAssistant methods (the same ones the CLI's /memory subcommands call). `null` = still loading. */
export interface MemoryPanelData {
  status: MemoryStatus
  summary: MemorySummary
  history: AuditEntry[]
  archive: Fact[]
  /** How many entries at the head of `archive` were set aside by staged forgetting (M5) and can be restored; the rest were replaced by a newer fact. */
  restorableCount?: number
  /** M5 consolidation proposals staged for the user (nothing in them has been applied). */
  proposals?: ConsolidationProposal[]
  /** M3 episodic digests (newest first). */
  digests?: SessionDigest[]
  /** Which optional writers are on; a control for a writer that is off is not shown, and nothing runs for it. */
  writers?: { reviewer: boolean; consolidation: boolean; digest: boolean }
}

interface Props {
  data: MemoryPanelData | null
  /** Result line of the last action ("✓ confirmed: …" / "✗ …"), shown above the lists. */
  message: string | null
  busy: boolean
  onConfirm: (selector: string) => void
  onReject: (selector: string) => void
  /** 1-based, same number `/memory forget <n>` takes. */
  /** `erase` also scrubs the fact's text from the audit log, so Undo can no longer restore it (CLI: `/memory forget <n> erase`). */
  onForget: (selector: string, erase?: boolean) => void
  onUndo: (seq: number) => void
  onForgetArchived: (selector: string) => void
  onConsolidate: () => void
  /** Downloads the full learned memory as JSON (the CLI's `/memory export`). */
  onExport?: (format: 'json' | TextFormat) => void
  /** Brings a memory export back. */
  onImport?: (file: File) => void
  /** 1-based, same numbering as the CLI's `/memory consolidate accept|dismiss <n>`. */
  onAcceptProposal?: (selector: string) => void
  onDismissProposal?: (selector: string) => void
  /** 1-based over the archive list, same as `/memory archive restore <n>`. */
  onRestoreArchived?: (selector: string) => void
  /** Erase one digest by id, or all of them when omitted (`/memory forget digest [id]`). */
  onForgetDigests?: (id?: string) => void
  onSetEnabled: (enabled: boolean) => void
  onSetMode: (mode: MemoryWriteMode) => void
  onClose: () => void
}

const MODE_OPTIONS = MEMORY_MODE_OPTIONS

const historyVerb = (op: AuditEntry['op']): string => ({
  add: t('did_add'), replace: t('did_replace'), retire: t('did_retire'), remove: t('did_remove'), confirm: t('did_confirm'), reject: t('did_reject'), undo: t('did_undo'), archive: t('did_archive'), restore: t('did_restore'),
})[op]

/** A history line in plain words: what happened, when, and to which fact. */
function historyLine(e: AuditEntry): string {
  const verb = e.op === 'add' && e.store === 'pending' ? t('heldForYou') : historyVerb(e.op)
  const what = e.erased ? t('erasedByYou') : (e.after ?? e.before)?.text ?? e.factId
  return `${verb} ${formatTimestamp(e.at)}: ${what}`
}

/** The state of memory in one line. The CLI's `/memory status` has the rest (store size, history, last tidy-up). */
function summaryLine(off: boolean, saved: number, listed: number, pending: number, unsaved: number): string {
  const saving = off ? t('savingOff') : t('savingOn')
  if (!saved && !listed && !pending) return t('nothingYet', { saving })
  return [saving, t('factsSaved', { count: saved }), ...(unsaved ? [t('thisChatOnly', { count: unsaved })] : []), ...(pending ? [t('waiting', { count: pending })] : [])].join(' · ')
}

/** The rare actions, behind one button. */
function MoreMenu({ busy, items }: { busy: boolean; items: { label: string; run: () => void }[] }): React.JSX.Element {
  const { open, setOpen, box, onKeyDown } = useButtonMenu()
  return (
    <div className="memory-panel__menu" ref={box} onKeyDown={onKeyDown}>
      <button type="button" className="memory-panel__more" aria-label={t('moreActions')} title={t('moreActions')} aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((was) => !was)}>⋯</button>
      {open && (
        <ul className="memory-panel__menu-list">
          {items.map((item) => <li key={item.label}><button type="button" disabled={busy} onClick={() => { setOpen(false); item.run() }}>{item.label}</button></li>)}
        </ul>
      )}
    </div>
  )
}

/**
 * The GUI counterpart of the CLI's `/memory` family (M6 of plans/agent_memory_framework_plan.html):
 * pending queue confirm/reject, forget, history + undo, archive, consolidate, write mode, and
 * `/memory off`. It holds no memory logic of its own: every control calls a PersonalAssistant
 * method, the same one the CLI command calls. Before this panel existed, a browser user had no way
 * to confirm a staged write.
 */
export function MemoryPanel({ data, message, busy, onConfirm, onReject, onForget, onUndo, onForgetArchived, onConsolidate, onExport, onImport, onAcceptProposal, onDismissProposal, onRestoreArchived, onForgetDigests, onSetEnabled, onSetMode, onClose }: Props): React.JSX.Element {
  const picker = useFilePicker({ accept: '.json,application/json', label: 'Choose a memory export', onFile: (file) => onImport?.(file) })
  if (!data) {
    return (
      <div className="memory-panel">
        <header className="memory-panel__header"><button type="button" className="memory-panel__back" aria-label={t('backToChat')} onClick={onClose}>← {t('back')}</button><h2>{t('memory')}</h2></header>
        <p>{t('loading')}</p>
      </div>
    )
  }
  const { status, summary, history, archive } = data
  const { restorable, proposals, digests } = memoryPanelLists(data)
  return (
    <div className="memory-panel">
      <header className="memory-panel__header">
        <button type="button" className="memory-panel__back" aria-label={t('backToChat')} onClick={onClose}>← {t('back')}</button>
        <h2>{t('memory')}</h2>
        <MoreMenu busy={busy} items={[
          ...(onImport ? [{ label: t('importMemory'), run: picker.pick }] : []),
          ...(onExport ? [{ label: t('exportMemory'), run: () => onExport('json') }, ...SAVE_AS_CHOICES.map((c) => ({ label: c.label, run: () => onExport(c.id) }))] : []),
          ...(showTidyButton(data.writers) ? [{ label: t('tidy'), run: onConsolidate }] : []),
          ...(status.off ? [] : [{ label: memorySavingLabel(false), run: () => onSetEnabled(false) }]),
        ]} />
        {picker.input}
      </header>

      {message && <div className="memory-panel__message" role="status">{message}</div>}

      <section className="memory-panel__section" aria-label={t('status')}>
        <p className="memory-panel__summary">{summaryLine(status.off, summary.facts.filter((f) => !factStatusLabel(f, summary.pending)).length, summary.facts.length, summary.pending.length, summary.facts.filter((f) => factStatusLabel(f, summary.pending) && !summary.pending.some((q) => q.text === f.text)).length)}</p>
        <label className="memory-panel__field">
          <span>{t('maySave')}</span>
          <select aria-label={t('writeMode')} value={status.mode} disabled={busy} onChange={(e) => onSetMode(e.target.value as MemoryWriteMode)}>
            {MODE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label.split(': ')[0]}</option>)}
          </select>
          {/* The explanation is under the box, where it can wrap; inside it, it was cut off. */}
          <span className="memory-panel__status">{MODE_OPTIONS.find((o) => o.value === status.mode)?.label.split(': ')[1]?.replace(/^./, (c) => c.toUpperCase())}</span>
        </label>
        {status.off && <button type="button" disabled={busy} onClick={() => onSetEnabled(true)}>{memorySavingLabel(true)}</button>}
      </section>

      {summary.pending.length > 0 && (
        <section className="memory-panel__section" aria-label={t('waitingSection')}>
          <h3>{t('waitingTitle', { count: summary.pending.length })}</h3>
          <ol className="memory-panel__list">
            {summary.pending.map((f, i) => (
              <li key={`${f.text}|${f.extractedAt}`}>
                <span>{f.text}</span>
                {pendingFactRow(f).flags.map((flag) => <span key={flag} className="memory-panel__flag"> {flag}</span>)}
                <button type="button" disabled={busy} aria-label={t('confirmNth', { n: i + 1 })} onClick={() => onConfirm(listSelector(i))}>{t('confirm')}</button>
                <button type="button" className="memory-panel__danger" disabled={busy} aria-label={t('rejectNth', { n: i + 1 })} onClick={() => onReject(listSelector(i))}>{t('reject')}</button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {proposals.length > 0 && (
        <section className="memory-panel__section" aria-label={t('proposalsSection')}>
          <h3>{t('proposalsTitle', { count: proposals.length })}</h3>
          <ol className="memory-panel__list">
            {proposals.map((p, i) => (
              <li key={p.id}>
                <span>{proposalLine(p)}</span>
                {onAcceptProposal && <button type="button" disabled={busy} aria-label={t('acceptNth', { n: i + 1 })} onClick={() => onAcceptProposal(listSelector(i))}>{t('accept')}</button>}
                {onDismissProposal && <button type="button" disabled={busy} aria-label={t('dismissNth', { n: i + 1 })} onClick={() => onDismissProposal(listSelector(i))}>{t('dismiss')}</button>}
              </li>
            ))}
          </ol>
        </section>
      )}

      {summary.facts.length > 0 && (
        <section className="memory-panel__section" aria-label={t('factsSection')}>
          <h3>{t('factsTitle', { count: summary.facts.length })}</h3>
          <ol className="memory-panel__list">
            {summary.facts.map((f, i) => (
              <li key={`${f.text}|${f.extractedAt}`}>
                <span>{f.text}</span>
                {factStatusLabel(f, summary.pending) && <span className="memory-panel__status"> ({factStatusLabel(f, summary.pending)})</span>}
                <button type="button" disabled={busy} aria-label={t('forgetNth', { n: i + 1 })} onClick={() => onForget(listSelector(i))}>{t('forget')}</button>
                <button type="button" className="memory-panel__danger" disabled={busy} aria-label={t('eraseNth', { n: i + 1 })} title={t('eraseTitle')} onClick={() => onForget(listSelector(i), true)}>{t('erase')}</button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {history.length > 0 && (
        <section className="memory-panel__section" aria-label={t('history')}>
          <h3>{t('history')}</h3>
          <ol className="memory-panel__list" reversed>
            {historyRows(history).map((e) => (
              <li key={e.seq}>
                <span>{historyLine(history.find((h) => h.seq === e.seq)!)}</span>
                {e.canUndo && (
                  <button type="button" disabled={busy} aria-label={t('undoNth', { n: e.seq })} onClick={() => onUndo(e.seq)}>{t('undo')}</button>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}

      {archive.length > 0 && (
        <section className="memory-panel__section" aria-label={t('archive')}>
          <h3>{t('archiveTitle', { count: archive.length })}</h3>
          <ol className="memory-panel__list">
            {archive.map((f, i) => (
              <li key={`${f.text}|${f.extractedAt}`}>
                <span>{f.text}</span>
                {canRestoreArchived(i, restorable, Boolean(onRestoreArchived)) && onRestoreArchived && <button type="button" disabled={busy} aria-label={t('restoreNth', { n: i + 1 })} onClick={() => onRestoreArchived(listSelector(i))}>{t('restore')}</button>}
                <button type="button" className="memory-panel__danger" disabled={busy} aria-label={t('eraseArchivedNth', { n: i + 1 })} onClick={() => onForgetArchived(listSelector(i))}>{t('erase')}</button>
              </li>
            ))}
          </ol>
        </section>
      )}

      {digests.length > 0 && (
        <section className="memory-panel__section" aria-label={t('digests')}>
          <h3>{t('digestsTitle', { count: digests.length })}</h3>
          <ol className="memory-panel__list">
            {digests.map((d) => (
              <li key={d.sessionId}>
                <span>{digestLine(d)}</span>
                {onForgetDigests && <button type="button" disabled={busy} aria-label={t('forgetDigest', { id: d.sessionId })} onClick={() => onForgetDigests(d.sessionId)}>{t('forget')}</button>}
              </li>
            ))}
          </ol>
          {onForgetDigests && <button type="button" disabled={busy} onClick={() => onForgetDigests()}>{t('forgetAllDigests')}</button>}
        </section>
      )}
    </div>
  )
}
