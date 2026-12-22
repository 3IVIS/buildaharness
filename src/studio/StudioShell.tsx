// The frame every Studio screen sits in: the light theme (src/studio/studio.css) and room for the canvas to fill the window. There is no
// navigation here: the canvas is the home screen, and everything else opens as a popup over it (see App.tsx and src/studio/SidePanel.tsx).
import type { ReactNode } from 'react'
import './studio.css'

export function StudioShell({ children }: { children: ReactNode }) {
  return <div className="studio studio--bare"><div className="studio-main studio-main--wide studio-main--bare">{children}</div></div>
}
