// One way between the three views of the same work: run an app, design an app, and the flow canvas. A plain row of links over the hash
// routes, so every view can be bookmarked, and the current one is marked for screen readers.
export type StudioView = 'run' | 'build' | 'design' | 'compare' | 'audit' | 'canvas'

export const STUDIO_VIEWS: { view: StudioView; label: string; hash: string }[] = [
  { view: 'run', label: 'Run an app', hash: '#run' },
  { view: 'build', label: 'Describe an app', hash: '#build' },
  { view: 'design', label: 'Design an app', hash: '#design' },
  { view: 'compare', label: 'Compare versions', hash: '#compare' },
  { view: 'audit', label: 'Gateway audit', hash: '#audit' },
  { view: 'canvas', label: 'Flow canvas', hash: '#' },
]

export function viewOfHash(hash: string): StudioView {
  if (hash === '#design') return 'design'
  if (hash === '#build') return 'build'
  if (hash === '#compare') return 'compare'
  if (hash === '#audit') return 'audit'
  if (hash === '#run' || hash.startsWith('#run/')) return 'run'
  return 'canvas'
}

export function StudioNav({ current }: { current: StudioView }) {
  return (
    <nav className="studio-nav" aria-label="Views">
      <strong className="studio-nav__brand">buildaharness</strong>
      {STUDIO_VIEWS.map((v) => (
        <a key={v.view} href={v.hash} aria-current={v.view === current ? 'page' : undefined} className={v.view === current ? 'studio-nav__link studio-nav__link--on' : 'studio-nav__link'}>{v.label}</a>
      ))}
    </nav>
  )
}
