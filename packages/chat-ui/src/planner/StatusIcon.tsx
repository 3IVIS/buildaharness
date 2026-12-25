import type { WorkplanStatus } from '@buildaharness/aielia'

/** Each status has its own shape, so none depends on colour: empty, half filled, barred, ticked, crossed. */
const SHAPES: Record<WorkplanStatus, React.JSX.Element> = {
  todo: <circle cx="8" cy="8" r="6" />,
  doing: <><circle cx="8" cy="8" r="6" /><path d="M8 2a6 6 0 010 12z" fill="currentColor" /></>,
  blocked: <><circle cx="8" cy="8" r="6" /><path d="M4.5 8h7" /></>,
  done: <><circle cx="8" cy="8" r="7" fill="currentColor" stroke="none" /><path d="M4.8 8.2l2.2 2.2 4.2-4.4" stroke="var(--bg, Canvas)" /></>,
  dropped: <><circle cx="8" cy="8" r="6" /><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" /></>,
}

export function StatusIcon({ status }: { status: WorkplanStatus }): React.JSX.Element {
  return <svg className={`status-icon status-icon--${status}`} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">{SHAPES[status]}</svg>
}
