// A design handed from another view of the Studio (the Run panel's "Open the design"): kept in the tab's session storage under one key,
// read once, and removed. Never carries a key or a document: only the design file.
export const DESIGN_HANDOFF_KEY = 'bah.design-handoff'
export const CASES_HANDOFF_KEY = 'bah.design-handoff-cases'

/** Fired after a design is handed over, so a design view that is already open (the workspace stays mounted behind its panels) loads it. */
export const HANDOFF_EVENT = 'bah:design-handoff'

export type HandedCases = { name: string; text: string }[]

export function handOffDesign(design: unknown, storage: Pick<Storage, 'setItem'> = sessionStorage, cases?: HandedCases): boolean {
  try {
    storage.setItem(DESIGN_HANDOFF_KEY, JSON.stringify(design))
    if (cases && cases.length > 0) storage.setItem(CASES_HANDOFF_KEY, JSON.stringify(cases))
    try { window.dispatchEvent(new Event(HANDOFF_EVENT)) } catch { /* no window: nothing is open to tell */ }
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

/** The cases that came with the design handed over (a template's, a project's), or none. Read once, like the design. */
export function takeHandedOffCases(storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): HandedCases {
  try {
    const raw = storage.getItem(CASES_HANDOFF_KEY)
    if (raw === null) return []
    storage.removeItem(CASES_HANDOFF_KEY)
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value) ? value.filter((c): c is { name: string; text: string } => typeof c?.name === 'string' && typeof c?.text === 'string') : []
  } catch {
    return []
  }
}

/** One action's flow sent to the canvas to be edited there, with the whole design and its cases so they can be handed back with the flow put in. */
export const FLOW_HANDOFF_KEY = 'bah.canvas-handoff'

export type HandedFlow = { action: string; flow: Record<string, unknown>; design: Record<string, unknown>; cases: HandedCases }

export function handOffFlow(handed: HandedFlow, storage: Pick<Storage, 'setItem'> = sessionStorage): boolean {
  try {
    storage.setItem(FLOW_HANDOFF_KEY, JSON.stringify(handed))
    return true
  } catch {
    return false
  }
}

/** The flow handed to the canvas, or undefined. Read once, like the design: a reload opens the flow the person had, not the handoff again. */
export function takeHandedOffFlow(storage: Pick<Storage, 'getItem' | 'removeItem'> = sessionStorage): HandedFlow | undefined {
  try {
    const raw = storage.getItem(FLOW_HANDOFF_KEY)
    if (raw === null) return undefined
    storage.removeItem(FLOW_HANDOFF_KEY)
    const v: unknown = JSON.parse(raw)
    const o = v as Partial<HandedFlow> | null
    const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
    if (!o || typeof o.action !== 'string' || !isObj(o.flow) || !isObj(o.design)) return undefined
    return { action: o.action, flow: o.flow, design: o.design, cases: Array.isArray(o.cases) ? o.cases : [] }
  } catch {
    return undefined
  }
}

/** The design with one action's flow replaced; nothing else in the design changes. */
export function withActionFlow(design: Record<string, unknown>, action: string, flow: unknown): Record<string, unknown> {
  const actions = typeof design.actions === 'object' && design.actions !== null ? (design.actions as Record<string, unknown>) : {}
  const current = typeof actions[action] === 'object' && actions[action] !== null ? (actions[action] as Record<string, unknown>) : {}
  return { ...design, actions: { ...actions, [action]: { ...current, flow } } }
}
