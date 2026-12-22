/**
 * The first page of the Studio: the canvas, with the whole app on it (a real example already loaded, so there is something to look at), one
 * row of controls above it, and everything else (Build, Run, Cases, Compare, Import, Settings) a popup over it. Nothing here runs a model
 * or uses a key.
 */
import { useEffect, useMemo, type ReactNode } from 'react'
import { DesignSurface } from '../design/DesignSurface'
import { shippedTemplates } from '../studio/templates'
import { startedWith } from '../studio/current-app'
import { SetupNotice } from '../studio/SetupNotice'

/** `panel` is whatever is open over the workspace (the Build panel); the design underneath stays mounted, so nothing a person did is lost. `example` loads the sample app. */
export function WorkspaceHome({ panel, example = true, covered = panel !== undefined, canvasPaused = false }: { panel?: ReactNode; example?: boolean; /** True while a panel is showing over the workspace (a panel kept hidden does not count). */ covered?: boolean; /** The flow editor popup is open and has the canvas. */ canvasPaused?: boolean } = {}) {
  const templates = useMemo(() => shippedTemplates(), [])
  const starter = templates.find((t) => t.id === 'doc-triage' && t.project) ?? templates.find((t) => t.project)
  useEffect(() => { if (example && starter?.project) startedWith(starter.id) }, [example, starter])
  // while a panel is open, the workspace behind it is inert: it cannot be tabbed to or read aloud, so there is one "Use for this tab" on the page, not two
  const behind = covered ? { inert: '' } : {}
  // the canvas is the home: the whole app on the real canvas, one row of controls, everything else a popup over it
  return (
    <>
      <div className="workspace-behind" {...behind}>
        <DesignSurface canvasPaused={canvasPaused} notice={<SetupNotice />} {...(example && starter?.project ? { startWith: { design: starter.project.design, cases: starter.project.cases } } : {})} />
      </div>
      {panel}
    </>
  )
}
