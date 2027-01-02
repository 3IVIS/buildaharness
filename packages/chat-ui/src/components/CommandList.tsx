import { useEffect, useState } from 'react'
import { appCommandSuggestions } from '@buildaharness/aielia'
import { t } from '../messages/command-list'

/**
 * The commands that match what is typed, above the message box. Arrow keys move, Tab or Enter puts the highlighted one in the box, Escape
 * closes the list; a command already typed in full is left alone, so Enter sends it.
 */
export function useCommandList(input: string, pick: (name: string) => void): { list: React.JSX.Element | null; onKeyDown: (e: React.KeyboardEvent) => boolean } {
  const [active, setActive] = useState(0)
  const [closedFor, setClosedFor] = useState<string | null>(null)
  const found = closedFor === input ? [] : appCommandSuggestions(input)
  const items = found.some((c) => c.name === input) ? [] : found
  useEffect(() => setActive(0), [input])
  const chosen = items[Math.min(active, items.length - 1)]
  const onKeyDown = (e: React.KeyboardEvent): boolean => {
    if (!chosen) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') setActive((a) => (a + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length)
    else if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) pick(chosen.name)
    else if (e.key === 'Escape') setClosedFor(input)
    else return false
    e.preventDefault()
    return true
  }
  const list = items.length === 0 ? null : (
    <ul className="app__commands" role="listbox" aria-label={t('commands')}>
      {items.map((c) => (
        <li key={c.name} role="option" aria-selected={c === chosen}>
          <button type="button" tabIndex={-1} onMouseDown={(e) => e.preventDefault()} onClick={() => pick(c.name)}>
            <code>{c.name}</code> <span>{c.description}</span>
          </button>
        </li>
      ))}
    </ul>
  )
  return { list, onKeyDown }
}
