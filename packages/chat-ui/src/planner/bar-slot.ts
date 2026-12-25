import { createPortal } from 'react-dom'

/** A view's own controls go into the Plan screen's one toolbar; a view drawn on its own keeps them where they are. */
export const inBar = (slot: HTMLElement | null | undefined, controls: React.JSX.Element): React.ReactNode =>
  slot === undefined ? controls : slot && createPortal(controls, slot)
