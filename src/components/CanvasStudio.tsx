/**
 * The flow canvas inside the Studio (#canvas): the visual editor of a flow, with no sign-in and no server. Open a flow from a file, edit it
 * on the canvas, save it as a file; the flow in progress is kept in this browser (the canvas store persists to local storage), the way
 * kept projects are. Nothing on this page runs a flow or deploys one: Run, Publish, Deploy and the agent card need the backend services
 * and are not here. The old toolbar, which has them, stays in the full canvas app.
 *
 * The canvas edits a FlowSpec. The app's design file is a different thing and the two are not joined yet; the page says so, in words.
 */
import { Component, useEffect, useState, type ReactNode } from 'react'
import { useCanvasStore } from '../store'
import { Sidebar } from './Sidebar'
import { Canvas } from '../canvas/Canvas'
import { ConfigPanel } from './ConfigPanel'
import { EdgeConfigPanel } from './EdgeConfigPanel'
import { ProblemsPanel } from './ProblemsPanel'
import { ErrorBanner } from './ErrorBanner'
import { ImportDialog } from './ImportDialog'
import { validateCrossRefs } from '../spec/validation'
import { handOffDesign, takeHandedOffFlow, withActionFlow } from '../studio/handoff'

class Guard extends Component<{ children: ReactNode }, { failed?: string }> {
  state: { failed?: string } = {}
  static getDerivedStateFromError(e: unknown): { failed: string } {
    return { failed: e instanceof Error ? e.message : String(e) }
  }
  render(): ReactNode {
    return this.state.failed ? <p role="alert">The canvas stopped: {this.state.failed}. Your flow is kept in this browser; reload the page to go on.</p> : this.props.children
  }
}

export function CanvasStudio() {
  const {
    flowMeta, setFlowMeta, exportSpec, validate, loadFlow, newFlow, setCrossRefErrors,
    zodErrors, crossRefErrors, toggleProblems, isProblemsOpen, isPanelOpen, isEdgePanelOpen,
    undo, redo, canUndo, canRedo, selectedNodeId, selectedEdgeId, deleteNode, deleteEdge, closePanel, closeEdgePanel,
  } = useCanvasStore()
  const [importing, setImporting] = useState(false)
  /** The action of a design whose flow is open here (sent from the design view): its edits can be put back into that design. */
  const [fromDesign] = useState(() => takeHandedOffFlow())
  useEffect(() => { if (fromDesign) loadFlow(fromDesign.flow as never) }, [])  // eslint-disable-line react-hooks/exhaustive-deps
  const [copied, setCopied] = useState(false)
  const [loadProblem, setLoadProblem] = useState<string | null>(null)
  const open = (spec: Parameters<typeof loadFlow>[0]) => {
    setImporting(false)
    if (canUndo && !window.confirm('Replace the flow on screen? Changes not saved to a file are lost.')) return
    try {
      loadFlow(spec)
      setLoadProblem(null)
    } catch (e) {
      setLoadProblem(`The flow could not be opened: ${e instanceof Error ? e.message : String(e)}`)
    }
  }
  const problems = (zodErrors?.issues.length ?? 0) + crossRefErrors.length

  // the same keys as the full canvas: undo, redo, delete the selected box or line, Escape closes the open panel
  useEffect(() => {
    function onKey(e: KeyboardEvent): void {
      const target = e.target as HTMLElement
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) return
      if (e.key === 'Escape') {
        if (isPanelOpen) closePanel()
        else if (isEdgePanelOpen) closeEdgePanel()
      }
      if (e.key === 'Delete' || e.key === 'Backspace') {
        if (selectedNodeId) deleteNode(selectedNodeId)
        else if (selectedEdgeId) deleteEdge(selectedEdgeId)
      }
      if ((e.ctrlKey || e.metaKey) && e.key === 'z' && !e.shiftKey && canUndo) { e.preventDefault(); undo() }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'y' || (e.key === 'z' && e.shiftKey)) && canRedo) { e.preventDefault(); redo() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isPanelOpen, isEdgePanelOpen, selectedNodeId, selectedEdgeId, canUndo, canRedo, closePanel, closeEdgePanel, deleteNode, deleteEdge, undo, redo])

  function saveAsFile(): void {
    const spec = exportSpec()
    if (!spec) { validate(); if (!isProblemsOpen) toggleProblems(); return }
    setCrossRefErrors(validateCrossRefs(spec))
    const url = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: 'application/json' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `${spec.id}.json`
    a.click()
    URL.revokeObjectURL(url)
  }

  /** Puts the edited flow into the design, then opens the design (with its cases) again. A flow that does not pass the canvas's own check stays here, with the problems showing. */
  function putBack(): void {
    if (!fromDesign) return
    const spec = exportSpec()
    if (!spec) { validate(); if (!isProblemsOpen) toggleProblems(); return }
    if (handOffDesign(withActionFlow(fromDesign.design, fromDesign.action, spec), undefined, fromDesign.cases)) window.location.hash = '#design'
  }

  /** Back to the design exactly as it was sent, without the edits made here. */
  function discard(): void {
    if (!fromDesign) return
    if (handOffDesign(fromDesign.design, undefined, fromDesign.cases)) window.location.hash = '#design'
  }

  function copy(): void {
    const spec = exportSpec()
    if (!spec) return
    void navigator.clipboard.writeText(JSON.stringify(spec, null, 2)).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000) })
  }

  function startNew(): void {
    if (window.confirm('Start a new flow? The flow on the canvas is kept only if you saved it as a file.')) newFlow()
  }

  return (
    <div className="canvas-studio">
      <div className="canvas-studio__bar">
        <input className="canvas-studio__name" aria-label="Flow name" value={flowMeta.name} onChange={(e) => setFlowMeta({ name: e.target.value })} placeholder="Name this flow" spellCheck={false} />
        <button className="btn btn--secondary" onClick={undo} disabled={!canUndo} title="Undo (Ctrl+Z)">Undo</button>
        <button className="btn btn--secondary" onClick={redo} disabled={!canRedo} title="Redo (Ctrl+Shift+Z)">Redo</button>
        <button className="btn btn--secondary" onClick={() => { validate(); toggleProblems() }}>{problems > 0 ? `Check (${problems} to fix)` : 'Check'}</button>
        <span className="canvas-studio__spacer" />
        <button className="btn btn--secondary" onClick={startNew}>New flow</button>
        <button className="btn btn--secondary" onClick={() => setImporting(true)}>Open a flow file</button>
        <button className="btn btn--secondary" onClick={copy}>{copied ? 'Copied' : 'Copy as JSON'}</button>
        <button className="btn" onClick={saveAsFile}>Save as a file</button>
      </div>
      <p className="canvas-studio__narrow" role="note">The flow editor works best on a wider screen. On a phone you can open, check and save a flow, but drawing is easier on a computer.</p>
      {fromDesign && (
        <p className="canvas-studio__note" role="status">
          You are editing the flow of the <strong>{fromDesign.action}</strong> action from your design.{' '}
          <button className="btn" onClick={putBack}>Put it back in the design</button>{' '}
          <button className="btn btn--secondary" onClick={discard}>Go back without these changes</button>
        </p>
      )}
      <p className="canvas-studio__note">
        <strong>This is the flow editor: it edits one flow at a time, as a file.</strong> A flow is a set of steps and how they connect. It is kept in this browser while you work; save it as a file to keep a copy.
        It <strong>cannot run or deploy</strong> a flow here: that needs a server (the full canvas app, which you run yourself).
        To change an <em>app</em> (several actions, with limits, approvals and test cases), close this and use the app view you came from.
        It is <strong>joined to an app's design only one action at a time</strong>: choose an action there and use "Edit this action's flow in the flow editor", and the edits can be put back. A flow opened any other way does not change a design.
      </p>
      <Guard>
        <ErrorBanner />
        <div className="workspace canvas-studio__workspace">
          <Sidebar />
          <div className="canvas-studio__stage">
            <Canvas />
            {isProblemsOpen && <ProblemsPanel />}
            {isPanelOpen && <ConfigPanel />}
            {isEdgePanelOpen && <EdgeConfigPanel />}
          </div>
        </div>
      </Guard>
      {importing && <ImportDialog onLoad={open} onClose={() => setImporting(false)} />}
      {loadProblem && <p role="alert" className="canvas-studio__problem">{loadProblem}</p>}
    </div>
  )
}
