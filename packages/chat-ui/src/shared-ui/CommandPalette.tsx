import { t as say } from '../messages/shared-more'
import { useEffect, useRef, useState } from 'react'
import { commandForKey, filterCommands, opensPalette, type KeyCommand } from '@buildaharness/runtime'
import { BACK_DIALOG, useBackCloses } from './back-layers'
import './command-palette.css'

export interface PaletteCommand extends KeyCommand { run: () => void }

/** True when a key belongs to what has the focus: a field, or an open dialog. */
const typingIn = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && !!t.closest('input, textarea, select, [contenteditable="true"], [role="dialog"], [role="alertdialog"]')

/** Single-key shortcuts for a screen, with "?" and Ctrl/Cmd+K opening the palette. The palette is drawn by this hook's return value. */
export function useCommandPalette(commands: readonly PaletteCommand[], options: { /** Offered for typed text no command matches (or beside the matches): sends it on, say to a chat. */ fallback?: { label: (text: string) => string; run: (text: string) => void } } = {}): React.JSX.Element | null {
  const [open, setOpen] = useState(false)
  const latest = useRef(commands)
  latest.current = commands
  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return
      if (opensPalette(e)) { e.preventDefault(); setOpen((o) => !o); return }
      const press = { key: e.key, ctrlKey: e.ctrlKey, metaKey: e.metaKey, altKey: e.altKey, typing: typingIn(e.target) }
      if (commandForKey([{ id: 'help', label: '', key: '?' }], press)) { e.preventDefault(); setOpen(true); return }
      const found = commandForKey(latest.current, press)
      if (found) { e.preventDefault(); found.run() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  return open ? <CommandPalette commands={commands} {...(options.fallback ? { fallback: options.fallback } : {})} onClose={() => setOpen(false)} /> : null
}

export function CommandPalette({ commands, fallback, onClose }: { commands: readonly PaletteCommand[]; fallback?: { label: (text: string) => string; run: (text: string) => void }; onClose: () => void }): React.JSX.Element {
  const [query, setQuery] = useState('')
  const [at, setAt] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useBackCloses(true, onClose, BACK_DIALOG)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    input.current?.focus()
    return () => before?.focus?.()
  }, [])
  const found: PaletteCommand[] = [
    ...filterCommands(commands, query),
    ...(fallback && query.trim() ? [{ id: 'fallback', label: fallback.label(query.trim()), run: () => fallback.run(query.trim()) }] : []),
  ]
  const chosen = Math.min(at, Math.max(0, found.length - 1))
  const chosenId = found[chosen]?.id
  useEffect(() => { document.getElementById(`cmd-${chosenId}`)?.scrollIntoView?.({ block: 'nearest' }) }, [chosenId])
  // Closed first, so the command runs with the focus back where it was.
  const pick = (c: PaletteCommand): void => { onClose(); setTimeout(c.run, 0) }
  return (
    <div className="cmdk" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div
        className="cmdk__box" role="dialog" aria-modal="true" aria-label={say('commandsAndShortcuts')}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Escape') { e.preventDefault(); onClose() }
          else if (e.key === 'ArrowDown') { e.preventDefault(); setAt(Math.min(found.length - 1, chosen + 1)) }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setAt(Math.max(0, chosen - 1)) }
          else if (e.key === 'Enter') { e.preventDefault(); const c = found[chosen]; if (c) pick(c) }
        }}
      >
        <input ref={input} className="cmdk__input" aria-label={say('findACommand')} placeholder={say('typeACommand')} value={query} onChange={(e) => { setQuery(e.target.value); setAt(0) }} />
        <ul className="cmdk__list" role="listbox" aria-label={say('commands')}>
          {found.map((c, i) => (
            <li key={c.id} id={`cmd-${c.id}`} role="option" aria-selected={i === chosen}>
              <button type="button" tabIndex={-1} onMouseEnter={() => setAt(i)} onClick={() => pick(c)}>
                <span>{c.label}</span>
                {c.key && <kbd>{c.key === 'Escape' ? say('esc') : c.key}</kbd>}
              </button>
            </li>
          ))}
          {found.length === 0 && <li className="cmdk__none">{say('noCommandOfThatName')}</li>}
        </ul>
        <p className="cmdk__hint">{say('orCtrlKOpensThis')}</p>
      </div>
    </div>
  )
}
