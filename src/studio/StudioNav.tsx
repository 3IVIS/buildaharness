// The way between the Studio's views: the brand (back to the start screen) and the three things a person comes to do, named as tasks.
// Compare and the audit reader are reached from inside Design and Import, so they show under those. A plain row of links over the hash
// routes, so every view can be bookmarked, and the current one is marked for screen readers.
import type { ReactNode } from 'react'
import './studio.css'
import { studioOnly } from './mode'

export type StudioView = 'start' | 'run' | 'build' | 'design' | 'compare' | 'import' | 'audit' | 'canvas'

export const STUDIO_VIEWS: { view: StudioView; label: string; hash: string }[] = [
  { view: 'build', label: 'Build', hash: '#build' },
  { view: 'design', label: 'Design', hash: '#design' },
  { view: 'import', label: 'Import', hash: '#import' },
  { view: 'run', label: 'Ready-made apps', hash: '#run' },
]

/** The task a view belongs to, so the nav marks Design while Compare is open and Import while the audit reader is. */
const BELONGS_TO: Partial<Record<StudioView, StudioView>> = { compare: 'design', audit: 'import' }

export function viewOfHash(hash: string, onlyStudio: boolean = studioOnly()): StudioView {
  if (hash === '#start') return 'start'
  if (hash === '#design') return 'design'
  if (hash === '#build') return 'build'
  if (hash === '#compare') return 'compare'
  if (hash === '#import') return 'import'
  if (hash === '#audit') return 'audit'
  if (hash === '#run' || hash.startsWith('#run/')) return 'run'
  return onlyStudio ? 'start' : 'canvas'
}

export function StudioNav({ current }: { current: StudioView }) {
  const marked = BELONGS_TO[current] ?? current
  const views = studioOnly() ? STUDIO_VIEWS : [...STUDIO_VIEWS, { view: 'canvas' as const, label: 'Flow canvas', hash: '#' }]
  return (
    <nav className="studio-nav" aria-label="Views">
      <a href="#start" className="studio-nav__brand" aria-current={current === 'start' ? 'page' : undefined}>buildaharness</a>
      <span className="studio-nav__links">
        {views.map((v) => (
          <a key={v.view} href={v.hash} aria-current={v.view === marked ? 'page' : undefined} className={v.view === marked ? 'studio-nav__link studio-nav__link--on' : 'studio-nav__link'}>{v.label}</a>
        ))}
      </span>
    </nav>
  )
}

/** Every Studio view sits in this: the light theme (src/studio/studio.css) and the navigation. */
export function StudioShell({ current, children }: { current: StudioView; children: ReactNode }) {
  return (
    <div className="studio">
      <StudioNav current={current} />
      <div className="studio-main">{children}</div>
    </div>
  )
}
