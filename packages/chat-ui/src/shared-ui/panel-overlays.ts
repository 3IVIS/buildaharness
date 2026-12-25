/** Whether the side panel lies over the page (a tablet) rather than beside it, as styles/frame.css places it. */
export const panelOverlays = (panel: Element | null | undefined): boolean => Boolean(panel) && ['absolute', 'fixed'].includes(getComputedStyle(panel!).position)
