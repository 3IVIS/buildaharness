/**
 * The first page of the Studio: the workspace itself, not a page about it. One slim strip says where to start (an example, or a description
 * in words); below it is the app drawn as a map with the parts and the checks around it, with a real example already loaded so there is
 * something to look at and change. Nothing here runs a model or uses a key.
 */
import { useMemo, type ReactNode } from 'react'
import { DesignSurface } from '../design/DesignSurface'
import { shippedTemplates } from '../studio/templates'

/** `panel` is whatever is open over the workspace (the Build panel); the design underneath stays mounted, so nothing a person did is lost. `example` loads the sample app. */
export function WorkspaceHome({ panel, example = true, covered = panel !== undefined }: { panel?: ReactNode; example?: boolean; /** True while a panel is showing over the workspace (a panel kept hidden does not count). */ covered?: boolean } = {}) {
  const templates = useMemo(() => shippedTemplates(), [])
  const starter = templates.find((t) => t.id === 'doc-triage' && t.project) ?? templates.find((t) => t.project)
  // while a panel is open, the workspace behind it is inert: it cannot be tabbed to or read aloud, so there is one "Use for this tab" on the page, not two
  const behind = covered ? { inert: '' } : {}
  return (
    <>
      <div className="workspace-behind" {...behind}>
      <nav className="home-strip" aria-label="Start">
        <span className="home-strip__label">Try a ready-made app</span>
        {templates.map((t) => (
          <a key={t.id} className="btn btn--secondary" href={`#run/${t.id}`} aria-label={`Open ${t.title}`}>{t.title}</a>
        ))}
        <span className="home-strip__spacer" />
        <a className="btn" href="#build">Describe an app in words</a>
      </nav>
      <DesignSurface {...(example && starter?.project ? { startWith: { design: starter.project.design, cases: starter.project.cases } } : {})} />
      </div>
      {panel}
    </>
  )
}
