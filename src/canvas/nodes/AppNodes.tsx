/**
 * The two containers the whole-app view adds to the canvas (src/components/whole-app): a lane, which holds the steps of one action, and a
 * control, a small label for something that acts on the whole app (the spending cap, the model providers). They only display; the steps
 * inside a lane are the canvas's own node components.
 */
interface LaneProps { data: Record<string, unknown> }
interface ControlProps { data: Record<string, unknown> }

export function LaneNode({ data }: LaneProps) {
  const action = String(data.action ?? '')
  const description = typeof data.description === 'string' ? data.description : ''
  const failing = Array.isArray(data.failing) ? (data.failing as string[]) : []
  return (
    <div className="app-lane" role="group" aria-label={`The ${action} action`}>
      <div className="app-lane__head">
        <span className="app-lane__name">{action}</span>
        {description && <span className="app-lane__desc">{description}</span>}
        {failing.length > 0 && <span className="cf-mark cf-mark--risk" role="status">{failing.length === 1 ? '1 case fails' : `${failing.length} cases fail`}: {failing.join(', ')}</span>}
      </div>
    </div>
  )
}

export function ControlNode({ data }: ControlProps) {
  return <div className={`app-control cf-mark cf-mark--${String(data.kind ?? 'model')}`}>{String(data.text ?? '')}</div>
}
