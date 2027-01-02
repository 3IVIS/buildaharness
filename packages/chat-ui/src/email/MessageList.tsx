import { t } from '../messages/email'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { BulkPreview, Triage } from '@buildaharness/aielia'
import {
  buildItems, describeChange, groupRows, highlightedItemIds, nextActive, rangeIds, triageLabel, windowRange, type ListRow, type NavKey,
} from './message-list'
import type { Message } from '@buildaharness/aielia'
import { Avatar, mailSnippet, mailTime } from './mail-ui'

export const ROW_HEIGHT = 64
/** The Today and Earlier lines are only a label, so they are half a row. */
export const HEADER_HEIGHT = 32
/** How long a finger rests on a row before it is selected, and how far it may drift meanwhile. */
export const LONG_PRESS_MS = 500
const LONG_PRESS_SLOP = 10

/** Aielia's mark on a message (a label or a move she made), with the action that undo reverses. */
export interface AielaMark { label: string; actionId: string }

interface Props {
  messages: readonly Message[]
  threaded?: boolean
  /** Triage by thread id. */
  triage?: Readonly<Record<string, Triage>>
  /** Aielia's marks by message id. */
  marks?: Readonly<Record<string, AielaMark>>
  onUndoMark?: (actionId: string) => void
  /** The message open in the reader; its row is marked. */
  activeId?: string
  /** The open message; a row opens on Enter or click. */
  onOpen?: (messageId: string) => void
  /** Pending bulk change, shown in the bar above the list with the affected rows highlighted. */
  preview?: BulkPreview
  onConfirmPreview?: () => void
  onCancelPreview?: () => void
  folderName?: (id: string) => string
  /** The Sent or Drafts folder being shown: its rows name who the message is to, since the sender is always you. */
  recipientsIn?: string
  /** Height of the scroll area in px (the real page measures it; tests pass it). */
  height?: number
  now?: Date
  /** Reports the selection (ids of the rows). */
  onSelectionChange?: (ids: string[]) => void
  /** What can be done with the selected rows (given every message they stand for), shown beside the count. */
  selectionActions?: (messageIds: string[], clear: () => void) => React.ReactNode
  /** Wraps each row (phones add swiping). The wrapper must apply `style`, which places the row. */
  wrapRow?: (messageIds: string[], row: React.ReactNode, style: React.CSSProperties, key: string) => React.ReactNode
}

/**
 * The message list: a windowed list (only the rows in view are in the page, so 50,000 messages cost the same as 50), grouped Today and Earlier, flat or
 * threaded, with multi-select, keyboard navigation, a triage label and Aielia's mark (with undo) on each row, and the bulk-preview bar above.
 */
export function MessageList(p: Props): React.JSX.Element {
  const height = p.height ?? 480
  const items = useMemo(() => buildItems(p.messages, !!p.threaded), [p.messages, p.threaded])
  const rows = useMemo(() => groupRows(items, p.now ?? new Date()), [items, p.now])
  const hot = useMemo(() => highlightedItemIds(p.preview, items), [p.preview, items])
  const [scrollTop, setScrollTop] = useState(0)
  const [active, setActive] = useState<number | undefined>()
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const anchor = useRef<number | undefined>(undefined)
  const box = useRef<HTMLDivElement>(null)
  // Touch has no Ctrl-click: a long press selects a row, and while anything is selected a tap adds or removes one.
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number }>()
  const pressed = useRef(false)
  const endPress = (): void => { if (press.current) clearTimeout(press.current.timer); press.current = undefined }
  useEffect(() => endPress, [])
  // Where each row starts. There are at most two headers, so the window worked out for equal rows is at most a row short at its end.
  const tops = useMemo(() => {
    const out = [0]
    for (const r of rows) out.push(out[out.length - 1]! + (r.kind === 'header' ? HEADER_HEIGHT : ROW_HEIGHT))
    return out
  }, [rows])
  const even = windowRange(scrollTop, height, ROW_HEIGHT, rows.length)
  const range = { start: even.start, end: Math.min(rows.length, even.end + 2) }

  const select = (ids: Set<string>): void => { setSelected(ids); p.onSelectionChange?.([...ids]) }
  const itemAt = (i: number | undefined): Extract<ListRow, { kind: 'item' }> | undefined => {
    const r = i === undefined ? undefined : rows[i]
    return r?.kind === 'item' ? r : undefined
  }
  const toggle = (id: string): void => { const s = new Set(selected); if (s.has(id)) s.delete(id); else s.add(id); select(s) }
  const touching = useRef(false)
  const reveal = (i: number): void => {
    const height = box.current?.clientHeight || (p.height ?? 480)
    const top = tops[i]! < scrollTop ? tops[i]! : tops[i + 1]! > scrollTop + height ? tops[i + 1]! - height : scrollTop
    if (top !== scrollTop) { setScrollTop(top); if (box.current) box.current.scrollTop = top }
  }
  const go = (i: number | undefined, extend: boolean): void => {
    if (i === undefined) return
    setActive(i)
    reveal(i)
    if (extend) {
      const from = anchor.current ?? active ?? i
      anchor.current = from
      select(new Set(rangeIds(rows, from, i)))
    } else anchor.current = i
  }
  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      go(nextActive(rows, active, e.key as NavKey), e.shiftKey)
    } else if (e.key === 'Enter') {
      const it = itemAt(active)
      if (it) p.onOpen?.(it.item.id)
    } else if (e.key === ' ') {
      e.preventDefault()
      const it = itemAt(active)
      if (it) toggle(it.item.id)
    } else if (e.key === 'Escape') {
      select(new Set())
    } else if ((e.key === 'a' || e.key === 'A') && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      select(new Set(items.map((i) => i.id)))
    }
  }

  const affected = p.preview?.rows.length ?? 0
  return (
    <div className="mlist">
      {p.preview && (
        <div className="mlist__bar" role="region" aria-label={t('bulkChangePreview')}>
          <span>
            {t('aieliaWantsTo')}{' '}{describeChange(p.preview.change, p.folderName)} {t('messageCount', { count: affected })}
            {p.preview.overCeiling ? ` (${t('moreThanOneGo')})` : ''}.
          </span>
          <button type="button" onClick={p.onConfirmPreview} disabled={p.preview.overCeiling || affected === 0}>{t('confirm')}</button>
          <button type="button" onClick={p.onCancelPreview}>{t('cancel')}</button>
        </div>
      )}
      {selected.size > 0 && (
        <div className="mlist__count" aria-live="polite">
          <span>{t('selected2', { size: selected.size })}</span>
          {p.selectionActions?.(items.filter((i) => selected.has(i.id)).flatMap((i) => i.messageIds), () => select(new Set()))}
          <button type="button" className="mlist__clear" aria-label={t('clearSelection')} title={t('clearSelection')} onClick={() => select(new Set())}>✕</button>
        </div>
      )}
      <div
        ref={box}
        className="mlist__scroll"
        role="listbox"
        aria-label={t('messages')}
        aria-multiselectable="true"
        tabIndex={0}
        style={{ height, overflowY: 'auto', position: 'relative' }}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onKeyDown={onKeyDown}
      >
        <div style={{ height: tops[rows.length], position: 'relative' }}>
          {rows.slice(range.start, range.end).map((r, k) => {
            const i = range.start + k
            const style = { position: 'absolute' as const, top: tops[i]!, height: tops[i + 1]! - tops[i]!, left: 0, right: 0 }
            if (r.kind === 'header') return <div key={r.key} className="mlist__group" role="presentation" style={style}>{r.label === 'Today' ? t('groupToday') : r.label === 'Earlier' ? t('groupEarlier') : r.label}</div>
            const { item } = r
            const label = triageLabel(p.triage?.[item.threadId])
            const mark = p.marks?.[item.id]
            const cls = ['mlist__row', item.unread ? 'is-unread' : '', selected.has(item.id) ? 'is-selected' : '', i === active ? 'is-active' : '', item.id === p.activeId ? 'is-open' : '', hot.has(item.id) ? 'is-affected' : ''].filter(Boolean).join(' ')
            // A search hit from another folder still names its sender.
            const outgoing = p.recipientsIn !== undefined && item.latest.folderIds.includes(p.recipientsIn)
            const person = outgoing ? item.latest.to[0] : item.latest.from
            const who = outgoing ? t('toList', { names: item.latest.to.map((a) => a.name ?? a.address).join(', ') || t('noRecipientNamed') }) : (item.latest.from.name ?? item.latest.from.address)
            const node = (
              <div
                key={r.key}
                className={cls}
                role="option"
                aria-selected={selected.has(item.id)}
                aria-posinset={i + 1}
                data-id={item.id}
                style={p.wrapRow ? { height: ROW_HEIGHT } : style}
                // Shift+click chooses a range of rows, not a run of their words.
                onMouseDown={(e) => { if (e.shiftKey) { e.preventDefault(); box.current?.focus({ preventScroll: true }) } }}
                onPointerDown={(e) => {
                  pressed.current = false
                  touching.current = e.pointerType !== 'mouse'
                  endPress()
                  if (!touching.current) return
                  press.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { pressed.current = true; press.current = undefined; setActive(i); anchor.current = i; toggle(item.id) }, LONG_PRESS_MS) }
                }}
                onPointerMove={(e) => { const s = press.current; if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > LONG_PRESS_SLOP) endPress() }}
                onPointerUp={endPress}
                onPointerCancel={endPress}
                onPointerLeave={endPress}
                // A long press on a phone would otherwise open the browser's own menu.
                onContextMenu={(e) => { if (touching.current) e.preventDefault() }}
                onClick={(e) => {
                  // The click that ends a long press has already been dealt with.
                  if (pressed.current) { pressed.current = false; return }
                  setActive(i)
                  anchor.current = i
                  if (e.metaKey || e.ctrlKey || (touching.current && selected.size > 0)) toggle(item.id)
                  else if (e.shiftKey && active !== undefined) select(new Set(rangeIds(rows, active, i)))
                  else { select(new Set()); p.onOpen?.(item.id) }
                }}
              >
                <Avatar name={person?.name} address={person?.address ?? ''} />
                <span className="mlist__main">
                  <span className="mlist__top">
                    <span className="mlist__from">{who}{item.count > 1 ? ` (${item.count})` : ''}</span>
                    <time className="mlist__time" dateTime={item.latest.date}>{mailTime(item.latest.date, p.now)}</time>
                  </span>
                  <span className="mlist__bottom">
                    <span className="mlist__subject">{item.latest.subject || t('noSubject')}</span>
                    <span className="mlist__snippet">{mailSnippet(item.latest)}</span>
                  </span>
                </span>
                <span className="mlist__side">
                  {item.unread && <span className="mlist__dot" aria-label={t('unread')} role="img" />}
                  {label && <span className="mlist__tag">{label}</span>}
                  {mark && (
                    <span className="mlist__mark">
                      {mark.label}
                      <button type="button" aria-label={t('undo2', { label: mark.label })} onClick={(e) => { e.stopPropagation(); p.onUndoMark?.(mark.actionId) }}>{t('undo')}</button>
                    </span>
                  )}
                </span>
              </div>
            )
            return p.wrapRow ? p.wrapRow(item.messageIds, node, style, r.key) : node
          })}
        </div>
      </div>
    </div>
  )
}
