/**
 * The two containers the whole-app view adds to the canvas (src/components/whole-app): a lane, which holds the steps of one action, and a
 * control, a small label for something that acts on the whole app (the spending cap, the model providers). They only display; the steps
 * inside a lane are the canvas's own node components.
 */
interface LaneProps { data: Record<string, unknown> }
interface ControlProps { data: Record<string, unknown> }

/** The title of the app on the canvas: its name and how many actions it has, so it is plain that the lanes below are parts of one app. */
export function AppTitleNode({ data }: { data: Record<string, unknown> }) {
  const actions = Array.isArray(data.actions) ? (data.actions as string[]) : []
  return (
    <div className="app-title" role="heading" aria-level={1}>
      <span className="app-title__tag">App</span>
      <span className="app-title__name">{String(data.name ?? '')}</span>
      <span className="app-title__sub">{actions.length === 0 ? 'no actions yet' : actions.length === 1 ? '1 action' : `${actions.length} actions`}{actions.length > 0 ? ': each lane below is one thing this app can do' : ''}</span>
      <span className="app-title__what">What is an app here? A small set of actions that work on your files with a model. It asks before it changes anything, you can undo, and it stops at your spending limit.</span>
    </div>
  )
}

export function LaneNode({ data }: LaneProps) {
  const action = String(data.action ?? '')
  const description = typeof data.description === 'string' ? data.description : ''
  const failing = Array.isArray(data.failing) ? (data.failing as string[]) : []
  return (
    <div className="app-lane" role="group" aria-label={`The ${action} action`}>
      <div className="app-lane__head">
        <span className="app-lane__tag">Action</span>
        <span className="app-lane__name">{action}</span>
        {description && <span className="app-lane__desc">{description}</span>}
        {failing.length > 0 && <span className="cf-mark cf-mark--risk" role="status">{failing.length === 1 ? '1 case fails' : `${failing.length} cases fail`}: {failing.join(', ')}</span>}
      </div>
    </div>
  )
}

export function ControlNode({ data }: ControlProps) {
  return <div className={`app-control cf-mark cf-mark--${String(data.kind ?? 'model')}`}>{data.first ? <strong className="app-control__label">Limits on the whole app: </strong> : null}{String(data.text ?? '')}</div>
}
