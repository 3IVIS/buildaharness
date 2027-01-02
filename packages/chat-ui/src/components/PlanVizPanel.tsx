import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { saveFile } from '../save-file'
import type { PlanSnapshot } from '@buildaharness/aielia'
import { planExportMeta, isViewerReady, viewerLoadErrorText } from '@buildaharness/runtime'
import { buildStaticHtml, loadStaticTemplate, loadViewerHtml, planExportFilename } from '../plan-viz/plan-viz-assets'
import { t } from '../messages/plan-graph'

interface Props {
  /** Latest `planToSnapshot(...).snapshot`, or null when no plan exists yet. Re-posted to the page on every change. */
  snapshot: PlanSnapshot | null
  fullscreen: boolean
  onToggleFullscreen: () => void
  onClose: () => void
}

/**
 * Read-only plan graph (plans/plan_visualization_plan.html, P4). Hosts the viewer page in a
 * sandboxed iframe (`allow-scripts` only — no `allow-same-origin`, so the page cannot reach the app's
 * storage) and talks to it purely over postMessage: the page posts `{type:'ready'}`, we answer with the
 * current snapshot and again on every change. The page's assets load lazily the first time this mounts.
 */
export function PlanVizPanel({ snapshot, fullscreen, onToggleFullscreen, onClose }: Props): React.JSX.Element {
  const frameRef = useRef<HTMLIFrameElement>(null)
  const snapshotRef = useRef(snapshot)
  const [srcDoc, setSrcDoc] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [saveError, setSaveError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    loadViewerHtml().then(
      (html) => { if (!cancelled) setSrcDoc(html) },
      (err: unknown) => { if (!cancelled) setLoadError(viewerLoadErrorText(err)) },
    )
    return () => { cancelled = true }
  }, [])

  function post(): void {
    const target = frameRef.current?.contentWindow
    if (target && snapshotRef.current) target.postMessage(snapshotRef.current, '*')
  }

  useEffect(() => {
    snapshotRef.current = snapshot
    post()
  }, [snapshot])

  useEffect(() => {
    function onMessage(event: MessageEvent): void {
      if (isViewerReady(event.data, event.source === frameRef.current?.contentWindow)) post()
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [])

  // Docked, it opens under the header: New chat, Undo, the menu and the spending stay in reach.
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    const put = (): void => setTop(document.querySelector('.write__bar')?.getBoundingClientRect().bottom ?? 0)
    put()
    window.addEventListener('resize', put)
    return () => window.removeEventListener('resize', put)
  }, [])
  const close = useRef(onClose)
  close.current = onClose
  useEffect(() => {
    const escape = (e: KeyboardEvent): void => {
      // A dialog over it has its own use for Escape.
      if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"]')) close.current()
    }
    window.addEventListener('keydown', escape)
    return () => window.removeEventListener('keydown', escape)
  }, [])

  async function handleExport(): Promise<void> {
    if (!snapshot) return
    const template = await loadStaticTemplate()
    const html = buildStaticHtml(template, snapshot, planExportMeta(snapshot, new Date()))
    setSaveError(null)
    await saveFile(planExportFilename(), html, 'text/html').catch((error: unknown) => setSaveError(error instanceof Error ? error.message : String(error)))
  }

  return (
    <aside className={`plan-viz-panel${fullscreen ? ' plan-viz-panel--fullscreen' : ''}`} data-testid="plan-viz-panel" aria-label={t('graph')} style={fullscreen ? undefined : { top }}>
      <div className="plan-viz-panel__header">
        <span className="plan-viz-panel__title">{t('graph')}</span>
        <button type="button" onClick={() => void handleExport()} disabled={!snapshot}>{t('export')}</button>
        <button type="button" onClick={onToggleFullscreen} aria-pressed={fullscreen}>{fullscreen ? t('dock') : t('fullScreen')}</button>
        <button type="button" onClick={onClose} aria-label={t('close')}>✕</button>
      </div>
      {saveError && <div className="plan-viz-panel__empty" role="alert">{t('notSaved', { reason: saveError })}</div>}
      {loadError && <div className="plan-viz-panel__empty">{t('notLoaded', { reason: loadError })}</div>}
      {!loadError && !snapshot && <div className="plan-viz-panel__empty">{t('none')}</div>}
      {srcDoc && (
        <iframe ref={frameRef} className="plan-viz-panel__frame" title={t('graph')} sandbox="allow-scripts" srcDoc={srcDoc} hidden={!snapshot} />
      )}
    </aside>
  )
}
