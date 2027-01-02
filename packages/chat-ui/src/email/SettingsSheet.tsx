import { t } from '../messages/email'
import { BACK_VIEW, useBackCloses } from '../shared-ui/back-layers'
import { focusIsAdrift } from '../shared-ui/focus-keeper'
import { useEffect, useRef, useState } from 'react'

/** Tab and Shift+Tab go round inside the sheet: from its last control to its first, and back. */
function keepInside(e: KeyboardEvent, sheet: HTMLElement | null): void {
  if (!sheet?.contains(document.activeElement)) return
  const all = Array.from(sheet.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"])'))
    .filter((el) => !el.matches(':disabled') && !el.closest('[hidden], details:not([open]) > :not(summary)'))
  const edge = e.shiftKey ? all[0] : all[all.length - 1]
  if (document.activeElement !== edge) return
  e.preventDefault()
  ;(e.shiftKey ? all[all.length - 1] : all[0])?.focus()
}

/**
 * The settings, over the mailbox and just under its header, so the button that opened them stays where it can be pressed again. The close button
 * and Escape close them, and the keyboard goes back to where it was.
 */
export function SettingsSheet({ children, onClose, label = t('emailSettings'), closeLabel = t('closeSettings') }: { children: React.ReactNode; onClose: () => void; label?: string; closeLabel?: string }): React.JSX.Element {
  const anchor = useRef<HTMLDivElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  // Fields are saved when they are left: the one being typed in is left first, since closing the sheet would drop it.
  const leave = (): void => {
    const at = document.activeElement
    if (at instanceof HTMLElement && anchor.current?.contains(at)) at.blur()
    onClose()
  }
  const latest = useRef(leave)
  latest.current = leave
  useBackCloses(true, () => latest.current(), BACK_VIEW)
  const [top, setTop] = useState(0)
  useEffect(() => {
    const place = (): void => {
      const header = anchor.current?.parentElement?.querySelector('header')
      if (header && anchor.current) setTop(Math.max(0, header.getBoundingClientRect().bottom - anchor.current.getBoundingClientRect().top))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [])
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const sheet = anchor.current
    close.current?.focus()
    const key = (e: KeyboardEvent): void => {
      // A question asked over the sheet answers these itself.
      if (sheet?.querySelector('.write__dialog')) return
      if (e.key === 'Tab') { keepInside(e, sheet); return }
      if (e.key !== 'Escape') return
      // Escape is the sheet's alone: the mail behind it stays open.
      e.preventDefault()
      e.stopPropagation()
      latest.current()
    }
    document.addEventListener('keydown', key, true)
    return () => {
      document.removeEventListener('keydown', key, true)
      // Unless the person has since moved somewhere else on the page.
      const at = document.activeElement
      if (focusIsAdrift() || sheet?.contains(at)) opener?.focus()
    }
  }, [])
  return (
    <div className="email-settings-anchor" ref={anchor}>
      {/* What is left of the mailbox under the sheet: a press there closes it. */}
      <div className="email-settings-backdrop" aria-hidden="true" style={{ top }} onClick={leave} />
      <div className="email-settings-panel write" role="dialog" aria-label={label} style={{ top }}>
        <div className="email-settings__bar">
          <button ref={close} type="button" className="email__iconbtn email-settings__close" aria-label={closeLabel} title={t('close')} onClick={leave}>×</button>
        </div>
        {children}
      </div>
    </div>
  )
}
