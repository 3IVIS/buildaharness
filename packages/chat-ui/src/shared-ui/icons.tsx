import { forwardRef } from 'react'
export const ICON_PATHS = {
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  view: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  compare: 'M7 7h11l-3-3M17 17H6l3 3',
  restore: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  published: 'M5 21V4M5 4h12l-2 4 2 4H5',
  saved: 'M6 3h12v18l-6-4-6 4z',
  save: 'M5 3h11l3 3v15H5zM8 3v6h7M8 21v-6h8',
  refresh: 'M20 11a8 8 0 0 0-14.5-4M4 4v4h4M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4',
  check: 'M5 12l5 5L20 7',
  close: 'M6 6l12 12M18 6L6 18',
  folder: 'M3 6h6l2 2h10v11H3z',
  grow: 'M12 4v16M12 4l-4 4M12 4l4 4M12 20l-4-4M12 20l4-4',
  shrink: 'M12 9v6M12 9L8 5M12 9l4-4M12 15l-4 4M12 15l4 4',
  lines: 'M4 7h16M4 12h9M4 17h16',
  write: 'M5 12h14M13 6l6 6-6 6',
  why: 'M9 9a3 3 0 1 1 4.5 2.6c-1 .6-1.5 1.2-1.5 2.4M12 18h.01',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  attach: 'M20 11l-8.5 8.5a5 5 0 0 1-7-7L13 4a3.5 3.5 0 0 1 5 5l-8.5 8.5a2 2 0 0 1-3-3L14 7',
  comment: 'M4 5h16v11H9l-5 4z',
  source: 'M6 3h9l4 4v14H6zM15 3v4h4M9 12h6M9 16h6',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  rename: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
  check2: 'M4 12l4 4 6-8M12 16l2 2 6-9',
  task: 'M6 4h12v16H6zM9 12l2 2 4-4',
}

export function Icon({ d, size = 18 }: { d: string; size?: number }): React.JSX.Element {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" focusable="false">
      <path d={d} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

/** A small icon-only button. The label is what a screen reader says and what the tooltip shows. */
export const IconButton = forwardRef<HTMLButtonElement, { label: string; icon: keyof typeof ICON_PATHS; onClick: () => void; disabled?: boolean; className?: string }>(function IconButton({ label, icon, onClick, disabled, className }, ref) {
  return (
    <button ref={ref} type="button" className={`write__iconbtn${className ? ` ${className}` : ''}`} aria-label={label} title={label} onClick={onClick} disabled={disabled}>
      <Icon d={ICON_PATHS[icon]} />
    </button>
  )
})
