// A design handed from another view of the Studio (the Run panel's "Open the design"): kept in the tab's session storage under one key,
// read once, and removed. Never carries a key or a document: only the design file.
export const DESIGN_HANDOFF_KEY = 'bah.design-handoff'

export function handOffDesign(design: unknown, storage: Pick<Storage, 'setItem'> = sessionStorage): boolean {
  try {
    storage.setItem(DESIGN_HANDOFF_KEY, JSON.stringify(design))
    return true
  } catch {
    return false
  }
}

/** The design handed over, or undefined. Removes it, so a reload opens what the person had, not the handoff again. */
export function takeHandedOffDesign(storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): Record<string, unknown> | undefined {
  try {
    const raw = storage.getItem(DESIGN_HANDOFF_KEY)
    if (raw === null) return undefined
    storage.removeItem(DESIGN_HANDOFF_KEY)
    const value: unknown = JSON.parse(raw)
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}
